// Pair & sync between Otaku on the phone and on the Mac over the LAN or a relay you host.
// Off by default (`sync.enabled`); nothing listens, advertises or dials until it is on.
// Design: docs/plans/2026-11-07-pair-and-sync-design.md
mod discover;
mod engine;
mod frame;
mod hlc;
mod link;
mod net;
pub(crate) mod store;

pub use engine::Engine;
use serde_json::{json, Value};
use sqlx::SqlitePool;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

const ENABLED: &str = "sync.enabled";

/// Managed state: the engine runs only while Pair & sync is switched on.
pub struct SyncState {
    app: AppHandle,
    pool: SqlitePool,
    engine: tokio::sync::Mutex<Option<Arc<Engine>>>,
}

type S<'a> = State<'a, SyncState>;

impl SyncState {
    /// Runs the opt-in migration, then starts the engine only when sync is on.
    pub async fn boot(app: AppHandle, pool: SqlitePool) -> SyncState {
        let start = engine_at_boot(&pool).await;
        let s = SyncState { app, pool, engine: tokio::sync::Mutex::new(None) };
        if start {
            if let Err(e) = s.set(true).await {
                log::error!("Failed to start sync engine: {e}");
            }
        }
        s
    }

    async fn get(&self) -> Result<Arc<Engine>, String> {
        self.engine.lock().await.clone().ok_or_else(|| "Pair & sync is off".into())
    }

    async fn set(&self, on: bool) -> Result<(), String> {
        let mut g = self.engine.lock().await;
        match (on, g.is_some()) {
            (true, false) => *g = Some(Engine::start(self.app.clone(), self.pool.clone()).await?),
            (false, true) => {
                if let Some(e) = g.take() {
                    e.stop();
                }
            }
            _ => {}
        }
        Ok(())
    }
}

/// Whether launch starts the engine (and with it the LAN listener, mDNS advert and
/// relay loops): only after the opt-in migration says sync is on.
async fn engine_at_boot(pool: &SqlitePool) -> bool {
    migrate_optin(pool).await;
    is_enabled(pool).await
}

pub async fn is_enabled(pool: &SqlitePool) -> bool {
    engine::get(pool, ENABLED).await.as_deref() == Some("1")
}

/// Once, on the first launch with the opt-in: an install that already has pairings
/// stays on, and the relay its pairings use becomes the relay setting (when none is
/// set), so the upgrade needs no relay URL in code. Never touches the pairings.
pub async fn migrate_optin(pool: &SqlitePool) {
    if engine::get(pool, ENABLED).await.is_some() {
        return;
    }
    let paired: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM paired_devices").fetch_one(pool).await.unwrap_or(0);
    if paired > 0 && engine::get(pool, "sync.relay_url").await.is_none() {
        let relay: Option<String> = sqlx::query_scalar(
            "SELECT relay_url FROM paired_devices WHERE relay_url<>'' ORDER BY paired_at DESC, rowid DESC LIMIT 1",
        )
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();
        if let Some(r) = relay {
            engine::put(pool, "sync.relay_url", &r).await;
        }
    }
    engine::put(pool, ENABLED, if paired > 0 { "1" } else { "0" }).await;
}

#[tauri::command]
pub async fn sync_enabled(s: S<'_>) -> Result<bool, String> {
    Ok(is_enabled(&s.pool).await)
}

/// Settings toggle: starts or stops the engine at once, no restart.
#[tauri::command]
pub async fn sync_set_enabled(s: S<'_>, enabled: bool) -> Result<(), String> {
    s.set(enabled).await?;
    engine::put(&s.pool, ENABLED, if enabled { "1" } else { "0" }).await;
    let _ = s.app.emit("sync://status", json!({}));
    Ok(())
}

#[tauri::command]
pub async fn sync_status(s: S<'_>) -> Result<Value, String> {
    let e = s.get().await?;
    Ok(e.status().await)
}

#[tauri::command]
pub async fn sync_start_pairing(s: S<'_>) -> Result<Value, String> {
    let e = s.get().await?;
    e.start_pairing().await
}

#[tauri::command]
pub async fn sync_cancel_pairing(s: S<'_>) -> Result<(), String> {
    let e = s.get().await?;
    e.cancel_pairing();
    Ok(())
}

#[tauri::command]
pub async fn sync_approve_pair(s: S<'_>, approve: bool) -> Result<(), String> {
    let e = s.get().await?;
    e.approve_pair(approve).await
}

/// Phone: parse a scanned otaku://pair payload, return the verification words.
#[tauri::command]
pub async fn sync_pair_scan(s: S<'_>, payload: String) -> Result<Value, String> {
    let e = s.get().await?;
    e.scan(&payload)
}

/// Phone: trade the 6-digit code (plus the Mac's LAN address shown beside it) for the pairing payload.
#[tauri::command]
pub async fn sync_pair_redeem(addr: String, code: String) -> Result<String, String> {
    let r = reqwest::Client::new()
        .post(format!("http://{}/sync/redeem", addr.trim()))
        .json(&json!({"code": code.trim()}))
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await
        .map_err(|_| "unreachable".to_string())?;
    if !r.status().is_success() {
        return Err("expired".into());
    }
    let v: Value = r.json().await.map_err(|e| e.to_string())?;
    v["payload"].as_str().map(String::from).ok_or_else(|| "expired".into())
}

#[tauri::command]
pub async fn sync_pair_connect(s: S<'_>, name: String) -> Result<(), String> {
    let e = s.get().await?;
    e.connect_pairing(name).await
}

#[tauri::command]
pub async fn sync_unpair(s: S<'_>, device_id: String) -> Result<(), String> {
    let e = s.get().await?;
    e.unpair(&device_id).await
}

#[tauri::command]
pub async fn sync_set_toggles(s: S<'_>, device_id: String, progress: bool, library: bool, reading: bool) -> Result<(), String> {
    let e = s.get().await?;
    e.set_toggles(&device_id, progress, library, reading).await
}

#[tauri::command]
pub async fn sync_rename_device(s: S<'_>, name: String) -> Result<(), String> {
    let e = s.get().await?;
    engine::put(&e.pool, "sync.device_name", name.trim()).await;
    e.notify();
    Ok(())
}

/// Your own relay's ws(s):// URL (an open relay needs no sign-in); empty = LAN only.
#[tauri::command]
pub async fn sync_set_relay_url(s: S<'_>, url: String) -> Result<(), String> {
    let e = s.get().await?;
    let url = url.trim();
    if !(url.is_empty() || url.starts_with("wss://") || url.starts_with("ws://")) {
        return Err("Relay URL must start with wss:// or ws://".into());
    }
    engine::put(&e.pool, "sync.relay_url", url).await;
    e.notify();
    Ok(())
}

#[tauri::command]
pub async fn sync_relay_signin(app: tauri::AppHandle, s: S<'_>) -> Result<Value, String> {
    let e = s.get().await?;
    use tauri_plugin_shell::ShellExt;
    let relay = e.relay_url().await;
    let token = net::relay_signin(&relay, |url| {
        #[allow(deprecated)]
        let _ = app.shell().open(url, None);
    })
    .await?;
    engine::put(&e.pool, "sync.relay_token", &token).await;
    e.readvertise().await;
    e.notify();
    Ok(e.status().await["relay"].clone())
}

#[tauri::command]
pub async fn sync_relay_signout(s: S<'_>) -> Result<(), String> {
    let e = s.get().await?;
    let token = e.relay_token().await;
    if !token.is_empty() {
        let _ = reqwest::Client::new()
            .post(format!("{}/logout", net::http_base(&e.relay_url().await)))
            .bearer_auth(&token)
            .timeout(std::time::Duration::from_secs(5))
            .send()
            .await;
    }
    engine::put(&e.pool, "sync.relay_token", "").await;
    e.readvertise().await;
    e.notify();
    Ok(())
}

#[tauri::command]
pub async fn sync_stats(s: S<'_>) -> Result<Value, String> {
    let e = s.get().await?;
    Ok(e.stats().await)
}

#[tauri::command]
pub async fn sync_mark_conflicts_seen(s: S<'_>) -> Result<(), String> {
    let e = s.get().await?;
    engine::put(&e.pool, "sync.conflicts_seen", &engine::now_ms().to_string()).await;
    e.notify();
    Ok(())
}

/// presence | handoff | remote → every connected peer. Returns how many connections got it.
#[tauri::command]
pub async fn sync_send(s: S<'_>, kind: String, data: Value) -> Result<usize, String> {
    let e = s.get().await?;
    if !["presence", "handoff", "remote"].contains(&kind.as_str()) {
        return Err(format!("unsupported frame kind {kind}"));
    }
    Ok(e.broadcast(&kind, data))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;

    async fn db() -> (tempfile::TempDir, SqlitePool) {
        let dir = tempfile::tempdir().unwrap();
        let d = Database::new(dir.path().join("t.db")).await.unwrap();
        (dir, d.pool().clone())
    }

    async fn pair(pool: &SqlitePool, id: &str, relay: &str, at: &str) {
        sqlx::query("INSERT INTO paired_devices(id,name,platform,role,room_id,room_key,write_token,relay_url,paired_at) VALUES(?,?,?,?,?,?,?,?,?)")
            .bind(id).bind(id).bind("ios").bind("phone").bind(format!("room-{id}")).bind("k").bind("w").bind(relay).bind(at)
            .execute(pool).await.unwrap();
    }

    #[tokio::test]
    async fn fresh_install_is_off_and_has_no_relay() {
        let (_d, pool) = db().await;
        assert!(!engine_at_boot(&pool).await, "no engine, so no listener, advert or relay");
        assert!(!is_enabled(&pool).await);
        assert_eq!(engine::get(&pool, "sync.relay_url").await, None);
    }

    #[tokio::test]
    async fn paired_install_stays_on_and_keeps_its_relay() {
        let (_d, pool) = db().await;
        pair(&pool, "a", "wss://old.example.com", "2026-01-01 00:00:00").await;
        pair(&pool, "b", "wss://new.example.com", "2026-02-01 00:00:00").await;
        pair(&pool, "c", "", "2026-03-01 00:00:00").await;
        assert!(engine_at_boot(&pool).await);
        assert_eq!(engine::get(&pool, "sync.relay_url").await.as_deref(), Some("wss://new.example.com"));
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM paired_devices").fetch_one(&pool).await.unwrap();
        assert_eq!(n, 3, "pairings untouched");
    }

    #[tokio::test]
    async fn migration_runs_once_and_keeps_user_choices() {
        let (_d, pool) = db().await;
        pair(&pool, "a", "wss://peer.example.com", "2026-01-01 00:00:00").await;
        engine::put(&pool, "sync.relay_url", "").await; // user chose LAN only
        migrate_optin(&pool).await;
        assert_eq!(engine::get(&pool, "sync.relay_url").await.as_deref(), Some(""));
        engine::put(&pool, ENABLED, "0").await; // user switched it off
        assert!(!engine_at_boot(&pool).await, "a paired install switched off stays off");
    }
}

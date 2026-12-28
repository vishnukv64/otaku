// Recommendation Sources Module
//
// Cached catalogue data behind the recommendation engine: series relations and
// community votes, the series rule built on them, and the background refresh.
// Reading never touches the network; refreshing never blocks a reader.

use anyhow::Result;
use regex::Regex;
use serde::{de::DeserializeOwned, Serialize};
use sqlx::{Row, SqlitePool};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use crate::extensions::types::SearchResult;
use crate::jikan::anime::{RecoMeta, Votes};

const META_TTL_SECS: i64 = 14 * 86400;
const VOTES_TTL_SECS: i64 = 30 * 86400;
const DROP_AFTER_SECS: i64 = 90 * 86400;
/// Ids per AniList request. A page holds 50 and AniList can list one MAL id twice.
const BATCH: usize = 40;
const MAX_SOURCES: i64 = 40;
const MAX_META_PER_PASS: usize = 600;
const FAILURE_BACKOFF: Duration = Duration::from_secs(15 * 60);

// ==================== Cache ====================

/// Every cached row of one kind. Expired rows are included: stale beats nothing.
pub async fn load<T: DeserializeOwned>(pool: &SqlitePool, kind: &str) -> Result<HashMap<String, T>> {
    let rows = sqlx::query("SELECT media_id, data FROM reco_cache WHERE kind = ?")
        .bind(kind)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            let data: Option<T> = serde_json::from_str(r.get("data")).ok()?;
            Some((r.get("media_id"), data?))
        })
        .collect())
}

async fn save<T: Serialize>(pool: &SqlitePool, id: &str, kind: &str, data: &Option<T>) -> Result<()> {
    sqlx::query("INSERT OR REPLACE INTO reco_cache (media_id, kind, data) VALUES (?, ?, ?)")
        .bind(id)
        .bind(kind)
        .bind(serde_json::to_string(data)?)
        .execute(pool)
        .await?;
    Ok(())
}

async fn fresh_ids(pool: &SqlitePool, kind: &str, ttl: i64) -> Result<HashSet<String>> {
    Ok(sqlx::query_scalar(
        "SELECT media_id FROM reco_cache WHERE kind = ? AND fetched_at > strftime('%s','now') - ?",
    )
    .bind(kind)
    .bind(ttl)
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect())
}

// ==================== User signals ====================

/// Titles the user has begun: played, liked, or in the library as anything but planned.
pub async fn started_ids(pool: &SqlitePool) -> Result<HashSet<String>> {
    Ok(sqlx::query_scalar(
        "SELECT media_id FROM watch_history WHERE progress_seconds > 0 OR completed
         UNION SELECT media_id FROM library WHERE status IN ('watching', 'completed', 'on_hold', 'dropped')
         UNION SELECT media_id FROM feedback WHERE sentiment = 'liked'",
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect())
}

/// Titles the user dropped or disliked: what follows them is not recommended.
pub async fn given_up_ids(pool: &SqlitePool) -> Result<HashSet<String>> {
    Ok(sqlx::query_scalar(
        "SELECT media_id FROM library WHERE status = 'dropped'
         UNION SELECT media_id FROM feedback WHERE sentiment = 'disliked'",
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect())
}

/// Titles whose next part is lifted: marked watching or completed in the library, or
/// `engaged` without being on hold. Never dropped or disliked.
pub async fn followed_ids(pool: &SqlitePool, engaged: &[String]) -> Result<HashSet<String>> {
    let mut followed: HashSet<String> = engaged.iter().cloned().collect();
    let library = "SELECT media_id, status FROM library
                   WHERE media_id NOT IN (SELECT media_id FROM feedback WHERE sentiment = 'disliked')";
    for row in sqlx::query(library).fetch_all(pool).await? {
        match row.get("status") {
            "watching" | "completed" => followed.insert(row.get("media_id")),
            "on_hold" => followed.remove(row.get::<&str, _>("media_id")),
            _ => false,
        };
    }
    Ok(followed)
}

/// Titles whose community recommendations count: liked, a favourite, or really
/// watched (two episodes' worth, or one film). Never dropped or disliked.
pub async fn engaged_ids(pool: &SqlitePool) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT m.id FROM media m
         LEFT JOIN library l ON l.media_id = m.id
         LEFT JOIN feedback f ON f.media_id = m.id
         LEFT JOIN (SELECT media_id, SUM(CASE WHEN completed THEN 1.0 ELSE MIN(1.0, progress_seconds / 1440.0) END) AS eps
                    FROM watch_history GROUP BY media_id) w ON w.media_id = m.id
         WHERE m.media_type = 'anime'
           AND COALESCE(f.sentiment, '') != 'disliked' AND COALESCE(l.status, '') != 'dropped'
           AND (f.sentiment = 'liked' OR l.favorite OR w.eps >= 2 OR (w.eps >= 1 AND m.content_type = 'Movie'))
         ORDER BY COALESCE(f.sentiment = 'liked', 0) + COALESCE(l.favorite, 0) DESC, COALESCE(w.eps, 0) DESC, m.id
         LIMIT ?",
    )
    .bind(MAX_SOURCES)
    .fetch_all(pool)
    .await?)
}

/// Anime the browse screens already cached, newest copy of each. MAL ids only.
pub async fn discover_anime(pool: &SqlitePool) -> Result<HashMap<String, SearchResult>> {
    let pages: Vec<String> =
        sqlx::query_scalar("SELECT data FROM discover_cache WHERE media_type = 'anime' ORDER BY updated_at")
            .fetch_all(pool)
            .await?;
    let mut items = HashMap::new();
    for page in pages {
        for item in serde_json::from_str::<Vec<SearchResult>>(&page).unwrap_or_default() {
            if item.id.parse::<i64>().is_ok() {
                items.insert(item.id.clone(), item);
            }
        }
    }
    Ok(items)
}

/// Store the `media` row of an anime known only from cached catalogue data.
/// Library rows need it to exist. Unknown ids are left alone.
pub async fn ensure_media(pool: &SqlitePool, id: &str) -> Result<()> {
    let known: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM media WHERE id = ?)")
        .bind(id)
        .fetch_one(pool)
        .await?;
    if known {
        return Ok(());
    }
    let item = match discover_anime(pool).await?.remove(id) {
        Some(item) => Some(item),
        None => sqlx::query_scalar::<_, String>("SELECT data FROM reco_cache WHERE media_id = ? AND kind = 'meta'")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .and_then(|data| serde_json::from_str::<Option<RecoMeta>>(&data).ok()?)
            .map(|m| m.item),
    };
    if let Some(item) = item {
        super::media::save_media(pool, &super::recommendations::media_entry_from_search(item)).await?;
    }
    Ok(())
}

// ==================== Series rule ====================

static LATER_PART: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)[\s:,-]+(?:(?:the\s+)?final\s+(?:season|part|chapter)|(?:season|part|cour)\s+(?:[2-9]|1\d|ii|iii|iv|v)\b|(?:[2-9]|1\d)(?:st|nd|rd|th)\s+(?:season|part|cour)|(?:ii|iii|iv|[2-9])$)",
    )
    .expect("valid regex")
});
static RECAP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(?:recap|compilation|digest|soushuuhen)\b").expect("valid regex"));

fn stem(title: &str) -> String {
    let end = LATER_PART.find(title).map_or(title.len(), |m| m.start());
    title[..end].trim().to_lowercase()
}

/// Union-find lookup without path compression: chains are a few links long.
fn root<'a>(groups: &'a HashMap<String, String>, mut id: &'a str) -> &'a str {
    while let Some(next) = groups.get(id) {
        id = next;
    }
    id
}

/// Shorter formats told alongside a series rather than as its next part.
fn is_extra(format: Option<&str>) -> bool {
    format.is_some_and(|f| ["OVA", "SPECIAL", "MUSIC"].iter().any(|e| f.eq_ignore_ascii_case(e)))
}

/// Claim on a franchise's one slot, smallest wins: link kind, then first airing.
pub type Claim = (u8, i64);
/// Links of a claim: directly after a started part, a side story of one, neither.
const SEQUEL: u8 = 0;
const SIDE: u8 = 1;
pub const UNLINKED: u8 = 2;

/// Decides which parts of a series may be recommended.
pub struct SeriesRule<'a> {
    meta: &'a HashMap<String, RecoMeta>,
    /// Everything begun, and the part of it the user has not given up on.
    started: &'a HashSet<String>,
    continuing: &'a HashSet<String>,
    started_stems: HashSet<String>,
    recaps: HashSet<&'a str>,
    groups: HashMap<String, String>,
}

impl<'a> SeriesRule<'a> {
    /// `started_titles` are all known names of the `continuing` titles.
    pub fn new(
        meta: &'a HashMap<String, RecoMeta>,
        started: &'a HashSet<String>,
        continuing: &'a HashSet<String>,
        started_titles: impl IntoIterator<Item = String>,
    ) -> Self {
        let mut recaps = HashSet::new();
        let mut groups = HashMap::new();
        for (id, m) in meta {
            for r in &m.relations {
                // Only the full story labels its recap; the recap just says "parent".
                if r.kind == "SUMMARY" {
                    recaps.insert(r.id.as_str());
                }
                let (a, b) = (root(&groups, id).to_string(), root(&groups, &r.id).to_string());
                if a != b {
                    groups.insert(a, b);
                }
            }
        }
        let started_stems = started_titles.into_iter().map(|t| stem(&t)).collect();
        Self { meta, started, continuing, started_stems, recaps, groups }
    }

    /// None for what must not be recommended: recaps, other cuts of something
    /// started, and later parts with nothing before them started. Otherwise its claim
    /// on the franchise's slot. Without relation data the title decides.
    pub fn place(&self, id: &str, titles: &[&str]) -> Option<Claim> {
        if self.recaps.contains(id) {
            return None;
        }
        let Some(meta) = self.meta.get(id) else {
            if titles.iter().any(|t| RECAP.is_match(t)) {
                return None;
            }
            if !titles.iter().any(|t| LATER_PART.is_match(t)) {
                return Some((UNLINKED, 0));
            }
            return titles.iter().any(|t| self.started_stems.contains(&stem(t))).then_some((SEQUEL, i64::MAX));
        };
        if meta.relations.iter().any(|r| r.kind == "ALTERNATIVE" && self.started.contains(&r.id)) {
            return None;
        }
        match self.earlier_part(meta, self.continuing, &mut HashSet::new()) {
            None => Some((UNLINKED, 0)),
            Some(UNLINKED) => None,
            // An OVA between two seasons must not take the second one's place.
            Some(SEQUEL) if is_extra(meta.item.media_type.as_deref()) => Some((SIDE, meta.date.unwrap_or(i64::MAX))),
            Some(link) => Some((link, meta.date.unwrap_or(i64::MAX))),
        }
    }

    /// Whether this is the released next part of a title in `followed`, with nothing after
    /// it started: a season the user skipped is no next part. Needs relation data.
    pub fn is_next_part(&self, id: &str, followed: &HashSet<String>) -> bool {
        self.meta.get(id).is_some_and(|m| {
            matches!(m.item.status.as_deref(), Some("Completed" | "Releasing" | "On Hiatus"))
                && !is_extra(m.item.media_type.as_deref())
                && self.earlier_part(m, followed, &mut HashSet::new()) == Some(SEQUEL)
                && !self.later_part_started(m)
        })
    }

    /// Whether any sequel down the line is started, whatever its format. The line ends
    /// where relation data is missing.
    fn later_part_started(&self, meta: &'a RecoMeta) -> bool {
        let (mut line, mut seen) = (vec![meta], HashSet::new());
        while let Some(m) = line.pop() {
            for r in m.relations.iter().filter(|r| r.kind == "SEQUEL") {
                if self.started.contains(&r.id) {
                    return true;
                }
                if seen.insert(&r.id) {
                    line.extend(self.meta.get(&r.id));
                }
            }
        }
        false
    }

    /// How this title follows a part in `begun`; UNLINKED when none before it is
    /// in there, None when nothing comes before it. The part directly before counts; OVAs, specials and recaps in between are looked through.
    fn earlier_part(&self, meta: &'a RecoMeta, begun: &HashSet<String>, seen: &mut HashSet<&'a str>) -> Option<u8> {
        let mut found = None;
        for r in &meta.relations {
            // A prequel released later (Jujutsu Kaisen 0) is not an earlier part.
            let earlier = match (r.date, meta.date) {
                (Some(r), Some(own)) => r <= own,
                (None, Some(_)) => false,
                _ => true,
            };
            if !matches!(r.kind.as_str(), "PREQUEL" | "PARENT") || !earlier || !seen.insert(&r.id) {
                continue;
            }
            let extra = self.recaps.contains(r.id.as_str()) || is_extra(r.format.as_deref());
            let ok = begun.contains(&r.id)
                || (extra
                    && self.meta.get(&r.id).and_then(|m| self.earlier_part(m, begun, seen)).is_some_and(|l| l != UNLINKED));
            let link = match (ok, r.kind.as_str()) {
                (false, _) => UNLINKED,
                (true, "PREQUEL") => SEQUEL,
                (true, _) => SIDE,
            };
            found = Some(found.unwrap_or(UNLINKED).min(link));
        }
        found
    }

    /// Keys two entries of one franchise share: the relation group, and the title
    /// stem so that a title without relation data still matches its siblings.
    pub fn franchise_keys(&self, id: &str, titles: &[&str]) -> Vec<String> {
        let mut keys = vec![format!("id:{}", root(&self.groups, id))];
        keys.extend(titles.iter().map(|t| format!("title:{}", stem(t))));
        keys
    }
}

// ==================== Background refresh ====================

/// Where refreshed data comes from. Plain function pointers so tests can stand in.
#[derive(Clone, Copy)]
pub struct Fetchers {
    pub jikan_votes: fn(i64) -> Result<Votes, String>,
    pub anilist_votes: fn(&[i64]) -> Result<HashMap<String, Votes>, String>,
    pub anilist_meta: fn(&[i64]) -> Result<Vec<RecoMeta>, String>,
}

pub const LIVE: Fetchers = Fetchers {
    jikan_votes: crate::jikan::anime::jikan_reco_votes,
    anilist_votes: crate::jikan::anime::anilist_reco_votes,
    anilist_meta: crate::jikan::anime::anilist_reco_meta,
};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await?.map_err(anyhow::Error::msg)
}

fn numeric(ids: impl IntoIterator<Item = String>) -> Vec<i64> {
    ids.into_iter().filter_map(|id| id.parse().ok()).collect()
}

/// Community votes for engaged titles. Jikan first; its first failure hands
/// everything left to AniList, which answers in batches.
async fn refresh_votes(pool: &SqlitePool, fetch: Fetchers) -> Result<()> {
    let fresh = fresh_ids(pool, "votes", VOTES_TTL_SECS).await?;
    let mut todo = numeric(engaged_ids(pool).await?.into_iter().filter(|id| !fresh.contains(id)));
    let wanted = todo.len();
    while let Some(&id) = todo.first() {
        match blocking(move || (fetch.jikan_votes)(id)).await {
            Ok(votes) => save(pool, &id.to_string(), "votes", &Some(votes)).await?,
            Err(e) => {
                log::warn!("Jikan recommendations failed: {}; using AniList", e);
                break;
            }
        }
        todo.remove(0);
    }
    if wanted > 0 {
        log::info!("Community votes: {} titles from Jikan, {} left to AniList", wanted - todo.len(), todo.len());
    }
    for ids in todo.chunks(BATCH) {
        let batch = ids.to_vec();
        let mut votes = blocking(move || (fetch.anilist_votes)(&batch)).await?;
        for id in ids.iter().map(i64::to_string) {
            save(pool, &id, "votes", &votes.remove(&id)).await?;
        }
    }
    Ok(())
}

/// Relations and details for everything the engine may look at.
async fn refresh_meta(pool: &SqlitePool, fetch: Fetchers) -> Result<()> {
    // The second pass picks up earlier parts and vote targets the first one named.
    for _ in 0..2 {
        let mut wanted: Vec<String> =
            sqlx::query_scalar("SELECT id FROM media WHERE media_type = 'anime' ORDER BY updated_at DESC")
                .fetch_all(pool)
                .await?;
        wanted.extend(load::<Votes>(pool, "votes").await?.into_values().flatten().map(|(id, _)| id));
        let started = started_ids(pool).await?;
        for (id, m) in load::<RecoMeta>(pool, "meta").await? {
            let near = m.relations.into_iter().filter(|r| match r.kind.as_str() {
                "PREQUEL" | "PARENT" => true,
                "SEQUEL" => started.contains(&id),
                _ => false,
            });
            wanted.extend(near.map(|r| r.id));
        }
        wanted.extend(discover_anime(pool).await?.into_keys());
        let mut done = fresh_ids(pool, "meta", META_TTL_SECS).await?;
        wanted.retain(|id| done.insert(id.clone()));
        wanted.truncate(MAX_META_PER_PASS);

        for ids in numeric(wanted).chunks(BATCH) {
            let batch = ids.to_vec();
            let found = blocking(move || (fetch.anilist_meta)(&batch)).await?;
            let mut found: HashMap<String, RecoMeta> = found.into_iter().map(|m| (m.item.id.clone(), m)).collect();
            for id in ids.iter().map(i64::to_string) {
                save(pool, &id, "meta", &found.remove(&id)).await?;
            }
        }
    }
    Ok(())
}

/// Fetch whatever is missing or expired. Costs no requests when all is fresh.
/// One half failing does not stop the other; what was fetched is kept.
pub async fn refresh(pool: &SqlitePool, fetch: Fetchers) -> Result<()> {
    sqlx::query("DELETE FROM reco_cache WHERE fetched_at < strftime('%s','now') - ?")
        .bind(DROP_AFTER_SECS)
        .execute(pool)
        .await?;
    let votes = refresh_votes(pool, fetch).await;
    refresh_meta(pool, fetch).await?;
    votes
}

static REFRESHING: AtomicBool = AtomicBool::new(false);
static RETRY_AT: Mutex<Option<Instant>> = Mutex::new(None);

/// Refresh in the background: one at a time, and not again soon after a failure.
pub fn spawn_refresh(pool: SqlitePool) {
    let backing_off = RETRY_AT.lock().unwrap().is_some_and(|at| Instant::now() < at);
    if backing_off || REFRESHING.swap(true, Ordering::SeqCst) {
        return;
    }
    tokio::spawn(async move {
        if let Err(e) = refresh(&pool, LIVE).await {
            log::warn!("Recommendation refresh failed, keeping cached data: {}", e);
            *RETRY_AT.lock().unwrap() = Some(Instant::now() + FAILURE_BACKOFF);
        }
        REFRESHING.store(false, Ordering::SeqCst);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::recommendations::get_content_recommendations;
    use crate::database::Database;
    use crate::jikan::anime::RecoRelation;
    use serde_json::json;

    async fn db() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::new(dir.path().join("t.db")).await.unwrap();
        (dir, db)
    }

    async fn sql(pool: &SqlitePool, q: &str) {
        sqlx::raw_sql(q).execute(pool).await.unwrap();
    }

    async fn media(pool: &SqlitePool, id: i64, title: &str, genres: &str, rating: f64) {
        sqlx::query("INSERT INTO media (id, extension_id, title, media_type, genres, rating) VALUES (?, 'jikan', ?, 'anime', ?, ?)")
            .bind(id.to_string())
            .bind(title)
            .bind(genres)
            .bind(rating)
            .execute(pool)
            .await
            .unwrap();
    }

    /// Two full episodes of an Action title, so the profile and engagement exist.
    async fn watched(pool: &SqlitePool, id: i64, title: &str) {
        media(pool, id, title, r#"["Action"]"#, 8.0).await;
        for ep in 1..=2 {
            sql(pool, &format!("INSERT INTO watch_history (media_id, episode_id, episode_number, progress_seconds, completed) VALUES ('{id}', '{id}-{ep}', {ep}, 1400, 1)")).await;
        }
        sql(pool, &format!("INSERT INTO library (media_id, status) VALUES ('{id}', 'watching')")).await;
        // Another genre in the catalogue, or Action's IDF is zero.
        sql(pool, r#"INSERT OR IGNORE INTO media (id, extension_id, title, media_type, genres) VALUES ('m1', 'x', 'Manga', 'manga', '["Drama"]')"#).await;
    }

    fn item(id: i64, title: &str) -> SearchResult {
        serde_json::from_value(json!({ "id": id.to_string(), "title": title, "rating": 7.5, "genres": ["Action"] })).unwrap()
    }

    async fn relate(pool: &SqlitePool, id: i64, date: i64, relations: &[(&str, i64, i64, &str)]) {
        let relations = relations
            .iter()
            .map(|(kind, id, date, format)| RecoRelation {
                kind: kind.to_string(),
                id: id.to_string(),
                date: Some(*date),
                format: Some(format.to_string()),
            })
            .collect();
        let meta = RecoMeta { item: item(id, "x"), adult: false, date: Some(date), relations };
        save(pool, &id.to_string(), "meta", &Some(meta)).await.unwrap();
    }

    async fn ids(pool: &SqlitePool) -> Vec<String> {
        get_content_recommendations(pool, 50).await.unwrap().into_iter().map(|r| r.media.id).collect()
    }

    const A: &str = r#"["Action"]"#;

    #[tokio::test]
    async fn series_rule_keeps_the_next_part_only() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        for (id, title) in [(2, "Alpha B"), (3, "Alpha C"), (4, "Alpha Movie Cut"), (5, "Alpha Remake"), (11, "Beta Two"), (20, "Gamma"), (31, "Delta After")] {
            media(p, id, title, A, 8.0).await;
        }
        relate(p, 1, 202001, &[("SEQUEL", 2, 202101, "TV"), ("SUMMARY", 4, 202102, "MOVIE")]).await;
        relate(p, 2, 202101, &[("PREQUEL", 1, 202001, "TV"), ("SEQUEL", 3, 202201, "TV")]).await;
        relate(p, 3, 202201, &[("PREQUEL", 2, 202101, "TV")]).await; // part 2 not started
        relate(p, 4, 202102, &[("PARENT", 1, 202001, "TV")]).await; // recap
        relate(p, 5, 202301, &[("ALTERNATIVE", 1, 202001, "TV")]).await; // other cut of a seen title
        relate(p, 11, 202101, &[("PREQUEL", 10, 202001, "TV")]).await; // nothing earlier started
        relate(p, 20, 202001, &[("PREQUEL", 21, 202112, "MOVIE")]).await; // prequel came out later
        relate(p, 31, 202201, &[("PREQUEL", 30, 202103, "OVA")]).await; // OVA links back to a started part
        relate(p, 30, 202103, &[("PREQUEL", 1, 202001, "TV")]).await;
        let got = ids(p).await;
        // 2 and 31 continue the same franchise: exactly one of them is shown.
        assert_eq!(got.iter().filter(|i| ["2", "31"].contains(&i.as_str())).count(), 1, "{got:?}");
        assert!(got.contains(&"20".to_string()), "{got:?}");
        assert_eq!(got.len(), 2, "{got:?}");
    }

    #[tokio::test]
    async fn next_part_takes_the_slot_of_a_better_scored_sibling() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 2, "Alpha Returns").await; // joined at the second series
        media(p, 1, "Alpha", A, 9.5).await;
        media(p, 3, "Alpha Returns Again", A, 7.0).await;
        media(p, 9, "Other", A, 8.0).await;
        relate(p, 1, 200001, &[("SEQUEL", 2, 202001, "TV")]).await;
        relate(p, 2, 202001, &[("PREQUEL", 1, 200001, "TV"), ("SEQUEL", 3, 202101, "TV")]).await;
        relate(p, 3, 202101, &[("PREQUEL", 2, 202001, "TV")]).await;
        assert_eq!(ids(p).await, ["3", "9"]);
    }

    #[tokio::test]
    async fn direct_sequels_beat_side_stories_and_earlier_beats_later() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        for (id, title, rating) in [(2, "Two", 7.0), (3, "Side", 9.5), (4, "Finale", 9.0), (5, "Early side", 8.0)] {
            media(p, id, title, A, rating).await;
        }
        relate(p, 1, 202001, &[("SEQUEL", 2, 202201, "TV")]).await;
        relate(p, 2, 202201, &[("PREQUEL", 1, 202001, "TV")]).await;
        relate(p, 3, 202301, &[("PARENT", 1, 202001, "TV")]).await;
        relate(p, 4, 202401, &[("PREQUEL", 1, 202001, "TV")]).await;
        relate(p, 5, 202101, &[("PARENT", 1, 202001, "TV")]).await;
        assert_eq!(ids(p).await, ["2"]);
    }

    #[tokio::test]
    async fn uncached_titles_accept_library_and_feedback_writes() {
        use crate::database::{feedback::set_feedback, library::{add_to_library, LibraryStatus}};
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        for id in [50, 51] {
            relate(p, id, 202001, &[]).await;
        }
        let page = json!([item(60, "Browse")]);
        crate::database::discover_cache::save_discover_cache(p, "a", &page.to_string(), "anime").await.unwrap();
        save(p, "1", "votes", &Some(vec![("50".to_string(), 9), ("51".to_string(), 8)])).await.unwrap();
        assert_eq!(ids(p).await.len(), 2); // 50 and 51 share a title stem; one slot
        let rows = "SELECT COUNT(*) FROM media";
        // Listing recommendations stores nothing, so genre statistics stay put.
        assert_eq!(sqlx::query_scalar::<_, i64>(rows).fetch_one(p).await.unwrap(), 2);

        add_to_library(p, "50", LibraryStatus::PlanToWatch).await.unwrap();
        add_to_library(p, "60", LibraryStatus::PlanToWatch).await.unwrap();
        set_feedback(p, "51", "disliked").await.unwrap();
        assert_eq!(sqlx::query_scalar::<_, i64>(rows).fetch_one(p).await.unwrap(), 5);
        assert!(ids(p).await.is_empty());
        assert!(add_to_library(p, "404", LibraryStatus::PlanToWatch).await.is_err());
    }

    #[tokio::test]
    async fn sequels_of_started_titles_join_the_pool_unless_given_up() {
        fn next_part(ids: &[i64]) -> Result<Vec<RecoMeta>, String> {
            let before = |id: &i64| RecoRelation { kind: "PREQUEL".into(), id: (id - 1).to_string(), date: Some(202001), format: None };
            Ok(ids
                .iter()
                .map(|id| RecoMeta { item: item(*id, &format!("Next {id} x")), adult: false, date: Some(202101), relations: vec![before(id)] })
                .collect())
        }
        let (_dir, db) = db().await;
        let p = db.pool();
        for (id, title) in [(1, "Alpha"), (11, "Beta"), (21, "Gamma")] {
            watched(p, id, title).await;
            relate(p, id, 202001, &[("SEQUEL", id + 1, 202101, "TV")]).await;
        }
        sql(p, "UPDATE library SET status = 'dropped' WHERE media_id = '11';
                INSERT INTO feedback (media_id, sentiment) VALUES ('21', 'disliked')").await;
        // The sequels are known only as relations: the refresh must fetch them.
        refresh(p, Fetchers { jikan_votes: |_| Ok(vec![]), anilist_votes: unexpected_votes, anilist_meta: next_part }).await.unwrap();
        let recs = get_content_recommendations(p, 50).await.unwrap();
        assert_eq!(recs.iter().map(|r| r.media.id.as_str()).collect::<Vec<_>>(), ["2"]);
        assert_eq!(recs[0].reason, "Continues a series you started");
    }

    #[tokio::test]
    async fn unknown_relations_fall_back_to_the_title() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        for (id, title) in [
            (2, "Alpha 2nd Season"),
            (3, "Beta Season 3"),
            (4, "Gamma: The Final Season"),
            (5, "Delta II"),
            (6, "Epsilon"),
            (7, "Mob 100"),
            (8, "Zeta Recap"),
        ] {
            media(p, id, title, A, 8.0).await;
        }
        let mut got = ids(p).await;
        got.sort();
        assert_eq!(got, ["2", "6", "7"]);
    }

    #[tokio::test]
    async fn pool_is_deduplicated_and_excludes_what_the_user_settled() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        media(p, 2, "Cached", A, 9.0).await;
        media(p, 3, "Disliked", A, 9.0).await;
        media(p, 4, "Planned", A, 9.0).await;
        media(p, 5, "Played outside library", A, 9.0).await;
        sql(p, "INSERT INTO feedback (media_id, sentiment) VALUES ('3', 'disliked');
                INSERT INTO library (media_id, status) VALUES ('4', 'plan_to_watch');
                INSERT INTO watch_history (media_id, episode_id, episode_number, progress_seconds) VALUES ('5', '5-1', 1, 60);").await;
        let mut lewd = item(7, "Lewd");
        lewd.genres = Some(vec!["Action".into(), "Hentai".into()]);
        let page = json!([item(1, "Alpha"), item(2, "Browse copy"), item(3, "Disliked"), item(6, "Browse only"), lewd, item(8, "kaa").id]);
        // A page that does not parse is skipped, not fatal.
        crate::database::discover_cache::save_discover_cache(p, "bad", &page.to_string(), "anime").await.unwrap();
        let page = json!([item(1, "Alpha"), item(2, "Browse copy"), item(3, "Disliked"), item(6, "Browse only"), lewd]);
        for key in ["a", "b"] {
            crate::database::discover_cache::save_discover_cache(p, key, &page.to_string(), "anime").await.unwrap();
        }

        let recs = get_content_recommendations(p, 50).await.unwrap();
        let mut got: Vec<_> = recs.iter().map(|r| r.media.id.as_str()).collect();
        got.sort();
        assert_eq!(got, ["2", "6", "7"]);
        assert_eq!(recs.iter().find(|r| r.media.id == "2").unwrap().media.title, "Cached");

        sql(p, "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('nsfw_filter', '1')").await;
        assert!(!ids(p).await.contains(&"7".to_string()));
    }

    #[tokio::test]
    async fn more_than_500_candidates_are_all_scored() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        for id in 100..700 {
            media(p, id, &format!("Filler {id} x"), A, 7.0).await;
        }
        media(p, 9999, "Best", A, 9.5).await;
        assert_eq!(ids(p).await[0], "9999");
    }

    #[tokio::test]
    async fn feedback_is_bounded_and_genre_count_does_not_win() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        media(p, 2, "Candidate", A, 8.0).await;
        for id in 100..130 {
            media(p, id, &format!("Liked {id} x"), A, 8.0).await;
            sql(p, &format!("INSERT INTO feedback (media_id, sentiment) VALUES ('{id}', 'liked')")).await;
        }
        let score = get_content_recommendations(p, 50).await.unwrap()[0].score;
        // Genre weight 1 + at most 0.3 of feedback + rating + 0.5 per tenfold typical popularity.
        assert!((score - (1.0 + 0.3 + 8.0 + 0.5 * 70_000_f64.log10())).abs() < 1e-6, "{score}");
    }

    /// A released part `id` that follows `before` by `kind`, with this status and format.
    async fn part(pool: &SqlitePool, id: i64, kind: &str, before: i64, status: &str, format: &str) {
        let mut item = item(id, &format!("Part {id} x"));
        (item.status, item.media_type) = (Some(status.into()), Some(format.into()));
        let relations = vec![RecoRelation { kind: kind.into(), id: before.to_string(), date: Some(202001), format: Some("TV".into()) }];
        media(pool, id, &format!("Part {id} x"), A, 6.5).await;
        save(pool, &id.to_string(), "meta", &Some(RecoMeta { item, adult: false, date: Some(202101), relations })).await.unwrap();
    }

    #[tokio::test]
    async fn next_parts_are_lifted_one_per_block() {
        let (_dir, db) = db().await;
        let p = db.pool();
        for id in 1..=7 {
            watched(p, id * 10, &format!("Series {id} x")).await;
        }
        for id in 100..130 {
            media(p, id, &format!("Filler {id} x"), A, 8.0).await;
        }
        for id in [11, 21, 31] {
            part(p, id, "PREQUEL", id - 1, "Completed", "TV").await;
        }
        part(p, 41, "PARENT", 40, "Completed", "TV").await; // side story
        part(p, 51, "PREQUEL", 50, "Not Yet Released", "TV").await;
        part(p, 61, "PREQUEL", 60, "Completed", "OVA").await;
        part(p, 71, "PREQUEL", 70, "Completed", "TV").await;
        sql(p, "UPDATE library SET status = 'on_hold' WHERE media_id = '70'").await;

        // On hold, dropped and disliked series are not followed, whatever else is known of them.
        sql(p, "UPDATE library SET status = 'dropped' WHERE media_id = '60';
                INSERT INTO feedback (media_id, sentiment) VALUES ('50', 'disliked')").await;
        let followed = followed_ids(p, &engaged_ids(p).await.unwrap()).await.unwrap();
        assert_eq!(followed, HashSet::from(["10", "20", "30", "40"].map(String::from)));
        sql(p, "UPDATE library SET status = 'watching' WHERE media_id = '60'; DELETE FROM feedback").await;

        let got = ids(p).await;
        let place = |id: &str| got.iter().position(|g| g == id).unwrap() + 1;
        assert_eq!([place("11"), place("21"), place("31")], [5, 10, 15], "{got:?}");
        for id in ["41", "51", "61", "71"] {
            assert!(place(id) > 33, "{id} lifted: {got:?}");
        }

        // One that ranks first by itself stays there, and the block takes no second one.
        sql(p, "UPDATE media SET rating = 9.5 WHERE id IN ('21', '31')").await;
        let got = ids(p).await;
        let places: Vec<_> = ["21", "31", "11"].iter().map(|id| got.iter().position(|g| g == id).unwrap() + 1).collect();
        assert_eq!(places, [1, 6, 15], "{got:?}");
        let recs = get_content_recommendations(p, 50).await.unwrap();
        assert!(recs.windows(2).all(|w| w[0].score >= w[1].score));
    }

    #[tokio::test]
    async fn skipped_seasons_are_listed_but_not_lifted() {
        async fn sequel(pool: &SqlitePool, id: i64, next: i64) {
            let mut meta = load::<RecoMeta>(pool, "meta").await.unwrap().remove(&id.to_string()).unwrap();
            meta.relations.push(RecoRelation { kind: "SEQUEL".into(), id: next.to_string(), date: Some(202201), format: Some("TV".into()) });
            save(pool, &id.to_string(), "meta", &Some(meta)).await.unwrap();
        }
        let (_dir, db) = db().await;
        let p = db.pool();
        for id in [10, 13, 20, 24, 30, 40] {
            watched(p, id, &format!("Series {id} x")).await;
        }
        for id in 100..130 {
            media(p, id, &format!("Filler {id} x"), A, 8.0).await;
        }
        for id in [11, 21, 31, 41] {
            part(p, id, "PREQUEL", id - 1, "Completed", "TV").await;
        }
        sequel(p, 11, 13).await; // later part started
        sequel(p, 21, 22).await; // started two links on, past a film
        part(p, 22, "PREQUEL", 21, "Completed", "Movie").await;
        sequel(p, 22, 24).await;
        sequel(p, 31, 32).await; // only planned; the links go round in a circle
        part(p, 32, "PREQUEL", 31, "Completed", "TV").await;
        sequel(p, 32, 31).await;
        sql(p, "INSERT INTO library (media_id, status) VALUES ('32', 'plan_to_watch')").await;
        sequel(p, 41, 42).await; // no data on what follows

        let got = ids(p).await;
        let place = |id: &str| got.iter().position(|g| g == id).unwrap() + 1;
        assert_eq!([place("31"), place("41")], [5, 10], "{got:?}");
        assert!(place("11") > 32 && place("21") > 32, "{got:?}");
    }

    #[tokio::test]
    async fn popularity_counts_and_a_missing_one_is_neutral() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        for (id, users) in [(2, Some(1_000)), (3, None), (4, Some(500_000)), (6, Some(0))] {
            media(p, id, &format!("Title {id} x"), A, 8.0).await;
            let mut item = item(id, "x");
            item.popularity = users;
            // Rows cached without the field still load.
            let mut row = serde_json::to_value(RecoMeta { item, adult: false, date: None, relations: vec![] }).unwrap();
            if users.is_none() {
                row["item"].as_object_mut().unwrap().remove("popularity");
            }
            save(p, &id.to_string(), "meta", &Some(row)).await.unwrap();
        }
        // No cached details at all. The browse value is a rank here, so it must not count.
        let mut browse = item(5, "Title 5 x");
        (browse.rating, browse.popularity) = (Some(8.0), Some(1));
        crate::database::discover_cache::save_discover_cache(p, "a", &json!([browse]).to_string(), "anime").await.unwrap();
        assert_eq!(ids(p).await, ["4", "3", "5", "2", "6"]);
    }

    #[tokio::test]
    async fn disliked_genres_neither_qualify_nor_explain() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        media(p, 2, "Disliked", r#"["Horror"]"#, 8.0).await;
        media(p, 3, "Only horror", r#"["Horror"]"#, 9.0).await;
        media(p, 4, "Mixed", r#"["Horror", "Action"]"#, 8.0).await;
        media(p, 5, "Plain", A, 8.0).await;
        sql(p, "INSERT INTO feedback (media_id, sentiment) VALUES ('2', 'disliked')").await;
        let recs = get_content_recommendations(p, 50).await.unwrap();
        assert_eq!(recs.iter().map(|r| r.media.id.as_str()).collect::<Vec<_>>(), ["5", "4"]);
        assert_eq!(recs[1].reason, "Because you like Action");
    }

    fn down_one(_: i64) -> Result<Votes, String> {
        Err("Jikan request failed: down".into())
    }
    fn down_votes(_: &[i64]) -> Result<HashMap<String, Votes>, String> {
        Err("AniList request failed: down".into())
    }
    fn down_meta(_: &[i64]) -> Result<Vec<RecoMeta>, String> {
        Err("AniList request failed: down".into())
    }
    fn some_votes(ids: &[i64]) -> Result<HashMap<String, Votes>, String> {
        assert_eq!(ids, [1]);
        Ok(HashMap::from([("1".to_string(), vec![("50".to_string(), 9)])]))
    }
    fn some_meta(ids: &[i64]) -> Result<Vec<RecoMeta>, String> {
        Ok(ids.iter().map(|id| RecoMeta { item: item(*id, &format!("Title {id} x")), adult: false, date: None, relations: vec![] }).collect())
    }
    fn unexpected_votes(_: &[i64]) -> Result<HashMap<String, Votes>, String> {
        panic!("nothing should be fetched")
    }
    fn unexpected_meta(_: &[i64]) -> Result<Vec<RecoMeta>, String> {
        panic!("nothing should be fetched")
    }

    #[tokio::test]
    async fn community_titles_arrive_by_fallback_and_survive_an_outage() {
        let (_dir, db) = db().await;
        let p = db.pool();
        watched(p, 1, "Alpha").await;
        media(p, 2, "Cached", A, 8.0).await;
        let down = Fetchers { jikan_votes: down_one, anilist_votes: down_votes, anilist_meta: down_meta };

        // Both services failing: an error for the log, and the list still works.
        assert!(refresh(p, down).await.is_err());
        assert_eq!(ids(p).await, ["2"]);

        // Jikan down, AniList up: the community title joins, ranked by its votes.
        refresh(p, Fetchers { jikan_votes: down_one, anilist_votes: some_votes, anilist_meta: some_meta }).await.unwrap();
        let recs = get_content_recommendations(p, 50).await.unwrap();
        assert_eq!(recs[0].media.id, "50");
        assert_eq!(recs[0].reason, "Fans of Alpha recommend it");
        assert_eq!(recs.len(), 2);

        // Fresh cache: no requests at all.
        refresh(p, Fetchers { jikan_votes: down_one, anilist_votes: unexpected_votes, anilist_meta: unexpected_meta }).await.unwrap();

        // Expired cache and both down: the old data keeps serving.
        sql(p, "UPDATE reco_cache SET fetched_at = fetched_at - 40 * 86400").await;
        assert!(refresh(p, down).await.is_err());
        assert_eq!(ids(p).await, ["50", "2"]);
    }
}

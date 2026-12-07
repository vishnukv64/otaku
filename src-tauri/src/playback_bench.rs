// Live timing of the click → first-segment path, step by step, through the
// same code the app runs: Jikan details, provider title resolution (one
// search per title variant, like resolveAnikotoSlug), getSources, then the
// manifest/playlist/segments through the local video server like hls.js and
// shaka request them. Hits the real hosts, so it is ignored by default:
//
//   cargo test --lib playback_bench -- --ignored --nocapture --test-threads=1
//
// BENCH_SERIAL_RESOLVE=1 runs the title searches one after another (the old
// frontend behaviour) instead of all at once.

use crate::extensions::{Extension, ExtensionRuntime};
use crate::video_server::VideoServer;
use std::time::{Duration, Instant};

fn extension(file: &str) -> Extension {
    let path = format!("{}/../src/extensions/{}", env!("CARGO_MANIFEST_DIR"), file);
    let ts = std::fs::read_to_string(&path).unwrap();
    let start = ts.find("String.raw`").unwrap() + "String.raw`".len();
    let end = ts.rfind('`').unwrap();
    Extension::from_code(&ts[start..end]).unwrap()
}

fn ms(d: Duration) -> String {
    format!("{:>6} ms", d.as_millis())
}

/// The title variants resolveAnikotoSlug searches for (english, romaji, native,
/// synonyms, deduped case-insensitively, at most 8).
fn queries(d: &crate::extensions::MediaDetails) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    [d.english_name.clone(), Some(d.title.clone()), d.native_name.clone()]
        .into_iter()
        .flatten()
        .chain(d.title_synonyms.clone().unwrap_or_default())
        .filter(|t| !t.trim().is_empty() && seen.insert(t.to_lowercase()))
        .take(8)
        .collect()
}

fn resolve(ext: &Extension, qs: &[String]) -> Duration {
    let t = Instant::now();
    let search = |q: String| {
        let ext = ext.clone();
        move || ExtensionRuntime::new(ext).unwrap().search(&q, 1).map(|r| r.results.len()).unwrap_or(0)
    };
    if std::env::var("BENCH_SERIAL_RESOLVE").is_ok() {
        for q in qs {
            search(q.clone())();
        }
    } else {
        std::thread::scope(|s| {
            let hs: Vec<_> = qs.iter().map(|q| s.spawn(search(q.clone()))).collect();
            for h in hs {
                h.join().unwrap();
            }
        });
    }
    t.elapsed()
}

struct Proxy {
    base: String,
    token: String,
    referrer: String,
    http: reqwest::Client,
}

impl Proxy {
    async fn start(referrer: &str) -> Self {
        let server = VideoServer::new(std::env::temp_dir());
        let (port, token) = (server.port(), server.access_token().to_string());
        tokio::spawn(server.start());
        tokio::time::sleep(Duration::from_millis(300)).await;
        Self { base: format!("http://127.0.0.1:{}", port), token, referrer: referrer.into(), http: reqwest::Client::new() }
    }

    fn url(&self, route: &str, upstream: &str) -> String {
        format!(
            "{}/{}?token={}&url={}&referrer={}",
            self.base,
            route,
            self.token,
            urlencoding::encode(upstream),
            urlencoding::encode(&self.referrer)
        )
    }

    async fn get(&self, url: &str, range: Option<&str>) -> (Duration, Vec<u8>) {
        let t = Instant::now();
        let mut req = self.http.get(url);
        if let Some(r) = range {
            req = req.header("Range", r);
        }
        let r = req.send().await.unwrap();
        assert!(r.status().is_success(), "{} for {}", r.status(), url);
        let body = r.bytes().await.unwrap().to_vec();
        (t.elapsed(), body)
    }
}

/// Lines of a rewritten playlist that point back at the local server.
fn entries(body: &[u8]) -> Vec<String> {
    String::from_utf8_lossy(body).lines().filter(|l| l.starts_with('/')).map(str::to_string).collect()
}

async fn kaa(mal_id: i64, episode: u32) {
    println!("\n== KAA MAL {} ep{}", mal_id, episode);
    let total = Instant::now();
    let t = Instant::now();
    let details = tokio::task::spawn_blocking(move || crate::jikan::anime::anime_details(mal_id)).await.unwrap().unwrap();
    println!("jikan details      {}  ({} episodes)", ms(t.elapsed()), details.episodes.len());

    let ext = extension("kaa-extension.ts");
    let qs = queries(&details);
    let e = ext.clone();
    let d = tokio::task::spawn_blocking(move || resolve(&e, &qs)).await.unwrap();
    println!("resolve slug       {}  ({} searches)", ms(d), queries(&details).len());
    // The slug itself: top KAA hit for the romaji title (not timed; resolve above is).
    let (e, title) = (ext.clone(), details.title.clone());
    let slug = tokio::task::spawn_blocking(move || ExtensionRuntime::new(e).unwrap().search(&title, 1).unwrap())
        .await
        .unwrap()
        .results
        .first()
        .expect("no KAA match")
        .id
        .clone();
    println!("slug               {}", slug);

    let t = Instant::now();
    let id = format!("{}::{}", slug, episode);
    let sources = tokio::task::spawn_blocking(move || ExtensionRuntime::new(ext).unwrap().get_sources(&id)).await.unwrap().unwrap();
    println!("getSources         {}  ({} sources)", ms(t.elapsed()), sources.sources.len());
    for s in &sources.sources {
        println!("  {} {}", s.server, s.audio_locale.as_deref().unwrap_or("?"));
    }
    let (t, e, id) = (Instant::now(), extension("kaa-extension.ts"), format!("{}::{}::ja-JP", slug, episode));
    let sub = tokio::task::spawn_blocking(move || ExtensionRuntime::new(e).unwrap().get_sources(&id)).await.unwrap().unwrap();
    println!("getSources ja-JP   {}  ({} sources)", ms(t.elapsed()), sub.sources.len());
    let src = sources.sources.first().expect("no sources");
    let click_to_sources = total.elapsed() - t.elapsed();

    let proxy = Proxy::start(src.referrer.as_deref().unwrap_or("https://krussdomi.com/")).await;
    let (d, master) = proxy.get(&proxy.url("hls", &src.url), None).await;
    println!("master playlist    {}", ms(d));
    let variant = entries(&master).into_iter().find(|l| l.starts_with("/hls")).expect("no variant");
    let (d, playlist) = proxy.get(&format!("{}{}", proxy.base, variant), None).await;
    println!("variant playlist   {}", ms(d));
    let segs = entries(&playlist);
    let mut first = Duration::ZERO;
    for (i, seg) in segs.iter().take(3).enumerate() {
        let (d, body) = proxy.get(&format!("{}{}", proxy.base, seg), None).await;
        println!("segment {}          {}  ({} KB)", i + 1, ms(d), body.len() / 1024);
        if i == 0 {
            first = total.elapsed();
        }
    }
    println!("click → sources    {}", ms(click_to_sources));
    println!("click → segment 1  {}", ms(first));
    // A seek lands on a segment nothing has fetched yet.
    let (d, _) = proxy.get(&format!("{}{}", proxy.base, segs[segs.len() / 2]), None).await;
    println!("seek (mid segment) {}", ms(d));
}

async fn hstream(slug: &str) {
    println!("\n== hstream {}::1", slug);
    let ext = extension("hstream-extension.ts");
    let total = Instant::now();
    let id = format!("{}::1", slug);
    let sources = tokio::task::spawn_blocking(move || ExtensionRuntime::new(ext).unwrap().get_sources(&id)).await.unwrap().unwrap();
    println!("getSources         {}  ({} sources)", ms(total.elapsed()), sources.sources.len());
    let src = sources.sources.first().expect("no sources");
    let proxy = Proxy::start(src.referrer.as_deref().unwrap_or("https://hstream.moe/")).await;
    let base = src.url.replace("manifest.mpd", "");
    let (d, _) = proxy.get(&proxy.url("proxy", &src.url), None).await;
    println!("manifest.mpd       {}", ms(d));
    let (d, _) = proxy.get(&proxy.url("proxy", &format!("{}chunks/init-stream0.webp", base)), None).await;
    println!("init segment       {}", ms(d));
    for n in 1..=3 {
        let (d, body) = proxy.get(&proxy.url("proxy", &format!("{}chunks/chunk-stream0-{:05}.webp", base, n)), None).await;
        println!("chunk {}            {}  ({} KB)", n, ms(d), body.len() / 1024);
        if n == 1 {
            println!("click → chunk 1    {}", ms(total.elapsed()));
        }
    }
    let (d, _) = proxy.get(&proxy.url("proxy", &format!("{}chunks/chunk-stream0-{:05}.webp", base, 40)), None).await;
    println!("seek (chunk 40)    {}", ms(d));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "live: hits Jikan, kaa.lt, krussdomi and hstream"]
async fn playback_bench() {
    kaa(52991, 1).await;
    kaa(1735, 1).await;
    hstream("overflow").await;
}

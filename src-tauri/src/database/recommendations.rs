// Recommendations Module
//
// TF-IDF genre scoring engine for content-based recommendations.
// Builds a user preference vector from watch history, then scores
// cached media by genre overlap to surface personalized suggestions.

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use anyhow::Result;
use std::collections::{HashMap, HashSet};

use super::media::MediaEntry;
use super::reco_sources::{self, Claim, SeriesRule};
use crate::extensions::types::SearchResult;
use crate::jikan::anime::{RecoMeta, Votes};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenrePreference {
    pub genre: String,
    pub tf: f64,
    pub idf: f64,
    pub tfidf: f64,
    pub weight: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecommendationEntry {
    pub media: MediaEntry,
    pub score: f64,
    pub reason: String,
    pub matched_genres: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimilarToGroup {
    pub source_title: String,
    pub source_cover_url: Option<String>,
    pub source_id: String,
    pub recommendations: Vec<RecommendationEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserGenreProfile {
    pub top_genres: Vec<GenrePreference>,
    pub total_watch_time_seconds: f64,
    pub total_series: i32,
}

/// Helper: parse genres JSON array string into a Vec<String>.
fn parse_genres(genres_json: &Option<String>) -> Vec<String> {
    match genres_json {
        Some(s) if !s.is_empty() => {
            serde_json::from_str::<Vec<String>>(s).unwrap_or_default()
        }
        _ => Vec::new(),
    }
}

/// Helper: construct a MediaEntry from a sqlx Row using the `m.*` column pattern.
fn media_entry_from_row(row: &sqlx::sqlite::SqliteRow) -> MediaEntry {
    use sqlx::Row;
    MediaEntry {
        id: row.get("id"),
        extension_id: row.get("extension_id"),
        title: row.get("title"),
        english_name: row.get("english_name"),
        native_name: row.get("native_name"),
        description: row.get("description"),
        cover_url: row.get("cover_url"),
        banner_url: row.get("banner_url"),
        trailer_url: row.get("trailer_url"),
        media_type: row.get("media_type"),
        content_type: row.get("content_type"),
        status: row.get("status"),
        year: row.get("year"),
        rating: row.get("rating"),
        episode_count: row.get("episode_count"),
        episode_duration: row.get("episode_duration"),
        season_quarter: row.get("season_quarter"),
        season_year: row.get("season_year"),
        aired_start_year: row.get("aired_start_year"),
        aired_start_month: row.get("aired_start_month"),
        aired_start_date: row.get("aired_start_date"),
        genres: row.get("genres"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}

async fn build_feedback_genre_adjustments(pool: &SqlitePool) -> Result<HashMap<String, f64>> {
    use sqlx::Row;

    let rows = sqlx::query(
        r#"
        SELECT f.sentiment, m.genres
        FROM feedback f
        JOIN media m ON f.media_id = m.id
        WHERE m.media_type = 'anime'
          AND m.genres IS NOT NULL
          AND m.genres != '[]'
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut adjustments = HashMap::new();

    for row in rows {
        let sentiment: String = row.get("sentiment");
        let genres_json: Option<String> = row.get("genres");
        let delta = match sentiment.as_str() {
            "liked" => 0.2,
            "disliked" => -0.3,
            _ => 0.0,
        };

        if delta == 0.0 {
            continue;
        }

        for genre in parse_genres(&genres_json) {
            *adjustments.entry(genre).or_insert(0.0) += delta;
        }
    }

    Ok(adjustments)
}

/// Build a TF-IDF genre preference vector from the user's watch history.
///
/// TF (term frequency): time-weighted genre engagement with recency decay.
///   For each watch_history row we compute `progress_seconds * 0.95^(days_ago / 30)`
///   then sum per genre across all watched media.
///
/// IDF (inverse document frequency): `ln(total_media_with_genres / media_per_genre)`
///   computed from the full media catalogue so niche genres get a boost.
///
/// The final weight is TF*IDF normalized to [0, 1].
pub async fn build_genre_profile(pool: &SqlitePool) -> Result<UserGenreProfile> {
    // Step 1: Fetch raw watch data with timestamps and genres
    let rows = sqlx::query(
        r#"
        SELECT w.progress_seconds, w.last_watched, m.genres
        FROM watch_history w
        JOIN media m ON w.media_id = m.id
        WHERE m.genres IS NOT NULL AND w.progress_seconds > 0
        "#
    )
    .fetch_all(pool)
    .await?;

    use sqlx::Row;

    let now = chrono::Local::now().naive_local();
    let mut genre_tf: HashMap<String, f64> = HashMap::new();
    let mut total_watch_time: f64 = 0.0;
    let mut media_ids_seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    for row in &rows {
        let progress: f64 = row.get("progress_seconds");
        let last_watched: Option<String> = row.get("last_watched");
        let genres_json: Option<String> = row.get("genres");

        total_watch_time += progress;

        // Compute recency decay: 0.95^(days_ago / 30)
        let decay = match &last_watched {
            Some(ts) => {
                // Parse timestamp — try multiple formats since SQLite stores local time
                let parsed = chrono::NaiveDateTime::parse_from_str(ts, "%Y-%m-%d %H:%M:%S")
                    .or_else(|_| chrono::NaiveDateTime::parse_from_str(ts, "%Y-%m-%dT%H:%M:%S"))
                    .or_else(|_| chrono::NaiveDateTime::parse_from_str(ts, "%Y-%m-%d %H:%M:%S%.f"));
                match parsed {
                    Ok(dt) => {
                        let days_ago = (now - dt).num_seconds() as f64 / 86400.0;
                        0.95_f64.powf(days_ago / 30.0)
                    }
                    Err(_) => 1.0,
                }
            }
            None => 1.0,
        };

        let weighted = progress * decay;

        for genre in parse_genres(&genres_json) {
            *genre_tf.entry(genre).or_insert(0.0) += weighted;
        }
    }

    // Count unique media in watch history for total_series
    {
        let series_rows = sqlx::query(
            "SELECT DISTINCT media_id FROM watch_history"
        )
        .fetch_all(pool)
        .await?;

        for row in &series_rows {
            let mid: String = row.get("media_id");
            media_ids_seen.insert(mid);
        }
    }

    // Step 2: Compute IDF from the media catalogue
    let total_with_genres: f64 = {
        let row = sqlx::query(
            "SELECT COUNT(*) as cnt FROM media WHERE genres IS NOT NULL AND genres != '[]'"
        )
        .fetch_one(pool)
        .await?;
        let cnt: i32 = row.get("cnt");
        cnt as f64
    };

    // Count media per genre
    let genre_doc_rows = sqlx::query(
        r#"
        SELECT j.value as genre, COUNT(DISTINCT m.id) as doc_count
        FROM media m, json_each(m.genres) j
        WHERE m.genres IS NOT NULL
        GROUP BY j.value
        "#
    )
    .fetch_all(pool)
    .await?;

    let mut genre_doc_count: HashMap<String, f64> = HashMap::new();
    for row in &genre_doc_rows {
        let genre: String = row.get("genre");
        let count: i32 = row.get("doc_count");
        genre_doc_count.insert(genre, count as f64);
    }

    // Step 3: Combine TF * IDF
    let mut genre_scores: Vec<GenrePreference> = Vec::new();
    let mut max_tfidf: f64 = 0.0;

    for (genre, tf) in &genre_tf {
        let doc_count = genre_doc_count.get(genre).copied().unwrap_or(1.0);
        let idf = if total_with_genres > 0.0 && doc_count > 0.0 {
            (total_with_genres / doc_count).ln()
        } else {
            0.0
        };
        let tfidf = tf * idf;
        if tfidf > max_tfidf {
            max_tfidf = tfidf;
        }
        genre_scores.push(GenrePreference {
            genre: genre.clone(),
            tf: *tf,
            idf,
            tfidf,
            weight: 0.0, // will be normalized below
        });
    }

    // Normalize weights to [0, 1]
    for pref in &mut genre_scores {
        pref.weight = if max_tfidf > 0.0 { pref.tfidf / max_tfidf } else { 0.0 };
    }

    // Sort descending by weight
    genre_scores.sort_by(|a, b| b.weight.partial_cmp(&a.weight).unwrap_or(std::cmp::Ordering::Equal));

    Ok(UserGenreProfile {
        top_genres: genre_scores,
        total_watch_time_seconds: total_watch_time,
        total_series: media_ids_seen.len() as i32,
    })
}

/// Weights from the 2026-12 holdout evaluation. Higher rating and popularity weights score
/// better still there, but turn the list into a chart.
const FEEDBACK_WEIGHT: f64 = 0.3;
const RATING_WEIGHT: f64 = 1.0;
const COMMUNITY_WEIGHT: f64 = 0.3;
/// Per tenfold more AniList users.
const POPULARITY_WEIGHT: f64 = 0.5;
/// About the median of a real candidate pool, so an unknown popularity neither helps nor hurts.
const TYPICAL_POPULARITY: i32 = 70_000;
/// Each block of this many places holds one next part of a followed series, while there are any.
const NEXT_PART_EVERY: usize = 5;

/// Genres the app treats as adult (NSFW_GENRES in src/utils/nsfw-filter.ts).
const ADULT_GENRES: [&str; 8] =
    ["hentai", "ecchi", "adult", "mature", "erotica", "smut", "adult cast", "sexual violence"];

/// A browse or community result in the shape of a `media` row. Opening its
/// detail page stores the real row.
pub(super) fn media_entry_from_search(item: SearchResult) -> MediaEntry {
    // Search results lead with the English title and keep romaji as a synonym; media rows do the reverse.
    let romaji = item.title_synonyms.and_then(|s| s.into_iter().next());
    MediaEntry {
        id: item.id,
        extension_id: "jikan".to_string(),
        english_name: romaji.is_some().then(|| item.title.clone()),
        title: romaji.unwrap_or(item.title),
        native_name: item.native_name,
        description: item.description,
        cover_url: item.cover_url,
        banner_url: None,
        trailer_url: item.trailer_url,
        media_type: "anime".to_string(),
        content_type: item.media_type,
        status: item.status,
        year: item.year.map(|y| y as i32),
        rating: item.rating.map(f64::from),
        episode_count: item.available_episodes.map(|e| e as i32),
        episode_duration: None,
        season_quarter: None,
        season_year: None,
        aired_start_year: None,
        aired_start_month: None,
        aired_start_date: None,
        // AniList's name for the genre MAL calls Suspense, which the profile is built from.
        genres: item.genres.and_then(|g| {
            let g: Vec<&str> = g.iter().map(|g| if g == "Thriller" { "Suspense" } else { g }).collect();
            serde_json::to_string(&g).ok()
        }),
        created_at: String::new(),
        updated_at: String::new(),
    }
}

fn titles(media: &MediaEntry) -> Vec<&str> {
    std::iter::once(media.title.as_str()).chain(media.english_name.as_deref()).collect()
}

/// Rank anime the user has not started by genre taste, rating, popularity and what
/// fans of their engaged titles recommend. Next parts of followed series are lifted, one per block.
///
/// Candidates come from `media`, the browse cache, community recommendations and
/// direct sequels of started titles, rated above 6.0. Library, started, disliked and (when hidden) adult titles are
/// left out, the series rule applies, and each franchise appears once.
pub async fn get_content_recommendations(
    pool: &SqlitePool,
    limit: i32,
) -> Result<Vec<RecommendationEntry>> {
    use sqlx::Row;

    let mut genre_weights: HashMap<String, f64> =
        build_genre_profile(pool).await?.top_genres.into_iter().map(|g| (g.genre, g.weight)).collect();

    // Feedback is scaled to its strongest genre, so more thumbs never outweigh watching.
    let feedback = build_feedback_genre_adjustments(pool).await?;
    let strongest = feedback.values().fold(0.0_f64, |max, v| max.max(v.abs()));
    if strongest > 0.0 {
        for (genre, adjustment) in &feedback {
            *genre_weights.entry(genre.clone()).or_insert(0.0) += FEEDBACK_WEIGHT * adjustment / strongest;
        }
    }

    let meta: HashMap<String, RecoMeta> = reco_sources::load(pool, "meta").await?;
    let votes: HashMap<String, Votes> = reco_sources::load(pool, "votes").await?;
    // Per target: summed score, and the engaged title with the most votes for it.
    let mut community: HashMap<&str, (f64, i64, &str)> = HashMap::new();
    let engaged = reco_sources::engaged_ids(pool).await?;
    for source in &engaged {
        for (id, count) in votes.get(source).into_iter().flatten().filter(|(_, count)| *count > 0) {
            let entry = community.entry(id).or_insert((0.0, 0, source));
            entry.0 += (*count as f64).ln_1p();
            if *count > entry.1 {
                (entry.1, entry.2) = (*count, source);
            }
        }
    }

    if genre_weights.is_empty() && community.is_empty() {
        return Ok(Vec::new());
    }

    let started = reco_sources::started_ids(pool).await?;
    let given_up = reco_sources::given_up_ids(pool).await?;
    let continuing: HashSet<String> = started.difference(&given_up).cloned().collect();
    let sequels = continuing
        .iter()
        .filter_map(|id| meta.get(id))
        .flat_map(|m| &m.relations)
        .filter(|r| r.kind == "SEQUEL")
        .map(|r| r.id.as_str());

    // media rows win over browse results, which win over cached catalogue details.
    let mut pool_items: HashMap<String, MediaEntry> = HashMap::new();
    for id in community.keys().copied().chain(sequels) {
        if let Some(m) = meta.get(id) {
            pool_items.insert(id.to_string(), media_entry_from_search(m.item.clone()));
        }
    }
    for (id, item) in reco_sources::discover_anime(pool).await? {
        pool_items.insert(id, media_entry_from_search(item));
    }
    for row in &sqlx::query("SELECT * FROM media WHERE media_type = 'anime'").fetch_all(pool).await? {
        let media = media_entry_from_row(row);
        pool_items.insert(media.id.clone(), media);
    }

    let started_titles: Vec<String> = continuing
        .iter()
        .filter_map(|id| pool_items.get(id))
        .flat_map(|m| titles(m).into_iter().map(str::to_string).collect::<Vec<_>>())
        .collect();
    let series = SeriesRule::new(&meta, &started, &continuing, started_titles);
    let names: HashMap<&str, String> = engaged
        .iter()
        .filter_map(|id| pool_items.get(id).map(|m| (id.as_str(), m.english_name.clone().unwrap_or_else(|| m.title.clone()))))
        .collect();

    let excluded: HashSet<String> = sqlx::query(
        "SELECT media_id FROM library UNION SELECT media_id FROM feedback WHERE sentiment = 'disliked'",
    )
    .fetch_all(pool)
    .await?
    .iter()
    .map(|r| r.get("media_id"))
    .collect();
    let hide_adult = sqlx::query_scalar::<_, String>("SELECT value FROM app_settings WHERE key = 'nsfw_filter'")
        .fetch_optional(pool)
        .await?
        .is_some_and(|v| v == "1");

    let mut scored: Vec<(RecommendationEntry, Claim)> = Vec::new();

    for (id, media) in pool_items {
        let rating = media.rating.unwrap_or(0.0);
        let genres = parse_genres(&media.genres);
        if rating <= 6.0 || genres.is_empty() || excluded.contains(&id) || started.contains(&id) {
            continue;
        }
        let adult = meta.get(&id).is_some_and(|m| m.adult)
            || genres.iter().any(|g| ADULT_GENRES.contains(&g.to_lowercase().as_str()));
        if hide_adult && adult {
            continue;
        }
        let Some(claim) = series.place(&id, &titles(&media)) else { continue };

        let weight = |g: &String| genre_weights.get(g).copied().unwrap_or(0.0);
        // Disliked genres pull the score down but are no reason to recommend.
        let matched: Vec<String> = genres.iter().filter(|g| weight(g) > 0.0).cloned().collect();
        let fans = community.get(id.as_str());
        if matched.is_empty() && fans.is_none() {
            continue;
        }

        let genre_score = genres.iter().map(weight).sum::<f64>() / (genres.len() as f64).sqrt();
        // Only `meta` counts AniList users; in browse results the field can be a MAL rank.
        let popularity = meta.get(&id).and_then(|m| m.item.popularity).unwrap_or(TYPICAL_POPULARITY);
        let score = genre_score
            + RATING_WEIGHT * rating
            + POPULARITY_WEIGHT * f64::from(popularity.max(1)).log10()
            + COMMUNITY_WEIGHT * fans.map_or(0.0, |f| f.0);

        let reason = match fans.and_then(|f| names.get(f.2)) {
            _ if claim.0 != reco_sources::UNLINKED => "Continues a series you started".to_string(),
            Some(source) => format!("Fans of {} recommend it", source),
            None => format!("Because you like {}", matched.iter().take(3).map(String::as_str).collect::<Vec<_>>().join(", ")),
        };

        scored.push((RecommendationEntry { media, score, reason, matched_genres: matched }, claim));
    }

    // The id breaks ties so the list does not reshuffle between loads.
    scored.sort_by(|(a, _), (b, _)| b.score.total_cmp(&a.score).then_with(|| a.media.id.cmp(&b.media.id)));

    // One slot per franchise. The next part of a started series takes it over at the
    // same rank: votes and ratings favour first seasons the user is already past.
    let mut kept: Vec<(RecommendationEntry, Claim)> = Vec::new();
    let mut slots: HashMap<String, usize> = HashMap::new();
    for (mut entry, claim) in scored {
        let keys = series.franchise_keys(&entry.media.id, &titles(&entry.media));
        let slot = keys.iter().find_map(|k| slots.get(k)).copied().unwrap_or(kept.len());
        for key in keys {
            slots.entry(key).or_insert(slot);
        }
        match kept.get_mut(slot) {
            None => kept.push((entry, claim)),
            Some((held, held_claim)) if claim < *held_claim => {
                entry.score = held.score;
                (*held, *held_claim) = (entry, claim);
            }
            Some(_) => {}
        }
    }

    // Votes and popularity favour first seasons, so most next parts would never reach the
    // top. One per block, at its own rank or else in the last place, lifts them without
    // letting them fill the list.
    let followed = reco_sources::followed_ids(pool, &engaged).await?;
    let (next, rest): (Vec<_>, Vec<_>) =
        kept.into_iter().map(|(entry, _)| entry).partition(|e| series.is_next_part(&e.media.id, &followed));
    let (mut next, mut rest) = (next.into_iter().peekable(), rest.into_iter().peekable());
    let mut list: Vec<RecommendationEntry> = Vec::new();
    let mut block_has_next = false;
    while list.len() < limit.max(0) as usize {
        let place = list.len() % NEXT_PART_EVERY;
        block_has_next &= place != 0;
        let take_next = match (next.peek(), rest.peek()) {
            (Some(n), Some(r)) => !block_has_next && (place == NEXT_PART_EVERY - 1 || n.score >= r.score),
            (Some(_), None) => true,
            (None, Some(_)) => false,
            (None, None) => break,
        };
        block_has_next |= take_next;
        let Some(mut entry) = (if take_next { next.next() } else { rest.next() }) else { break };
        if take_next {
            // Scores follow the order: a lifted entry takes that of the one above.
            entry.score = list.last().map_or(entry.score, |above| above.score);
        }
        list.push(entry);
    }
    Ok(list)
}

/// Find media similar to the user's top-rated/recent series, grouped by source.
///
/// Picks the user's top 3 series (by library score, then recency) and for each
/// finds media sharing 3+ genres (or 2+ if the source has fewer than 4 genres).
/// Results are grouped by source series for the frontend to render as carousels.
pub async fn get_similar_to_watched(
    pool: &SqlitePool,
    limit_per_series: i32,
) -> Result<Vec<SimilarToGroup>> {
    use sqlx::Row;

    // Get user's top 3 anime series by score (fallback: most recently added)
    let top_series = sqlx::query(
        r#"
        SELECT m.*, l.score as user_score, l.added_at
        FROM library l
        JOIN media m ON l.media_id = m.id
        WHERE m.genres IS NOT NULL AND m.genres != '[]'
          AND m.media_type = 'anime'
        ORDER BY COALESCE(l.score, 0) DESC, l.added_at DESC
        LIMIT 3
        "#
    )
    .fetch_all(pool)
    .await?;

    if top_series.is_empty() {
        return Ok(Vec::new());
    }

    // Collect all library media IDs to exclude
    let library_ids: Vec<String> = sqlx::query("SELECT media_id FROM library")
        .fetch_all(pool)
        .await?
        .iter()
        .map(|r| {
            let id: String = r.get("media_id");
            id
        })
        .collect();

    let library_set: std::collections::HashSet<&str> = library_ids.iter().map(|s| s.as_str()).collect();

    let mut groups: Vec<SimilarToGroup> = Vec::new();

    for source_row in &top_series {
        let source_media = media_entry_from_row(source_row);
        let source_genres = parse_genres(&source_media.genres);

        if source_genres.is_empty() {
            continue;
        }

        let genre_threshold = if source_genres.len() < 4 { 2 } else { 3 };

        // Fetch anime candidates with genres (match source media type)
        let candidates = sqlx::query(
            r#"
            SELECT m.*
            FROM media m
            WHERE m.genres IS NOT NULL
              AND m.genres != '[]'
              AND m.media_type = 'anime'
              AND m.id != ?
            LIMIT 500
            "#
        )
        .bind(&source_media.id)
        .fetch_all(pool)
        .await?;

        let source_genre_set: std::collections::HashSet<&str> =
            source_genres.iter().map(|s| s.as_str()).collect();

        let mut similar: Vec<RecommendationEntry> = Vec::new();

        for cand_row in &candidates {
            let cand = media_entry_from_row(cand_row);

            // Exclude library items
            if library_set.contains(cand.id.as_str()) {
                continue;
            }

            let cand_genres = parse_genres(&cand.genres);
            let matched: Vec<String> = cand_genres
                .iter()
                .filter(|g| source_genre_set.contains(g.as_str()))
                .cloned()
                .collect();

            if matched.len() < genre_threshold {
                continue;
            }

            let overlap_score = matched.len() as f64;
            let rating_bonus = cand.rating.unwrap_or(0.0) / 100.0;
            let total_score = overlap_score + rating_bonus;

            let reason = format!(
                "Similar to {} ({} shared genres)",
                source_media.title, matched.len()
            );

            similar.push(RecommendationEntry {
                media: cand,
                score: total_score,
                reason,
                matched_genres: matched,
            });
        }

        // Sort by score descending, take top N
        similar.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
        similar.truncate(limit_per_series as usize);

        if !similar.is_empty() {
            groups.push(SimilarToGroup {
                source_title: source_media.title.clone(),
                source_cover_url: source_media.cover_url.clone(),
                source_id: source_media.id.clone(),
                recommendations: similar,
            });
        }
    }

    Ok(groups)
}

/// Return a truncated genre profile for the frontend (top N genres).
pub async fn get_user_top_genres(
    pool: &SqlitePool,
    limit: i32,
) -> Result<UserGenreProfile> {
    let mut profile = build_genre_profile(pool).await?;
    profile.top_genres.truncate(limit as usize);
    Ok(profile)
}

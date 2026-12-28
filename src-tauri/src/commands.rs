// Tauri Commands - IPC interface for frontend
//
// Exposes backend functionality to the frontend via Tauri's command system.
// All commands are async and return Results for error handling.
//
// NOTE: For MVP, we create runtimes on-demand rather than storing them globally
// due to QuickJS's thread-safety limitations. In production, we'd use a thread-local
// runtime pool.

use crate::extensions::{ChapterImages, Extension, ExtensionMetadata, ExtensionRuntime, HomeCategory, HomeContent, MangaDetails, MediaDetails, SearchResult, SearchResults, Subtitle, TagsResult, VideoSources};
use crate::database::Database;
use crate::downloads::{DownloadManager, DownloadProgress, chapter_downloads};
use crate::request_headers::build_image_request;
use crate::VideoServerInfo;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Emitter, Manager, State};
use sqlx;

/// Global state for loaded extensions (stores just the code, not runtimes)
/// Uses RwLock to allow concurrent reads (most commands) while blocking only for writes (loading extensions)
pub struct AppState {
    pub extensions: RwLock<Vec<Extension>>,
    pub database: Arc<Database>,
    /// Incognito: session-only (off on every launch). While set, nothing watched or read is recorded.
    pub incognito: AtomicBool,
}

impl AppState {
    pub fn new(database: Database) -> Self {
        Self {
            extensions: RwLock::new(Vec::new()),
            database: Arc::new(database),
            incognito: AtomicBool::new(false),
        }
    }

    pub fn incognito(&self) -> bool {
        self.incognito.load(Ordering::Relaxed)
    }
}

/// Turn incognito on or off for this session. Not persisted.
#[tauri::command]
pub fn set_incognito(state: State<'_, AppState>, on: bool) {
    state.incognito.store(on, Ordering::Relaxed);
}

#[tauri::command]
pub fn get_incognito(state: State<'_, AppState>) -> bool {
    state.incognito()
}

/// Load an extension from JavaScript code
/// If an extension with the same ID exists, it will be replaced
#[tauri::command]
pub async fn load_extension(
    state: State<'_, AppState>,
    code: String,
) -> Result<ExtensionMetadata, String> {
    let extension = Extension::from_code(&code)
        .map_err(|e| format!("Failed to parse extension: {}", e))?;

    let metadata = extension.metadata.clone();

    let mut extensions = state.extensions.write()
        .map_err(|e| format!("Failed to write lock extensions: {}", e))?;

    // Remove any existing extension with the same ID
    extensions.retain(|ext| ext.metadata.id != metadata.id);

    // Add the new extension
    extensions.push(extension);

    log::debug!("Loaded extension: {}", metadata.name);

    Ok(metadata)
}

/// Search for anime using a specific extension
#[tauri::command]
pub async fn search_anime(
    state: State<'_, AppState>,
    extension_id: String,
    query: String,
    page: u32,
    allow_adult: Option<bool>,
) -> Result<SearchResults, String> {
    let allow_adult = allow_adult.unwrap_or(false);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    // Release lock before creating runtime
    drop(extensions);

    // Create runtime on-demand with NSFW setting
    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let results = runtime.search(&query, page)
        .map_err(|e| format!("Search failed: {}", e))?;

    Ok(results)
}

/// Get detailed information about an anime
#[tauri::command]
pub async fn get_anime_details(
    state: State<'_, AppState>,
    extension_id: String,
    anime_id: String,
) -> Result<MediaDetails, String> {
    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::new(extension)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let details = runtime.get_details(&anime_id)
        .map_err(|e| format!("Failed to get details: {}", e))?;

    Ok(details)
}

/// Get video sources for an episode
#[tauri::command]
pub async fn get_video_sources(
    state: State<'_, AppState>,
    extension_id: String,
    episode_id: String,
) -> Result<VideoSources, String> {
    let extension = {
        let extensions = state.extensions.read()
            .map_err(|e| format!("Failed to lock extensions: {}", e))?;
        extensions.iter()
            .find(|ext| ext.metadata.id == extension_id)
            .ok_or_else(|| format!("Extension not found: {}", extension_id))?
            .clone()
    };

    // Seconds of blocking HTTP: keep it off the async workers (the player runs
    // a sub-only and a full lookup at once).
    tokio::task::spawn_blocking(move || {
        let runtime = ExtensionRuntime::new(extension)
            .map_err(|e| format!("Failed to create runtime: {}", e))?;
        runtime.get_sources(&episode_id)
            .map_err(|e| format!("Failed to get sources: {}", e))
    })
    .await
    .map_err(|e| format!("Task error: {}", e))?
}

/// Event name for anime discover streaming
pub const ANIME_DISCOVER_EVENT: &str = "anime-discover-results";

/// Event name for manga discover streaming
pub const MANGA_DISCOVER_EVENT: &str = "manga-discover-results";

/// Event name for season anime streaming
pub const SEASON_ANIME_DISCOVER_EVENT: &str = "season-anime-discover-results";

/// Event payload for streaming discover results
#[derive(Clone, serde::Serialize)]
pub struct DiscoverResultsEvent {
    pub results: Vec<SearchResult>,
    pub page: u32,
    pub has_next_page: bool,
    pub is_last: bool,
    pub total_results: usize,
}

/// Event payload for streaming season anime results (includes season info)
#[derive(Clone, serde::Serialize)]
pub struct SeasonDiscoverResultsEvent {
    pub results: Vec<SearchResult>,
    pub page: u32,
    pub has_next_page: bool,
    pub is_last: bool,
    pub total_results: usize,
    pub season: String,
    pub year: u32,
}

/// Stream anime discover results via SSE (Server-Sent Events)
/// Emits results progressively as each page loads
#[tauri::command]
pub async fn stream_discover_anime(
    app: AppHandle,
    state: State<'_, AppState>,
    extension_id: String,
    sort_type: Option<String>,
    genres: Vec<String>,
    allow_adult: Option<bool>,
    pages_to_fetch: Option<u32>,
) -> Result<(), String> {
    let allow_adult = allow_adult.unwrap_or(false);
    let pages_to_fetch = pages_to_fetch.unwrap_or(3);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let mut all_results: Vec<SearchResult> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut has_more_pages = true;

    // Fetch pages progressively and emit results
    for page in 1..=pages_to_fetch {
        if !has_more_pages {
            break;
        }

        let page_results = runtime.discover(page, sort_type.clone(), genres.clone())
            .map_err(|e| format!("Discover failed: {}", e))?;

        has_more_pages = page_results.has_next_page;

        // Deduplicate and collect new results
        let mut new_results: Vec<SearchResult> = Vec::new();
        for item in page_results.results {
            if !seen_ids.contains(&item.id) {
                seen_ids.insert(item.id.clone());
                new_results.push(item.clone());
                all_results.push(item);
            }
        }

        let is_last = page == pages_to_fetch || !has_more_pages;
        let new_count = new_results.len();

        // Emit this page's results
        if !new_results.is_empty() || is_last {
            let _ = app.emit(ANIME_DISCOVER_EVENT, DiscoverResultsEvent {
                results: new_results,
                page,
                has_next_page: has_more_pages,
                is_last,
                total_results: all_results.len(),
            });
            log::debug!("Emitted anime discover page {} ({} new results, {} total)", page, new_count, all_results.len());
        }
    }

    log::info!("Streamed {} pages of anime discover results ({} total items)", pages_to_fetch.min(3), all_results.len());
    Ok(())
}

/// Stream manga discover results via SSE (Server-Sent Events)
/// Emits results progressively as each page loads
#[tauri::command]
pub async fn stream_discover_manga(
    app: AppHandle,
    state: State<'_, AppState>,
    extension_id: String,
    sort_type: Option<String>,
    genres: Vec<String>,
    allow_adult: Option<bool>,
    pages_to_fetch: Option<u32>,
) -> Result<(), String> {
    let allow_adult = allow_adult.unwrap_or(false);
    let pages_to_fetch = pages_to_fetch.unwrap_or(3);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let mut all_results: Vec<SearchResult> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut has_more_pages = true;

    // Fetch pages progressively and emit results
    for page in 1..=pages_to_fetch {
        if !has_more_pages {
            break;
        }

        let page_results = runtime.discover(page, sort_type.clone(), genres.clone())
            .map_err(|e| format!("Manga discover failed: {}", e))?;

        has_more_pages = page_results.has_next_page;

        // Deduplicate and collect new results
        let mut new_results: Vec<SearchResult> = Vec::new();
        for item in page_results.results {
            if !seen_ids.contains(&item.id) {
                seen_ids.insert(item.id.clone());
                new_results.push(item.clone());
                all_results.push(item);
            }
        }

        let is_last = page == pages_to_fetch || !has_more_pages;
        let new_count = new_results.len();

        // Emit this page's results
        if !new_results.is_empty() || is_last {
            let _ = app.emit(MANGA_DISCOVER_EVENT, DiscoverResultsEvent {
                results: new_results,
                page,
                has_next_page: has_more_pages,
                is_last,
                total_results: all_results.len(),
            });
            log::debug!("Emitted manga discover page {} ({} new results, {} total)", page, new_count, all_results.len());
        }
    }

    log::info!("Streamed {} pages of manga discover results ({} total items)", pages_to_fetch.min(3), all_results.len());
    Ok(())
}

/// Discover anime with filters (trending, top-rated, by genre, etc.)
#[tauri::command]
pub async fn discover_anime(
    state: State<'_, AppState>,
    extension_id: String,
    page: u32,
    sort_type: Option<String>,
    genres: Vec<String>,
    allow_adult: Option<bool>,
) -> Result<SearchResults, String> {
    let allow_adult = allow_adult.unwrap_or(false);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let results = runtime.discover(page, sort_type, genres)
        .map_err(|e| format!("Discover failed: {}", e))?;

    Ok(results)
}

/// Get anime from current season
#[tauri::command]
pub async fn get_current_season_anime(
    state: State<'_, AppState>,
    extension_id: String,
    page: u32,
    allow_adult: Option<bool>,
) -> Result<crate::extensions::types::SeasonResults, String> {
    let allow_adult = allow_adult.unwrap_or(false);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let results = runtime.get_current_season(page)
        .map_err(|e| format!("Get current season failed: {}", e))?;

    Ok(results)
}

/// Stream current season anime results via SSE (Server-Sent Events)
/// Emits results progressively as each page loads
/// Uses caching to avoid repeated API calls
#[tauri::command]
pub async fn stream_current_season_anime(
    app: AppHandle,
    state: State<'_, AppState>,
    extension_id: String,
    allow_adult: Option<bool>,
    pages_to_fetch: Option<u32>,
) -> Result<(), String> {
    let allow_adult = allow_adult.unwrap_or(false);
    let pages_to_fetch = pages_to_fetch.unwrap_or(3);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let mut all_results: Vec<SearchResult> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut has_more_pages = true;
    let mut season_name = String::new();
    let mut season_year: u32 = 0;

    // Fetch pages progressively and emit results
    for page in 1..=pages_to_fetch {
        if !has_more_pages {
            break;
        }

        let page_results = runtime.get_current_season(page)
            .map_err(|e| format!("Get current season failed: {}", e))?;

        // Capture season info from first page
        if page == 1 {
            season_name = page_results.season.clone();
            season_year = page_results.year;
        }

        has_more_pages = page_results.has_next_page;

        // Deduplicate and collect new results
        let mut new_results: Vec<SearchResult> = Vec::new();
        for item in page_results.results {
            if !seen_ids.contains(&item.id) {
                seen_ids.insert(item.id.clone());
                new_results.push(item.clone());
                all_results.push(item);
            }
        }

        let is_last = page == pages_to_fetch || !has_more_pages;
        let new_count = new_results.len();

        // Emit this page's results
        if !new_results.is_empty() || is_last {
            let _ = app.emit(SEASON_ANIME_DISCOVER_EVENT, SeasonDiscoverResultsEvent {
                results: new_results,
                page,
                has_next_page: has_more_pages,
                is_last,
                total_results: all_results.len(),
                season: season_name.clone(),
                year: season_year,
            });
            log::debug!("Emitted season anime page {} ({} new results, {} total)", page, new_count, all_results.len());
        }
    }

    log::info!("Streamed {} pages of {} {} anime ({} total items)",
        pages_to_fetch.min(pages_to_fetch), season_name, season_year, all_results.len());
    Ok(())
}

/// Get home page content with all categories in a single call
/// This is more efficient than multiple discover calls
#[tauri::command]
pub async fn get_home_content(
    state: State<'_, AppState>,
    extension_id: String,
    allow_adult: Option<bool>,
) -> Result<HomeContent, String> {
    let allow_adult = allow_adult.unwrap_or(false);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    // Fetch 5 pages (100 items) and categorize
    let content = runtime.get_home_content(5)
        .map_err(|e| format!("Failed to get home content: {}", e))?;

    Ok(content)
}

/// Event name for home content streaming
pub const HOME_CONTENT_EVENT: &str = "home-content-category";

/// Event payload for streaming home content
#[derive(Clone, serde::Serialize)]
pub struct HomeCategoryEvent {
    pub category: HomeCategory,
    pub is_last: bool,
    pub featured: Option<SearchResult>,
}

/// Stream home content categories via SSE (Server-Sent Events)
/// Emits each category as it becomes available for progressive loading
#[tauri::command]
pub async fn stream_home_content(
    app: AppHandle,
    state: State<'_, AppState>,
    extension_id: String,
    allow_adult: Option<bool>,
) -> Result<(), String> {
    let allow_adult = allow_adult.unwrap_or(false);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    // Fetch and emit categories progressively
    let mut all_results: Vec<SearchResult> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut categories_emitted = 0;

    // Fetch page 1 - emit Trending Now immediately
    if let Ok(results) = runtime.discover(1, Some("view".to_string()), vec![]) {
        for item in results.results {
            if !seen_ids.contains(&item.id) {
                seen_ids.insert(item.id.clone());
                all_results.push(item);
            }
        }

        // Emit Trending Now (first 20 items)
        let trending: Vec<SearchResult> = all_results.iter().take(20).cloned().collect();
        if !trending.is_empty() {
            let featured = trending.first().cloned();
            let _ = app.emit(HOME_CONTENT_EVENT, HomeCategoryEvent {
                category: HomeCategory {
                    id: "trending".to_string(),
                    title: "Trending Now".to_string(),
                    items: trending,
                },
                is_last: false,
                featured,
            });
            categories_emitted += 1;
            log::debug!("Emitted Trending Now category");
        }
    }

    // Fetch pages 2-3 for more data, then emit Top Rated
    for page in 2..=3 {
        if let Ok(results) = runtime.discover(page, Some("view".to_string()), vec![]) {
            for item in results.results {
                if !seen_ids.contains(&item.id) {
                    seen_ids.insert(item.id.clone());
                    all_results.push(item);
                }
            }
        }
    }

    // Emit Top Rated (sorted by rating)
    let mut by_rating = all_results.clone();
    by_rating.sort_by(|a, b| {
        let rating_a = a.rating.unwrap_or(0.0);
        let rating_b = b.rating.unwrap_or(0.0);
        rating_b.partial_cmp(&rating_a).unwrap_or(std::cmp::Ordering::Equal)
    });
    let top_rated: Vec<SearchResult> = by_rating.into_iter().take(20).collect();
    if !top_rated.is_empty() {
        let _ = app.emit(HOME_CONTENT_EVENT, HomeCategoryEvent {
            category: HomeCategory {
                id: "top-rated".to_string(),
                title: "Top Rated".to_string(),
                items: top_rated,
            },
            is_last: false,
            featured: None,
        });
        categories_emitted += 1;
        log::debug!("Emitted Top Rated category");
    }

    // Fetch pages 4-5 for Recently Updated
    for page in 4..=5 {
        if let Ok(results) = runtime.discover(page, Some("view".to_string()), vec![]) {
            for item in results.results {
                if !seen_ids.contains(&item.id) {
                    seen_ids.insert(item.id.clone());
                    all_results.push(item);
                }
            }
        }
    }

    // Emit Recently Updated (items 21-40)
    let recently_updated: Vec<SearchResult> = all_results.iter()
        .skip(20)
        .take(20)
        .cloned()
        .collect();
    if !recently_updated.is_empty() {
        let _ = app.emit(HOME_CONTENT_EVENT, HomeCategoryEvent {
            category: HomeCategory {
                id: "recently-updated".to_string(),
                title: "Recently Updated".to_string(),
                items: recently_updated.clone(),
            },
            is_last: true,
            featured: None,
        });
        categories_emitted += 1;
        log::debug!("Emitted Recently Updated category");
    }

    let mut categories = Vec::new();
    let trending: Vec<SearchResult> = all_results.iter().take(20).cloned().collect();
    if !trending.is_empty() {
        categories.push(HomeCategory {
            id: "trending".to_string(),
            title: "Trending Now".to_string(),
            items: trending,
        });
    }
    let mut by_rating = all_results.clone();
    by_rating.sort_by(|a, b| {
        let rating_a = a.rating.unwrap_or(0.0);
        let rating_b = b.rating.unwrap_or(0.0);
        rating_b.partial_cmp(&rating_a).unwrap_or(std::cmp::Ordering::Equal)
    });
    let top_rated: Vec<SearchResult> = by_rating.into_iter().take(20).collect();
    if !top_rated.is_empty() {
        categories.push(HomeCategory {
            id: "top-rated".to_string(),
            title: "Top Rated".to_string(),
            items: top_rated,
        });
    }
    if !recently_updated.is_empty() {
        categories.push(HomeCategory {
            id: "recently-updated".to_string(),
            title: "Recently Updated".to_string(),
            items: recently_updated,
        });
    }

    log::info!("Streamed {} categories for home content", categories_emitted);

    Ok(())
}

/// Get anime recommendations (trending/latest)
#[tauri::command]
pub async fn get_recommendations(
    state: State<'_, AppState>,
    extension_id: String,
    allow_adult: Option<bool>,
) -> Result<SearchResults, String> {
    let allow_adult = allow_adult.unwrap_or(false);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let results = runtime.get_recommendations()
        .map_err(|e| format!("Get recommendations failed: {}", e))?;

    Ok(results)
}

/// Get available tags (genres and studios)
#[tauri::command]
pub async fn get_tags(
    state: State<'_, AppState>,
    extension_id: String,
    page: u32,
) -> Result<TagsResult, String> {
    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::new(extension)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let tags = runtime.get_tags(page)
        .map_err(|e| format!("Get tags failed: {}", e))?;

    Ok(tags)
}

/// List all loaded extensions
#[tauri::command]
pub async fn list_extensions(
    state: State<'_, AppState>,
) -> Result<Vec<ExtensionMetadata>, String> {
    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let metadata: Vec<ExtensionMetadata> = extensions.iter()
        .map(|ext| ext.metadata.clone())
        .collect();

    Ok(metadata)
}

// ==================== Manga Commands ====================

/// Search for manga using a specific extension
#[tauri::command]
pub async fn search_manga(
    state: State<'_, AppState>,
    extension_id: String,
    query: String,
    page: u32,
    allow_adult: Option<bool>,
) -> Result<SearchResults, String> {
    let allow_adult = allow_adult.unwrap_or(false);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let results = runtime.search(&query, page)
        .map_err(|e| format!("Manga search failed: {}", e))?;

    Ok(results)
}

/// Get detailed information about a manga
#[tauri::command]
pub async fn get_manga_details(
    state: State<'_, AppState>,
    extension_id: String,
    manga_id: String,
    allow_adult: Option<bool>,
) -> Result<MangaDetails, String> {
    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult.unwrap_or(false))
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let details = runtime.get_manga_details(&manga_id)
        .map_err(|e| format!("Failed to get manga details: {}", e))?;

    Ok(details)
}

/// Get chapter images for reading
#[tauri::command]
pub async fn get_chapter_images(
    state: State<'_, AppState>,
    extension_id: String,
    chapter_id: String,
) -> Result<ChapterImages, String> {
    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::new(extension)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let images = runtime.get_chapter_images(&chapter_id)
        .map_err(|e| format!("Failed to get chapter images: {}", e))?;

    Ok(images)
}

/// Discover manga with filters (trending, top-rated, by genre)
#[tauri::command]
pub async fn discover_manga(
    state: State<'_, AppState>,
    extension_id: String,
    page: u32,
    sort_type: Option<String>,
    genres: Vec<String>,
    allow_adult: Option<bool>,
) -> Result<SearchResults, String> {
    let allow_adult = allow_adult.unwrap_or(false);

    log::debug!("[Manga] discover_manga called with genres: {:?}", genres);

    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::with_options(extension, allow_adult)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let result = runtime.discover(page, sort_type, genres.clone())
        .map_err(|e| format!("Manga discover failed: {}", e))?;

    log::debug!("[Manga] discover_manga returned {} results for genres {:?}", result.results.len(), genres);

    Ok(result)
}

/// Get available manga tags (genres)
#[tauri::command]
pub async fn get_manga_tags(
    state: State<'_, AppState>,
    extension_id: String,
    page: u32,
) -> Result<TagsResult, String> {
    let extensions = state.extensions.read()
        .map_err(|e| format!("Failed to lock extensions: {}", e))?;

    let extension = extensions.iter()
        .find(|ext| ext.metadata.id == extension_id)
        .ok_or_else(|| format!("Extension not found: {}", extension_id))?
        .clone();

    drop(extensions);

    let runtime = ExtensionRuntime::new(extension)
        .map_err(|e| format!("Failed to create runtime: {}", e))?;

    let tags = runtime.get_tags(page)
        .map_err(|e| format!("Get manga tags failed: {}", e))?;

    Ok(tags)
}

/// Proxy image request to avoid CORS issues (for manga pages)
/// Returns raw bytes via tauri::ipc::Response for efficient binary transfer
/// (Vec<u8> would be JSON-serialized as a number array, which is very slow)
#[tauri::command]
pub async fn proxy_image_request(
    url: String,
) -> Result<tauri::ipc::Response, String> {
    log::debug!("Proxying image request: {}", url);

    use std::io::Read;

    let request = build_image_request(&url)?;

    match request.call() {
        Ok(response) => {
            let content_length = response.header("Content-Length")
                .and_then(|v| v.parse::<usize>().ok());

            // Pre-allocate based on content length, cap at 50MB for images
            let initial_capacity = content_length
                .map(|l| l.min(50 * 1024 * 1024))
                .unwrap_or(1024 * 1024);

            let mut bytes = Vec::with_capacity(initial_capacity);

            response.into_reader()
                .read_to_end(&mut bytes)
                .map_err(|e| format!("Failed to read image: {}", e))?;

            log::debug!("Proxied image: {} bytes", bytes.len());
            Ok(tauri::ipc::Response::new(bytes))
        }
        Err(e) => {
            log::error!("Image proxy error for {}: {:?}", url, e);
            Err(format!("Image proxy request failed: {}", e))
        }
    }
}

/// Proxy video request to avoid CORS issues
/// Returns the response body as bytes
#[tauri::command]
pub async fn proxy_video_request(
    url: String,
    range: Option<String>,
) -> Result<Vec<u8>, String> {
    log::debug!("Proxying video request");

    use std::io::Read;

    let mut request = ureq::get(&url)
        .set("Referer", "https://allmanga.to")
        .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0")
        .set("Origin", "https://allmanga.to");

    // Add range header if provided (for seeking support)
    if let Some(range_value) = range {
        request = request.set("Range", &range_value);
    }

    match request.call() {
        Ok(response) => {
            // Get content length hint for pre-allocation
            let content_length = response.header("Content-Length")
                .and_then(|v| v.parse::<usize>().ok());

            // Pre-allocate vector based on content length, cap at 100MB for initial allocation
            let initial_capacity = content_length
                .map(|l| l.min(100 * 1024 * 1024))
                .unwrap_or(1024 * 1024); // Default 1MB if unknown

            let mut bytes = Vec::with_capacity(initial_capacity);

            // Read entire response - HLS segments are typically a few MB
            // No artificial limit - trust the server's response size
            response.into_reader()
                .read_to_end(&mut bytes)
                .map_err(|e| format!("Failed to read response: {}", e))?;

            Ok(bytes)
        }
        Err(e) => {
            log::error!("Proxy error: {:?}", e);
            Err(format!("Proxy request failed: {}", e))
        }
    }
}

/// Proxy HLS playlist (m3u8) and rewrite URLs to go through proxy
#[tauri::command]
pub async fn proxy_hls_playlist(
    url: String,
    referrer: Option<String>,
) -> Result<String, String> {
    log::debug!("Proxying HLS playlist");

    use std::io::Read;

    let referrer = referrer.as_deref().unwrap_or("https://allmanga.to");
    let request = ureq::get(&url)
        .set("Referer", referrer)
        .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0")
        .set("Origin", &crate::video_server::origin_from_referrer(referrer));

    match request.call() {
        Ok(response) => {
            let status = response.status();
            // Clone content_type before moving response
            let content_type = response.header("Content-Type")
                .map(|s| s.to_string())
                .unwrap_or_else(|| "unknown".to_string());
            let _ = status; // silence unused warning

            // Try to read as bytes first
            let mut bytes = Vec::new();
            response.into_reader()
                .take(10_000_000) // 10MB limit
                .read_to_end(&mut bytes)
                .map_err(|e| format!("Failed to read response: {}", e))?;

            // Try to parse as UTF-8 text (m3u8 playlist)
            match String::from_utf8(bytes) {
                Ok(playlist) => {
                    // Check if it looks like an m3u8 playlist
                    if playlist.contains("#EXTM3U") || playlist.contains("#EXT-X-") {
                        // Rewrite relative URLs in the playlist to absolute URLs
                        let base_url = extract_base_url(&url);
                        let rewritten = rewrite_playlist_urls(&playlist, &base_url);
                        Ok(rewritten)
                    } else {
                        Ok(playlist)
                    }
                }
                Err(_) => {
                    Err(format!("URL does not point to an HLS playlist (got binary data). Content-Type: {}.", content_type))
                }
            }
        }
        Err(e) => {
            log::error!("Playlist proxy error: {:?}", e);
            Err(format!("Failed to fetch playlist: {}", e))
        }
    }
}

/// Extract base URL from a full URL
fn extract_base_url(url: &str) -> String {
    if let Some(last_slash) = url.rfind('/') {
        url[..last_slash].to_string()
    } else {
        url.to_string()
    }
}

/// Rewrite relative URLs in HLS playlist to absolute URLs
fn rewrite_playlist_urls(playlist: &str, base_url: &str) -> String {
    let mut result = String::new();

    for line in playlist.lines() {
        let trimmed = line.trim();

        // Skip comments and empty lines
        if trimmed.starts_with('#') || trimmed.is_empty() {
            result.push_str(line);
            result.push('\n');
            continue;
        }

        // Check if this is a URL line (not a tag)
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
            // Relative URL - make it absolute
            let absolute_url = if trimmed.starts_with('/') {
                // Absolute path - extract protocol and domain from base_url
                if let Some(domain_end) = base_url.find("://").and_then(|i| base_url[i+3..].find('/').map(|j| i+3+j)) {
                    format!("{}{}", &base_url[..domain_end], trimmed)
                } else {
                    format!("{}{}", base_url, trimmed)
                }
            } else {
                // Relative path
                format!("{}/{}", base_url, trimmed)
            };
            result.push_str(&absolute_url);
        } else {
            // Already absolute URL
            result.push_str(trimmed);
        }

        result.push('\n');
    }

    result
}

/// Start downloading a video
#[tauri::command]
pub async fn start_download(
    download_manager: State<'_, DownloadManager>,
    media_id: String,
    episode_id: String,
    episode_number: i32,
    url: String,
    filename: String,
    custom_path: Option<String>,
    source_referrer: Option<String>,
    subtitle_url: Option<String>,
    subtitle_label: Option<String>,
    subtitle_language: Option<String>,
) -> Result<String, String> {
    let download_id = format!("{}_{}", media_id, episode_number);

    log::debug!("Starting download: {} (custom_path: {:?})", download_id, custom_path);

    download_manager
        .queue_download(
            download_id.clone(),
            media_id,
            episode_id,
            episode_number,
            url,
            filename,
            custom_path,
            source_referrer,
            subtitle_url,
            subtitle_label,
            subtitle_language,
        )
        .await
        .map_err(|e| format!("Failed to queue download: {}", e))?;

    Ok(download_id)
}

/// Get download progress
#[tauri::command]
pub async fn get_download_progress(
    download_manager: State<'_, DownloadManager>,
    download_id: String,
) -> Result<DownloadProgress, String> {
    download_manager
        .get_progress(&download_id)
        .await
        .ok_or_else(|| format!("Download not found: {}", download_id))
}

/// List all downloads
#[tauri::command]
pub async fn list_downloads(
    download_manager: State<'_, DownloadManager>,
) -> Result<Vec<DownloadProgress>, String> {
    Ok(download_manager.list_downloads().await)
}

/// Cancel a download
#[tauri::command]
pub async fn cancel_download(
    download_manager: State<'_, DownloadManager>,
    download_id: String,
) -> Result<(), String> {
    download_manager
        .cancel_download(&download_id)
        .await
        .map_err(|e| format!("Failed to cancel download: {}", e))
}

/// Pause a download
#[tauri::command]
pub async fn pause_download(
    download_manager: State<'_, DownloadManager>,
    download_id: String,
) -> Result<(), String> {
    download_manager
        .pause_download(&download_id)
        .await
        .map_err(|e| format!("Failed to pause download: {}", e))
}

/// Resume a paused download
#[tauri::command]
pub async fn resume_download(
    download_manager: State<'_, DownloadManager>,
    download_id: String,
) -> Result<(), String> {
    download_manager
        .resume_download(&download_id)
        .await
        .map_err(|e| format!("Failed to resume download: {}", e))
}

/// Check if an episode is downloaded
#[tauri::command]
pub async fn is_episode_downloaded(
    download_manager: State<'_, DownloadManager>,
    media_id: String,
    episode_number: i32,
) -> Result<bool, String> {
    Ok(download_manager.is_episode_downloaded(&media_id, episode_number).await)
}

/// Get the file path for a downloaded episode
#[tauri::command]
pub async fn get_episode_file_path(
    download_manager: State<'_, DownloadManager>,
    media_id: String,
    episode_number: i32,
) -> Result<Option<String>, String> {
    Ok(download_manager.get_episode_file_path(&media_id, episode_number).await)
}

/// Get downloaded subtitle sidecars for a local video file.
#[tauri::command]
pub async fn get_downloaded_subtitles(
    video_server: State<'_, VideoServerInfo>,
    path: String,
) -> Result<Vec<Subtitle>, String> {
    Ok(DownloadManager::downloaded_subtitles_for_file(
        path,
        video_server.port,
        video_server.access_token.clone(),
    ).await)
}

/// Get total storage used by downloads
#[tauri::command]
pub async fn get_total_storage_used(
    download_manager: State<'_, DownloadManager>,
) -> Result<u64, String> {
    Ok(download_manager.get_total_storage_used().await)
}

/// Get the downloads directory path
#[tauri::command]
pub async fn get_downloads_directory(
    download_manager: State<'_, DownloadManager>,
) -> Result<String, String> {
    Ok(download_manager.get_downloads_directory())
}

/// Open the downloads directory in file explorer
#[tauri::command]
pub async fn open_downloads_folder(
    download_manager: State<'_, DownloadManager>,
    custom_path: Option<String>,
) -> Result<(), String> {
    // No-op on Android (no file explorer to open)
    #[cfg(target_os = "android")]
    {
        let _ = (download_manager, custom_path);
        return Ok(());
    }

    #[cfg(not(target_os = "android"))]
    {
        // Use custom path if provided, otherwise use default
        let path = custom_path.unwrap_or_else(|| download_manager.get_downloads_directory());

        // Ensure the directory exists
        std::fs::create_dir_all(&path)
            .map_err(|e| format!("Failed to create directory: {}", e))?;

        // Open the directory based on the platform
        #[cfg(target_os = "windows")]
        {
            std::process::Command::new("explorer")
                .arg(&path)
                .spawn()
                .map_err(|e| format!("Failed to open folder: {}", e))?;
        }

        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg(&path)
                .spawn()
                .map_err(|e| format!("Failed to open folder: {}", e))?;
        }

        #[cfg(target_os = "linux")]
        {
            std::process::Command::new("xdg-open")
                .arg(&path)
                .spawn()
                .map_err(|e| format!("Failed to open folder: {}", e))?;
        }

        Ok(())
    }
}

/// Retry a failed download from scratch
#[tauri::command]
pub async fn retry_download(
    download_manager: State<'_, DownloadManager>,
    download_id: String,
) -> Result<(), String> {
    download_manager
        .retry_download(&download_id)
        .await
        .map_err(|e| format!("Failed to retry download: {}", e))
}

/// Free bytes on the downloads filesystem
#[tauri::command]
pub async fn get_free_storage(
    download_manager: State<'_, DownloadManager>,
) -> Result<u64, String> {
    Ok(download_manager.free_space())
}

/// Remove a download from the list
#[tauri::command]
pub async fn remove_download(
    download_manager: State<'_, DownloadManager>,
    download_id: String,
) -> Result<(), String> {
    download_manager
        .remove_download(&download_id)
        .await
        .map_err(|e| format!("Failed to remove download: {}", e))
}

/// Delete a downloaded file
#[tauri::command]
pub async fn delete_download(
    download_manager: State<'_, DownloadManager>,
    download_id: String,
) -> Result<(), String> {
    download_manager
        .delete_download(&download_id)
        .await
        .map_err(|e| format!("Failed to delete download: {}", e))
}

/// Delete a downloaded episode by media ID and episode number
#[tauri::command]
pub async fn delete_episode_download(
    download_manager: State<'_, DownloadManager>,
    media_id: String,
    episode_number: i32,
) -> Result<(), String> {
    download_manager
        .delete_episode_download(&media_id, episode_number)
        .await
        .map_err(|e| format!("Failed to delete episode download: {}", e))
}

/// Clear completed downloads from list
#[tauri::command]
pub async fn clear_completed_downloads(
    download_manager: State<'_, DownloadManager>,
) -> Result<(), String> {
    download_manager
        .clear_completed()
        .await
        .map_err(|e| format!("Failed to clear completed downloads: {}", e))
}

/// Clear failed downloads from list
#[tauri::command]
pub async fn clear_failed_downloads(
    download_manager: State<'_, DownloadManager>,
) -> Result<(), String> {
    download_manager
        .clear_failed()
        .await
        .map_err(|e| format!("Failed to clear failed downloads: {}", e))
}

/// Clear cancelled downloads from list
#[tauri::command]
pub async fn clear_cancelled_downloads(
    download_manager: State<'_, DownloadManager>,
) -> Result<(), String> {
    download_manager
        .clear_cancelled()
        .await
        .map_err(|e| format!("Failed to clear cancelled downloads: {}", e))
}


// ==================== Watch History Commands ====================

/// Save or update watch progress for an episode
#[tauri::command]
pub async fn save_watch_progress(
    state: State<'_, AppState>,
    media_id: String,
    episode_id: String,
    episode_number: i32,
    progress_seconds: f64,
    duration: Option<f64>,
    completed: bool,
) -> Result<(), String> {
    let progress = crate::database::watch_history::WatchProgress {
        media_id,
        episode_id,
        episode_number,
        progress_seconds,
        duration,
        completed,
    };
    record_watch_progress(&state, &progress).await
}

/// The one gate for watch history (and the library auto-status it sets): a no-op while incognito.
async fn record_watch_progress(
    state: &AppState,
    progress: &crate::database::watch_history::WatchProgress,
) -> Result<(), String> {
    if state.incognito() {
        return Ok(());
    }
    crate::database::watch_history::save_watch_progress(state.database.pool(), progress)
        .await
        .map_err(|e| format!("Failed to save watch progress: {}", e))
}

/// Get watch progress for a specific episode
#[tauri::command]
pub async fn get_watch_progress(
    state: State<'_, AppState>,
    episode_id: String,
) -> Result<Option<crate::database::watch_history::WatchHistory>, String> {
    use crate::database::watch_history::get_watch_progress as get_progress;

    get_progress(state.database.pool(), &episode_id)
        .await
        .map_err(|e| format!("Failed to get watch progress: {}", e))
}

/// Get watch progress for all episodes of a media (batch)
#[tauri::command]
pub async fn get_batch_watch_progress(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Vec<crate::database::watch_history::WatchHistory>, String> {
    use crate::database::watch_history::get_media_watch_history;

    get_media_watch_history(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get batch watch progress: {}", e))
}

/// Get reading progress for all chapters of a manga (batch)
#[tauri::command]
pub async fn get_batch_reading_progress(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Vec<crate::database::reading_history::ReadingHistory>, String> {
    use crate::database::reading_history::get_manga_reading_history;

    get_manga_reading_history(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get batch reading progress: {}", e))
}

/// Get the most recent watch progress for a media (for Resume Watching feature)
#[tauri::command]
pub async fn get_latest_watch_progress_for_media(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<crate::database::watch_history::WatchHistory>, String> {
    use crate::database::watch_history::get_latest_watch_progress_for_media as get_latest;

    get_latest(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get latest watch progress: {}", e))
}

/// Get continue watching list (recently watched episodes that aren't completed)
#[tauri::command]
pub async fn get_continue_watching(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<Vec<crate::database::watch_history::WatchHistory>, String> {
    use crate::database::watch_history::get_continue_watching as get_continue;

    get_continue(state.database.pool(), limit)
        .await
        .map_err(|e| format!("Failed to get continue watching: {}", e))
}

/// Remove media from continue watching (deletes all watch history for that media)
#[tauri::command]
pub async fn remove_from_continue_watching(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<(), String> {
    use crate::database::watch_history::delete_media_watch_history;

    delete_media_watch_history(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to remove from continue watching: {}", e))?;

    log::debug!("Removed media {} from continue watching", media_id);
    Ok(())
}

// ==================== Reading History Commands ====================

/// Save or update reading progress for a chapter
#[tauri::command]
pub async fn save_reading_progress(
    state: State<'_, AppState>,
    media_id: String,
    chapter_id: String,
    chapter_number: f64,
    current_page: i32,
    total_pages: Option<i32>,
    completed: bool,
) -> Result<(), String> {
    let progress = crate::database::reading_history::ReadingProgress {
        media_id,
        chapter_id,
        chapter_number,
        current_page,
        total_pages,
        completed,
    };
    record_reading_progress(&state, &progress).await
}

/// The one gate for reading history (and the library auto-status it sets): a no-op while incognito.
async fn record_reading_progress(
    state: &AppState,
    progress: &crate::database::reading_history::ReadingProgress,
) -> Result<(), String> {
    if state.incognito() {
        return Ok(());
    }
    crate::database::reading_history::save_reading_progress(state.database.pool(), progress)
        .await
        .map_err(|e| format!("Failed to save reading progress: {}", e))
}

/// Get reading progress for a specific chapter
#[tauri::command]
pub async fn get_reading_progress(
    state: State<'_, AppState>,
    chapter_id: String,
) -> Result<Option<crate::database::reading_history::ReadingHistory>, String> {
    use crate::database::reading_history::get_reading_progress as get_progress;

    get_progress(state.database.pool(), &chapter_id)
        .await
        .map_err(|e| format!("Failed to get reading progress: {}", e))
}

/// Get the most recent reading progress for a manga (for Resume Reading feature)
#[tauri::command]
pub async fn get_latest_reading_progress_for_media(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<crate::database::reading_history::ReadingHistory>, String> {
    use crate::database::reading_history::get_latest_reading_progress_for_media as get_latest;

    get_latest(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get latest reading progress: {}", e))
}

/// Get continue reading list (recently read chapters that aren't completed)
#[tauri::command]
pub async fn get_continue_reading(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<Vec<crate::database::reading_history::ReadingHistory>, String> {
    use crate::database::reading_history::get_continue_reading as get_continue;

    get_continue(state.database.pool(), limit)
        .await
        .map_err(|e| format!("Failed to get continue reading: {}", e))
}

/// Remove manga from continue reading (deletes all reading history for that manga)
#[tauri::command]
pub async fn remove_from_continue_reading_manga(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<(), String> {
    use crate::database::reading_history::delete_manga_reading_history;

    delete_manga_reading_history(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to remove from continue reading: {}", e))?;

    log::debug!("Removed manga {} from continue reading", media_id);
    Ok(())
}

// ==================== Library Commands ====================

/// Add media to library
#[tauri::command]
pub async fn add_to_library(
    state: State<'_, AppState>,
    media_id: String,
    status: String,
) -> Result<crate::database::library::LibraryEntry, String> {
    use crate::database::library::{add_to_library as add_media, LibraryStatus};

    let status = LibraryStatus::from_str(&status)
        .ok_or_else(|| format!("Invalid library status: {}", status))?;

    add_media(state.database.pool(), &media_id, status)
        .await
        .map_err(|e| format!("Failed to add to library: {}", e))
}

/// Remove media from library
#[tauri::command]
pub async fn remove_from_library(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<(), String> {
    use crate::database::library::remove_from_library as remove_media;

    remove_media(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to remove from library: {}", e))
}

/// Get library entry for a specific media
#[tauri::command]
pub async fn get_library_entry(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<crate::database::library::LibraryEntry>, String> {
    use crate::database::library::get_library_entry as get_entry;

    get_entry(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get library entry: {}", e))
}

/// Get all library entries by status
#[tauri::command]
pub async fn get_library_by_status(
    state: State<'_, AppState>,
    status: Option<String>,
) -> Result<Vec<crate::database::library::LibraryEntry>, String> {
    use crate::database::library::{get_library_by_status as get_by_status, LibraryStatus};

    let status = match status {
        Some(s) => Some(
            LibraryStatus::from_str(&s)
                .ok_or_else(|| format!("Invalid library status: {}", s))?
        ),
        None => None,
    };

    get_by_status(state.database.pool(), status)
        .await
        .map_err(|e| format!("Failed to get library: {}", e))
}

/// Get library entries with full media details by status
#[tauri::command]
pub async fn get_library_with_media(
    state: State<'_, AppState>,
    status: Option<String>,
) -> Result<Vec<crate::database::library::LibraryEntryWithMedia>, String> {
    use crate::database::library::{get_library_with_media_by_status, LibraryStatus};

    let status = match status {
        Some(s) => Some(
            LibraryStatus::from_str(&s)
                .ok_or_else(|| format!("Invalid library status: {}", s))?
        ),
        None => None,
    };

    get_library_with_media_by_status(state.database.pool(), status)
        .await
        .map_err(|e| format!("Failed to get library with media: {}", e))
}

/// Toggle favorite status
#[tauri::command]
pub async fn toggle_favorite(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<bool, String> {
    use crate::database::library::toggle_favorite as toggle;

    toggle(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to toggle favorite: {}", e))
}

/// Set auto-download flag for a library entry
#[tauri::command]
pub async fn set_auto_download(
    state: State<'_, AppState>,
    media_id: String,
    enabled: bool,
) -> Result<bool, String> {
    use crate::database::library::set_auto_download as set;

    set(state.database.pool(), &media_id, enabled)
        .await
        .map_err(|e| format!("Failed to update auto-download: {}", e))
}

/// Check if media is in library
#[tauri::command]
pub async fn is_in_library(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<bool, String> {
    use crate::database::library::is_in_library as check_library;

    check_library(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to check library: {}", e))
}

// ==================== Library Tag Commands ====================

/// Create a new library tag
#[tauri::command]
pub async fn create_library_tag(
    state: State<'_, AppState>,
    name: String,
    color: String,
) -> Result<crate::database::tags::LibraryTag, String> {
    use crate::database::tags::create_tag;

    create_tag(state.database.pool(), &name, &color)
        .await
        .map_err(|e| format!("Failed to create tag: {}", e))
}

/// Get all library tags
#[tauri::command]
pub async fn get_library_tags(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::tags::LibraryTag>, String> {
    use crate::database::tags::get_all_tags;

    get_all_tags(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get tags: {}", e))
}

/// Get all library tags with item counts
#[tauri::command]
pub async fn get_library_tags_with_counts(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::tags::LibraryTagWithCount>, String> {
    use crate::database::tags::get_tags_with_counts;

    get_tags_with_counts(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get tags with counts: {}", e))
}

/// Update a library tag
#[tauri::command]
pub async fn update_library_tag(
    state: State<'_, AppState>,
    tag_id: i64,
    name: Option<String>,
    color: Option<String>,
) -> Result<(), String> {
    use crate::database::tags::update_tag;

    update_tag(
        state.database.pool(),
        tag_id,
        name.as_deref(),
        color.as_deref(),
    )
    .await
    .map_err(|e| format!("Failed to update tag: {}", e))
}

/// Delete a library tag
#[tauri::command]
pub async fn delete_library_tag(
    state: State<'_, AppState>,
    tag_id: i64,
) -> Result<(), String> {
    use crate::database::tags::delete_tag;

    delete_tag(state.database.pool(), tag_id)
        .await
        .map_err(|e| format!("Failed to delete tag: {}", e))
}

/// Assign a tag to a media item
#[tauri::command]
pub async fn assign_library_tag(
    state: State<'_, AppState>,
    media_id: String,
    tag_id: i64,
) -> Result<(), String> {
    use crate::database::tags::assign_tag;

    assign_tag(state.database.pool(), &media_id, tag_id)
        .await
        .map_err(|e| format!("Failed to assign tag: {}", e))
}

/// Unassign a tag from a media item
#[tauri::command]
pub async fn unassign_library_tag(
    state: State<'_, AppState>,
    media_id: String,
    tag_id: i64,
) -> Result<(), String> {
    use crate::database::tags::unassign_tag;

    unassign_tag(state.database.pool(), &media_id, tag_id)
        .await
        .map_err(|e| format!("Failed to unassign tag: {}", e))
}

/// Get all tags for a specific media item
#[tauri::command]
pub async fn get_media_tags(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Vec<crate::database::tags::LibraryTag>, String> {
    use crate::database::tags::get_tags_for_media;

    get_tags_for_media(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get media tags: {}", e))
}

/// Get all library entries with a specific tag
#[tauri::command]
pub async fn get_library_by_tag(
    state: State<'_, AppState>,
    tag_id: i64,
) -> Result<Vec<crate::database::library::LibraryEntryWithMedia>, String> {
    use crate::database::tags::get_library_by_tag as get_by_tag;

    get_by_tag(state.database.pool(), tag_id)
        .await
        .map_err(|e| format!("Failed to get library by tag: {}", e))
}

/// Bulk assign a tag to multiple media items
#[tauri::command]
pub async fn bulk_assign_library_tag(
    state: State<'_, AppState>,
    media_ids: Vec<String>,
    tag_id: i64,
) -> Result<(), String> {
    use crate::database::tags::bulk_assign_tag;

    bulk_assign_tag(state.database.pool(), &media_ids, tag_id)
        .await
        .map_err(|e| format!("Failed to bulk assign tag: {}", e))
}

/// Bulk unassign a tag from multiple media items
#[tauri::command]
pub async fn bulk_unassign_library_tag(
    state: State<'_, AppState>,
    media_ids: Vec<String>,
    tag_id: i64,
) -> Result<(), String> {
    use crate::database::tags::bulk_unassign_tag;

    bulk_unassign_tag(state.database.pool(), &media_ids, tag_id)
        .await
        .map_err(|e| format!("Failed to bulk unassign tag: {}", e))
}

/// Bulk update library status for multiple items
#[tauri::command]
pub async fn bulk_update_library_status(
    state: State<'_, AppState>,
    media_ids: Vec<String>,
    status: String,
) -> Result<(), String> {
    use crate::database::library::{bulk_update_library_status as bulk_update, LibraryStatus};

    let status = LibraryStatus::from_str(&status)
        .ok_or_else(|| format!("Invalid library status: {}", status))?;

    bulk_update(state.database.pool(), &media_ids, status)
        .await
        .map_err(|e| format!("Failed to bulk update status: {}", e))
}

/// Bulk remove items from library
#[tauri::command]
pub async fn bulk_remove_from_library(
    state: State<'_, AppState>,
    media_ids: Vec<String>,
) -> Result<(), String> {
    use crate::database::library::bulk_remove_from_library as bulk_remove;

    bulk_remove(state.database.pool(), &media_ids)
        .await
        .map_err(|e| format!("Failed to bulk remove from library: {}", e))
}

// ==================== Media Commands ====================

/// Save media details to database
#[tauri::command]
pub async fn save_media_details(
    state: State<'_, AppState>,
    media: crate::database::media::MediaEntry,
    from_playback: Option<bool>,
) -> Result<(), String> {
    use crate::database::media::save_media;

    // Opening the player/reader would stamp "you opened this"; detail pages and downloads still save (download FK).
    if from_playback.unwrap_or(false) && state.incognito() {
        return Ok(());
    }

    save_media(state.database.pool(), &media)
        .await
        .map_err(|e| format!("Failed to save media: {}", e))
}

/// Get continue watching with full media details
#[tauri::command]
pub async fn get_continue_watching_with_details(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<Vec<crate::database::media::ContinueWatchingEntry>, String> {
    use crate::database::media::get_continue_watching_with_media;

    get_continue_watching_with_media(state.database.pool(), limit)
        .await
        .map_err(|e| format!("Failed to get continue watching: {}", e))
}

/// Get continue reading with full media details
#[tauri::command]
pub async fn get_continue_reading_with_details(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<Vec<crate::database::media::ContinueReadingEntry>, String> {
    use crate::database::media::get_continue_reading_with_media;

    get_continue_reading_with_media(state.database.pool(), limit)
        .await
        .map_err(|e| format!("Failed to get continue reading: {}", e))
}

/// Get downloads with full media details
#[tauri::command]
pub async fn get_downloads_with_media(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::media::DownloadWithMedia>, String> {
    use crate::database::media::get_downloads_with_media as get_downloads;

    get_downloads(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get downloads with media: {}", e))
}

/// Save episodes to database for caching
#[tauri::command]
pub async fn save_episodes(
    state: State<'_, AppState>,
    media_id: String,
    extension_id: String,
    episodes: Vec<crate::database::media::EpisodeEntry>,
) -> Result<(), String> {
    use crate::database::media::save_episodes as save_eps;

    save_eps(state.database.pool(), &media_id, &extension_id, &episodes)
        .await
        .map_err(|e| format!("Failed to save episodes: {}", e))
}

/// Get cached media details with episodes (for offline fallback)
#[tauri::command]
pub async fn get_cached_media_details(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<crate::database::media::CachedMediaDetails>, String> {
    use crate::database::media::get_cached_media_details as get_cached;

    get_cached(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get cached media details: {}", e))
}

// ==================== Discover Cache Commands ====================

/// Save discover results to cache
#[tauri::command]
pub async fn save_discover_cache(
    state: State<'_, AppState>,
    cache_key: String,
    data: String, // JSON-encoded SearchResult array
    media_type: String,
) -> Result<(), String> {
    use crate::database::discover_cache::save_discover_cache as save_cache;

    save_cache(state.database.pool(), &cache_key, &data, &media_type)
        .await
        .map_err(|e| format!("Failed to save discover cache: {}", e))
}

/// Get cached discover results
#[tauri::command]
pub async fn get_discover_cache(
    state: State<'_, AppState>,
    cache_key: String,
) -> Result<Option<crate::database::discover_cache::DiscoverCacheEntry>, String> {
    use crate::database::discover_cache::get_discover_cache as get_cache;

    get_cache(state.database.pool(), &cache_key)
        .await
        .map_err(|e| format!("Failed to get discover cache: {}", e))
}

/// Get cached discover results with freshness metadata (for SWR pattern)
#[tauri::command]
pub async fn get_discover_cache_with_freshness(
    state: State<'_, AppState>,
    cache_key: String,
) -> Result<Option<crate::database::discover_cache::CachedDataWithMeta>, String> {
    use crate::database::discover_cache::get_discover_cache_with_freshness as get_cache;

    get_cache(state.database.pool(), &cache_key)
        .await
        .map_err(|e| format!("Failed to get discover cache with freshness: {}", e))
}

/// Save discover results to cache with explicit TTL
#[tauri::command]
pub async fn save_discover_cache_with_ttl(
    state: State<'_, AppState>,
    cache_key: String,
    data: String,
    media_type: String,
    ttl_seconds: i64,
) -> Result<(), String> {
    use crate::database::discover_cache::save_discover_cache_with_ttl as save_cache;

    save_cache(state.database.pool(), &cache_key, &data, &media_type, ttl_seconds)
        .await
        .map_err(|e| format!("Failed to save discover cache with TTL: {}", e))
}

// ==================== Data Management Commands ====================

/// Clear all watch history
#[tauri::command]
pub async fn clear_all_watch_history(
    state: State<'_, AppState>,
) -> Result<(), String> {
    sqlx::query("DELETE FROM watch_history")
        .execute(state.database.pool())
        .await
        .map_err(|e| format!("Failed to clear watch history: {}", e))?;

    log::debug!("Cleared watch history");
    Ok(())
}

/// Clear all library entries
#[tauri::command]
pub async fn clear_library(
    state: State<'_, AppState>,
) -> Result<(), String> {
    sqlx::query("DELETE FROM library")
        .execute(state.database.pool())
        .await
        .map_err(|e| format!("Failed to clear library: {}", e))?;

    log::debug!("Cleared library");
    Ok(())
}

/// Clear all data (watch history, library, media cache)
#[tauri::command]
pub async fn clear_all_data(
    state: State<'_, AppState>,
) -> Result<(), String> {
    // Clear all tables (including id_mappings cache)
    let tables = vec!["watch_history", "library", "media", "id_mappings"];

    for table in tables {
        sqlx::query(&format!("DELETE FROM {}", table))
            .execute(state.database.pool())
            .await
            .map_err(|e| format!("Failed to clear {}: {}", table, e))?;
    }

    // Optimize database after clearing
    state.database.optimize()
        .await
        .map_err(|e| format!("Failed to optimize database: {}", e))?;

    log::debug!("Cleared all data");
    Ok(())
}

#[derive(serde::Serialize)]
pub struct StorageUsage {
    database_size: u64,
    downloads_size: u64,
    total_size: u64,
}

/// Get storage usage information
#[tauri::command]
pub async fn get_storage_usage(
    state: State<'_, AppState>,
    download_manager: State<'_, DownloadManager>,
) -> Result<StorageUsage, String> {
    let database_size = state.database.get_database_size()
        .await
        .map_err(|e| format!("Failed to get database size: {}", e))?;

    let downloads_size = download_manager.get_total_storage_used().await;

    Ok(StorageUsage {
        database_size,
        downloads_size,
        total_size: database_size + downloads_size,
    })
}

// ==================== Video Server Commands ====================

#[derive(serde::Serialize)]
pub struct VideoServerUrls {
    pub local_base_url: String,
    pub proxy_base_url: String,
    pub token: String,
    pub port: u16,
}

/// Get video server info for streaming
#[tauri::command]
pub async fn get_video_server_info(
    video_server: State<'_, VideoServerInfo>,
) -> Result<VideoServerUrls, String> {
    Ok(VideoServerUrls {
        local_base_url: format!("http://127.0.0.1:{}/local", video_server.port),
        proxy_base_url: format!("http://127.0.0.1:{}/proxy", video_server.port),
        token: video_server.access_token.clone(),
        port: video_server.port,
    })
}

/// Get streaming URL for a local downloaded file
#[tauri::command]
pub async fn get_local_video_url(
    video_server: State<'_, VideoServerInfo>,
    filename: String,
) -> Result<String, String> {
    Ok(video_server.local_url(&filename))
}

/// Get file size for a downloaded file path.
#[tauri::command]
pub async fn get_local_file_size(path: String) -> Result<u64, String> {
    tokio::fs::metadata(&path)
        .await
        .map(|m| m.len())
        .map_err(|e| format!("Failed to stat file: {}", e))
}

/// Detect older single-file MPEG-TS downloads stored in obfuscated .otaku files.
#[tauri::command]
pub async fn is_legacy_ts_download(path: String) -> Result<bool, String> {
    Ok(crate::video_server::is_obfuscated_mpeg_ts_file(&PathBuf::from(path)).await)
}

/// Get proxy URL for a remote video
#[tauri::command]
pub async fn get_proxy_video_url(
    video_server: State<'_, VideoServerInfo>,
    url: String,
) -> Result<String, String> {
    Ok(video_server.proxy_url(&url))
}

// ==================== System Stats Commands ====================

use std::sync::atomic::{AtomicBool, Ordering};

/// Event names for streaming
#[cfg(desktop)]
pub const SYSTEM_STATS_EVENT: &str = "system-stats";
pub const APP_LOGS_EVENT: &str = "app-logs";

/// Global flags for streaming control
#[cfg(desktop)]
static STATS_STREAMING: AtomicBool = AtomicBool::new(false);
static LOGS_STREAMING: AtomicBool = AtomicBool::new(false);

/// System statistics for developer debugging
#[derive(serde::Serialize, Clone)]
pub struct SystemStats {
    // Memory (in bytes)
    pub memory_used: u64,
    pub memory_total: u64,
    pub memory_percent: f32,

    // CPU (percentage)
    pub cpu_usage: f32,
    pub cpu_count: usize,

    // Process-specific
    pub process_memory: u64,
    pub process_cpu: f32,
    pub thread_count: usize,

    // Storage
    pub disk_used: u64,
    pub disk_total: u64,
    pub disk_percent: f32,
}

/// Get real-time system statistics for developer debugging
#[tauri::command]
pub async fn get_system_stats() -> Result<SystemStats, String> {
    // sysinfo is not available on mobile (it does not build for iOS)
    #[cfg(mobile)]
    {
        return Ok(SystemStats {
            memory_used: 0, memory_total: 0, memory_percent: 0.0,
            cpu_usage: 0.0, cpu_count: 0,
            process_memory: 0, process_cpu: 0.0, thread_count: 0,
            disk_used: 0, disk_total: 0, disk_percent: 0.0,
        });
    }

    #[cfg(desktop)]
    {
        use sysinfo::{System, Pid, Disks};

        // Create system info instance and refresh relevant data
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All);

        // Get CPU usage (average across all cores)
        let cpu_usage = sys.cpus().iter()
            .map(|cpu| cpu.cpu_usage())
            .sum::<f32>() / sys.cpus().len().max(1) as f32;

        let cpu_count = sys.cpus().len();

        // Get memory stats
        let memory_total = sys.total_memory();
        let memory_used = sys.used_memory();
        let memory_percent = if memory_total > 0 {
            (memory_used as f32 / memory_total as f32) * 100.0
        } else {
            0.0
        };

        // Get current process stats
        let current_pid = Pid::from_u32(std::process::id());
        let (process_memory, process_cpu, thread_count) = if let Some(process) = sys.process(current_pid) {
            (
                process.memory(),
                process.cpu_usage(),
                std::thread::available_parallelism()
                    .map(|p| p.get())
                    .unwrap_or(1)
            )
        } else {
            (0, 0.0, 1)
        };

        // Get disk stats (primary disk)
        let disks = Disks::new_with_refreshed_list();
        let (disk_used, disk_total) = disks.iter()
            .find(|d| d.mount_point() == std::path::Path::new("/"))
            .or_else(|| disks.first())
            .map(|d| {
                let total = d.total_space();
                let available = d.available_space();
                let used = total.saturating_sub(available);
                (used, total)
            })
            .unwrap_or((0, 0));

        let disk_percent = if disk_total > 0 {
            (disk_used as f32 / disk_total as f32) * 100.0
        } else {
            0.0
        };

        Ok(SystemStats {
            memory_used,
            memory_total,
            memory_percent,
            cpu_usage,
            cpu_count,
            process_memory,
            process_cpu,
            thread_count,
            disk_used,
            disk_total,
            disk_percent,
        })
    }
}

/// Start streaming system stats via events (emits every second)
#[tauri::command]
pub async fn start_stats_stream(app: tauri::AppHandle) -> Result<(), String> {
    // No-op on mobile (sysinfo not available)
    #[cfg(mobile)]
    {
        let _ = app;
        return Ok(());
    }

    #[cfg(desktop)]
    {
        // Check if already streaming
        if STATS_STREAMING.swap(true, Ordering::SeqCst) {
            return Ok(()); // Already streaming
        }

        tokio::spawn(async move {
            use sysinfo::{System, Pid, Disks};

            while STATS_STREAMING.load(Ordering::SeqCst) {
                // Collect stats
                let mut sys = System::new();
                sys.refresh_cpu_usage();
                sys.refresh_memory();
                sys.refresh_processes(sysinfo::ProcessesToUpdate::All);

                let cpu_usage = sys.cpus().iter()
                    .map(|cpu| cpu.cpu_usage())
                    .sum::<f32>() / sys.cpus().len().max(1) as f32;

                let cpu_count = sys.cpus().len();
                let memory_total = sys.total_memory();
                let memory_used = sys.used_memory();
                let memory_percent = if memory_total > 0 {
                    (memory_used as f32 / memory_total as f32) * 100.0
                } else {
                    0.0
                };

                let current_pid = Pid::from_u32(std::process::id());
                let (process_memory, process_cpu, thread_count) = if let Some(process) = sys.process(current_pid) {
                    (
                        process.memory(),
                        process.cpu_usage(),
                        std::thread::available_parallelism()
                            .map(|p| p.get())
                            .unwrap_or(1)
                    )
                } else {
                    (0, 0.0, 1)
                };

                let disks = Disks::new_with_refreshed_list();
                let (disk_used, disk_total) = disks.iter()
                    .find(|d| d.mount_point() == std::path::Path::new("/"))
                    .or_else(|| disks.first())
                    .map(|d| {
                        let total = d.total_space();
                        let available = d.available_space();
                        let used = total.saturating_sub(available);
                        (used, total)
                    })
                    .unwrap_or((0, 0));

                let disk_percent = if disk_total > 0 {
                    (disk_used as f32 / disk_total as f32) * 100.0
                } else {
                    0.0
                };

                let stats = SystemStats {
                    memory_used,
                    memory_total,
                    memory_percent,
                    cpu_usage,
                    cpu_count,
                    process_memory,
                    process_cpu,
                    thread_count,
                    disk_used,
                    disk_total,
                    disk_percent,
                };

                // Emit event
                if let Err(e) = app.emit(SYSTEM_STATS_EVENT, &stats) {
                    log::error!("Failed to emit stats event: {}", e);
                }

                // Wait 1 second before next update
                tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;
            }
        });

        Ok(())
    }
}

/// Stop streaming system stats
#[tauri::command]
pub async fn stop_stats_stream() -> Result<(), String> {
    #[cfg(desktop)]
    {
        STATS_STREAMING.store(false, Ordering::SeqCst);
    }
    Ok(())
}

// ==================== Log Commands ====================

/// Log entry structure
#[derive(serde::Serialize, Clone)]
pub struct LogEntry {
    pub timestamp: String,
    pub level: String,
    pub message: String,
}

/// Get application logs for debugging
#[tauri::command]
pub async fn get_app_logs(
    app: tauri::AppHandle,
    lines: Option<usize>,
) -> Result<Vec<LogEntry>, String> {
    use std::io::{BufRead, BufReader};
    use std::fs::File;

    // Get log directory
    let log_dir = app.path().app_log_dir()
        .map_err(|e| format!("Failed to get log directory: {}", e))?;

    let log_file = log_dir.join("otaku.log");

    if !log_file.exists() {
        return Ok(vec![]);
    }

    let file = File::open(&log_file)
        .map_err(|e| format!("Failed to open log file: {}", e))?;

    let reader = BufReader::new(file);
    let all_lines: Vec<String> = reader.lines()
        .filter_map(|l| l.ok())
        .collect();

    // Take last N lines (default 100)
    let limit = lines.unwrap_or(100);
    let start = all_lines.len().saturating_sub(limit);
    let recent_lines = &all_lines[start..];

    // Parse log entries
    let entries: Vec<LogEntry> = recent_lines.iter()
        .map(|line| {
            // Try to parse structured log format: [TIMESTAMP][LEVEL] message
            // Or just treat as message if unparseable
            if let Some(bracket_end) = line.find(']') {
                let timestamp = line[1..bracket_end].to_string();
                let rest = &line[bracket_end + 1..];

                if let Some(level_end) = rest.find(']') {
                    let level = rest[1..level_end].to_string();
                    let message = rest[level_end + 1..].trim().to_string();
                    return LogEntry { timestamp, level, message };
                }
            }

            LogEntry {
                timestamp: String::new(),
                level: "INFO".to_string(),
                message: line.clone(),
            }
        })
        .collect();

    Ok(entries)
}

/// Clear application logs
#[tauri::command]
pub async fn clear_app_logs(app: tauri::AppHandle) -> Result<(), String> {
    let log_dir = app.path().app_log_dir()
        .map_err(|e| format!("Failed to get log directory: {}", e))?;

    let log_file = log_dir.join("otaku.log");

    if log_file.exists() {
        std::fs::write(&log_file, "")
            .map_err(|e| format!("Failed to clear log file: {}", e))?;
    }

    Ok(())
}

/// Get log file path
#[tauri::command]
pub async fn get_log_file_path(app: tauri::AppHandle) -> Result<String, String> {
    let log_dir = app.path().app_log_dir()
        .map_err(|e| format!("Failed to get log directory: {}", e))?;

    let log_file = log_dir.join("otaku.log");
    Ok(log_file.to_string_lossy().to_string())
}

/// Start streaming logs via events (emits every 2 seconds)
#[tauri::command]
pub async fn start_logs_stream(app: tauri::AppHandle) -> Result<(), String> {
    use std::sync::atomic::AtomicUsize;

    // Check if already streaming
    if LOGS_STREAMING.swap(true, Ordering::SeqCst) {
        return Ok(()); // Already streaming
    }

    // Track last known line count to detect new logs
    static LAST_LINE_COUNT: AtomicUsize = AtomicUsize::new(0);

    tokio::spawn(async move {
        use std::io::{BufRead, BufReader};
        use std::fs::File;

        let log_dir = match app.path().app_log_dir() {
            Ok(dir) => dir,
            Err(e) => {
                log::error!("Failed to get log directory: {}", e);
                LOGS_STREAMING.store(false, Ordering::SeqCst);
                return;
            }
        };
        let log_file = log_dir.join("otaku.log");

        while LOGS_STREAMING.load(Ordering::SeqCst) {
            if log_file.exists() {
                if let Ok(file) = File::open(&log_file) {
                    let reader = BufReader::new(file);
                    let all_lines: Vec<String> = reader.lines()
                        .filter_map(|l| l.ok())
                        .collect();

                    let current_count = all_lines.len();
                    let last_count = LAST_LINE_COUNT.load(Ordering::SeqCst);

                    // Only emit if there are new logs or first run
                    if current_count != last_count || last_count == 0 {
                        LAST_LINE_COUNT.store(current_count, Ordering::SeqCst);

                        // Get last 100 lines
                        let start = current_count.saturating_sub(100);
                        let recent_lines = &all_lines[start..];

                        let entries: Vec<LogEntry> = recent_lines.iter()
                            .map(|line| {
                                if let Some(bracket_end) = line.find(']') {
                                    let timestamp = line[1..bracket_end].to_string();
                                    let rest = &line[bracket_end + 1..];

                                    if let Some(level_end) = rest.find(']') {
                                        let level = rest[1..level_end].to_string();
                                        let message = rest[level_end + 1..].trim().to_string();
                                        return LogEntry { timestamp, level, message };
                                    }
                                }
                                LogEntry {
                                    timestamp: String::new(),
                                    level: "INFO".to_string(),
                                    message: line.clone(),
                                }
                            })
                            .collect();

                        if let Err(e) = app.emit(APP_LOGS_EVENT, &entries) {
                            log::error!("Failed to emit logs event: {}", e);
                        }
                    }
                }
            }

            // Wait 2 seconds before checking again
            tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;
        }
    });

    Ok(())
}

/// Stop streaming logs
#[tauri::command]
pub async fn stop_logs_stream() -> Result<(), String> {
    LOGS_STREAMING.store(false, Ordering::SeqCst);
    Ok(())
}

// ==================== Chapter Download Commands ====================

/// Start downloading a manga chapter
#[tauri::command]
pub async fn start_chapter_download(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    download_manager: State<'_, DownloadManager>,
    media_id: String,
    media_title: String,
    chapter_id: String,
    chapter_number: f64,
    image_urls: Vec<String>,
    custom_path: Option<String>,
) -> Result<String, String> {
    // Use custom path if provided, otherwise use default downloads directory
    let downloads_dir = custom_path
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(download_manager.get_downloads_directory()));

    chapter_downloads::start_chapter_download(
        state.database.pool(),
        app,
        downloads_dir,
        &media_id,
        &media_title,
        &chapter_id,
        chapter_number,
        image_urls,
    )
    .await
    .map_err(|e| format!("Failed to start chapter download: {}", e))
}

/// Get chapter download progress
#[tauri::command]
pub async fn get_chapter_download_progress(
    state: State<'_, AppState>,
    download_id: String,
) -> Result<Option<chapter_downloads::ChapterDownloadProgress>, String> {
    chapter_downloads::get_chapter_download_progress(state.database.pool(), &download_id)
        .await
        .map_err(|e| format!("Failed to get chapter download progress: {}", e))
}

/// Check if a chapter is downloaded
#[tauri::command]
pub async fn is_chapter_downloaded(
    state: State<'_, AppState>,
    media_id: String,
    chapter_id: String,
) -> Result<bool, String> {
    chapter_downloads::is_chapter_downloaded(state.database.pool(), &media_id, &chapter_id)
        .await
        .map_err(|e| format!("Failed to check chapter download status: {}", e))
}

/// Get downloaded chapter images (local paths)
#[tauri::command]
pub async fn get_downloaded_chapter_images(
    state: State<'_, AppState>,
    media_id: String,
    chapter_id: String,
) -> Result<Vec<String>, String> {
    chapter_downloads::get_downloaded_chapter_images(state.database.pool(), &media_id, &chapter_id)
        .await
        .map_err(|e| format!("Failed to get downloaded chapter images: {}", e))
}

/// Cancel an ongoing chapter download
#[tauri::command]
pub async fn cancel_chapter_download(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    media_id: String,
    chapter_id: String,
) -> Result<(), String> {
    chapter_downloads::cancel_chapter_download(state.database.pool(), &app_handle, &media_id, &chapter_id)
        .await
        .map_err(|e| format!("Failed to cancel chapter download: {}", e))
}

/// Delete a chapter download
#[tauri::command]
pub async fn delete_chapter_download(
    state: State<'_, AppState>,
    media_id: String,
    chapter_id: String,
) -> Result<(), String> {
    chapter_downloads::delete_chapter_download(state.database.pool(), &media_id, &chapter_id)
        .await
        .map_err(|e| format!("Failed to delete chapter download: {}", e))
}

/// Clear completed chapter downloads from the Download Manager list
#[tauri::command]
pub async fn clear_completed_chapter_downloads(
    state: State<'_, AppState>,
) -> Result<(), String> {
    chapter_downloads::clear_completed_chapter_downloads(state.database.pool())
        .await
        .map(|_| ())
        .map_err(|e| format!("Failed to clear completed chapter downloads: {}", e))
}

/// Clear failed chapter downloads from the Download Manager list
#[tauri::command]
pub async fn clear_failed_chapter_downloads(
    state: State<'_, AppState>,
) -> Result<(), String> {
    chapter_downloads::clear_failed_chapter_downloads(state.database.pool())
        .await
        .map(|_| ())
        .map_err(|e| format!("Failed to clear failed chapter downloads: {}", e))
}

/// List all chapter downloads for a manga
#[tauri::command]
pub async fn list_chapter_downloads(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Vec<chapter_downloads::ChapterDownloadProgress>, String> {
    chapter_downloads::list_chapter_downloads(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to list chapter downloads: {}", e))
}

/// Get all downloaded manga with chapter counts
#[tauri::command]
pub async fn get_downloaded_manga(
    state: State<'_, AppState>,
) -> Result<Vec<chapter_downloads::DownloadedManga>, String> {
    chapter_downloads::get_all_downloaded_manga(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get downloaded manga: {}", e))
}

/// List ALL chapter downloads across all manga (for Download Manager)
#[tauri::command]
pub async fn list_all_chapter_downloads(
    state: State<'_, AppState>,
) -> Result<Vec<chapter_downloads::ChapterDownloadWithTitle>, String> {
    chapter_downloads::list_all_chapter_downloads(state.database.pool())
        .await
        .map_err(|e| format!("Failed to list all chapter downloads: {}", e))
}

// ==================== Notification Commands ====================

use crate::notifications::{self, NotificationPayload, NotificationType};

/// Create and save a notification to the database
#[tauri::command]
pub async fn create_notification(
    state: State<'_, AppState>,
    notification_type: String,
    title: String,
    message: String,
    source: Option<String>,
    action_label: Option<String>,
    action_route: Option<String>,
    metadata: Option<serde_json::Value>,
) -> Result<String, String> {
    let n_type = match notification_type.as_str() {
        "success" => NotificationType::Success,
        "error" => NotificationType::Error,
        "warning" => NotificationType::Warning,
        _ => NotificationType::Info,
    };

    let mut notification = NotificationPayload::new(n_type, title, message);

    if let Some(src) = source {
        notification = notification.with_source(src);
    }

    if let Some(label) = action_label {
        notification = notification.with_action(label, action_route, None);
    }

    if let Some(meta) = metadata {
        notification = notification.with_metadata(meta);
    }

    let notification_id = notification.id.clone();

    if state.incognito() {
        return Ok(notification_id);
    }

    notifications::save_notification_public(state.database.pool(), &notification)
        .await
        .map_err(|e| format!("Failed to save notification: {}", e))?;

    Ok(notification_id)
}

/// List notifications from database
#[tauri::command]
pub async fn list_notifications(
    state: State<'_, AppState>,
    limit: Option<i32>,
    include_dismissed: Option<bool>,
) -> Result<Vec<NotificationPayload>, String> {
    let limit = limit.unwrap_or(50);
    let include_dismissed = include_dismissed.unwrap_or(false);

    notifications::list_notifications(state.database.pool(), limit, include_dismissed)
        .await
        .map_err(|e| format!("Failed to list notifications: {}", e))
}

/// Mark a notification as read
#[tauri::command]
pub async fn mark_notification_read(
    state: State<'_, AppState>,
    notification_id: String,
) -> Result<(), String> {
    notifications::mark_notification_read(state.database.pool(), &notification_id)
        .await
        .map_err(|e| format!("Failed to mark notification as read: {}", e))
}

/// Mark all notifications as read
#[tauri::command]
pub async fn mark_all_notifications_read(
    state: State<'_, AppState>,
) -> Result<(), String> {
    notifications::mark_all_notifications_read(state.database.pool())
        .await
        .map_err(|e| format!("Failed to mark all notifications as read: {}", e))
}

/// Dismiss a notification
#[tauri::command]
pub async fn dismiss_notification(
    state: State<'_, AppState>,
    notification_id: String,
) -> Result<(), String> {
    notifications::dismiss_notification(state.database.pool(), &notification_id)
        .await
        .map_err(|e| format!("Failed to dismiss notification: {}", e))
}

/// Clear all notifications
#[tauri::command]
pub async fn clear_all_notifications(
    state: State<'_, AppState>,
) -> Result<(), String> {
    notifications::clear_all_notifications(state.database.pool())
        .await
        .map_err(|e| format!("Failed to clear notifications: {}", e))
}

/// Get count of unread notifications
#[tauri::command]
pub async fn get_unread_notification_count(
    state: State<'_, AppState>,
) -> Result<i32, String> {
    notifications::get_unread_count(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get unread count: {}", e))
}

// ============================================================================
// App Settings Commands
// ============================================================================

/// Update check info returned to frontend
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct UpdateCheckInfo {
    pub last_check: Option<i64>,
    pub next_check: Option<i64>,
    pub notified_version: Option<String>,
}

/// Get update check info from database
#[tauri::command]
pub async fn get_update_check_info(
    state: State<'_, AppState>,
) -> Result<UpdateCheckInfo, String> {
    let pool = state.database.pool();

    // Get last check timestamp
    let last_check: Option<i64> = sqlx::query_scalar(
        "SELECT CAST(value AS INTEGER) FROM app_settings WHERE key = 'update_last_check'"
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Failed to get last check: {}", e))?;

    // Get notified version
    let notified_version: Option<String> = sqlx::query_scalar(
        "SELECT value FROM app_settings WHERE key = 'update_notified_version'"
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Failed to get notified version: {}", e))?;

    // Calculate next check (24 hours after last check)
    let next_check = last_check.map(|ts| ts + (24 * 60 * 60 * 1000));

    Ok(UpdateCheckInfo {
        last_check,
        next_check,
        notified_version,
    })
}

/// Set update check info in database
#[tauri::command]
pub async fn set_update_check_info(
    state: State<'_, AppState>,
    last_check: Option<i64>,
    notified_version: Option<String>,
) -> Result<(), String> {
    let pool = state.database.pool();
    let now = chrono::Utc::now().timestamp_millis();

    // Update last check if provided
    if let Some(ts) = last_check {
        sqlx::query(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('update_last_check', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#
        )
        .bind(ts.to_string())
        .bind(now)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to set last check: {}", e))?;
    }

    // Update notified version if provided
    if let Some(version) = notified_version {
        sqlx::query(
            r#"
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('update_notified_version', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            "#
        )
        .bind(version)
        .bind(now)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to set notified version: {}", e))?;
    }

    Ok(())
}

/// Notify that an app update is available. Called by the frontend when the
/// updater plugin detects a new version. Routes through `emit_notification` so
/// a native banner fires when the window is hidden.
#[tauri::command]
pub async fn notify_update_available(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    version: String,
) -> Result<(), String> {
    let pool = state.database.pool().clone();
    crate::notifications::notify_app_update_available(&app, Some(&pool), &version)
        .await
        .map_err(|e| e.to_string())
}

// ============================================================================
// Release Checker Commands
// ============================================================================

use crate::release_checker::{
    self, CheckLogEntry, MediaReleaseState, ReleaseCheckResult, ReleaseCheckSettings,
    ReleaseCheckStatus, TrackingDebugInfo,
};

/// Get release check settings
#[tauri::command]
pub async fn get_release_check_settings(
    state: State<'_, AppState>,
) -> Result<ReleaseCheckSettings, String> {
    release_checker::get_release_settings(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get release settings: {}", e))
}

/// Update release check settings (V2 with granular intervals)
#[tauri::command]
pub async fn update_release_check_settings(
    state: State<'_, AppState>,
    app: AppHandle,
    enabled: bool,
    interval_hours: Option<u32>,
    interval_minutes: Option<u32>,
) -> Result<(), String> {
    // Support both legacy interval_hours and new interval_minutes
    let interval = interval_minutes
        .or_else(|| interval_hours.map(|h| h * 60))
        .unwrap_or(120);

    let settings = ReleaseCheckSettings {
        enabled,
        interval_minutes: interval,
        fast_interval_minutes: 30,
        retry_delay_minutes: 5,
        max_retries: 3,
        last_full_check: None,
        interval_hours: None,
    };

    release_checker::update_release_settings(state.database.pool(), &settings)
        .await
        .map_err(|e| format!("Failed to update release settings: {}", e))?;

    // Start or stop checker based on enabled status
    if enabled {
        if !release_checker::is_checker_running() {
            release_checker::start_release_checker(app).await;
        }
    } else {
        release_checker::stop_release_checker();
    }

    Ok(())
}

#[tauri::command]
pub async fn check_for_new_releases(
    app: AppHandle,
    force: Option<bool>,
) -> Result<Vec<ReleaseCheckResult>, String> {
    if force.unwrap_or(false) {
        release_checker::run_release_check_force(&app)
            .await
            .map_err(|e| format!("Release check failed: {}", e))
    } else {
        release_checker::run_full_release_check(&app, true)
            .await
            .map_err(|e| format!("Release check failed: {}", e))
    }
}

#[tauri::command]
pub async fn stop_release_check() -> Result<(), String> {
    release_checker::stop_release_checker();
    release_checker::stop_manual_release_check();
    Ok(())
}

/// Get release check status
#[tauri::command]
pub async fn get_release_check_status(
    state: State<'_, AppState>,
) -> Result<ReleaseCheckStatus, String> {
    release_checker::get_release_check_status(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get release status: {}", e))
}

/// Initialize release tracking for a media item
#[tauri::command]
pub async fn initialize_release_tracking(
    state: State<'_, AppState>,
    media_id: String,
    extension_id: String,
    media_type: String,
    current_count: i32,
) -> Result<(), String> {
    release_checker::initialize_tracking(
        state.database.pool(),
        &media_id,
        &extension_id,
        &media_type,
        current_count,
    )
    .await
    .map_err(|e| format!("Failed to initialize tracking: {}", e))
}

/// Get release tracking status for multiple media items
#[tauri::command]
pub async fn get_release_tracking_status(
    state: State<'_, AppState>,
    media_ids: Vec<String>,
) -> Result<Vec<String>, String> {
    if media_ids.is_empty() {
        return Ok(Vec::new());
    }

    let pool = state.database.pool();

    // Build placeholders for the IN clause
    let placeholders = media_ids.iter().map(|_| "?").collect::<Vec<_>>().join(",");
    let query = format!(
        "SELECT media_id FROM release_tracking WHERE media_id IN ({})",
        placeholders
    );

    let mut query_builder = sqlx::query_scalar(&query);
    for media_id in &media_ids {
        query_builder = query_builder.bind(media_id);
    }

    let tracked: Vec<String> = query_builder
        .fetch_all(pool)
        .await
        .map_err(|e| format!("Failed to get tracking status: {}", e))?;

    Ok(tracked)
}

// ============================================================================
// Release Checker V2 Commands (New)
// ============================================================================

/// Get release states for multiple media (used by frontend for NEW badges)
#[tauri::command]
pub async fn get_media_release_states(
    state: State<'_, AppState>,
    media_ids: Vec<String>,
) -> Result<Vec<MediaReleaseState>, String> {
    release_checker::get_media_release_states(state.database.pool(), media_ids)
        .await
        .map_err(|e| format!("Failed to get release states: {}", e))
}

/// Acknowledge new releases (dismiss NEW badge)
#[tauri::command]
pub async fn acknowledge_new_releases(
    state: State<'_, AppState>,
    media_id: String,
    up_to_number: Option<f32>,
) -> Result<(), String> {
    release_checker::acknowledge_new_releases(state.database.pool(), &media_id, up_to_number)
        .await
        .map_err(|e| format!("Failed to acknowledge releases: {}", e))
}

/// Get release check history for debugging
#[tauri::command]
pub async fn get_release_check_history(
    state: State<'_, AppState>,
    media_id: String,
    limit: Option<i32>,
) -> Result<Vec<CheckLogEntry>, String> {
    release_checker::get_release_check_history(
        state.database.pool(),
        &media_id,
        limit.unwrap_or(20),
    )
    .await
    .map_err(|e| format!("Failed to get check history: {}", e))
}

/// Get full tracking debug info for a media item
#[tauri::command]
pub async fn get_release_tracking_debug(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<TrackingDebugInfo>, String> {
    release_checker::get_release_tracking_debug(state.database.pool(), &media_id)
        .await
        .map_err(|e| format!("Failed to get tracking debug: {}", e))
}

/// Initialize release tracking with V2 fields (includes episode number and status)
#[tauri::command]
pub async fn initialize_release_tracking_v2(
    state: State<'_, AppState>,
    media_id: String,
    extension_id: String,
    media_type: String,
    current_count: i32,
    latest_number: Option<f32>,
    latest_id: Option<String>,
    raw_status: Option<String>,
) -> Result<(), String> {
    release_checker::initialize_tracking_v2(
        state.database.pool(),
        &media_id,
        &extension_id,
        &media_type,
        current_count,
        latest_number,
        latest_id.as_deref(),
        raw_status.as_deref(),
    )
    .await
    .map_err(|e| format!("Failed to initialize V2 tracking: {}", e))
}

// ============================================================================
// App Settings Commands
// ============================================================================

/// Get an app setting by key
#[tauri::command]
pub async fn get_app_setting(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<String>, String> {
    let pool = state.database.pool();

    let value: Option<String> = sqlx::query_scalar(
        "SELECT value FROM app_settings WHERE key = ?"
    )
    .bind(&key)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Failed to get setting '{}': {}", key, e))?;

    Ok(value)
}

/// Set an app setting (creates or updates)
#[tauri::command]
pub async fn set_app_setting(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<(), String> {
    let pool = state.database.pool();
    let now = chrono::Utc::now().timestamp_millis();

    sqlx::query(
        r#"
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        "#
    )
    .bind(&key)
    .bind(&value)
    .bind(now)
    .execute(pool)
    .await
    .map_err(|e| format!("Failed to set setting '{}': {}", key, e))?;

    log::debug!("Set app setting: {} = {}", key, value);
    Ok(())
}

/// Delete an app setting
#[tauri::command]
pub async fn delete_app_setting(
    state: State<'_, AppState>,
    key: String,
) -> Result<(), String> {
    let pool = state.database.pool();

    sqlx::query("DELETE FROM app_settings WHERE key = ?")
        .bind(&key)
        .execute(pool)
        .await
        .map_err(|e| format!("Failed to delete setting '{}': {}", key, e))?;

    log::debug!("Deleted app setting: {}", key);
    Ok(())
}

/// Get YouTube video URL using Invidious API (simple, no authentication needed)
#[tauri::command]
pub async fn get_youtube_video_url(
    video_id: String,
    video_server: State<'_, VideoServerInfo>
) -> Result<String, String> {
    log::info!("[YouTube] Fetching video URL for ID: {}", video_id);

    // Try popular Invidious instances
    let instances = [
        "https://invidious.privacyredirect.com",
        "https://yewtu.be",
        "https://invidious.fdn.fr",
    ];

    for instance in instances.iter() {
        let api_url = format!("{}/api/v1/videos/{}?local=true", instance, video_id);
        log::debug!("[YouTube] Trying Invidious instance: {}", instance);

        // Make request to Invidious API
        let response = match ureq::get(&api_url)
            .timeout(std::time::Duration::from_secs(10))
            .call()
        {
            Ok(r) => r,
            Err(e) => {
                log::debug!("[YouTube] Instance {} failed: {}", instance, e);
                continue;
            }
        };

        // Parse JSON response
        let json: serde_json::Value = match response.into_json() {
            Ok(j) => j,
            Err(e) => {
                log::debug!("[YouTube] Failed to parse JSON from {}: {}", instance, e);
                continue;
            }
        };

        // Get the best quality video URL from adaptiveFormats
        // adaptiveFormats contains separate video/audio streams
        if let Some(formats) = json["adaptiveFormats"].as_array() {
            // Find format with both video and audio, prefer highest quality
            for format in formats.iter() {
                if let Some(url) = format["url"].as_str() {
                    // Check if this format has video
                    let has_video = format["qualityLabel"].as_str().is_some();

                    if has_video {
                        log::info!("[YouTube] ✓ Got video URL from {}", instance);
                        // Proxy through our server to add proper headers
                        let proxied_url = video_server.proxy_url(url);
                        return Ok(proxied_url);
                    }
                }
            }
        }

        log::debug!("[YouTube] No suitable format found from {}", instance);
    }

    Err("All Invidious instances failed".to_string())
}

// ============================================================================
// Export/Import Commands
// ============================================================================

use crate::database::export_import::{
    ExportData, ImportOptions, ImportResult, export_all_data, import_data,
};

/// Export all user data to JSON
#[tauri::command]
pub async fn export_user_data(
    state: State<'_, AppState>,
) -> Result<ExportData, String> {
    // Get app version from Cargo.toml
    let app_version = env!("CARGO_PKG_VERSION");

    export_all_data(state.database.pool(), app_version)
        .await
        .map_err(|e| format!("Failed to export data: {}", e))
}

/// Import user data from JSON
#[tauri::command]
pub async fn import_user_data(
    state: State<'_, AppState>,
    data: ExportData,
    options: ImportOptions,
) -> Result<ImportResult, String> {
    import_data(state.database.pool(), data, options)
        .await
        .map_err(|e| format!("Failed to import data: {}", e))
}

// ============================================================================
// Auto-Backup Commands
// ============================================================================

use crate::auto_backup::{
    self, AutoBackupSettings, BackupResult,
    get_auto_backup_settings, save_auto_backup_settings,
    perform_backup, list_backups, get_backup_dir, get_default_backup_dir,
};

/// Get auto-backup settings
#[tauri::command]
pub async fn get_auto_backup_config(
    state: State<'_, AppState>,
) -> Result<AutoBackupSettings, String> {
    get_auto_backup_settings(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get auto-backup settings: {}", e))
}

/// Update auto-backup settings
#[tauri::command]
pub async fn update_auto_backup_config(
    state: State<'_, AppState>,
    app: AppHandle,
    settings: AutoBackupSettings,
) -> Result<(), String> {
    save_auto_backup_settings(state.database.pool(), &settings)
        .await
        .map_err(|e| format!("Failed to save auto-backup settings: {}", e))?;

    // Start or restart the backup task if enabled
    if settings.enabled {
        auto_backup::start_auto_backup_task(app).await;
    }

    Ok(())
}

/// Trigger a manual backup now
#[tauri::command]
pub async fn trigger_backup_now(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<BackupResult, String> {
    let settings = get_auto_backup_settings(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get settings: {}", e))?;

    perform_backup(state.database.pool(), &app, &settings)
        .await
        .map_err(|e| format!("Backup failed: {}", e))
}

/// List available backups
#[tauri::command]
pub async fn list_available_backups(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Vec<BackupInfo>, String> {
    let settings = get_auto_backup_settings(state.database.pool())
        .await
        .map_err(|e| format!("Failed to get settings: {}", e))?;

    let backup_dir = get_backup_dir(&settings, &app);
    let backups = list_backups(&backup_dir)
        .await
        .map_err(|e| format!("Failed to list backups: {}", e))?;

    Ok(backups
        .into_iter()
        .map(|(path, date)| BackupInfo {
            file_path: path.to_string_lossy().to_string(),
            file_name: path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            created_at: date.to_rfc3339(),
            size_bytes: std::fs::metadata(&path)
                .map(|m| m.len())
                .unwrap_or(0),
        })
        .collect())
}

#[derive(serde::Serialize)]
pub struct BackupInfo {
    pub file_path: String,
    pub file_name: String,
    pub created_at: String,
    pub size_bytes: u64,
}

/// Get default backup directory path
#[tauri::command]
pub async fn get_default_backup_directory(
    app: AppHandle,
) -> Result<String, String> {
    Ok(get_default_backup_dir(&app).to_string_lossy().to_string())
}

/// Delete a specific backup file
#[tauri::command]
pub async fn delete_backup(
    file_path: String,
) -> Result<(), String> {
    // Security: only allow deleting files that match our backup pattern
    let path = std::path::Path::new(&file_path);
    if let Some(filename) = path.file_name().and_then(|n| n.to_str()) {
        if !filename.starts_with("otaku-auto-backup-") || !filename.ends_with(".json") {
            return Err("Invalid backup file".to_string());
        }
    } else {
        return Err("Invalid file path".to_string());
    }

    tokio::fs::remove_file(&file_path)
        .await
        .map_err(|e| format!("Failed to delete backup: {}", e))
}

// ============================================================================
// Migration Commands (AllAnime → Jikan)
// ============================================================================

use crate::database::migration_runner::{self, MigrationProgress};

/// Check if AllAnime → Jikan migration is needed
#[tauri::command]
pub async fn check_migration_needed(
    state: State<'_, AppState>,
) -> Result<bool, String> {
    migration_runner::needs_migration(state.database.pool()).await
}

/// Start the AllAnime → Jikan migration in the background
/// Returns immediately; emits "migration_progress" events as it runs
#[tauri::command]
pub async fn start_migration(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    let pool = state.database.pool().clone();
    tokio::spawn(async move {
        if let Err(e) = migration_runner::run_migration(pool, app).await {
            log::error!("Migration failed: {}", e);
            let mut progress = migration_runner::MIGRATION_PROGRESS.lock().unwrap();
            progress.status = "error".to_string();
            progress.current_title = e;
        }
    });
    Ok(())
}

/// Get current migration progress
#[tauri::command]
pub async fn get_migration_progress() -> Result<MigrationProgress, String> {
    let progress = migration_runner::MIGRATION_PROGRESS.lock().unwrap().clone();
    Ok(progress)
}

// --- History Commands ---

#[tauri::command]
pub async fn get_all_history(
    state: State<'_, AppState>,
    page: i32,
    limit: i32,
    media_type: Option<String>,
    search: Option<String>,
) -> Result<Vec<crate::database::history::HistoryEntry>, String> {
    let pool = state.database.pool();
    crate::database::history::get_all_history(
        pool, page, limit,
        media_type.as_deref(),
        search.as_deref(),
    ).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_history_grouped_by_media(
    state: State<'_, AppState>,
    page: i32,
    limit: i32,
    media_type: Option<String>,
    search: Option<String>,
) -> Result<Vec<crate::database::history::MediaHistorySummary>, String> {
    let pool = state.database.pool();
    crate::database::history::get_history_grouped_by_media(
        pool, page, limit,
        media_type.as_deref(),
        search.as_deref(),
    ).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_watch_history_entry(
    state: State<'_, AppState>,
    media_id: String,
    episode_id: String,
) -> Result<(), String> {
    let pool = state.database.pool();
    crate::database::history::remove_watch_history_entry(pool, &media_id, &episode_id)
        .await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_reading_history_entry(
    state: State<'_, AppState>,
    media_id: String,
    chapter_id: String,
) -> Result<(), String> {
    let pool = state.database.pool();
    crate::database::history::remove_reading_history_entry(pool, &media_id, &chapter_id)
        .await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn clear_all_reading_history(
    state: State<'_, AppState>,
) -> Result<(), String> {
    let pool = state.database.pool();
    crate::database::history::clear_all_reading_history(pool)
        .await.map_err(|e| e.to_string())
}

// --- Stats Commands ---

#[tauri::command]
pub async fn get_watch_stats_summary(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::WatchStatsSummary, String> {
    let pool = state.database.pool();
    crate::database::stats::get_watch_stats_summary(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_reading_stats_summary(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::ReadingStatsSummary, String> {
    let pool = state.database.pool();
    crate::database::stats::get_reading_stats_summary(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_daily_activity(
    state: State<'_, AppState>,
    days: i32,
) -> Result<Vec<crate::database::stats::DailyActivity>, String> {
    log::info!("Command get_daily_activity invoked with days={}", days);
    let pool = state.database.pool();
    match crate::database::stats::get_daily_activity(pool, days).await {
        Ok(data) => {
            log::info!("Command get_daily_activity success: {} entries", data.len());
            Ok(data)
        }
        Err(e) => {
            log::error!("Command get_daily_activity error: {}", e);
            Err(e.to_string())
        }
    }
}

#[tauri::command]
pub async fn get_genre_stats(
    state: State<'_, AppState>,
    media_type: Option<String>,
) -> Result<Vec<crate::database::stats::GenreStat>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_genre_stats(pool, media_type.as_deref()).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_completion_stats(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::CompletionStats, String> {
    let pool = state.database.pool();
    crate::database::stats::get_completion_stats(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_top_watched_anime(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<Vec<crate::database::stats::TopWatchedEntry>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_top_watched_anime(pool, limit).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_top_read_manga(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<Vec<crate::database::stats::TopReadEntry>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_top_read_manga(pool, limit).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_streak_stats(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::StreakStats, String> {
    let pool = state.database.pool();
    crate::database::stats::get_streak_stats(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_activity_patterns(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::ActivityPatterns, String> {
    let pool = state.database.pool();
    crate::database::stats::get_activity_patterns(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_binge_stats(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::BingeStats, String> {
    let pool = state.database.pool();
    crate::database::stats::get_binge_stats(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_peak_hours(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::stats::HourlyActivity>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_peak_hours(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_completion_rate(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::CompletionRateStats, String> {
    let pool = state.database.pool();
    crate::database::stats::get_completion_rate(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_score_distribution(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::ScoreDistribution, String> {
    let pool = state.database.pool();
    crate::database::stats::get_score_distribution(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_content_type_breakdown(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::stats::ContentTypeEntry>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_content_type_breakdown(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_seasonal_trends(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::stats::SeasonEntry>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_seasonal_trends(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_watch_completion_rate(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::WatchCompletionRateStats, String> {
    let pool = state.database.pool();
    crate::database::stats::get_watch_completion_rate(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_favorites_stats(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::FavoritesStats, String> {
    let pool = state.database.pool();
    crate::database::stats::get_favorites_stats(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_time_to_completion(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::TimeToCompletion, String> {
    let pool = state.database.pool();
    crate::database::stats::get_time_to_completion(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_year_distribution(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::stats::YearDistEntry>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_year_distribution(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_milestones(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::MilestoneStats, String> {
    let pool = state.database.pool();
    crate::database::stats::get_milestones(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_monthly_recap(
    state: State<'_, AppState>,
) -> Result<crate::database::stats::MonthlyRecap, String> {
    let pool = state.database.pool();
    crate::database::stats::get_monthly_recap(pool).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_rating_comparison(
    state: State<'_, AppState>,
) -> Result<Vec<crate::database::stats::RatingComparisonEntry>, String> {
    let pool = state.database.pool();
    crate::database::stats::get_rating_comparison(pool).await.map_err(|e| e.to_string())
}

// Recommendations
#[tauri::command]
pub async fn get_content_recommendations(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<Vec<crate::database::recommendations::RecommendationEntry>, String> {
    let pool = state.database.pool();
    let recs = crate::database::recommendations::get_content_recommendations(pool, limit).await.map_err(|e| e.to_string());
    crate::database::reco_sources::spawn_refresh(pool.clone());
    recs
}

#[tauri::command]
pub async fn get_similar_to_watched(
    state: State<'_, AppState>,
    limit_per_series: i32,
) -> Result<Vec<crate::database::recommendations::SimilarToGroup>, String> {
    let pool = state.database.pool();
    crate::database::recommendations::get_similar_to_watched(pool, limit_per_series).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_user_top_genres(
    state: State<'_, AppState>,
    limit: i32,
) -> Result<crate::database::recommendations::UserGenreProfile, String> {
    let pool = state.database.pool();
    crate::database::recommendations::get_user_top_genres(pool, limit).await.map_err(|e| e.to_string())
}

// Feedback
#[tauri::command]
pub async fn set_media_feedback(
    state: State<'_, AppState>,
    media_id: String,
    sentiment: String,
) -> Result<(), String> {
    let pool = state.database.pool();
    crate::database::feedback::set_feedback(pool, &media_id, &sentiment).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_media_feedback(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<crate::database::feedback::MediaFeedback>, String> {
    let pool = state.database.pool();
    crate::database::feedback::get_feedback(pool, &media_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_media_feedback(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<(), String> {
    let pool = state.database.pool();
    crate::database::feedback::remove_feedback(pool, &media_id).await.map_err(|e| e.to_string())
}

// ==================== Autostart ====================

#[tauri::command]
#[cfg(desktop)]
pub async fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| e.to_string())
    } else {
        manager.disable().map_err(|e| e.to_string())
    }
}

#[tauri::command]
#[cfg(desktop)]
pub async fn get_autostart_status(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

// Mobile no-ops so the frontend has one API to call.
#[tauri::command]
#[cfg(not(desktop))]
pub async fn set_autostart(_enabled: bool) -> Result<(), String> { Ok(()) }

#[tauri::command]
#[cfg(not(desktop))]
pub async fn get_autostart_status() -> Result<bool, String> { Ok(false) }

// ==================== Desktop notifications toggle ====================

#[tauri::command]
pub async fn set_desktop_notifications_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    let value = if enabled { "true" } else { "false" };
    set_app_setting(state, "desktop_notifications_enabled".to_string(), value.to_string()).await
}

#[tauri::command]
pub async fn get_desktop_notifications_enabled(
    state: State<'_, AppState>,
) -> Result<bool, String> {
    match get_app_setting(state, "desktop_notifications_enabled".to_string()).await? {
        Some(v) => Ok(v != "false" && v != "0"),
        None => Ok(true),
    }
}

#[cfg(test)]
mod incognito_tests {
    use super::*;
    use crate::database::{reading_history::ReadingProgress, watch_history::WatchProgress};

    async fn counts(p: &sqlx::SqlitePool) -> [i64; 4] {
        let mut out = [0; 4];
        for (i, t) in ["watch_history", "reading_history", "library", "sync_changes"].iter().enumerate() {
            out[i] = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {t}")).fetch_one(p).await.unwrap();
        }
        out
    }

    #[tokio::test]
    async fn incognito_records_nothing_and_off_records_again() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(Database::new(dir.path().join("t.db")).await.unwrap());
        let p = state.database.pool().clone();
        crate::sync::store::init(&p).await.unwrap();
        sqlx::query("INSERT INTO media(id,extension_id,title,media_type) VALUES('m1','x','Show','anime'),('m2','x','Book','manga')")
            .execute(&p).await.unwrap();
        sqlx::query("DELETE FROM sync_changes").execute(&p).await.unwrap();
        let w = WatchProgress { media_id: "m1".into(), episode_id: "e1".into(), episode_number: 1, progress_seconds: 1400.0, duration: Some(1440.0), completed: true };
        let r = ReadingProgress { media_id: "m2".into(), chapter_id: "c1".into(), chapter_number: 1.0, current_page: 18, total_pages: Some(18), completed: true };

        let before = counts(&p).await;
        state.incognito.store(true, Ordering::Relaxed);
        record_watch_progress(&state, &w).await.unwrap();
        record_reading_progress(&state, &r).await.unwrap();
        assert_eq!(counts(&p).await, before, "incognito must not touch history, library or sync_changes");

        state.incognito.store(false, Ordering::Relaxed);
        record_watch_progress(&state, &w).await.unwrap();
        record_reading_progress(&state, &r).await.unwrap();
        let after = counts(&p).await;
        assert!(after[0] == 1 && after[1] == 1 && after[3] > 0, "off records again: {after:?}");
    }
}

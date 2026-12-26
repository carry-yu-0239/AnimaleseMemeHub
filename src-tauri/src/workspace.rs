// SPDX-License-Identifier: LicenseRef-MITNC-1.1
//! Workspace journal and immutable content-addressed media storage.
//! Callers serialize all operations using the same gate as the legacy journal.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs, io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::SystemTime,
};

const CURRENT: &str = "manifest.json";
const PREVIOUS: &str = "manifest.previous.json";
const BLOBS: &str = "blobs";
const MANIFEST_LIMIT: usize = 16 * 1024 * 1024;
const BLOB_LIMIT: usize = 48 * 1024 * 1024;
const WORKSPACE_QUOTA: u64 = 512 * 1024 * 1024;
const MAX_PROJECTS: usize = 100;
const COVER_LIMIT: usize = 64 * 1024;
const MAX_SOUND_BYTES: usize = 12 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
enum MediaKind { Image, Audio }

// Cache only the verified file's metadata and media kind, never its payload.
// Metadata access failures or unavailable mtimes simply fall back to hashing.
const VERIFIED_CACHE_LIMIT: usize = 4096;
#[derive(Clone, Copy, PartialEq, Eq)]
struct Fingerprint {
    len: u64,
    modified: SystemTime,
    #[cfg(unix)]
    inode: (u64, u64, i64, i64),
}
fn fingerprint(path: &Path) -> io::Result<Option<Fingerprint>> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() || metadata.len() > BLOB_LIMIT as u64 {
        return Err(invalid("Invalid or oversized workspace file"));
    }
    let Ok(modified) = metadata.modified() else { return Ok(None); };
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Ok(Some(Fingerprint {
        len: metadata.len(), modified,
        #[cfg(unix)]
        inode: (metadata.dev(), metadata.ino(), metadata.ctime(), metadata.ctime_nsec()),
    }))
}
type VerifiedFiles = HashMap<PathBuf, (Fingerprint, MediaKind)>;
fn verified_files() -> &'static Mutex<VerifiedFiles> {
    static CACHE: OnceLock<Mutex<VerifiedFiles>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}
fn forget(path: &Path) {
    if let Ok(mut cache) = verified_files().lock() { cache.remove(path); }
}
fn remember(path: &Path, fp: Fingerprint, kind: MediaKind) {
    if let Ok(mut cache) = verified_files().lock() {
        if cache.len() >= VERIFIED_CACHE_LIMIT && !cache.contains_key(path) {
            // Bounded, inexpensive eviction; a miss only costs re-verification.
            if let Some(old) = cache.keys().next().cloned() { cache.remove(&old); }
        }
        cache.insert(path.to_owned(), (fp, kind));
    }
}

fn invalid(reason: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason)
}
fn key_valid(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80
        && !matches!(id, "__proto__" | "constructor" | "prototype")
        && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}
fn id(value: &Value) -> Option<&str> {
    value.as_str().filter(|id| safe_id(id))
}
fn number(value: &Value, field: &str) -> Option<f64> {
    value.get(field)?.as_f64().filter(|n| n.is_finite())
}
fn bounded(value: &Value, field: &str, low: f64, high: f64) -> bool {
    number(value, field).is_some_and(|n| (low..=high).contains(&n))
}
fn valid_uri(data: &str) -> Option<MediaKind> {
    let (kind, rest) = data.strip_prefix("data:image/").map(|s| (MediaKind::Image, s))
        .or_else(|| data.strip_prefix("data:audio/").map(|s| (MediaKind::Audio, s)))?;
    let (header, payload) = rest.split_once(',')?;
    let subtype = header.split(';').next()?;
    if subtype.is_empty() || !subtype.bytes().all(|c|
        c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.' | b'+'))
        || !header.bytes().all(|c| c.is_ascii_graphic()) || payload.is_empty()
    { return None; }
    // Match the workspace model's exact standard base64 Data URI contract.
    // The separate legacy journal still accepts its original image formats.
    let unpadded = payload.trim_end_matches('=');
    if header != format!("{subtype};base64") || payload.len() % 4 != 0
        || payload.len() - unpadded.len() > 2 || unpadded.is_empty()
        || !unpadded.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/'))
    { return None; }
    Some(kind)
}
fn digest_matches(key: &str, bytes: &[u8]) -> bool {
    if !key_valid(key) { return false; }
    const HEX: &[u8; 16] = b"0123456789abcdef";
    Sha256::digest(bytes).iter().zip(key.as_bytes().chunks_exact(2)).all(|(b, pair)| {
        pair[0] == HEX[(b >> 4) as usize] && pair[1] == HEX[(b & 15) as usize]
    })
}

fn ensure_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    if !fs::symlink_metadata(dir)?.is_dir() { return Err(invalid("Invalid workspace directory")); }
    Ok(())
}
fn blob_path(dir: &Path, key: &str) -> io::Result<PathBuf> {
    if !key_valid(key) { return Err(invalid("Invalid blob key")); }
    let path = dir.join(BLOBS);
    // Refuse to traverse a symlink, including the media directory itself.
    for folder in [dir, path.as_path()] {
        match fs::symlink_metadata(folder) {
            Ok(m) if !m.is_dir() => return Err(invalid("Invalid workspace directory")),
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
    }
    Ok(path.join(key))
}
fn read_bounded(path: &Path, limit: usize) -> io::Result<Option<Vec<u8>>> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    if !metadata.is_file() || metadata.len() > limit as u64 {
        return Err(invalid("Invalid or oversized workspace file"));
    }
    let file = fs::File::open(path)?;
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > limit { return Err(invalid("Oversized workspace file")); }
    Ok(Some(bytes))
}
fn atomic_write(dir: &Path, name: &str, contents: &[u8]) -> io::Result<()> {
    let mut temporary = tempfile::NamedTempFile::new_in(dir)?;
    temporary.write_all(contents)?;
    temporary.as_file().sync_all()?;
    temporary.persist(dir.join(name)).map_err(|e| e.error)?;
    #[cfg(unix)]
    if let Ok(directory) = fs::File::open(dir) { let _ = directory.sync_all(); }
    Ok(())
}

pub fn get_blob(dir: &Path, key: &str) -> io::Result<Option<String>> {
    let path = blob_path(dir, key)?;
    // Direct reads and manifest loads must never rely on the autosave cache.
    forget(&path);
    let before = fingerprint(&path).ok().flatten();
    let Some(bytes) = read_bounded(&path, BLOB_LIMIT)? else { return Ok(None); };
    if !digest_matches(key, &bytes) { return Err(invalid("Blob digest mismatch")); }
    let data = String::from_utf8(bytes).map_err(|_| invalid("Invalid blob text"))?;
    let kind = valid_uri(&data).ok_or_else(|| invalid("Invalid blob media type"))?;
    if let Some(fp) = before {
        if fingerprint(&path).ok().flatten() == Some(fp) && fp.len == data.len() as u64 {
            remember(&path, fp, kind);
        }
    }
    Ok(Some(data))
}

fn verify_blob(dir: &Path, key: &str, strict: bool) -> io::Result<Option<(MediaKind, usize)>> {
    let path = blob_path(dir, key)?;
    if !strict {
        // Always inspect directory/file types and size, even on cache hits.
        if let Ok(Some(fp)) = fingerprint(&path) {
            let cached = verified_files().lock().ok().and_then(|cache| cache.get(&path).copied());
            if let Some((old, kind)) = cached {
                if old == fp { return Ok(Some((kind, fp.len as usize))); }
            }
        }
    }
    let Some(data) = get_blob(dir, key)? else { return Ok(None); };
    let kind = valid_uri(&data).ok_or_else(|| invalid("Invalid blob media type"))?;
    Ok(Some((kind, data.len())))
}

/// Count every stored blob, including currently unreferenced/recoverable media.
fn blob_usage(dir: &Path, replacing: &str) -> io::Result<u64> {
    let mut size = 0u64;
    for entry in fs::read_dir(dir.join(BLOBS))? {
        let entry = entry?;
        if entry.file_name() == replacing { continue; }
        let metadata = fs::symlink_metadata(entry.path())?;
        if !metadata.is_file() { return Err(invalid("Unexpected workspace blob entry")); }
        size = size.checked_add(metadata.len()).ok_or_else(|| invalid("Workspace quota exceeded"))?;
        if size > WORKSPACE_QUOTA { return Err(invalid("Workspace quota exceeded")); }
    }
    Ok(size)
}

pub fn put_blob(dir: &Path, key: &str, data: &str) -> io::Result<()> {
    let target = blob_path(dir, key)?;
    if data.len() > BLOB_LIMIT || valid_uri(data).is_none() || !digest_matches(key, data.as_bytes()) {
        return Err(invalid("Invalid blob content or digest"));
    }
    ensure_dir(dir)?;
    ensure_dir(&dir.join(BLOBS))?;
    match fs::symlink_metadata(&target) {
        Ok(m) if !m.is_file() => return Err(invalid("Invalid workspace blob path")),
        Ok(_) => {
            // A valid immutable blob always has exactly this content key.
            // A corrupted regular file is repairable only with verified data.
            if matches!(get_blob(dir, key), Ok(Some(existing)) if existing == data) { return Ok(()); }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(e) => return Err(e),
    }
    if blob_usage(dir, key)?.saturating_add(data.len() as u64) > WORKSPACE_QUOTA {
        return Err(invalid("Workspace quota exceeded"));
    }
    forget(&target);
    atomic_write(&dir.join(BLOBS), key, data.as_bytes())?;
    // The input was verified before writing and atomically persisted.
    if let (Ok(Some(fp)), Some(kind)) = (fingerprint(&target), valid_uri(data)) {
        if fp.len == data.len() as u64 { remember(&target, fp, kind); }
    }
    Ok(())
}

// Verified once per operation, regardless of how many projects share the blob.
struct CheckedBlobs {
    entries: HashMap<String, (MediaKind, usize)>,
    strict: bool,
}
impl CheckedBlobs {
    fn new(strict: bool) -> Self { Self { entries: HashMap::new(), strict } }
}
fn check_ref(dir: &Path, cache: &mut CheckedBlobs, asset: &Value, kind: MediaKind) -> Option<usize> {
    let key = asset.get("blobKey")?.as_str().filter(|key| key_valid(key))?;
    // No inlined media in the manifest's content-addressed asset records.
    if asset.get("data").is_some() { return None; }
    if !cache.entries.contains_key(key) {
        let verified = verify_blob(dir, key, cache.strict).ok()??;
        cache.entries.insert(key.to_owned(), verified);
    }
    let (actual_kind, len) = *cache.entries.get(key)?;
    (actual_kind == kind).then_some(len)
}

fn valid_project(dir: &Path, cache: &mut CheckedBlobs, project: &Value) -> bool {
    if project.get("version").and_then(Value::as_u64) != Some(2)
        || project.get("photo").is_some_and(|v| !v.is_null()) { return false; }
    let (Some(scenes), Some(assets), Some(active)) = (
        project.get("scenes").and_then(Value::as_array),
        project.get("assets").and_then(Value::as_object),
        project.get("activeSceneId").and_then(id),
    ) else { return false; };
    if scenes.is_empty() || scenes.len() > 60 { return false; }

    // Project-local IDs may deliberately recur across copies of a project in the
    // same workspace, but media/scene/bubble/page IDs must not collide within it.
    let mut ids = HashSet::new();
    let mut scene_ids = HashSet::new();
    let mut roles = HashSet::new();
    for (asset_id, asset) in assets {
        if !safe_id(asset_id) || !ids.insert(asset_id.as_str())
            || check_ref(dir, cache, asset, MediaKind::Image).is_none()
            || !number(asset, "width").is_some_and(|n| n >= 0.0)
            || !number(asset, "height").is_some_and(|n| n >= 0.0)
        { return false; }
    }
    for scene in scenes {
        let (Some(scene_id), Some(bubbles), Some(asset_id)) = (
            scene.get("id").and_then(id),
            scene.get("bubbles").and_then(Value::as_array),
            scene.get("assetId"),
        ) else { return false; };
        if !ids.insert(scene_id) || bubbles.is_empty() || bubbles.len() > 40
            || (!asset_id.is_null() && !id(asset_id).is_some_and(|id| assets.contains_key(id)))
            || scene.get("photo").is_some_and(|v| !v.is_null())
        { return false; }
        if let Some(camera) = scene.get("cameraKeyframes") {
            if !["from", "to"].iter().all(|field| camera.get(field).is_some_and(|point|
                bounded(point, "zoom", 100., 200.) && bounded(point, "x", 0., 100.)
                    && bounded(point, "y", 0., 100.)))
                || !matches!(camera.get("easing").and_then(Value::as_str), Some("linear" | "ease" | "easeInOut"))
                || !camera.get("bubbleFollow").is_some_and(Value::is_boolean)
            { return false; }
        }
        scene_ids.insert(scene_id);
        let mut page_ids = HashSet::new();
        let mut scene_roles = HashSet::new();
        for bubble in bubbles {
            if !bubble.is_object() { return false; }
            if let Some(value) = bubble.get("id") {
                if !id(value).is_some_and(|id| ids.insert(id)) { return false; }
            }
            if let Some(value) = bubble.get("roleId") {
                let Some(role) = id(value) else { return false; };
                if !scene_roles.insert(role) || (roles.insert(role) && !ids.insert(role)) { return false; }
            }
            if let Some(value) = bubble.get("pageIds") {
                let Some(pages) = value.as_array() else { return false; };
                for page in pages {
                    let Some(page) = id(page) else { return false; };
                    if !ids.insert(page) { return false; }
                    page_ids.insert(page);
                }
            }
        }
        if let Some(value) = scene.get("clipOrder") {
            let Some(order) = value.as_array() else { return false; };
            let mut seen = HashSet::new();
            if order.len() != page_ids.len() || !order.iter().all(|v| {
                id(v).is_some_and(|id| page_ids.contains(id) && seen.insert(id))
            }) { return false; }
        }
        for field in ["clipHolds", "clipPauses"] {
            if let Some(value) = scene.get(field) {
                let Some(entries) = value.as_object() else { return false; };
                if !entries.iter().all(|(key, v)| {
                    page_ids.contains(key.as_str()) && v.as_f64().is_some_and(|n|
                        n.is_finite() && (field != "clipPauses" || (0.1..=20.).contains(&n)))
                }) { return false; }
            }
        }
    }
    if !scene_ids.contains(active) { return false; }
    let sound_assets = match project.get("soundAssets") {
        None => None,
        Some(value) => {
            let Some(entries) = value.as_object() else { return false; };
            if entries.len() > 40 { return false; }
            let mut total = 0usize;
            for (asset_id, asset) in entries {
                let Some(len) = check_ref(dir, cache, asset, MediaKind::Audio) else { return false; };
                total = total.saturating_add(len);
                if total > MAX_SOUND_BYTES || !safe_id(asset_id) || !ids.insert(asset_id.as_str())
                    || !number(asset, "duration").is_some_and(|n| n > 0.0)
                    || !asset.get("name").and_then(Value::as_str).is_some_and(|s|
                        !s.trim().is_empty() && s.encode_utf16().take(201).count() <= 200)
                { return false; }
            }
            Some(entries)
        }
    };
    if let Some(value) = project.get("soundClips") {
        let Some(clips) = value.as_array() else { return false; };
        if clips.len() > 100 { return false; }
        for clip in clips {
            let (Some(clip_id), Some(asset_id), Some(offset), Some(duration)) = (
                clip.get("id").and_then(id), clip.get("assetId").and_then(id),
                number(clip, "offset"), number(clip, "duration")
            ) else { return false; };
            let Some(source) = sound_assets.and_then(|a| a.get(asset_id))
                .and_then(|a| number(a, "duration")) else { return false; };
            if !ids.insert(clip_id) || !bounded(clip, "start", 0., 180.)
                || offset < 0. || duration <= 0. || duration > 180. || offset + duration > source
                || !bounded(clip, "gain", 0., 1.5)
                || !bounded(clip, "fadeIn", 0., duration / 2.)
                || !bounded(clip, "fadeOut", 0., duration / 2.)
            { return false; }
        }
    }
    true
}

fn valid_manifest(dir: &Path, bytes: &[u8], cache: &mut CheckedBlobs) -> bool {
    if bytes.len() > MANIFEST_LIMIT { return false; }
    let Ok(value) = serde_json::from_slice::<Value>(bytes) else { return false; };
    if value.get("version").and_then(Value::as_u64) != Some(1) { return false; }
    let Some(projects) = value.get("projects").and_then(Value::as_array) else { return false; };
    if projects.len() > MAX_PROJECTS { return false; }
    let active = match value.get("activeId") {
        None | Some(Value::Null) => None,
        Some(value) => match id(value) { Some(id) => Some(id), None => return false },
    };
    if (projects.is_empty() && active.is_some()) || (!projects.is_empty() && active.is_none()) {
        return false;
    }
    let mut project_ids = HashSet::new();
    let mut active_found = projects.is_empty();
    for entry in projects {
        let (Some(project_id), Some(project)) = (entry.get("id").and_then(id), entry.get("project"))
            else { return false; };
        let (Some(created), Some(updated)) = (number(entry, "createdAt"), number(entry, "updatedAt"))
            else { return false; };
        if !project_ids.insert(project_id) || !entry.get("title").and_then(Value::as_str).is_some_and(|s|
            !s.trim().is_empty() && s.encode_utf16().take(41).count() <= 40)
            || created < 0. || updated < created
        { return false; }
        let deleted = match entry.get("deletedAt") {
            None | Some(Value::Null) => false,
            Some(_) if number(entry, "deletedAt").is_some_and(|n| n >= 0.) => true,
            _ => return false,
        };
        if active == Some(project_id) && !deleted { active_found = true; }
        if let Some(cover) = entry.get("cover") {
            if !cover.is_null() && !cover.as_str().is_some_and(|s|
                s.len() <= COVER_LIMIT && s.starts_with("data:image/jpeg;base64,")
                    && valid_uri(s) == Some(MediaKind::Image))
            { return false; }
        }
        if !valid_project(dir, cache, project) { return false; }
    }
    if let Some(library) = value.get("library") {
        let Some(entries) = library.as_array() else { return false; };
        let mut ids = HashSet::new();
        for entry in entries {
            let Some(id) = entry.get("id").and_then(id) else { return false; };
            let kind = match entry.get("kind").and_then(Value::as_str) {
                Some("image") => MediaKind::Image, Some("audio") => MediaKind::Audio, _ => return false,
            };
            if !ids.insert(id) || check_ref(dir, cache, entry, kind).is_none()
                || !entry.get("name").and_then(Value::as_str).is_some_and(|s| !s.is_empty())
            { return false; }
        }
    }
    active_found
}

fn read_valid(dir: &Path, name: &str, cache: &mut CheckedBlobs) -> Option<Vec<u8>> {
    let bytes = read_bounded(&dir.join(name), MANIFEST_LIMIT).ok()??;
    valid_manifest(dir, &bytes, cache).then_some(bytes)
}

fn manifest_slots_exist(dir: &Path) -> io::Result<bool> {
    for name in [CURRENT, PREVIOUS] {
        match fs::symlink_metadata(dir.join(name)) {
            Ok(_) => return Ok(true),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
    }
    Ok(false)
}

pub fn save(dir: &Path, manifest: &str) -> io::Result<()> {
    ensure_dir(dir)?;
    let mut cache = CheckedBlobs::new(false);
    if !valid_manifest(dir, manifest.as_bytes(), &mut cache) {
        return Err(invalid("Invalid workspace manifest or media reference"));
    }
    if let Some(previous) = read_valid(dir, CURRENT, &mut cache) {
        if previous == manifest.as_bytes() { return Ok(()); }
        atomic_write(dir, PREVIOUS, &previous)?;
    } else if manifest_slots_exist(dir)? && read_valid(dir, PREVIOUS, &mut cache).is_none() {
        // A corrupt existing workspace is not a new workspace. Preserve both
        // slots for recovery rather than silently replacing them on a save.
        return Err(invalid("Workspace manifest and recovery copy are invalid"));
    }
    atomic_write(dir, CURRENT, manifest.as_bytes())
}

pub fn load(dir: &Path) -> io::Result<Option<String>> {
    match fs::symlink_metadata(dir) {
        Ok(metadata) if !metadata.is_dir() => return Err(invalid("Invalid workspace directory")),
        Ok(_) => (),
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    }
    let mut cache = CheckedBlobs::new(true);
    for name in [CURRENT, PREVIOUS] {
        if let Some(bytes) = read_valid(dir, name, &mut cache) {
            return String::from_utf8(bytes).map(Some).map_err(|_| invalid("Invalid workspace text"));
        }
    }
    // Distinguish absent manifests (including orphan blobs after a failed first
    // commit) from corruption so migration must never overwrite recoverable data.
    if manifest_slots_exist(dir)? { return Err(invalid("Workspace manifest and recovery copy are invalid")); }
    Ok(None)
}

/// Explicit collection only, never invoked by save/load. Both journal slots
/// are recovery roots, including all deleted-but-restorable projects and the
/// media library. The caller holds the same gate as every other journal/blob
/// operation. Guard the current snapshot against a stale editor window.
pub fn gc(dir: &Path, expected_manifest: &str) -> io::Result<Value> {
    if expected_manifest.len() > MANIFEST_LIMIT {
        return Err(invalid("Oversized expected workspace manifest"));
    }
    if !fs::symlink_metadata(dir)?.is_dir() {
        return Err(invalid("Invalid workspace directory"));
    }
    let expected: Value = serde_json::from_str(expected_manifest)
        .map_err(|_| invalid("Invalid expected workspace manifest"))?;
    let mut cache = CheckedBlobs::new(true);
    let current = read_bounded(&dir.join(CURRENT), MANIFEST_LIMIT)?
        .ok_or_else(|| invalid("Current workspace manifest is missing"))?;
    let parsed: Value = serde_json::from_slice(&current)
        .map_err(|_| invalid("Current workspace manifest is invalid"))?;
    if parsed != expected {
        return Err(invalid("Workspace changed since collection was requested"));
    }
    if !valid_manifest(dir, &current, &mut cache) {
        return Err(invalid("Current workspace manifest or media reference is invalid"));
    }
    if let Some(previous) = read_bounded(&dir.join(PREVIOUS), MANIFEST_LIMIT)? {
        if !valid_manifest(dir, &previous, &mut cache) {
            return Err(invalid("Recovery workspace manifest or media reference is invalid"));
        }
    }
    // cache.entries is precisely the union of strictly verified blob keys in
    // both manifests: valid_manifest traverses every project's asset maps,
    // regardless of deletion status, plus every library entry.
    let blobs_dir = dir.join(BLOBS);
    match fs::symlink_metadata(&blobs_dir) {
        Ok(metadata) if !metadata.is_dir() => return Err(invalid("Invalid workspace blob directory")),
        Ok(_) => (),
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(serde_json::json!({"count":0,"bytes":0})),
        Err(e) => return Err(e),
    }

    // Enumerate and validate the entire directory before any deletion. Unknown
    // regular files, e.g. non-digest temporary files, are explicitly left alone.
    // A symlink or directory indicates an unexpected layout: refuse collection.
    let mut orphans = Vec::new();
    for entry in fs::read_dir(&blobs_dir)? {
        let entry = entry?;
        let metadata = fs::symlink_metadata(entry.path())?;
        if !metadata.is_file() { return Err(invalid("Unexpected workspace blob entry")); }
        let name = entry.file_name();
        let Some(key) = name.to_str().filter(|key| key_valid(key)) else { continue; };
        if !cache.entries.contains_key(key) {
            let Some((_, size)) = verify_blob(dir, key, true)? else {
                return Err(invalid("Workspace blob disappeared during collection"));
            };
            if size as u64 != metadata.len() {
                return Err(invalid("Workspace blob changed during collection"));
            }
            orphans.push((key.to_owned(), metadata.len()));
        }
    }

    let mut count = 0u64;
    let mut bytes = 0u64;
    for (key, planned_size) in orphans {
        // Recheck the exact safe path just before remove_file. Never follow
        // a symbolic link or remove directories, even after the preflight.
        let path = blob_path(dir, &key)?;
        let metadata = fs::symlink_metadata(&path)?;
        if !metadata.is_file() || metadata.len() != planned_size {
            return Err(invalid("Workspace blob changed during collection"));
        }
        forget(&path);
        if let Err(e) = fs::remove_file(&path) {
            return Err(io::Error::new(e.kind(), format!("Collection interrupted after removing {count} blobs ({bytes} bytes): {e}")));
        }
        count += 1;
        bytes = bytes.saturating_add(planned_size);
    }
    #[cfg(unix)]
    if count > 0 {
        if let Ok(directory) = fs::File::open(&blobs_dir) { let _ = directory.sync_all(); }
    }
    Ok(serde_json::json!({"count":count,"bytes":bytes}))
}

#[cfg(test)]
mod tests {
    use super::*;
    const IMAGE: &str = "data:image/jpeg;base64,YWJj";
    const AUDIO: &str = "data:audio/wav;base64,QUJDRA==";

    fn key(data: &str) -> String {
        use std::fmt::Write;
        let mut key = String::with_capacity(64);
        for b in Sha256::digest(data.as_bytes()) { write!(&mut key, "{b:02x}").unwrap(); }
        key
    }
    fn project() -> Value {
        serde_json::json!({
            "version":2, "title":"我的故事", "activeSceneId":"scene-a",
            "scenes":[{"id":"scene-a", "assetId":"image-a",
                "bubbles":[{"id":"bubble-a","roleId":"cat","pageIds":["page-a"],"pages":["你好"]}],
                "clipOrder":["page-a"],"clipPauses":{"page-a":1.2}}],
            "assets":{"image-a":{"blobKey":key(IMAGE),"width":100,"height":200}},
            "soundAssets":{"audio-a":{"blobKey":key(AUDIO),"name":"风声.wav","duration":12}},
            "soundClips":[{"id":"clip-a","assetId":"audio-a","start":0,"offset":2,
                           "duration":10,"gain":1,"fadeIn":2,"fadeOut":5}]
        })
    }
    fn manifest() -> Value {
        serde_json::json!({
            "version":1,"activeId":"project-a",
            "projects":[{"id":"project-a","title":"我的故事","createdAt":1,"updatedAt":2,
                "cover":IMAGE,"project":project(),"deletedAt":null}],
            "library":[]
        })
    }
    fn setup(dir: &Path) {
        put_blob(dir, &key(IMAGE), IMAGE).unwrap();
        put_blob(dir, &key(AUDIO), AUDIO).unwrap();
    }

    #[test]
    fn workspace_roundtrip_dedup_and_legacy_untouched() {
        let d = tempfile::tempdir().unwrap();
        let legacy_dir = d.path().join("projects");
        let workspace = d.path().join("workspace");
        let legacy = r#"{"version":1,"bubbles":[{}],"title":"旧草稿"}"#;
        crate::draft::save(&legacy_dir, legacy).unwrap();
        assert_eq!(load(&workspace).unwrap(), None);
        setup(&workspace);
        let mut value = manifest();
        let mut cloned = value["projects"][0].clone();
        cloned["id"] = "project-b".into();
        cloned["title"] = "复制".into();
        value["projects"].as_array_mut().unwrap().push(cloned);
        value["futureMetadata"] = serde_json::json!({"untouched":true});
        value["library"] = serde_json::json!([
            {"id":"library-a","name":"素材","kind":"image","blobKey":key(IMAGE)}
        ]);
        put_blob(&workspace, &key(IMAGE), IMAGE).unwrap();
        save(&workspace, &value.to_string()).unwrap();
        assert_eq!(fs::read_dir(workspace.join(BLOBS)).unwrap().count(), 2);
        assert_eq!(load(&workspace).unwrap(), Some(value.to_string()));
        assert_eq!(get_blob(&workspace, &key(IMAGE)).unwrap(), Some(IMAGE.into()));
        assert_eq!(get_blob(&workspace, &key(AUDIO)).unwrap(), Some(AUDIO.into()));
        assert_eq!(crate::draft::load(&legacy_dir).unwrap(), Some(legacy.into()));
    }

    #[test]
    fn gc_preserves_both_journals_trash_library_and_legacy() {
        let d = tempfile::tempdir().unwrap();
        let workspace = d.path().join("workspace");
        let legacy_dir = d.path().join("projects");
        let legacy = r#"{"version":1,"bubbles":[{}],"title":"旧草稿"}"#;
        crate::draft::save(&legacy_dir, legacy).unwrap();
        setup(&workspace);
        let first = manifest();
        save(&workspace, &first.to_string()).unwrap();
        let new_image = "data:image/png;base64,QUJD";
        let trash_image = "data:image/png;base64,VFJB";
        let library_image = "data:image/png;base64,TElC";
        let orphan = "data:image/png;base64,T1JQ";
        for data in [new_image, trash_image, library_image, orphan] {
            put_blob(&workspace, &key(data), data).unwrap();
        }
        let mut second = first.clone();
        second["projects"][0]["project"]["assets"]["image-a"]["blobKey"] = key(new_image).into();
        let mut trashed = second["projects"][0].clone();
        trashed["id"] = "trash-a".into();
        trashed["deletedAt"] = 3.into();
        trashed["project"]["assets"]["image-a"]["blobKey"] = key(trash_image).into();
        second["projects"].as_array_mut().unwrap().push(trashed);
        second["library"] = serde_json::json!([{"id":"library-a","name":"照片","kind":"image","blobKey":key(library_image)}]);
        save(&workspace, &second.to_string()).unwrap();
        let unknown = workspace.join(BLOBS).join("temporary-note");
        fs::write(&unknown, b"leave alone").unwrap();

        assert_eq!(gc(&workspace, &serde_json::to_string_pretty(&second).unwrap()).unwrap(),
            serde_json::json!({"count":1,"bytes":orphan.len()}));
        assert_eq!(get_blob(&workspace, &key(orphan)).unwrap(), None);
        for retained in [IMAGE, AUDIO, new_image, trash_image, library_image] {
            assert_eq!(get_blob(&workspace, &key(retained)).unwrap(), Some(retained.into()));
        }
        assert_eq!(fs::read(&unknown).unwrap(), b"leave alone");
        assert_eq!(fs::read_to_string(workspace.join(CURRENT)).unwrap(), second.to_string());
        assert_eq!(fs::read_to_string(workspace.join(PREVIOUS)).unwrap(), first.to_string());
        assert_eq!(crate::draft::load(&legacy_dir).unwrap(), Some(legacy.into()));
        assert_eq!(gc(&workspace, &second.to_string()).unwrap(), serde_json::json!({"count":0,"bytes":0}));
    }

    #[test]
    fn gc_refuses_stale_missing_or_corrupt_roots_and_corrupt_orphans_without_deleting() {
        let d = tempfile::tempdir().unwrap();
        setup(d.path());
        let original = manifest();
        let orphan = "data:image/png;base64,T1JQ";
        let bad_orphan = "data:image/png;base64,QkFE";
        put_blob(d.path(), &key(orphan), orphan).unwrap();
        put_blob(d.path(), &key(bad_orphan), bad_orphan).unwrap();
        assert!(gc(d.path(), &original.to_string()).is_err());
        save(d.path(), &original.to_string()).unwrap();
        let mut current = original.clone();
        current["projects"][0]["title"] = "改稿".into();
        save(d.path(), &current.to_string()).unwrap();
        assert!(gc(d.path(), &original.to_string()).is_err());
        fs::write(d.path().join(PREVIOUS), b"corrupt").unwrap();
        assert!(gc(d.path(), &current.to_string()).is_err());
        fs::write(d.path().join(PREVIOUS), original.to_string()).unwrap();
        fs::write(d.path().join(BLOBS).join(key(AUDIO)), b"corrupt").unwrap();
        assert!(gc(d.path(), &current.to_string()).is_err());
        put_blob(d.path(), &key(AUDIO), AUDIO).unwrap();
        fs::write(d.path().join(BLOBS).join(key(bad_orphan)), b"corrupt").unwrap();
        assert!(gc(d.path(), &current.to_string()).is_err());
        assert_eq!(get_blob(d.path(), &key(orphan)).unwrap(), Some(orphan.into()));
        put_blob(d.path(), &key(bad_orphan), bad_orphan).unwrap();
        fs::write(d.path().join(CURRENT), b"invalid").unwrap();
        assert!(gc(d.path(), &current.to_string()).is_err());
        assert_eq!(get_blob(d.path(), &key(orphan)).unwrap(), Some(orphan.into()));
        fs::write(d.path().join(CURRENT), current.to_string()).unwrap();
        assert_eq!(gc(d.path(), &current.to_string()).unwrap(),
            serde_json::json!({"count":2,"bytes":orphan.len()+bad_orphan.len()}));
    }

    #[cfg(unix)]
    #[test]
    fn gc_refuses_symlinks_before_any_removal() {
        use std::os::unix::fs::symlink;
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        setup(d.path());
        let current = manifest();
        save(d.path(), &current.to_string()).unwrap();
        let orphan = "data:image/png;base64,T1JQ";
        put_blob(d.path(), &key(orphan), orphan).unwrap();
        let victim = outside.path().join("untouchable");
        fs::write(&victim, b"leave alone").unwrap();
        symlink(&victim, d.path().join(BLOBS).join(key("symlink"))).unwrap();
        assert!(gc(d.path(), &current.to_string()).is_err());
        assert_eq!(get_blob(d.path(), &key(orphan)).unwrap(), Some(orphan.into()));
        assert_eq!(fs::read(victim).unwrap(), b"leave alone");
        fs::remove_file(d.path().join(BLOBS).join(key("symlink"))).unwrap();
        assert_eq!(gc(d.path(), &current.to_string()).unwrap(), serde_json::json!({"count":1,"bytes":orphan.len()}));
    }

    #[test]
    fn corrupt_manifest_or_media_falls_back_without_silent_migration() {
        let d = tempfile::tempdir().unwrap();
        setup(d.path());
        let first = manifest();
        save(d.path(), &first.to_string()).unwrap();
        let second_image = "data:image/png;base64,QUJD";
        let second_key = key(second_image);
        put_blob(d.path(), &second_key, second_image).unwrap();
        let mut second = first.clone();
        second["projects"][0]["project"]["assets"]["image-a"]["blobKey"] = second_key.clone().into();
        save(d.path(), &second.to_string()).unwrap();
        assert_eq!(load(d.path()).unwrap(), Some(second.to_string()));

        fs::write(d.path().join(BLOBS).join(second_key), b"corrupt").unwrap();
        assert_eq!(load(d.path()).unwrap(), Some(first.to_string()));
        fs::write(d.path().join(CURRENT), b"{invalid").unwrap();
        assert_eq!(load(d.path()).unwrap(), Some(first.to_string()));
        let mut recovered = first.clone();
        recovered["projects"][0]["title"] = "恢复".into();
        save(d.path(), &recovered.to_string()).unwrap();
        assert_eq!(fs::read_to_string(d.path().join(PREVIOUS)).unwrap(), first.to_string());
        assert_eq!(load(d.path()).unwrap(), Some(recovered.to_string()));
        fs::write(d.path().join(CURRENT), b"{invalid").unwrap();
        fs::write(d.path().join(PREVIOUS), b"{invalid").unwrap();
        assert!(load(d.path()).is_err());
        assert!(save(d.path(), &first.to_string()).is_err());
        assert_eq!(fs::read(d.path().join(CURRENT)).unwrap(), b"{invalid");
        assert_eq!(fs::read(d.path().join(PREVIOUS)).unwrap(), b"{invalid");
    }

    #[test]
    fn metadata_cache_revalidates_same_size_changed_blobs_on_save() {
        let d = tempfile::tempdir().unwrap();
        setup(d.path());
        let original = manifest();
        save(d.path(), &original.to_string()).unwrap();
        let path = d.path().join(BLOBS).join(key(IMAGE));
        let before = fingerprint(&path).unwrap().unwrap();
        // Verified files enter the process-local metadata cache; an autosave
        // of unchanged media uses this entry rather than reading it again.
        assert!(verified_files().lock().unwrap().get(&path).is_some_and(|(fp, _)| *fp == before));
        let mut changed = original.clone();
        changed["projects"][0]["title"] = "修改".into();
        save(d.path(), &changed.to_string()).unwrap();

        let altered = "data:image/jpeg;base64,YWJk";
        assert_eq!(IMAGE.len(), altered.len());
        fs::write(&path, altered).unwrap();
        // Make the timestamp change deterministic even on coarse filesystems.
        let modified = before.modified + std::time::Duration::from_secs(5);
        fs::OpenOptions::new().write(true).open(&path).unwrap()
            .set_times(fs::FileTimes::new().set_modified(modified)).unwrap();
        assert!(fingerprint(&path).unwrap().unwrap() != before);
        let mut invalid_next = changed.clone();
        invalid_next["projects"][0]["title"] = "非法".into();
        assert!(save(d.path(), &invalid_next.to_string()).is_err());
        assert_eq!(fs::read_to_string(d.path().join(CURRENT)).unwrap(), changed.to_string());
        assert!(get_blob(d.path(), &key(IMAGE)).is_err());
        assert!(!verified_files().lock().unwrap().contains_key(&path));
        put_blob(d.path(), &key(IMAGE), IMAGE).unwrap();
        assert_eq!(load(d.path()).unwrap(), Some(changed.to_string()));
        save(d.path(), &invalid_next.to_string()).unwrap();
    }

    #[test]
    fn rejects_missing_wrong_kind_and_invalid_project_refs_without_replacing_manifest() {
        let d = tempfile::tempdir().unwrap();
        setup(d.path());
        let base = manifest();
        save(d.path(), &base.to_string()).unwrap();
        let mut bad = base.clone();
        bad["projects"][0]["project"]["assets"]["image-a"]["blobKey"] = key("missing").into();
        assert!(save(d.path(), &bad.to_string()).is_err());
        bad["projects"][0]["project"]["assets"]["image-a"]["blobKey"] = key(AUDIO).into();
        assert!(save(d.path(), &bad.to_string()).is_err());
        bad = base.clone();
        bad["projects"][0]["project"]["scenes"][0]["assetId"] = "wrong".into();
        assert!(save(d.path(), &bad.to_string()).is_err());
        bad = base.clone();
        bad["projects"][0]["project"]["soundClips"][0]["assetId"] = "wrong".into();
        assert!(save(d.path(), &bad.to_string()).is_err());
        bad = base.clone();
        bad["projects"][0]["deletedAt"] = 100.into();
        assert!(save(d.path(), &bad.to_string()).is_err());
        bad = base.clone();
        bad["projects"].as_array_mut().unwrap().push(base["projects"][0].clone());
        assert!(save(d.path(), &bad.to_string()).is_err());
        bad = base.clone();
        bad["library"] = serde_json::json!([{"id":"library-a","kind":"image","name":"缺失",
            "blobKey":key("missing")}]);
        assert!(save(d.path(), &bad.to_string()).is_err());
        assert_eq!(load(d.path()).unwrap(), Some(base.to_string()));
    }

    #[test]
    fn content_hash_safe_paths_and_repair_verified_blob() {
        let d = tempfile::tempdir().unwrap();
        let expected = key(IMAGE);
        assert_eq!(key("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        for path in ["../manifest.json", "/", "manifest.json", "a", &expected.to_uppercase()] {
            assert!(get_blob(d.path(), path).is_err());
            assert!(put_blob(d.path(), path, IMAGE).is_err());
        }
        assert!(put_blob(d.path(), &expected, AUDIO).is_err());
        let text = "data:text/html,<html></html>";
        assert!(put_blob(d.path(), &key(text), text).is_err());
        assert_eq!(get_blob(d.path(), &expected).unwrap(), None);
        put_blob(d.path(), &expected, IMAGE).unwrap();
        fs::write(d.path().join(BLOBS).join(&expected), AUDIO).unwrap();
        assert!(get_blob(d.path(), &expected).is_err());
        put_blob(d.path(), &expected, IMAGE).unwrap();
        assert_eq!(get_blob(d.path(), &expected).unwrap(), Some(IMAGE.into()));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_blob_paths() {
        use std::os::unix::fs::symlink;
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let media = outside.path().join(key(IMAGE));
        fs::write(&media, IMAGE).unwrap();
        symlink(outside.path(), d.path().join(BLOBS)).unwrap();
        assert!(get_blob(d.path(), &key(IMAGE)).is_err());
        assert!(put_blob(d.path(), &key(IMAGE), IMAGE).is_err());
        fs::remove_file(d.path().join(BLOBS)).unwrap();
        fs::create_dir(d.path().join(BLOBS)).unwrap();
        symlink(&media, d.path().join(BLOBS).join(key(IMAGE))).unwrap();
        assert!(get_blob(d.path(), &key(IMAGE)).is_err());
        assert!(put_blob(d.path(), &key(IMAGE), IMAGE).is_err());
    }

    #[test]
    fn enforces_limits_and_empty_workspace_rules() {
        let d = tempfile::tempdir().unwrap();
        let empty = serde_json::json!({"version":1,"activeId":null,"projects":[]});
        save(d.path(), &empty.to_string()).unwrap();
        assert_eq!(load(d.path()).unwrap(), Some(empty.to_string()));
        let mut bad = empty.clone();
        bad["activeId"] = "wrong".into();
        assert!(save(d.path(), &bad.to_string()).is_err());
        let mut bad = manifest();
        bad["projects"] = Value::Array(vec![bad["projects"][0].clone(); MAX_PROJECTS+1]);
        assert!(save(d.path(), &bad.to_string()).is_err());
        let too_large_manifest = " ".repeat(MANIFEST_LIMIT+1);
        assert!(save(d.path(), &too_large_manifest).is_err());
        // Sparse oversized file exercises bounded read without allocating 48MiB.
        fs::create_dir_all(d.path().join(BLOBS)).unwrap();
        let oversized = d.path().join(BLOBS).join(key("oversized"));
        fs::File::create(oversized).unwrap().set_len(BLOB_LIMIT as u64+1).unwrap();
        assert!(get_blob(d.path(), &key("oversized")).is_err());
        // Quota also accounts for orphan files. Sparse length avoids disk load.
        let orphan = d.path().join(BLOBS).join(key("orphan"));
        fs::File::create(orphan).unwrap().set_len(WORKSPACE_QUOTA).unwrap();
        assert!(put_blob(d.path(), &key(IMAGE), IMAGE).is_err());
        assert_eq!(load(d.path()).unwrap(), Some(empty.to_string()));
    }
}

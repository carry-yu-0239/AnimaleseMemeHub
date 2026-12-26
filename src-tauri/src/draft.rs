// SPDX-License-Identifier: LicenseRef-MITNC-1.1
//! Local project journal: current snapshot and last independently valid backup.
//! Only app-private filenames are accepted; imported/exported JSON is the existing schema.
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    io::{self, Read, Write},
    path::Path,
};

const CURRENT: &str = "draft.json";
const PREVIOUS: &str = "draft.previous.json";
const LIMIT: usize = 64 * 1024 * 1024;
const MAX_SCENES: usize = 60;
const MAX_BUBBLES: usize = 40;
const MAX_SOUND_ASSETS: usize = 40;
const MAX_SOUND_CLIPS: usize = 100;
const SOUND_LIMIT: usize = 12 * 1024 * 1024;

fn valid(bytes: &[u8]) -> bool {
    if bytes.len() > LIMIT {
        return false;
    }
    let Ok(value) = serde_json::from_slice::<Value>(bytes) else {
        return false;
    };
    match value.get("version").and_then(Value::as_u64) {
        // Keep the original v1 journal acceptance rules for old drafts.
        Some(1) => valid_v1(&value),
        Some(2) => valid_v2(&value),
        _ => false,
    }
}

fn bubbles(value: &Value) -> Option<&[Value]> {
    value
        .get("bubbles")?
        .as_array()
        .filter(|entries| !entries.is_empty() && entries.len() <= MAX_BUBBLES)
        .map(Vec::as_slice)
}

fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && !matches!(id, "__proto__" | "prototype" | "constructor")
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

fn read_id(value: &Value) -> Option<&str> {
    value.as_str().filter(|id| safe_id(id))
}

fn valid_v1(value: &Value) -> bool {
    let Some(entries) = bubbles(value) else { return false; };
    // Legacy snapshots did not require IDs: preserve this acceptance rule.
    // If a newer snapshot attaches audio to a v1 draft, reserve any legacy IDs
    // that do exist so that audio cannot collide with those entries.
    let mut ids = HashSet::new();
    if value.get("soundAssets").is_some() || value.get("soundClips").is_some() {
        for bubble in entries {
            for key in ["id", "roleId"] {
                if let Some(id) = bubble.get(key).and_then(Value::as_str) {
                    ids.insert(id);
                }
            }
            if let Some(pages) = bubble.get("pageIds").and_then(Value::as_array) {
                ids.extend(pages.iter().filter_map(Value::as_str));
            }
        }
    }
    valid_sound(value, &mut ids)
}

fn finite_number(value: &Value, field: &str) -> Option<f64> {
    value.get(field)?.as_f64().filter(|n| n.is_finite())
}

fn in_range(value: &Value, field: &str, min: f64, max: f64) -> bool {
    finite_number(value, field).is_some_and(|n| (min..=max).contains(&n))
}

fn audio_uri(data: &str) -> bool {
    let Some((mime, payload)) = data.strip_prefix("data:audio/").and_then(|uri| uri.split_once(";base64,")) else {
        return false;
    };
    if mime.is_empty()
        || !mime.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'.' | b'+'))
        || payload.is_empty()
        || payload.len() % 4 != 0
    {
        return false;
    }
    let unpadded = payload.trim_end_matches('=');
    let padding = payload.len() - unpadded.len();
    padding <= 2
        && !unpadded.is_empty()
        && unpadded.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/'))
}

fn valid_sound<'a>(value: &'a Value, ids: &mut HashSet<&'a str>) -> bool {
    let mut total: usize = 0;
    let assets = match value.get("soundAssets") {
        None => None,
        Some(assets) => {
            let Some(assets) = assets.as_object() else { return false; };
            if assets.len() > MAX_SOUND_ASSETS { return false; }
            for (id, asset) in assets {
                let Some(data) = asset.get("data").and_then(Value::as_str) else { return false; };
                let Some(next) = total.checked_add(data.len()) else { return false; };
                total = next;
                if total > SOUND_LIMIT
                    || !safe_id(id)
                    || !ids.insert(id.as_str())
                    || !audio_uri(data)
                    || !asset.get("name").and_then(Value::as_str).is_some_and(|name| {
                        !name.is_empty() && name.encode_utf16().take(201).count() <= 200
                    })
                    || !finite_number(asset, "duration").is_some_and(|n| n > 0.0)
                {
                    return false;
                }
            }
            Some(assets)
        }
    };
    let Some(clips) = value.get("soundClips") else { return true; };
    let Some(clips) = clips.as_array() else { return false; };
    if clips.len() > MAX_SOUND_CLIPS { return false; }
    for clip in clips {
        let (Some(id), Some(asset_id), Some(offset), Some(duration)) = (
            clip.get("id").and_then(read_id),
            clip.get("assetId").and_then(read_id),
            finite_number(clip, "offset"),
            finite_number(clip, "duration"),
        ) else { return false; };
        let Some(asset_duration) = assets
            .and_then(|assets| assets.get(asset_id))
            .and_then(|asset| finite_number(asset, "duration")) else { return false; };
        if !ids.insert(id)
            || !in_range(clip, "start", 0.0, 180.0)
            || offset < 0.0
            || duration <= 0.0
            || duration > 180.0
            || offset + duration > asset_duration
            || !in_range(clip, "gain", 0.0, 1.5)
            || !in_range(clip, "fadeIn", 0.0, duration / 2.0)
            || !in_range(clip, "fadeOut", 0.0, duration / 2.0)
        {
            return false;
        }
    }
    true
}

fn valid_camera(value: &Value) -> bool {
    ["from", "to"].iter().all(|field| {
        value.get(field).is_some_and(|point| {
            in_range(point, "zoom", 100.0, 200.0)
                && in_range(point, "x", 0.0, 100.0)
                && in_range(point, "y", 0.0, 100.0)
        })
    }) && matches!(value.get("easing").and_then(Value::as_str), Some("linear" | "ease" | "easeInOut"))
        && value.get("bubbleFollow").is_some_and(Value::is_boolean)
}

fn image_uri(data: &str) -> bool {
    if data.len() > LIMIT {
        return false;
    }
    let Some((header, payload)) = data.strip_prefix("data:image/").and_then(|uri| uri.split_once(',')) else {
        return false;
    };
    let subtype = header.split(';').next().unwrap_or_default();
    !subtype.is_empty()
        && subtype
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'.' | b'+'))
        && header.bytes().all(|c| c.is_ascii_graphic())
        && !payload.is_empty()
}

fn valid_v2(value: &Value) -> bool {
    let (Some(assets), Some(scenes), Some(active)) = (
        value.get("assets").and_then(Value::as_object),
        value.get("scenes").and_then(Value::as_array),
        value.get("activeSceneId").and_then(read_id),
    ) else {
        return false;
    };
    if scenes.is_empty() || scenes.len() > MAX_SCENES {
        return false;
    }

    let mut ids = HashSet::new();
    let mut scene_ids = HashSet::new();
    let mut known_roles = HashSet::new();
    for (id, asset) in assets {
        if !safe_id(id)
            || !asset
                .get("data")
                .and_then(Value::as_str)
                .is_some_and(image_uri)
        {
            return false;
        }
        ids.insert(id.as_str());
    }

    for scene in scenes {
        let (Some(id), Some(entries), Some(asset)) = (
            scene.get("id").and_then(read_id),
            bubbles(scene),
            scene.get("assetId"),
        ) else {
            return false;
        };
        if !ids.insert(id) {
            return false;
        }
        scene_ids.insert(id);
        if !asset.is_null() && !read_id(asset).is_some_and(|id| assets.contains_key(id)) {
            return false;
        }
        if scene.get("cameraKeyframes").is_some_and(|camera| !valid_camera(camera)) {
            return false;
        }

        let mut page_ids = HashSet::new();
        let mut scene_roles = HashSet::new();
        for bubble in entries {
            if !bubble.is_object() {
                return false;
            }
            if let Some(id) = bubble.get("id") {
                if !read_id(id).is_some_and(|id| ids.insert(id)) {
                    return false;
                }
            }
            if let Some(role) = bubble.get("roleId") {
                let Some(role) = read_id(role) else {
                    return false;
                };
                // Matching roles across scenes are intentional. Role IDs are
                // nevertheless exclusive of all scene, asset, bubble and page IDs.
                if !scene_roles.insert(role) || (known_roles.insert(role) && !ids.insert(role)) {
                    return false;
                }
            }
            if let Some(pages) = bubble.get("pageIds") {
                let Some(pages) = pages.as_array() else {
                    return false;
                };
                for page in pages {
                    let Some(page) = read_id(page) else {
                        return false;
                    };
                    if !ids.insert(page) {
                        return false;
                    }
                    page_ids.insert(page);
                }
            }
        }
        if let Some(order) = scene.get("clipOrder") {
            let Some(order) = order.as_array() else {
                return false;
            };
            let mut seen = HashSet::new();
            if order.len() != page_ids.len()
                || !order.iter().all(|entry| {
                    read_id(entry).is_some_and(|id| page_ids.contains(id) && seen.insert(id))
                })
            {
                return false;
            }
        }
        if let Some(holds) = scene.get("clipHolds") {
            let Some(holds) = holds.as_object() else {
                return false;
            };
            if !holds
                .iter()
                .all(|(id, hold)| page_ids.contains(id.as_str()) && hold.is_number())
            {
                return false;
            }
        }
        // Pauses are explicit silent intervals keyed by the scene's own page IDs.
        // A supplied clipOrder has already been checked against this same set.
        if let Some(pauses) = scene.get("clipPauses") {
            let Some(pauses) = pauses.as_object() else {
                return false;
            };
            if !pauses.iter().all(|(id, pause)| {
                page_ids.contains(id.as_str())
                    && pause.as_f64().is_some_and(|seconds| {
                        seconds.is_finite() && (0.1..=20.0).contains(&seconds)
                    })
            }) {
                return false;
            }
        }
    }
    scene_ids.contains(active) && valid_sound(value, &mut ids)
}

fn read_valid(path: &Path) -> Option<Vec<u8>> {
    let file = fs::File::open(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > LIMIT as u64 {
        return None;
    }
    // Bound the actual read too, even if this file grows after the metadata check.
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1).read_to_end(&mut bytes).ok()?;
    valid(&bytes).then_some(bytes)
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

pub fn save(dir: &Path, contents: &str) -> io::Result<()> {
    if !valid(contents.as_bytes()) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid project snapshot"));
    }
    fs::create_dir_all(dir)?;
    if let Some(previous) = read_valid(&dir.join(CURRENT)) {
        if previous == contents.as_bytes() { return Ok(()); }
        atomic_write(dir, PREVIOUS, &previous)?;
    }
    atomic_write(dir, CURRENT, contents.as_bytes())
}

pub fn load(dir: &Path) -> io::Result<Option<String>> {
    for name in [CURRENT, PREVIOUS] {
        if let Some(bytes) = read_valid(&dir.join(name)) {
            return String::from_utf8(bytes).map(Some).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e));
        }
    }
    if dir.join(CURRENT).exists() || dir.join(PREVIOUS).exists() {
        Err(io::Error::new(io::ErrorKind::InvalidData, "Draft and recovery copy are invalid"))
    } else {
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = r#"{"version":1,"title":"第一稿","photo":"data:image/jpeg;base64,YWJj","bubbles":[{}]}"#;
    const B: &str = r#"{"version":1,"title":"第二稿","photo":"data:image/jpeg;base64,ZGVm","bubbles":[{}]}"#;
    #[test]
    fn restore_after_reopen_and_recover_corruption() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(load(d.path()).unwrap(), None);
        save(d.path(), A).unwrap();
        save(d.path(), B).unwrap();
        assert_eq!(load(d.path()).unwrap().as_deref(), Some(B));
        fs::write(d.path().join(CURRENT), b"interrupted").unwrap();
        assert_eq!(load(d.path()).unwrap().as_deref(), Some(A));
        save(d.path(), B).unwrap();
        assert_eq!(load(d.path()).unwrap().as_deref(), Some(B));
    }
    fn two_scenes() -> Value {
        serde_json::json!({
            "version": 2,
            "title": "分镜故事",
            "ratio": "source",
            "sourceWidth": 1800,
            "sourceHeight": 1200,
            "anim": true,
            "loop": false,
            "mode": "dialogue",
            "scenes": [
                {
                    "id": "scene-a", "name": "开场", "assetId": "photo",
                    "bubbles": [{"id": "bubble-a", "roleId": "cat", "pages": ["你好"], "pageIds": ["line-a"]}],
                    "clipOrder": ["line-a"], "clipHolds": {"line-a": 0.5},
                    "minDuration": 1.2, "transition": "cut"
                },
                {
                    "id": "scene-b", "name": "第二幕", "assetId": null,
                    "bubbles": [{"id": "bubble-b", "roleId": "cat", "pages": ["再见"], "pageIds": ["line-b"]}],
                    "clipOrder": ["line-b"], "clipHolds": {},
                    "minDuration": 1.2, "transition": "fade"
                }
            ],
            "assets": {"photo": {"data": "data:image/jpeg;base64,YWJj", "width": 1800, "height": 1200}},
            "activeSceneId": "scene-b"
        })
    }

    fn accepts(value: &Value) -> bool {
        valid(value.to_string().as_bytes())
    }

    #[test]
    fn v1_current_loads_and_v2_roundtrips_over_it() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), A).unwrap();
        assert_eq!(load(dir.path()).unwrap().as_deref(), Some(A));
        let v2 = two_scenes().to_string();
        save(dir.path(), &v2).unwrap();
        assert_eq!(load(dir.path()).unwrap().as_deref(), Some(v2.as_str()));
        fs::write(dir.path().join(CURRENT), b"{").unwrap();
        assert_eq!(load(dir.path()).unwrap().as_deref(), Some(A));
    }

    #[test]
    fn recovers_v2_backup_when_new_reference_is_corrupt() {
        let dir = tempfile::tempdir().unwrap();
        let previous = two_scenes();
        save(dir.path(), &previous.to_string()).unwrap();
        let mut current = previous.clone();
        current["title"] = "改稿".into();
        save(dir.path(), &current.to_string()).unwrap();
        current["scenes"][0]["assetId"] = "absent-photo".into();
        assert!(save(dir.path(), &current.to_string()).is_err());
        fs::write(dir.path().join(CURRENT), current.to_string()).unwrap();
        assert_eq!(load(dir.path()).unwrap(), Some(previous.to_string()));
    }

    #[test]
    fn pauses_roundtrip_and_old_v2_remains_loadable() {
        let dir = tempfile::tempdir().unwrap();
        let old = two_scenes();
        save(dir.path(), &old.to_string()).unwrap();
        assert_eq!(load(dir.path()).unwrap(), Some(old.to_string()));

        let mut current = old.clone();
        current["scenes"][0]["clipPauses"] = serde_json::json!({"line-a": 0.1});
        current["scenes"][1]["clipPauses"] = serde_json::json!({"line-b": 20});
        save(dir.path(), &current.to_string()).unwrap();
        assert_eq!(load(dir.path()).unwrap(), Some(current.to_string()));

        current["scenes"][0]["clipPauses"] = serde_json::json!({"line-b": 3});
        assert!(save(dir.path(), &current.to_string()).is_err());
        fs::write(dir.path().join(CURRENT), current.to_string()).unwrap();
        assert_eq!(load(dir.path()).unwrap(), Some(old.to_string()));
    }

    #[test]
    fn rejects_invalid_pause_values_and_references() {
        let base = two_scenes();
        for invalid in [
            serde_json::json!({"line-b": 3}),
            serde_json::json!({"missing": 2}),
            serde_json::json!({"bubble-a": 2}),
            serde_json::json!({"__proto__": 2}),
            serde_json::json!({"line-a": 0.099}),
            serde_json::json!({"line-a": -1}),
            serde_json::json!({"line-a": 20.001}),
            serde_json::json!({"line-a": "1"}),
            serde_json::json!({"line-a": null}),
            serde_json::json!({"line-a": true}),
            serde_json::json!([]),
            Value::Null,
        ] {
            let mut bad = base.clone();
            bad["scenes"][0]["clipPauses"] = invalid.clone();
            assert!(!accepts(&bad), "Accepted {invalid}");
        }
        let mut good = base.clone();
        good["scenes"][0]["clipPauses"] = serde_json::json!({});
        assert!(accepts(&good));
        good["scenes"][0]["clipPauses"] = serde_json::json!({"line-a": 1.25});
        assert!(accepts(&good));
        let nonfinite = good.to_string().replace("1.25", "1e400");
        assert!(!valid(nonfinite.as_bytes()));
    }

    fn sound_story() -> Value {
        let mut project = two_scenes();
        project["soundAssets"] = serde_json::json!({"audio-a": {
            "data": "data:audio/wav;base64,QUJDRA==", "name": "风声.wav", "duration": 12.0
        }});
        project["soundClips"] = serde_json::json!([{
            "id": "sound-a", "assetId": "audio-a", "start": 180.0, "offset": 4.0,
            "duration": 8.0, "gain": 1.5, "fadeIn": 4.0, "fadeOut": 0.0
        }]);
        project["scenes"][0]["cameraKeyframes"] = serde_json::json!({
            "from": {"zoom": 100, "x": 0, "y": 100},
            "to": {"zoom": 200, "x": 100, "y": 0},
            "easing": "easeInOut", "bubbleFollow": false
        });
        project
    }

    #[test]
    fn audio_and_camera_roundtrip_and_invalid_snapshot_recovery() {
        let d = tempfile::tempdir().unwrap();
        let with_sound = sound_story();
        let old = two_scenes();
        save(d.path(), &old.to_string()).unwrap();
        save(d.path(), &with_sound.to_string()).unwrap();
        assert_eq!(load(d.path()).unwrap(), Some(with_sound.to_string()));
        let mut next = with_sound.clone();
        next["title"] = "新版".into();
        save(d.path(), &next.to_string()).unwrap();
        next["soundClips"][0]["assetId"] = "missing".into();
        assert!(save(d.path(), &next.to_string()).is_err());
        fs::write(d.path().join(CURRENT), next.to_string()).unwrap();
        assert_eq!(load(d.path()).unwrap(), Some(with_sound.to_string()));
    }

    #[test]
    fn sound_rejects_bad_clip_values_and_shared_namespace_collisions() {
        let base = sound_story();
        assert!(accepts(&base));
        for (key, invalid) in [
            ("id", serde_json::json!("audio-a")),
            ("id", serde_json::json!("scene-a")),
            ("id", serde_json::json!("line-a")),
            ("id", serde_json::json!("cat")),
            ("id", serde_json::json!("photo")),
            ("id", serde_json::json!("bubble-a")),
            ("id", serde_json::json!("constructor")),
            ("assetId", serde_json::json!("photo")),
            ("start", serde_json::json!(180.01)),
            ("start", serde_json::json!(-0.1)),
            ("offset", serde_json::json!(-0.1)),
            ("offset", serde_json::json!(4.001)),
            ("duration", serde_json::json!(0)),
            ("duration", serde_json::json!(181)),
            ("gain", serde_json::json!(1.51)),
            ("gain", serde_json::json!(-0.01)),
            ("fadeIn", serde_json::json!(4.001)),
            ("fadeOut", serde_json::json!(-1)),
            ("duration", serde_json::json!("8")),
            ("gain", Value::Null),
        ] {
            let mut bad = base.clone();
            bad["soundClips"][0][key] = invalid.clone();
            assert!(!accepts(&bad), "Accepted clip {key}: {invalid}");
        }
        let mut bad = base.clone();
        bad["soundClips"] = serde_json::json!([base["soundClips"][0].clone(), base["soundClips"][0].clone()]);
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["soundAssets"]["cat"] = base["soundAssets"]["audio-a"].clone();
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad.as_object_mut().unwrap().remove("soundAssets");
        assert!(!accepts(&bad));
        assert!(!valid(base.to_string().replace("1.5", "1e400").as_bytes()));
    }

    #[test]
    fn sound_assets_enforce_uri_type_duration_name_counts_and_aggregate_budget() {
        let base = sound_story();
        for (key, invalid) in [
            ("data", serde_json::json!("data:image/png;base64,QUJD")),
            ("data", serde_json::json!("https://example.com/audio.wav")),
            ("data", serde_json::json!("data:audio/wav,QUJD")),
            ("data", serde_json::json!("data:audio/wav;base64,==AA")),
            ("data", serde_json::json!("data:audio/wav;base64,AAAA====")),
            ("data", serde_json::json!("data:audio/wav;base64,")),
            ("name", serde_json::json!("")),
            ("name", serde_json::json!("猫".repeat(201))),
            ("duration", serde_json::json!(-3)),
            ("duration", serde_json::json!(0)),
        ] {
            let mut bad = base.clone();
            bad["soundAssets"]["audio-a"][key] = invalid.clone();
            assert!(!accepts(&bad), "Accepted asset {key}: {invalid}");
        }
        let mut bad = base.clone();
        for n in 0..MAX_SOUND_ASSETS {
            bad["soundAssets"][format!("extra-{n}")] = base["soundAssets"]["audio-a"].clone();
        }
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["soundClips"] = Value::Array((0..=MAX_SOUND_CLIPS).map(|n| {
            let mut clip = base["soundClips"][0].clone();
            clip["id"] = format!("extra-clip-{n}").into();
            clip
        }).collect());
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        let data = format!("data:audio/wav;base64,{}", "A".repeat(SOUND_LIMIT / 2));
        bad["soundAssets"]["audio-a"]["data"] = data.clone().into();
        assert!(accepts(&bad));
        bad["soundAssets"]["extra-audio"] = base["soundAssets"]["audio-a"].clone();
        bad["soundAssets"]["extra-audio"]["data"] = data.into();
        assert!(!accepts(&bad)); // includes both URI headers in the aggregate
    }

    #[test]
    fn camera_keyframes_enforce_fields_and_bounds() {
        let base = sound_story();
        for (point, field, invalid) in [
            ("from", "zoom", serde_json::json!(99.99)),
            ("to", "zoom", serde_json::json!(200.01)),
            ("from", "x", serde_json::json!(-1)),
            ("to", "y", serde_json::json!(101)),
            ("from", "x", serde_json::json!("3")),
        ] {
            let mut bad = base.clone();
            bad["scenes"][0]["cameraKeyframes"][point][field] = invalid;
            assert!(!accepts(&bad));
        }
        for (field, invalid) in [
            ("easing", serde_json::json!("unknown")),
            ("bubbleFollow", serde_json::json!(1)),
            ("from", Value::Null),
            ("to", serde_json::json!({"zoom": 100})),
        ] {
            let mut bad = base.clone();
            bad["scenes"][0]["cameraKeyframes"][field] = invalid;
            assert!(!accepts(&bad));
        }
        for easing in ["linear", "ease", "easeInOut"] {
            let mut good = base.clone();
            good["scenes"][0]["cameraKeyframes"]["easing"] = easing.into();
            assert!(accepts(&good));
        }
    }

    #[test]
    fn rejects_dangling_invalid_and_duplicate_ids() {
        let base = two_scenes();
        assert!(accepts(&base)); // "cat" appears in both scenes.
        let mut bad = base.clone();
        bad["activeSceneId"] = "absent-scene".into();
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["scenes"][1]["id"] = "scene-a".into();
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["scenes"][1]["bubbles"][0]["id"] = "photo".into();
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["scenes"][0]["bubbles"][0]["pageIds"][0] = "line-b".into();
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["scenes"][1]["clipOrder"][0] = "line-a".into();
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["assets"]["__proto__"] = bad["assets"]["photo"].clone();
        assert!(!accepts(&bad));
    }

    #[test]
    fn validates_image_shape_and_quotas_in_native_journal() {
        let base = two_scenes();
        for uri in [
            "https://example.com/photo.jpg",
            "data:text/html,<html>",
            "data:image/jpeg;base64",
            "data:image/jpeg;base64,",
        ] {
            let mut bad = base.clone();
            bad["assets"]["photo"]["data"] = uri.into();
            assert!(!accepts(&bad), "Accepted {uri}");
        }
        let mut bad = base.clone();
        bad["scenes"][0]["bubbles"] = Value::Array(vec![]);
        assert!(!accepts(&bad));
        bad["scenes"][0]["bubbles"] = Value::Array(vec![serde_json::json!({}); MAX_BUBBLES + 1]);
        assert!(!accepts(&bad));
        let mut bad = base.clone();
        bad["scenes"] = Value::Array(vec![base["scenes"][0].clone(); MAX_SCENES + 1]);
        assert!(!accepts(&bad));
        assert_eq!(LIMIT, 64 * 1024 * 1024);
        let disk = tempfile::tempdir().unwrap();
        save(disk.path(), A).unwrap();
        save(disk.path(), B).unwrap();
        let file = fs::File::create(disk.path().join(CURRENT)).unwrap();
        file.set_len(LIMIT as u64 + 1).unwrap();
        assert_eq!(load(disk.path()).unwrap().as_deref(), Some(A));
    }

    #[test]
    fn invalid_input_does_not_replace_valid_draft() {
        let d = tempfile::tempdir().unwrap();
        save(d.path(), A).unwrap();
        assert!(save(d.path(), "{}").is_err());
        assert_eq!(load(d.path()).unwrap().as_deref(), Some(A));
    }
}

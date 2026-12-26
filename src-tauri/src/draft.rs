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

fn valid(bytes: &[u8]) -> bool {
    if bytes.len() > LIMIT {
        return false;
    }
    let Ok(value) = serde_json::from_slice::<Value>(bytes) else {
        return false;
    };
    match value.get("version").and_then(Value::as_u64) {
        // Keep the original v1 journal acceptance rules for old drafts.
        Some(1) => bubbles(&value).is_some(),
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
    scene_ids.contains(active)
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

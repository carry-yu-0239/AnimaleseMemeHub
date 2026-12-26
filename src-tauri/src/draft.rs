// SPDX-License-Identifier: LicenseRef-MITNC-1.1
//! Local project journal: current snapshot and last independently valid backup.
//! Only app-private filenames are accepted; imported/exported JSON is the existing schema.
use std::{fs, io::{self, Write}, path::Path};

const CURRENT: &str = "draft.json";
const PREVIOUS: &str = "draft.previous.json";
const LIMIT: usize = 32 * 1024 * 1024;

fn valid(bytes: &[u8]) -> bool {
    if bytes.len() > LIMIT { return false; }
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) else { return false; };
    value.get("version").and_then(|v| v.as_u64()) == Some(1)
        && value.get("bubbles").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty() && a.len() <= 40)
}

fn read_valid(path: &Path) -> Option<Vec<u8>> {
    let metadata = fs::metadata(path).ok()?;
    if metadata.len() > LIMIT as u64 { return None; }
    let bytes = fs::read(path).ok()?;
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
    #[test]
    fn invalid_input_does_not_replace_valid_draft() {
        let d = tempfile::tempdir().unwrap();
        save(d.path(), A).unwrap();
        assert!(save(d.path(), "{}").is_err());
        assert_eq!(load(d.path()).unwrap().as_deref(), Some(A));
    }
}

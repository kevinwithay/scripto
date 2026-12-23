use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub projects: Vec<Value>,
    pub initialized: bool,
    pub data_dir: String,
    /// Files in the projects folder that could not be read, even from a backup.
    pub damaged: Vec<String>,
}

fn app_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not locate the app data folder: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the app data folder: {e}"))?;
    Ok(dir)
}

fn projects_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_root(app)?.join("projects");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the projects folder: {e}"))?;
    Ok(dir)
}

fn marker_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app_root(app)?.join("library.json"))
}

pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 96
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn load_projects(app: &tauri::AppHandle) -> Result<LibrarySnapshot, String> {
    let dir = projects_dir(app)?;
    let mut projects: Vec<Value> = Vec::new();
    let mut damaged: Vec<String> = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| format!("Could not read the projects folder: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let is_json = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("json"))
            .unwrap_or(false);
        if !is_json {
            continue;
        }
        match read_object(&path).or_else(|| read_object(&backup_path(&path))) {
            Some(value) => projects.push(value),
            // A damaged file should never block the rest of the library.
            None => damaged.push(entry.file_name().to_string_lossy().into_owned()),
        }
    }
    let initialized = fs::read_to_string(marker_path(app)?)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.get("initialized").and_then(Value::as_bool))
        .unwrap_or(false);
    Ok(LibrarySnapshot {
        projects,
        initialized,
        data_dir: app_root(app)?.to_string_lossy().to_string(),
        damaged,
    })
}

pub fn mark_initialized(app: &tauri::AppHandle) -> Result<(), String> {
    let path = marker_path(app)?;
    let body = serde_json::json!({ "initialized": true, "version": 1 });
    fs::write(&path, serde_json::to_string_pretty(&body).unwrap_or_default())
        .map_err(|e| format!("Could not update the library: {e}"))
}

fn read_object(path: &Path) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<Value>(&raw).ok().filter(Value::is_object)
}

fn backup_path(path: &Path) -> PathBuf {
    path.with_extension("json.bak")
}

/// Keep a recent good copy beside the script, refreshed at most every ten
/// minutes. It is read when the script itself turns out to be damaged.
fn refresh_backup(path: &Path) {
    let backup = backup_path(path);
    let recent = fs::metadata(&backup)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age < Duration::from_secs(600));
    if recent || read_object(path).is_none() {
        return;
    }
    // Copy then rename, so a failure cannot spoil the previous backup.
    let tmp = path.with_extension("bak.tmp");
    if fs::copy(path, &tmp).and_then(|_| fs::rename(&tmp, &backup)).is_err() {
        let _ = fs::remove_file(&tmp);
    }
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let written = fs::File::create(&tmp).and_then(|mut file| {
        file.write_all(bytes)?;
        // Reach the disk before replacing the old file, or a power cut could
        // leave an empty script behind.
        file.sync_all()
    });
    // Replaces an existing file on every platform.
    written.and_then(|()| fs::rename(&tmp, path)).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not write file: {e}")
    })
}

pub fn save_project(app: &tauri::AppHandle, project: &Value) -> Result<(), String> {
    let id = project
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| "Project is missing its id.".to_string())?;
    if !is_valid_id(id) {
        return Err("Project id contains unsupported characters.".into());
    }
    let dir = projects_dir(app)?;
    let path = dir.join(format!("{id}.json"));
    let body = serde_json::to_vec_pretty(project).map_err(|e| format!("Could not encode project: {e}"))?;
    refresh_backup(&path);
    atomic_write(&path, &body)
}

pub fn delete_project(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    if !is_valid_id(id) {
        return Err("Project id contains unsupported characters.".into());
    }
    let path = projects_dir(app)?.join(format!("{id}.json"));
    let _ = fs::remove_file(backup_path(&path));
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not delete project: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_damaged_script_can_be_read_from_its_backup() {
        let dir = std::env::temp_dir().join(format!("scripto-storage-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("script-1.json");

        refresh_backup(&path); // nothing to back up yet
        assert!(!backup_path(&path).exists());
        atomic_write(&path, br#"{"title":"one"}"#).unwrap();
        refresh_backup(&path);
        atomic_write(&path, br#"{"title":"two"}"#).unwrap();
        assert_eq!(read_object(&path).unwrap()["title"], "two");

        fs::write(&path, b"").unwrap();
        fs::File::open(backup_path(&path)).unwrap();
        assert!(read_object(&path).is_none());
        refresh_backup(&path); // must not copy the damage over the backup
        assert_eq!(read_object(&backup_path(&path)).unwrap()["title"], "one");
        fs::remove_dir_all(&dir).unwrap();
    }
}

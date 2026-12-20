use std::fs;
use std::path::PathBuf;

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub projects: Vec<Value>,
    pub initialized: bool,
    pub data_dir: String,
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
        match fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        {
            Some(value) if value.is_object() => projects.push(value),
            _ => {
                // A damaged file should never block the rest of the library.
                eprintln!("Skipping unreadable project file: {}", path.display());
            }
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
    })
}

pub fn mark_initialized(app: &tauri::AppHandle) -> Result<(), String> {
    let path = marker_path(app)?;
    let body = serde_json::json!({ "initialized": true, "version": 1 });
    fs::write(&path, serde_json::to_string_pretty(&body).unwrap_or_default())
        .map_err(|e| format!("Could not update the library: {e}"))
}

fn atomic_write(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, bytes).map_err(|e| format!("Could not write file: {e}"))?;
    match fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(_) => {
            // Windows will not rename over an existing file.
            let _ = fs::remove_file(path);
            fs::rename(&tmp, path).map_err(|e| {
                let _ = fs::remove_file(&tmp);
                format!("Could not finish saving: {e}")
            })
        }
    }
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
    atomic_write(&path, &body)
}

pub fn delete_project(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    if !is_valid_id(id) {
        return Err("Project id contains unsupported characters.".into());
    }
    let path = projects_dir(app)?.join(format!("{id}.json"));
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not delete project: {e}")),
    }
}

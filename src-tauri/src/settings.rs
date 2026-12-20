use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::Manager;
use uuid::Uuid;

pub const DEFAULT_AI_BASE_URL: &str = "https://opencode.ai/inference/go/openai/v1";
pub const DEFAULT_AI_MODEL: &str = "deepseek-v4.1-flash";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VoiceAiSettings {
    pub enabled: bool,
    pub api_key: String,
    pub base_url: String,
    pub model: String,
}

impl Default for VoiceAiSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            api_key: String::new(),
            base_url: DEFAULT_AI_BASE_URL.to_string(),
            model: DEFAULT_AI_MODEL.to_string(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub voice_ai: VoiceAiSettings,
    pub auto_update: bool,
    pub session_id: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            voice_ai: VoiceAiSettings::default(),
            auto_update: true,
            session_id: String::new(),
        }
    }
}

impl AppSettings {
    fn normalized(mut self) -> Self {
        self.voice_ai.api_key = self.voice_ai.api_key.trim().to_string();
        let base = self.voice_ai.base_url.trim().trim_end_matches('/').to_string();
        self.voice_ai.base_url = if base.is_empty() {
            DEFAULT_AI_BASE_URL.to_string()
        } else {
            base
        };
        let model = self.voice_ai.model.trim().to_string();
        self.voice_ai.model = if model.is_empty() {
            DEFAULT_AI_MODEL.to_string()
        } else {
            model
        };
        if self.session_id.trim().is_empty() {
            self.session_id = format!("ses_{}", Uuid::new_v4().simple());
        }
        self
    }
}

fn app_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not locate the app data folder: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the app data folder: {e}"))?;
    Ok(dir)
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app_root(app)?.join("settings.json"))
}

pub fn load_settings(app: &tauri::AppHandle) -> Result<AppSettings, String> {
    let path = settings_path(app)?;
    let parsed = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<AppSettings>(&raw).ok())
        .unwrap_or_default()
        .normalized();
    if !path.exists() {
        save_settings(app, parsed.clone())?;
    }
    Ok(parsed)
}

pub fn save_settings(app: &tauri::AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    let normalized = settings.normalized();
    let path = settings_path(app)?;
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_vec_pretty(&normalized)
        .map_err(|e| format!("Could not encode settings: {e}"))?;
    fs::write(&tmp, body).map_err(|e| format!("Could not write settings: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // The file can contain an API key, so keep it readable only by the user.
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    match fs::rename(&tmp, &path) {
        Ok(()) => {}
        Err(_) => {
            let _ = fs::remove_file(&path);
            fs::rename(&tmp, &path).map_err(|e| {
                let _ = fs::remove_file(&tmp);
                format!("Could not save settings: {e}")
            })?;
        }
    }
    Ok(normalized)
}

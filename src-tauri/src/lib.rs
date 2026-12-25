mod ai;
mod pdf;
mod settings;
mod storage;
mod voice;

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::Value;

use settings::{AppSettings, VoiceAiSettings};
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{Emitter, Runtime};

/// Set only when the frontend has finished flushing and asked us to exit.
static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);
/// Makes sure a quit request emits only one flush event, even if macOS sends
/// both a menu event and an exit request for the same Cmd+Q.
static EXIT_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn load_projects(app: tauri::AppHandle) -> Result<storage::LibrarySnapshot, String> {
    storage::load_projects(&app)
}

#[tauri::command]
fn mark_initialized(app: tauri::AppHandle) -> Result<(), String> {
    storage::mark_initialized(&app)
}

#[tauri::command]
fn save_project(app: tauri::AppHandle, project: Value) -> Result<(), String> {
    storage::save_project(&app, &project)
}

#[tauri::command]
fn delete_project(app: tauri::AppHandle, id: String) -> Result<(), String> {
    storage::delete_project(&app, &id)
}

/* ----------------------------- settings ----------------------------- */

#[tauri::command]
fn load_settings(app: tauri::AppHandle) -> Result<AppSettings, String> {
    settings::load_settings(&app)
}

#[tauri::command]
fn save_settings(app: tauri::AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    settings::save_settings(&app, settings)
}

/* ------------------------------ voice ------------------------------- */

#[tauri::command]
fn voice_status(app: tauri::AppHandle) -> voice::VoiceStatus {
    voice::status(&app)
}

#[tauri::command]
fn start_voice(app: tauri::AppHandle) -> Result<(), String> {
    voice::start(&app)
}

#[tauri::command]
fn stop_voice(finalize: bool) -> Result<(), String> {
    voice::stop(finalize)
}

#[tauri::command]
async fn download_voice_model(app: tauri::AppHandle, engine: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || voice::download_blocking(&app, engine))
        .await
        .map_err(|e| format!("The model download stopped unexpectedly: {e}"))?
}

#[tauri::command]
fn set_voice_engine(app: tauri::AppHandle, engine: String) -> Result<voice::VoiceStatus, String> {
    voice::set_engine(&app, &engine)
}

/* -------------------------------- AI -------------------------------- */

#[tauri::command]
async fn ai_classify(
    app: tauri::AppHandle,
    transcript: String,
    context: ai::AiContext,
) -> Result<ai::AiReply, String> {
    let settings = settings::load_settings(&app)?;
    if !settings.voice_ai.enabled {
        return Err("AI context assist is turned off.".into());
    }
    tauri::async_runtime::spawn_blocking(move || ai::classify(&settings, &transcript, &context))
        .await
        .map_err(|e| format!("The AI request stopped unexpectedly: {e}"))?
}

/// Try the AI formatter on typed or pasted text using the current (possibly
/// unsaved) Settings values. Used by "Try it with text" in Settings.
#[tauri::command]
async fn ai_preview(
    settings: VoiceAiSettings,
    session_id: Option<String>,
    transcript: String,
    context: ai::AiContext,
) -> Result<ai::AiReply, String> {
    let sid = session_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("ses_{}", uuid::Uuid::new_v4().simple()));
    let mut preview = AppSettings {
        voice_ai: settings,
        image_ai: settings::ImageAiSettings::default(),
        auto_update: true,
        session_id: sid,
    };
    // The preview button should work even if the writer has not switched the
    // live-dictation toggle on yet.
    preview.voice_ai.enabled = true;
    tauri::async_runtime::spawn_blocking(move || ai::classify(&preview, &transcript, &context))
        .await
        .map_err(|e| format!("The AI preview stopped unexpectedly: {e}"))?
}

#[tauri::command]
async fn ai_test(
    settings: VoiceAiSettings,
    session_id: Option<String>,
) -> Result<String, String> {
    let sid = session_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("ses_{}", uuid::Uuid::new_v4().simple()));
    tauri::async_runtime::spawn_blocking(move || ai::test_connection(&settings, &sid))
        .await
        .map_err(|e| format!("The AI test stopped unexpectedly: {e}"))?
}

/// Turn one excerpt of the script into shot-list JSON using the saved AI settings.
#[tauri::command]
async fn ai_shot_list(
    app: tauri::AppHandle,
    title: String,
    logline: String,
    script: String,
    part: u32,
    parts: u32,
) -> Result<ai::AiReply, String> {
    let settings = settings::load_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        ai::shot_list(&settings, &title, &logline, &script, part, parts)
    })
    .await
    .map_err(|e| format!("The AI request stopped unexpectedly: {e}"))?
}

/// Generate one concept visual with the saved API key and image settings.
#[tauri::command]
async fn ai_image(app: tauri::AppHandle, prompt: String) -> Result<ai::ImageReply, String> {
    let settings = settings::load_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || ai::generate_image(&settings, &prompt))
        .await
        .map_err(|e| format!("The image request stopped unexpectedly: {e}"))?
}

/// Generate one layer (background plate or transparent cutout) for a layered visual.
#[tauri::command]
async fn ai_layer_image(
    app: tauri::AppHandle,
    prompt: String,
    transparent: bool,
) -> Result<ai::ImageReply, String> {
    let settings = settings::load_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || ai::generate_layer_image(&settings, &prompt, transparent))
        .await
        .map_err(|e| format!("The image request stopped unexpectedly: {e}"))?
}

/// Plan the background and movable layers for one shot.
#[tauri::command]
async fn ai_layer_plan(
    app: tauri::AppHandle,
    prompt: String,
    description: String,
    cast: String,
    scene: String,
) -> Result<ai::AiReply, String> {
    let settings = settings::load_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || ai::layer_plan(&settings, &prompt, &description, &cast, &scene))
        .await
        .map_err(|e| format!("The layer planner stopped unexpectedly: {e}"))?
}

/// List cast, locations, props and other production needs from one script excerpt.
#[tauri::command]
async fn ai_producer_sheet(
    app: tauri::AppHandle,
    title: String,
    logline: String,
    script: String,
    part: u32,
    parts: u32,
) -> Result<ai::AiReply, String> {
    let settings = settings::load_settings(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        ai::producer_sheet(&settings, &title, &logline, &script, part, parts)
    })
    .await
    .map_err(|e| format!("The producer breakdown stopped unexpectedly: {e}"))?
}

/// Open the system print dialog for the main window (the call sheet print style
/// hides everything except the call sheet paper).
#[tauri::command]
fn print_window(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "The Scripto window was not found.".to_string())?;
        window
            .print()
            .map_err(|e| format!("Could not open the print dialog: {e}"))
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Err("Printing is not available on this device. Export the call sheet as Markdown instead.".into())
    }
}

/// Called by the frontend after it has flushed every unsaved edit.
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    voice::shutdown();
    ALLOW_EXIT.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// Ask the editor to save, then exit even if it never answers (for example if
/// the webview is already gone or the app is quitting before the UI loads).
fn begin_flush_and_exit<R: Runtime>(app_handle: &tauri::AppHandle<R>) {
    if EXIT_IN_PROGRESS.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = app_handle.emit("scripto://flush-and-exit", ());
    let handle = app_handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1200));
        ALLOW_EXIT.store(true, Ordering::SeqCst);
        handle.exit(0);
    });
}

/// A custom macOS menu keeps the standard Edit shortcuts (so copy, paste and
/// undo keep working) while routing Quit through the same save-first path.
#[cfg(target_os = "macos")]
fn macos_menu<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<Menu<R>> {
    let quit = MenuItemBuilder::with_id("scripto-quit", "Quit Scripto")
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;

    let app_menu = SubmenuBuilder::new(app, "Scripto")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "View").fullscreen().build()?;

    let window_menu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;

    MenuBuilder::new(app)
        .item(&app_menu)
        .item(&edit_menu)
        .item(&view_menu)
        .item(&window_menu)
        .build()
}

/// Android's save dialog returns a `content://` URI rather than a filesystem
/// path. The fs plugin can open those through the system content resolver.
#[cfg(target_os = "android")]
fn write_bytes_via_android_fs(app: &tauri::AppHandle, path: &str, bytes: &[u8]) -> Result<bool, String> {
    use std::io::Write;
    use tauri_plugin_fs::{FsExt, OpenOptions};

    if !path.starts_with("content://") && !path.starts_with("file://") {
        return Ok(false);
    }
    let file_path: tauri_plugin_fs::FilePath = path
        .parse()
        .map_err(|_| "That file location is not valid.".to_string())?;
    let mut options = OpenOptions::new();
    options.read(false).write(true).create(true).truncate(true);
    let mut file = app
        .fs()
        .open(file_path, options)
        .map_err(|e| format!("Could not open the selected file: {e}"))?;
    file.write_all(bytes)
        .map_err(|e| format!("Could not write the file: {e}"))?;
    file.flush()
        .map_err(|e| format!("Could not finish writing the file: {e}"))?;
    Ok(true)
}

fn write_any_file(app: &tauri::AppHandle, path: &str, bytes: &[u8]) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        if write_bytes_via_android_fs(app, path, bytes)? {
            return Ok(());
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = app;

    let target = Path::new(path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
        }
    }
    fs::write(target, bytes).map_err(|e| format!("Could not write file: {e}"))
}

fn read_any_text(app: &tauri::AppHandle, path: &str) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_fs::FsExt;
        if path.starts_with("content://") || path.starts_with("file://") {
            let file_path: tauri_plugin_fs::FilePath = path
                .parse()
                .map_err(|_| "That file location is not valid.".to_string())?;
            let bytes = app
                .fs()
                .read(file_path)
                .map_err(|e| format!("Could not read file: {e}"))?;
            if bytes.len() > 20 * 1024 * 1024 {
                return Err("That file is too large to import.".into());
            }
            return String::from_utf8(bytes).map_err(|_| "That file is not UTF-8 text.".to_string());
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = app;

    let meta = fs::metadata(path).map_err(|e| format!("Could not open file: {e}"))?;
    if meta.len() > 20 * 1024 * 1024 {
        return Err("That file is too large to import.".into());
    }
    fs::read_to_string(path).map_err(|e| format!("Could not read file: {e}"))
}

#[tauri::command]
fn write_text_file(app: tauri::AppHandle, path: String, contents: String) -> Result<(), String> {
    write_any_file(&app, &path, contents.as_bytes())
}

#[tauri::command]
fn read_text_file(app: tauri::AppHandle, path: String) -> Result<String, String> {
    read_any_text(&app, &path)
}

#[tauri::command]
fn export_pdf(
    app: tauri::AppHandle,
    path: String,
    project: pdf::Project,
    include_title_page: bool,
) -> Result<pdf::PdfSummary, String> {
    let rendered = pdf::render_pdf(&project, include_title_page)?;
    let (pages, script_pages, words) = pdf::count_pages(&project, include_title_page)?;
    write_any_file(&app, &path, &rendered.bytes).map_err(|e| format!("Could not save PDF: {e}"))?;
    Ok(pdf::PdfSummary {
        pages,
        script_pages,
        words,
        path,
        missing: rendered.missing,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            load_projects,
            mark_initialized,
            save_project,
            delete_project,
            write_text_file,
            read_text_file,
            export_pdf,
            quit_app,
            load_settings,
            save_settings,
            voice_status,
            start_voice,
            stop_voice,
            download_voice_model,
            set_voice_engine,
            ai_classify,
            ai_test,
            ai_preview,
            ai_shot_list,
            ai_image,
            ai_layer_image,
            ai_layer_plan,
            ai_producer_sheet,
            print_window,
        ]);

    #[cfg(target_os = "macos")]
    let builder = builder
        .enable_macos_default_menu(false)
        .menu(macos_menu)
        .on_menu_event(|app_handle, event| {
            if event.id().0 == "scripto-quit" {
                begin_flush_and_exit(app_handle);
            }
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building Scripto");

    app.run(|app_handle, event| {
        // Dock → Quit, closing the last window, or any quit path that did not
        // come from `quit_app` is held open just long enough to save.
        match event {
            // Dock → Quit, closing the last window, or any quit path that did
            // not come from `quit_app` is held open just long enough to save.
            tauri::RunEvent::ExitRequested { api, .. } => {
                if !ALLOW_EXIT.swap(false, Ordering::SeqCst) {
                    api.prevent_exit();
                    begin_flush_and_exit(app_handle);
                }
            }
            tauri::RunEvent::Exit => {
                voice::shutdown();
            }
            _ => {}
        }
    });
}

// SPDX-License-Identifier: LicenseRef-MITNC-1.1
mod draft;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
struct DraftGate(Arc<Mutex<()>>);

#[tauri::command]
async fn load_draft(app: AppHandle, gate: State<'_, DraftGate>) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("projects");
    let gate = gate.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.lock().map_err(|e| e.to_string())?;
        draft::load(&dir).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_draft(app: AppHandle, gate: State<'_, DraftGate>, snapshot: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("projects");
    let gate = gate.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.lock().map_err(|e| e.to_string())?;
        draft::save(&dir, &snapshot).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DraftGate::default())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![load_draft, save_draft])
        .run(tauri::generate_context!())
        .expect("error while running AnimaleseMemeHub");
}

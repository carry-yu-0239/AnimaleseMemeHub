// SPDX-License-Identifier: LicenseRef-MITNC-1.1
mod draft;
mod workspace;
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

#[tauri::command]
async fn workspace_load(app: AppHandle, gate: State<'_, DraftGate>) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("workspace");
    let gate = gate.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.lock().map_err(|e| e.to_string())?;
        workspace::load(&dir).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn workspace_save(app: AppHandle, gate: State<'_, DraftGate>, manifest: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("workspace");
    let gate = gate.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.lock().map_err(|e| e.to_string())?;
        workspace::save(&dir, &manifest).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn workspace_get_blob(app: AppHandle, gate: State<'_, DraftGate>, key: String) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("workspace");
    let gate = gate.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.lock().map_err(|e| e.to_string())?;
        workspace::get_blob(&dir, &key).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn workspace_put_blob(app: AppHandle, gate: State<'_, DraftGate>, key: String, data: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("workspace");
    let gate = gate.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.lock().map_err(|e| e.to_string())?;
        workspace::put_blob(&dir, &key, &data).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn workspace_gc(app: AppHandle, gate: State<'_, DraftGate>, expected_manifest: String) -> Result<serde_json::Value, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("workspace");
    let gate = gate.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.lock().map_err(|e| e.to_string())?;
        workspace::gc(&dir, &expected_manifest).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DraftGate::default())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![load_draft, save_draft, workspace_load, workspace_save, workspace_get_blob, workspace_put_blob, workspace_gc])
        .run(tauri::generate_context!())
        .expect("error while running AnimaleseMemeHub");
}

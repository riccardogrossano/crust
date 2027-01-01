//! Updates the app from the releases on GitHub. Each one must be signed with our key.

use std::sync::Mutex;

use tauri::{AppHandle, State, ipc::Channel};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::restart::restart;

/// The update found by the last check.
#[derive(Default)]
pub struct Found(Mutex<Option<Update>>);

/// The version that can be installed, if there is a newer one.
#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    found: State<'_, Found>,
) -> Result<Option<String>, String> {
    let update = async { app.updater()?.check().await }
        .await
        .map_err(|e| e.to_string())?;
    let version = update.as_ref().map(|update| update.version.clone());
    *found.0.lock().unwrap() = update;
    Ok(version)
}

/// Reports the progress from 0 to 1, then restarts the app.
#[tauri::command]
pub async fn install_update(
    on_progress: Channel<f32>,
    app: AppHandle,
    found: State<'_, Found>,
) -> Result<(), String> {
    let update = found.0.lock().unwrap().clone();
    let update = update.ok_or("Nessun aggiornamento da installare")?;
    let mut done = 0;
    update
        .download_and_install(
            |bytes, total| {
                done += bytes;
                if let Some(total) = total {
                    // The window may be gone.
                    let _ = on_progress.send(done as f32 / total as f32);
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("Aggiornamento non riuscito: {e}"))?;
    // On Windows the installer has already closed the app, and opens it again.
    restart(&app);
    Ok(())
}

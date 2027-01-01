use tauri::AppHandle;

pub fn restart(app: &AppHandle) {
    // An app that restarts by itself stays behind the other windows; one opened by macOS does not.
    #[cfg(target_os = "macos")]
    if open_again() {
        return app.exit(0);
    }
    app.request_restart();
}

/// False when it is not running from a bundle, as in development.
#[cfg(target_os = "macos")]
fn open_again() -> bool {
    let Ok(executable) = std::env::current_exe() else {
        return false;
    };
    let Some(bundle) = executable
        .ancestors()
        .find(|path| path.extension().is_some_and(|extension| extension == "app"))
    else {
        return false;
    };
    std::process::Command::new("open")
        .arg("-n")
        .arg(bundle)
        .status()
        .is_ok_and(|status| status.success())
}

//! The native menu. The page acts on most items: it gets their ids in a `menu` event.

use tauri::{
    AppHandle, Emitter,
    menu::{
        AboutMetadata, HELP_SUBMENU_ID, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu,
    },
};
use tauri_plugin_opener::OpenerExt;

use crate::language::{self, t};

const REPOSITORY: &str = "https://github.com/riccardogrossano/crust";

const PLAYBACK: &str = "playback";

/// Its commands make sense only while casting.
fn playback_menu(app: &AppHandle) -> Option<Submenu<tauri::Wry>> {
    app.menu()?.get(PLAYBACK)?.as_submenu().cloned()
}

/// Called again when the language changes.
pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let item =
        |id: &str, text: &str, key: Option<&str>| MenuItem::with_id(app, id, text, true, key);
    let separator = || PredefinedMenuItem::separator(app);
    let info = app.package_info();
    let about = PredefinedMenuItem::about(
        app,
        Some(t("menuAbout")),
        Some(AboutMetadata {
            name: Some(info.name.clone()),
            version: Some(info.version.to_string()),
            ..Default::default()
        }),
    )?;
    let settings = item("settings", t("menuSettings"), Some("CmdOrCtrl+,"))?;
    #[cfg(target_os = "macos")]
    let quit = PredefinedMenuItem::quit(app, Some(t("menuQuit")))?;
    // The standard one is missing on Linux, and on Windows it would not stop the TV.
    #[cfg(not(target_os = "macos"))]
    let quit = item("quit", t("menuQuit"), Some("CmdOrCtrl+Q"))?;

    // Space and the arrows are not shown here: as menu keys they would no longer reach the
    // buttons and sliders of the page, which need them too.
    // Off at startup, otherwise as it was.
    let casting = playback_menu(app).is_some_and(|menu| menu.is_enabled().unwrap_or(false));
    let playback = Submenu::with_id_and_items(
        app,
        PLAYBACK,
        t("menuPlayback"),
        casting,
        &[
            &item("play", t("menuPlay"), None)?,
            &item("back", t("back10"), None)?,
            &item("forward", t("forward10"), None)?,
            &separator()?,
            &item("previous", t("menuPrevious"), Some("CmdOrCtrl+Left"))?,
            &item("next", t("menuNext"), Some("CmdOrCtrl+Right"))?,
            &separator()?,
            &item("mute", t("menuMute"), None)?,
            &item("stop", t("stop"), Some("CmdOrCtrl+."))?,
        ],
    )?;
    let menu = Menu::with_items(
        app,
        &[
            #[cfg(target_os = "macos")]
            &Submenu::with_items(
                app,
                "Crust",
                true,
                &[
                    &about,
                    &separator()?,
                    &settings,
                    &separator()?,
                    &PredefinedMenuItem::hide(app, Some(t("menuHide")))?,
                    &PredefinedMenuItem::hide_others(app, Some(t("menuHideOthers")))?,
                    &PredefinedMenuItem::show_all(app, Some(t("menuShowAll")))?,
                    &separator()?,
                    &quit,
                ],
            )?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &item("open", t("menuOpen"), Some("CmdOrCtrl+O"))?,
                    &separator()?,
                    #[cfg(target_os = "macos")]
                    &PredefinedMenuItem::close_window(app, Some(t("menuClose")))?,
                    #[cfg(not(target_os = "macos"))]
                    &settings,
                    #[cfg(not(target_os = "macos"))]
                    &separator()?,
                    #[cfg(not(target_os = "macos"))]
                    &quit,
                ],
            )?,
            #[cfg(target_os = "macos")]
            &Submenu::with_items(
                app,
                t("menuEdit"),
                true,
                // Without these items macOS ignores their keys in text fields.
                &[
                    &PredefinedMenuItem::undo(app, Some(t("menuUndo")))?,
                    &PredefinedMenuItem::redo(app, Some(t("menuRedo")))?,
                    &separator()?,
                    &PredefinedMenuItem::cut(app, Some(t("menuCut")))?,
                    &PredefinedMenuItem::copy(app, Some(t("menuCopy")))?,
                    &PredefinedMenuItem::paste(app, Some(t("menuPaste")))?,
                    &PredefinedMenuItem::select_all(app, Some(t("menuSelectAll")))?,
                ],
            )?,
            &playback,
            #[cfg(target_os = "macos")]
            &Submenu::with_items(
                app,
                t("menuWindow"),
                true,
                &[
                    &PredefinedMenuItem::minimize(app, Some(t("menuMinimize")))?,
                    &PredefinedMenuItem::maximize(app, Some(t("menuZoom")))?,
                    &PredefinedMenuItem::fullscreen(app, Some(t("menuFullScreen")))?,
                ],
            )?,
            &Submenu::with_id_and_items(
                app,
                HELP_SUBMENU_ID,
                t("menuHelp"),
                true,
                &[
                    &item("update", t("menuUpdate"), None)?,
                    &separator()?,
                    &item("guide", t("menuGuide"), None)?,
                    &item("releases", t("menuReleases"), None)?,
                    &item("issue", t("menuIssue"), None)?,
                    #[cfg(not(target_os = "macos"))]
                    &separator()?,
                    #[cfg(not(target_os = "macos"))]
                    &about,
                ],
            )?,
        ],
    )?;
    app.set_menu(menu)?;
    Ok(())
}

pub fn choose(app: &AppHandle, event: MenuEvent) {
    let page = match event.id().as_ref() {
        "quit" => return app.exit(0),
        "guide" => match language::current() {
            "it" => "/blob/main/README.it.md",
            _ => "/blob/main/README.md",
        },
        "releases" => "/releases",
        "issue" => "/issues/new",
        id => {
            // The window may be gone.
            let _ = app.emit("menu", id);
            return;
        }
    };
    // Without a browser there is nothing else to try.
    let _ = app
        .opener()
        .open_url(format!("{REPOSITORY}{page}"), None::<&str>);
}

#[tauri::command]
pub fn enable_playback_menu(on: bool, app: AppHandle) -> Result<(), String> {
    match playback_menu(&app) {
        Some(menu) => menu.set_enabled(on).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

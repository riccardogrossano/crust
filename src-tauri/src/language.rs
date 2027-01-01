//! The texts of the app, from the files in `locales`, which the page uses too. The language is the
//! one chosen in the settings or, by default, that of the computer; English if we do not have it.

use std::{
    collections::HashMap,
    fs,
    io::ErrorKind,
    path::PathBuf,
    sync::{
        LazyLock,
        atomic::{AtomicUsize, Ordering},
    },
};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::menu;

type Texts = HashMap<String, String>;

const LANGUAGES: [(&str, &str); 5] = [
    ("it", include_str!("../../locales/it.json")),
    ("en", include_str!("../../locales/en.json")),
    ("es", include_str!("../../locales/es.json")),
    ("fr", include_str!("../../locales/fr.json")),
    ("de", include_str!("../../locales/de.json")),
];

static TEXTS: LazyLock<Vec<Texts>> = LazyLock::new(|| {
    LANGUAGES
        .iter()
        .map(|(_, json)| serde_json::from_str(json).expect("checked by the tests"))
        .collect()
});

/// Position in `LANGUAGES`. English until `load` runs, as in the tests.
static CURRENT: AtomicUsize = AtomicUsize::new(1);

fn position(language: &str) -> Option<usize> {
    LANGUAGES.iter().position(|(code, _)| *code == language)
}

pub fn current() -> &'static str {
    LANGUAGES[CURRENT.load(Ordering::Relaxed)].0
}

/// The text with that key.
pub fn t(key: &'static str) -> &'static str {
    TEXTS[CURRENT.load(Ordering::Relaxed)]
        .get(key)
        .map_or(key, String::as_str)
}

#[derive(Serialize)]
pub struct Language {
    current: &'static str,
    /// None to follow the computer.
    choice: Option<String>,
}

/// The language of a locale such as `it-IT`.
fn code(locale: &str) -> &str {
    locale.split(['-', '_']).next().unwrap_or_default()
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("language"))
}

fn choice(app: &AppHandle) -> Option<String> {
    let choice = fs::read_to_string(file(app).ok()?).ok()?;
    position(&choice).is_some().then_some(choice)
}

/// Must run before any text is shown.
pub fn load(app: &AppHandle) {
    let locale = choice(app).or_else(sys_locale::get_locale);
    let language = position(code(&locale.unwrap_or_default()));
    CURRENT.store(language.unwrap_or(1), Ordering::Relaxed);
}

#[tauri::command]
pub fn language(app: AppHandle) -> Language {
    Language {
        current: current(),
        choice: choice(&app),
    }
}

#[tauri::command]
pub fn set_language(choice: Option<String>, app: AppHandle) -> Result<Language, String> {
    let file = file(&app)?;
    let saved = match &choice {
        Some(choice) => fs::create_dir_all(file.parent().unwrap_or(&file))
            .and_then(|()| fs::write(&file, choice)),
        None => fs::remove_file(&file).or_else(|e| match e.kind() {
            ErrorKind::NotFound => Ok(()),
            _ => Err(e),
        }),
    };
    saved.map_err(|e| {
        let message = t("languageNotSaved");
        format!("{message}: {e}")
    })?;
    #[cfg(target_os = "macos")]
    tell_macos(choice.as_deref());
    load(&app);
    menu::create(&app).map_err(|e| e.to_string())?;
    Ok(language(app))
}

/// For the texts macOS adds itself. It reads this when the app starts.
#[cfg(target_os = "macos")]
fn tell_macos(choice: Option<&str>) {
    use objc2_foundation::{NSArray, NSString, NSUserDefaults};

    let defaults = NSUserDefaults::standardUserDefaults();
    let key = NSString::from_str("AppleLanguages");
    match choice {
        Some(choice) => {
            let languages = NSArray::from_retained_slice(&[NSString::from_str(choice)]);
            // SAFETY: a list of strings is what this setting holds.
            unsafe { defaults.setObject_forKey(Some(&languages), &key) };
        }
        None => defaults.removeObjectForKey(&key),
    }
}

#[cfg(test)]
mod tests;

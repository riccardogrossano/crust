use std::{collections::BTreeSet, path::Path};

use super::*;

#[test]
fn reads_the_language_of_a_locale() {
    assert_eq!(code("it-IT"), "it");
    assert_eq!(code("de_AT"), "de");
    assert_eq!(code("en-IT"), "en");
    assert_eq!(position(code("ja-JP")), None);
    assert_eq!(position(code("")), None);
}

#[test]
fn is_in_english_until_loaded() {
    assert_eq!(current(), "en");
    assert_eq!(t("pause"), "Pause");
}

/// The names in braces, which the page replaces.
fn values(text: &str) -> BTreeSet<&str> {
    text.split('{')
        .skip(1)
        .filter_map(|rest| Some(rest.split_once('}')?.0))
        .collect()
}

#[test]
fn every_language_has_the_same_texts() {
    let english = &TEXTS[1];
    for ((code, _), other) in LANGUAGES.iter().zip(TEXTS.iter()) {
        let keys = |texts: &Texts| texts.keys().cloned().collect::<BTreeSet<_>>();
        assert_eq!(keys(other), keys(english), "{code}");
        for (key, text) in other {
            assert!(!text.is_empty(), "{code} {key}");
            assert_eq!(values(text), values(&english[key]), "{code} {key}");
        }
    }
}

/// The compiler checks the keys in the page, not the ones here.
#[test]
fn every_text_used_here_exists() {
    let english = &TEXTS[1];
    let sources = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut found = 0;
    for file in fs::read_dir(sources).unwrap() {
        let path = file.unwrap().path();
        if path.is_dir() {
            continue;
        }
        let source = fs::read_to_string(path).unwrap();
        for (i, _) in source.match_indices("t(\"") {
            if source[..i].ends_with(|c: char| c.is_alphanumeric() || c == '_') {
                continue;
            }
            let key = source[i + 3..].split('"').next().unwrap();
            assert!(english.contains_key(key), "{key}");
            found += 1;
        }
    }
    assert!(found > 40);
}

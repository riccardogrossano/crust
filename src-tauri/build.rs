fn main() {
    // Written by scripts/licenses.mjs when the app is packaged. Tauri wants it for every build.
    let licenses = std::path::Path::new("licenses.txt");
    if !licenses.exists() {
        std::fs::write(licenses, "").expect("cannot create licenses.txt");
    }
    tauri_build::build()
}

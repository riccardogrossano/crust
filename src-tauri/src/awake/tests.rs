use super::*;

/// Whether this thread had asked Windows not to sleep. Asking also cancels the request.
#[cfg(windows)]
fn prevents_sleep() -> bool {
    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };
    // SAFETY: it only takes flags.
    unsafe { SetThreadExecutionState(ES_CONTINUOUS) & ES_SYSTEM_REQUIRED != 0 }
}

/// Whether macOS lists this process among those that prevent sleep.
#[cfg(target_os = "macos")]
fn prevents_sleep() -> bool {
    let output = std::process::Command::new("pmset")
        .args(["-g", "assertions"])
        .output()
        .unwrap();
    let process = format!("pid {}(", std::process::id());
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .any(|line| line.contains(&process) && line.contains("PreventUserIdleSystemSleep"))
}

#[test]
fn keeps_the_computer_awake_only_while_casting() {
    let awake = Awake::default();
    assert!(!prevents_sleep());
    awake.set(true);
    awake.set(true);
    assert!(prevents_sleep());
    awake.set(false);
    assert!(!prevents_sleep());
}

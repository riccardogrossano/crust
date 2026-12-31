use super::*;

/// Whether macOS lists this process among those that prevent sleep.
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
fn keeps_the_mac_awake_only_while_casting() {
    let awake = Awake::default();
    assert!(!prevents_sleep());
    awake.set(true);
    awake.set(true);
    assert!(prevents_sleep());
    awake.set(false);
    assert!(!prevents_sleep());
}

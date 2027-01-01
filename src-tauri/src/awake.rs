//! Keeps the computer awake while a TV downloads from it. The screen can still turn off and lock.

use std::sync::Mutex;

#[derive(Default)]
pub struct Awake(Mutex<Option<Activity>>);

impl Awake {
    pub fn set(&self, on: bool) {
        let mut activity = self.0.lock().unwrap();
        if !on {
            activity.take();
        } else if activity.is_none() {
            *activity = Some(Activity::start());
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use objc2::{rc::Retained, runtime::ProtocolObject};
    use objc2_foundation::{NSActivityOptions, NSObjectProtocol, NSProcessInfo, NSString};

    pub struct Activity(Retained<ProtocolObject<dyn NSObjectProtocol>>);

    // SAFETY: the token is only stored and given back, and NSProcessInfo is thread-safe.
    unsafe impl Send for Activity {}

    impl Activity {
        /// Also keeps macOS from slowing the app down when its window is not visible.
        pub fn start() -> Self {
            let reason = NSString::from_str(crate::language::t("casting"));
            let options = NSActivityOptions::UserInitiated;
            Self(NSProcessInfo::processInfo().beginActivityWithOptions_reason(options, &reason))
        }
    }

    impl Drop for Activity {
        fn drop(&mut self) {
            // SAFETY: the token comes from `beginActivityWithOptions_reason`.
            unsafe { NSProcessInfo::processInfo().endActivity(&self.0) };
        }
    }
}

#[cfg(windows)]
mod platform {
    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };

    /// Windows ties the request to the thread: `keep_awake` always runs on the main one.
    pub struct Activity;

    impl Activity {
        pub fn start() -> Self {
            // SAFETY: it only takes flags.
            unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
            Self
        }
    }

    impl Drop for Activity {
        fn drop(&mut self) {
            // SAFETY: it only takes flags.
            unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::process::{Child, Command, Stdio};

    // shortcut: does nothing without systemd; ask the desktop over D-Bus if someone needs it
    pub struct Activity(Option<Child>);

    impl Activity {
        pub fn start() -> Self {
            // `cat` ends when its input closes, so the block never outlives Crust, even after a crash.
            let child = Command::new("systemd-inhibit")
                .args(["--what=sleep:idle", "--who=Crust"])
                .args([&format!("--why={}", crate::language::t("casting")), "cat"])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .spawn();
            Self(child.ok())
        }
    }

    impl Drop for Activity {
        fn drop(&mut self) {
            if let Some(child) = &mut self.0 {
                // Also closes its input.
                let _ = child.wait();
            }
        }
    }
}

use platform::Activity;

#[cfg(all(test, any(target_os = "macos", windows)))]
mod tests;

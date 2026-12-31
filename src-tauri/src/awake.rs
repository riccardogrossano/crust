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
            let reason = NSString::from_str("Trasmissione alla TV");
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

// shortcut: does nothing outside macOS; add the Windows and Linux calls when Crust runs there
#[cfg(not(target_os = "macos"))]
mod platform {
    pub struct Activity;

    impl Activity {
        pub fn start() -> Self {
            Self
        }
    }
}

use platform::Activity;

#[cfg(all(test, target_os = "macos"))]
mod tests;

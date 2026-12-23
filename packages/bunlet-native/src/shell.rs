//! Shell API for Bunlet
//!
//! Provides cross-platform shell operations like opening URLs,
//! files, and showing items in folder.

use napi::bindgen_prelude::*;
use napi_derive::napi;

#[cfg(target_os = "linux")]
use std::path::Path;
use std::process::Command;

/// URL schemes `shell_open_external` will hand to the OS.
const ALLOWED_URL_SCHEMES: [&str; 3] = ["http", "https", "mailto"];

/// Check that `url` is something we are willing to pass to the system URL
/// handler: an http, https or mailto URL with no whitespace or control
/// characters. Anything else (file:, custom protocol handlers, bare paths,
/// option-like strings) is refused.
fn validate_external_url(url: &str) -> std::result::Result<(), String> {
    if url.is_empty() {
        return Err("URL is empty".to_string());
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL must not contain whitespace or control characters".to_string());
    }
    let scheme = match url.split_once(':') {
        Some((scheme, _)) => scheme,
        None => return Err("URL has no scheme".to_string()),
    };
    let scheme_ok = !scheme.is_empty()
        && scheme.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '-' || c == '.');
    if !scheme_ok {
        return Err("URL has an invalid scheme".to_string());
    }
    let scheme = scheme.to_ascii_lowercase();
    if !ALLOWED_URL_SCHEMES.contains(&scheme.as_str()) {
        return Err(format!(
            "URL scheme '{}' is not allowed (allowed: http, https, mailto)",
            scheme
        ));
    }
    if (scheme == "http" || scheme == "https") && !url[scheme.len() + 1..].starts_with("//") {
        return Err("http(s) URL must include a host".to_string());
    }
    Ok(())
}

/// Open a URL in the default browser
#[napi]
pub async fn shell_open_external(url: String) -> Result<()> {
    validate_external_url(&url).map_err(|e| Error::new(Status::InvalidArg, e))?;
    open_url(&url).map_err(|e| Error::new(Status::GenericFailure, e))
}

/// Open a file or directory with the default application
#[napi]
pub async fn shell_open_path(path: String) -> Result<String> {
    open_path(&path).map_err(|e| Error::new(Status::GenericFailure, e))?;
    Ok(String::new())
}

/// Show an item in the file manager (Finder/Explorer/Files)
#[napi]
pub fn shell_show_item_in_folder(full_path: String) -> Result<()> {
    show_in_folder(&full_path).map_err(|e| Error::new(Status::GenericFailure, e))
}

/// Move an item to the trash
#[napi]
pub async fn shell_trash_item(path: String) -> Result<()> {
    trash_file(&path).map_err(|e| Error::new(Status::GenericFailure, e))
}

/// Play the system beep sound
#[napi]
pub fn shell_beep() {
    beep();
}

// Platform-specific implementations

#[cfg(target_os = "macos")]
fn open_url(url: &str) -> std::result::Result<(), String> {
    Command::new("open")
        .arg(url)
        .spawn()
        .map_err(|e| format!("Failed to open URL: {}", e))?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn open_url(url: &str) -> std::result::Result<(), String> {
    Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map_err(|e| format!("Failed to open URL: {}", e))?;
    Ok(())
}

/// Hand `target` to the Windows shell with the "open" verb. Calls
/// ShellExecuteW directly so the string is never parsed by cmd.exe.
#[cfg(target_os = "windows")]
fn shell_execute_open(target: &str) -> std::result::Result<(), String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let wide: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: `wide` is NUL-terminated and outlives the call; the other
    // string arguments are static or null.
    let result = unsafe {
        ShellExecuteW(
            HWND(0),
            w!("open"),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    // Per the ShellExecute contract, values above 32 mean success.
    if result.0 > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecuteW failed with code {}", result.0))
    }
}

#[cfg(target_os = "windows")]
fn open_url(url: &str) -> std::result::Result<(), String> {
    shell_execute_open(url).map_err(|e| format!("Failed to open URL: {}", e))
}

#[cfg(target_os = "macos")]
fn open_path(path: &str) -> std::result::Result<(), String> {
    Command::new("open")
        .arg(path)
        .spawn()
        .map_err(|e| format!("Failed to open path: {}", e))?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn open_path(path: &str) -> std::result::Result<(), String> {
    Command::new("xdg-open")
        .arg(path)
        .spawn()
        .map_err(|e| format!("Failed to open path: {}", e))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn open_path(path: &str) -> std::result::Result<(), String> {
    shell_execute_open(path).map_err(|e| format!("Failed to open path: {}", e))
}

#[cfg(target_os = "macos")]
fn show_in_folder(path: &str) -> std::result::Result<(), String> {
    Command::new("open")
        .args(["-R", path])
        .spawn()
        .map_err(|e| format!("Failed to show in folder: {}", e))?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn show_in_folder(path: &str) -> std::result::Result<(), String> {
    // Try to use dbus to select the file in the file manager
    let parent = Path::new(path)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string());

    // First try nautilus with file selection
    let result = Command::new("nautilus")
        .args(["--select", path])
        .spawn();

    if result.is_ok() {
        return Ok(());
    }

    // Fall back to just opening the parent directory
    Command::new("xdg-open")
        .arg(&parent)
        .spawn()
        .map_err(|e| format!("Failed to show in folder: {}", e))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn show_in_folder(path: &str) -> std::result::Result<(), String> {
    Command::new("explorer")
        .args(["/select,", path])
        .spawn()
        .map_err(|e| format!("Failed to show in folder: {}", e))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn trash_file(path: &str) -> std::result::Result<(), String> {
    // Use AppleScript to move to trash (preserves undo)
    Command::new("osascript")
        .args([
            "-e",
            &format!(
                "tell application \"Finder\" to delete POSIX file \"{}\"",
                path.replace('\"', "\\\"")
            ),
        ])
        .output()
        .map_err(|e| format!("Failed to trash file: {}", e))?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn trash_file(path: &str) -> std::result::Result<(), String> {
    // Try gio trash first (GNOME)
    let result = Command::new("gio")
        .args(["trash", path])
        .output();

    if result.is_ok() {
        return Ok(());
    }

    // Fall back to trash-cli
    let result = Command::new("trash-put")
        .arg(path)
        .output();

    if result.is_ok() {
        return Ok(());
    }

    // Last resort: kioclient (KDE)
    Command::new("kioclient")
        .args(["move", path, "trash:/"])
        .output()
        .map_err(|e| format!("Failed to trash file: {}", e))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn trash_file(path: &str) -> std::result::Result<(), String> {
    // Use PowerShell to move to recycle bin
    Command::new("powershell")
        .args([
            "-Command",
            &format!(
                "$shell = New-Object -ComObject Shell.Application; $shell.NameSpace(0).ParseName('{}').InvokeVerb('delete')",
                path.replace('\'', "''")
            ),
        ])
        .output()
        .map_err(|e| format!("Failed to trash file: {}", e))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn beep() {
    // Use NSBeep via command
    let _ = Command::new("osascript")
        .args(["-e", "beep"])
        .output();
}

#[cfg(target_os = "linux")]
fn beep() {
    // Try paplay first, then fall back to printf
    let result = Command::new("paplay")
        .arg("/usr/share/sounds/freedesktop/stereo/bell.oga")
        .output();

    if result.is_err() {
        // Fall back to terminal bell
        print!("\x07");
    }
}

#[cfg(target_os = "windows")]
fn beep() {
    // Use Windows MessageBeep
    let _ = Command::new("cmd")
        .args(["/c", "echo \x07"])
        .output();
}

#[cfg(test)]
mod tests {
    use super::validate_external_url;

    #[test]
    fn allows_http_https_mailto() {
        for url in [
            "https://example.com",
            "http://localhost:3000/path?q=1#frag",
            "HTTPS://EXAMPLE.COM",
            "mailto:someone@example.com",
            // Shell metacharacters are legal in URLs and harmless now that no
            // shell parses the string.
            "https://example.com/?a=1&b=2|3^4",
        ] {
            assert!(validate_external_url(url).is_ok(), "{url} should be allowed");
        }
    }

    #[test]
    fn refuses_other_schemes_and_malformed_input() {
        for url in [
            "",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ms-settings:",
            "example.com",
            "C:\\Windows\\System32",
            "/usr/bin/env",
            "-n",
            "https:example.com",
            "https://example.com/ a",
            "https://example.com/\r\nfoo",
            "1http://example.com",
        ] {
            assert!(validate_external_url(url).is_err(), "{url:?} should be refused");
        }
    }
}

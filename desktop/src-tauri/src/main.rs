// Desktop shell for the Luogu Markdown editor.
//
// There is deliberately almost nothing here. The application *is* the single-file
// editor (desktop/dist/index.html, a copy of the released LuoguMarkdownEditor.html);
// this process only opens a window around it and lends it native file access.
// Keeping the shell this thin is what stops the desktop build from drifting away
// from the web build.

// Hide the console window that Windows would otherwise attach to a GUI binary.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use tauri_plugin_fs::FsExt;

const OPEN_FILES_EVENT: &str = "luogu-open-files";

/// Paths opened through the OS file association, waiting for the frontend to
/// drain them. Startup can happen before the webview's JS listener exists, so
/// queueing is the durable path; the event is only a wake-up notification.
struct OpenedFiles(Mutex<Vec<String>>);

/// Turn one OS argument into a file path. File-association handlers may pass
/// plain paths or `file://` URLs; ordinary flags are ignored.
fn path_from_arg(arg: &str) -> Option<PathBuf> {
    if arg.starts_with('-') {
        return None;
    }
    if arg.contains("://") {
        if let Ok(url) = tauri::Url::parse(arg) {
            if let Ok(path) = url.to_file_path() {
                return Some(path);
            }
        }
        // Not a file URL (or a Windows path that merely looks like one): let
        // the normal path check below decide whether it exists.
    }
    Some(PathBuf::from(arg))
}

fn files_from_args<I>(args: I) -> Vec<PathBuf>
where
    I: IntoIterator<Item = String>,
{
    args.into_iter()
        .filter_map(|arg| path_from_arg(&arg))
        .filter(|path| path.is_file())
        .collect()
}

/// Grant fs access to the file, queue it for the webview, and notify the UI.
/// persisted-scope saves this runtime grant and restores it on the next launch;
/// callers still grant it explicitly for each OS-opened file.
fn enqueue_opened_files(app: &tauri::AppHandle, files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    let fs_scope = app.fs_scope();
    let allowed: Vec<String> = files
        .into_iter()
        .filter_map(|file| {
            if !file.is_file() {
                return None;
            }
            let path = file.to_str()?.to_string();
            let _ = fs_scope.allow_file(&file);
            Some(path)
        })
        .collect();
    if allowed.is_empty() {
        return;
    }

    {
        let state = app.state::<OpenedFiles>();
        let mut queue = match state.0.lock() {
            Ok(queue) => queue,
            Err(_) => return,
        };
        queue.extend(allowed);
    }
    let _ = app.emit(OPEN_FILES_EVENT, ());
}

fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focus();
    }
}

/// Directory the executable lives in, if it can be determined.
fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(|p| p.to_path_buf())
}

/// Portable mode is opted into by dropping a marker file next to the executable.
///
/// A portable build must keep everything it writes inside its own folder — that is
/// the whole point of carrying it on a USB stick. The webview would otherwise put
/// localStorage (where drafts live) under the user profile, so the editor would
/// silently "lose" its documents when the stick moved to another machine.
fn portable_data_dir() -> Option<PathBuf> {
    let dir = exe_dir()?;
    // Either an explicit marker, or an already-present data folder from a previous run.
    let marker = dir.join("portable.txt");
    let data = dir.join("data");
    if marker.exists() || data.is_dir() {
        std::fs::create_dir_all(&data).ok()?;
        Some(data)
    } else {
        None
    }
}

fn main() {
    if let Some(data) = portable_data_dir() {
        // Must be set before the webview is created, hence before Builder::run.
        // WebView2 (Windows) reads this env var; the others follow WEBKIT/XDG.
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &data);
        std::env::set_var("XDG_DATA_HOME", data.join("xdg-data"));
        std::env::set_var("XDG_CONFIG_HOME", data.join("xdg-config"));
        std::env::set_var("XDG_CACHE_HOME", data.join("xdg-cache"));
        std::env::set_var("LUOGU_PORTABLE", "1");
    }

    tauri::Builder::default()
        .manage(OpenedFiles(Mutex::new(Vec::new())))
        // Must be registered first: a second launch has to forward its argv to
        // the existing instance before anything else tries to create a window.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // argv includes the second process's executable path, just like
            // std::env::args(); skip it and only queue real file arguments.
            let files = files_from_args(argv.into_iter().skip(1));
            enqueue_opened_files(app, files);
            focus_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // persisted-scope must follow fs: it saves/restores fs and asset scopes.
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![is_portable, take_opened_files])
        .setup(|app| {
            // Windows/Linux file associations arrive as command-line arguments.
            let files = files_from_args(std::env::args().skip(1));
            enqueue_opened_files(app.handle(), files);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running the editor window")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                let files = urls
                    .into_iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .collect();
                enqueue_opened_files(app, files);
                focus_main_window(app);
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (app, event);
            }
        });
}

/// Lets the UI show whether it is running from a portable copy.
#[tauri::command]
fn is_portable() -> bool {
    std::env::var("LUOGU_PORTABLE").is_ok()
}

/// Drain the file paths delivered by the OS file association. Called by the
/// frontend once at startup and again after each `luogu-open-files` event.
#[tauri::command]
fn take_opened_files(state: tauri::State<'_, OpenedFiles>) -> Vec<String> {
    match state.0.lock() {
        Ok(mut queue) => std::mem::take(&mut *queue),
        Err(_) => Vec::new(),
    }
}

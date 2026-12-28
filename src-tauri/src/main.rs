#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop;

use std::{sync::Arc, thread};

use desktop::{Desktop, InputState, Mode, Picture, Surroundings};
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder,
    ipc::{InvokeBody, Request},
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};

/// Phải khớp với WINDOW trong src/app/cat.ts
const CAT_WINDOW: (f64, f64) = (440.0, 400.0);

#[cfg(target_os = "macos")]
const PAUSE_LABEL: &str = "Bật / tạm dừng (⌃⌥M)";
#[cfg(not(target_os = "macos"))]
const PAUSE_LABEL: &str = "Bật / tạm dừng (Ctrl+Alt+M)";

type Shared<'a> = State<'a, Arc<Desktop>>;
type Reply<T> = Result<T, String>;

// `async` để chạy ngoài luồng giao diện: lệnh `frame` được gọi mỗi khung hình
#[tauri::command(async)]
fn frame(desktop: Shared, x: i32, y: i32) -> Reply<InputState> {
    desktop.frame(x, y).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn set_picture(desktop: Shared, request: Request) -> Reply<()> {
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default();
    let picture: Picture = serde_json::from_str(header("x-picture")).map_err(|e| e.to_string())?;
    let InvokeBody::Raw(rgba) = request.body() else { return Err("Cần dữ liệu nhị phân".into()) };
    desktop.set_picture(header("x-id"), picture, rgba).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn move_yarn(desktop: Shared, x: i32, y: i32, visible: bool) -> Reply<()> {
    desktop.move_yarn(x, y, visible).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn set_mode(desktop: Shared, mode: Mode) -> Reply<()> {
    desktop.set_mode(mode).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn surroundings(desktop: Shared) -> Reply<Surroundings> {
    desktop.surroundings().map_err(|e| e.to_string())
}

fn main() {
    #[cfg(windows)]
    if Desktop::run_as_guard() {
        return;
    }
    let desktop = match Desktop::open() {
        Ok(desktop) => Arc::new(desktop),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    };

    let shared = desktop.clone();
    tauri::Builder::default()
        .manage(desktop.clone())
        .invoke_handler(tauri::generate_handler![frame, set_picture, move_yarn, set_mode, surroundings])
        .setup(move |app| {
            // Chỉ sống trên thanh menu, không chiếm chỗ trên Dock
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            build_cat_window(app.handle(), &desktop)?;
            build_tray(app.handle())?;
            if std::env::args().any(|arg| arg == "--settings") {
                open_settings(app.handle())?;
            }
            let handle = app.handle().clone();
            thread::spawn(move || {
                let toggle = handle.clone();
                let hotkey = move || drop(toggle.emit("menu", "pause"));
                if let Err(error) = desktop.listen(hotkey) {
                    eprintln!("Không theo dõi được chuột nữa: {error}");
                    handle.exit(1);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("không khởi động được Tauri")
        .run(move |_, event| match event {
            // Đóng cửa sổ cài đặt thì con vật vẫn ở lại
            tauri::RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            tauri::RunEvent::Exit => shared.close(),
            _ => {}
        });
}

fn build_cat_window(app: &AppHandle, desktop: &Arc<Desktop>) -> Result<(), Box<dyn std::error::Error>> {
    let window = WebviewWindowBuilder::new(app, "cat", WebviewUrl::App("index.html".into()))
        .title("miu-cat")
        .inner_size(CAT_WINDOW.0, CAT_WINDOW.1)
        .position(-2000.0, -2000.0)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .build()?;
    desktop.adopt_cat(&window).map_err(|error| -> Box<dyn std::error::Error> { error })
}

fn build_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("pause", PAUSE_LABEL)?,
            &item("mute", "Bật / tắt tiếng")?,
            &item("yarn", "Gọi cuộn len tới đây")?,
            &PredefinedMenuItem::separator(app)?,
            &item("settings", "Cài đặt…")?,
            &item("quit", "Thoát")?,
        ],
    )?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().ok_or("Thiếu biểu tượng")?.clone())
        .tooltip("Miu Cursor")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => app.exit(0),
            "settings" => {
                if let Err(error) = open_settings(app) {
                    eprintln!("Không mở được cài đặt: {error}");
                }
            }
            id => drop(app.emit("menu", id)),
        })
        .build(app)?;
    Ok(())
}

fn open_settings(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("settings") {
        return window.set_focus();
    }
    WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into()))
        .title("Cài đặt Miu Cursor")
        .inner_size(520.0, 760.0)
        .min_inner_size(420.0, 480.0)
        .build()?;
    Ok(())
}

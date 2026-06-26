use tauri::Manager;

#[tauri::command]
fn greet(name: &str) -> String {
  format!("你好, {}! AI 编程助手已就绪。", name)
}

#[tauri::command]
fn get_app_version() -> String {
  env!("CARGO_PKG_VERSION").to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_shell::init())
    .plugin(tauri_plugin_notification::init())
    .invoke_handler(tauri::generate_handler![greet, get_app_version])
    .run(tauri::generate_context!())
    .expect("启动 AI 编程助手失败");
}

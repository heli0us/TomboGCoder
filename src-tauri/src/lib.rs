mod compensation;
mod file_assoc;
mod geometry;
mod macro_engine;
mod models;
mod parser;
mod simulator;
mod syntax_check;

use encoding_rs::{SHIFT_JIS, UTF_8};
use models::{FileReadResult, NcParseRequest, ParseResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent};

/// ウィンドウ位置・サイズ・最大化状態の永続化構造体
#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedWindowState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

/// Rust 起動時に参照するランタイム設定（単一インスタンス制御など）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeSettings {
    #[serde(default = "default_single_instance")]
    single_instance: bool,
}

fn default_single_instance() -> bool {
    true
}

impl Default for RuntimeSettings {
    fn default() -> Self {
        Self {
            single_instance: true,
        }
    }
}

/// Builder 初期化前でも参照できるよう、OS 標準の設定ディレクトリ配下の runtime-settings.json パスを解決
fn pre_init_runtime_settings_path() -> Option<PathBuf> {
    const IDENTIFIER: &str = "com.tombogcoder.app";
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(IDENTIFIER)
                .join("runtime-settings.json"),
        )
    }
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA")?;
        Some(
            PathBuf::from(appdata)
                .join(IDENTIFIER)
                .join("runtime-settings.json"),
        )
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
        Some(base.join(IDENTIFIER).join("runtime-settings.json"))
    }
}

fn runtime_settings_file_path(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(dir) = app.path().app_config_dir() {
        let _ = fs::create_dir_all(&dir);
        return Some(dir.join("runtime-settings.json"));
    }
    pre_init_runtime_settings_path()
}

fn load_runtime_settings(path: &Path) -> RuntimeSettings {
    fs::read_to_string(path)
        .ok()
        .and_then(|txt| serde_json::from_str::<RuntimeSettings>(&txt).ok())
        .unwrap_or_default()
}

fn save_runtime_settings(path: &Path, settings: &RuntimeSettings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("設定シリアライズエラー: {}", e))?;
    fs::write(path, json).map_err(|e| format!("設定書込エラー: {}", e))
}

fn window_state_file_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("window-state.json"))
}

fn load_window_state(path: &Path) -> Option<SavedWindowState> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str::<SavedWindowState>(&text).ok()
}

fn save_window_state(path: &Path, state: &SavedWindowState) {
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, json);
    }
}

/// 保存されたウィンドウ位置が現在の利用可能モニター群のいずれかと交差するか検証（画面外迷子防止）
fn is_position_visible_on_monitors(
    window: &tauri::WebviewWindow,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    let w_right = x.saturating_add(width as i32);
    let w_bottom = y.saturating_add(height as i32);
    monitors.iter().any(|m| {
        let pos = m.position();
        let size = m.size();
        let m_left = pos.x;
        let m_top = pos.y;
        let m_right = m_left.saturating_add(size.width as i32);
        let m_bottom = m_top.saturating_add(size.height as i32);
        // 少なくともタイトルバー領域（上端）がモニター内に収まっているか
        w_right > m_left + 80
            && x < m_right - 80
            && y >= m_top - 20
            && y < m_bottom - 60
            && w_bottom > m_top + 60
    })
}

/// 外部エディタ連動のファイル監視状態
#[derive(Default)]
struct WatchState {
    inner: Arc<Mutex<WatchTarget>>,
}

#[derive(Default)]
struct WatchTarget {
    path: Option<String>,
    last_modified: Option<SystemTime>,
    generation: u64,
}

/// 起動時のコマンドライン引数（ショートカットD&D・関連付けダブルクリック）または macOS Opened で渡されたファイルパス
#[derive(Default)]
struct PendingOpenFileState {
    path: Mutex<Option<String>>,
}

/// 起動時に待機中のファイルパスを取り出す（フロントエンド初期化完了後に1回呼ばれる）
#[tauri::command]
fn take_pending_open_file(state: State<'_, PendingOpenFileState>) -> Option<String> {
    state.path.lock().ok().and_then(|mut g| g.take())
}

/// 複数起動禁止（単一インスタンス）設定の現在値を取得する
#[tauri::command]
fn get_single_instance_enabled(app: AppHandle) -> bool {
    runtime_settings_file_path(&app)
        .map(|p| load_runtime_settings(&p).single_instance)
        .unwrap_or(true)
}

/// 複数起動禁止（単一インスタンス）設定を保存する（次回起動から反映）
#[tauri::command]
fn set_single_instance_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let path = runtime_settings_file_path(&app)
        .ok_or_else(|| "設定保存先ディレクトリを解決できませんでした。".to_string())?;
    let mut current = load_runtime_settings(&path);
    current.single_instance = enabled;
    save_runtime_settings(&path, &current)?;
    Ok(current.single_instance)
}

/// 現在のOS・拡張子ごとのファイル関連付け状態を取得する
#[tauri::command]
fn get_file_associations(extensions: Vec<String>) -> Result<file_assoc::FileAssociationStatus, String> {
    file_assoc::get_status(&extensions)
}

/// 指定した拡張子のファイル関連付けを登録・解除する（Windows HKCU・管理者権限不要）
#[tauri::command]
fn apply_file_associations(
    register: Vec<String>,
    unregister: Vec<String>,
) -> Result<file_assoc::FileAssociationStatus, String> {
    file_assoc::apply_associations(&register, &unregister)
}

/// NCプログラム解析コマンド（フロントエンドから invoke で呼び出し）
#[tauri::command]
fn parse_nc_program(request: NcParseRequest) -> Result<ParseResult, String> {
    Ok(simulator::simulate_nc(
        &request.source,
        &request.config,
        request.file_path.as_deref(),
    ))
}

/// バイト列から NC テキストと文字コードを自動判別する。
/// - UTF-8 BOM 付き → UTF-8
/// - 純粋 ASCII のみ（日本語等の非 ASCII バイト無し）→ `default_encoding`（既定 Shift-JIS）
/// - 非 ASCII を含み有効な UTF-8 → UTF-8
/// - それ以外で有効な Shift-JIS → Shift-JIS
fn decode_nc_bytes(bytes: &[u8], default_encoding: Option<&str>) -> (String, String) {
    let default_enc = match default_encoding {
        Some("UTF-8") => "UTF-8",
        _ => "Shift-JIS",
    };

    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        if let Ok(s) = std::str::from_utf8(bytes) {
            return (
                s.trim_start_matches('\u{feff}').to_string(),
                "UTF-8".to_string(),
            );
        }
    }

    if bytes.iter().all(|&b| b < 0x80) {
        let content = String::from_utf8_lossy(bytes).into_owned();
        return (content, default_enc.to_string());
    }

    if let Ok(s) = std::str::from_utf8(bytes) {
        (
            s.trim_start_matches('\u{feff}').to_string(),
            "UTF-8".to_string(),
        )
    } else {
        let (decoded, _, had_errors) = SHIFT_JIS.decode(bytes);
        if !had_errors {
            (decoded.into_owned(), "Shift-JIS".to_string())
        } else {
            let (fallback, _, _) = UTF_8.decode(bytes);
            (fallback.into_owned(), "UTF-8 (lossy)".to_string())
        }
    }
}

/// ローカルNCファイルをUTF-8 / Shift-JIS自動判別して読み込む
#[tauri::command]
fn read_text_file(
    path: String,
    default_encoding: Option<String>,
) -> Result<FileReadResult, String> {
    let bytes = fs::read(&path).map_err(|e| format!("ファイル読込エラー: {}", e))?;
    let (content, encoding) = decode_nc_bytes(&bytes, default_encoding.as_deref());

    let file_name = Path::new(&path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("untitled.nc")
        .to_string();

    Ok(FileReadResult {
        path,
        file_name,
        content,
        encoding,
    })
}

/// ローカルNCファイル・レポートファイルを保存する（Shift-JIS / UTF-8 対応）
#[tauri::command]
fn write_text_file(
    path: String,
    content: String,
    encoding: Option<String>,
    watch_state: State<'_, WatchState>,
) -> Result<(), String> {
    let bytes: Vec<u8> = match encoding.as_deref() {
        Some("Shift-JIS") => {
            let (encoded, _, _) = SHIFT_JIS.encode(&content);
            encoded.into_owned()
        }
        _ => content.as_bytes().to_vec(),
    };
    fs::write(&path, &bytes).map_err(|e| format!("ファイル保存エラー: {}", e))?;

    // 自己保存でファイル監視リロードが誤発火しないよう mtime を同期する
    if let Ok(mut guard) = watch_state.inner.lock() {
        if guard.path.as_deref() == Some(path.as_str()) {
            guard.last_modified = fs::metadata(&path).and_then(|m| m.modified()).ok();
        }
    }
    Ok(())
}

/// 分割出力用：一括書き出しエントリ
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchWriteFileEntry {
    file_name: String,
    content: String,
}

/// 指定フォルダへ複数テキストファイルを一括書き出しする（NC分割ツール用・Shift-JIS / UTF-8 対応）
#[tauri::command]
fn write_text_files_batch(
    dir_path: String,
    files: Vec<BatchWriteFileEntry>,
    encoding: Option<String>,
) -> Result<Vec<String>, String> {
    let base_dir = PathBuf::from(&dir_path);
    fs::create_dir_all(&base_dir).map_err(|e| format!("出力先フォルダの作成エラー: {}", e))?;

    let mut written_paths: Vec<String> = Vec::with_capacity(files.len());
    for entry in files {
        // パストラバーサル防止のため純粋なファイル名部分のみを採用
        let safe_name = Path::new(&entry.file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("不正なファイル名です: {}", entry.file_name))?;
        let target_path = base_dir.join(safe_name);
        let bytes: Vec<u8> = match encoding.as_deref() {
            Some("Shift-JIS") => {
                let (encoded, _, _) = SHIFT_JIS.encode(&entry.content);
                encoded.into_owned()
            }
            _ => entry.content.as_bytes().to_vec(),
        };
        fs::write(&target_path, &bytes)
            .map_err(|e| format!("ファイル保存エラー ({}): {}", safe_name, e))?;
        written_paths.push(target_path.to_string_lossy().to_string());
    }
    Ok(written_paths)
}

/// 指定フォルダ群から外部サブプログラムとして利用可能な O番号一覧（正規化済み "O1000" 等）を収集する
#[tauri::command]
fn scan_subprogram_numbers(dirs: Vec<String>) -> Result<Vec<String>, String> {
    let mut found: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();

    for dir_str in dirs {
        let dir = PathBuf::from(dir_str.trim());
        if !dir.is_dir() {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            // 1. ファイル名（拡張子なし）から O番号を抽出（例: O1234.nc, 1234.NC, O0100）
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                let s_trim = stem.trim();
                let digits = s_trim
                    .strip_prefix('O')
                    .or_else(|| s_trim.strip_prefix('o'))
                    .unwrap_or(s_trim);
                if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
                    if let Ok(num) = digits.parse::<u32>() {
                        found.insert(format!("O{}", num));
                    }
                }
            }
            // 2. ファイルサイズが小さいNCテキスト（2MB以下）は先頭付近の O番号宣言も確認
            if let Ok(meta) = entry.metadata() {
                if meta.len() <= 2 * 1024 * 1024 {
                    if let Ok(bytes) = fs::read(&path) {
                        let text = match std::str::from_utf8(&bytes) {
                            Ok(s) => s.to_string(),
                            Err(_) => SHIFT_JIS.decode(&bytes).0.into_owned(),
                        };
                        for line in text.lines() {
                            let t = line.trim();
                            if let Some(rest) = t.strip_prefix('O').or_else(|| t.strip_prefix('o')) {
                                let num_part: String = rest
                                    .chars()
                                    .take_while(|c| c.is_ascii_digit())
                                    .collect();
                                if !num_part.is_empty() {
                                    if let Ok(num) = num_part.parse::<u32>() {
                                        found.insert(format!("O{}", num));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(found.into_iter().collect())
}

/// 指定ファイルを OS のファイルマネージャ（Finder / エクスプローラー等）で選択表示する
#[tauri::command]
fn reveal_in_file_manager(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("ファイルが見つかりません: {}", path));
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Finder の起動に失敗しました: {}", e))?;
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        let arg = format!("/select,{}", target.to_string_lossy());
        std::process::Command::new("explorer")
            .arg(arg)
            .spawn()
            .map_err(|e| format!("エクスプローラーの起動に失敗しました: {}", e))?;
        Ok(())
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let dir = target.parent().unwrap_or(&target);
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("フォルダを開けませんでした: {}", e))?;
        Ok(())
    }
}

/// 外部エディタによるファイル変更監視を開始する
#[tauri::command]
fn start_watch_file(
    path: String,
    app: AppHandle,
    watch_state: State<'_, WatchState>,
) -> Result<(), String> {
    let mtime = fs::metadata(&path).and_then(|m| m.modified()).ok();
    let gen = {
        let mut guard = watch_state
            .inner
            .lock()
            .map_err(|_| "監視ロック取得に失敗しました".to_string())?;
        guard.generation += 1;
        guard.path = Some(path.clone());
        guard.last_modified = mtime;
        guard.generation
    };

    let shared = Arc::clone(&watch_state.inner);
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(450));
        let should_emit = {
            let Ok(mut guard) = shared.lock() else {
                break;
            };
            if guard.generation != gen || guard.path.as_deref() != Some(path.as_str()) {
                break;
            }
            if let Ok(meta) = fs::metadata(&path) {
                if let Ok(modified) = meta.modified() {
                    if guard.last_modified != Some(modified) {
                        guard.last_modified = Some(modified);
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            } else {
                false
            }
        };

        if should_emit {
            let _ = app.emit("nc-file-changed", path.clone());
        }
    });

    Ok(())
}

/// ファイル監視を停止する
#[tauri::command]
fn stop_watch_file(watch_state: State<'_, WatchState>) -> Result<(), String> {
    if let Ok(mut guard) = watch_state.inner.lock() {
        guard.generation += 1;
        guard.path = None;
        guard.last_modified = None;
    }
    Ok(())
}

/// 初回起動時用の実践的なFANUC 3軸サンプルNCプログラムを返す
#[tauri::command]
fn get_sample_nc() -> String {
    SAMPLE_NC.to_string()
}

/// Phase 2用：カスタムマクロB + サブプログラム(M98/M99, G65) のデモNCプログラムを返す
#[tauri::command]
fn get_macro_sample_nc() -> String {
    MACRO_SAMPLE_NC.to_string()
}

const SAMPLE_NC: &str = r#"%
O1001 (TOMBO PLATE DEMO - FANUC 3AXIS)
G90 G40 G49 G80 G17 G21

(--- T01: DIA=10.0 FLAT ENDMILL - OUTER CONTOUR WITH G41 ---)
T01 M06 (T01 DIA=10.0 FLAT ENDMILL)
G54 G00 X-20.0 Y-20.0
G43 Z50.0 H01 S6000 M03
Z5.0
G01 Z-6.0 F300.0
G41 D01 X0.0 Y0.0 F800.0 (CUTTER COMP STARTUP LEFT)
G01 X100.0 Y0.0
G03 X115.0 Y15.0 R15.0 (CORNER FILLET R15)
G01 X115.0 Y65.0
G03 X100.0 Y80.0 R15.0
G01 X20.0 Y80.0
G01 X0.0 Y60.0 (CHAMFER 20x20)
G01 X0.0 Y0.0
G40 G01 X-20.0 Y-20.0 (CUTTER COMP CANCEL)
G00 Z50.0

(--- T02: DIA=6.0 ENDMILL - INNER POCKET WITH G42 ---)
T02 M06 (T02 DIA=6.0 FINISH ENDMILL)
G54 G00 X55.0 Y40.0
G43 Z50.0 H02 S8500 M03
Z3.0
G01 Z-4.0 F250.0
G42 D02 X30.0 Y22.0 F650.0 (INNER POCKET G42)
G01 X30.0 Y58.0
G02 X38.0 Y66.0 R8.0
G01 X82.0 Y66.0
G02 X90.0 Y58.0 R8.0
G01 X90.0 Y22.0
G02 X82.0 Y14.0 R8.0
G01 X38.0 Y14.0
G02 X30.0 Y22.0 R8.0
G40 G01 X55.0 Y40.0
G00 Z50.0

(--- T03: DIA=8.0 DRILL - G83 PECK DRILLING CYCLE ---)
T03 M06 (T03 DIA=8.0 CARBIDE DRILL)
G54 G00 X18.0 Y18.0
G43 Z50.0 H03 S2800 M03
G98 G83 X18.0 Y18.0 Z-18.0 R3.0 Q5.0 F220.0
X98.0 Y18.0
X98.0 Y62.0
X18.0 Y62.0
G80
G00 Z80.0
M05
G91 G28 Z0.0
G90
M30
%"#;

const MACRO_SAMPLE_NC: &str = r#"%
O2001 (CUSTOM MACRO B + SUBPROGRAM DEMO)
G90 G40 G49 G80 G17 G21

(--- T01: DIA=10.0 STEP-DOWN SQUARE CONTOUR BY M98 L3 ---)
T01 M06 (T01 DIA=10.0 ENDMILL)
G54 G00 X-15.0 Y-15.0
G43 Z50.0 H01 S6500 M03
Z2.0
#100 = 0.0 (CURRENT Z DEPTH)
M98 P2100 L3 (3 PASSES STEP-DOWN)
G00 Z50.0

(--- T02: DIA=6.0 BOLT HOLE CIRCLE BY G65 CUSTOM MACRO B ---)
T02 M06 (T02 DIA=6.0 CARBIDE DRILL)
G54 G00 X50.0 Y50.0
G43 Z50.0 H02 S3200 M03
(X50 Y50 CENTER, R=32mm PCD, A=0 DEG START, B=8 HOLES, Z=-12mm)
G65 P2200 X50.0 Y50.0 R32.0 A0.0 B8.0 Z-12.0 F240.0
G00 Z80.0
M05
G91 G28 Z0.0
G90
M30

O2100 (SUBPROGRAM: STEP-DOWN CONTOUR WITH G41)
#100 = #100 - 3.0
G90 G00 X-15.0 Y-15.0
G01 Z#100 F300.0
G41 D01 X0.0 Y0.0 F850.0
G01 X100.0 Y0.0
G03 X100.0 Y100.0 R50.0
G01 X0.0 Y100.0
G01 X0.0 Y0.0
G40 G01 X-15.0 Y-15.0
M99

O2200 (MACRO: BOLT HOLE CIRCLE - #24=X #25=Y #18=R #1=START_ANG #2=HOLES #26=Z #9=F)
#101 = 0 (HOLE INDEX)
#102 = 360.0 / #2 (ANGLE STEP)
WHILE [#101 LT #2] DO 1
  #103 = #1 + #101 * #102
  #104 = #24 + #18 * COS[#103]
  #105 = #25 + #18 * SIN[#103]
  G98 G81 X#104 Y#105 Z#26 R3.0 F#9
  G80
  #101 = #101 + 1
END 1
M99
%"#;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_open_file = file_assoc::extract_startup_file_from_args();
    let runtime_settings = pre_init_runtime_settings_path()
        .map(|p| load_runtime_settings(&p))
        .unwrap_or_default();

    let mut builder = tauri::Builder::default()
        .manage(WatchState::default())
        .manage(PendingOpenFileState {
            path: Mutex::new(initial_open_file),
        });

    // 「複数起動を禁止する（単一インスタンス）」が有効なとき、2つ目の起動を既存ウィンドウへ集約
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if runtime_settings.single_instance {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            if let Some(path_str) = file_assoc::extract_file_from_args(&argv) {
                if let Ok(mut guard) = app.state::<PendingOpenFileState>().path.lock() {
                    *guard = Some(path_str.clone());
                }
                let _ = app.emit("open-file-request", path_str);
            }
        }));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                // Windows / Linux では OS 標準タイトルバーを外してカスタム一体型タイトルバーにする
                // （macOS は tauri.conf.json の titleBarStyle: Overlay でトラフィックライト付き一体型）
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = window.set_decorations(false);
                }

                // 前回のウィンドウサイズ・位置・最大化状態を復元
                let state_path = window_state_file_path(app.handle());
                let initial_state = state_path
                    .as_deref()
                    .and_then(load_window_state)
                    .filter(|s| s.width >= 640 && s.height >= 480);

                if let Some(ref s) = initial_state {
                    let _ = window.set_size(PhysicalSize::new(s.width, s.height));
                    if is_position_visible_on_monitors(&window, s.x, s.y, s.width, s.height) {
                        let _ = window.set_position(PhysicalPosition::new(s.x, s.y));
                    }
                    if s.maximized {
                        let _ = window.maximize();
                    }
                }

                // ウィンドウ移動・リサイズ・終了時に状態を自動保存（最小化時の異常座標は無視）
                if let Some(path) = state_path {
                    let current = Arc::new(Mutex::new(initial_state.unwrap_or(SavedWindowState {
                        x: 100,
                        y: 100,
                        width: 1440,
                        height: 900,
                        maximized: false,
                    })));
                    let win_clone = window.clone();
                    let state_clone = Arc::clone(&current);
                    window.on_window_event(move |event| match event {
                        WindowEvent::Moved(_)
                        | WindowEvent::Resized(_)
                        | WindowEvent::CloseRequested { .. } => {
                            if win_clone.is_minimized().unwrap_or(false) {
                                return;
                            }
                            let is_max = win_clone.is_maximized().unwrap_or(false);
                            if let Ok(mut guard) = state_clone.lock() {
                                guard.maximized = is_max;
                                if !is_max {
                                    if let Ok(pos) = win_clone.outer_position() {
                                        guard.x = pos.x;
                                        guard.y = pos.y;
                                    }
                                    if let Ok(size) = win_clone.inner_size() {
                                        if size.width >= 640 && size.height >= 480 {
                                            guard.width = size.width;
                                            guard.height = size.height;
                                        }
                                    }
                                }
                                save_window_state(&path, &guard);
                            }
                        }
                        _ => {}
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            parse_nc_program,
            read_text_file,
            write_text_file,
            write_text_files_batch,
            scan_subprogram_numbers,
            reveal_in_file_manager,
            start_watch_file,
            stop_watch_file,
            get_sample_nc,
            get_macro_sample_nc,
            take_pending_open_file,
            get_single_instance_enabled,
            set_single_instance_enabled,
            get_file_associations,
            apply_file_associations,
        ])
        .build(tauri::generate_context!())
        .expect("TomboGCoder の初期化中にエラーが発生しました");

    app.run(|_app_handle, _event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = _event {
            for url in urls {
                if let Ok(path_buf) = url.to_file_path() {
                    if path_buf.is_file() {
                        if let Some(path_str) = path_buf.to_str().map(|s| s.to_string()) {
                            if let Ok(mut guard) =
                                _app_handle.state::<PendingOpenFileState>().path.lock()
                            {
                                *guard = Some(path_str.clone());
                            }
                            let _ = _app_handle.emit("open-file-request", path_str);
                            break;
                        }
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CutterCompMode, DiagnosticSeverity, MachineConfig, MotionType};

    #[test]
    fn test_sample_nc_simulation_and_cycle_time() {
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(SAMPLE_NC, &cfg, None);

        assert!(!res.program_segments.is_empty());
        assert!(!res.compensated_segments.is_empty());
        assert_eq!(res.detected_tools, vec![1, 2, 3]);
        assert_eq!(res.detected_d_numbers, vec![1, 2]);
        assert!(res.cycle_time.total_time_sec > 15.0);
        assert_eq!(res.cycle_time.tool_changes, 3);
        assert!(res.bounding_box.valid);
        let errors: Vec<_> = res
            .diagnostics
            .iter()
            .filter(|d| d.severity == DiagnosticSeverity::Error)
            .collect();
        assert!(errors.is_empty(), "想定外のエラー: {:?}", errors);
    }

    #[test]
    fn test_cutter_comp_g41_square_offset() {
        let nc = r#"
G90 G17 G21
G00 X-10. Y-10. Z5.
G01 Z-5. F300.
G41 D01 X0. Y0. F500.
G01 X100. Y0.
G01 X100. Y100.
G01 X0. Y100.
G01 X0. Y0.
G40 G01 X-10. Y-10.
"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        let comp_lines: Vec<_> = res
            .compensated_segments
            .iter()
            .filter(|s| s.comp_mode == CutterCompMode::Left && s.motion_type == MotionType::Linear)
            .collect();
        assert!(comp_lines.len() >= 5);
        let first_edge = comp_lines[1];
        assert!((first_edge.start.y - 5.0).abs() < 1e-3, "start={:?}", first_edge.start);
        assert!((first_edge.end.x - 95.0).abs() < 1e-3, "end={:?}", first_edge.end);
        assert!((first_edge.end.y - 5.0).abs() < 1e-3, "end={:?}", first_edge.end);
    }

    #[test]
    fn test_cutter_comp_small_inner_arc_error() {
        let nc = r#"
G90 G17 G21
G00 X0. Y0. Z-2.
G41 D01 X10. Y0. F500.
G01 X20. Y0.
G03 X23. Y3. R3.
G01 X23. Y20.
G40 G01 X0. Y20.
"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        assert!(
            res.diagnostics
                .iter()
                .any(|d| d.code == "COMP_ARC_TOO_SMALL"),
            "内R不足エラーが検出されませんでした: {:?}",
            res.diagnostics
        );
    }

    #[test]
    fn test_macro_b_and_subprogram_demo() {
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(MACRO_SAMPLE_NC, &cfg, None);

        let errors: Vec<_> = res
            .diagnostics
            .iter()
            .filter(|d| d.severity == DiagnosticSeverity::Error)
            .collect();
        assert!(errors.is_empty(), "マクロ実行エラー: {:?}", errors);

        // #100 は M98 L3 で -3.0 × 3 = -9.0 になっているはず
        let var100 = res.macro_variables.iter().find(|v| v.number == 100);
        assert!(var100.is_some());
        assert!((var100.unwrap().value - (-9.0)).abs() < 1e-6);

        // G65 P2200 で B=8 穴分の G81 切削セグメントが展開されているはず
        let drilled_holes = res
            .program_segments
            .iter()
            .filter(|s| s.motion_type == MotionType::CannedFeed)
            .count();
        assert_eq!(drilled_holes, 8, "ボルトホール円の穴数が一致しません");

        // 最小Zは -12.0mm
        assert!((res.bounding_box.min.z - (-12.0)).abs() < 1e-3);
    }

    #[test]
    fn test_real_funuc_nc_file() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("FUNUC.nc");
        if !path.is_file() {
            return;
        }
        let content = fs::read_to_string(&path).expect("FUNUC.nc 読込失敗");
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(&content, &cfg, path.to_str());

        let errors: Vec<_> = res
            .diagnostics
            .iter()
            .filter(|d| d.severity == DiagnosticSeverity::Error)
            .collect();
        assert!(errors.is_empty(), "FUNUC.nc 解析エラー: {:?}", errors);

        // 工具 T1〜T8、径補正 D1〜D3、メイン O1000 とサブプロ O2000〜O3000 が検出され、
        // 呼び出し関係 program_sub_calls["O1000"] にもサブプロが紐づくこと
        assert_eq!(res.detected_tools, vec![1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(res.detected_d_numbers, vec![1, 2, 3]);
        assert!(res.detected_programs.contains(&"O1000".to_string()));
        assert!(res.detected_programs.contains(&"O2000".to_string()));
        assert!(res.detected_programs.contains(&"O3000".to_string()));
        let o1000_subs = res
            .program_sub_calls
            .get("O1000")
            .expect("O1000 のサブプロ呼び出し関係が記録されていること");
        assert!(o1000_subs.contains(&"O2000".to_string()));
        assert!(o1000_subs.contains(&"O3000".to_string()));
        assert!(res
            .compensated_segments
            .iter()
            .all(|s| s.caller_program_number == "O1000"));
        assert!(res.compensated_segments.len() > 300);
        assert!(
            res.bounding_box.min.x >= -150.0 && res.bounding_box.max.x <= 150.0,
            "X範囲異常: {:?}",
            res.bounding_box
        );
        assert!(
            (res.bounding_box.min.z - (-20.0)).abs() < 1e-2,
            "最小Z異常: {:?}",
            res.bounding_box
        );
    }

    #[test]
    fn test_multiple_independent_o_programs_in_one_file() {
        let nc = r#"%
O0001
G90 G00 X0. Y0. Z10.
G01 Z-2. F200.
X50. Y0.
G00 Z10.
M30
O0002
G90 G00 X100. Y0. Z10.
G01 Z-3. F200.
X150. Y50.
G00 Z10.
M30
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        assert_eq!(res.detected_programs, vec!["O1".to_string(), "O2".to_string()]);
        assert!(res.compensated_segments.iter().any(|s| s.program_number == "O1"));
        assert!(res.compensated_segments.iter().any(|s| s.program_number == "O2"));
    }

    #[test]
    fn test_subprogram_inherits_caller_main_program_number() {
        // 複数の独立メインプログラムが共通サブプロ O9000 を M98 呼び出しする場合、
        // それぞれのサブプロ展開セグメントは呼び出し元のメイン O 番号に紐づくこと
        let nc = r#"%
O1001
G90 G00 X0. Y0. Z10.
M98 P9000
M30
O1002
G90 G00 X100. Y0. Z10.
M98 P9000
M30
O9000
G91 G01 Z-5. F200.
X20.
Z5.
G90
M99
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        assert_eq!(
            res.detected_programs,
            vec![
                "O1001".to_string(),
                "O9000".to_string(),
                "O1002".to_string()
            ],
            "メイン O1001/O1002 とサブプロ O9000 のすべてがリストに出ること"
        );
        assert_eq!(
            res.program_sub_calls.get("O1001"),
            Some(&vec!["O9000".to_string()])
        );
        assert_eq!(
            res.program_sub_calls.get("O1002"),
            Some(&vec!["O9000".to_string()])
        );
        let o1001_sub_cuts = res
            .program_segments
            .iter()
            .filter(|s| {
                s.program_number == "O9000"
                    && s.caller_program_number == "O1001"
                    && s.motion_type == MotionType::Linear
            })
            .count();
        let o1002_sub_cuts = res
            .program_segments
            .iter()
            .filter(|s| {
                s.program_number == "O9000"
                    && s.caller_program_number == "O1002"
                    && s.motion_type == MotionType::Linear
            })
            .count();
        assert_eq!(o1001_sub_cuts, 3, "O1001 由来のサブプロ切削3セグメントが識別できること");
        assert_eq!(o1002_sub_cuts, 3, "O1002 由来のサブプロ切削3セグメントが識別できること");
    }

    #[test]
    fn test_g52_local_coordinate_partial_axis_and_cancel() {
        let nc = r#"
G90 G54 G17 G21
G52 X50. Y20.
G00 X0. Y0. Z10.
G52 Z-5.
G01 X10. Y5. Z0. F300.
G52 X0. Y0. Z0.
G00 X0. Y0. Z10.
"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        let segs = &res.program_segments;
        assert_eq!(segs.len(), 3);
        // 1本目: G52 X50 Y20 下での (0, 0, 10) -> (50, 20, 10)
        assert!((segs[0].end.x - 50.0).abs() < 1e-6);
        assert!((segs[0].end.y - 20.0).abs() < 1e-6);
        assert!((segs[0].end.z - 10.0).abs() < 1e-6);
        // 2本目: G52 Z-5 で X=50, Y=20 が保持され、X10 Y5 Z0 -> (60, 25, -5)
        assert!((segs[1].end.x - 60.0).abs() < 1e-6);
        assert!((segs[1].end.y - 25.0).abs() < 1e-6);
        assert!((segs[1].end.z - (-5.0)).abs() < 1e-6);
        // 3本目: G52 X0 Y0 Z0 で解除後、(0, 0, 10)
        assert!((segs[2].end.x - 0.0).abs() < 1e-6);
        assert!((segs[2].end.y - 0.0).abs() < 1e-6);
        assert!((segs[2].end.z - 10.0).abs() < 1e-6);
    }

    #[test]
    fn test_duplicate_o_number_warning_and_m00_segment() {
        let nc = r#"%
O1001
G90 G00 X0. Y0. Z10.
M00 (CHECK WORK)
G01 X20. Y0. F300.
M30
O1001
G90 G00 X10. Y10. Z10.
M30
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        assert!(
            res.diagnostics
                .iter()
                .any(|d| d.code == "DUPLICATE_PROGRAM_NUMBER" && d.line_number == 7),
            "O番号重複警告が検出されていません: {:?}",
            res.diagnostics
        );
        assert!(
            res.compensated_segments
                .iter()
                .any(|s| s.has_m00 && s.line_number == 4),
            "M00セグメントが検出されていません"
        );
    }

    #[test]
    fn test_g92_with_g52_does_not_double_shift() {
        let nc = r#"
G90 G54 G17 G21
G52 X50. Y20.
G00 X203.2 Y-10. Z10.
G91 X0. Y0.
G92 X203.2 Y-10.
G90 G01 X210. Y0. F300.
"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        let last = res.program_segments.last().unwrap();
        // G52 X50 Y20 下での G90 X210 Y0 -> (260, 20) になり、二重シフトしないこと
        assert!((last.end.x - 260.0).abs() < 1e-6, "X={}", last.end.x);
        assert!((last.end.y - 20.0).abs() < 1e-6, "Y={}", last.end.y);
    }

    #[test]
    fn test_spindle_comment_tool_auto_extract_st_tp_r() {
        let nc = r#"
G90G00G17G40G54G64M05
G00Z-20.T21
M06T102
G90X-14.0Y264.4
T01(ST28)
M03S11000
G04X1.
G90G01G43H13Z20.F5000
Z5.F3000
Z5.0
G1Z-26.0F2000.
X214.0F1000.
G0Z5.0
G90G00G49Z0.
M05
G91G28X0.Y0.Z0.
G00Z-20.T21
M06T105
G54G90X41.0Y200.0
T01(ST8-60L)
M03S11000
G04X1.
G01Z-10.0F1000.
X100.0F800.
M05
G00Z-20.T21
M06T106
T01(R6-80L)
M03S11000
G01X50.0F600.
M05
M06T107
T01(TP10-40L)
M03S11000
G01X10.0F500.
M05
M30
"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);

        // 退避用 T21 や主軸選択 T01 は検出工具リストに含まれず、ATC工具(102,105,106,107)のみ検出されること
        assert_eq!(res.detected_tools, vec![102, 105, 106, 107]);
        assert!(!res.extracted_tools.contains_key(&1));
        assert!(!res.extracted_tools.contains_key(&21));

        // extracted_tools に M06T102/T105/T106/T107 それぞれが正確に紐付くこと
        assert!((res.extracted_tools[&102].diameter - 28.0).abs() < 1e-6);
        assert_eq!(res.extracted_tools[&102].shape, "endmill");
        assert!((res.extracted_tools[&105].diameter - 8.0).abs() < 1e-6);
        assert_eq!(res.extracted_tools[&105].shape, "endmill");
        assert!((res.extracted_tools[&106].diameter - 12.0).abs() < 1e-6);
        assert_eq!(res.extracted_tools[&106].shape, "ball");
        assert!((res.extracted_tools[&107].diameter - 10.0).abs() < 1e-6);
        assert_eq!(res.extracted_tools[&107].shape, "chamfer");

        // 各切削セグメントの modal_state に動的に工具径・形状・名前が反映されること
        let cut_st28 = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X214.0"))
            .unwrap();
        assert_eq!(cut_st28.tool_number, 102);
        assert!((cut_st28.modal_state.tool_diameter - 28.0).abs() < 1e-6);
        assert_eq!(cut_st28.modal_state.tool_name, "ST28");

        let cut_st8 = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X100.0"))
            .unwrap();
        assert_eq!(cut_st8.tool_number, 105);
        assert!((cut_st8.modal_state.tool_diameter - 8.0).abs() < 1e-6);
        assert_eq!(cut_st8.modal_state.tool_name, "ST8-60L");

        let cut_r = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X50.0"))
            .unwrap();
        assert_eq!(cut_r.tool_number, 106);
        assert!((cut_r.modal_state.tool_diameter - 12.0).abs() < 1e-6);
        assert_eq!(cut_r.modal_state.tool_shape, "ball");

        let cut_tp = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X10.0"))
            .unwrap();
        assert_eq!(cut_tp.tool_number, 107);
        assert!((cut_tp.modal_state.tool_diameter - 10.0).abs() < 1e-6);
        assert_eq!(cut_tp.modal_state.tool_shape, "chamfer");
    }

    #[test]
    fn test_custom_fixed_diameter_rule_and_mode_switch() {
        let nc = r#"
G90 G00 G54 X0. Y0. Z20.
M06 T102
T01(ST28)
M03 S11000
G01 X50. F1000.
M05
T02(C-SAW)
M03 S2000
G01 X100. F800.
M05
M30
"#;
        let mut cfg = MachineConfig {
            tool_change_mode: models::ToolChangeMode::AtcSpindle,
            ..Default::default()
        };
        cfg.tool_comment_rules.push(models::ToolCommentRule {
            id: "rule-csaw".to_string(),
            prefix: "C-SAW".to_string(),
            mode: "fixed_diameter".to_string(),
            multiplier: 1.0,
            fixed_diameter: 3.2,
            shape: "endmill".to_string(),
            enabled: true,
        });

        let res = simulator::simulate_nc(nc, &cfg, None);
        // ATC工具 T102 と 固定2軸 T02(C-SAW) が検出され、1軸選択T01は混ざらないこと
        assert_eq!(res.detected_tools, vec![2, 102]);
        let cut_saw = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X100."))
            .unwrap();
        assert_eq!(cut_saw.tool_number, 2);
        assert!((cut_saw.modal_state.tool_diameter - 3.2).abs() < 1e-6);
        assert_eq!(cut_saw.modal_state.tool_name, "C-SAW");
    }

    #[test]
    fn test_detailed_hyphenated_tool_comments_detection() {
        let mut cfg = MachineConfig::default();
        cfg.tool_comment_rules.push(models::ToolCommentRule {
            id: "rule-csaw".to_string(),
            prefix: "C-SAW".to_string(),
            mode: "fixed_diameter".to_string(),
            multiplier: 1.0,
            fixed_diameter: 3.4,
            shape: "endmill".to_string(),
            enabled: true,
        });

        let cases = [
            ("ST8-60L-H11-50T", 8.0, "endmill"),
            ("H11-ST8-60L-50T", 8.0, "endmill"),
            ("50T-H11-60L-ST8", 8.0, "endmill"),
            ("T105-ST-8-60L-H11-50T", 8.0, "endmill"),
            ("ST 8 - 60L - H11 - 50T", 8.0, "endmill"),
            ("ＳＴ８－６０Ｌ－Ｈ１１－５０Ｔ", 8.0, "endmill"),
            ("R6-80L-H12-50T", 12.0, "ball"),
            ("H05-TP10-40L-50T", 10.0, "chamfer"),
            ("EM10R0.5-4F-60L-H08", 10.0, "endmill"),
            ("DR6.5×50L-H03", 6.5, "drill"),
            ("C-SAW-H18-50T", 3.4, "endmill"),
            ("H18-C-SAW-50T", 3.4, "endmill"),
        ];

        for (comment, expected_dia, expected_shape) in cases {
            let extracted = parser::extract_tool_spec_from_comment(comment, &cfg.tool_comment_rules)
                .unwrap_or_else(|| panic!("抽出失敗: {}", comment));
            assert!(
                (extracted.0 - expected_dia).abs() < 1e-6,
                "{}: expected {}, got {}",
                comment,
                expected_dia,
                extracted.0
            );
            assert_eq!(extracted.1.as_deref(), Some(expected_shape), "{}", comment);
        }

        // 単独コメント行 & M06同行コメントでもシミュレーションへ確実に反映されること
        let nc = r#"
G90 G00 G54 X0. Y0. Z20.
M06 T105 (ST8-60L-H11-50T)
T01
M03 S11000
G01 X40. F800.
M05
M06 T106
(H12-R6-80L-50T)
T01
M03 S11000
G01 X80. F600.
M05
M30
"#;
        let res = simulator::simulate_nc(nc, &cfg, None);
        assert_eq!(res.detected_tools, vec![105, 106]);

        let cut1 = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X40."))
            .unwrap();
        assert_eq!(cut1.tool_number, 105);
        assert!((cut1.modal_state.tool_diameter - 8.0).abs() < 1e-6);
        assert_eq!(cut1.modal_state.tool_name, "ST8-60L-H11-50T");

        let cut2 = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X80."))
            .unwrap();
        assert_eq!(cut2.tool_number, 106);
        assert!((cut2.modal_state.tool_diameter - 12.0).abs() < 1e-6);
        assert_eq!(cut2.modal_state.tool_shape, "ball");
        assert_eq!(cut2.modal_state.tool_name, "H12-R6-80L-50T");
    }

    #[test]
    fn test_program_metas_extracts_inline_and_following_comments() {
        let nc = r#"%
O0123(DRAW.NO.COMMENT)
G90 G54 G00 X0. Y0.
G01 X50. F500.
M30
O0456
(SECOND PART SIDE B)
G90 G54 G00 X10. Y10.
G01 X60. F400.
M30
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);
        assert_eq!(
            res.detected_programs,
            vec!["O123".to_string(), "O456".to_string()]
        );
        assert_eq!(res.program_metas.len(), 2);
        assert_eq!(res.program_metas[0].program_number, "O123");
        assert_eq!(res.program_metas[0].comment, "DRAW.NO.COMMENT");
        assert_eq!(res.program_metas[0].start_line, 2);
        assert_eq!(res.program_metas[1].program_number, "O456");
        assert_eq!(res.program_metas[1].comment, "SECOND PART SIDE B");
        assert_eq!(res.program_metas[1].start_line, 6);
    }

    #[test]
    fn test_h_comp_detection_summary_and_safety_diagnostics() {
        let nc = r#"%
O0500 (H COMP CHECK)
G90 G40 G49 G80 G17 G21
T01 M06
G54 G00 X0. Y0.
G43 Z20. H11 S6000 M03
G01 Z-2. F300.
G01 X30. F600.
G00 Z50.
T02 M06
G54 G00 X10. Y10.
G01 Z-2. F300.
G00 G49 Z50.
T03 M06
G54 G00 X20. Y20.
G01 Z-2. F300.
M30
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);

        assert_eq!(res.detected_h_numbers, vec![11]);
        let t1 = res.cycle_time.tools.iter().find(|t| t.tool_number == 1).unwrap();
        assert_eq!(t1.h_numbers, vec![11]);

        // T02 は M06 後に H 更新せず前工具の G43 H11 を引きずって切削しているため警告
        assert!(
            res.diagnostics
                .iter()
                .any(|d| d.code == "H_COMP_STALE_AFTER_TOOL_CHANGE"),
            "工具交換後のH未更新警告が出ていません: {:?}",
            res.diagnostics
        );
        // T03 は G49 解除後に G43 Hxx なしで切削しているため警告
        assert!(
            res.diagnostics
                .iter()
                .any(|d| d.code == "H_COMP_NOT_ACTIVE_ON_CUT"),
            "G49のまま切削時のH未適用警告が出ていません: {:?}",
            res.diagnostics
        );
    }

    #[test]
    fn test_g91_g28_then_g92_resets_z_coordinate_without_offset_bug() {
        // ユーザー報告パターン: G91G28X0.Y0.Z0. -> G90X0.Y0. -> G92X0.Y0.Z0. で
        // Z機械原点の仮高さ(100.0mm)が G92 オフセットに焼き込まれず、以降の Z 座標が正常になること
        let nc = r#"%
O1001
G91G28X0.Y0.Z0.
G90X0.Y0.
G92X0.Y0.Z0.
G90 G00 X10. Y20. Z20.
G01 Z-5. F300.
G01 X50. Y20. F600.
G00 Z20.
G91G28X0.Y0.Z0.
G90X0.Y0.
G92X0.Y0.Z0.
G90 G00 X0. Y0. Z10.
G01 Z-2. F200.
M30
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);

        let cut1 = res
            .program_segments
            .iter()
            .find(|s| s.raw_line.contains("Z-5."))
            .expect("Z-5. セグメントが見つかりません");
        assert!(
            (cut1.end.z - (-5.0)).abs() < 1e-6,
            "1回目の G92 後の Z-5. が +100mm ずれています: got {}",
            cut1.end.z
        );

        let cut2 = res
            .program_segments
            .iter()
            .find(|s| s.raw_line.contains("Z-2."))
            .expect("Z-2. セグメントが見つかりません");
        assert!(
            (cut2.end.z - (-2.0)).abs() < 1e-6,
            "2回目の G92 後の Z-2. がずれています: got {}",
            cut2.end.z
        );
    }

    #[test]
    fn test_per_program_tool_auto_extraction_and_reload() {
        // 複数O番号で同じT番号に異なる工具径・コメントが付いていても、O番号ごとに自動抽出＆切替されること
        let nc = r#"%
O1001 (FIRST PART)
G90 G54 G00 X0. Y0. Z20.
T01 M06 (T=1 DIA=16. NAME=ROUGH_EM16)
G01 Z-2. F300.
G01 X40. F600.
M30
O2002 (SECOND PART)
G90 G54 G00 X0. Y0. Z20.
T01 M06 (T=1 DIA=6. NAME=FINISH_EM6)
G01 Z-2. F300.
G01 X40. F600.
M30
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);

        let o1_tools = res
            .extracted_tools_by_program
            .get("O1001")
            .expect("O1001 の抽出工具が存在すること");
        let o2_tools = res
            .extracted_tools_by_program
            .get("O2002")
            .expect("O2002 の抽出工具が存在すること");
        assert!((o1_tools[&1].diameter - 16.0).abs() < 1e-6);
        assert!((o2_tools[&1].diameter - 6.0).abs() < 1e-6);

        let seg_o1 = res
            .compensated_segments
            .iter()
            .find(|s| s.caller_program_number == "O1001" && s.raw_line.contains("X40."))
            .unwrap();
        let seg_o2 = res
            .compensated_segments
            .iter()
            .find(|s| s.caller_program_number == "O2002" && s.raw_line.contains("X40."))
            .unwrap();
        assert!(
            (seg_o1.modal_state.tool_diameter - 16.0).abs() < 1e-6,
            "O1001 の工具径が 16.0 であること: got {}",
            seg_o1.modal_state.tool_diameter
        );
        assert!(
            (seg_o2.modal_state.tool_diameter - 6.0).abs() < 1e-6,
            "O2002 の工具径が 6.0 であること: got {}",
            seg_o2.modal_state.tool_diameter
        );
    }

    #[test]
    fn test_decode_nc_bytes_respects_default_encoding_for_ascii() {
        // 純粋な ASCII NC コードは既定文字コード設定（デフォルト Shift-JIS / 指定時 UTF-8）に従うこと
        let ascii = b"%\nO1001\nG90 G00 X0. Y0.\nM30\n%";
        let (text_default, enc_default) = decode_nc_bytes(ascii, None);
        assert_eq!(enc_default, "Shift-JIS");
        assert!(text_default.contains("O1001"));

        let (_, enc_sjis) = decode_nc_bytes(ascii, Some("Shift-JIS"));
        assert_eq!(enc_sjis, "Shift-JIS");

        let (_, enc_utf8) = decode_nc_bytes(ascii, Some("UTF-8"));
        assert_eq!(enc_utf8, "UTF-8");

        // UTF-8 BOM 付きは ASCII のみでも UTF-8 と判定し BOM を除去すること
        let utf8_bom = b"\xEF\xBB\xBFO1001\nM30\n";
        let (text_bom, enc_bom) = decode_nc_bytes(utf8_bom, Some("Shift-JIS"));
        assert_eq!(enc_bom, "UTF-8");
        assert!(text_bom.starts_with("O1001"));

        // 日本語コメントを含む UTF-8 / Shift-JIS はそれぞれ自動判別されること
        let utf8_jp = "O1001 (荒加工)\nM30\n".as_bytes();
        let (text_u, enc_u) = decode_nc_bytes(utf8_jp, Some("Shift-JIS"));
        assert_eq!(enc_u, "UTF-8");
        assert!(text_u.contains("荒加工"));

        let (sjis_jp, _, _) = SHIFT_JIS.encode("O1001 (仕上げ加工)\nM30\n");
        let (text_s, enc_s) = decode_nc_bytes(&sjis_jp, Some("UTF-8"));
        assert_eq!(enc_s, "Shift-JIS");
        assert!(text_s.contains("仕上げ加工"));
    }

    #[test]
    fn test_csaw_c_axis_tracking_and_mismatch_warning() {
        let nc = r#"%
O8001 (C-SAW TEST)
G90 G54 G00 X0. Y0. Z50.
T02 (C-SAW)
M03 S3000
C0.
G01 Z-5. F500.
G01 X200. F1200.
G00 Z50.
G00C90.
G01 Z-5. F500.
G01 Y200. F1200.
G01 X300. F1200.
G00 Z50.
G28C0.
M30
%"#;
        let cfg = MachineConfig::default();
        let res = simulator::simulate_nc(nc, &cfg, None);

        // C0. で X200. 切削したセグメントは c_angle_deg == 0.0
        let x_cut_ok = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("X200."))
            .expect("X200. セグメントが存在すること");
        assert!(x_cut_ok.modal_state.has_c_axis_cmd);
        assert!((x_cut_ok.modal_state.c_angle_deg - 0.0).abs() < 1e-6);

        // G00C90. 単独旋回セグメントが生成され、90° になっていること
        let c90_seg = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("G00C90."))
            .expect("G00C90. 旋回セグメントが存在すること");
        assert!((c90_seg.modal_state.c_angle_deg - 90.0).abs() < 1e-6);
        assert!(c90_seg.duration_sec > 0.0);

        // G28C0. で 0° へ復帰していること
        let g28_c0 = res
            .compensated_segments
            .iter()
            .find(|s| s.raw_line.contains("G28C0."))
            .expect("G28C0. 復帰セグメントが存在すること");
        assert!((g28_c0.modal_state.c_angle_deg - 0.0).abs() < 1e-6);

        // C90. の状態で X300. へ移動した行だけ CSAW_ANGLE_MISMATCH 警告が出ること
        let mismatch: Vec<_> = res
            .diagnostics
            .iter()
            .filter(|d| d.code == "CSAW_ANGLE_MISMATCH")
            .collect();
        assert_eq!(mismatch.len(), 1, "横当て警告は X300. の 1 件のみ: {:?}", mismatch);
        assert!(mismatch[0].message.contains("C90.0°"));
    }
}

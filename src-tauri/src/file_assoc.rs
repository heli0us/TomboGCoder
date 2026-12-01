use serde::Serialize;
use std::fs;
use std::path::Path;

#[cfg(target_os = "windows")]
const PROG_ID: &str = "TomboGCoder.NCFile";
#[cfg(target_os = "windows")]
const PROG_DESC: &str = "TomboGCoder NC プログラム";

/// フロントエンドへ返すファイル関連付けステータス
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAssociationStatus {
    pub platform: String,
    pub supported: bool,
    pub executable_path: String,
    pub associated_extensions: Vec<String>,
}

/// Windows の `\\?\C:\...` プレフィックスを通常の `C:\...` へ正規化
pub fn strip_windows_verbatim_prefix(path: String) -> String {
    if let Some(stripped) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", stripped)
    } else if let Some(stripped) = path.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        path
    }
}

/// 拡張子文字列を安全に正規化（先頭ドット除去・小文字・ASCII英数字1〜12文字のみ許可）
pub fn sanitize_ext(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches('.').to_ascii_lowercase();
    if trimmed.is_empty() || trimmed.len() > 12 {
        return None;
    }
    if !trimmed.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    Some(trimmed)
}

/// 引数スライス（起動時引数・単一インスタンスの2つ目引数）から開くべき実在ファイルパスを抽出する
pub fn extract_file_from_args<S: AsRef<str>>(args: &[S]) -> Option<String> {
    for raw_arg in args.iter().skip(1) {
        let cleaned = raw_arg.as_ref().trim().trim_matches('"');
        if cleaned.is_empty() || cleaned.starts_with('-') {
            continue;
        }
        let path = Path::new(cleaned);
        if path.is_file() {
            let resolved = fs::canonicalize(path)
                .ok()
                .and_then(|p| p.to_str().map(|s| s.to_string()))
                .unwrap_or_else(|| cleaned.to_string());
            return Some(strip_windows_verbatim_prefix(resolved));
        }
    }
    None
}

/// 起動時のコマンドライン引数から開くべき実在ファイルパスを抽出する
/// （ショートカットへのドラッグ＆ドロップや関連付けダブルクリック起動に対応）
pub fn extract_startup_file_from_args() -> Option<String> {
    let args: Vec<String> = std::env::args_os()
        .map(|s| s.to_string_lossy().into_owned())
        .collect();
    extract_file_from_args(&args)
}

fn current_exe_string() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.to_str().map(|s| strip_windows_verbatim_prefix(s.to_string())))
        .unwrap_or_default()
}

fn current_platform_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

#[cfg(target_os = "windows")]
fn run_reg_hidden(args: &[&str]) -> Result<std::process::Output, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("reg")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("reg.exe 実行エラー: {}", e))
}

#[cfg(target_os = "windows")]
fn is_ext_associated_windows(ext: &str) -> bool {
    let key = format!(r"HKCU\Software\Classes\.{}", ext);
    let Ok(out) = run_reg_hidden(&["query", &key, "/ve"]) else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    stdout.contains(PROG_ID)
}

#[cfg(target_os = "windows")]
fn notify_shell_assoc_changed() {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = std::process::Command::new("ie4uinit.exe")
        .arg("-show")
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

/// 現在のファイル関連付け状態を取得する
pub fn get_status(extensions: &[String]) -> Result<FileAssociationStatus, String> {
    let exe_path = current_exe_string();
    #[cfg(target_os = "windows")]
    {
        let mut associated = Vec::new();
        for raw in extensions {
            if let Some(ext) = sanitize_ext(raw) {
                if is_ext_associated_windows(&ext) {
                    associated.push(ext);
                }
            }
        }
        Ok(FileAssociationStatus {
            platform: current_platform_name().to_string(),
            supported: true,
            executable_path: exe_path,
            associated_extensions: associated,
        })
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = extensions;
        Ok(FileAssociationStatus {
            platform: current_platform_name().to_string(),
            supported: false,
            executable_path: exe_path,
            associated_extensions: Vec::new(),
        })
    }
}

/// 指定した拡張子の関連付けを登録・解除する（Windows HKCU：管理者権限不要）
pub fn apply_associations(
    register: &[String],
    unregister: &[String],
) -> Result<FileAssociationStatus, String> {
    let mut reg_clean: Vec<String> = Vec::new();
    for raw in register {
        if let Some(ext) = sanitize_ext(raw) {
            if !reg_clean.contains(&ext) {
                reg_clean.push(ext);
            }
        }
    }
    let mut unreg_clean: Vec<String> = Vec::new();
    for raw in unregister {
        if let Some(ext) = sanitize_ext(raw) {
            if !unreg_clean.contains(&ext) && !reg_clean.contains(&ext) {
                unreg_clean.push(ext);
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let exe_path = current_exe_string();
        if exe_path.is_empty() {
            return Err("実行ファイルパスを取得できませんでした。".to_string());
        }

        if !reg_clean.is_empty() {
            let prog_key = format!(r"HKCU\Software\Classes\{}", PROG_ID);
            let icon_key = format!(r"{}\DefaultIcon", prog_key);
            let cmd_key = format!(r"{}\shell\open\command", prog_key);
            let icon_val = format!(r#""{}",0"#, exe_path);
            let cmd_val = format!(r#""{}" "%1""#, exe_path);

            let out1 = run_reg_hidden(&["add", &prog_key, "/ve", "/t", "REG_SZ", "/d", PROG_DESC, "/f"])?;
            if !out1.status.success() {
                return Err("ProgID のレジストリ登録に失敗しました。".to_string());
            }
            let _ = run_reg_hidden(&["add", &icon_key, "/ve", "/t", "REG_SZ", "/d", &icon_val, "/f"]);
            let out2 = run_reg_hidden(&["add", &cmd_key, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"])?;
            if !out2.status.success() {
                return Err("起動コマンドのレジストリ登録に失敗しました。".to_string());
            }

            for ext in &reg_clean {
                let ext_key = format!(r"HKCU\Software\Classes\.{}", ext);
                let openwith_key = format!(r"{}\OpenWithProgids", ext_key);
                let out = run_reg_hidden(&["add", &ext_key, "/ve", "/t", "REG_SZ", "/d", PROG_ID, "/f"])?;
                if !out.status.success() {
                    return Err(format!(".{} の関連付け登録に失敗しました。", ext));
                }
                let _ = run_reg_hidden(&["add", &openwith_key, "/v", PROG_ID, "/t", "REG_SZ", "/d", "", "/f"]);
            }
        }

        for ext in &unreg_clean {
            let ext_key = format!(r"HKCU\Software\Classes\.{}", ext);
            let openwith_key = format!(r"{}\OpenWithProgids", ext_key);
            // 他アプリの関連付けを誤って消さないよう、TomboGCoder が登録している場合のみ削除
            if is_ext_associated_windows(ext) {
                let _ = run_reg_hidden(&["delete", &ext_key, "/ve", "/f"]);
            }
            let _ = run_reg_hidden(&["delete", &openwith_key, "/v", PROG_ID, "/f"]);
        }

        notify_shell_assoc_changed();

        let all_exts: Vec<String> = reg_clean
            .iter()
            .chain(unreg_clean.iter())
            .cloned()
            .collect();
        get_status(&all_exts)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let all_exts: Vec<String> = reg_clean
            .iter()
            .chain(unreg_clean.iter())
            .cloned()
            .collect();
        get_status(&all_exts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sanitize_ext_and_verbatim_strip() {
        assert_eq!(sanitize_ext(".NC"), Some("nc".to_string()));
        assert_eq!(sanitize_ext(" dnc "), Some("dnc".to_string()));
        assert_eq!(sanitize_ext("gcode"), Some("gcode".to_string()));
        assert_eq!(sanitize_ext(""), None);
        assert_eq!(sanitize_ext("nc;rm"), None);
        assert_eq!(sanitize_ext("../nc"), None);

        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\C:\Users\test\sample.nc".to_string()),
            r"C:\Users\test\sample.nc"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\server\share\a.nc".to_string()),
            r"\\server\share\a.nc"
        );
    }
}

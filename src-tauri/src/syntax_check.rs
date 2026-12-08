use crate::models::{Diagnostic, DiagnosticSeverity};
use std::collections::{HashMap, HashSet};

/// FANUC モーダル G コードのグループ番号を返す（同一グループ競合検出用）
fn g_modal_group(g_int: i32) -> Option<(&'static str, &'static str)> {
    match g_int {
        0 | 1 | 2 | 3 => Some(("G01-MOTION", "補間モード (G00/G01/G02/G03)")),
        17 | 18 | 19 => Some(("G02-PLANE", "平面選択 (G17/G18/G19)")),
        20 | 21 => Some(("G06-UNIT", "単位系 (G20/G21)")),
        40 | 41 | 42 => Some(("G07-COMP", "工具径補正 (G40/G41/G42)")),
        43 | 44 | 49 => Some(("G08-HCOMP", "工具長補正 (G43/G44/G49)")),
        54 | 55 | 56 | 57 | 58 | 59 => Some(("G14-WCS", "ワーク座標系 (G54〜G59)")),
        73 | 74 | 76 | 80..=89 => Some(("G09-CANNED", "固定サイクル (G73〜G89/G80)")),
        90 | 91 => Some(("G03-DIST", "絶対/増分指令 (G90/G91)")),
        98 | 99 => Some(("G10-RET", "固定サイクル復帰点 (G98/G99)")),
        _ => None,
    }
}

/// カスタムマクロ B の制御構文・式を含む行かどうかを判定
fn is_macro_control_or_expr_line(code_part: &str) -> bool {
    let trimmed = code_part.trim();
    if trimmed.is_empty() {
        return false;
    }
    if trimmed.contains('#') || trimmed.contains('[') || trimmed.contains(']') || trimmed.contains('=')
    {
        return true;
    }
    let upper = trimmed.to_ascii_uppercase();
    // 行頭（N番号の後ろを含む）がマクロキーワードで始まる場合
    let body = if upper.starts_with('N') {
        upper[1..]
            .trim_start_matches(|c: char| c.is_ascii_digit())
            .trim_start()
    } else {
        upper.as_str()
    };
    body.starts_with("IF")
        || body.starts_with("WHILE")
        || body.starts_with("DO")
        || body.starts_with("END")
        || body.starts_with("GOTO")
        || body.starts_with("THEN")
        || body.starts_with("SETVN")
}

/// NC ソースコード全体の静的構文エラー・無意味コードをチェックして Diagnostic へ追加する
pub fn check_source_syntax(
    source: &str,
    optional_block_skip: bool,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let mut has_any_code_line = false;
    let mut last_code_line = 0usize;
    let mut has_program_end = false;
    let mut active_canned = false;

    for (idx, raw) in source.lines().enumerate() {
        let line_no = idx + 1;
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed == "%" {
            continue;
        }

        // オプショナルブロックスキップ `/`
        let mut work = trimmed;
        if work.starts_with('/') {
            if optional_block_skip {
                continue;
            }
            let after = work[1..].trim_start_matches(|c: char| c.is_ascii_digit());
            work = after.trim_start();
            if work.is_empty() {
                continue;
            }
        }

        // 1. コメント括弧 `(` `)` の対応チェックとコード部抽出
        let chars: Vec<char> = work.chars().collect();
        let mut code_part = String::with_capacity(work.len());
        let mut i = 0usize;
        let mut unclosed_comment = false;
        let mut unmatched_close_paren = false;

        while i < chars.len() {
            let ch = chars[i];
            if ch == '(' {
                let mut depth = 1i32;
                i += 1;
                while i < chars.len() && depth > 0 {
                    if chars[i] == '(' {
                        depth += 1;
                    } else if chars[i] == ')' {
                        depth -= 1;
                    }
                    i += 1;
                }
                if depth > 0 {
                    unclosed_comment = true;
                }
            } else if ch == ')' {
                unmatched_close_paren = true;
                i += 1;
            } else if ch == ';' {
                break;
            } else {
                code_part.push(ch);
                i += 1;
            }
        }

        if unclosed_comment {
            diagnostics.push(Diagnostic {
                severity: DiagnosticSeverity::Error,
                line_number: line_no,
                code: "SYNTAX_UNCLOSED_COMMENT".to_string(),
                message: "コメントの閉じ括弧 ')' が不足しています（実機アラーム停止の原因になります）".to_string(),
            });
        }
        if unmatched_close_paren {
            diagnostics.push(Diagnostic {
                severity: DiagnosticSeverity::Error,
                line_number: line_no,
                code: "SYNTAX_UNMATCHED_CLOSE_PAREN".to_string(),
                message: "対応する '(' のない閉じ括弧 ')' があります（実機アラーム停止の原因になります）".to_string(),
            });
        }

        let code_trimmed = code_part.trim();
        if code_trimmed.is_empty() {
            continue;
        }
        has_any_code_line = true;
        last_code_line = line_no;

        // マクロ式・制御構文行は macro_engine 側で検証されるため、ここでは全角・不正文字のみチェック
        let is_macro = is_macro_control_or_expr_line(code_trimmed);

        // 2. コード部への不正文字・全角文字混入チェック
        let mut bad_chars: Vec<char> = Vec::new();
        for ch in code_trimmed.chars() {
            let allowed = ch.is_ascii_alphanumeric()
                || ch.is_ascii_whitespace()
                || matches!(ch, '.' | '+' | '-' | '*' | '/' | '#' | '[' | ']' | '=' | ',');
            if !allowed && !bad_chars.contains(&ch) {
                bad_chars.push(ch);
            }
        }
        if !bad_chars.is_empty() {
            let preview: String = bad_chars.iter().take(4).collect();
            diagnostics.push(Diagnostic {
                severity: DiagnosticSeverity::Error,
                line_number: line_no,
                code: "SYNTAX_ILLEGAL_CHAR".to_string(),
                message: format!(
                    "コード部に使用できない文字（全角・不正記号 '{}'）が混入しています（実機アラーム停止の原因になります）",
                    preview
                ),
            });
            continue;
        }

        if is_macro {
            continue;
        }

        // 3. 通常 NC ワードの厳密スキャン（欠損値・小数点重複・孤立数値・重複アドレス・G競合）
        let c_chars: Vec<char> = code_trimmed.chars().collect();
        let mut p = 0usize;
        let mut addr_counts: HashMap<char, usize> = HashMap::new();
        let mut g_codes: Vec<(i32, f64)> = Vec::new();
        let mut m_codes: Vec<i32> = Vec::new();
        let mut has_ijk = false;
        let mut has_r = false;
        let mut has_canned_on_line = false;

        while p < c_chars.len() {
            if c_chars[p].is_ascii_whitespace() {
                p += 1;
                continue;
            }
            let ch = c_chars[p];
            if ch.is_ascii_alphabetic() {
                let letter = ch.to_ascii_uppercase();
                p += 1;
                while p < c_chars.len() && c_chars[p].is_ascii_whitespace() {
                    p += 1;
                }
                let val_start = p;
                if p < c_chars.len() && (c_chars[p] == '+' || c_chars[p] == '-') {
                    p += 1;
                }
                let mut dot_count = 0usize;
                let mut digit_count = 0usize;
                while p < c_chars.len()
                    && (c_chars[p].is_ascii_digit() || c_chars[p] == '.')
                {
                    if c_chars[p] == '.' {
                        dot_count += 1;
                    } else {
                        digit_count += 1;
                    }
                    p += 1;
                }
                let raw_val: String = c_chars[val_start..p].iter().collect();

                if digit_count == 0 {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Error,
                        line_number: line_no,
                        code: "SYNTAX_MISSING_VALUE".to_string(),
                        message: format!(
                            "アドレス '{}' の直後に数値がありません（実機 PS0004/0007 アラームで停止します）",
                            letter
                        ),
                    });
                    continue;
                }
                if dot_count > 1 {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Error,
                        line_number: line_no,
                        code: "SYNTAX_MALFORMED_NUMBER".to_string(),
                        message: format!(
                            "アドレス '{}{}' の小数点が重複しています（実機 PS0007 アラームで停止します）",
                            letter, raw_val
                        ),
                    });
                    continue;
                }

                let Ok(val) = raw_val.parse::<f64>() else {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Error,
                        line_number: line_no,
                        code: "SYNTAX_MALFORMED_NUMBER".to_string(),
                        message: format!("数値 '{}{}' を解釈できません", letter, raw_val),
                    });
                    continue;
                };

                // G / M 以外の主要アドレスの同一行重複カウント
                if matches!(
                    letter,
                    'X' | 'Y' | 'Z' | 'A' | 'B' | 'C' | 'I' | 'J' | 'K' | 'R' | 'F' | 'S' | 'T' | 'H' | 'D' | 'P' | 'Q'
                ) {
                    *addr_counts.entry(letter).or_insert(0) += 1;
                }

                // 無意味・未定義アドレス（FANUC 3軸+割出軸・マクロ以外の孤立英字）
                if !matches!(
                    letter,
                    'G' | 'M' | 'N' | 'O' | 'X' | 'Y' | 'Z' | 'A' | 'B' | 'C' | 'I' | 'J' | 'K'
                        | 'R' | 'F' | 'S' | 'T' | 'H' | 'D' | 'P' | 'Q' | 'L' | 'U' | 'V' | 'W'
                ) {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Warning,
                        line_number: line_no,
                        code: "SYNTAX_UNKNOWN_ADDRESS".to_string(),
                        message: format!(
                            "未定義または無意味なアドレス '{}{}' が含まれています（実機アラームまたは無視の恐れ）",
                            letter, raw_val
                        ),
                    });
                }

                if letter == 'G' {
                    let g_int = val.round() as i32;
                    g_codes.push((g_int, val));
                    if matches!(g_int, 73 | 74 | 76 | 81..=89) {
                        has_canned_on_line = true;
                        active_canned = true;
                    } else if g_int == 80 || matches!(g_int, 0 | 1 | 2 | 3) {
                        active_canned = false;
                    }
                } else if letter == 'M' {
                    let m_int = val.round() as i32;
                    m_codes.push(m_int);
                    if matches!(m_int, 2 | 30 | 99) {
                        has_program_end = true;
                    }
                } else if matches!(letter, 'I' | 'J' | 'K') {
                    has_ijk = true;
                } else if letter == 'R' {
                    has_r = true;
                }
            } else {
                // アドレス文字なしにいきなり数値や記号が現れた（例: `G01 X10. 20.`）
                let start = p;
                while p < c_chars.len()
                    && !c_chars[p].is_ascii_whitespace()
                    && !c_chars[p].is_ascii_alphabetic()
                {
                    p += 1;
                }
                let stray: String = c_chars[start..p].iter().collect();
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Error,
                    line_number: line_no,
                    code: "SYNTAX_ORPHAN_NUMBER".to_string(),
                    message: format!(
                        "アドレス文字のない孤立トークン '{}' があります（実機アラーム停止の原因になります）",
                        stray
                    ),
                });
            }
        }

        // 4. 同一行内の軸・パラメータ重複チェック
        for (addr, cnt) in &addr_counts {
            if *cnt > 1 {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Error,
                    line_number: line_no,
                    code: "SYNTAX_DUPLICATE_WORD".to_string(),
                    message: format!(
                        "同一ブロック内にアドレス '{}' が {} 回重複しています（実機アラーム停止または誤動作の原因になります）",
                        addr, cnt
                    ),
                });
            }
        }

        // 5. 同一モーダルグループ G コードの競合 & 重複チェック
        let mut seen_groups: HashMap<&'static str, (i32, &'static str)> = HashMap::new();
        let mut seen_exact_g: HashSet<i32> = HashSet::new();
        for &(g_int, raw_g) in &g_codes {
            // 小数付きGコード (G54.1 等) は整数グループ競合対象から除外
            if (raw_g - (g_int as f64)).abs() > 1e-3 {
                continue;
            }
            if !seen_exact_g.insert(g_int) {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    line_number: line_no,
                    code: "NOOP_DUPLICATE_CODE".to_string(),
                    message: format!(
                        "同一ブロック内に G{:02} が重複記載されています（無意味な重複コード）",
                        g_int
                    ),
                });
                continue;
            }
            if let Some((grp_id, grp_label)) = g_modal_group(g_int) {
                if let Some(&(prev_g, _)) = seen_groups.get(grp_id) {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Error,
                        line_number: line_no,
                        code: "SYNTAX_CONFLICTING_G_GROUP".to_string(),
                        message: format!(
                            "同一ブロック内で競合する {} が同時指令されています (G{:02} と G{:02})",
                            grp_label, prev_g, g_int
                        ),
                    });
                } else {
                    seen_groups.insert(grp_id, (g_int, grp_label));
                }
            }
        }

        // 6. 同一 M コード重複チェック
        let mut seen_m: HashSet<i32> = HashSet::new();
        for &m_int in &m_codes {
            if !seen_m.insert(m_int) {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    line_number: line_no,
                    code: "NOOP_DUPLICATE_CODE".to_string(),
                    message: format!(
                        "同一ブロック内に M{:02} が重複記載されています（無意味な重複コード）",
                        m_int
                    ),
                });
            }
        }

        // 7. I/J/K と R の同時指定チェック（固定サイクル・G65 マクロ呼出は除外）
        let is_g65 = g_codes.iter().any(|&(g, _)| g == 65);
        if has_ijk && has_r && !has_canned_on_line && !active_canned && !is_g65 {
            diagnostics.push(Diagnostic {
                severity: DiagnosticSeverity::Error,
                line_number: line_no,
                code: "SYNTAX_ARC_IJK_AND_R".to_string(),
                message: "同一ブロック内で円弧中心 (I/J/K) と半径 (R) が同時指定されています".to_string(),
            });
        }
    }

    // 8. プログラム終端コード (M30 / M02 / M99) の欠落警告
    if has_any_code_line && !has_program_end && last_code_line > 0 {
        diagnostics.push(Diagnostic {
            severity: DiagnosticSeverity::Warning,
            line_number: last_code_line,
            code: "MISSING_PROGRAM_END".to_string(),
            message: "プログラム終端コード (M30 / M02 / M99) が見つかりません".to_string(),
        });
    }
}

#[cfg(test)]
mod tests {
    use crate::models::MachineConfig;
    use crate::simulator::simulate_nc;

    #[test]
    fn test_syntax_errors_and_noop_detection() {
        let nc = "%\n\
O9001 (TEST\n\
G90 G91 X10. X20.\n\
G01 X Y50. F500.\n\
G01 X10.5.2 Y20.\n\
G01 X30. Y30. I5. J0.\n\
G00 G00 X10. Y10.\n\
G01 X１００ Y10.\n\
G02 X20. Y20. I5. R5.\n\
M30\n%";
        let cfg = MachineConfig::default();
        let res = simulate_nc(nc, &cfg, None);
        let codes: Vec<&str> = res.diagnostics.iter().map(|d| d.code.as_str()).collect();
        assert!(codes.contains(&"SYNTAX_UNCLOSED_COMMENT"), "{:?}", codes);
        assert!(codes.contains(&"SYNTAX_CONFLICTING_G_GROUP"), "{:?}", codes);
        assert!(codes.contains(&"SYNTAX_DUPLICATE_WORD"), "{:?}", codes);
        assert!(codes.contains(&"SYNTAX_MISSING_VALUE"), "{:?}", codes);
        assert!(codes.contains(&"SYNTAX_MALFORMED_NUMBER"), "{:?}", codes);
        assert!(codes.contains(&"NOOP_UNUSED_ARC_PARAM"), "{:?}", codes);
        assert!(codes.contains(&"NOOP_DUPLICATE_CODE"), "{:?}", codes);
        assert!(codes.contains(&"SYNTAX_ILLEGAL_CHAR"), "{:?}", codes);
        assert!(codes.contains(&"SYNTAX_ARC_IJK_AND_R"), "{:?}", codes);
    }

    #[test]
    fn test_rapid_g00_effective_feed_rate_reflected() {
        let nc = "%\nO9002\nG90 G00 X0. Y0. Z50.\nG00 X100.\nG00 Z10.\nG01 Z-5. F600.\nM30\n%";
        let mut cfg = MachineConfig::default();
        cfg.rapid_rate_x = 24000.0;
        cfg.rapid_rate_z = 12000.0;
        let res = simulate_nc(nc, &cfg, None);
        let seg_x = res
            .compensated_segments
            .iter()
            .find(|s| (s.end.x - 100.0).abs() < 1e-3)
            .unwrap();
        let seg_z = res
            .compensated_segments
            .iter()
            .find(|s| (s.end.z - 10.0).abs() < 1e-3 && (s.start.z - 50.0).abs() < 1e-3)
            .unwrap();
        let seg_cut = res
            .compensated_segments
            .iter()
            .find(|s| (s.end.z - (-5.0)).abs() < 1e-3)
            .unwrap();
        assert!((seg_x.feed_rate - 24000.0).abs() < 1.0);
        assert!((seg_z.feed_rate - 12000.0).abs() < 1.0);
        assert!((seg_cut.feed_rate - 600.0).abs() < 1.0);
    }
}

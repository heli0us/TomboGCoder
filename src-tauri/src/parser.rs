use crate::models::{Point3, ToolChangeMode, ToolCommentRule};
use std::collections::HashMap;

/// 1つのGコードワード (例: G01, X100.5)
#[derive(Debug, Clone)]
pub struct NcWord {
    pub letter: char,
    pub value: f64,
}

/// パース済みの1行（1ブロック）
#[derive(Debug, Clone)]
pub struct NcBlock {
    pub line_number: usize,
    pub raw_line: String,
    pub skipped: bool,
    pub program_number: Option<String>,
    /// サブプロ (M98/G65) 実行時に、最上位の呼び出し元メイン O 番号を保持する
    pub caller_program_number: Option<String>,
    pub sequence_number: Option<u32>,
    pub words: Vec<NcWord>,
    pub comments: Vec<String>,
}

/// O番号単位のコメント抽出メタ情報
#[derive(Debug, Default, Clone)]
pub struct ProgramExtractedHints {
    /// T番号 -> 工具直径 (mm)
    pub tool_diameters: HashMap<u32, f64>,
    /// T番号 -> ルール由来の工具形状 (endmill/ball/drill/chamfer/tap)
    pub tool_shapes: HashMap<u32, String>,
    /// D番号 -> 工具直径 (mm)
    pub d_diameters: HashMap<u32, f64>,
    /// T番号 -> コメント説明
    pub tool_comments: HashMap<u32, String>,
}

/// コメントから自動抽出したメタ情報（INIT / T= / D= OFFSET= 形式含む）
#[derive(Debug, Default)]
pub struct ExtractedHints {
    /// T番号 -> 工具直径 (mm)
    pub tool_diameters: HashMap<u32, f64>,
    /// T番号 -> ルール由来の工具形状 (endmill/ball/drill/chamfer/tap)
    pub tool_shapes: HashMap<u32, String>,
    /// D番号 -> 工具直径 (mm)（※ OFFSET=半径 は ×2 して直径として保持）
    pub d_diameters: HashMap<u32, f64>,
    /// T番号 -> コメント説明
    pub tool_comments: HashMap<u32, String>,
    /// O番号単位の抽出結果（呼び出し元メインO番号別）
    pub by_program: HashMap<String, ProgramExtractedHints>,
    /// (INIT=X..Y..Z..) 初期位置
    pub init_pos: Option<Point3>,
}

/// 1行分のFANUC Gコードをトークン化
pub fn parse_single_line(line_number: usize, raw: &str, optional_block_skip: bool) -> NcBlock {
    let trimmed = raw.trim();
    let mut block = NcBlock {
        line_number,
        raw_line: raw.to_string(),
        skipped: false,
        program_number: None,
        caller_program_number: None,
        sequence_number: None,
        words: Vec::new(),
        comments: Vec::new(),
    };

    if trimmed.is_empty() || trimmed == "%" {
        return block;
    }

    // オプショナルブロックスキップ `/`
    let mut work_str = trimmed;
    if work_str.starts_with('/') {
        if optional_block_skip {
            block.skipped = true;
            return block;
        }
        let after_slash = work_str[1..].trim_start_matches(|c: char| c.is_ascii_digit());
        work_str = after_slash.trim_start();
    }

    // コメント抽出とコード部の分離 (`(...)` および `;` 以降)
    let mut code_part = String::with_capacity(work_str.len());
    let chars: Vec<char> = work_str.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '(' {
            let mut depth = 1;
            let mut comment = String::new();
            i += 1;
            while i < chars.len() && depth > 0 {
                if chars[i] == '(' {
                    depth += 1;
                    comment.push(chars[i]);
                } else if chars[i] == ')' {
                    depth -= 1;
                    if depth > 0 {
                        comment.push(chars[i]);
                    }
                } else {
                    comment.push(chars[i]);
                }
                i += 1;
            }
            let c_trim = comment.trim();
            if !c_trim.is_empty() {
                block.comments.push(c_trim.to_string());
            }
        } else if ch == ';' {
            let rest: String = chars[i + 1..].iter().collect();
            let rest_trim = rest.trim();
            if !rest_trim.is_empty() {
                block.comments.push(rest_trim.to_string());
            }
            break;
        } else {
            code_part.push(ch);
            i += 1;
        }
    }

    // コード部からワードを抽出
    let code_chars: Vec<char> = code_part.chars().collect();
    let mut p = 0;
    while p < code_chars.len() {
        let ch = code_chars[p];
        if ch.is_ascii_alphabetic() {
            let letter = ch.to_ascii_uppercase();
            p += 1;
            while p < code_chars.len() && code_chars[p].is_ascii_whitespace() {
                p += 1;
            }
            let start = p;
            if p < code_chars.len() && (code_chars[p] == '+' || code_chars[p] == '-') {
                p += 1;
            }
            let mut has_digit = false;
            while p < code_chars.len()
                && (code_chars[p].is_ascii_digit() || code_chars[p] == '.')
            {
                if code_chars[p].is_ascii_digit() {
                    has_digit = true;
                }
                p += 1;
            }
            if has_digit {
                let raw_val: String = code_chars[start..p].iter().collect();
                if let Ok(val) = raw_val.parse::<f64>() {
                    if letter == 'O' {
                        block.program_number = Some(format!("O{}", raw_val.trim_start_matches('+')));
                    } else if letter == 'N' {
                        block.sequence_number = Some(val.round().max(0.0) as u32);
                    } else {
                        block.words.push(NcWord { letter, value: val });
                    }
                }
            }
        } else {
            p += 1;
        }
    }

    block
}

/// 全角英数字・全角記号・長音ダッシュ等を半角 ASCII へ正規化して大文字化する
fn normalize_comment_for_tool_extract(comment: &str) -> String {
    let mut out = String::with_capacity(comment.len());
    for ch in comment.chars() {
        let mapped = match ch {
            '\u{FF01}'..='\u{FF5E}' => {
                // 全角 ASCII（！〜～）を半角 ASCII へ変換
                char::from_u32((ch as u32) - 0xFEE0).unwrap_or(ch)
            }
            '\u{3000}' => ' ',
            'ー' | '―' | '–' | '—' | '‐' | '‑' | '−' => '-',
            '×' => '*',
            '・' => ' ',
            'φ' => 'Φ',
            'ø' => 'Ø',
            _ => ch,
        };
        if mapped.is_ascii_alphabetic() {
            out.push(mapped.to_ascii_uppercase());
        } else {
            out.push(mapped);
        }
    }
    out
}

/// 固定径プレフィックス（例: `C-SAW`）が区切り境界付きで含まれるかを判定
/// `C-SAW`, `C-SAW-H18-50T`, `H18-C-SAW-50T` 等すべてに一致し、単語途中の誤爆は防止する
fn matches_fixed_prefix_token(token: &str, pfx: &str) -> bool {
    if token == pfx {
        return true;
    }
    let bytes = token.as_bytes();
    let p_len = pfx.len();
    if bytes.len() <= p_len {
        return false;
    }
    let is_sep = |b: u8| matches!(b, b'-' | b'_' | b'/' | b'(' | b')' | b'[' | b']' | b':');
    let mut search_from = 0usize;
    while let Some(rel) = token[search_from..].find(pfx) {
        let start = search_from + rel;
        let end = start + p_len;
        let left_ok = start == 0 || is_sep(bytes[start - 1]);
        let right_ok = end == bytes.len() || is_sep(bytes[end]);
        if left_ok && right_ok {
            return true;
        }
        search_from = start + 1;
    }
    false
}

/// コメント文から標準表記およびマシン設定のカスタムルールに従って (工具直径mm, 任意形状) を抽出する
pub fn extract_tool_spec_from_comment(
    comment: &str,
    rules: &[ToolCommentRule],
) -> Option<(f64, Option<String>)> {
    let upper = normalize_comment_for_tool_extract(comment);

    // 1. 汎用NCコメント標準表記 (DIA=, Φ, Ø 等)
    for key in ["DIAMETER=", "DIAMETER ", "DIA=", "DIA ", "Φ", "Ø"] {
        if let Some(pos) = upper.find(key) {
            let tail = &upper[pos + key.len()..];
            if let Some(v) = parse_leading_number(tail.trim_start_matches([':', '=', ' '])) {
                if v > 0.0 && v < 500.0 {
                    return Some((v, None));
                }
            }
        }
    }

    // 粗トークン（ハイフンは残す：`C-SAW` のようなハイフン含みプレフィックスや `ST-8` に対応）
    let coarse_tokens: Vec<&str> = upper
        .split(|c: char| {
            c.is_whitespace() || matches!(c, ',' | '/' | ';' | '_' | '(' | ')' | '[' | ']')
        })
        .map(|s| s.trim_matches([':', '-']))
        .filter(|s| !s.is_empty())
        .collect();

    for tok in &coarse_tokens {
        if let Some(rest) = tok.strip_prefix("D=") {
            // "(D=1 OFFSET=2.7)" のような補正番号指定は除外（OFFSET= を別途解析する）
            if !upper.contains("OFFSET") {
                if let Some(v) = parse_leading_number(rest) {
                    if v > 0.0 && v < 500.0 {
                        return Some((v, None));
                    }
                }
            }
        } else if let Some(rest) = tok.strip_prefix('D') {
            if rest.contains('.') || rest.ends_with("MM") {
                if let Some(v) = parse_leading_number(rest) {
                    if v > 0.0 && v < 500.0 {
                        return Some((v, None));
                    }
                }
            }
        } else if let Some(rest) = tok.strip_prefix("R=") {
            if let Some(v) = parse_leading_number(rest) {
                if v > 0.0 && v < 250.0 {
                    return Some((v * 2.0, None));
                }
            }
        }
    }

    // ハイフン分割サブトークンも構築（`H11-ST8-60L-50T` や `T105-ST-8-60L` や `ST 8-60L` に対応）
    let mut candidate_tokens: Vec<String> = Vec::with_capacity(coarse_tokens.len() * 3);
    for (idx, tok) in coarse_tokens.iter().enumerate() {
        candidate_tokens.push((*tok).to_string());
        // スペース挟みの `ST 8-60L` 等を隣接結合して候補に追加
        if idx + 1 < coarse_tokens.len()
            && tok.chars().all(|c| c.is_ascii_alphabetic())
            && coarse_tokens[idx + 1]
                .as_bytes()
                .first()
                .is_some_and(|b| b.is_ascii_digit())
        {
            candidate_tokens.push(format!("{}{}", tok, coarse_tokens[idx + 1]));
        }
        if tok.contains('-') {
            let parts: Vec<&str> = tok.split('-').filter(|p| !p.is_empty()).collect();
            for (p_idx, part) in parts.iter().enumerate() {
                candidate_tokens.push((*part).to_string());
                // `T105-ST-8-60L` のようにプレフィックスと数値がハイフンで離れている場合も結合
                if p_idx + 1 < parts.len()
                    && part.chars().all(|c| c.is_ascii_alphabetic())
                    && parts[p_idx + 1]
                        .as_bytes()
                        .first()
                        .is_some_and(|b| b.is_ascii_digit())
                {
                    candidate_tokens.push(format!("{}{}", part, parts[p_idx + 1]));
                }
            }
        }
    }

    // 2. マシン設定のコメント工具名ルールを定義順に評価（環境固有ロジックをハードコードしない）
    for rule in rules {
        if !rule.enabled {
            continue;
        }
        let pfx = normalize_comment_for_tool_extract(rule.prefix.trim());
        if pfx.is_empty() {
            continue;
        }
        let shape_opt = if rule.shape.is_empty() {
            None
        } else {
            Some(rule.shape.clone())
        };

        if rule.mode == "fixed_diameter" {
            if rule.fixed_diameter > 0.0 && rule.fixed_diameter < 500.0 {
                let matched = coarse_tokens
                    .iter()
                    .any(|tok| matches_fixed_prefix_token(tok, &pfx))
                    || matches_fixed_prefix_token(upper.trim(), &pfx);
                if matched {
                    return Some((rule.fixed_diameter, shape_opt));
                }
            }
        } else {
            // prefix_number: プレフィックス直後の数値 × multiplier
            let mult = if rule.multiplier > 0.0 && rule.multiplier.is_finite() {
                rule.multiplier
            } else {
                1.0
            };
            for tok in &candidate_tokens {
                if let Some(rest) = tok.strip_prefix(pfx.as_str()) {
                    if let Some(val) = parse_strict_tool_number(rest) {
                        let dia = val * mult;
                        if dia > 0.0 && dia < 500.0 {
                            return Some((dia, shape_opt));
                        }
                    }
                }
            }
        }
    }

    None
}

/// 先頭の区切り記号（'-'や'='）を許容しつつ、先頭の数値（外径・半径）を抽出
/// 後ろに刃長・補正・板厚・刃数・コーナーR 等が連続する工具名
/// （例: `ST8-60L-H11-50T`, `R6-80L-H12`, `EM10R0.5-4F`, `DR6.5*50L`）にも対応
fn parse_strict_tool_number(s: &str) -> Option<f64> {
    let cleaned = s.trim_start_matches(['-', '=']);
    if cleaned.is_empty() || !cleaned.as_bytes()[0].is_ascii_digit() {
        return None;
    }
    let mut num_end = 0usize;
    let mut dot_seen = false;
    for (idx, ch) in cleaned.char_indices() {
        if ch.is_ascii_digit() {
            num_end = idx + ch.len_utf8();
        } else if ch == '.' && !dot_seen {
            dot_seen = true;
            num_end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    if num_end == 0 {
        return None;
    }
    let rest = &cleaned[num_end..];
    // 数値の直後が空・MM・区切り記号・一般的な工具仕様サフィックス(L/X/H/T/F/R)であれば採用（英単語途中の誤爆を防止）
    let rest_ok = rest.is_empty()
        || rest == "MM"
        || rest.starts_with('-')
        || rest.starts_with('*')
        || rest.starts_with('(')
        || rest.starts_with('/')
        || rest.starts_with('L')
        || rest.starts_with('X')
        || rest.starts_with('H')
        || rest.starts_with('T')
        || rest.starts_with('F')
        || rest.starts_with('R');
    if !rest_ok {
        return None;
    }
    cleaned[..num_end].parse::<f64>().ok()
}

fn parse_leading_number(s: &str) -> Option<f64> {
    let mut end = 0;
    let mut dot_seen = false;
    let mut sign_seen = false;
    for (idx, ch) in s.char_indices() {
        if idx == 0 && (ch == '+' || ch == '-') && !sign_seen {
            sign_seen = true;
            end = idx + ch.len_utf8();
        } else if ch.is_ascii_digit() {
            end = idx + ch.len_utf8();
        } else if ch == '.' && !dot_seen {
            dot_seen = true;
            end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    if end == 0 {
        return None;
    }
    s[..end].parse::<f64>().ok()
}

/// ブロック列全体から工具情報・D番号オフセット・初期座標のコメントヒントを収集する
/// 対応する主なコメント書式:
/// - `(INIT=X0.Y0.Z50.)`
/// - `(T=1 DIA=10. NAME=EMS)`
/// - `(D=1 OFFSET=2.7)` (半径オフセット -> 直径 5.4mm)
pub fn collect_comment_hints(
    blocks: &[NcBlock],
    mode: ToolChangeMode,
    rules: &[ToolCommentRule],
) -> ExtractedHints {
    let mut hints = ExtractedHints::default();
    let mut current_tool: Option<u32> = None;
    let use_atc_spindle = matches!(mode, ToolChangeMode::Auto | ToolChangeMode::AtcSpindle);
    // M06T1XX でATC装着されてから M05 で終了するまで、主軸T01等のコメントをそのATC工具番号へ紐付ける
    let mut active_atc_tool: Option<u32> = None;
    // 現在のメインO番号（O番号単位の工具抽出用）
    let mut cur_prog = "MAIN".to_string();

    for block in blocks {
        if let Some(prog) = block
            .caller_program_number
            .as_ref()
            .or(block.program_number.as_ref())
        {
            if *prog != cur_prog {
                cur_prog = prog.clone();
                // 別のO番号へ切り替わったら前プログラムの工具文脈をリセット
                current_tool = None;
                active_atc_tool = None;
            }
        }
        let mut block_has_m06 = false;
        let mut block_has_m05 = false;
        let mut block_t_num: Option<u32> = None;
        for w in &block.words {
            if w.letter == 'M' {
                let m = w.value.round() as u32;
                if m == 6 {
                    block_has_m06 = true;
                } else if m == 5 {
                    block_has_m05 = true;
                }
            }
            if w.letter == 'T' {
                let tn = w.value.round().max(0.0) as u32;
                block_t_num = Some(tn);
                current_tool = Some(tn);
            }
        }
        if use_atc_spindle {
            if block_has_m05 {
                active_atc_tool = None;
            }
            if block_has_m06 {
                active_atc_tool = block_t_num.or(current_tool);
            }
        }

        for c in &block.comments {
            let upper = c.to_ascii_uppercase();

            // 1. (INIT=X0.Y0.Z50.)
            if let Some(pos) = upper.find("INIT=") {
                let tail = &upper[pos + 5..];
                let init_block = parse_single_line(0, tail, false);
                let mut x = 0.0;
                let mut y = 0.0;
                let mut z = 100.0;
                let mut any = false;
                for w in init_block.words {
                    match w.letter {
                        'X' => {
                            x = w.value;
                            any = true;
                        }
                        'Y' => {
                            y = w.value;
                            any = true;
                        }
                        'Z' => {
                            z = w.value;
                            any = true;
                        }
                        _ => {}
                    }
                }
                if any {
                    hints.init_pos = Some(Point3::new(x, y, z));
                }
                continue;
            }

            // 2. (D=1 OFFSET=2.7) -> 半径オフセット * 2 = 直径
            if let Some(d_pos) = upper.find("D=") {
                if let Some(off_pos) = upper.find("OFFSET=") {
                    if let (Some(d_num_f), Some(off_val)) = (
                        parse_leading_number(upper[d_pos + 2..].trim_start()),
                        parse_leading_number(upper[off_pos + 7..].trim_start()),
                    ) {
                        let d_num = d_num_f.round().max(0.0) as u32;
                        if d_num > 0 && off_val >= 0.0 {
                            hints.d_diameters.insert(d_num, off_val * 2.0);
                            hints
                                .by_program
                                .entry(cur_prog.clone())
                                .or_default()
                                .d_diameters
                                .insert(d_num, off_val * 2.0);
                            continue;
                        }
                    }
                }
            }

            // 3. (T=1 DIA=10. NAME=EMS) や T01(ST28) / T01(ST8-60L-H11-50T)
            let mut explicit_t_eq: Option<u32> = None;
            let mut explicit_comment_tool: Option<u32> = None;
            if let Some(t_pos) = upper.find("T=") {
                if let Some(tn_f) = parse_leading_number(upper[t_pos + 2..].trim_start()) {
                    let tn = tn_f.round().max(0.0) as u32;
                    if tn > 0 {
                        explicit_t_eq = Some(tn);
                    }
                }
            } else {
                for tok in upper.split_whitespace() {
                    if let Some(rest) = tok.strip_prefix('T') {
                        if let Ok(tn) = rest.trim_end_matches([',', ':']).parse::<u32>() {
                            if tn > 0 {
                                explicit_comment_tool = Some(tn);
                                break;
                            }
                        }
                    }
                }
            }

            // ATC+主軸モード時は M06〜M05 区間のコメントを主軸番号ではなく ATC 工具番号へ紐付ける
            // （明示的な `T=` 書式のみ最優先とし、コメント内の補足 `T50` 等で ATC 工具番号を上書きしない）
            let target_tool = if use_atc_spindle {
                explicit_t_eq
                    .or(active_atc_tool)
                    .or(explicit_comment_tool)
                    .or(current_tool)
            } else {
                explicit_t_eq.or(explicit_comment_tool).or(current_tool)
            };

            if let Some(t) = target_tool {
                if t > 0 {
                    let prog_hints = hints.by_program.entry(cur_prog.clone()).or_default();
                    if let Some((dia, shape_opt)) = extract_tool_spec_from_comment(c, rules) {
                        // 工具径が抽出できたコメントを工具名として優先登録（事前の一般コメントより優先）
                        hints.tool_comments.insert(t, c.clone());
                        hints.tool_diameters.entry(t).or_insert(dia);
                        prog_hints.tool_comments.insert(t, c.clone());
                        prog_hints.tool_diameters.entry(t).or_insert(dia);
                        if let Some(shape) = shape_opt {
                            hints.tool_shapes.entry(t).or_insert(shape.clone());
                            prog_hints.tool_shapes.entry(t).or_insert(shape);
                        }
                    } else {
                        hints.tool_comments.entry(t).or_insert_with(|| c.clone());
                        prog_hints
                            .tool_comments
                            .entry(t)
                            .or_insert_with(|| c.clone());
                    }
                }
            }
        }
    }

    hints
}

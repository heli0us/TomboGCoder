use crate::compensation::apply_cutter_compensation;
use crate::geometry::{resolve_arc, tessellate_arc, EPS};
use crate::macro_engine::expand_program;
use crate::models::{
    BoundingBox, CutterCompMode, CycleTimeSummary, Diagnostic, DiagnosticSeverity, MachineConfig,
    ModalSnapshot, MotionType, ParseResult, PathSegment, Plane, Point3, ProgramMeta,
    ToolChangeMode, ToolSpec, ToolSummary,
};
use crate::parser::{
    collect_comment_hints, extract_tool_spec_from_comment, parse_single_line, NcBlock,
};
use crate::syntax_check::check_source_syntax;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CannedCycle {
    None,
    G73, // 高速深穴
    G74, // 左タップ
    G76, // 精ボーリング
    G81, // ドリル
    G82, // カウンタボーリング（ドウェル付）
    G83, // 深穴ペックドリル
    G84, // 右タップ
    G85, // ボーリング（切削戻り）
    G86, // ボーリング（早送り戻り）
    G89, // ボーリング（ドウェル＋切削戻り）
}

impl CannedCycle {
    fn code_str(self) -> &'static str {
        match self {
            CannedCycle::None => "G80",
            CannedCycle::G73 => "G73",
            CannedCycle::G74 => "G74",
            CannedCycle::G76 => "G76",
            CannedCycle::G81 => "G81",
            CannedCycle::G82 => "G82",
            CannedCycle::G83 => "G83",
            CannedCycle::G84 => "G84",
            CannedCycle::G85 => "G85",
            CannedCycle::G86 => "G86",
            CannedCycle::G89 => "G89",
        }
    }
}

/// シミュレータの内部モーダル状態
struct SimState {
    /// 現在のワーク座標（出力表示用の基準座標系位置）
    pos: Point3,
    /// ワーク座標系オフセット（G54〜G59）
    work_offset_name: String,
    work_offset: Point3,
    /// ローカル座標系オフセット（G52）
    local_offset: Point3,
    /// G92 シフト
    g92_offset: Point3,
    /// Z軸が G28/G30（または初期状態）の仮機械原点(Z=100.0)に待機中か
    z_at_machine_home: bool,
    /// モーダル移動 (0, 1, 2, 3)
    motion_mode: u8,
    plane: Plane,
    absolute: bool, // true=G90, false=G91
    inch_mode: bool,
    comp_mode: CutterCompMode,
    length_comp_code: String,
    h_number: u32,
    /// 工具交換後に新しい H 補正／G49 が未指定のまま前工具の G43/G44 を引きずっているか
    h_stale_after_tool_change: bool,
    /// 現工具に対する前工具H引きずり警告を出力済みか
    warned_stale_h_for_tool: bool,
    d_number: u32,
    tool_number: u32,
    staged_tool: Option<u32>,
    has_m06_in_program: bool,
    /// M06 でATC工具を主軸装着してから M05 で終了するまでの区間フラグ
    atc_spindle_active: bool,
    /// T01(ST28) のような行コメントから動的にセットされた現在工具仕様
    inline_tool_override: Option<ToolSpec>,
    feed_rate: f64,
    spindle_speed: f64,
    program_number: String,
    caller_program_number: String,
    /// 固定サイクル状態
    canned: CannedCycle,
    canned_retract_initial: bool, // true=G98, false=G99
    canned_initial_z: f64,
    canned_r: f64,
    canned_z: f64,
    canned_q: f64,
    canned_p_sec: f64,
    /// C 軸現在角度 (deg) と C 軸指令の有無
    c_angle_deg: f64,
    has_c_axis_cmd: bool,
}

impl SimState {
    fn new(config: &MachineConfig, init_pos: Option<Point3>, has_m06: bool) -> Self {
        let g54 = config
            .work_offsets
            .get("G54")
            .copied()
            .unwrap_or_else(Point3::zero);
        let start_pos = init_pos.unwrap_or_else(|| Point3::new(0.0, 0.0, 100.0));
        Self {
            pos: start_pos,
            work_offset_name: "G54".to_string(),
            work_offset: g54,
            local_offset: Point3::zero(),
            g92_offset: Point3::zero(),
            z_at_machine_home: init_pos.is_none(),
            motion_mode: 0,
            plane: Plane::G17,
            absolute: true,
            inch_mode: false,
            comp_mode: CutterCompMode::Off,
            length_comp_code: "G49".to_string(),
            h_number: 0,
            h_stale_after_tool_change: false,
            warned_stale_h_for_tool: false,
            d_number: 0,
            tool_number: 0,
            staged_tool: None,
            has_m06_in_program: has_m06,
            atc_spindle_active: false,
            inline_tool_override: None,
            feed_rate: 0.0,
            spindle_speed: 0.0,
            program_number: "MAIN".to_string(),
            caller_program_number: "MAIN".to_string(),
            canned: CannedCycle::None,
            canned_retract_initial: true,
            canned_initial_z: start_pos.z,
            canned_r: 0.0,
            canned_z: 0.0,
            canned_q: 0.0,
            canned_p_sec: 0.0,
            c_angle_deg: 0.0,
            has_c_axis_cmd: false,
        }
    }

    fn unit_scale(&self) -> f64 {
        if self.inch_mode { 25.4 } else { 1.0 }
    }

    fn snapshot(
        &self,
        effective_tools: &HashMap<u32, ToolSpec>,
        effective_diameters: &HashMap<u32, f64>,
    ) -> ModalSnapshot {
        let motion_code = match self.motion_mode {
            0 => "G00",
            1 => "G01",
            2 => "G02",
            3 => "G03",
            _ => "G00",
        }
        .to_string();

        let t_spec = self
            .inline_tool_override
            .as_ref()
            .or_else(|| effective_tools.get(&self.tool_number));
        let eff_spec = effective_tools.get(&self.tool_number);
        let tool_diameter = t_spec
            .map(|s| s.diameter)
            .filter(|&d| d > 0.0)
            .or_else(|| effective_diameters.get(&self.d_number).copied())
            .or_else(|| effective_diameters.get(&self.tool_number).copied())
            .unwrap_or(0.0);
        let tool_center_offset = t_spec
            .map(|s| s.center_offset)
            .filter(|&v| v.abs() > 1e-9)
            .or_else(|| eff_spec.map(|s| s.center_offset))
            .unwrap_or(0.0);
        let tool_shape = match t_spec.map(|s| s.shape.as_str()) {
            Some("saw") => "saw".to_string(),
            Some(other) => {
                // マシン設定側で明示的に丸ノコ(saw)へ指定されていればコメント抽出時も維持
                if eff_spec.is_some_and(|s| s.shape == "saw") {
                    "saw".to_string()
                } else {
                    other.to_string()
                }
            }
            None => "endmill".to_string(),
        };

        ModalSnapshot {
            motion_code,
            plane: self.plane,
            distance_mode: if self.absolute {
                "G90".to_string()
            } else {
                "G91".to_string()
            },
            work_offset: self.work_offset_name.clone(),
            comp_mode: self.comp_mode,
            length_comp: self.length_comp_code.clone(),
            canned_cycle: self.canned.code_str().to_string(),
            unit_mode: if self.inch_mode {
                "G20".to_string()
            } else {
                "G21".to_string()
            },
            feed_rate: self.feed_rate,
            spindle_speed: self.spindle_speed,
            tool_number: self.tool_number,
            d_number: self.d_number,
            h_number: self.h_number,
            tool_diameter,
            tool_shape,
            tool_name: t_spec.map(|s| s.name.clone()).unwrap_or_default(),
            tool_center_offset,
            c_angle_deg: self.c_angle_deg,
            has_c_axis_cmd: self.has_c_axis_cmd,
        }
    }
}

/// コメント文字列から汎用キーワードで工具形状を推測する（ルール未指定時のフォールバック）
fn guess_tool_shape(comment: &str) -> String {
    let u = comment.to_ascii_uppercase();
    if u.contains("SAW") || comment.contains("丸ノコ") || comment.contains("ノコ") {
        "saw".to_string()
    } else if u.contains("BALL") || u.contains("BEM") || u.contains("Rボール") || u.contains("ボール") {
        "ball".to_string()
    } else if u.contains("DRILL") || u.contains("DRN") || u.contains("ドリル") {
        "drill".to_string()
    } else if u.contains("CDA")
        || u.contains("CENTER")
        || u.contains("CHAMFER")
        || u.contains("TAPER")
        || u.contains("面取")
        || u.contains("センター")
    {
        "chamfer".to_string()
    } else if u.contains("TAP") || u.contains("タップ") {
        "tap".to_string()
    } else {
        "endmill".to_string()
    }
}

/// O番号キーの正規化（macro_engine 側と合わせて "O0123" -> "O123" へ統一）
fn normalize_program_key(prog: &str) -> String {
    let trimmed = prog.trim();
    if let Some(rest) = trimmed
        .strip_prefix('O')
        .or_else(|| trimmed.strip_prefix('o'))
    {
        if let Ok(num) = rest.parse::<u32>() {
            return format!("O{}", num);
        }
    }
    trimmed.to_ascii_uppercase()
}

/// 生ソースコードから各 O番号行のコメント (例: `O0123(DRAW.NO.COMMENT)`) と正確な先頭行番号を抽出する
fn collect_program_metas_from_source(
    source: &str,
    optional_block_skip: bool,
) -> HashMap<String, ProgramMeta> {
    let mut map: HashMap<String, ProgramMeta> = HashMap::new();
    let mut pending_comment_for: Option<String> = None;

    for (idx, raw_line) in source.lines().enumerate() {
        let line_no = idx + 1;
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed == "%" {
            continue;
        }
        let parsed = parse_single_line(line_no, raw_line, optional_block_skip);
        if parsed.skipped {
            continue;
        }
        if let Some(prog) = parsed.program_number {
            let key = normalize_program_key(&prog);
            let inline_comment = parsed.comments.join(" ").trim().to_string();
            let needs_next_comment = inline_comment.is_empty();
            map.entry(key.clone()).or_insert(ProgramMeta {
                program_number: key.clone(),
                comment: inline_comment,
                start_line: line_no,
            });
            pending_comment_for = if needs_next_comment { Some(key) } else { None };
            continue;
        }

        // O番号行に同行コメントが無かった場合、直後の単独コメント行をプログラムコメントとして補完
        if let Some(target_prog) = pending_comment_for.take() {
            if parsed.words.is_empty() && !parsed.comments.is_empty() {
                let next_comment = parsed.comments.join(" ").trim().to_string();
                if !next_comment.is_empty() {
                    if let Some(meta) = map.get_mut(&target_prog) {
                        if meta.comment.is_empty() {
                            meta.comment = next_comment;
                        }
                    }
                }
            }
        }
    }

    map
}

/// NCソースコードを解析し、プログラムパス・工具径補正パス・サイクルタイム・診断を返す
pub fn simulate_nc(source: &str, config: &MachineConfig, file_path: Option<&str>) -> ParseResult {
    let line_count = source.lines().count();
    let mut diagnostics: Vec<Diagnostic> = Vec::new();
    // 静的構文エラー・無意味コードチェック（括弧未閉じ・全角混入・値欠損・重複アドレス・G競合・終端欠落等）
    check_source_syntax(source, config.optional_block_skip, &mut diagnostics);
    let source_program_metas =
        collect_program_metas_from_source(source, config.optional_block_skip);

    // サブプログラム (M98/M99) およびカスタムマクロB (変数・式・制御構文・G65) を展開
    let expanded = expand_program(
        source,
        config.optional_block_skip,
        file_path,
        &config.subprogram_dirs,
        &config.sim_replace_rules,
        &mut diagnostics,
    );
    let blocks = expanded.blocks;
    let expanded_block_count = blocks.len();

    let hints = collect_comment_hints(
        &blocks,
        config.tool_change_mode,
        &config.tool_comment_rules,
    );
    let has_m06 = blocks
        .iter()
        .any(|b| b.words.iter().any(|w| w.letter == 'M' && w.value.round() as u32 == 6));

    // コメントから抽出した T番号 ToolSpec を組み立てる（全体およびO番号別）
    let mut extracted_tools: HashMap<u32, ToolSpec> = HashMap::new();
    for (&t_num, &dia) in &hints.tool_diameters {
        let comment = hints.tool_comments.get(&t_num).cloned().unwrap_or_default();
        let manual_tool = config.tools.get(&t_num);
        let shape = if manual_tool.is_some_and(|m| m.shape == "saw") {
            "saw".to_string()
        } else {
            hints
                .tool_shapes
                .get(&t_num)
                .cloned()
                .unwrap_or_else(|| guess_tool_shape(&comment))
        };
        extracted_tools.insert(
            t_num,
            ToolSpec {
                diameter: dia,
                shape,
                name: comment,
                center_offset: manual_tool.map(|m| m.center_offset).unwrap_or(0.0),
            },
        );
    }

    let mut extracted_tools_by_program: HashMap<String, HashMap<u32, ToolSpec>> = HashMap::new();
    let mut extracted_tool_diameters_by_program: HashMap<String, HashMap<u32, f64>> =
        HashMap::new();
    for (prog, p_hints) in &hints.by_program {
        let mut prog_tools: HashMap<u32, ToolSpec> = HashMap::new();
        for (&t_num, &dia) in &p_hints.tool_diameters {
            let comment = p_hints
                .tool_comments
                .get(&t_num)
                .cloned()
                .unwrap_or_default();
            let manual_tool = config.tools.get(&t_num);
            let shape = if manual_tool.is_some_and(|m| m.shape == "saw") {
                "saw".to_string()
            } else {
                p_hints
                    .tool_shapes
                    .get(&t_num)
                    .cloned()
                    .unwrap_or_else(|| guess_tool_shape(&comment))
            };
            prog_tools.insert(
                t_num,
                ToolSpec {
                    diameter: dia,
                    shape,
                    name: comment,
                    center_offset: manual_tool.map(|m| m.center_offset).unwrap_or(0.0),
                },
            );
        }
        if !prog_tools.is_empty() {
            extracted_tools_by_program.insert(prog.clone(), prog_tools);
        }
        if !p_hints.d_diameters.is_empty() {
            extracted_tool_diameters_by_program.insert(prog.clone(), p_hints.d_diameters.clone());
        }
    }

    // 有効な T番号->ToolSpec マップ（config.tools が基本、auto_extract_diameter ONならコメント抽出を優先反映）
    let mut effective_tools = config.tools.clone();
    if config.auto_extract_diameter {
        for (t_num, spec) in &extracted_tools {
            effective_tools.insert(*t_num, spec.clone());
        }
    }

    // 有効なD番号->直径マップ（D番号未登録時は T番号工具径にもフォールバック可能にする）
    let mut effective_diameters = config.tool_diameters.clone();
    for (&t_num, spec) in &effective_tools {
        effective_diameters.entry(t_num).or_insert(spec.diameter);
    }
    let extracted_d_only = hints.d_diameters.clone();
    if config.auto_extract_diameter {
        for (&d_num, &dia) in &hints.d_diameters {
            effective_diameters.insert(d_num, dia);
        }
    }

    // O番号ごとの有効工具・径マップ（シミュレーション中にO番号が切り替わると自動再装填する）
    let mut effective_tools_by_program: HashMap<String, HashMap<u32, ToolSpec>> = HashMap::new();
    let mut effective_diameters_by_program: HashMap<String, HashMap<u32, f64>> = HashMap::new();
    for prog in hints.by_program.keys() {
        let mut p_eff_tools = config.tools.clone();
        if config.auto_extract_diameter {
            if let Some(p_ext) = extracted_tools_by_program.get(prog) {
                for (t_num, spec) in p_ext {
                    p_eff_tools.insert(*t_num, spec.clone());
                }
            }
        }
        let mut p_eff_dias = config.tool_diameters.clone();
        for (&t_num, spec) in &p_eff_tools {
            p_eff_dias.entry(t_num).or_insert(spec.diameter);
        }
        if config.auto_extract_diameter {
            if let Some(p_d) = extracted_tool_diameters_by_program.get(prog) {
                for (&d_num, &dia) in p_d {
                    p_eff_dias.insert(d_num, dia);
                }
            }
        }
        effective_tools_by_program.insert(prog.clone(), p_eff_tools);
        effective_diameters_by_program.insert(prog.clone(), p_eff_dias);
    }

    let mut state = SimState::new(config, hints.init_pos, has_m06);
    let mut program_segments: Vec<PathSegment> = Vec::new();
    let mut seg_id = 0usize;

    let mut detected_tools: BTreeSet<u32> = BTreeSet::new();
    let mut detected_h_numbers: BTreeSet<u32> = BTreeSet::new();
    let mut detected_d_numbers: BTreeSet<u32> = BTreeSet::new();
    let mut detected_programs: Vec<String> = Vec::new();
    let mut detected_programs_set: HashSet<String> = HashSet::new();
    let mut block_program_first_line: HashMap<String, usize> = HashMap::new();

    for block in &blocks {
        if block.skipped {
            continue;
        }
        if let Some(prog) = &block.program_number {
            let next_caller = block
                .caller_program_number
                .clone()
                .unwrap_or_else(|| prog.clone());
            if next_caller != state.caller_program_number {
                // O番号が切り替わったら前プログラムの動的コメント工具上書きをクリア
                state.inline_tool_override = None;
            }
            state.program_number = prog.clone();
            state.caller_program_number = next_caller;
            if detected_programs_set.insert(prog.clone()) {
                detected_programs.push(prog.clone());
            }
            block_program_first_line
                .entry(prog.clone())
                .or_insert(block.line_number);
        }
        if block.words.is_empty() {
            // 単独コメント行に工具名（例: `(ST8-60L-H11-50T)`）が書かれている場合も動的反映
            if config.auto_extract_diameter && !block.comments.is_empty() {
                for c in &block.comments {
                    if let Some((dia, shape_opt)) =
                        extract_tool_spec_from_comment(c, &config.tool_comment_rules)
                    {
                        let manual_tool = config.tools.get(&state.tool_number);
                        state.inline_tool_override = Some(ToolSpec {
                            diameter: dia,
                            shape: shape_opt.unwrap_or_else(|| guess_tool_shape(c)),
                            name: c.clone(),
                            center_offset: manual_tool.map(|m| m.center_offset).unwrap_or(0.0),
                        });
                        break;
                    }
                }
            }
            continue;
        }

        // 現在のメインO番号に紐づく自動抽出工具マップへ切り替え（未登録時はマシン基本設定を使用）
        let cur_effective_tools = effective_tools_by_program
            .get(&state.caller_program_number)
            .unwrap_or(&effective_tools);
        let cur_effective_diameters = effective_diameters_by_program
            .get(&state.caller_program_number)
            .unwrap_or(&effective_diameters);

        let seg_start_idx = program_segments.len();
        execute_block(
            block,
            config,
            cur_effective_tools,
            cur_effective_diameters,
            &mut state,
            &mut program_segments,
            &mut seg_id,
            &mut diagnostics,
            &mut detected_tools,
            &mut detected_h_numbers,
            &mut detected_d_numbers,
        );

        // M02/M30（プログラム終了）でローカル・G92オフセットをリセットし、後続O番号への汚染を防止
        let ends_program = block
            .words
            .iter()
            .any(|w| w.letter == 'M' && matches!(w.value.round() as u32, 2 | 30));
        if ends_program {
            state.local_offset = Point3::zero();
            state.g92_offset = Point3::zero();
            state.inline_tool_override = None;
        }

        // 工具交換後に G49 解除や新しい G43/G44 Hxx 指定がないまま切削に入った場合は警告
        if state.h_stale_after_tool_change && !state.warned_stale_h_for_tool {
            let cut_seg = program_segments[seg_start_idx..].iter().find(|s| {
                matches!(
                    s.motion_type,
                    MotionType::Linear
                        | MotionType::ArcCw
                        | MotionType::ArcCcw
                        | MotionType::CannedFeed
                )
            });
            if let Some(seg) = cut_seg {
                state.warned_stale_h_for_tool = true;
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    line_number: seg.line_number,
                    code: "H_COMP_STALE_AFTER_TOOL_CHANGE".to_string(),
                    message: format!(
                        "T{:02} へ交換後、新しい H 補正が指定されないまま前工具の {} H{:02} で切削しています",
                        seg.tool_number, seg.modal_state.length_comp, seg.h_number
                    ),
                });
            }
        }
    }

    // 工具長補正 (H) の掛け忘れ診断：プログラム内で G43/G44 Hxx が使われている運用なのに
    // G49 のまま切削動作を行った工具があれば警告する
    if !detected_h_numbers.is_empty() {
        let mut warned_missing_h_tools: HashSet<(String, u32)> = HashSet::new();
        for seg in &program_segments {
            let is_cut = matches!(
                seg.motion_type,
                MotionType::Linear
                    | MotionType::ArcCw
                    | MotionType::ArcCcw
                    | MotionType::CannedFeed
            );
            if !is_cut {
                continue;
            }
            if seg.modal_state.length_comp == "G49" || seg.h_number == 0 {
                let key = (seg.program_number.clone(), seg.tool_number);
                if warned_missing_h_tools.insert(key) {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Warning,
                        line_number: seg.line_number,
                        code: "H_COMP_NOT_ACTIVE_ON_CUT".to_string(),
                        message: format!(
                            "T{:02} の切削開始時に工具長補正 (G43/G44 H) が無効 (G49) です。Z方向干渉に注意してください",
                            seg.tool_number
                        ),
                    });
                }
            }
        }
    }

    // 工具径補正 (G40/G41/G42) を適用して補正後パスを生成
    let mut compensated_segments = apply_cutter_compensation(
        &program_segments,
        config,
        &effective_diameters,
        &effective_diameters_by_program,
        &mut diagnostics,
    );

    // プログラムパス・補正パス双方にサイクルタイムを計算付与（集計基準は実際の工具中心移動である補正後パス）
    assign_timings(&mut program_segments, config);
    let cycle_time = compute_cycle_time_summary(
        &mut compensated_segments,
        config,
        &effective_tools,
        &effective_diameters,
        &hints.tool_comments,
    );

    let bounding_box = compute_bounding_box(&program_segments, &compensated_segments);

    if detected_programs.is_empty() {
        detected_programs.push("MAIN".to_string());
    }

    let program_metas: Vec<ProgramMeta> = detected_programs
        .iter()
        .map(|prog| {
            let key = normalize_program_key(prog);
            if let Some(meta) = source_program_metas.get(&key) {
                ProgramMeta {
                    program_number: prog.clone(),
                    comment: meta.comment.clone(),
                    start_line: meta.start_line,
                }
            } else {
                ProgramMeta {
                    program_number: prog.clone(),
                    comment: String::new(),
                    start_line: *block_program_first_line.get(prog).unwrap_or(&1),
                }
            }
        })
        .collect();

    ParseResult {
        program_segments,
        compensated_segments,
        diagnostics,
        bounding_box,
        cycle_time,
        detected_tools: detected_tools.into_iter().collect(),
        detected_h_numbers: detected_h_numbers.into_iter().collect(),
        detected_d_numbers: detected_d_numbers.into_iter().collect(),
        detected_programs,
        program_sub_calls: expanded.program_sub_calls,
        program_metas,
        extracted_tool_diameters: extracted_d_only,
        extracted_tools,
        extracted_tool_diameters_by_program,
        extracted_tools_by_program,
        macro_variables: expanded.variables,
        expanded_block_count,
        line_count,
    }
}

#[allow(clippy::too_many_arguments)]
fn execute_block(
    block: &NcBlock,
    config: &MachineConfig,
    effective_tools: &HashMap<u32, ToolSpec>,
    effective_diameters: &HashMap<u32, f64>,
    state: &mut SimState,
    segments: &mut Vec<PathSegment>,
    seg_id: &mut usize,
    diagnostics: &mut Vec<Diagnostic>,
    detected_tools: &mut BTreeSet<u32>,
    detected_h_numbers: &mut BTreeSet<u32>,
    detected_d_numbers: &mut BTreeSet<u32>,
) {
    // ワードを分類抽出
    let mut g_codes: Vec<f64> = Vec::new();
    let mut m_codes: Vec<u32> = Vec::new();
    let mut x_val: Option<f64> = None;
    let mut y_val: Option<f64> = None;
    let mut z_val: Option<f64> = None;
    let mut c_val: Option<f64> = None;
    let mut i_val: Option<f64> = None;
    let mut j_val: Option<f64> = None;
    let mut k_val: Option<f64> = None;
    let mut r_val: Option<f64> = None;
    let mut p_val: Option<f64> = None;
    let mut q_val: Option<f64> = None;
    let mut l_val: Option<u32> = None;

    for w in &block.words {
        match w.letter {
            'G' => g_codes.push(w.value),
            'M' => m_codes.push(w.value.round().max(0.0) as u32),
            'X' => x_val = Some(w.value),
            'Y' => y_val = Some(w.value),
            'Z' => z_val = Some(w.value),
            'C' => c_val = Some(w.value),
            'I' => i_val = Some(w.value),
            'J' => j_val = Some(w.value),
            'K' => k_val = Some(w.value),
            'R' => r_val = Some(w.value),
            'P' => p_val = Some(w.value),
            'Q' => q_val = Some(w.value),
            'L' => l_val = Some(w.value.round().max(0.0) as u32),
            'F' => state.feed_rate = w.value.max(0.0),
            'S' => state.spindle_speed = w.value.max(0.0),
            'T' => {
                let tn = w.value.round().max(0.0) as u32;
                let use_atc_spindle = matches!(
                    config.tool_change_mode,
                    ToolChangeMode::Auto | ToolChangeMode::AtcSpindle
                );
                if state.has_m06_in_program {
                    if !use_atc_spindle && tn > 0 {
                        // 標準FANUCモードではプリセレクトT番号も検出リストへ登録
                        detected_tools.insert(tn);
                    }
                    state.staged_tool = Some(tn);
                } else {
                    state.tool_number = tn;
                    if tn > 0 {
                        detected_tools.insert(tn);
                    }
                }
            }
            'D' => {
                let dn = w.value.round().max(0.0) as u32;
                state.d_number = dn;
                if dn > 0 {
                    detected_d_numbers.insert(dn);
                }
            }
            'H' => {
                let hn = w.value.round().max(0.0) as u32;
                state.h_number = hn;
                if hn > 0 {
                    detected_h_numbers.insert(hn);
                }
                state.h_stale_after_tool_change = false;
            }
            _ => {}
        }
    }

    // 非モーダルGコードフラグ
    let mut is_dwell = false;
    let mut is_g28 = false;
    let mut is_g30 = false;
    let mut is_g53 = false;
    let mut is_g52 = false;
    let mut is_g92 = false;
    let mut canned_activated = false;

    // 1. モーダルGコードの更新
    for &g in &g_codes {
        let g10 = (g * 10.0).round() as i32;
        match g10 {
            0 => {
                state.motion_mode = 0;
                state.canned = CannedCycle::None;
            }
            10 => {
                state.motion_mode = 1;
                state.canned = CannedCycle::None;
            }
            20 => {
                state.motion_mode = 2;
                state.canned = CannedCycle::None;
            }
            30 => {
                state.motion_mode = 3;
                state.canned = CannedCycle::None;
            }
            40 => is_dwell = true,
            170 => state.plane = Plane::G17,
            180 => state.plane = Plane::G18,
            190 => state.plane = Plane::G19,
            200 => state.inch_mode = true,
            210 => state.inch_mode = false,
            280 => is_g28 = true,
            300 => is_g30 = true,
            400 => state.comp_mode = CutterCompMode::Off,
            410 => state.comp_mode = CutterCompMode::Left,
            420 => state.comp_mode = CutterCompMode::Right,
            430 => {
                state.length_comp_code = "G43".to_string();
                state.h_stale_after_tool_change = false;
                if state.h_number == 0 {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Warning,
                        line_number: block.line_number,
                        code: "H_COMP_MISSING_NUMBER".to_string(),
                        message: "G43（工具長補正+）が指定されていますが、有効な H 番号が指定されていません (H00)".to_string(),
                    });
                }
            }
            440 => {
                state.length_comp_code = "G44".to_string();
                state.h_stale_after_tool_change = false;
                if state.h_number == 0 {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Warning,
                        line_number: block.line_number,
                        code: "H_COMP_MISSING_NUMBER".to_string(),
                        message: "G44（工具長補正-）が指定されていますが、有効な H 番号が指定されていません (H00)".to_string(),
                    });
                }
            }
            490 => {
                state.length_comp_code = "G49".to_string();
                state.h_number = 0;
                state.h_stale_after_tool_change = false;
            }
            520 => is_g52 = true,
            530 => is_g53 = true,
            540..=590 if g10 % 10 == 0 => {
                let name = format!("G{}", g10 / 10);
                state.work_offset = config
                    .work_offsets
                    .get(&name)
                    .copied()
                    .unwrap_or_else(Point3::zero);
                state.work_offset_name = name;
            }
            541 => {
                let p_idx = p_val.unwrap_or(1.0).round() as u32;
                let name = format!("G54.1 P{}", p_idx);
                state.work_offset = config
                    .work_offsets
                    .get(&name)
                    .copied()
                    .unwrap_or_else(Point3::zero);
                state.work_offset_name = name;
            }
            730 => {
                state.canned = CannedCycle::G73;
                canned_activated = true;
            }
            740 => {
                state.canned = CannedCycle::G74;
                canned_activated = true;
            }
            760 => {
                state.canned = CannedCycle::G76;
                canned_activated = true;
            }
            800 => state.canned = CannedCycle::None,
            810 => {
                state.canned = CannedCycle::G81;
                canned_activated = true;
            }
            820 => {
                state.canned = CannedCycle::G82;
                canned_activated = true;
            }
            830 => {
                state.canned = CannedCycle::G83;
                canned_activated = true;
            }
            840 => {
                state.canned = CannedCycle::G84;
                canned_activated = true;
            }
            850 => {
                state.canned = CannedCycle::G85;
                canned_activated = true;
            }
            860 => {
                state.canned = CannedCycle::G86;
                canned_activated = true;
            }
            890 => {
                state.canned = CannedCycle::G89;
                canned_activated = true;
            }
            900 => state.absolute = true,
            910 => state.absolute = false,
            920 => is_g92 = true,
            980 => state.canned_retract_initial = true,
            990 => state.canned_retract_initial = false,
            // 許容される補助Gコード（送りモード等）は警告なし
            940 | 950 | 150 | 160 | 500 | 610 | 640 | 690 => {}
            _ => {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Info,
                    line_number: block.line_number,
                    code: "UNSUPPORTED_GCODE".to_string(),
                    message: format!("未対応の G{} コードは無視されました", g),
                });
            }
        }
    }

    let scale = state.unit_scale();

    let use_atc_spindle = matches!(
        config.tool_change_mode,
        ToolChangeMode::Auto | ToolChangeMode::AtcSpindle
    );

    // M05（主軸停止）で現在のATC工具加工区間を終了（ATC+主軸モード / 自動モード時）
    if use_atc_spindle && m_codes.contains(&5) {
        state.atc_spindle_active = false;
        state.inline_tool_override = None;
    }

    // M05 後に M06 を伴わず別軸（例: T02(C-SAW) → M03S2000）が回転開始した場合はそのT番号を現在工具として有効化
    if use_atc_spindle && (m_codes.contains(&3) || m_codes.contains(&4)) && !state.atc_spindle_active
    {
        if let Some(staged) = state.staged_tool.take() {
            if staged > 0 {
                if state.tool_number != staged {
                    state.tool_number = staged;
                    if state.length_comp_code != "G49" && state.h_number > 0 {
                        state.h_stale_after_tool_change = true;
                    }
                    state.warned_stale_h_for_tool = false;
                }
                detected_tools.insert(staged);
            }
        }
    }

    // 2. 工具交換 (M06) イベント記録（プリセレクト工具を主軸へ装着）
    let mut m06_segment_idx: Option<usize> = None;
    if m_codes.contains(&6) {
        let prev_tool = state.tool_number;
        if let Some(staged) = state.staged_tool.take() {
            state.tool_number = staged;
        }
        if use_atc_spindle {
            state.atc_spindle_active = true;
        }
        // 工具が切り替わった時点で前工具の G43/G44 が残っていれば「H未更新」フラグを立てる
        if state.tool_number != prev_tool {
            if state.length_comp_code != "G49" && state.h_number > 0 {
                state.h_stale_after_tool_change = true;
            }
            state.warned_stale_h_for_tool = false;
        }
        // 新しい工具へ交換されたため前の動的オーバーライドをクリア
        state.inline_tool_override = None;
        if state.tool_number > 0 {
            detected_tools.insert(state.tool_number);
        }
        m06_segment_idx = Some(segments.len());
        segments.push(PathSegment {
            id: *seg_id,
            line_number: block.line_number,
            raw_line: block.raw_line.clone(),
            motion_type: MotionType::ToolChange,
            is_compensated: false,
            comp_mode: state.comp_mode,
            plane: state.plane,
            start: state.pos,
            end: state.pos,
            arc_center: None,
            arc_radius: None,
            arc_cw: None,
            points: vec![state.pos],
            tool_number: state.tool_number,
            d_number: state.d_number,
            h_number: state.h_number,
            program_number: state.program_number.clone(),
            caller_program_number: state.caller_program_number.clone(),
            feed_rate: state.feed_rate,
            spindle_speed: state.spindle_speed,
            length_mm: 0.0,
            duration_sec: config.tool_change_time_sec,
            cumulative_time_sec: 0.0,
            has_m00: false,
            modal_state: state.snapshot(effective_tools, effective_diameters),
        });
        *seg_id += 1;
    }

    // Tワードとコメントが同行にある場合、マシン設定のコメント抽出ルールに従って工具径・形状を動的反映
    // （M06 と同行の `M06 T105 (ST8-60L-H11-50T)` にも対応するため M06 クリア後に評価）
    let has_t_word = block.words.iter().any(|w| w.letter == 'T');
    if config.auto_extract_diameter && has_t_word {
        let mut matched_spec: Option<ToolSpec> = None;
        for c in &block.comments {
            if let Some((dia, shape_opt)) =
                extract_tool_spec_from_comment(c, &config.tool_comment_rules)
            {
                let manual_tool = config.tools.get(&state.tool_number);
                matched_spec = Some(ToolSpec {
                    diameter: dia,
                    shape: shape_opt.unwrap_or_else(|| guess_tool_shape(c)),
                    name: c.clone(),
                    center_offset: manual_tool.map(|m| m.center_offset).unwrap_or(0.0),
                });
                break;
            } else if guess_tool_shape(c) == "saw" {
                // ルール未登録の `(C-SAW)` / `(丸ノコ)` コメントでも自動で丸ノコ形状として認識
                let manual_tool = config.tools.get(&state.tool_number);
                let eff_tool = effective_tools.get(&state.tool_number);
                let fallback_dia = manual_tool
                    .map(|m| m.diameter)
                    .filter(|&d| d > 0.0)
                    .or_else(|| eff_tool.map(|t| t.diameter).filter(|&d| d > 0.0))
                    .unwrap_or(3.2);
                matched_spec = Some(ToolSpec {
                    diameter: fallback_dia,
                    shape: "saw".to_string(),
                    name: c.clone(),
                    center_offset: manual_tool
                        .map(|m| m.center_offset)
                        .or_else(|| eff_tool.map(|t| t.center_offset))
                        .unwrap_or(0.0),
                });
                break;
            }
        }
        if matched_spec.is_some() {
            state.inline_tool_override = matched_spec;
            // 同行 M06 セグメントのスナップショットにも最新工具名を反映
            if let Some(idx) = m06_segment_idx {
                segments[idx].modal_state = state.snapshot(effective_tools, effective_diameters);
            }
        } else if !m_codes.contains(&6) && (!use_atc_spindle || !state.atc_spindle_active) {
            state.inline_tool_override = None;
        }
    }

    // 2.5. プログラムストップ (M00) イベント記録（移動のない単独M00行でもブレイク停止できるよう独立セグメント化）
    if m_codes.contains(&0) {
        segments.push(PathSegment {
            id: *seg_id,
            line_number: block.line_number,
            raw_line: block.raw_line.clone(),
            motion_type: MotionType::Dwell,
            is_compensated: false,
            comp_mode: state.comp_mode,
            plane: state.plane,
            start: state.pos,
            end: state.pos,
            arc_center: None,
            arc_radius: None,
            arc_cw: None,
            points: vec![state.pos],
            tool_number: state.tool_number,
            d_number: state.d_number,
            h_number: state.h_number,
            program_number: state.program_number.clone(),
            caller_program_number: state.caller_program_number.clone(),
            feed_rate: state.feed_rate,
            spindle_speed: state.spindle_speed,
            length_mm: 0.0,
            duration_sec: 0.0,
            cumulative_time_sec: 0.0,
            has_m00: true,
            modal_state: state.snapshot(effective_tools, effective_diameters),
        });
        *seg_id += 1;
    }

    // 3. G52 ローカル座標設定 / G92 座標系設定
    if is_g52 {
        // FANUC仕様: 指定された軸のローカルオフセットのみ更新（省略軸は現在値を保持）。全軸省略の単独G52は全クリア。
        if x_val.is_none() && y_val.is_none() && z_val.is_none() {
            state.local_offset = Point3::zero();
        } else {
            if let Some(x) = x_val {
                state.local_offset.x = x * scale;
            }
            if let Some(y) = y_val {
                state.local_offset.y = y * scale;
            }
            if let Some(z) = z_val {
                state.local_offset.z = z * scale;
            }
        }
        return;
    }
    if is_g92 {
        // FANUC仕様: G92 座標系設定は現在の機械位置を (x + work_offset + local_offset) と一致させる
        if let Some(x) = x_val {
            state.g92_offset.x =
                state.pos.x - (x * scale + state.work_offset.x + state.local_offset.x);
        }
        if let Some(y) = y_val {
            state.g92_offset.y =
                state.pos.y - (y * scale + state.work_offset.y + state.local_offset.y);
        }
        if let Some(z) = z_val {
            if state.z_at_machine_home && z.abs() < EPS {
                // G28/G30 機械原点復帰（または初期仮安全高さ Z=100.0）直後の G92 Z0. は
                // 仮安全高さ +100.0mm をオフセットに焼き込まず、Z座標系シフトを正常にリセットする
                state.g92_offset.z = 0.0;
            } else {
                state.g92_offset.z =
                    state.pos.z - (z * scale + state.work_offset.z + state.local_offset.z);
            }
        }
        if let Some(c) = c_val {
            state.c_angle_deg = c;
            state.has_c_axis_cmd = true;
        }
        return;
    }

    // 4. G04 ドウェル
    if is_dwell {
        let sec = if let Some(x) = x_val {
            x.max(0.0)
        } else if let Some(p) = p_val {
            // FANUC標準: Pはミリ秒（小数点付きなら秒扱いになるケースもあるが通常P1000=1秒）
            if p >= 20.0 { p / 1000.0 } else { p.max(0.0) }
        } else {
            0.0
        };
        if sec > 0.0 {
            segments.push(PathSegment {
                id: *seg_id,
                line_number: block.line_number,
                raw_line: block.raw_line.clone(),
                motion_type: MotionType::Dwell,
                is_compensated: false,
                comp_mode: state.comp_mode,
                plane: state.plane,
                start: state.pos,
                end: state.pos,
                arc_center: None,
                arc_radius: None,
                arc_cw: None,
                points: vec![state.pos],
                tool_number: state.tool_number,
                d_number: state.d_number,
                h_number: state.h_number,
                program_number: state.program_number.clone(),
            caller_program_number: state.caller_program_number.clone(),
                feed_rate: state.feed_rate,
                spindle_speed: state.spindle_speed,
                length_mm: 0.0,
                duration_sec: sec,
                cumulative_time_sec: 0.0,
                has_m00: false,
                modal_state: state.snapshot(effective_tools, effective_diameters),
            });
            *seg_id += 1;
        }
        return;
    }

    // 5. G28 / G30 機械原点復帰
    if is_g28 || is_g30 {
        let prev_c = state.c_angle_deg;
        let c_homed = c_val.is_some();
        if c_homed {
            state.c_angle_deg = 0.0;
            state.has_c_axis_cmd = true;
        }
        let mid = compute_target(state, x_val, y_val, z_val, scale, false);
        let mut emitted = false;
        if state.pos.distance_to(&mid) > EPS {
            push_linear_segment(
                block,
                state,
                effective_tools,
                effective_diameters,
                MotionType::Rapid,
                state.pos,
                mid,
                segments,
                seg_id,
            );
            state.pos = mid;
            emitted = true;
        }
        let mut home = state.pos;
        if x_val.is_some() {
            home.x = 0.0;
        }
        if y_val.is_some() {
            home.y = 0.0;
        }
        if z_val.is_some() {
            home.z = 100.0; // Z機械原点（安全高さ想定）
            state.z_at_machine_home = true;
        }
        if state.pos.distance_to(&home) > EPS {
            push_linear_segment(
                block,
                state,
                effective_tools,
                effective_diameters,
                MotionType::Rapid,
                state.pos,
                home,
                segments,
                seg_id,
            );
            state.pos = home;
            emitted = true;
        }
        // G28C0. などの C 軸単独原点復帰でも旋回ステップを記録して 3D 上で回転を確認可能にする
        if c_homed && !emitted {
            let delta_c = (state.c_angle_deg - prev_c).abs();
            segments.push(PathSegment {
                id: *seg_id,
                line_number: block.line_number,
                raw_line: block.raw_line.clone(),
                motion_type: MotionType::Rapid,
                is_compensated: false,
                comp_mode: state.comp_mode,
                plane: state.plane,
                start: state.pos,
                end: state.pos,
                arc_center: None,
                arc_radius: None,
                arc_cw: None,
                points: vec![state.pos, state.pos],
                tool_number: state.tool_number,
                d_number: state.d_number,
                h_number: state.h_number,
                program_number: state.program_number.clone(),
                caller_program_number: state.caller_program_number.clone(),
                feed_rate: state.feed_rate,
                spindle_speed: state.spindle_speed,
                length_mm: 0.0,
                duration_sec: if delta_c > 1e-3 {
                    (delta_c / 180.0).clamp(0.2, 0.75)
                } else {
                    0.0
                },
                cumulative_time_sec: 0.0,
                has_m00: false,
                modal_state: state.snapshot(effective_tools, effective_diameters),
            });
            *seg_id += 1;
        }
        return;
    }

    // 6. 固定サイクル実行 (G73, G74, G76, G81..G89)
    if state.canned != CannedCycle::None {
        if canned_activated {
            state.canned_initial_z = state.pos.z;
        }
        let offset_z = state.work_offset.z + state.local_offset.z + state.g92_offset.z;
        if let Some(r) = r_val {
            state.canned_r = if state.absolute {
                r * scale + offset_z
            } else {
                state.pos.z + r * scale
            };
        }
        if let Some(z) = z_val {
            state.canned_z = if state.absolute {
                z * scale + offset_z
            } else {
                state.canned_r + z * scale
            };
        }
        if let Some(q) = q_val {
            state.canned_q = (q * scale).abs();
        }
        if let Some(p) = p_val {
            state.canned_p_sec = if p >= 20.0 { p / 1000.0 } else { p.max(0.0) };
        }

        let has_xy = x_val.is_some() || y_val.is_some();
        // FANUC固定サイクルでは K または L で繰返し回数を指定 (K0 / L0 = 穴あけせずモーダル記憶のみ)
        let repeat = l_val
            .or_else(|| k_val.map(|k| k.round().max(0.0) as u32))
            .unwrap_or(1);
        if (has_xy || canned_activated) && repeat > 0 {
            state.z_at_machine_home = false;
            for _ in 0..repeat {
                let hole_xy = compute_target(state, x_val, y_val, None, scale, false);
                expand_canned_cycle(
                    block,
                    state,
                    effective_tools,
                    effective_diameters,
                    hole_xy.x,
                    hole_xy.y,
                    segments,
                    seg_id,
                );
            }
        }
        return;
    }

    // C 軸角度更新（G90 絶対 / G91 増分）
    let prev_c_angle = state.c_angle_deg;
    if let Some(c) = c_val {
        state.c_angle_deg = if state.absolute {
            c
        } else {
            state.c_angle_deg + c
        };
        state.has_c_axis_cmd = true;
    }

    // 7. 通常の移動ブロック (G00 / G01 / G02 / G03) または C 軸単独旋回
    let has_xyz_ijk = x_val.is_some()
        || y_val.is_some()
        || z_val.is_some()
        || i_val.is_some()
        || j_val.is_some()
        || k_val.is_some();
    if !has_xyz_ijk {
        // C 軸単独の旋回ブロック（例: `G00C90.` / `C0.`）をステップ記録
        if c_val.is_some() {
            let delta_c = (state.c_angle_deg - prev_c_angle).abs();
            let motion_type = if state.motion_mode == 1 {
                MotionType::Linear
            } else {
                MotionType::Rapid
            };
            segments.push(PathSegment {
                id: *seg_id,
                line_number: block.line_number,
                raw_line: block.raw_line.clone(),
                motion_type,
                is_compensated: false,
                comp_mode: state.comp_mode,
                plane: state.plane,
                start: state.pos,
                end: state.pos,
                arc_center: None,
                arc_radius: None,
                arc_cw: None,
                points: vec![state.pos, state.pos],
                tool_number: state.tool_number,
                d_number: state.d_number,
                h_number: state.h_number,
                program_number: state.program_number.clone(),
                caller_program_number: state.caller_program_number.clone(),
                feed_rate: state.feed_rate,
                spindle_speed: state.spindle_speed,
                length_mm: 0.0,
                duration_sec: if delta_c > 1e-3 {
                    (delta_c / 180.0).clamp(0.2, 0.75)
                } else {
                    0.0
                },
                cumulative_time_sec: 0.0,
                has_m00: false,
                modal_state: state.snapshot(effective_tools, effective_diameters),
            });
            *seg_id += 1;
        }
        return;
    }

    let start = state.pos;
    let end = compute_target(state, x_val, y_val, z_val, scale, is_g53);
    if z_val.is_some() {
        state.z_at_machine_home = false;
    }

    match state.motion_mode {
        0 => {
            if i_val.is_some() || j_val.is_some() || k_val.is_some() {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    line_number: block.line_number,
                    code: "NOOP_UNUSED_ARC_PARAM".to_string(),
                    message: "早送り (G00) 中に円弧中心パラメータ (I/J/K) が指定されています（無視されます／G02・G03 の書き忘れに注意）".to_string(),
                });
            }
            if start.distance_to(&end) > EPS {
                push_linear_segment(
                    block,
                    state,
                    effective_tools,
                    effective_diameters,
                    MotionType::Rapid,
                    start,
                    end,
                    segments,
                    seg_id,
                );
                state.pos = end;
            } else if c_val.is_none()
                && (x_val.is_some() || y_val.is_some() || z_val.is_some())
                && !block.words.iter().any(|w| {
                    matches!(w.letter, 'M' | 'T' | 'H' | 'D' | 'S')
                        || (w.letter == 'G'
                            && matches!(
                                w.value.round() as i32,
                                4 | 28 | 30 | 40 | 41 | 42 | 43 | 44 | 49 | 52 | 53 | 92
                            ))
                })
            {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Info,
                    line_number: block.line_number,
                    code: "NOOP_ZERO_MOVE".to_string(),
                    message: "現在位置と同一座標への移動指令です（移動量 0mm の無意味ブロック）".to_string(),
                });
            }
        }
        1 => {
            if i_val.is_some() || j_val.is_some() || k_val.is_some() {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Warning,
                    line_number: block.line_number,
                    code: "NOOP_UNUSED_ARC_PARAM".to_string(),
                    message: "直線補間 (G01) 中に円弧中心パラメータ (I/J/K) が指定されています（無視されます／G02・G03 の書き忘れに注意）".to_string(),
                });
            }
            if start.distance_to(&end) > EPS {
                if state.feed_rate <= 0.0 {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Error,
                        line_number: block.line_number,
                        code: "MISSING_FEED".to_string(),
                        message: format!(
                            "送り速度 F が未指定 (F0) のまま切削送り (G01) が指令されています（実機 PS0011 アラーム停止／シミュレーションは F{:.0} を仮適用）",
                            config.default_feed_rate
                        ),
                    });
                }
                // C-SAW (丸ノコ) 使用時：C 軸指令角度と実際の XY 切削方向がズレていないか（横当て・こじり）チェック
                if state.has_c_axis_cmd {
                    let snap = state.snapshot(effective_tools, effective_diameters);
                    if snap.tool_shape == "saw" {
                        let dx = end.x - start.x;
                        let dy = end.y - start.y;
                        if dx.hypot(dy) > 1.0 {
                            let move_deg = dy.atan2(dx).to_degrees();
                            let rem = (move_deg - state.c_angle_deg).rem_euclid(180.0);
                            let err_deg = rem.min(180.0 - rem);
                            if err_deg > 5.0 {
                                let norm_move = move_deg.rem_euclid(180.0);
                                diagnostics.push(Diagnostic {
                                    severity: DiagnosticSeverity::Warning,
                                    line_number: block.line_number,
                                    code: "CSAW_ANGLE_MISMATCH".to_string(),
                                    message: format!(
                                        "C-SAW の C 軸角度 (C{:.1}°) と切削方向 ({:.1}°) が約 {:.1}° ズレています（横当て・刃破損の恐れ）",
                                        state.c_angle_deg, norm_move, err_deg
                                    ),
                                });
                            }
                        }
                    }
                }
                push_linear_segment(
                    block,
                    state,
                    effective_tools,
                    effective_diameters,
                    MotionType::Linear,
                    start,
                    end,
                    segments,
                    seg_id,
                );
                state.pos = end;
            } else if c_val.is_none()
                && (x_val.is_some() || y_val.is_some() || z_val.is_some())
                && !block.words.iter().any(|w| {
                    matches!(w.letter, 'M' | 'T' | 'H' | 'D' | 'S')
                        || (w.letter == 'G'
                            && matches!(
                                w.value.round() as i32,
                                4 | 28 | 30 | 40 | 41 | 42 | 43 | 44 | 49 | 52 | 53 | 92
                            ))
                })
            {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Info,
                    line_number: block.line_number,
                    code: "NOOP_ZERO_MOVE".to_string(),
                    message: "現在位置と同一座標への移動指令です（移動量 0mm の無意味ブロック）".to_string(),
                });
            }
        }
        2 | 3 => {
            if state.feed_rate <= 0.0 {
                diagnostics.push(Diagnostic {
                    severity: DiagnosticSeverity::Error,
                    line_number: block.line_number,
                    code: "MISSING_FEED".to_string(),
                    message: format!(
                        "送り速度 F が未指定 (F0) のまま円弧補間 (G{:02}) が指令されています（実機 PS0011 アラーム停止／シミュレーションは F{:.0} を仮適用）",
                        state.motion_mode, config.default_feed_rate
                    ),
                });
            }
            if state.has_c_axis_cmd {
                let snap = state.snapshot(effective_tools, effective_diameters);
                if snap.tool_shape == "saw" {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Warning,
                        line_number: block.line_number,
                        code: "CSAW_ARC_CUT".to_string(),
                        message: format!(
                            "丸ノコ (C-SAW / C{:.1}°) で円弧補間 (G{:02}) が指令されています（C 軸同期なしではこじり・破損の恐れ）",
                            state.c_angle_deg, state.motion_mode
                        ),
                    });
                }
            }
            let cw = state.motion_mode == 2;
            let ijk = (
                i_val.map(|v| v * scale),
                j_val.map(|v| v * scale),
                k_val.map(|v| v * scale),
            );
            let r_scaled = r_val.map(|v| v * scale);

            match resolve_arc(start, end, state.plane, cw, ijk, r_scaled) {
                Ok(resolved) => {
                    if let Some(warn) = resolved.warning {
                        diagnostics.push(Diagnostic {
                            severity: DiagnosticSeverity::Warning,
                            line_number: block.line_number,
                            code: "ARC_RADIUS_MISMATCH".to_string(),
                            message: warn,
                        });
                    }
                    let (pts, len) = tessellate_arc(
                        start,
                        end,
                        resolved.center,
                        resolved.radius,
                        resolved.sweep_angle,
                        resolved.start_angle,
                        state.plane,
                    );
                    segments.push(PathSegment {
                        id: *seg_id,
                        line_number: block.line_number,
                        raw_line: block.raw_line.clone(),
                        motion_type: if cw {
                            MotionType::ArcCw
                        } else {
                            MotionType::ArcCcw
                        },
                        is_compensated: false,
                        comp_mode: state.comp_mode,
                        plane: state.plane,
                        start,
                        end,
                        arc_center: Some(resolved.center),
                        arc_radius: Some(resolved.radius),
                        arc_cw: Some(cw),
                        points: pts,
                        tool_number: state.tool_number,
                        d_number: state.d_number,
                        h_number: state.h_number,
                        program_number: state.program_number.clone(),
            caller_program_number: state.caller_program_number.clone(),
                        feed_rate: state.feed_rate,
                        spindle_speed: state.spindle_speed,
                        length_mm: len,
                        duration_sec: 0.0,
                        cumulative_time_sec: 0.0,
                        has_m00: false,
                        modal_state: state.snapshot(effective_tools, effective_diameters),
                    });
                    *seg_id += 1;
                    state.pos = end;
                }
                Err(err_msg) => {
                    diagnostics.push(Diagnostic {
                        severity: DiagnosticSeverity::Error,
                        line_number: block.line_number,
                        code: "ARC_INVALID".to_string(),
                        message: err_msg,
                    });
                    // 描画が途切れないよう直線フォールバック
                    if start.distance_to(&end) > EPS {
                        push_linear_segment(
                            block,
                            state,
                            effective_tools,
                            effective_diameters,
                            MotionType::Linear,
                            start,
                            end,
                            segments,
                            seg_id,
                        );
                        state.pos = end;
                    }
                }
            }
        }
        _ => {}
    }
}

fn compute_target(
    state: &SimState,
    x: Option<f64>,
    y: Option<f64>,
    z: Option<f64>,
    scale: f64,
    is_g53: bool,
) -> Point3 {
    if is_g53 {
        return Point3::new(
            x.map(|v| v * scale).unwrap_or(state.pos.x),
            y.map(|v| v * scale).unwrap_or(state.pos.y),
            z.map(|v| v * scale).unwrap_or(state.pos.z),
        );
    }

    let ox = state.work_offset.x + state.local_offset.x + state.g92_offset.x;
    let oy = state.work_offset.y + state.local_offset.y + state.g92_offset.y;
    let oz = state.work_offset.z + state.local_offset.z + state.g92_offset.z;

    if state.absolute {
        Point3::new(
            x.map(|v| v * scale + ox).unwrap_or(state.pos.x),
            y.map(|v| v * scale + oy).unwrap_or(state.pos.y),
            z.map(|v| v * scale + oz).unwrap_or(state.pos.z),
        )
    } else {
        Point3::new(
            state.pos.x + x.map(|v| v * scale).unwrap_or(0.0),
            state.pos.y + y.map(|v| v * scale).unwrap_or(0.0),
            state.pos.z + z.map(|v| v * scale).unwrap_or(0.0),
        )
    }
}

#[allow(clippy::too_many_arguments)]
fn push_linear_segment(
    block: &NcBlock,
    state: &SimState,
    effective_tools: &HashMap<u32, ToolSpec>,
    effective_diameters: &HashMap<u32, f64>,
    motion_type: MotionType,
    start: Point3,
    end: Point3,
    segments: &mut Vec<PathSegment>,
    seg_id: &mut usize,
) {
    let len = start.distance_to(&end);
    segments.push(PathSegment {
        id: *seg_id,
        line_number: block.line_number,
        raw_line: block.raw_line.clone(),
        motion_type,
        is_compensated: false,
        comp_mode: state.comp_mode,
        plane: state.plane,
        start,
        end,
        arc_center: None,
        arc_radius: None,
        arc_cw: None,
        points: vec![start, end],
        tool_number: state.tool_number,
        d_number: state.d_number,
        h_number: state.h_number,
        program_number: state.program_number.clone(),
        caller_program_number: state.caller_program_number.clone(),
        feed_rate: state.feed_rate,
        spindle_speed: state.spindle_speed,
        length_mm: len,
        duration_sec: 0.0,
        cumulative_time_sec: 0.0,
        has_m00: false,
        modal_state: state.snapshot(effective_tools, effective_diameters),
    });
    *seg_id += 1;
}

/// 固定サイクル（G73/G81/G82/G83/G84/G85等）を詳細軌跡に展開
#[allow(clippy::too_many_arguments)]
fn expand_canned_cycle(
    block: &NcBlock,
    state: &mut SimState,
    effective_tools: &HashMap<u32, ToolSpec>,
    effective_diameters: &HashMap<u32, f64>,
    hx: f64,
    hy: f64,
    segments: &mut Vec<PathSegment>,
    seg_id: &mut usize,
) {
    let return_z = if state.canned_retract_initial {
        state.canned_initial_z
    } else {
        state.canned_r
    };

    // 1. XY位置決め（現在Z高さで早送り）
    let p_xy = Point3::new(hx, hy, state.pos.z);
    if state.pos.distance_to(&p_xy) > EPS {
        push_linear_segment(
            block,
            state,
            effective_tools,
            effective_diameters,
            MotionType::CannedRapid,
            state.pos,
            p_xy,
            segments,
            seg_id,
        );
        state.pos = p_xy;
    }

    // 2. R点へ早送りアプローチ
    let p_r = Point3::new(hx, hy, state.canned_r);
    if state.pos.distance_to(&p_r) > EPS {
        push_linear_segment(
            block,
            state,
            effective_tools,
            effective_diameters,
            MotionType::CannedRapid,
            state.pos,
            p_r,
            segments,
            seg_id,
        );
        state.pos = p_r;
    }

    // 3. 切込動作（G83/G73はペック展開、その他はZ底まで直進）
    let z_bottom = state.canned_z;
    if matches!(state.canned, CannedCycle::G83 | CannedCycle::G73)
        && state.canned_q > EPS
        && z_bottom < state.canned_r - EPS
    {
        let mut cur_depth = state.canned_r;
        let q = state.canned_q;
        let retract_clear = 1.0_f64;
        while cur_depth > z_bottom + EPS {
            let next_depth = (cur_depth - q).max(z_bottom);
            let p_cut = Point3::new(hx, hy, next_depth);
            push_linear_segment(
                block,
                state,
                effective_tools,
                effective_diameters,
                MotionType::CannedFeed,
                state.pos,
                p_cut,
                segments,
                seg_id,
            );
            state.pos = p_cut;

            if next_depth > z_bottom + EPS {
                let retract_to = if state.canned == CannedCycle::G83 {
                    state.canned_r
                } else {
                    (next_depth + retract_clear).min(state.canned_r)
                };
                let p_ret = Point3::new(hx, hy, retract_to);
                push_linear_segment(
                    block,
                    state,
                    effective_tools,
                    effective_diameters,
                    MotionType::CannedRapid,
                    state.pos,
                    p_ret,
                    segments,
                    seg_id,
                );
                state.pos = p_ret;

                if state.canned == CannedCycle::G83 {
                    let p_reapproach =
                        Point3::new(hx, hy, (next_depth + retract_clear).min(state.canned_r));
                    push_linear_segment(
                        block,
                        state,
                        effective_tools,
                        effective_diameters,
                        MotionType::CannedRapid,
                        state.pos,
                        p_reapproach,
                        segments,
                        seg_id,
                    );
                    state.pos = p_reapproach;
                }
            }
            cur_depth = next_depth;
        }
    } else {
        let p_bot = Point3::new(hx, hy, z_bottom);
        if state.pos.distance_to(&p_bot) > EPS {
            push_linear_segment(
                block,
                state,
                effective_tools,
                effective_diameters,
                MotionType::CannedFeed,
                state.pos,
                p_bot,
                segments,
                seg_id,
            );
            state.pos = p_bot;
        }
    }

    // 4. 穴底ドウェル (G82 / G89)
    if matches!(state.canned, CannedCycle::G82 | CannedCycle::G89) && state.canned_p_sec > 0.0 {
        segments.push(PathSegment {
            id: *seg_id,
            line_number: block.line_number,
            raw_line: block.raw_line.clone(),
            motion_type: MotionType::Dwell,
            is_compensated: false,
            comp_mode: state.comp_mode,
            plane: state.plane,
            start: state.pos,
            end: state.pos,
            arc_center: None,
            arc_radius: None,
            arc_cw: None,
            points: vec![state.pos],
            tool_number: state.tool_number,
            d_number: state.d_number,
            h_number: state.h_number,
            program_number: state.program_number.clone(),
            caller_program_number: state.caller_program_number.clone(),
            feed_rate: state.feed_rate,
            spindle_speed: state.spindle_speed,
            length_mm: 0.0,
            duration_sec: state.canned_p_sec,
            cumulative_time_sec: 0.0,
            has_m00: false,
            modal_state: state.snapshot(effective_tools, effective_diameters),
        });
        *seg_id += 1;
    }

    // 5. 復帰動作 (G84/G74/G85/G89 は切削戻りでR点まで、その後イニシャル点へ早送り)
    let feed_return = matches!(
        state.canned,
        CannedCycle::G84 | CannedCycle::G74 | CannedCycle::G85 | CannedCycle::G89
    );
    if feed_return && (state.pos.z - state.canned_r).abs() > EPS {
        let p_back_r = Point3::new(hx, hy, state.canned_r);
        push_linear_segment(
            block,
            state,
            effective_tools,
            effective_diameters,
            MotionType::CannedFeed,
            state.pos,
            p_back_r,
            segments,
            seg_id,
        );
        state.pos = p_back_r;
    }

    let p_final = Point3::new(hx, hy, return_z);
    if state.pos.distance_to(&p_final) > EPS {
        push_linear_segment(
            block,
            state,
            effective_tools,
            effective_diameters,
            MotionType::CannedRapid,
            state.pos,
            p_final,
            segments,
            seg_id,
        );
        state.pos = p_final;
    }
}

/// 1セグメントの所要時間（秒）を計算
fn calc_segment_duration_sec(seg: &PathSegment, config: &MachineConfig) -> f64 {
    match seg.motion_type {
        MotionType::Dwell => seg.duration_sec.max(0.0),
        MotionType::ToolChange => config.tool_change_time_sec.max(0.0),
        MotionType::Rapid | MotionType::CannedRapid => {
            let dx = (seg.end.x - seg.start.x).abs();
            let dy = (seg.end.y - seg.start.y).abs();
            let dz = (seg.end.z - seg.start.z).abs();
            let vx = config.rapid_rate_x.max(100.0);
            let vy = config.rapid_rate_y.max(100.0);
            let vz = config.rapid_rate_z.max(100.0);
            // 3軸同時独立早送り（最長軸時間で決まる）
            let raw_sec = (dx / vx).max(dy / vy).max(dz / vz) * 60.0;
            if raw_sec <= 0.0 {
                seg.duration_sec.max(0.0)
            } else {
                (raw_sec * config.accel_overhead_factor.max(1.0)).max(config.min_block_time_sec)
            }
        }
        MotionType::Linear | MotionType::ArcCw | MotionType::ArcCcw | MotionType::CannedFeed => {
            let f = if seg.feed_rate > 0.0 {
                seg.feed_rate
            } else {
                config.default_feed_rate.max(1.0)
            };
            let raw_sec = (seg.length_mm / f) * 60.0;
            if raw_sec <= 0.0 {
                seg.duration_sec.max(0.0)
            } else {
                (raw_sec * config.accel_overhead_factor.max(1.0)).max(config.min_block_time_sec)
            }
        }
    }
}

/// G00 早送りセグメントの実効早送り速度 (mm/min) をマシン設定から算出
fn calc_effective_rapid_feed(seg: &PathSegment, config: &MachineConfig) -> f64 {
    let dx = (seg.end.x - seg.start.x).abs();
    let dy = (seg.end.y - seg.start.y).abs();
    let dz = (seg.end.z - seg.start.z).abs();
    let vx = config.rapid_rate_x.max(100.0);
    let vy = config.rapid_rate_y.max(100.0);
    let vz = config.rapid_rate_z.max(100.0);
    let max_t_min = (dx / vx).max(dy / vy).max(dz / vz);
    if max_t_min > 1e-9 && seg.length_mm > 1e-9 {
        seg.length_mm / max_t_min
    } else if dz > dx && dz > dy {
        vz
    } else if dy > dx {
        vy
    } else {
        vx
    }
}

fn assign_timings(segments: &mut [PathSegment], config: &MachineConfig) {
    let mut cum = 0.0;
    for seg in segments.iter_mut() {
        if matches!(seg.motion_type, MotionType::Rapid | MotionType::CannedRapid) {
            seg.feed_rate = calc_effective_rapid_feed(seg, config);
        }
        let dt = calc_segment_duration_sec(seg, config);
        seg.duration_sec = dt;
        cum += dt;
        seg.cumulative_time_sec = cum;
    }
}

/// セグメント列へ所要時間を付与し、全体および工具別のサイクルタイムを集計する
fn compute_cycle_time_summary(
    segments: &mut [PathSegment],
    config: &MachineConfig,
    effective_tools: &HashMap<u32, ToolSpec>,
    effective_diameters: &HashMap<u32, f64>,
    tool_comments: &HashMap<u32, String>,
) -> CycleTimeSummary {
    let mut cum = 0.0;
    let mut total_rapid_time = 0.0;
    let mut total_cut_time = 0.0;
    let mut total_dwell_time = 0.0;
    let mut total_tc_time = 0.0;
    let mut total_rapid_dist = 0.0;
    let mut total_cut_dist = 0.0;
    let mut tool_changes = 0usize;

    let mut per_tool: BTreeMap<u32, ToolSummary> = BTreeMap::new();

    for seg in segments.iter_mut() {
        if matches!(seg.motion_type, MotionType::Rapid | MotionType::CannedRapid) {
            seg.feed_rate = calc_effective_rapid_feed(seg, config);
        }
        let dt = calc_segment_duration_sec(seg, config);
        seg.duration_sec = dt;
        cum += dt;
        seg.cumulative_time_sec = cum;

        let t = seg.tool_number;
        let t_spec = effective_tools.get(&t);
        let entry = per_tool.entry(t).or_insert_with(|| ToolSummary {
            tool_number: t,
            h_numbers: Vec::new(),
            d_numbers: Vec::new(),
            tool_diameter: t_spec
                .map(|s| s.diameter)
                .or_else(|| effective_diameters.get(&t).copied())
                .unwrap_or(0.0),
            rapid_distance_mm: 0.0,
            cut_distance_mm: 0.0,
            rapid_time_sec: 0.0,
            cut_time_sec: 0.0,
            dwell_time_sec: 0.0,
            tool_change_time_sec: 0.0,
            total_time_sec: 0.0,
            min_z: f64::INFINITY,
            max_z: f64::NEG_INFINITY,
            segment_count: 0,
            comment_hint: t_spec
                .map(|s| s.name.clone())
                .filter(|n| !n.is_empty())
                .or_else(|| tool_comments.get(&t).cloned()),
        });

        entry.segment_count += 1;
        if seg.h_number > 0 && !entry.h_numbers.contains(&seg.h_number) {
            entry.h_numbers.push(seg.h_number);
        }
        if seg.d_number > 0 && !entry.d_numbers.contains(&seg.d_number) {
            entry.d_numbers.push(seg.d_number);
            if let Some(&dia) = effective_diameters.get(&seg.d_number) {
                entry.tool_diameter = dia;
            }
        }

        for p in &seg.points {
            if p.z < entry.min_z {
                entry.min_z = p.z;
            }
            if p.z > entry.max_z {
                entry.max_z = p.z;
            }
        }

        match seg.motion_type {
            MotionType::Rapid | MotionType::CannedRapid => {
                total_rapid_time += dt;
                total_rapid_dist += seg.length_mm;
                entry.rapid_time_sec += dt;
                entry.rapid_distance_mm += seg.length_mm;
            }
            MotionType::Linear
            | MotionType::ArcCw
            | MotionType::ArcCcw
            | MotionType::CannedFeed => {
                total_cut_time += dt;
                total_cut_dist += seg.length_mm;
                entry.cut_time_sec += dt;
                entry.cut_distance_mm += seg.length_mm;
            }
            MotionType::Dwell => {
                total_dwell_time += dt;
                entry.dwell_time_sec += dt;
            }
            MotionType::ToolChange => {
                total_tc_time += dt;
                tool_changes += 1;
                entry.tool_change_time_sec += dt;
            }
        }
        entry.total_time_sec += dt;
    }

    let tools: Vec<ToolSummary> = per_tool
        .into_values()
        .map(|mut ts| {
            ts.h_numbers.sort_unstable();
            ts.d_numbers.sort_unstable();
            if !ts.min_z.is_finite() {
                ts.min_z = 0.0;
                ts.max_z = 0.0;
            }
            ts
        })
        .collect();

    CycleTimeSummary {
        total_time_sec: cum,
        rapid_time_sec: total_rapid_time,
        cut_time_sec: total_cut_time,
        dwell_time_sec: total_dwell_time,
        tool_change_time_sec: total_tc_time,
        total_rapid_distance_mm: total_rapid_dist,
        total_cut_distance_mm: total_cut_dist,
        tool_changes,
        tools,
    }
}

fn compute_bounding_box(prog: &[PathSegment], comp: &[PathSegment]) -> BoundingBox {
    let mut min = Point3::new(f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let mut max = Point3::new(f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut valid = false;

    for seg in prog.iter().chain(comp.iter()) {
        // 原点復帰のみの極端な高さに引っ張られないよう、全点を含めつつ妥当な範囲を記録
        for p in &seg.points {
            min.x = min.x.min(p.x);
            min.y = min.y.min(p.y);
            min.z = min.z.min(p.z);
            max.x = max.x.max(p.x);
            max.y = max.y.max(p.y);
            max.z = max.z.max(p.z);
            valid = true;
        }
    }

    if !valid {
        BoundingBox {
            min: Point3::zero(),
            max: Point3::zero(),
            valid: false,
        }
    } else {
        BoundingBox { min, max, valid }
    }
}

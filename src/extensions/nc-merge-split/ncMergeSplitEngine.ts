/**
 * 拡張機能: NCファイル結合・分割ツール（本体と完全分離した独立ロジック）
 * - 複数NCファイルのリアルタイム結合分析（プログラム数・容量・改行なし文字数・重複O番号・サブプロ欠損検出）
 * - O番号単位の自動分割＋コメント命名・接頭語・接尾語・連番・テンプレート・サブプロ同梱
 */

export interface NcSourceEntry {
  id: string;
  fileName: string;
  filePath: string | null;
  encoding: string;
  content: string;
}

export interface ParsedNcProgramBlock {
  /** 正規化O番号 (例: "O1001") */
  programNumber: string;
  /** 元のO番号表記 (例: "O0010") */
  rawHeaderO: string;
  /** O番号数値 (例: 1001) */
  programNumeric: number;
  /** O番号行または直後単独コメント行から抽出したコメント */
  comment: string;
  /** 本文（前後の単独 % を除いた Oxxxx〜M30/M99 ブロック） */
  body: string;
  /** 行数 */
  lineCount: number;
  /** 改行なし文字数（CR/LFを完全に除外した文字数） */
  charCountNoNewline: number;
  /** 改行および空白を除外した純文字数（参考） */
  charCountCompact: number;
  /** M99終端かつM30/M02がない場合はサブプログラム扱い */
  isSubprogram: boolean;
  /** ブロック内で M98 Pxxxx / G65 Pxxxx により呼び出している正規化O番号一覧 */
  subCalls: string[];
  /** 元ファイルID・元ファイル名 */
  sourceId: string;
  sourceFileName: string;
}

export interface MergeOptions {
  /** 先頭・末尾に 1 組だけ % を付与（途中の % は除去） */
  wrapPercent: boolean;
  /** プログラム間に挿入する空行数 (0 | 1 | 2) */
  blankLinesBetween: number;
  /** 各元ファイルの先頭にファイル名コメント `(=== FILE: xxx ===)` を挿入 */
  insertFileComment: boolean;
  /** 結合時に同じO番号が重複した場合、2つ目以降の重複ブロックを自動スキップ（共通サブプロ重複対策） */
  deduplicatePrograms: boolean;
  /** O番号の昇順で並び替えて結合する（false はリスト順） */
  sortByProgramNumber: boolean;
  /** 出力改行コード */
  lineEnding: "CRLF" | "LF";
  /** 出力文字コード */
  encoding: "Shift-JIS" | "UTF-8";
  /** 任意：NC機メモリ上限警告しきい値（KB、0 で無効） */
  memoryLimitKb: number;
}

export const DEFAULT_MERGE_OPTIONS: MergeOptions = {
  wrapPercent: true,
  blankLinesBetween: 1,
  insertFileComment: false,
  deduplicatePrograms: false,
  sortByProgramNumber: false,
  lineEnding: "CRLF",
  encoding: "Shift-JIS",
  memoryLimitKb: 0,
};

export interface MissingSubCallInfo {
  subProgram: string;
  callers: Array<{ programNumber: string; sourceFileName: string }>;
}

export interface DuplicateProgramInfo {
  programNumber: string;
  sources: string[];
  count: number;
}

export interface MergeAnalysisResult {
  mergedText: string;
  programs: ParsedNcProgramBlock[];
  totalFiles: number;
  totalPrograms: number;
  mainProgramCount: number;
  subProgramCount: number;
  totalLines: number;
  /** 改行コード (CR / LF) を一切含まない文字数 */
  totalCharsNoNewline: number;
  /** 改行・空白を除いた純文字数 */
  totalCharsCompact: number;
  /** 選択文字コード・改行コードに基づく出力サイズ（バイト） */
  totalBytes: number;
  duplicates: DuplicateProgramInfo[];
  skippedDuplicateCount: number;
  missingSubCalls: MissingSubCallInfo[];
  resolvedExternalSubCalls: string[];
  exceedsMemoryLimit: boolean;
}

export type SplitNamingPreset = "o_comment" | "comment_only" | "o_only" | "custom";

export interface SplitOptions {
  /** 命名方式プリセット */
  namingPreset: SplitNamingPreset;
  /** custom 時のテンプレート（利用可能トークン: {PREFIX} {INDEX} {O} {O4} {COMMENT} {SUFFIX}） */
  customTemplate: string;
  /** 接頭語 (例: "LOT1_") */
  prefix: string;
  /** 接尾語 (例: "_REV2") */
  suffix: string;
  /** 連番を先頭に付与するか */
  addIndex: boolean;
  /** 連番の桁数 (2 | 3) */
  indexDigits: 2 | 3;
  /** 出力ファイル拡張子 (例: ".nc", ".NC", ".dnc", "") */
  extension: string;
  /** スペースをアンダースコア "_" に置換するか */
  replaceSpaces: boolean;
  /** ファイル名コメント部分の最大文字数 */
  maxCommentLen: number;
  /** 各分割ファイルの前後に % を付与するか */
  wrapPercent: boolean;
  /** メインプログラム出力時に、同ファイル内で呼び出しているサブプロを後ろへ同梱するか */
  bundleCalledSubprograms: boolean;
  /** 出力改行コード */
  lineEnding: "CRLF" | "LF";
  /** 出力文字コード */
  encoding: "Shift-JIS" | "UTF-8";
  /** 正規表現による命名変換を有効にするか */
  regexEnabled: boolean;
  /** 正規表現の適用対象 ("comment": コメント文字列 / "filename": 拡張子を除く生成ファイル名全体) */
  regexTarget: "comment" | "filename";
  /** 正規表現の動作 ("replace": 一致箇所を置換 / "extract": 一致箇所またはキャプチャ$1を抽出) */
  regexMode: "replace" | "extract";
  /** 正規表現パターン */
  regexPattern: string;
  /** 置換後文字列（$1..$9 後方参照可。extract モードで空欄なら $1 優先または一致全体） */
  regexReplacement: string;
  /** 大文字・小文字を区別しない (i フラグ) */
  regexIgnoreCase: boolean;
}

export const DEFAULT_SPLIT_OPTIONS: SplitOptions = {
  namingPreset: "o_comment",
  customTemplate: "{PREFIX}{O}_{COMMENT}{SUFFIX}",
  prefix: "",
  suffix: "",
  addIndex: false,
  indexDigits: 2,
  extension: ".nc",
  replaceSpaces: true,
  maxCommentLen: 48,
  wrapPercent: true,
  bundleCalledSubprograms: false,
  lineEnding: "CRLF",
  encoding: "Shift-JIS",
  regexEnabled: false,
  regexTarget: "comment",
  regexMode: "replace",
  regexPattern: "",
  regexReplacement: "",
  regexIgnoreCase: true,
};

/** 分割命名ルールの正規表現構文を検証（正常時は null） */
export function validateSplitRegex(options: SplitOptions): string | null {
  if (!options.regexEnabled || !options.regexPattern) return null;
  try {
    new RegExp(options.regexPattern, options.regexIgnoreCase ? "gi" : "g");
    return null;
  } catch (err) {
    return String(err);
  }
}

/** 文字列へ正規表現の置換または抽出を適用する */
function applySplitRegexTransform(text: string, options: SplitOptions): string {
  if (!options.regexEnabled || !options.regexPattern) return text;
  try {
    if (options.regexMode === "replace") {
      const re = new RegExp(options.regexPattern, options.regexIgnoreCase ? "gi" : "g");
      return text.replace(re, options.regexReplacement);
    }
    // extract モード：最初にマッチした部分またはキャプチャグループを抽出
    const singleRe = new RegExp(options.regexPattern, options.regexIgnoreCase ? "i" : "");
    const m = text.match(singleRe);
    if (!m) return "";
    if (options.regexReplacement) {
      return m[0].replace(singleRe, options.regexReplacement);
    }
    return m[1] !== undefined ? m[1] : m[0];
  } catch {
    return text;
  }
}

export interface SplitOutputItem {
  id: string;
  program: ParsedNcProgramBlock;
  fileName: string;
  content: string;
  lineCount: number;
  charCountNoNewline: number;
  byteSize: number;
  bundledSubPrograms: string[];
  /** 同名衝突により自動リネームされたか */
  wasRenamedForCollision: boolean;
}

/** O番号文字列を正規化 ("O0010" -> "O10") */
export function normalizeONumber(raw: string): { key: string; num: number } | null {
  const m = raw.trim().match(/^[Oo](\d+)/);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  if (!Number.isFinite(num)) return null;
  return { key: `O${num}`, num };
}

/** コメントを除去したコード部を取得 */
function stripComments(line: string): string {
  const noSemi = line.split(";")[0];
  return noSemi.replace(/\([^)]*\)/g, " ");
}

/** 1行から最初の `(...)` または `;...` コメント文字列を抽出 */
function extractInlineComment(line: string): string {
  const mParen = line.match(/\(([^)]*)\)/);
  if (mParen && mParen[1].trim()) return mParen[1].trim();
  const semiIdx = line.indexOf(";");
  if (semiIdx >= 0) {
    const rest = line.slice(semiIdx + 1).trim();
    if (rest) return rest;
  }
  return "";
}

/** 1行から M98 / G65 呼び出し先の正規化O番号一覧を抽出 */
function extractSubCallsFromLine(line: string): string[] {
  const code = stripComments(line).toUpperCase();
  const calls: string[] = [];

  // M98 Pxxxx または M98 PxxxxLyy / M98 P0031000（先頭が繰り返し回数＋下4桁がO番号のFANUC書式にも対応）
  if (/\bM0*98\b/.test(code)) {
    const pMatches = code.matchAll(/\bP(\d+)\b/g);
    for (const m of pMatches) {
      const digits = m[1];
      // FANUC: L指定なし＆5桁以上なら下4桁がO番号（例: P31000 -> 3回 O1000）
      const hasL = /\bL\d+\b/.test(code);
      const oDigits = !hasL && digits.length >= 5 ? digits.slice(-4) : digits;
      const num = parseInt(oDigits, 10);
      if (Number.isFinite(num) && num > 0) {
        calls.push(`O${num}`);
      }
    }
  }

  // G65 Pxxxx（マクロ呼び出し）
  if (/\bG0*65\b/.test(code)) {
    const pMatches = code.matchAll(/\bP(\d+)\b/g);
    for (const m of pMatches) {
      const num = parseInt(m[1], 10);
      if (Number.isFinite(num) && num > 0) {
        calls.push(`O${num}`);
      }
    }
  }

  return calls;
}

/** Shift-JIS / UTF-8 の出力バイト数を算出（Shift-JIS は ASCII=1B、半角カナ=1B、その他マルチバイト=2B の高精度近似） */
export function estimateEncodedBytes(text: string, encoding: "Shift-JIS" | "UTF-8"): number {
  if (encoding === "UTF-8") {
    return new TextEncoder().encode(text).length;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f || (code >= 0xff61 && code <= 0xff9f)) {
      bytes += 1;
    } else {
      bytes += 2;
    }
  }
  return bytes;
}

/** 改行なし文字数を算出（\r, \n を完全に除外） */
export function countCharsNoNewline(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 10 && c !== 13) count += 1;
  }
  return count;
}

/** 改行・空白を除いた純文字数 */
export function countCharsCompact(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 10 && c !== 13 && c !== 32 && c !== 9) count += 1;
  }
  return count;
}

/** バイト数を読みやすくフォーマット */
export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes.toLocaleString()} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** NCソース文字列を O番号ごとのプログラムブロック配列へ分解する */
export function extractProgramsFromNc(
  content: string,
  sourceId = "src",
  sourceFileName = "untitled.nc",
): ParsedNcProgramBlock[] {
  const rawLines = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const blocks: Array<{
    programNumber: string;
    rawHeaderO: string;
    programNumeric: number;
    comment: string;
    lines: string[];
  }> = [];

  let current: (typeof blocks)[number] | null = null;
  let orphanLines: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    // 単独の % 行は境界ノイズなので除去（出力時にオプションで一括付与）
    if (trimmed === "%") {
      continue;
    }

    const codeOnly = stripComments(trimmed).trim();
    const oMatch = codeOnly.match(/^([Oo]\d+)\b/);
    if (oMatch) {
      if (current) {
        blocks.push(current);
      }
      const norm = normalizeONumber(oMatch[1]);
      const inlineComment = extractInlineComment(trimmed);
      current = {
        programNumber: norm ? norm.key : oMatch[1].toUpperCase(),
        rawHeaderO: oMatch[1].toUpperCase(),
        programNumeric: norm ? norm.num : 0,
        comment: inlineComment,
        lines: [line],
      };
      continue;
    }

    if (current) {
      // O番号行にコメントが無かった場合、直後の単独コメント行をプログラムコメントとして採用
      if (!current.comment && codeOnly === "" && trimmed !== "") {
        const c = extractInlineComment(trimmed);
        if (c) current.comment = c;
      }
      current.lines.push(line);
    } else if (trimmed !== "") {
      orphanLines.push(line);
    }
  }

  if (current) {
    blocks.push(current);
  }

  // O番号が1つも含まれない単一NCファイルの場合も1プログラムとして扱う
  if (blocks.length === 0 && orphanLines.length > 0) {
    const firstComment =
      orphanLines.map((l) => extractInlineComment(l)).find((c) => c.length > 0) ?? "";
    blocks.push({
      programNumber: "MAIN",
      rawHeaderO: "MAIN",
      programNumeric: 0,
      comment: firstComment,
      lines: orphanLines,
    });
  }

  return blocks.map((b) => {
    // 末尾の余分な空行をトリム
    const trimmedLines = [...b.lines];
    while (trimmedLines.length > 0 && trimmedLines[trimmedLines.length - 1].trim() === "") {
      trimmedLines.pop();
    }

    const subCallSet = new Set<string>();
    let hasM99 = false;
    let hasM30OrM02 = false;
    for (const l of trimmedLines) {
      const code = stripComments(l).toUpperCase();
      if (/\bM0*99\b/.test(code)) hasM99 = true;
      if (/\bM0*(?:30|02|2)\b/.test(code)) hasM30OrM02 = true;
      for (const sc of extractSubCallsFromLine(l)) {
        if (sc !== b.programNumber) subCallSet.add(sc);
      }
    }

    const body = trimmedLines.join("\n");
    return {
      programNumber: b.programNumber,
      rawHeaderO: b.rawHeaderO,
      programNumeric: b.programNumeric,
      comment: b.comment,
      body,
      lineCount: trimmedLines.length,
      charCountNoNewline: countCharsNoNewline(body),
      charCountCompact: countCharsCompact(body),
      isSubprogram: hasM99 && !hasM30OrM02,
      subCalls: Array.from(subCallSet),
      sourceId,
      sourceFileName,
    };
  });
}

/** 複数NCファイルのリアルタイム結合結果と診断指標をすべて算出する */
export function analyzeMergeItems(
  items: NcSourceEntry[],
  options: MergeOptions,
  externalSubPrograms: ReadonlySet<string> = new Set(),
): MergeAnalysisResult {
  const allExtracted: ParsedNcProgramBlock[] = [];
  for (const item of items) {
    const progs = extractProgramsFromNc(item.content, item.id, item.fileName);
    allExtracted.push(...progs);
  }

  // 重複 O番号チェック（MAIN は除く）
  const progSourcesMap = new Map<string, string[]>();
  for (const p of allExtracted) {
    if (p.programNumber === "MAIN") continue;
    const arr = progSourcesMap.get(p.programNumber) ?? [];
    arr.push(p.sourceFileName);
    progSourcesMap.set(p.programNumber, arr);
  }
  const duplicates: DuplicateProgramInfo[] = [];
  for (const [prog, sources] of progSourcesMap.entries()) {
    if (sources.length > 1) {
      duplicates.push({
        programNumber: prog,
        sources: Array.from(new Set(sources)),
        count: sources.length,
      });
    }
  }

  // 重複スキップ適用
  let skippedDuplicateCount = 0;
  const seenPrograms = new Set<string>();
  let outputPrograms: ParsedNcProgramBlock[] = [];
  for (const p of allExtracted) {
    if (options.deduplicatePrograms && p.programNumber !== "MAIN") {
      if (seenPrograms.has(p.programNumber)) {
        skippedDuplicateCount += 1;
        continue;
      }
      seenPrograms.add(p.programNumber);
    }
    outputPrograms.push(p);
  }

  // O番号昇順ソート（任意）
  if (options.sortByProgramNumber) {
    outputPrograms = [...outputPrograms].sort((a, b) => {
      if (a.programNumeric !== b.programNumeric) return a.programNumeric - b.programNumeric;
      return a.programNumber.localeCompare(b.programNumber);
    });
  }

  // 結合内に含まれる O番号セット
  const presentPrograms = new Set<string>(outputPrograms.map((p) => p.programNumber));

  // サブプロ呼び出し欠損チェック（結合内 ＋ 外部サブプロフォルダ）
  const missingMap = new Map<string, Array<{ programNumber: string; sourceFileName: string }>>();
  const resolvedExtSet = new Set<string>();

  for (const p of outputPrograms) {
    for (const sub of p.subCalls) {
      if (presentPrograms.has(sub)) continue;
      if (externalSubPrograms.has(sub)) {
        resolvedExtSet.add(sub);
        continue;
      }
      const callers = missingMap.get(sub) ?? [];
      callers.push({ programNumber: p.programNumber, sourceFileName: p.sourceFileName });
      missingMap.set(sub, callers);
    }
  }

  const missingSubCalls: MissingSubCallInfo[] = Array.from(missingMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([subProgram, callers]) => ({ subProgram, callers }));

  // 出力テキスト組み立て
  const eol = options.lineEnding === "CRLF" ? "\r\n" : "\n";
  const mergedLf =
    outputPrograms.length === 0
      ? ""
      : options.wrapPercent
        ? [
            "%",
            outputPrograms
              .map((p, idx) => {
                const needFileHeader =
                  options.insertFileComment &&
                  (idx === 0 || outputPrograms[idx - 1].sourceId !== p.sourceId);
                const header = needFileHeader
                  ? `(=== FILE: ${p.sourceFileName.replace(/[()]/g, "_")} ===)\n`
                  : "";
                return header + p.body;
              })
              .join("\n" + "\n".repeat(Math.max(0, options.blankLinesBetween))),
            "%",
          ].join("\n")
        : outputPrograms
            .map((p, idx) => {
              const needFileHeader =
                options.insertFileComment &&
                (idx === 0 || outputPrograms[idx - 1].sourceId !== p.sourceId);
              const header = needFileHeader
                ? `(=== FILE: ${p.sourceFileName.replace(/[()]/g, "_")} ===)\n`
                : "";
              return header + p.body;
            })
            .join("\n" + "\n".repeat(Math.max(0, options.blankLinesBetween)));

  const mergedText = mergedLf ? mergedLf.replace(/\n/g, eol) + eol : "";
  const totalLines = mergedLf ? mergedLf.split("\n").length : 0;
  const totalCharsNoNewline = countCharsNoNewline(mergedText);
  const totalCharsCompact = countCharsCompact(mergedText);
  const totalBytes = estimateEncodedBytes(mergedText, options.encoding);
  const subProgramCount = outputPrograms.filter((p) => p.isSubprogram).length;
  const mainProgramCount = outputPrograms.length - subProgramCount;
  const exceedsMemoryLimit =
    options.memoryLimitKb > 0 && totalBytes > options.memoryLimitKb * 1024;

  return {
    mergedText,
    programs: outputPrograms,
    totalFiles: items.length,
    totalPrograms: outputPrograms.length,
    mainProgramCount,
    subProgramCount,
    totalLines,
    totalCharsNoNewline,
    totalCharsCompact,
    totalBytes,
    duplicates,
    skippedDuplicateCount,
    missingSubCalls,
    resolvedExternalSubCalls: Array.from(resolvedExtSet).sort(),
    exceedsMemoryLimit,
  };
}

/** ファイル名として安全な文字列へサニタイズ */
export function sanitizeFileNameSegment(
  raw: string,
  replaceSpaces: boolean,
  maxLen: number,
  preserveEdgeUnderscore = false,
): string {
  let s = raw
    .trim()
    // Windows / macOS 禁止文字・制御文字を除去または置換
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\.+$/g, "");
  if (replaceSpaces) {
    s = s.replace(/\s+/g, "_");
  } else {
    s = s.replace(/\s+/g, " ");
  }
  s = s.replace(/_+/g, "_");
  if (!preserveEdgeUnderscore) {
    s = s.replace(/^_+|_+$/g, "");
  }
  if (maxLen > 0 && s.length > maxLen) {
    s = s.slice(0, maxLen).replace(/[_\s.]+$/g, "");
  }
  return s;
}

/** 再帰的にメインO番号から呼び出される同ファイル内サブプロ群を収集（出現順） */
function collectTransitiveLocalSubs(
  rootProg: ParsedNcProgramBlock,
  progMap: Map<string, ParsedNcProgramBlock>,
): ParsedNcProgramBlock[] {
  const result: ParsedNcProgramBlock[] = [];
  const visited = new Set<string>([rootProg.programNumber]);
  const queue = [...rootProg.subCalls];

  while (queue.length > 0) {
    const nextKey = queue.shift()!;
    if (visited.has(nextKey)) continue;
    visited.add(nextKey);
    const sub = progMap.get(nextKey);
    if (!sub) continue;
    result.push(sub);
    for (const nested of sub.subCalls) {
      if (!visited.has(nested)) queue.push(nested);
    }
  }

  return result;
}

/** 分割オプションに基づいて O番号単位の出力ファイル一覧と命名プレビューを生成する */
export function buildSplitOutputs(
  source: string,
  sourceFileName: string,
  options: SplitOptions,
): SplitOutputItem[] {
  const programs = extractProgramsFromNc(source, "split-src", sourceFileName);
  const progMap = new Map<string, ParsedNcProgramBlock>();
  for (const p of programs) {
    if (!progMap.has(p.programNumber)) {
      progMap.set(p.programNumber, p);
    }
  }

  const eol = options.lineEnding === "CRLF" ? "\r\n" : "\n";
  const extRaw = options.extension.trim();
  const normalizedExt = extRaw ? (extRaw.startsWith(".") ? extRaw : `.${extRaw}`) : "";
  const safePrefix = sanitizeFileNameSegment(options.prefix, options.replaceSpaces, 32, true);
  const safeSuffix = sanitizeFileNameSegment(options.suffix, options.replaceSpaces, 32, true);

  const usedNamesLower = new Set<string>();

  return programs.map((prog, idx) => {
    const idxStr = String(idx + 1).padStart(options.indexDigits, "0");
    const o4 =
      prog.programNumeric > 0
        ? `O${String(prog.programNumeric).padStart(4, "0")}`
        : prog.programNumber;
    const rawCommentTransformed =
      options.regexEnabled && options.regexTarget === "comment"
        ? applySplitRegexTransform(prog.comment, options)
        : prog.comment;
    const safeComment = sanitizeFileNameSegment(
      rawCommentTransformed,
      options.replaceSpaces,
      options.maxCommentLen,
    );

    let stem = "";
    if (options.namingPreset === "o_only") {
      stem = `${safePrefix}${prog.rawHeaderO || prog.programNumber}${safeSuffix}`;
    } else if (options.namingPreset === "comment_only") {
      const core = safeComment || prog.rawHeaderO || prog.programNumber;
      stem = `${safePrefix}${core}${safeSuffix}`;
    } else if (options.namingPreset === "o_comment") {
      const core = safeComment
        ? `${prog.rawHeaderO || prog.programNumber}_${safeComment}`
        : prog.rawHeaderO || prog.programNumber;
      stem = `${safePrefix}${core}${safeSuffix}`;
    } else {
      // custom テンプレート展開
      const replaced = options.customTemplate
        .replace(/\{PREFIX\}/gi, safePrefix)
        .replace(/\{SUFFIX\}/gi, safeSuffix)
        .replace(/\{INDEX\}/gi, idxStr)
        .replace(/\{O4\}/gi, o4)
        .replace(/\{O\}/gi, prog.rawHeaderO || prog.programNumber)
        .replace(/\{COMMENT\}/gi, safeComment);
      stem = sanitizeFileNameSegment(replaced, options.replaceSpaces, 120);
      if (!stem) stem = prog.rawHeaderO || prog.programNumber;
    }

    if (options.addIndex && options.namingPreset !== "custom") {
      stem = `${idxStr}_${stem}`;
    }
    if (options.regexEnabled && options.regexTarget === "filename") {
      stem = applySplitRegexTransform(stem, options);
    }
    stem = sanitizeFileNameSegment(stem, options.replaceSpaces, 140) || `program_${idxStr}`;

    // 同名ファイル衝突回避
    let candidate = `${stem}${normalizedExt}`;
    let wasRenamedForCollision = false;
    if (usedNamesLower.has(candidate.toLowerCase())) {
      wasRenamedForCollision = true;
      let seq = 2;
      while (usedNamesLower.has(`${stem}_${seq}${normalizedExt}`.toLowerCase())) {
        seq += 1;
      }
      candidate = `${stem}_${seq}${normalizedExt}`;
    }
    usedNamesLower.add(candidate.toLowerCase());

    // 同梱サブプロの収集（メインプログラムのみ対象）
    const bundledSubs =
      options.bundleCalledSubprograms && !prog.isSubprogram
        ? collectTransitiveLocalSubs(prog, progMap)
        : [];

    const bodyBlocks = [prog.body, ...bundledSubs.map((s) => s.body)];
    const joined = bodyBlocks.join("\n\n");
    const wrapped = options.wrapPercent ? `%\n${joined}\n%` : joined;
    const content = wrapped.replace(/\n/g, eol) + eol;

    return {
      id: `split-${idx}-${prog.programNumber}`,
      program: prog,
      fileName: candidate,
      content,
      lineCount: wrapped.split("\n").length,
      charCountNoNewline: countCharsNoNewline(content),
      byteSize: estimateEncodedBytes(content, options.encoding),
      bundledSubPrograms: bundledSubs.map((s) => s.programNumber),
      wasRenamedForCollision,
    };
  });
}

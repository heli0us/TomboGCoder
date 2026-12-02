// C-SAW G-CODE GENERATOR 計算・生成エンジン
// （VBA SawBuilder / SawBuilderPrecut / RuleEngine 互換移植）

export const CSAW_STORAGE_KEY = "tombo_gcoder_ext_csaw_v1";

export type CsawMode = "standard" | "precut" | "modify";
export type CsawLayoutType = "uniform" | "custom";
export type CsawMaterial = "RF" | "FF";
export type CsawStartC = "C0" | "C90";
export type CsawStandardHold = "OFF" | "ON";
export type CsawPrecutHold = "PRECUT" | "BOTH";

export interface CsawPieceRect {
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CsawReplaceRule {
  id: string;
  name: string;
  before: string;
  after: string;
}

export interface CsawSettings {
  stockX: number;
  stockY: number;
  remFormatStandard: string;
  remFormatPrecutFirst: string;
  remFormatPrecutSecond: string;
}

export interface CsawParams {
  mode: CsawMode;
  /** 定間隔 (uniform) / 異形サイズ組み合わせ (custom) */
  layoutType: CsawLayoutType;
  xSize: number;
  ySize: number;
  /** 異形モード時の X 方向列幅リスト (mm) */
  customXWidths: number[];
  /** 異形モード時の Y 方向行高さリスト (mm) */
  customYHeights: number[];
  cutDepth: number;
  material: CsawMaterial;
  nx: number;
  ny: number;
  startC: CsawStartC;
  standardHold: CsawStandardHold;
  precutHold: CsawPrecutHold;
  singlePg: boolean;
  oNum: string;
  rem: string;
  selectedRuleName: string;
}

export interface CsawPersistedState {
  params: CsawParams;
  settings: CsawSettings;
  replaceRules: CsawReplaceRule[];
}

export interface CsawGenerateResult {
  gcode: string;
  error: string | null;
  warnZ: boolean;
  pcs: number;
  hNo: number;
  totalLengthM: number;
  kerf: number;
  pieces: CsawPieceRect[];
  totalSpanX: number;
  totalSpanY: number;
}

export interface CsawSimSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  z: number;
  isCut: boolean;
}

export const CSAW_CONSTANTS = {
  DEF_WCS: "G55",
  DEF_F_APP: 5000,
  DEF_F_Z: 1500,
  DEF_F_LONG: 6000,
  DEF_Z_APP: 20,
  DEF_Z_SAFE: 5,
  DEF_OVER: 20,
  DEF_EDGE: -10,
  SMALL_MARGIN: 0.2,
  AXIS_SELECT: "T02",
  DEF_SPINDLE: 2000,
  DEF_DWELL: 1,
  HOLD_Z: 70,
  HOLD_Y: 1000,
  FIRST_LEN_C90: 660,
  FIRST_LEN_C0: 960,
} as const;

export const DEFAULT_CSAW_PARAMS: CsawParams = {
  mode: "standard",
  layoutType: "uniform",
  xSize: 899,
  ySize: 449,
  customXWidths: [400, 300, 150],
  customYHeights: [350, 200],
  cutDepth: 50,
  material: "RF",
  nx: 1,
  ny: 1,
  startC: "C0",
  standardHold: "OFF",
  precutHold: "PRECUT",
  singlePg: false,
  oNum: "3715",
  rem: "",
  selectedRuleName: "",
};

export const DEFAULT_CSAW_SETTINGS: CsawSettings = {
  stockX: 900,
  stockY: 600,
  remFormatStandard: "{X}X{Y}X{Z}.{MAT}.{PCS}PCS",
  remFormatPrecutFirst: "NOKO-PRO.{MODE}.{X}X{Y}X{Z}.{MAT}",
  remFormatPrecutSecond: "NOKO-PRO.{X}X{Y}X{Z}.{MAT}",
};

export const DEFAULT_CSAW_BASE_GCODE = `G90G00G17G40G54G64M05
G00 X500. Y300.
G01 Z-10. F1000
G01 X600. F2000
G00 Z5.
G91G28X0.Y0.Z0.
M30`;

export function createDefaultCsawReplaceRules(): CsawReplaceRule[] {
  return [
    { id: "csaw-rule-1", name: "1.2号機仕様", before: "G28C0.", after: "G28C0.\\nM09" },
    { id: "csaw-rule-2", name: "1.2号機仕様", before: "M30", after: "M30\\n%" },
    { id: "csaw-rule-3", name: "3号機仕様", before: "T02(C-SAW)", after: "T01(C-SAW)" },
    { id: "csaw-rule-4", name: "3号機仕様", before: "H*", after: "H11" },
    { id: "csaw-rule-5", name: "特殊減速設定", before: "F6000.", after: "F4500." },
  ];
}

export function loadSavedCsawState(): CsawPersistedState {
  const fallback: CsawPersistedState = {
    params: { ...DEFAULT_CSAW_PARAMS },
    settings: { ...DEFAULT_CSAW_SETTINGS },
    replaceRules: createDefaultCsawReplaceRules(),
  };
  try {
    const raw = window.localStorage.getItem(CSAW_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CsawPersistedState>;
    const p: Partial<CsawParams> = parsed.params ?? {};
    const s: Partial<CsawSettings> = parsed.settings ?? {};
    const rules = Array.isArray(parsed.replaceRules)
      ? parsed.replaceRules
          .filter((r): r is CsawReplaceRule =>
            Boolean(r && typeof r.name === "string" && typeof r.before === "string"),
          )
          .map((r, i) => ({
            id: typeof r.id === "string" && r.id ? r.id : `csaw-rule-${i}`,
            name: r.name,
            before: r.before,
            after: typeof r.after === "string" ? r.after : "",
          }))
      : createDefaultCsawReplaceRules();
    const sanitizeDims = (arr: unknown, fallbackArr: number[]): number[] => {
      if (!Array.isArray(arr)) return [...fallbackArr];
      const cleaned = arr
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v) && v > 0);
      return cleaned.length > 0 ? cleaned : [...fallbackArr];
    };
    return {
      params: {
        mode: p.mode === "precut" ? "precut" : p.mode === "modify" ? "modify" : "standard",
        layoutType: p.layoutType === "custom" ? "custom" : "uniform",
        xSize: typeof p.xSize === "number" && Number.isFinite(p.xSize) ? p.xSize : fallback.params.xSize,
        ySize: typeof p.ySize === "number" && Number.isFinite(p.ySize) ? p.ySize : fallback.params.ySize,
        customXWidths: sanitizeDims(p.customXWidths, fallback.params.customXWidths),
        customYHeights: sanitizeDims(p.customYHeights, fallback.params.customYHeights),
        cutDepth:
          typeof p.cutDepth === "number" && Number.isFinite(p.cutDepth)
            ? p.cutDepth
            : fallback.params.cutDepth,
        material: p.material === "FF" ? "FF" : "RF",
        nx: typeof p.nx === "number" && Number.isFinite(p.nx) ? Math.max(1, Math.round(p.nx)) : 1,
        ny: typeof p.ny === "number" && Number.isFinite(p.ny) ? Math.max(1, Math.round(p.ny)) : 1,
        startC: p.startC === "C90" ? "C90" : "C0",
        standardHold: p.standardHold === "ON" ? "ON" : "OFF",
        precutHold: p.precutHold === "BOTH" ? "BOTH" : "PRECUT",
        singlePg: typeof p.singlePg === "boolean" ? p.singlePg : false,
        oNum: typeof p.oNum === "string" ? p.oNum : fallback.params.oNum,
        rem: typeof p.rem === "string" ? p.rem : "",
        selectedRuleName: typeof p.selectedRuleName === "string" ? p.selectedRuleName : "",
      },
      settings: {
        stockX:
          typeof s.stockX === "number" && Number.isFinite(s.stockX) && s.stockX > 0
            ? s.stockX
            : fallback.settings.stockX,
        stockY:
          typeof s.stockY === "number" && Number.isFinite(s.stockY) && s.stockY > 0
            ? s.stockY
            : fallback.settings.stockY,
        remFormatStandard:
          typeof s.remFormatStandard === "string" && s.remFormatStandard.trim()
            ? s.remFormatStandard
            : fallback.settings.remFormatStandard,
        remFormatPrecutFirst:
          typeof s.remFormatPrecutFirst === "string" && s.remFormatPrecutFirst.trim()
            ? s.remFormatPrecutFirst
            : fallback.settings.remFormatPrecutFirst,
        remFormatPrecutSecond:
          typeof s.remFormatPrecutSecond === "string" && s.remFormatPrecutSecond.trim()
            ? s.remFormatPrecutSecond
            : fallback.settings.remFormatPrecutSecond,
      },
      replaceRules: rules,
    };
  } catch {
    return fallback;
  }
}

export function saveCsawState(state: CsawPersistedState): void {
  try {
    window.localStorage.setItem(CSAW_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

/** VBA FD関数完全互換：小数3桁丸め＋末尾0除去＋整数でも末尾ドット付与 */
export function formatNcDecimal(val: number): string {
  let s = Number(val).toFixed(3);
  s = s.replace(/\.?0+$/, "");
  if (s === "-0") s = "0";
  if (!s.includes(".")) {
    s = `${s}.`;
  }
  return s;
}

interface RemTemplateData {
  x: number | string;
  y: number | string;
  z: number;
  mat: CsawMaterial;
  pcs: number;
  mode?: string;
  oNum?: string;
}

export function parseRemFormat(format: string, data: RemTemplateData): string {
  return format
    .replace(/{X}/g, String(data.x))
    .replace(/{Y}/g, String(data.y))
    .replace(/{Z}/g, String(data.z))
    .replace(/{MAT}/g, data.mat)
    .replace(/{PCS}/g, String(data.pcs))
    .replace(/{MODE}/g, data.mode ?? "")
    .replace(/{ONUM}/g, data.oNum ?? "");
}

interface ComputedGeometry {
  xLines: number[];
  yLines: number[];
  xWidths: number[];
  yHeights: number[];
  pieces: CsawPieceRect[];
  totalSpanX: number;
  totalSpanY: number;
  travelX: number;
  travelY: number;
  totalLengthM: number;
  zCut: number;
  hNo: number;
  warnZ: boolean;
  kerf: number;
  pcs: number;
}

/** 切込深さ (mm) から標準 H 番号を自動決定 */
export function resolveCsawHNumber(cutDepthAbs: number): { hNo: number; warnZ: boolean } {
  const z = Math.abs(cutDepthAbs);
  if (z <= 50) return { hNo: 18, warnZ: false };
  if (z <= 75) return { hNo: 19, warnZ: false };
  if (z <= 100) return { hNo: 20, warnZ: false };
  return { hNo: 18, warnZ: true };
}

/** 材質ごとの刃厚 (kerf) とオフセット定数 */
export function getCsawMaterialSpec(material: CsawMaterial): {
  kerf: number;
  xLeft: number;
  xRightOffset: number;
  yBottom: number;
  yTopOffset: number;
} {
  const c = CSAW_CONSTANTS;
  if (material === "FF") {
    const kerf = 4.0;
    const bigM = 0.7;
    return {
      kerf,
      xLeft: -bigM,
      xRightOffset: kerf - bigM, // +3.3
      yBottom: -(kerf - bigM), // -3.3
      yTopOffset: bigM, // +0.7
    };
  }
  const kerf = 3.4;
  const bigM = 3.2;
  return {
    kerf,
    xLeft: -c.SMALL_MARGIN, // -0.2
    xRightOffset: bigM, // +3.2
    yBottom: -bigM, // -3.2
    yTopOffset: c.SMALL_MARGIN, // +0.2
  };
}

function computeSawGeometry(p: CsawParams): ComputedGeometry {
  const c = CSAW_CONSTANTS;
  const zCutInput = Math.abs(p.cutDepth);
  const zCut = -zCutInput;
  const { hNo, warnZ } = resolveCsawHNumber(zCutInput);
  const spec = getCsawMaterialSpec(p.material);
  const kerf = spec.kerf;

  const xWidths: number[] =
    p.layoutType === "custom"
      ? p.customXWidths.filter((w) => Number.isFinite(w) && w > 0)
      : Array.from({ length: Math.max(1, p.nx) }, () => p.xSize);
  const yHeights: number[] =
    p.layoutType === "custom"
      ? p.customYHeights.filter((h) => Number.isFinite(h) && h > 0)
      : Array.from({ length: Math.max(1, p.ny) }, () => p.ySize);

  // X カットライン（左端 xLeft から各列幅 + 刃厚 kerf を累積）
  const xLines: number[] = [spec.xLeft];
  const colStarts: number[] = [];
  let accX = 0;
  for (let i = 0; i < xWidths.length; i++) {
    const w = xWidths[i];
    colStarts.push(accX);
    const rightCut = i === 0 ? w + spec.xRightOffset : xLines[i] + kerf + w;
    xLines.push(Number(rightCut.toFixed(4)));
    accX += w + kerf;
  }

  // Y カットライン（下端 yBottom から各行高さ + 刃厚 kerf を累積）
  const yLines: number[] = [spec.yBottom];
  const rowStarts: number[] = [];
  let accY = 0;
  for (let j = 0; j < yHeights.length; j++) {
    const h = yHeights[j];
    rowStarts.push(accY);
    const topCut = j === 0 ? h + spec.yTopOffset : yLines[j] + kerf + h;
    yLines.push(Number(topCut.toFixed(4)));
    accY += h + kerf;
  }

  // 2D ボード表示用の各製品ピース仕上がり矩形
  const pieces: CsawPieceRect[] = [];
  for (let j = 0; j < yHeights.length; j++) {
    for (let i = 0; i < xWidths.length; i++) {
      pieces.push({
        col: i,
        row: j,
        x: colStarts[i],
        y: rowStarts[j],
        width: xWidths[i],
        height: yHeights[j],
      });
    }
  }

  const totalSpanX =
    xWidths.reduce((a, b) => a + b, 0) + Math.max(0, xWidths.length - 1) * kerf;
  const totalSpanY =
    yHeights.reduce((a, b) => a + b, 0) + Math.max(0, yHeights.length - 1) * kerf;

  const travelX = xLines[xLines.length - 1] - xLines[0] + c.DEF_OVER;
  const travelY = yLines[yLines.length - 1] - yLines[0] + c.DEF_OVER;
  const totalLengthM = (xLines.length * travelY + yLines.length * travelX) / 1000;

  return {
    xLines,
    yLines,
    xWidths,
    yHeights,
    pieces,
    totalSpanX,
    totalSpanY,
    travelX,
    travelY,
    totalLengthM,
    zCut,
    hNo,
    warnZ,
    kerf,
    pcs: xWidths.length * yHeights.length,
  };
}

function formatDimSummaryForRem(dims: number[]): string {
  if (dims.length === 0) return "0";
  const allSame = dims.every((v) => Math.abs(v - dims[0]) < 1e-6);
  if (allSame) return String(dims[0]);
  return dims.map((v) => String(v)).join("+");
}

function emitHoldSequence(lines: string[]): void {
  const c = CSAW_CONSTANTS;
  lines.push("");
  lines.push(`Z${formatNcDecimal(c.HOLD_Z)}`);
  lines.push(`Y${formatNcDecimal(c.HOLD_Y)}`);
  lines.push("M00");
  lines.push("Y0.");
  lines.push(`G90G00Z${formatNcDecimal(c.DEF_Z_SAFE)}`);
  lines.push("");
}

function emitVerticalSeries(
  lines: string[],
  xLines: number[],
  travelY: number,
  firstOverride: number,
  holdMode: boolean,
  zCut: number,
): void {
  const c = CSAW_CONSTANTS;
  let first = true;
  for (let i = xLines.length - 1; i >= 0; i--) {
    const x = xLines[i];
    if (!first) {
      lines.push(`X${formatNcDecimal(x)}Y${formatNcDecimal(c.DEF_EDGE)}`);
    }
    const moveLen = first && firstOverride > 0 ? firstOverride : travelY;
    lines.push(`G01Z${formatNcDecimal(zCut)}F${formatNcDecimal(c.DEF_F_Z)}`);
    lines.push(`G91Y${formatNcDecimal(moveLen)}F${formatNcDecimal(c.DEF_F_LONG)}`);
    lines.push(`G90G00Z${formatNcDecimal(c.DEF_Z_SAFE)}`);
    if (holdMode && first) {
      emitHoldSequence(lines);
    }
    first = false;
  }
}

function emitHorizontalSeries(
  lines: string[],
  yLines: number[],
  travelX: number,
  firstOverride: number,
  holdMode: boolean,
  zCut: number,
): void {
  const c = CSAW_CONSTANTS;
  let first = true;
  for (let j = yLines.length - 1; j >= 0; j--) {
    const y = yLines[j];
    if (!first) {
      lines.push(`X${formatNcDecimal(c.DEF_EDGE)}Y${formatNcDecimal(y)}`);
    }
    const moveLen = first && firstOverride > 0 ? firstOverride : travelX;
    lines.push(`G01Z${formatNcDecimal(zCut)}F${formatNcDecimal(c.DEF_F_Z)}`);
    lines.push(`G91X${formatNcDecimal(moveLen)}F${formatNcDecimal(c.DEF_F_LONG)}`);
    lines.push(`G90G00Z${formatNcDecimal(c.DEF_Z_SAFE)}`);
    if (holdMode && first) {
      emitHoldSequence(lines);
    }
    first = false;
  }
}

function buildStandardGcodeRaw(p: CsawParams, settings: CsawSettings, g: ComputedGeometry): string {
  const c = CSAW_CONSTANTS;
  const holdMode = p.standardHold === "ON";
  const oNumCell = p.oNum.trim() !== "" ? p.oNum.trim() : "????";

  const remSText = parseRemFormat(settings.remFormatStandard, {
    x: p.layoutType === "custom" ? formatDimSummaryForRem(g.xWidths) : p.xSize,
    y: p.layoutType === "custom" ? formatDimSummaryForRem(g.yHeights) : p.ySize,
    z: p.cutDepth,
    mat: p.material,
    pcs: g.pcs,
    oNum: oNumCell,
  });

  // 単体PGがONの時はO番号横コメント用に最初の `.` より前を自動除去（手動REM優先）
  let remSTextClean = remSText;
  if (remSTextClean.includes(".")) {
    remSTextClean = remSTextClean.substring(remSTextClean.indexOf(".") + 1);
  }
  if (p.rem.trim() !== "") {
    remSTextClean = p.rem.trim();
  }

  const firstVert = p.startC === "C90" && holdMode ? c.FIRST_LEN_C90 : 0;
  const firstHori = p.startC === "C0" && holdMode ? c.FIRST_LEN_C0 : 0;

  const L: string[] = [];
  if (p.singlePg) {
    L.push("%");
    L.push(`O${oNumCell}(${remSTextClean})`);
    L.push("G90G00G17G40G64M05");
  }

  if (g.warnZ) {
    L.push("(WARNING: Z-CUT DEPTH EXCEEDS 100mm! VERIFY H-COMPENSATION NUMBER!)");
    L.push("");
  }

  const firstX = g.xLines[g.xLines.length - 1];
  const firstY = g.yLines[g.yLines.length - 1];

  if (!p.singlePg) {
    L.push("");
    L.push(`(${remSText})`);
  }

  if (p.startC === "C90") {
    L.push(`G90${c.DEF_WCS}X${formatNcDecimal(firstX)}Y${formatNcDecimal(c.DEF_EDGE)}`);
  } else {
    L.push(`G90${c.DEF_WCS}X${formatNcDecimal(c.DEF_EDGE)}Y${formatNcDecimal(firstY)}`);
  }

  L.push(`${c.AXIS_SELECT}(C-SAW)`);
  L.push(`M03S${c.DEF_SPINDLE}`);
  L.push(`G04X${formatNcDecimal(c.DEF_DWELL)}`);
  L.push(`G90G01G43H${g.hNo}Z${formatNcDecimal(c.DEF_Z_APP)}F${c.DEF_F_APP}`);
  L.push(`Z${formatNcDecimal(c.DEF_Z_SAFE)}F3000`);

  if (p.startC === "C90") {
    L.push("G00C90.");
    emitVerticalSeries(L, g.xLines, g.travelY, firstVert, holdMode, g.zCut);
    L.push("");
    L.push(`X${formatNcDecimal(c.DEF_EDGE)}Y${formatNcDecimal(firstY)}`);
    L.push("C0.");
    emitHorizontalSeries(L, g.yLines, g.travelX, 0, false, g.zCut);
  } else {
    L.push("C0.");
    emitHorizontalSeries(L, g.yLines, g.travelX, firstHori, holdMode, g.zCut);
    L.push("");
    L.push(`X${formatNcDecimal(firstX)}Y${formatNcDecimal(c.DEF_EDGE)}`);
    L.push("G00C90.");
    emitVerticalSeries(L, g.xLines, g.travelY, 0, false, g.zCut);
  }

  L.push("G28C0.");
  L.push("G90G00G49Z0.");
  L.push("M05");
  L.push("G91G28X0.Y0.Z0.");
  L.push("M30");
  if (p.singlePg) {
    L.push("%");
  }

  return L.join("\r\n");
}

function emitFirstCut(
  axis: "X" | "Y",
  firstLen: number,
  travel: number,
  holdMode: boolean,
  zCut: number,
): string {
  const L: string[] = [];
  const moveLen = firstLen > 0 ? firstLen : travel;
  L.push(`G01Z${formatNcDecimal(zCut)}F1500.`);
  if (axis === "X") {
    L.push(`G91Y${formatNcDecimal(moveLen)}F6000.`);
  } else {
    L.push(`G91X${formatNcDecimal(moveLen)}F6000.`);
  }
  L.push("G90G00Z5.");

  if (holdMode) {
    L.push("");
    L.push("Z70.");
    L.push("Y1000.");
    L.push("M00");
    L.push("Y0.");
    L.push("G90G00Z5.");
  }
  return L.join("\r\n");
}

function emitRemainCuts(
  axis: "X" | "Y",
  lines: number[],
  travel: number,
  zCut: number,
  includeFirst: boolean,
  startC: CsawStartC,
): string {
  const L: string[] = [];
  let skipFirst = (startC === "C0" && axis === "Y") || (startC === "C90" && axis === "X");
  const startIdx = includeFirst ? lines.length - 1 : lines.length - 2;

  for (let i = startIdx; i >= 0; i--) {
    if (skipFirst) {
      skipFirst = false;
    } else if (axis === "X") {
      L.push(`X${formatNcDecimal(lines[i])}Y-10.`);
    } else {
      L.push(`X-10.Y${formatNcDecimal(lines[i])}`);
    }
    L.push(`G01Z${formatNcDecimal(zCut)}F1500.`);
    if (axis === "X") {
      L.push(`G91Y${formatNcDecimal(travel)}F6000.`);
    } else {
      L.push(`G91X${formatNcDecimal(travel)}F6000.`);
    }
    L.push("G90G00Z5.");
  }
  return L.join("\r\n");
}

function replaceFirstG90(txt: string): string {
  const ZENHAN_TAG = "G90G00G17G40G54G64M05";
  const posZen = txt.indexOf(ZENHAN_TAG);
  const searchStart = posZen >= 0 ? posZen + ZENHAN_TAG.length : 0;
  const sub = txt.substring(searchStart);
  const p = sub.indexOf("G90");
  if (p >= 0) {
    return `${txt.substring(0, searchStart + p)}G54G90${sub.substring(p + 3)}`;
  }
  return txt;
}

function buildPrecutGcodeRaw(
  p: CsawParams,
  settings: CsawSettings,
  g: ComputedGeometry,
  baseGcode: string,
): string {
  const c = CSAW_CONSTANTS;
  const firstVert = p.startC === "C90" ? c.FIRST_LEN_C90 : 0;
  const firstHori = p.startC === "C0" ? c.FIRST_LEN_C0 : 0;
  const firstX = g.xLines[g.xLines.length - 1];
  const firstY = g.yLines[g.yLines.length - 1];

  // 前半生成
  const zenhanLines: string[] = [];
  const modeLabel = p.precutHold === "PRECUT" ? "PRECUT" : "BOTH";
  const remFirst = parseRemFormat(settings.remFormatPrecutFirst, {
    x: p.layoutType === "custom" ? formatDimSummaryForRem(g.xWidths) : p.xSize,
    y: p.layoutType === "custom" ? formatDimSummaryForRem(g.yHeights) : p.ySize,
    z: p.cutDepth,
    mat: p.material,
    pcs: g.pcs,
    mode: modeLabel,
    oNum: p.oNum,
  });

  zenhanLines.push(`(${remFirst})`);
  zenhanLines.push("G90G00G17G40G64M05");

  if (p.startC === "C90") {
    zenhanLines.push(`G90${c.DEF_WCS}X${formatNcDecimal(firstX)}Y-10.`);
  } else {
    zenhanLines.push(`G90${c.DEF_WCS}X-10.Y${formatNcDecimal(firstY)}`);
  }

  zenhanLines.push("T02(C-SAW)");
  zenhanLines.push("M03S2000");
  zenhanLines.push("G04X1.");
  if (p.precutHold === "PRECUT" && p.startC === "C90") {
    zenhanLines.push(`G90G01G43H${g.hNo}Z20.F5000.`);
  } else {
    zenhanLines.push(`G90G01G43H${g.hNo}Z20.F5000`);
  }
  zenhanLines.push("Z5.F3000");

  if (p.precutHold === "PRECUT") {
    if (p.startC === "C0") {
      zenhanLines.push("C0.");
      zenhanLines.push(emitFirstCut("Y", firstHori, g.travelX, true, g.zCut));
    } else {
      zenhanLines.push("G00C90.");
      zenhanLines.push(emitFirstCut("X", firstVert, g.travelY, true, g.zCut));
    }
  } else {
    // BOTH
    if (p.startC === "C90") {
      zenhanLines.push("G00C90.");
      zenhanLines.push(emitFirstCut("X", firstVert, g.travelY, true, g.zCut));
      zenhanLines.push(`\r\nX-10.Y${formatNcDecimal(firstY)}`);
      zenhanLines.push("C0.");
      zenhanLines.push(emitFirstCut("Y", 0, g.travelX, true, g.zCut));
    } else {
      zenhanLines.push("C0.");
      zenhanLines.push(emitFirstCut("Y", firstHori, g.travelX, true, g.zCut));
      zenhanLines.push(`\r\nX${formatNcDecimal(firstX)}Y-10.`);
      zenhanLines.push("G00C90.");
      zenhanLines.push(emitFirstCut("X", 0, g.travelY, true, g.zCut));
    }
  }

  zenhanLines.push("G28C0.");
  zenhanLines.push("G90G00G49Z0.");
  zenhanLines.push("M05");
  zenhanLines.push("");
  zenhanLines.push("G90G55X0.Y0.Z0.");
  zenhanLines.push("G17G49G91G28X0.Z0.M05");
  const zenhan = zenhanLines.join("\r\n");

  // 後半生成
  const kouhanLines: string[] = [];
  const remSecond = parseRemFormat(settings.remFormatPrecutSecond, {
    x: p.layoutType === "custom" ? formatDimSummaryForRem(g.xWidths) : p.xSize,
    y: p.layoutType === "custom" ? formatDimSummaryForRem(g.yHeights) : p.ySize,
    z: p.cutDepth,
    mat: p.material,
    pcs: g.pcs,
    oNum: p.oNum,
  });
  kouhanLines.push("");
  kouhanLines.push(`(${remSecond})`);

  const secondX = g.xLines[g.xLines.length - 2];
  const secondY = g.yLines[g.yLines.length - 2];
  if (p.startC === "C0") {
    kouhanLines.push(`G90G55X-10.Y${formatNcDecimal(secondY)}`);
  } else {
    kouhanLines.push(`G90G55X${formatNcDecimal(secondX)}Y-10.`);
  }
  kouhanLines.push("T02(C-SAW)");
  kouhanLines.push("M03S2000");
  kouhanLines.push("G04X1.");
  kouhanLines.push(`G90G01G43H${g.hNo}Z20.F5000`);
  kouhanLines.push("Z5.F3000");

  const includeFirstChanged = p.precutHold === "PRECUT";
  if (p.startC === "C0") {
    kouhanLines.push("C0.");
    kouhanLines.push(emitRemainCuts("Y", g.yLines, g.travelX, g.zCut, false, p.startC));
    kouhanLines.push("G00C90.");
    kouhanLines.push(
      emitRemainCuts("X", g.xLines, g.travelY, g.zCut, includeFirstChanged, p.startC),
    );
  } else {
    kouhanLines.push("G00C90.");
    kouhanLines.push(emitRemainCuts("X", g.xLines, g.travelY, g.zCut, false, p.startC));
    kouhanLines.push("C0.");
    kouhanLines.push(
      emitRemainCuts("Y", g.yLines, g.travelX, g.zCut, includeFirstChanged, p.startC),
    );
  }

  kouhanLines.push("G28C0.");
  kouhanLines.push("G90G00G49Z0.");
  kouhanLines.push("M05");
  kouhanLines.push("G91G28X0.Y0.Z0.");
  kouhanLines.push("M30");
  const kouhan = kouhanLines.join("\r\n");

  // ベースGコードと合成
  let merged = replaceFirstG90(baseGcode);
  const ZENHAN_TAG = "G90G00G17G40G54G64M05";
  if (merged.includes(ZENHAN_TAG)) {
    merged = merged.replace(ZENHAN_TAG, zenhan);
  } else {
    merged = `${zenhan}\r\n${merged}`;
  }

  const kouhanReg = /G91G28X0\.?Y0\.?Z0\.?[\r\n]+M30/;
  const m30Reg = /^\s*M30\s*$/m;
  if (kouhanReg.test(merged)) {
    merged = merged.replace(kouhanReg, kouhan);
  } else if (m30Reg.test(merged)) {
    merged = merged.replace(m30Reg, kouhan);
  } else {
    merged = `${merged}\r\n${kouhan}`;
  }

  return merged;
}

function escapeRegex(text: string): string {
  return text.replace(/[\\.+()[\]{}^$|]/g, "\\$&");
}

function wildcardToRegex(pattern: string): string {
  let s = escapeRegex(pattern);
  s = s.replace(/X\*/g, "X([^Y\\r\\n]+)");
  s = s.replace(/Y\*/g, "Y([^Z\\r\\n]+)");
  s = s.replace(/Z\*/g, "Z([^\\r\\n]+)");
  s = s.replace(/\?\?\?/g, "([0-9])([0-9])([0-9])");
  s = s.replace(/\*/g, "(.+?)");
  s = s.replace(/\?/g, ".");
  return s;
}

export function applyCsawReplaceRules(
  baseCode: string,
  rules: CsawReplaceRule[],
  ruleName: string,
): string {
  if (!ruleName) return baseCode;
  let result = baseCode;
  const targets = rules.filter((r) => r.name === ruleName && r.before.length > 0);
  for (const rule of targets) {
    const beforeTxt = wildcardToRegex(rule.before.replace(/\\n/g, "\r\n"));
    const afterTxt = rule.after
      .replace(/\\n/g, "\r\n")
      .replace(/\\([1-9])/g, "$$$1")
      .replace(/\r?\n/g, "\r\n");
    try {
      const re = new RegExp(beforeTxt, "gm");
      result = result.replace(re, afterTxt);
    } catch {
      // 無効な正規表現はスキップ
    }
  }
  return result;
}

/** パラメータ・設定・置換ルールから最終 C-SAW Gコードと統計情報を生成 */
export function generateCsawGcode(
  params: CsawParams,
  settings: CsawSettings,
  replaceRules: CsawReplaceRule[],
  baseGcode: string,
): CsawGenerateResult {
  const kerfFallback = params.material === "FF" ? 4.0 : 3.4;
  if (params.layoutType === "custom") {
    const validX = params.customXWidths.filter((w) => Number.isFinite(w) && w > 0);
    const validY = params.customYHeights.filter((h) => Number.isFinite(h) && h > 0);
    if (validX.length === 0 || validY.length === 0) {
      return {
        gcode: "",
        error: "異形組み合わせでは X 列幅・Y 行高さをそれぞれ 1 件以上（0 より大きい値）入力してください。",
        warnZ: false,
        pcs: 0,
        hNo: 18,
        totalLengthM: 0,
        kerf: kerfFallback,
        pieces: [],
        totalSpanX: 0,
        totalSpanY: 0,
      };
    }
  } else {
    if (
      !Number.isFinite(params.xSize) ||
      params.xSize <= 0 ||
      !Number.isFinite(params.ySize) ||
      params.ySize <= 0
    ) {
      return {
        gcode: "",
        error: "製品寸法 X / Y は 0 より大きい値を入力してください。",
        warnZ: false,
        pcs: 0,
        hNo: 18,
        totalLengthM: 0,
        kerf: kerfFallback,
        pieces: [],
        totalSpanX: 0,
        totalSpanY: 0,
      };
    }
    if (params.nx < 1 || params.ny < 1) {
      return {
        gcode: "",
        error: "取り数 (NX / NY) は 1 以上を入力してください。",
        warnZ: false,
        pcs: 0,
        hNo: 18,
        totalLengthM: 0,
        kerf: kerfFallback,
        pieces: [],
        totalSpanX: 0,
        totalSpanY: 0,
      };
    }
  }

  const geom = computeSawGeometry(params);
  let code =
    params.mode === "precut"
      ? buildPrecutGcodeRaw(params, settings, geom, baseGcode)
      : buildStandardGcodeRaw(params, settings, geom);

  if (params.selectedRuleName) {
    code = applyCsawReplaceRules(code, replaceRules, params.selectedRuleName);
  }

  return {
    gcode: code,
    error: null,
    warnZ: geom.warnZ,
    pcs: geom.pcs,
    hNo: geom.hNo,
    totalLengthM: geom.totalLengthM,
    kerf: geom.kerf,
    pieces: geom.pieces,
    totalSpanX: geom.totalSpanX,
    totalSpanY: geom.totalSpanY,
  };
}

/** 出力Gコードを2Dシミュレータ描画用の線分列へ簡易パース */
export function parseCsawSimSegments(gcode: string): CsawSimSegment[] {
  const lines = gcode.split(/\r?\n/);
  const segments: CsawSimSegment[] = [];
  let currentX = 0;
  let currentY = 0;
  let currentZ = 5;

  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("(") || t.startsWith("%")) continue;
    if (t.includes("G04") || t.includes("M03") || t.includes("M05") || t.includes("T02")) continue;

    let isAbsolute = true;
    if (t.includes("G90")) isAbsolute = true;
    if (t.includes("G91")) isAbsolute = false;

    const xMatch = t.match(/X(-?\d*\.?\d+)/);
    const yMatch = t.match(/Y(-?\d*\.?\d+)/);
    const zMatch = t.match(/Z(-?\d*\.?\d+)/);

    if (zMatch) {
      const parsedZ = parseFloat(zMatch[1]);
      if (Number.isFinite(parsedZ)) currentZ = parsedZ;
    }

    let hasMove = false;
    let newX = currentX;
    let newY = currentY;
    if (xMatch) {
      const val = parseFloat(xMatch[1]);
      if (Number.isFinite(val)) {
        newX = isAbsolute ? val : currentX + val;
        hasMove = true;
      }
    }
    if (yMatch) {
      const val = parseFloat(yMatch[1]);
      if (Number.isFinite(val)) {
        newY = isAbsolute ? val : currentY + val;
        hasMove = true;
      }
    }

    if (hasMove) {
      segments.push({
        x1: currentX,
        y1: currentY,
        x2: newX,
        y2: newY,
        z: currentZ,
        isCut: currentZ < 0,
      });
      currentX = newX;
      currentY = newY;
    }
  }
  return segments;
}

/** DNC 出力用の既定ファイル名を生成（例: 899X449X50.RF.1PCS(O3715).dnc） */
export function buildCsawDncFileName(gcode: string, params: CsawParams): string {
  const oMatch = gcode.match(/O(\d+|\?+)/);
  const oNum = oMatch ? oMatch[1] : params.oNum.trim() || "0000";
  const remMatch = gcode.match(/\(([^)]+)\)/);
  const rawRem = remMatch ? remMatch[1] : `${params.xSize}X${params.ySize}`;
  const safeRem = rawRem.replace(/[\\/:*?"<>|]/g, "_");
  return `${safeRem}(O${oNum}).dnc`;
}

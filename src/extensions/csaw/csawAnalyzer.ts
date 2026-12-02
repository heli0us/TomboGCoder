// C-SAW 既存 Gコード逆解析（Extractor）・カット編集モデル・部分差し替え（Patcher）
// 将来の汎用 NC 簡易 CAM 改変ツールへ発展できる 3 層構造（Extract -> Edit -> Patch）

import {
  CSAW_CONSTANTS,
  type CsawMaterial,
  type CsawPieceRect,
  type CsawSimSegment,
  formatNcDecimal,
  getCsawMaterialSpec,
} from "./csawEngine";

export type CsawCutAxis = "X" | "Y";

/** 1 本の C-SAW 切断パス（縦切り: axis="X"/C90、横切り: axis="Y"/C0） */
export interface CsawEditableCut {
  id: string;
  /** "X" = 縦切り (X固定でY送り・C90), "Y" = 横切り (Y固定でX送り・C0) */
  axis: CsawCutAxis;
  /** カットライン位置 (縦切りなら X 座標、横切りなら Y 座標) */
  position: number;
  /** 送り開始座標 (通常 -10 等) */
  start: number;
  /** 切断送り距離 (mm、符号付き。通常は正) */
  length: number;
  /** 切込深さ Z (mm、負値。例: -50) */
  zCut: number;
  /** Z 多段分割切り回数 (1=一発切り、2以上=等分割して複数パス) */
  zPasses: number;
  /** Z 切込送り速度 (F) */
  feedZ: number;
  /** 切断送り速度 (F) */
  feedCut: number;
  /** このカット直後に押え一時停止 (Z70/Y1000/M00/Y0) を挿入するか */
  holdAfter: boolean;
  /** 有効/無効（OFF にすると出力からスキップ） */
  enabled: boolean;
}

/** 抽出された C-SAW ブロックのヘッダ・フッタ設定 */
export interface CsawBlockHeader {
  wcs: string;
  toolLine: string;
  spindleSpeed: number;
  dwellSec: number;
  hNo: number;
  zApproach: number;
  feedApproach: number;
  zSafe: number;
  feedSafe: number;
  hasG28C0: boolean;
  hasG49: boolean;
  hasM05: boolean;
}

/** 既存 NC ソースから抽出された 1 つの C-SAW 加工ブロック */
export interface CsawParsedBlock {
  id: string;
  label: string;
  programNumber: string;
  /** 0-based 行インデックス（置換開始行・含む） */
  startLineIdx: number;
  /** 0-based 行インデックス（置換終了行・含む） */
  endLineIdx: number;
  header: CsawBlockHeader;
  cuts: CsawEditableCut[];
  originalSnippet: string;
}

export interface CsawEditableSimSegment extends CsawSimSegment {
  cutId: string | null;
  cutIndex: number;
}

export interface CsawInferredLayout {
  xWidths: number[];
  yHeights: number[];
  pieces: CsawPieceRect[];
  totalSpanX: number;
  totalSpanY: number;
}

const EPS = 0.05;

function stripNcComments(line: string): string {
  return line.replace(/\([^)]*\)/g, "").trim();
}

function matchNumberAfter(code: string, letter: string): number | null {
  const re = new RegExp(`${letter}(-?\\d*\\.?\\d+)`, "i");
  const m = code.match(re);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) ? val : null;
}

function isCsawToolLine(line: string): boolean {
  const upper = line.toUpperCase();
  return upper.includes("C-SAW") || upper.includes("CSAW") || upper.includes("NOKO");
}

function isApproachMoveLine(code: string): boolean {
  if (!code) return false;
  const upper = code.toUpperCase();
  if (upper.includes("G28") || upper.includes("G49") || upper.includes("M05")) return false;
  return (upper.includes("X") || upper.includes("Y")) && !upper.includes("G01");
}

/** 既存 NC ソース全体から C-SAW 加工ブロック群を自動抽出する */
export function analyzeCsawBlocks(source: string): CsawParsedBlock[] {
  if (!source.trim()) return [];
  const rawLines = source.split(/\r?\n/);
  const blocks: CsawParsedBlock[] = [];

  let currentProg = "MAIN";
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();
    const oMatch = trimmed.match(/^O(\d+)/i);
    if (oMatch) {
      currentProg = `O${oMatch[1]}`;
    }

    if (!isCsawToolLine(trimmed)) {
      i += 1;
      continue;
    }

    // 1. 開始行を特定（直前に G90 G55 X... Y... のアプローチ位置決め行があれば含める）
    let startIdx = i;
    let wcs = CSAW_CONSTANTS.DEF_WCS as string;
    if (i > 0) {
      const prevCode = stripNcComments(rawLines[i - 1]).toUpperCase();
      if (isApproachMoveLine(prevCode)) {
        startIdx = i - 1;
        const wcsMatch = prevCode.match(/G(5[4-9])/);
        if (wcsMatch) wcs = `G${wcsMatch[1]}`;
      }
    }

    // 2. 終了行を特定（M05 / G49 / M30 / 次工具 / 次O番号 まで走査）
    let endIdx = i;
    let hasG28C0 = false;
    let hasG49 = false;
    let hasM05 = false;
    for (let j = i + 1; j < rawLines.length; j++) {
      const code = stripNcComments(rawLines[j]).toUpperCase();
      if (!code) continue;
      if (/^O\d+/.test(code) || code.startsWith("%")) break;
      if (code.includes("M06") || (isCsawToolLine(rawLines[j]) && j > i)) break;
      if (code.includes("M30") || code.includes("M02")) break;
      if (code.includes("G91G28X0") || (code.includes("G28") && code.includes("X0"))) {
        // ブロック終了後の機械原点復帰行は手前で止める（後ろに他工程やM30が続くため）
        break;
      }

      endIdx = j;
      if (code.includes("G28") && code.includes("C")) hasG28C0 = true;
      if (code.includes("G49")) hasG49 = true;
      if (code.includes("M05")) {
        hasM05 = true;
        break;
      }
    }

    // 3. ブロック内のヘッダ情報と個別カット線を抽出
    const header: CsawBlockHeader = {
      wcs,
      toolLine: trimmed,
      spindleSpeed: CSAW_CONSTANTS.DEF_SPINDLE,
      dwellSec: CSAW_CONSTANTS.DEF_DWELL,
      hNo: 18,
      zApproach: CSAW_CONSTANTS.DEF_Z_APP,
      feedApproach: CSAW_CONSTANTS.DEF_F_APP,
      zSafe: CSAW_CONSTANTS.DEF_Z_SAFE,
      feedSafe: 3000,
      hasG28C0: hasG28C0 || true,
      hasG49: hasG49 || true,
      hasM05: hasM05 || true,
    };

    const cuts: CsawEditableCut[] = [];
    let isAbsolute = true;
    let curX = 0;
    let curY = 0;
    let curZ = 20;
    let curC: number | null = null;
    let curFeed = CSAW_CONSTANTS.DEF_F_LONG as number;
    let lastZFeed = CSAW_CONSTANTS.DEF_F_Z as number;
    let sawG43 = false;

    for (let j = startIdx; j <= endIdx; j++) {
      const code = stripNcComments(rawLines[j]).toUpperCase();
      if (!code) continue;

      const wcsM = code.match(/G(5[4-9])/);
      if (wcsM) header.wcs = `G${wcsM[1]}`;

      if (code.includes("M03") || code.includes("M04")) {
        const sVal = matchNumberAfter(code, "S");
        if (sVal && sVal > 0) header.spindleSpeed = sVal;
        continue;
      }
      if (code.includes("G04")) {
        const dVal = matchNumberAfter(code, "X") ?? matchNumberAfter(code, "P");
        if (dVal && dVal > 0) header.dwellSec = dVal >= 100 ? dVal / 1000 : dVal;
        continue;
      }
      if (code.includes("G28") || code.includes("G49") || code.includes("M05")) {
        continue;
      }
      if (code.includes("M00")) {
        if (cuts.length > 0) {
          cuts[cuts.length - 1].holdAfter = true;
        }
        continue;
      }
      if (isCsawToolLine(rawLines[j])) {
        continue;
      }

      if (code.includes("G90")) isAbsolute = true;
      if (code.includes("G91")) isAbsolute = false;

      const cVal = matchNumberAfter(code, "C");
      if (cVal !== null) curC = cVal;

      const fVal = matchNumberAfter(code, "F");
      if (fVal !== null && fVal > 0) curFeed = fVal;

      const xVal = matchNumberAfter(code, "X");
      const yVal = matchNumberAfter(code, "Y");
      const zVal = matchNumberAfter(code, "Z");

      if (code.includes("G43")) {
        sawG43 = true;
        const hVal = matchNumberAfter(code, "H");
        if (hVal && hVal > 0) header.hNo = Math.round(hVal);
        if (zVal !== null) {
          header.zApproach = zVal;
          curZ = zVal;
        }
        if (fVal !== null && fVal > 0) header.feedApproach = fVal;
        continue;
      }

      const prevX = curX;
      const prevY = curY;
      const prevZ = curZ;

      if (zVal !== null) {
        const nextZ = isAbsolute ? zVal : curZ + zVal;
        if (sawG43 && cuts.length === 0 && nextZ > 0 && nextZ < header.zApproach) {
          header.zSafe = nextZ;
          if (fVal !== null && fVal > 0) header.feedSafe = fVal;
        }
        if (nextZ < 0 && fVal !== null && fVal > 0) {
          lastZFeed = fVal;
        }
        curZ = nextZ;
      }

      if (xVal !== null) curX = isAbsolute ? xVal : curX + xVal;
      if (yVal !== null) curY = isAbsolute ? yVal : curY + yVal;

      // Z < 0 の状態で X または Y に移動したら「切断カット」として抽出
      const dx = curX - prevX;
      const dy = curY - prevY;
      const movedHoriz = Math.hypot(dx, dy) > 0.5;
      const cuttingZ = curZ < -0.01 ? curZ : prevZ < -0.01 && zVal === null ? prevZ : null;

      if (movedHoriz && cuttingZ !== null) {
        const isVertical =
          Math.abs(dy) >= Math.abs(dx) || (curC !== null && Math.abs(curC - 90) < 5);
        const axis: CsawCutAxis = isVertical ? "X" : "Y";
        const position = Number((isVertical ? prevX : prevY).toFixed(3));
        const start = Number((isVertical ? prevY : prevX).toFixed(3));
        const length = Number((isVertical ? dy : dx).toFixed(3));

        // 直前のカットと同一位置・同一長かつ Z がさらに深い場合は「多段切り込み」として 1 本へ統合
        const prevCut = cuts[cuts.length - 1];
        if (
          prevCut &&
          !prevCut.holdAfter &&
          prevCut.axis === axis &&
          Math.abs(prevCut.position - position) < EPS &&
          Math.abs(prevCut.start - start) < 1.0 &&
          Math.abs(prevCut.length - length) < 1.0 &&
          cuttingZ < prevCut.zCut - 0.1
        ) {
          prevCut.zCut = Number(cuttingZ.toFixed(3));
          prevCut.zPasses += 1;
          prevCut.feedCut = curFeed;
          prevCut.feedZ = lastZFeed;
        } else {
          cuts.push({
            id: `cut-${blocks.length + 1}-${cuts.length + 1}`,
            axis,
            position,
            start,
            length,
            zCut: Number(cuttingZ.toFixed(3)),
            zPasses: 1,
            feedZ: lastZFeed,
            feedCut: curFeed,
            holdAfter: false,
            enabled: true,
          });
        }
      }
    }

    if (cuts.length > 0) {
      const idx = blocks.length + 1;
      blocks.push({
        id: `csaw-block-${idx}`,
        label: `ブロック #${idx} (L${startIdx + 1}–L${endIdx + 1} / ${currentProg} / H${header.hNo} / ${cuts.length}本)`,
        programNumber: currentProg,
        startLineIdx: startIdx,
        endLineIdx: endIdx,
        header,
        cuts,
        originalSnippet: rawLines.slice(startIdx, endIdx + 1).join("\n"),
      });
    }

    i = endIdx + 1;
  }

  return blocks;
}

/** 編集中のカット線リストから仕上がりピース寸法 (X幅列・Y高さ列・各矩形) を自動逆算 */
export function inferLayoutFromCuts(
  cuts: CsawEditableCut[],
  material: CsawMaterial,
): CsawInferredLayout {
  const { kerf } = getCsawMaterialSpec(material);
  const active = cuts.filter((c) => c.enabled);

  const uniqueSorted = (vals: number[]): number[] => {
    const sorted = [...vals].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || Math.abs(v - out[out.length - 1]) > 0.2) {
        out.push(v);
      }
    }
    return out;
  };

  const xPos = uniqueSorted(active.filter((c) => c.axis === "X").map((c) => c.position));
  const yPos = uniqueSorted(active.filter((c) => c.axis === "Y").map((c) => c.position));

  const xWidths: number[] = [];
  const xStarts: number[] = [];
  for (let i = 0; i < xPos.length - 1; i++) {
    const w = Number((xPos[i + 1] - xPos[i] - kerf).toFixed(2));
    if (w > 1) {
      xWidths.push(w);
      xStarts.push(Number((xPos[i] + kerf * 0.5).toFixed(2)));
    }
  }

  const yHeights: number[] = [];
  const yStarts: number[] = [];
  for (let j = 0; j < yPos.length - 1; j++) {
    const h = Number((yPos[j + 1] - yPos[j] - kerf).toFixed(2));
    if (h > 1) {
      yHeights.push(h);
      yStarts.push(Number((yPos[j] + kerf * 0.5).toFixed(2)));
    }
  }

  const pieces: CsawPieceRect[] = [];
  for (let j = 0; j < yHeights.length; j++) {
    for (let i = 0; i < xWidths.length; i++) {
      pieces.push({
        col: i,
        row: j,
        x: xStarts[i],
        y: yStarts[j],
        width: xWidths[i],
        height: yHeights[j],
      });
    }
  }

  const totalSpanX =
    xWidths.reduce((a, b) => a + b, 0) + Math.max(0, xWidths.length - 1) * kerf;
  const totalSpanY =
    yHeights.reduce((a, b) => a + b, 0) + Math.max(0, yHeights.length - 1) * kerf;

  return { xWidths, yHeights, pieces, totalSpanX, totalSpanY };
}

/** 編集後のカットリストとブロックヘッダから C-SAW ブロック Gコードを再生成 */
export function emitModifiedCsawBlock(
  header: CsawBlockHeader,
  cuts: CsawEditableCut[],
): string {
  const active = cuts.filter((c) => c.enabled);
  if (active.length === 0) return "";

  const c = CSAW_CONSTANTS;
  const L: string[] = [];
  const first = active[0];

  // 1本目の開始位置へアプローチ位置決め
  if (first.axis === "X") {
    L.push(
      `G90${header.wcs}X${formatNcDecimal(first.position)}Y${formatNcDecimal(first.start)}`,
    );
  } else {
    L.push(
      `G90${header.wcs}X${formatNcDecimal(first.start)}Y${formatNcDecimal(first.position)}`,
    );
  }

  L.push(header.toolLine);
  L.push(`M03S${Math.round(header.spindleSpeed)}`);
  L.push(`G04X${formatNcDecimal(header.dwellSec)}`);
  L.push(
    `G90G01G43H${Math.round(header.hNo)}Z${formatNcDecimal(header.zApproach)}F${Math.round(header.feedApproach)}`,
  );
  L.push(`Z${formatNcDecimal(header.zSafe)}F${Math.round(header.feedSafe)}`);

  let currentAxis: CsawCutAxis | null = null;

  for (let idx = 0; idx < active.length; idx++) {
    const cut = active[idx];
    const axisChanged = currentAxis !== cut.axis;

    // 2本目以降、または軸が変わった場合は開始座標へ移動してから C 軸旋回
    if (idx > 0) {
      if (axisChanged) L.push("");
      if (cut.axis === "X") {
        L.push(`X${formatNcDecimal(cut.position)}Y${formatNcDecimal(cut.start)}`);
      } else {
        L.push(`X${formatNcDecimal(cut.start)}Y${formatNcDecimal(cut.position)}`);
      }
    }

    if (axisChanged) {
      L.push(cut.axis === "X" ? "G00C90." : "C0.");
      currentAxis = cut.axis;
    }

    const passes = Math.max(1, Math.min(8, Math.round(cut.zPasses || 1)));
    const targetZ = cut.zCut <= 0 ? cut.zCut : -Math.abs(cut.zCut);

    for (let pIdx = 1; pIdx <= passes; pIdx++) {
      if (pIdx > 1) {
        // 2パス目以降は開始位置へ戻してから次の深さへ切り込む
        if (cut.axis === "X") {
          L.push(`X${formatNcDecimal(cut.position)}Y${formatNcDecimal(cut.start)}`);
        } else {
          L.push(`X${formatNcDecimal(cut.start)}Y${formatNcDecimal(cut.position)}`);
        }
      }
      const passZ = Number(((targetZ * pIdx) / passes).toFixed(3));
      L.push(`G01Z${formatNcDecimal(passZ)}F${formatNcDecimal(cut.feedZ)}`);
      if (cut.axis === "X") {
        L.push(`G91Y${formatNcDecimal(cut.length)}F${formatNcDecimal(cut.feedCut)}`);
      } else {
        L.push(`G91X${formatNcDecimal(cut.length)}F${formatNcDecimal(cut.feedCut)}`);
      }
      L.push(`G90G00Z${formatNcDecimal(header.zSafe)}`);
    }

    if (cut.holdAfter) {
      L.push("");
      L.push(`Z${formatNcDecimal(c.HOLD_Z)}`);
      L.push(`Y${formatNcDecimal(c.HOLD_Y)}`);
      L.push("M00");
      L.push("Y0.");
      L.push(`G90G00Z${formatNcDecimal(header.zSafe)}`);
      L.push("");
    }
  }

  if (header.hasG28C0) L.push("G28C0.");
  if (header.hasG49) L.push("G90G00G49Z0.");
  if (header.hasM05) L.push("M05");

  return L.join("\r\n");
}

/** 元の NC ソース全体の中から、対象 C-SAW ブロック範囲だけを非破壊で差し替える */
export function patchCsawBlockInSource(
  originalSource: string,
  block: CsawParsedBlock,
  nextBlockCode: string,
): string {
  const eol = originalSource.includes("\r\n") ? "\r\n" : "\n";
  const lines = originalSource.split(/\r?\n/);
  const replacementLines = nextBlockCode ? nextBlockCode.split(/\r?\n/) : [];
  const patched = [
    ...lines.slice(0, block.startLineIdx),
    ...replacementLines,
    ...lines.slice(block.endLineIdx + 1),
  ];
  return patched.join(eol);
}

/** 編集中のカット線リストを 2D 対話ボード用の線分リスト（cutId 付き）へ変換 */
export function buildSimSegmentsFromCuts(cuts: CsawEditableCut[]): CsawEditableSimSegment[] {
  const active = cuts.filter((c) => c.enabled);
  const segs: CsawEditableSimSegment[] = [];
  let curX = 0;
  let curY = 0;

  active.forEach((cut, idx) => {
    const sx = cut.axis === "X" ? cut.position : cut.start;
    const sy = cut.axis === "X" ? cut.start : cut.position;
    const ex = cut.axis === "X" ? cut.position : cut.start + cut.length;
    const ey = cut.axis === "X" ? cut.start + cut.length : cut.position;

    if (idx > 0 && Math.hypot(sx - curX, sy - curY) > 0.1) {
      segs.push({
        x1: curX,
        y1: curY,
        x2: sx,
        y2: sy,
        z: 5,
        isCut: false,
        cutId: null,
        cutIndex: idx,
      });
    }
    segs.push({
      x1: sx,
      y1: sy,
      x2: ex,
      y2: ey,
      z: cut.zCut,
      isCut: true,
      cutId: cut.id,
      cutIndex: idx,
    });
    curX = ex;
    curY = ey;
  });

  return segs;
}

/** 異形サイズ配列 (X列幅・Y行高さ) から編集用カット線リストを一括生成 */
export function buildEditableCutsFromCustomDims(
  xWidths: number[],
  yHeights: number[],
  material: CsawMaterial,
  opts: {
    startC: "C0" | "C90";
    zCut: number;
    zPasses: number;
    feedZ: number;
    feedCut: number;
  },
): CsawEditableCut[] {
  const c = CSAW_CONSTANTS;
  const spec = getCsawMaterialSpec(material);
  const validX = xWidths.filter((w) => Number.isFinite(w) && w > 0);
  const validY = yHeights.filter((h) => Number.isFinite(h) && h > 0);
  if (validX.length === 0 || validY.length === 0) return [];

  const xLines: number[] = [spec.xLeft];
  for (let i = 0; i < validX.length; i++) {
    const right = i === 0 ? validX[0] + spec.xRightOffset : xLines[i] + spec.kerf + validX[i];
    xLines.push(Number(right.toFixed(3)));
  }

  const yLines: number[] = [spec.yBottom];
  for (let j = 0; j < validY.length; j++) {
    const top = j === 0 ? validY[0] + spec.yTopOffset : yLines[j] + spec.kerf + validY[j];
    yLines.push(Number(top.toFixed(3)));
  }

  const travelX = Number((xLines[xLines.length - 1] - xLines[0] + c.DEF_OVER).toFixed(3));
  const travelY = Number((yLines[yLines.length - 1] - yLines[0] + c.DEF_OVER).toFixed(3));
  const zNeg = opts.zCut <= 0 ? opts.zCut : -Math.abs(opts.zCut);

  const vertCuts: CsawEditableCut[] = [...xLines]
    .reverse()
    .map((x, idx) => ({
      id: `gen-x-${Date.now()}-${idx}`,
      axis: "X",
      position: x,
      start: c.DEF_EDGE,
      length: travelY,
      zCut: zNeg,
      zPasses: Math.max(1, opts.zPasses),
      feedZ: opts.feedZ,
      feedCut: opts.feedCut,
      holdAfter: false,
      enabled: true,
    }));

  const horiCuts: CsawEditableCut[] = [...yLines]
    .reverse()
    .map((y, idx) => ({
      id: `gen-y-${Date.now()}-${idx}`,
      axis: "Y",
      position: y,
      start: c.DEF_EDGE,
      length: travelX,
      zCut: zNeg,
      zPasses: Math.max(1, opts.zPasses),
      feedZ: opts.feedZ,
      feedCut: opts.feedCut,
      holdAfter: false,
      enabled: true,
    }));

  return opts.startC === "C90" ? [...vertCuts, ...horiCuts] : [...horiCuts, ...vertCuts];
}

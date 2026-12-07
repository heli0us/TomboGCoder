import type {
  BoundingBox,
  CycleTimeSummary,
  ParseResult,
  PathSegment,
  ToolSpec,
  ToolSummary,
} from "../types/nc";

export interface ProgramToolUsage {
  toolNumber: number;
  toolDiameter: number;
  commentHint: string;
  hNumbers: number[];
  dNumbers: number[];
  timeSec: number;
  cutTimeSec: number;
  rapidTimeSec: number;
  cutDistanceMm: number;
  rapidDistanceMm: number;
  minZ: number;
  segmentCount: number;
  /** この O番号の総時間に対する割合 (0..100) */
  sharePct: number;
}

/** シークバー同様の「実行順・連続工具区間」スパン */
export interface ProgramToolSpan {
  toolNumber: number;
  toolDiameter: number;
  commentHint: string;
  hNumbers: number[];
  timeSec: number;
  cutDistanceMm: number;
  segmentCount: number;
  /** この O番号の総時間（または総ブロック数）に対する割合 (0..100) */
  sharePct: number;
}

export interface ProgramStat {
  programNumber: string;
  comment: string;
  count: number;
  timeSec: number;
  cutTimeSec: number;
  rapidTimeSec: number;
  toolChangeTimeSec: number;
  dwellTimeSec: number;
  cutDistanceMm: number;
  rapidDistanceMm: number;
  toolChanges: number;
  toolNumbers: number[];
  /** O番号内で使用された各工具の内訳（初出順） */
  toolUsages: ProgramToolUsage[];
  /** シークバー風の実行順工具タイムライン帯 */
  toolTimeline: ProgramToolSpan[];
  minZ: number;
  maxZ: number;
  boundingBox: BoundingBox;
  firstLine: number;
}

/** 各 O番号ごとのコメント・先頭行・加工時間・使用工具内訳・タイムライン帯・加工範囲を集計 */
export function computeProgramStats(result: ParseResult | null): Map<string, ProgramStat> {
  const map = new Map<string, ProgramStat>();
  if (!result) return map;

  const metaByProg = new Map<string, { comment: string; startLine: number }>();
  for (const meta of result.programMetas ?? []) {
    metaByProg.set(meta.programNumber, {
      comment: meta.comment,
      startLine: meta.startLine,
    });
  }

  const globalToolComment = new Map<number, string>();
  const globalToolDia = new Map<number, number>();
  for (const t of result.cycleTime.tools) {
    if (t.commentHint) globalToolComment.set(t.toolNumber, t.commentHint);
    if (t.toolDiameter > 0) globalToolDia.set(t.toolNumber, t.toolDiameter);
  }

  // O番号ごとの工具別集計マップ（初出順を保持）
  const progToolMaps = new Map<string, Map<number, ProgramToolUsage>>();

  const ensureEntry = (prog: string, fallbackLine: number): ProgramStat => {
    let entry = map.get(prog);
    if (!entry) {
      const meta = metaByProg.get(prog);
      entry = {
        programNumber: prog,
        comment: meta?.comment ?? "",
        count: 0,
        timeSec: 0,
        cutTimeSec: 0,
        rapidTimeSec: 0,
        toolChangeTimeSec: 0,
        dwellTimeSec: 0,
        cutDistanceMm: 0,
        rapidDistanceMm: 0,
        toolChanges: 0,
        toolNumbers: [],
        toolUsages: [],
        toolTimeline: [],
        minZ: Infinity,
        maxZ: -Infinity,
        boundingBox: {
          min: { x: Infinity, y: Infinity, z: Infinity },
          max: { x: -Infinity, y: -Infinity, z: -Infinity },
          valid: false,
        },
        firstLine: meta?.startLine ?? fallbackLine,
      };
      map.set(prog, entry);
      progToolMaps.set(prog, new Map());
    }
    return entry;
  };

  // detectedPrograms の順序を先に登録しておく（移動ブロックが0件のプログラムも含める）
  for (const prog of result.detectedPrograms) {
    ensureEntry(prog, 1);
  }

  for (const seg of result.compensatedSegments) {
    const entry = ensureEntry(seg.programNumber, seg.lineNumber);
    entry.count += 1;
    entry.timeSec += seg.durationSec;

    if (!metaByProg.has(seg.programNumber) && seg.lineNumber < entry.firstLine) {
      entry.firstLine = seg.lineNumber;
    }

    if (seg.toolNumber > 0 && !entry.toolNumbers.includes(seg.toolNumber)) {
      entry.toolNumbers.push(seg.toolNumber);
    }

    const isRapid = seg.motionType === "rapid" || seg.motionType === "canned_rapid";
    const isCut =
      seg.motionType === "linear" ||
      seg.motionType === "arc_cw" ||
      seg.motionType === "arc_ccw" ||
      seg.motionType === "canned_feed";

    switch (seg.motionType) {
      case "rapid":
      case "canned_rapid":
        entry.rapidTimeSec += seg.durationSec;
        entry.rapidDistanceMm += seg.lengthMm;
        break;
      case "linear":
      case "arc_cw":
      case "arc_ccw":
      case "canned_feed":
        entry.cutTimeSec += seg.durationSec;
        entry.cutDistanceMm += seg.lengthMm;
        break;
      case "dwell":
        entry.dwellTimeSec += seg.durationSec;
        break;
      case "tool_change":
        entry.toolChangeTimeSec += seg.durationSec;
        entry.toolChanges += 1;
        break;
    }

    // O番号内の工具別内訳＆シークバー風連続タイムライン帯を集計
    const tNum = seg.toolNumber;
    const tDia = seg.modalState.toolDiameter || globalToolDia.get(tNum) || 0;
    const tName = seg.modalState.toolName || globalToolComment.get(tNum) || "";

    const tMap = progToolMaps.get(seg.programNumber)!;
    let usage = tMap.get(tNum);
    if (!usage) {
      usage = {
        toolNumber: tNum,
        toolDiameter: tDia,
        commentHint: tName,
        hNumbers: [],
        dNumbers: [],
        timeSec: 0,
        cutTimeSec: 0,
        rapidTimeSec: 0,
        cutDistanceMm: 0,
        rapidDistanceMm: 0,
        minZ: Infinity,
        segmentCount: 0,
        sharePct: 0,
      };
      tMap.set(tNum, usage);
    }
    usage.segmentCount += 1;
    usage.timeSec += seg.durationSec;
    if (isCut) {
      usage.cutTimeSec += seg.durationSec;
      usage.cutDistanceMm += seg.lengthMm;
    } else if (isRapid) {
      usage.rapidTimeSec += seg.durationSec;
      usage.rapidDistanceMm += seg.lengthMm;
    }
    if (tDia > 0 && usage.toolDiameter === 0) usage.toolDiameter = tDia;
    if (tName && !usage.commentHint) usage.commentHint = tName;
    if (seg.hNumber > 0 && !usage.hNumbers.includes(seg.hNumber)) {
      usage.hNumbers.push(seg.hNumber);
    }
    if (seg.dNumber > 0 && !usage.dNumbers.includes(seg.dNumber)) {
      usage.dNumbers.push(seg.dNumber);
    }

    // 実行順の連続スパンへ追加（直前スパンと同じ工具なら結合）
    const lastSpan = entry.toolTimeline[entry.toolTimeline.length - 1];
    if (lastSpan && lastSpan.toolNumber === tNum) {
      lastSpan.timeSec += seg.durationSec;
      lastSpan.segmentCount += 1;
      if (isCut) lastSpan.cutDistanceMm += seg.lengthMm;
      if (tDia > 0 && lastSpan.toolDiameter === 0) lastSpan.toolDiameter = tDia;
      if (tName && !lastSpan.commentHint) lastSpan.commentHint = tName;
      if (seg.hNumber > 0 && !lastSpan.hNumbers.includes(seg.hNumber)) {
        lastSpan.hNumbers.push(seg.hNumber);
      }
    } else {
      entry.toolTimeline.push({
        toolNumber: tNum,
        toolDiameter: tDia,
        commentHint: tName,
        hNumbers: seg.hNumber > 0 ? [seg.hNumber] : [],
        timeSec: seg.durationSec,
        cutDistanceMm: isCut ? seg.lengthMm : 0,
        segmentCount: 1,
        sharePct: 0,
      });
    }

    for (const p of seg.points) {
      if (p.x < entry.boundingBox.min.x) entry.boundingBox.min.x = p.x;
      if (p.y < entry.boundingBox.min.y) entry.boundingBox.min.y = p.y;
      if (p.z < entry.boundingBox.min.z) entry.boundingBox.min.z = p.z;
      if (p.x > entry.boundingBox.max.x) entry.boundingBox.max.x = p.x;
      if (p.y > entry.boundingBox.max.y) entry.boundingBox.max.y = p.y;
      if (p.z > entry.boundingBox.max.z) entry.boundingBox.max.z = p.z;
      entry.boundingBox.valid = true;
      if (p.z < entry.minZ) entry.minZ = p.z;
      if (p.z > entry.maxZ) entry.maxZ = p.z;
      if (p.z < usage.minZ) usage.minZ = p.z;
    }
  }

  for (const [prog, entry] of map.entries()) {
    entry.toolNumbers.sort((a, b) => a - b);
    if (!Number.isFinite(entry.minZ)) entry.minZ = 0;
    if (!Number.isFinite(entry.maxZ)) entry.maxZ = 0;
    if (!entry.boundingBox.valid) {
      entry.boundingBox.min = { x: 0, y: 0, z: 0 };
      entry.boundingBox.max = { x: 0, y: 0, z: 0 };
    }

    const totalT = entry.timeSec;
    const totalCount = Math.max(1, entry.count);
    const tMap = progToolMaps.get(prog);
    if (tMap) {
      const list = Array.from(tMap.values());
      // T00 以外の実工具が存在する場合は T00（冒頭の安全ブロック等）を除外して視認性を高める
      const hasRealTools = list.some((u) => u.toolNumber > 0);
      const filtered = hasRealTools ? list.filter((u) => u.toolNumber > 0) : list;
      const denomTime = filtered.reduce((acc, u) => acc + u.timeSec, 0);
      const denomCount = Math.max(
        1,
        filtered.reduce((acc, u) => acc + u.segmentCount, 0),
      );
      entry.toolUsages = filtered.map((u) => {
        u.hNumbers.sort((a, b) => a - b);
        u.dNumbers.sort((a, b) => a - b);
        if (!Number.isFinite(u.minZ)) u.minZ = 0;
        u.sharePct =
          denomTime > 1e-6 ? (u.timeSec / denomTime) * 100 : (u.segmentCount / denomCount) * 100;
        return u;
      });
    }

    const hasRealSpan = entry.toolTimeline.some((s) => s.toolNumber > 0);
    const spans = hasRealSpan
      ? entry.toolTimeline.filter((s) => s.toolNumber > 0)
      : entry.toolTimeline;
    const spanDenomTime = spans.reduce((acc, s) => acc + s.timeSec, 0);
    const spanDenomCount = Math.max(
      1,
      spans.reduce((acc, s) => acc + s.segmentCount, 0),
    );
    entry.toolTimeline = spans.map((s) => {
      s.hNumbers.sort((a, b) => a - b);
      s.sharePct =
        spanDenomTime > 1e-6
          ? (s.timeSec / spanDenomTime) * 100
          : totalT > 1e-6
            ? (s.timeSec / totalT) * 100
            : (s.segmentCount / Math.max(spanDenomCount, totalCount)) * 100;
      return s;
    });
  }

  return map;
}

/**
 * 指定 O番号を「のみ（単独表示）」にした際、一緒に表示対象へ含める O番号セットを返す。
 * 親（メイン）O番号であれば、M98/G65 で呼び出しているサブプロ群も自動的に含める。
 */
export function getProgramSoloKeepSet(
  targetProg: string,
  programSubCalls?: Record<string, string[]>,
): Set<string> {
  const keep = new Set<string>([targetProg]);
  const subs = programSubCalls?.[targetProg];
  if (Array.isArray(subs)) {
    for (const s of subs) keep.add(s);
  }
  return keep;
}

/** 指定 O番号を「のみ」選択した際に設定すべき hiddenPrograms 配列を返す */
export function getProgramSoloHiddenList(
  detectedPrograms: string[],
  targetProg: string,
  programSubCalls?: Record<string, string[]>,
): string[] {
  const keep = getProgramSoloKeepSet(targetProg, programSubCalls);
  return detectedPrograms.filter((p) => !keep.has(p));
}

/** 現在の hiddenPrograms が指定 O番号の「のみ」状態と一致しているかを判定する */
export function isProgramSoloActive(
  detectedPrograms: string[],
  hiddenPrograms: string[],
  targetProg: string,
  programSubCalls?: Record<string, string[]>,
): boolean {
  if (detectedPrograms.length <= 1) return false;
  const expectedHidden = getProgramSoloHiddenList(detectedPrograms, targetProg, programSubCalls);
  if (expectedHidden.length === 0) return false;
  const hiddenSet = new Set(hiddenPrograms);
  const actualHidden = detectedPrograms.filter((p) => hiddenSet.has(p));
  if (actualHidden.length !== expectedHidden.length) return false;
  return expectedHidden.every((p) => hiddenSet.has(p));
}

/** 各サブプロ O番号を呼び出している親メイン O番号集合マップを構築する */
export function buildSubCallersMap(
  programSubCalls?: Record<string, string[]>,
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  if (!programSubCalls) return map;
  for (const [caller, subs] of Object.entries(programSubCalls)) {
    if (!Array.isArray(subs)) continue;
    for (const sub of subs) {
      let set = map.get(sub);
      if (!set) {
        set = new Set<string>();
        map.set(sub, set);
      }
      set.add(caller);
    }
  }
  return map;
}

/**
 * プログラムフィルタによるセグメント非表示判定。
 * - 自身の programNumber が非表示なら必ず除外
 * - サブプロ由来セグメントで呼び出し元メインが非表示の場合、
 *   「同じサブプロを呼んでいる別の表示中メイン」が存在するときは非表示メイン分を混入させない。
 *   逆に呼び出し元メインがすべて非表示（＝サブプロ単体の「のみ」確認中）なら表示する。
 */
export function isSegmentHiddenByPrograms(
  seg: PathSegment,
  hiddenSet: ReadonlySet<string>,
  subCallersMap: Map<string, Set<string>>,
): boolean {
  if (hiddenSet.size === 0) return false;
  if (hiddenSet.has(seg.programNumber)) return true;
  const caller = seg.callerProgramNumber;
  if (caller && caller !== seg.programNumber && hiddenSet.has(caller)) {
    const callers = subCallersMap.get(seg.programNumber);
    if (callers) {
      for (const c of callers) {
        if (!hiddenSet.has(c)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * hiddenPrograms で除外されていない O番号だけを対象に、
 * 累積時間・サイクルタイム・工具サマリー・バウンディングボックスを再集計した ParseResult を生成する。
 */
export function buildFilteredParseResult(
  full: ParseResult | null,
  hiddenPrograms: string[],
): ParseResult | null {
  if (!full) return null;
  if (hiddenPrograms.length === 0) return full;

  const hiddenSet = new Set(hiddenPrograms);
  const subCallersMap = buildSubCallersMap(full.programSubCalls);

  // 1. プログラムパスを絞り込み、累積時間を0から再積算
  let progCum = 0;
  const programSegments: PathSegment[] = [];
  for (const seg of full.programSegments) {
    if (isSegmentHiddenByPrograms(seg, hiddenSet, subCallersMap)) continue;
    progCum += seg.durationSec;
    programSegments.push({ ...seg, cumulativeTimeSec: progCum });
  }

  // 2. 補正後パスを絞り込み、累積時間・サイクルタイム・工具サマリー・範囲を再集計
  let compCum = 0;
  let rapidTimeSec = 0;
  let cutTimeSec = 0;
  let dwellTimeSec = 0;
  let toolChangeTimeSec = 0;
  let totalRapidDistanceMm = 0;
  let totalCutDistanceMm = 0;
  let toolChanges = 0;

  const toolMap = new Map<number, ToolSummary>();
  const origToolComments = new Map<number, string | null>();
  for (const t of full.cycleTime.tools) {
    origToolComments.set(t.toolNumber, t.commentHint);
  }

  const detectedToolsSet = new Set<number>();
  const detectedHSet = new Set<number>();
  const detectedDSet = new Set<number>();
  const includedLines = new Set<number>();

  const compensatedSegments: PathSegment[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let bbValid = false;

  for (const seg of full.compensatedSegments) {
    if (isSegmentHiddenByPrograms(seg, hiddenSet, subCallersMap)) continue;
    compCum += seg.durationSec;
    const copy: PathSegment = { ...seg, cumulativeTimeSec: compCum };
    compensatedSegments.push(copy);

    includedLines.add(seg.lineNumber);
    if (seg.toolNumber > 0) detectedToolsSet.add(seg.toolNumber);
    if (seg.hNumber > 0) detectedHSet.add(seg.hNumber);
    if (seg.dNumber > 0) detectedDSet.add(seg.dNumber);

    for (const p of seg.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
      bbValid = true;
    }

    const tNum = seg.toolNumber;
    let tEntry = toolMap.get(tNum);
    if (!tEntry) {
      tEntry = {
        toolNumber: tNum,
        hNumbers: [],
        dNumbers: [],
        toolDiameter: seg.modalState.toolDiameter,
        rapidDistanceMm: 0,
        cutDistanceMm: 0,
        rapidTimeSec: 0,
        cutTimeSec: 0,
        dwellTimeSec: 0,
        toolChangeTimeSec: 0,
        totalTimeSec: 0,
        minZ: Infinity,
        maxZ: -Infinity,
        segmentCount: 0,
        commentHint: seg.modalState.toolName || origToolComments.get(tNum) || null,
      };
      toolMap.set(tNum, tEntry);
    }

    tEntry.segmentCount += 1;
    if (seg.hNumber > 0 && !tEntry.hNumbers.includes(seg.hNumber)) {
      tEntry.hNumbers.push(seg.hNumber);
    }
    if (seg.dNumber > 0 && !tEntry.dNumbers.includes(seg.dNumber)) {
      tEntry.dNumbers.push(seg.dNumber);
    }
    if (seg.modalState.toolDiameter > 0 && tEntry.toolDiameter === 0) {
      tEntry.toolDiameter = seg.modalState.toolDiameter;
    }
    for (const p of seg.points) {
      if (p.z < tEntry.minZ) tEntry.minZ = p.z;
      if (p.z > tEntry.maxZ) tEntry.maxZ = p.z;
    }

    switch (seg.motionType) {
      case "rapid":
      case "canned_rapid":
        rapidTimeSec += seg.durationSec;
        totalRapidDistanceMm += seg.lengthMm;
        tEntry.rapidTimeSec += seg.durationSec;
        tEntry.rapidDistanceMm += seg.lengthMm;
        break;
      case "linear":
      case "arc_cw":
      case "arc_ccw":
      case "canned_feed":
        cutTimeSec += seg.durationSec;
        totalCutDistanceMm += seg.lengthMm;
        tEntry.cutTimeSec += seg.durationSec;
        tEntry.cutDistanceMm += seg.lengthMm;
        break;
      case "dwell":
        dwellTimeSec += seg.durationSec;
        tEntry.dwellTimeSec += seg.durationSec;
        break;
      case "tool_change":
        toolChangeTimeSec += seg.durationSec;
        toolChanges += 1;
        tEntry.toolChangeTimeSec += seg.durationSec;
        break;
    }
    tEntry.totalTimeSec += seg.durationSec;
  }

  for (const seg of programSegments) {
    for (const p of seg.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
      bbValid = true;
    }
  }

  const tools = Array.from(toolMap.values())
    .sort((a, b) => a.toolNumber - b.toolNumber)
    .map((t) => ({
      ...t,
      hNumbers: [...t.hNumbers].sort((a, b) => a - b),
      dNumbers: [...t.dNumbers].sort((a, b) => a - b),
      minZ: Number.isFinite(t.minZ) ? t.minZ : 0,
      maxZ: Number.isFinite(t.maxZ) ? t.maxZ : 0,
    }));

  const cycleTime: CycleTimeSummary = {
    totalTimeSec: compCum,
    rapidTimeSec,
    cutTimeSec,
    dwellTimeSec,
    toolChangeTimeSec,
    totalRapidDistanceMm,
    totalCutDistanceMm,
    toolChanges,
    tools,
  };

  const boundingBox: BoundingBox = bbValid
    ? { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ }, valid: true }
    : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, valid: false };

  const diagnostics = full.diagnostics.filter((d) => includedLines.has(d.lineNumber));

  // 表示中の O番号に絞った抽出工具・抽出D径マップを再構築（O番号フィルタ連動）
  const visiblePrograms = full.detectedPrograms.filter((p) => !hiddenSet.has(p));
  const filteredExtractedTools: Record<number, ToolSpec> = {};
  const filteredExtractedDiameters: Record<number, number> = {};
  const extToolsByProg = full.extractedToolsByProgram;
  if (extToolsByProg) {
    for (const p of visiblePrograms) {
      const pTools: Record<number, ToolSpec> | undefined = extToolsByProg[p];
      if (!pTools) continue;
      for (const [k, v] of Object.entries(pTools)) {
        const kn = Number(k);
        if (kn > 0 && filteredExtractedTools[kn] === undefined) {
          filteredExtractedTools[kn] = v;
        }
      }
    }
  }
  const extDiasByProg = full.extractedToolDiametersByProgram;
  if (extDiasByProg) {
    for (const p of visiblePrograms) {
      const pDias: Record<number, number> | undefined = extDiasByProg[p];
      if (!pDias) continue;
      for (const [k, v] of Object.entries(pDias)) {
        const kn = Number(k);
        if (kn > 0 && filteredExtractedDiameters[kn] === undefined) {
          filteredExtractedDiameters[kn] = v;
        }
      }
    }
  }

  return {
    ...full,
    programSegments,
    compensatedSegments,
    diagnostics,
    boundingBox,
    cycleTime,
    detectedTools: Array.from(detectedToolsSet).sort((a, b) => a - b),
    detectedHNumbers: Array.from(detectedHSet).sort((a, b) => a - b),
    detectedDNumbers: Array.from(detectedDSet).sort((a, b) => a - b),
    detectedPrograms: visiblePrograms,
    programMetas: (full.programMetas ?? []).filter((m) => !hiddenSet.has(m.programNumber)),
    // フィルタ中は選択中O番号から抽出された工具・径補正のみを採用し、他O番号の混入を防ぐ
    extractedTools: full.extractedToolsByProgram
      ? filteredExtractedTools
      : Object.fromEntries(
          Object.entries(full.extractedTools).filter(([k]) => detectedToolsSet.has(Number(k))),
        ),
    extractedToolDiameters: full.extractedToolDiametersByProgram
      ? filteredExtractedDiameters
      : Object.fromEntries(
          Object.entries(full.extractedToolDiameters).filter(
            ([k]) => detectedDSet.has(Number(k)) || detectedToolsSet.has(Number(k)),
          ),
        ),
  };
}

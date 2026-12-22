import * as THREE from "three";
import {
  type DisplayOptions,
  type MotionType,
  type PathSegment,
  type Point3,
  type ToolShape,
} from "../types/nc";
import {
  AXIS_COLORS,
  HOVER_COLORS,
  MEASURE_COLORS,
  TOOL_OUTLINE_COLORS,
  TOOL_SHAPE_COLORS,
  getMotionColorHex,
  getToolOutlineColor,
  getToolOutlineOpacity,
} from "./viewportColors";

export type SnapKind = "endpoint" | "midpoint" | "center" | "onpath";

export interface SnapPoint {
  pos: Point3;
  kind: SnapKind;
  /** このスナップ点に紐づく元セグメント群（円弧中心スナップ時に対象円弧全体をハイライトするために使用） */
  sourceSegments?: PathSegment[];
}

export function snapKindLabel(kind: SnapKind): string {
  switch (kind) {
    case "endpoint":
      return "端点";
    case "midpoint":
      return "中点";
    case "center":
      return "円弧中心";
    case "onpath":
      return "軌道上";
  }
}

/** 移動種別ごとの標準カラー */
export function getMotionColor(type: MotionType): THREE.Color {
  return new THREE.Color(getMotionColorHex(type));
}

/** 2Dスクリーン空間での点と線分の最短距離と補間パラメータ t (0..1) */
export function projectToSegment2D(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { dist: number; t: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return { dist: Math.hypot(px - x1, py - y1), t: 0 };
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return { dist: Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)), t };
}

/** 2Dスクリーン空間での点と線分の最短距離 */
export function distToSegment2D(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  return projectToSegment2D(px, py, x1, y1, x2, y2).dist;
}

/** 画面上のピクセル半径が常に一定になるよう、カメラ距離に応じてマーカーを相対スケーリング */
export function updateScreenSpaceMarkers(
  group: THREE.Group | null,
  camera: THREE.Camera,
  viewportHeight: number,
): void {
  if (!group || group.children.length === 0) return;
  const vh = Math.max(1, viewportHeight);
  const isPersp = camera instanceof THREE.PerspectiveCamera;
  const tanHalfFov = isPersp ? Math.tan((camera.fov * Math.PI) / 360) : 0;
  const orthoWorldPerPx =
    camera instanceof THREE.OrthographicCamera
      ? (camera.top - camera.bottom) / (Math.max(1e-6, camera.zoom) * vh)
      : 0;
  const worldPos = new THREE.Vector3();

  for (const child of group.children) {
    const px = child.userData?.screenPx as number | undefined;
    if (!px || px <= 0) continue;
    let scale: number;
    if (isPersp) {
      child.getWorldPosition(worldPos);
      const dist = Math.max(0.5, camera.position.distanceTo(worldPos));
      scale = ((2 * dist * tanHalfFov) / vh) * px;
    } else {
      scale = orthoWorldPerPx * px;
    }
    scale = Math.max(0.05, scale);
    const aspect = (child.userData?.screenAspect as number | undefined) ?? 1;
    if (aspect !== 1) {
      child.scale.set(scale * aspect, scale, scale);
    } else {
      child.scale.setScalar(scale);
    }
  }
}

/** Zスライス条件に一致するかを判定 */
export function segmentMatchesZSlice(seg: PathSegment, opts: DisplayOptions): boolean {
  if (!opts.zSliceEnabled) return true;
  const lo = Math.min(opts.zSliceMin, opts.zSliceMax);
  const hi = Math.max(opts.zSliceMin, opts.zSliceMax);
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of seg.points) {
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return maxZ >= lo - 1e-4 && minZ <= hi + 1e-4;
}

/** ポリライン上の進行度 t (0..1) に対応する補間座標と部分ポリライン頂点を返す */
export function samplePolylineAt(
  points: Point3[],
  t: number,
): { pos: Point3; partial: THREE.Vector3[] } {
  if (points.length === 0) {
    return { pos: { x: 0, y: 0, z: 0 }, partial: [] };
  }
  if (points.length === 1 || t <= 0) {
    const p = points[0];
    return { pos: p, partial: [new THREE.Vector3(p.x, p.y, p.z)] };
  }
  if (t >= 1) {
    const p = points[points.length - 1];
    return {
      pos: p,
      partial: points.map((pt) => new THREE.Vector3(pt.x, pt.y, pt.z)),
    };
  }

  let totalLen = 0;
  const segLens: number[] = new Array(points.length - 1);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    segLens[i] = d;
    totalLen += d;
  }

  if (totalLen < 1e-9) {
    const p = points[points.length - 1];
    return { pos: p, partial: [new THREE.Vector3(p.x, p.y, p.z)] };
  }

  const targetDist = totalLen * t;
  let acc = 0;
  const partial: THREE.Vector3[] = [new THREE.Vector3(points[0].x, points[0].y, points[0].z)];

  for (let i = 0; i < segLens.length; i++) {
    const d = segLens[i];
    if (acc + d >= targetDist || i === segLens.length - 1) {
      const localT = d > 1e-9 ? Math.max(0, Math.min(1, (targetDist - acc) / d)) : 1;
      const a = points[i];
      const b = points[i + 1];
      const pos = {
        x: a.x + (b.x - a.x) * localT,
        y: a.y + (b.y - a.y) * localT,
        z: a.z + (b.z - a.z) * localT,
      };
      partial.push(new THREE.Vector3(pos.x, pos.y, pos.z));
      return { pos, partial };
    }
    acc += d;
    const b = points[i + 1];
    partial.push(new THREE.Vector3(b.x, b.y, b.z));
  }

  const last = points[points.length - 1];
  return { pos: last, partial };
}

/** 単一セグメントの特徴スナップ点（端点・実中点・円弧中心）を取得 */
export function getSegmentSnapPoints(seg: PathSegment): SnapPoint[] {
  const pts: SnapPoint[] = [
    { pos: seg.start, kind: "endpoint", sourceSegments: [seg] },
    { pos: seg.end, kind: "endpoint", sourceSegments: [seg] },
  ];
  if (seg.points.length >= 2) {
    // 円弧・直線ともにポリライン上の正確な実中点（円弧なら弧のど真ん中）を算出
    const mid = samplePolylineAt(seg.points, 0.5).pos;
    pts.push({ pos: mid, kind: "midpoint", sourceSegments: [seg] });
  }
  if (seg.arcCenter) {
    pts.push({ pos: seg.arcCenter, kind: "center", sourceSegments: [seg] });
  }
  return pts;
}

/** セグメント列からスナップ候補点（端点・中点・円弧中心）を抽出（同一中心の分割円弧は束ねて保持） */
export function extractSnapPoints(segments: PathSegment[]): SnapPoint[] {
  const list: SnapPoint[] = [];
  const byKey = new Map<string, SnapPoint>();
  const addPt = (pos: Point3, kind: SnapKind, seg: PathSegment) => {
    const key = `${kind}:${pos.x.toFixed(3)},${pos.y.toFixed(3)},${pos.z.toFixed(3)}`;
    const existing = byKey.get(key);
    if (existing) {
      // 2分割・4分割された真円や同心円弧を同じ中心点へ束ねて、ホバー/確定時に円全体をハイライト可能にする
      if (kind === "center" && existing.sourceSegments && existing.sourceSegments.length < 24) {
        if (!existing.sourceSegments.some((s) => s.id === seg.id)) {
          existing.sourceSegments.push(seg);
        }
      }
      return;
    }
    const entry: SnapPoint = { pos, kind, sourceSegments: [seg] };
    byKey.set(key, entry);
    list.push(entry);
  };

  const stride = segments.length > 20000 ? Math.ceil(segments.length / 20000) : 1;
  for (let i = 0; i < segments.length; i += stride) {
    const seg = segments[i];
    for (const sp of getSegmentSnapPoints(seg)) {
      addPt(sp.pos, sp.kind, seg);
    }
  }
  return list;
}

/** Group 内の全メッシュ・ライン・スプライトの GPU リソースを安全に解放する */
export function disposeGroupChildren(group: THREE.Group): void {
  const disposeMat = (m: THREE.Material | undefined) => {
    if (!m) return;
    if ("map" in m && (m as THREE.SpriteMaterial).map) {
      (m as THREE.SpriteMaterial).map?.dispose();
    }
    m.dispose();
  };
  while (group.children.length > 0) {
    const obj = group.children.pop()!;
    obj.traverse((node) => {
      if ("geometry" in node && (node as THREE.Mesh).geometry) {
        (node as THREE.Mesh).geometry.dispose();
      }
      if ("material" in node) {
        const mat = (node as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach(disposeMat);
        else disposeMat(mat);
      }
    });
  }
}

/** 軸ラベル用の高解像度ビルボードスプライトを生成 */
function createAxisLabelSprite(letter: "X" | "Y" | "Z", colorHex: string): THREE.Sprite {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const c = size * 0.5;
    ctx.font = "700 72px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // 軌道線と重なっても読めるよう極細のダーク縁取りのみ付与
    ctx.lineJoin = "round";
    ctx.lineWidth = 10;
    ctx.strokeStyle = "rgba(14, 16, 22, 0.88)";
    ctx.strokeText(letter, c, c + 2);
    ctx.fillStyle = colorHex;
    ctx.fillText(letter, c, c + 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    opacity: 0.72,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.36, 0.36, 1);
  sprite.renderOrder = 13;
  return sprite;
}

export type MeasureLabelMode = "delta" | "length" | "both";

export interface MeasureLabelData {
  dx: number;
  dy: number;
  dz: number;
  dist3d: number;
}

interface ColoredToken {
  text: string;
  color: string;
}

/**
 * CAD 標準形状の計測スナップマーカー（ビルボード Sprite）を生成する。
 * - endpoint: 白の四角 □
 * - midpoint: ライム緑の三角 △
 * - center:   イエローの十字丸 ⊕
 * - onpath:   オレンジの小丸 ○
 * - committed: 確定済み計測点のオレンジ塗り丸（白縁付き）
 */
export function createSnapMarkerSprite(
  kind: SnapKind | "committed",
  screenPx: number,
  renderOrder = 20,
): THREE.Sprite {
  const size = 64;
  const c = size / 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const strokeWithHalo = (draw: () => void, strokeColor: string, lineWidth: number) => {
      ctx.beginPath();
      draw();
      ctx.strokeStyle = "rgba(9, 12, 18, 0.92)";
      ctx.lineWidth = lineWidth + 5;
      ctx.stroke();

      ctx.beginPath();
      draw();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };

    if (kind === "endpoint") {
      const half = 17;
      strokeWithHalo(
        () => ctx.rect(c - half, c - half, half * 2, half * 2),
        MEASURE_COLORS.snap.endpoint.hex,
        6,
      );
      ctx.beginPath();
      ctx.arc(c, c, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = MEASURE_COLORS.snap.endpoint.hex;
      ctx.fill();
    } else if (kind === "midpoint") {
      const r = 21;
      const topY = c - r + 1;
      const botY = c + r * 0.68;
      const halfW = r * 0.96;
      strokeWithHalo(
        () => {
          ctx.moveTo(c, topY);
          ctx.lineTo(c + halfW, botY);
          ctx.lineTo(c - halfW, botY);
          ctx.closePath();
        },
        MEASURE_COLORS.snap.midpoint.hex,
        6,
      );
    } else if (kind === "center") {
      const r = 16;
      strokeWithHalo(
        () => {
          ctx.arc(c, c, r, 0, Math.PI * 2);
          ctx.moveTo(c - r - 7, c);
          ctx.lineTo(c + r + 7, c);
          ctx.moveTo(c, c - r - 7);
          ctx.lineTo(c, c + r + 7);
        },
        MEASURE_COLORS.snap.center.hex,
        5.5,
      );
    } else if (kind === "onpath") {
      const r = 15;
      strokeWithHalo(
        () => ctx.arc(c, c, r, 0, Math.PI * 2),
        MEASURE_COLORS.snap.onpath.hex,
        6,
      );
      ctx.beginPath();
      ctx.arc(c, c, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = MEASURE_COLORS.snap.onpath.hex;
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(c, c, 19, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(9, 12, 18, 0.9)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(c, c, 15.5, 0, Math.PI * 2);
      ctx.fillStyle = MEASURE_COLORS.chain;
      ctx.fill();
      ctx.strokeStyle = "#fff7ed";
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.userData.screenPx = screenPx;
  sprite.renderOrder = renderOrder;
  return sprite;
}

/** 連続チェーン計測の各線分中点に浮かべる角丸ピル型の寸法ラベルスプライトを生成（ΔXYZ 軸色分け対応） */
export function createMeasureLabelSprite(
  data: MeasureLabelData,
  mode: MeasureLabelMode = "delta",
): THREE.Sprite {
  const fontSize = 32;
  const subFontSize = 26;
  const padX = 20;
  const padY = 12;
  const eps = 0.0005;

  // ΔXYZ トークン列を構築（0.000 の軸は省略して見やすく、全軸0のときのみ 0.000）
  const deltaTokens: ColoredToken[] = [];
  const pushAxis = (axis: string, axisColor: string, val: number) => {
    if (Math.abs(val) < eps) return;
    if (deltaTokens.length > 0) deltaTokens.push({ text: "  ", color: "#64748b" });
    deltaTokens.push({ text: axis, color: axisColor });
    deltaTokens.push({ text: val.toFixed(3), color: "#f8fafc" });
  };
  pushAxis("ΔX ", AXIS_COLORS.x, data.dx);
  pushAxis("ΔY ", AXIS_COLORS.y, data.dy);
  pushAxis("ΔZ ", AXIS_COLORS.z, data.dz);
  if (deltaTokens.length === 0) {
    deltaTokens.push({ text: "Δ ", color: "#94a3b8" }, { text: "0.000", color: "#f8fafc" });
  }

  const lengthTokens: ColoredToken[] = [
    { text: "L ", color: MEASURE_COLORS.labelLengthTag },
    { text: data.dist3d.toFixed(3), color: MEASURE_COLORS.labelLengthValue },
  ];

  const rows: Array<{ tokens: ColoredToken[]; size: number }> =
    mode === "delta"
      ? [{ tokens: deltaTokens, size: fontSize }]
      : mode === "length"
        ? [{ tokens: [{ text: data.dist3d.toFixed(3), color: MEASURE_COLORS.labelLengthValue }], size: fontSize }]
        : [
            { tokens: deltaTokens, size: fontSize },
            { tokens: lengthTokens, size: subFontSize },
          ];

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  const measureRowWidth = (tokens: ColoredToken[], size: number) => {
    if (!mCtx) return tokens.reduce((acc, t) => acc + t.text.length * size * 0.62, 0);
    mCtx.font = `700 ${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    return Math.ceil(tokens.reduce((acc, t) => acc + mCtx.measureText(t.text).width, 0));
  };

  const rowWidths = rows.map((r) => measureRowWidth(r.tokens, r.size));
  const maxRowW = Math.max(...rowWidths);
  const width = Math.max(112, maxRowW + padX * 2);
  const lineGap = rows.length > 1 ? 8 : 0;
  const contentH = rows.reduce((acc, r) => acc + r.size * 1.15, 0) + lineGap;
  const height = Math.max(60, Math.ceil(contentH + padY * 2));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const r = 15;
    const inset = 3;
    const bw = width - inset * 2;
    const bh = height - inset * 2;

    ctx.beginPath();
    ctx.moveTo(inset + r, inset);
    ctx.lineTo(inset + bw - r, inset);
    ctx.quadraticCurveTo(inset + bw, inset, inset + bw, inset + r);
    ctx.lineTo(inset + bw, inset + bh - r);
    ctx.quadraticCurveTo(inset + bw, inset + bh, inset + bw - r, inset + bh);
    ctx.lineTo(inset + r, inset + bh);
    ctx.quadraticCurveTo(inset, inset + bh, inset, inset + bh - r);
    ctx.lineTo(inset, inset + r);
    ctx.quadraticCurveTo(inset, inset, inset + r, inset);
    ctx.closePath();

    ctx.fillStyle = "rgba(18, 20, 27, 0.94)";
    ctx.fill();
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = MEASURE_COLORS.chainStrokeRgba;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";

    let curY = (height - contentH) * 0.5;
    rows.forEach((row, rIdx) => {
      const rowH = row.size * 1.15;
      const centerY = curY + rowH * 0.5 + 1;
      ctx.font = `700 ${row.size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      let x = (width - rowWidths[rIdx]) * 0.5;
      for (const tok of row.tokens) {
        ctx.fillStyle = tok.color;
        ctx.fillText(tok.text, x, centerY);
        x += ctx.measureText(tok.text).width;
      }
      curY += rowH + lineGap;
    });
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.userData.screenPx = rows.length > 1 ? 30 : 19;
  sprite.userData.screenAspect = width / height;
  sprite.renderOrder = 22;
  return sprite;
}

/** 画面相対サイズのモダン CAD 風 UCS 原点ギズモ（矢印＋X/Y/Zビルボードラベル＋原点キューブ）を構築 */
export function buildOriginUcsGizmo(screenPx = 48): THREE.Group {
  const root = new THREE.Group();
  root.userData.screenPx = screenPx;
  root.renderOrder = 12;

  const shaftLen = 0.78;
  const shaftRadius = 0.022;
  const headLen = 0.22;
  const headRadius = 0.072;

  const axes: Array<{
    letter: "X" | "Y" | "Z";
    colorHex: string;
    colorNum: number;
    dir: THREE.Vector3;
  }> = [
    { letter: "X", colorHex: AXIS_COLORS.x, colorNum: AXIS_COLORS.xNum, dir: new THREE.Vector3(1, 0, 0) },
    { letter: "Y", colorHex: AXIS_COLORS.y, colorNum: AXIS_COLORS.yNum, dir: new THREE.Vector3(0, 1, 0) },
    { letter: "Z", colorHex: AXIS_COLORS.z, colorNum: AXIS_COLORS.zNum, dir: new THREE.Vector3(0, 0, 1) },
  ];

  const up = new THREE.Vector3(0, 1, 0);

  for (const ax of axes) {
    const mat = new THREE.MeshBasicMaterial({
      color: ax.colorNum,
      transparent: true,
      opacity: 0.65,
      depthTest: false,
      depthWrite: false,
    });
    const quat = new THREE.Quaternion().setFromUnitVectors(up, ax.dir);

    // 軸シャフト
    const shaftGeo = new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLen, 10);
    const shaft = new THREE.Mesh(shaftGeo, mat);
    shaft.quaternion.copy(quat);
    shaft.position.copy(ax.dir).multiplyScalar(shaftLen * 0.5);
    shaft.renderOrder = 12;

    // 矢印ヘッド
    const headGeo = new THREE.ConeGeometry(headRadius, headLen, 14);
    const head = new THREE.Mesh(headGeo, mat.clone());
    head.quaternion.copy(quat);
    head.position.copy(ax.dir).multiplyScalar(shaftLen + headLen * 0.5);
    head.renderOrder = 12;

    // ビルボード文字ラベル（どの角度から見ても常に正面向き）
    const label = createAxisLabelSprite(ax.letter, ax.colorHex);
    label.position.copy(ax.dir).multiplyScalar(1.18);

    root.add(shaft, head, label);
  }

  // 原点センターマーク（CAD UCS 風の極小キューブ＋細枠）
  const originGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
  const originMat = new THREE.MeshBasicMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.62,
    depthTest: false,
    depthWrite: false,
  });
  const originCube = new THREE.Mesh(originGeo, originMat);
  originCube.renderOrder = 13;
  root.add(originCube);

  return root;
}

export type OutlineRole = "outer" | "inner" | "side" | "hole";

export interface TypedOutlinePolyline {
  role: OutlineRole;
  points: Point3[];
}

/**
 * 丸ノコ (C-SAW) の刃センター位置シフト量 (ox, oy) を算出する。
 * - C0 (水平カット |dx| >= |dy|): 機械座標 +Y 方向へ offset シフト（上端 +(r+offset), 下端 -(r-offset)）
 * - C90 (垂直カット |dy| > |dx|): 機械座標 -X 方向へ offset シフト（左端 -(r+offset), 右端 +(r-offset)）
 * 往復カットでも C 軸角は固定のため、進行方向の反転によらず機械座標基準で一貫する。
 */
export function computeSawCenterShift(
  seg: PathSegment,
  dx: number,
  dy: number,
): { ox: number; oy: number } {
  if (seg.modalState.toolShape !== "saw") return { ox: 0, oy: 0 };
  const offset = seg.modalState.toolCenterOffset ?? 0;
  if (Math.abs(offset) < 1e-6) return { ox: 0, oy: 0 };
  // 実 G コードの C 軸指令がある場合は指令角度から正確な法線シフト方向を算出（C0:+Y / C90:-X / 斜め角も一致）
  if (seg.modalState.hasCAxisCmd) {
    const rad = ((seg.modalState.cAngleDeg ?? 0) * Math.PI) / 180;
    return { ox: -Math.sin(rad) * offset, oy: Math.cos(rad) * offset };
  }
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { ox: 0, oy: offset };
  }
  return { ox: -offset, oy: 0 };
}

/** 1セグメント分の工具径外周ポリライン列を役割（outer/inner/side/hole）付きで返す */
export function getSegmentTypedOutlines(seg: PathSegment): TypedOutlinePolyline[] {
  const isCutXY =
    seg.motionType === "linear" ||
    seg.motionType === "arc_cw" ||
    seg.motionType === "arc_ccw";
  const isCanned = seg.motionType === "canned_feed";
  if (!isCutXY && !isCanned) return [];

  const dia = seg.modalState.toolDiameter > 0 ? seg.modalState.toolDiameter : 6.0;
  const r = dia * 0.5;
  if (r <= 1e-4) return [];

  const buildCirclePts = (cx: number, cy: number, z: number): Point3[] => {
    const sides = 24;
    const pts: Point3[] = [];
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, z });
    }
    return pts;
  };

  if (isCanned) {
    return [{ role: "hole", points: buildCirclePts(seg.end.x, seg.end.y, seg.end.z) }];
  }

  let skipLeft = false;
  let skipRight = false;
  const isArc =
    seg.arcCenter !== null && (seg.motionType === "arc_ccw" || seg.motionType === "arc_cw");
  if (isArc && seg.arcCenter) {
    const arcR = Math.hypot(seg.start.x - seg.arcCenter.x, seg.start.y - seg.arcCenter.y);
    if (arcR <= r + 0.05) {
      if (seg.motionType === "arc_ccw") skipLeft = true;
      else skipRight = true;
    }
  }

  const pts = seg.points;
  const leftPts: Point3[] = [];
  const rightPts: Point3[] = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) continue;
    const { ox, oy } = computeSawCenterShift(seg, dx, dy);
    const nx = (-dy / len) * r;
    const ny = (dx / len) * r;

    if (!skipLeft) {
      if (leftPts.length === 0) leftPts.push({ x: p0.x + ox + nx, y: p0.y + oy + ny, z: p0.z });
      leftPts.push({ x: p1.x + ox + nx, y: p1.y + oy + ny, z: p1.z });
    }
    if (!skipRight) {
      if (rightPts.length === 0) rightPts.push({ x: p0.x + ox - nx, y: p0.y + oy - ny, z: p0.z });
      rightPts.push({ x: p1.x + ox - nx, y: p1.y + oy - ny, z: p1.z });
    }
  }

  // G03(反時計回り)は左が内側・右が外側、G02(時計回り)は左が外側・右が内側
  const leftRole: OutlineRole = isArc
    ? seg.motionType === "arc_ccw"
      ? "inner"
      : "outer"
    : "side";
  const rightRole: OutlineRole = isArc
    ? seg.motionType === "arc_ccw"
      ? "outer"
      : "inner"
    : "side";

  const out: TypedOutlinePolyline[] = [];
  if (leftPts.length >= 2) out.push({ role: leftRole, points: leftPts });
  if (rightPts.length >= 2) out.push({ role: rightRole, points: rightPts });

  // 垂直プランジ（XY移動なし・Z降下）の場合は穴底円を返す
  if (out.length === 0 && seg.end.z < seg.start.z - 1e-4) {
    out.push({ role: "hole", points: buildCirclePts(seg.end.x, seg.end.y, seg.end.z) });
  }
  return out;
}

/** 1セグメント分の工具径外周ポリライン列（左オフセット・右オフセット・または穴底円）を返す */
export function getSegmentOutlinePolylines(seg: PathSegment): Point3[][] {
  return getSegmentTypedOutlines(seg).map((o) => o.points);
}

export interface ClippedToolWidthResult {
  activeLine: THREE.LineSegments | null;
  dimLine: THREE.LineSegments | null;
  vertsBefore: Int32Array;
  vertsAfter: Int32Array;
}

/**
 * 全セグメント順（allSegments）に対応した工具径外周輪郭線バッファを構築する。
 * 各セグメントごとの頂点オフセット (vertsBefore / vertsAfter) を返すため、
 * 軌跡クリップON/OFFやトレース再生進捗に O(1) の GPU setDrawRange で完全連動できる。
 */
export function buildClippedToolWidthLines(
  allSegments: PathSegment[],
  visibleIdSet: ReadonlySet<number>,
  colorByTool: boolean,
): ClippedToolWidthResult {
  const totalCount = allSegments.length;
  const vertsBefore = new Int32Array(totalCount);
  const vertsAfter = new Int32Array(totalCount);

  if (totalCount === 0) {
    return { activeLine: null, dimLine: null, vertsBefore, vertsAfter };
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const dimColors: number[] = [];
  const segVertCounts = new Int32Array(totalCount);
  const maxFloatCount = 600_000 * 3; // 30万線分（60万頂点）上限ガード

  const pushLine = (
    segIdx: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    col: THREE.Color,
    dimCol: THREE.Color,
  ) => {
    if (positions.length >= maxFloatCount) return;
    positions.push(ax, ay, az, bx, by, bz);
    colors.push(col.r, col.g, col.b, col.r, col.g, col.b);
    dimColors.push(dimCol.r, dimCol.g, dimCol.b, dimCol.r, dimCol.g, dimCol.b);
    segVertCounts[segIdx] += 2;
  };

  const pushArc = (
    segIdx: number,
    cx: number,
    cy: number,
    z: number,
    r: number,
    startAng: number,
    sweepAng: number,
    col: THREE.Color,
    dimCol: THREE.Color,
    segsPerQuarter = 4,
  ) => {
    if (Math.abs(sweepAng) < 1e-4) return;
    const steps = Math.max(
      1,
      Math.min(20, Math.ceil((Math.abs(sweepAng) / (Math.PI * 0.5)) * segsPerQuarter)),
    );
    let px = cx + Math.cos(startAng) * r;
    let py = cy + Math.sin(startAng) * r;
    for (let k = 1; k <= steps; k++) {
      const a = startAng + (sweepAng * k) / steps;
      const nx = cx + Math.cos(a) * r;
      const ny = cy + Math.sin(a) * r;
      pushLine(segIdx, px, py, z, nx, ny, z, col, dimCol);
      px = nx;
      py = ny;
    }
  };

  const pushCircle = (
    segIdx: number,
    cx: number,
    cy: number,
    z: number,
    r: number,
    col: THREE.Color,
    dimCol: THREE.Color,
  ) => {
    const sides = 20;
    let px = cx + r;
    let py = cy;
    for (let k = 1; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const nx = cx + Math.cos(a) * r;
      const ny = cy + Math.sin(a) * r;
      pushLine(segIdx, px, py, z, nx, ny, z, col, dimCol);
      px = nx;
      py = ny;
    }
  };

  interface Step2D {
    segIdx: number;
    p0: Point3;
    p1: Point3;
    len: number;
    tx: number;
    ty: number;
    nx: number;
    ny: number;
    skipLeft: boolean;
    skipRight: boolean;
  }

  let chain: Step2D[] = [];
  let chainRadius = 0;
  let chainColor = new THREE.Color(TOOL_OUTLINE_COLORS.default);
  let chainDimColor = chainColor.clone().multiplyScalar(0.28);

  const flushChain = () => {
    const n = chain.length;
    if (n === 0) return;

    const r = chainRadius;
    const col = chainColor;
    const dimCol = chainDimColor;
    const first = chain[0];
    const last = chain[n - 1];
    const isClosed =
      n >= 2 &&
      Math.hypot(last.p1.x - first.p0.x, last.p1.y - first.p0.y) < 1e-3 &&
      Math.abs(last.p1.z - first.p0.z) < 1e-3;

    const lStartTrim = new Float64Array(n);
    const lEndTrim = new Float64Array(n);
    const rStartTrim = new Float64Array(n);
    const rEndTrim = new Float64Array(n);
    const jointArcs: Array<{
      x: number;
      y: number;
      z: number;
      startAng: number;
      sweepAng: number;
    } | null> = new Array(n).fill(null);

    // 1. 全コーナーのトリム量とロールアラウンド円弧を事前計算
    const jointCount = isClosed ? n : n - 1;
    for (let j = 0; j < jointCount; j++) {
      const nextIdx = (j + 1) % n;
      const a = chain[j];
      const b = chain[nextIdx];
      const cross = a.tx * b.ty - a.ty * b.tx;
      const dot = a.tx * b.tx + a.ty * b.ty;
      const ang = Math.atan2(cross, dot); // +: 左折, -: 右折
      const jz = a.p1.z - 0.015;

      // 左側 (+N) のコーナー処理
      if (!a.skipLeft && !b.skipLeft) {
        if (ang < -0.02) {
          jointArcs[j] = {
            x: a.p1.x,
            y: a.p1.y,
            z: jz,
            startAng: Math.atan2(a.ny, a.nx),
            sweepAng: ang,
          };
        } else if (ang > 0.02) {
          const trim = ang < Math.PI * 0.85 ? r * Math.tan(ang * 0.5) : Infinity;
          if (trim <= a.len * 0.49 && trim <= b.len * 0.49) {
            lEndTrim[j] = Math.max(lEndTrim[j], trim);
            lStartTrim[nextIdx] = Math.max(lStartTrim[nextIdx], trim);
          }
        }
      }

      // 右側 (-N) のコーナー処理
      if (!a.skipRight && !b.skipRight) {
        if (ang > 0.02) {
          jointArcs[j] = {
            x: a.p1.x,
            y: a.p1.y,
            z: jz,
            startAng: Math.atan2(-a.ny, -a.nx),
            sweepAng: ang,
          };
        } else if (ang < -0.02) {
          const absAng = -ang;
          const trim = absAng < Math.PI * 0.85 ? r * Math.tan(absAng * 0.5) : Infinity;
          if (trim <= a.len * 0.49 && trim <= b.len * 0.49) {
            rEndTrim[j] = Math.max(rEndTrim[j], trim);
            rStartTrim[nextIdx] = Math.max(rStartTrim[nextIdx], trim);
          }
        }
      }
    }

    // 2. セグメント順 (i = 0..n-1) を厳密に保って頂点を書き出すことで setDrawRange と完全一致させる
    for (let i = 0; i < n; i++) {
      const s = chain[i];
      const invLen = 1 / s.len;
      const dz = s.p1.z - s.p0.z;

      // 開いたパスの始端半円アーク
      if (i === 0 && !isClosed) {
        const startAng = Math.atan2(first.ny, first.nx);
        pushArc(s.segIdx, first.p0.x, first.p0.y, first.p0.z - 0.015, r, startAng, Math.PI, col, dimCol, 6);
      }

      if (!s.skipLeft) {
        const t0 = lStartTrim[i];
        const t1 = lEndTrim[i];
        if (t0 + t1 < s.len - 1e-4) {
          const u0 = t0 * invLen;
          const u1 = 1 - t1 * invLen;
          pushLine(
            s.segIdx,
            s.p0.x + s.nx * r + s.tx * t0,
            s.p0.y + s.ny * r + s.ty * t0,
            s.p0.z + dz * u0 - 0.015,
            s.p1.x + s.nx * r - s.tx * t1,
            s.p1.y + s.ny * r - s.ty * t1,
            s.p0.z + dz * u1 - 0.015,
            col,
            dimCol,
          );
        }
      }

      if (!s.skipRight) {
        const t0 = rStartTrim[i];
        const t1 = rEndTrim[i];
        if (t0 + t1 < s.len - 1e-4) {
          const u0 = t0 * invLen;
          const u1 = 1 - t1 * invLen;
          pushLine(
            s.segIdx,
            s.p0.x - s.nx * r + s.tx * t0,
            s.p0.y - s.ny * r + s.ty * t0,
            s.p0.z + dz * u0 - 0.015,
            s.p1.x - s.nx * r - s.tx * t1,
            s.p1.y - s.ny * r - s.ty * t1,
            s.p0.z + dz * u1 - 0.015,
            col,
            dimCol,
          );
        }
      }

      // 区間終端のコーナー円弧
      const ja = jointArcs[i];
      if (ja) {
        pushArc(s.segIdx, ja.x, ja.y, ja.z, r, ja.startAng, ja.sweepAng, col, dimCol);
      }

      // 開いたパスの終端半円アーク
      if (i === n - 1 && !isClosed) {
        const endAng = Math.atan2(-last.ny, -last.nx);
        pushArc(s.segIdx, last.p1.x, last.p1.y, last.p1.z - 0.015, r, endAng, Math.PI, col, dimCol, 6);
      }
    }

    chain = [];
  };

  let segCount = 0;
  const drawnHoles = new Set<string>();

  for (let sIdx = 0; sIdx < totalCount; sIdx++) {
    const seg = allSegments[sIdx];
    if (!visibleIdSet.has(seg.id)) {
      flushChain();
      continue;
    }

    const isCutXY =
      seg.motionType === "linear" ||
      seg.motionType === "arc_cw" ||
      seg.motionType === "arc_ccw";
    const isCanned = seg.motionType === "canned_feed";

    if (!isCutXY && !isCanned) {
      flushChain();
      continue;
    }
    if (++segCount > 30000) break;

    const dia = seg.modalState.toolDiameter > 0 ? seg.modalState.toolDiameter : 6.0;
    const r = dia * 0.5;
    const col = getToolOutlineColor(seg.toolNumber, colorByTool);
    const dimCol = col.clone().multiplyScalar(0.28);

    if (isCanned) {
      flushChain();
      const holeKey = `${seg.end.x.toFixed(2)},${seg.end.y.toFixed(2)},${seg.end.z.toFixed(2)},${r.toFixed(2)}`;
      if (!drawnHoles.has(holeKey)) {
        drawnHoles.add(holeKey);
        pushCircle(sIdx, seg.end.x, seg.end.y, seg.end.z - 0.015, r, col, dimCol);
      }
      continue;
    }

    let skipLeft = false;
    let skipRight = false;
    if (seg.arcCenter && (seg.motionType === "arc_ccw" || seg.motionType === "arc_cw")) {
      const arcR = Math.hypot(seg.start.x - seg.arcCenter.x, seg.start.y - seg.arcCenter.y);
      if (arcR <= r + 0.05) {
        if (seg.motionType === "arc_ccw") skipLeft = true;
        else skipRight = true;
      }
    }

    if (
      chain.length > 0 &&
      (Math.abs(chainRadius - r) > 1e-4 || !chainColor.equals(col))
    ) {
      flushChain();
    }

    const pts = seg.points;
    let hadHorizontalStep = false;

    for (let i = 0; i < pts.length - 1; i++) {
      const rawP0 = pts[i];
      const rawP1 = pts[i + 1];
      const dx = rawP1.x - rawP0.x;
      const dy = rawP1.y - rawP0.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) {
        flushChain();
        continue;
      }
      hadHorizontalStep = true;
      const { ox, oy } = computeSawCenterShift(seg, dx, dy);
      const p0: Point3 =
        ox !== 0 || oy !== 0 ? { x: rawP0.x + ox, y: rawP0.y + oy, z: rawP0.z } : rawP0;
      const p1: Point3 =
        ox !== 0 || oy !== 0 ? { x: rawP1.x + ox, y: rawP1.y + oy, z: rawP1.z } : rawP1;

      if (chain.length > 0) {
        const prev = chain[chain.length - 1];
        const gap = Math.hypot(p0.x - prev.p1.x, p0.y - prev.p1.y, p0.z - prev.p1.z);
        if (gap > 1e-3) {
          flushChain();
        }
      }

      if (chain.length === 0) {
        chainRadius = r;
        chainColor = col;
        chainDimColor = dimCol;
      }

      const tx = dx / len;
      const ty = dy / len;
      chain.push({
        segIdx: sIdx,
        p0,
        p1,
        len,
        tx,
        ty,
        nx: -ty,
        ny: tx,
        skipLeft,
        skipRight,
      });
    }

    // 独立した垂直プランジ（G01 Z-xx 単体でその後にXY切削が続かない穴あけマクロ等）
    if (!hadHorizontalStep && seg.end.z < seg.start.z - 1e-4) {
      let nextSeg: PathSegment | undefined;
      for (let k = sIdx + 1; k < totalCount; k++) {
        if (visibleIdSet.has(allSegments[k].id)) {
          nextSeg = allSegments[k];
          break;
        }
      }
      const nextStartsHorizontalHere =
        nextSeg &&
        (nextSeg.motionType === "linear" ||
          nextSeg.motionType === "arc_cw" ||
          nextSeg.motionType === "arc_ccw") &&
        Math.hypot(nextSeg.start.x - seg.end.x, nextSeg.start.y - seg.end.y) < 1e-3 &&
        Math.hypot(nextSeg.end.x - nextSeg.start.x, nextSeg.end.y - nextSeg.start.y) > 1e-3;
      if (!nextStartsHorizontalHere) {
        const holeKey = `${seg.end.x.toFixed(2)},${seg.end.y.toFixed(2)},${seg.end.z.toFixed(2)},${r.toFixed(2)}`;
        if (!drawnHoles.has(holeKey)) {
          drawnHoles.add(holeKey);
          pushCircle(sIdx, seg.end.x, seg.end.y, seg.end.z - 0.015, r, col, dimCol);
        }
      }
    }
  }

  flushChain();

  // セグメントごとの累積頂点レンジを構築
  let cursor = 0;
  for (let i = 0; i < totalCount; i++) {
    vertsBefore[i] = cursor;
    cursor += segVertCounts[i];
    vertsAfter[i] = cursor;
  }

  if (positions.length === 0) {
    return { activeLine: null, dimLine: null, vertsBefore, vertsAfter };
  }

  const posAttr = new THREE.Float32BufferAttribute(positions, 3);

  const dimGeo = new THREE.BufferGeometry();
  dimGeo.setAttribute("position", posAttr);
  dimGeo.setAttribute("color", new THREE.Float32BufferAttribute(dimColors, 3));
  const dimLine = new THREE.LineSegments(
    dimGeo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: TOOL_OUTLINE_COLORS.dimOpacity,
    }),
  );

  const actGeo = new THREE.BufferGeometry();
  actGeo.setAttribute("position", posAttr);
  actGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const activeLine = new THREE.LineSegments(
    actGeo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: getToolOutlineOpacity(colorByTool),
    }),
  );
  activeLine.renderOrder = 1;

  return { activeLine, dimLine, vertsBefore, vertsAfter };
}

/**
 * 再生中の「現在進行中1ブロック」の部分ポリライン (partial) から、
 * 工具径外周輪郭線（左右オフセット線＋進行先端の半円／穴あけ円）の頂点座標を軽量生成する。
 * 毎フレーム1ブロック分のみ計算するため、60fps/120fps でも負荷はほぼゼロ。
 */
export function buildPartialToolWidthPositions(
  seg: PathSegment,
  partial: THREE.Vector3[],
): Float32Array | null {
  if (partial.length < 2) return null;
  const isCutXY =
    seg.motionType === "linear" ||
    seg.motionType === "arc_cw" ||
    seg.motionType === "arc_ccw";
  const isCanned = seg.motionType === "canned_feed";
  if (!isCutXY && !isCanned) return null;

  const dia = seg.modalState.toolDiameter > 0 ? seg.modalState.toolDiameter : 6.0;
  const r = dia * 0.5;
  if (r <= 1e-4) return null;

  const pos: number[] = [];

  const pushCircle = (cx: number, cy: number, z: number) => {
    const sides = 20;
    let px = cx + r;
    let py = cy;
    for (let k = 1; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const nx = cx + Math.cos(a) * r;
      const ny = cy + Math.sin(a) * r;
      pos.push(px, py, z, nx, ny, z);
      px = nx;
      py = ny;
    }
  };

  if (isCanned) {
    const tip = partial[partial.length - 1];
    pushCircle(tip.x, tip.y, tip.z - 0.015);
    return new Float32Array(pos);
  }

  let skipLeft = false;
  let skipRight = false;
  if (seg.arcCenter && (seg.motionType === "arc_ccw" || seg.motionType === "arc_cw")) {
    const arcR = Math.hypot(seg.start.x - seg.arcCenter.x, seg.start.y - seg.arcCenter.y);
    if (arcR <= r + 0.05) {
      if (seg.motionType === "arc_ccw") skipLeft = true;
      else skipRight = true;
    }
  }

  let lastNx = 0;
  let lastNy = 0;
  let hasHorizontal = false;
  let tipPt: THREE.Vector3 | null = null;

  for (let i = 0; i < partial.length - 1; i++) {
    const p0 = partial[i];
    const p1 = partial[i + 1];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) continue;
    hasHorizontal = true;
    const { ox, oy } = computeSawCenterShift(seg, dx, dy);
    const tx = dx / len;
    const ty = dy / len;
    const nx = -ty;
    const ny = tx;
    lastNx = nx;
    lastNy = ny;
    tipPt = new THREE.Vector3(p1.x + ox, p1.y + oy, p1.z);

    const z0 = p0.z - 0.015;
    const z1 = p1.z - 0.015;
    if (!skipLeft) {
      pos.push(
        p0.x + ox + nx * r,
        p0.y + oy + ny * r,
        z0,
        p1.x + ox + nx * r,
        p1.y + oy + ny * r,
        z1,
      );
    }
    if (!skipRight) {
      pos.push(
        p0.x + ox - nx * r,
        p0.y + oy - ny * r,
        z0,
        p1.x + ox - nx * r,
        p1.y + oy - ny * r,
        z1,
      );
    }
  }

  if (hasHorizontal && tipPt) {
    // 進行先端に工具半径Rの半円アークを描き、削り進む先端輪郭をリアルタイム表現
    const endAng = Math.atan2(-lastNy, -lastNx);
    const steps = 10;
    const tz = tipPt.z - 0.015;
    let px = tipPt.x + Math.cos(endAng) * r;
    let py = tipPt.y + Math.sin(endAng) * r;
    for (let k = 1; k <= steps; k++) {
      const a = endAng + (Math.PI * k) / steps;
      const nx = tipPt.x + Math.cos(a) * r;
      const ny = tipPt.y + Math.sin(a) * r;
      pos.push(px, py, tz, nx, ny, tz);
      px = nx;
      py = ny;
    }
  } else {
    // 垂直プランジ降下中は現在Z高さに工具径リングを表示
    const p0 = partial[0];
    const tip = partial[partial.length - 1];
    if (tip.z < p0.z - 1e-4) {
      pushCircle(tip.x, tip.y, tip.z - 0.015);
    }
  }

  return pos.length > 0 ? new Float32Array(pos) : null;
}

/** 切削パスから工具外周輪郭線（左右オフセット線＋外角円弧＋端点半円／穴底円）を構築 */
export function buildToolWidthFillMesh(
  segments: PathSegment[],
  colorByTool: boolean,
  opts?: { overrideColor?: number; opacity?: number; depthTest?: boolean },
): THREE.LineSegments | null {
  const positions: number[] = [];
  const colors: number[] = [];
  const maxFloatCount = 600_000 * 3; // 30万線分（60万頂点）上限ガード

  const pushLine = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    col: THREE.Color,
  ) => {
    if (positions.length >= maxFloatCount) return;
    positions.push(ax, ay, az, bx, by, bz);
    colors.push(col.r, col.g, col.b, col.r, col.g, col.b);
  };

  const pushArc = (
    cx: number,
    cy: number,
    z: number,
    r: number,
    startAng: number,
    sweepAng: number,
    col: THREE.Color,
    segsPerQuarter = 4,
  ) => {
    if (Math.abs(sweepAng) < 1e-4) return;
    const steps = Math.max(
      1,
      Math.min(20, Math.ceil((Math.abs(sweepAng) / (Math.PI * 0.5)) * segsPerQuarter)),
    );
    let px = cx + Math.cos(startAng) * r;
    let py = cy + Math.sin(startAng) * r;
    for (let k = 1; k <= steps; k++) {
      const a = startAng + (sweepAng * k) / steps;
      const nx = cx + Math.cos(a) * r;
      const ny = cy + Math.sin(a) * r;
      pushLine(px, py, z, nx, ny, z, col);
      px = nx;
      py = ny;
    }
  };

  const pushCircle = (cx: number, cy: number, z: number, r: number, col: THREE.Color) => {
    const sides = 20;
    let px = cx + r;
    let py = cy;
    for (let k = 1; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const nx = cx + Math.cos(a) * r;
      const ny = cy + Math.sin(a) * r;
      pushLine(px, py, z, nx, ny, z, col);
      px = nx;
      py = ny;
    }
  };

  interface Step2D {
    p0: Point3;
    p1: Point3;
    len: number;
    tx: number;
    ty: number;
    nx: number;
    ny: number;
    skipLeft: boolean;
    skipRight: boolean;
  }

  let chain: Step2D[] = [];
  let chainRadius = 0;
  let chainColor = new THREE.Color(TOOL_OUTLINE_COLORS.default);

  const flushChain = () => {
    const n = chain.length;
    if (n === 0) return;

    const r = chainRadius;
    const col = chainColor;
    const first = chain[0];
    const last = chain[n - 1];
    const isClosed =
      n >= 2 &&
      Math.hypot(last.p1.x - first.p0.x, last.p1.y - first.p0.y) < 1e-3 &&
      Math.abs(last.p1.z - first.p0.z) < 1e-3;

    const lStartTrim = new Float64Array(n);
    const lEndTrim = new Float64Array(n);
    const rStartTrim = new Float64Array(n);
    const rEndTrim = new Float64Array(n);

    const jointCount = isClosed ? n : n - 1;
    for (let j = 0; j < jointCount; j++) {
      const nextIdx = (j + 1) % n;
      const a = chain[j];
      const b = chain[nextIdx];
      const cross = a.tx * b.ty - a.ty * b.tx;
      const dot = a.tx * b.tx + a.ty * b.ty;
      const ang = Math.atan2(cross, dot); // +: 左折, -: 右折
      const jz = a.p1.z - 0.015;

      // 左側 (+N) のコーナー処理
      if (!a.skipLeft && !b.skipLeft) {
        if (ang < -0.02) {
          // 右折 → 左側が外角：工具半径Rのロールアラウンド円弧で繋ぐ
          const startAng = Math.atan2(a.ny, a.nx);
          pushArc(a.p1.x, a.p1.y, jz, r, startAng, ang, col);
        } else if (ang > 0.02) {
          // 左折 → 左側が内角：交点トリムで飛び出しを除去
          const trim = ang < Math.PI * 0.85 ? r * Math.tan(ang * 0.5) : Infinity;
          if (trim <= a.len * 0.49 && trim <= b.len * 0.49) {
            lEndTrim[j] = Math.max(lEndTrim[j], trim);
            lStartTrim[nextIdx] = Math.max(lStartTrim[nextIdx], trim);
          }
        }
      }

      // 右側 (-N) のコーナー処理
      if (!a.skipRight && !b.skipRight) {
        if (ang > 0.02) {
          // 左折 → 右側が外角：工具半径Rのロールアラウンド円弧で繋ぐ
          const startAng = Math.atan2(-a.ny, -a.nx);
          pushArc(a.p1.x, a.p1.y, jz, r, startAng, ang, col);
        } else if (ang < -0.02) {
          // 右折 → 右側が内角：交点トリムで飛び出しを除去
          const absAng = -ang;
          const trim = absAng < Math.PI * 0.85 ? r * Math.tan(absAng * 0.5) : Infinity;
          if (trim <= a.len * 0.49 && trim <= b.len * 0.49) {
            rEndTrim[j] = Math.max(rEndTrim[j], trim);
            rStartTrim[nextIdx] = Math.max(rStartTrim[nextIdx], trim);
          }
        }
      }
    }

    // 各区間の左右平行オフセット線を描画
    for (let i = 0; i < n; i++) {
      const s = chain[i];
      const invLen = 1 / s.len;
      const dz = s.p1.z - s.p0.z;

      if (!s.skipLeft) {
        const t0 = lStartTrim[i];
        const t1 = lEndTrim[i];
        if (t0 + t1 < s.len - 1e-4) {
          const u0 = t0 * invLen;
          const u1 = 1 - t1 * invLen;
          pushLine(
            s.p0.x + s.nx * r + s.tx * t0,
            s.p0.y + s.ny * r + s.ty * t0,
            s.p0.z + dz * u0 - 0.015,
            s.p1.x + s.nx * r - s.tx * t1,
            s.p1.y + s.ny * r - s.ty * t1,
            s.p0.z + dz * u1 - 0.015,
            col,
          );
        }
      }

      if (!s.skipRight) {
        const t0 = rStartTrim[i];
        const t1 = rEndTrim[i];
        if (t0 + t1 < s.len - 1e-4) {
          const u0 = t0 * invLen;
          const u1 = 1 - t1 * invLen;
          pushLine(
            s.p0.x - s.nx * r + s.tx * t0,
            s.p0.y - s.ny * r + s.ty * t0,
            s.p0.z + dz * u0 - 0.015,
            s.p1.x - s.nx * r - s.tx * t1,
            s.p1.y - s.ny * r - s.ty * t1,
            s.p0.z + dz * u1 - 0.015,
            col,
          );
        }
      }
    }

    // 開いたパスの両端に工具半径Rの半円アークを描く
    if (!isClosed) {
      const startAng = Math.atan2(first.ny, first.nx);
      pushArc(first.p0.x, first.p0.y, first.p0.z - 0.015, r, startAng, Math.PI, col, 6);

      const endAng = Math.atan2(-last.ny, -last.nx);
      pushArc(last.p1.x, last.p1.y, last.p1.z - 0.015, r, endAng, Math.PI, col, 6);
    }

    chain = [];
  };

  let segCount = 0;
  const drawnHoles = new Set<string>();

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx];
    const isCutXY =
      seg.motionType === "linear" ||
      seg.motionType === "arc_cw" ||
      seg.motionType === "arc_ccw";
    const isCanned = seg.motionType === "canned_feed";

    if (!isCutXY && !isCanned) {
      flushChain();
      continue;
    }
    if (++segCount > 30000) break;

    const dia = seg.modalState.toolDiameter > 0 ? seg.modalState.toolDiameter : 6.0;
    const r = dia * 0.5;
    const col =
      opts?.overrideColor !== undefined
        ? new THREE.Color(opts.overrideColor)
        : getToolOutlineColor(seg.toolNumber, colorByTool);

    // 固定サイクル穴あけ（G81/G83/G84等）：穴底に工具径の真円リングを描画
    if (isCanned) {
      flushChain();
      const holeKey = `${seg.end.x.toFixed(2)},${seg.end.y.toFixed(2)},${seg.end.z.toFixed(2)},${r.toFixed(2)}`;
      if (!drawnHoles.has(holeKey)) {
        drawnHoles.add(holeKey);
        pushCircle(seg.end.x, seg.end.y, seg.end.z - 0.015, r, col);
      }
      continue;
    }

    // 小径円弧の内側が工具半径より小さい場合、裏返り線を防止
    let skipLeft = false;
    let skipRight = false;
    if (seg.arcCenter && (seg.motionType === "arc_ccw" || seg.motionType === "arc_cw")) {
      const arcR = Math.hypot(seg.start.x - seg.arcCenter.x, seg.start.y - seg.arcCenter.y);
      if (arcR <= r + 0.05) {
        if (seg.motionType === "arc_ccw") skipLeft = true;
        else skipRight = true;
      }
    }

    // 工具径または色が変わったらチェインを区切る
    if (
      chain.length > 0 &&
      (Math.abs(chainRadius - r) > 1e-4 || !chainColor.equals(col))
    ) {
      flushChain();
    }

    const pts = seg.points;
    let hadHorizontalStep = false;

    for (let i = 0; i < pts.length - 1; i++) {
      const rawP0 = pts[i];
      const rawP1 = pts[i + 1];
      const dx = rawP1.x - rawP0.x;
      const dy = rawP1.y - rawP0.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) {
        flushChain();
        continue;
      }
      hadHorizontalStep = true;
      const { ox, oy } = computeSawCenterShift(seg, dx, dy);
      const p0: Point3 =
        ox !== 0 || oy !== 0 ? { x: rawP0.x + ox, y: rawP0.y + oy, z: rawP0.z } : rawP0;
      const p1: Point3 =
        ox !== 0 || oy !== 0 ? { x: rawP1.x + ox, y: rawP1.y + oy, z: rawP1.z } : rawP1;

      if (chain.length > 0) {
        const prev = chain[chain.length - 1];
        const gap = Math.hypot(p0.x - prev.p1.x, p0.y - prev.p1.y, p0.z - prev.p1.z);
        if (gap > 1e-3) {
          flushChain();
        }
      }

      if (chain.length === 0) {
        chainRadius = r;
        chainColor = col;
      }

      const tx = dx / len;
      const ty = dy / len;
      chain.push({
        p0,
        p1,
        len,
        tx,
        ty,
        nx: -ty,
        ny: tx,
        skipLeft,
        skipRight,
      });
    }

    // 独立した垂直プランジ（G01 Z-xx 単体でその後にXY切削が続かない穴あけマクロ等）
    if (!hadHorizontalStep && seg.end.z < seg.start.z - 1e-4) {
      const nextSeg = segments[sIdx + 1];
      const nextStartsHorizontalHere =
        nextSeg &&
        (nextSeg.motionType === "linear" ||
          nextSeg.motionType === "arc_cw" ||
          nextSeg.motionType === "arc_ccw") &&
        Math.hypot(nextSeg.start.x - seg.end.x, nextSeg.start.y - seg.end.y) < 1e-3 &&
        Math.hypot(nextSeg.end.x - nextSeg.start.x, nextSeg.end.y - nextSeg.start.y) > 1e-3;
      if (!nextStartsHorizontalHere) {
        const holeKey = `${seg.end.x.toFixed(2)},${seg.end.y.toFixed(2)},${seg.end.z.toFixed(2)},${r.toFixed(2)}`;
        if (!drawnHoles.has(holeKey)) {
          drawnHoles.add(holeKey);
          pushCircle(seg.end.x, seg.end.y, seg.end.z - 0.015, r, col);
        }
      }
    }
  }

  flushChain();

  if (positions.length === 0) return null;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: opts?.opacity ?? getToolOutlineOpacity(colorByTool),
    depthTest: opts?.depthTest ?? true,
  });
  return new THREE.LineSegments(geom, mat);
}

/** T番号の工具径と工具形状に応じた 3D工具メッシュを構築 */
export function rebuildToolMeshes(
  group: THREE.Group,
  diameter: number,
  shape: ToolShape,
  centerOffset = 0,
): void {
  disposeGroupChildren(group);

  const dia = diameter > 0 ? diameter : 6.0;
  const radius = dia * 0.5;
  const fluteLen = Math.max(18, dia * 2.5);
  const shankLen = 14;

  const fluteColor = TOOL_SHAPE_COLORS[shape];

  const fluteMat = new THREE.MeshStandardMaterial({
    color: fluteColor,
    metalness: 0.48,
    roughness: 0.28,
    transparent: true,
    opacity: 0.85,
  });

  // 丸ノコ (C-SAW) 専用：ローカル +X 方向に切る垂直ディスクブレード（車軸 = Y軸、C軸旋回 = toolGroup.rotation.z）
  if (shape === "saw") {
    const bladeRadius = Math.max(20, dia * 5.8);
    const yShift = centerOffset; // ローカル +Y へシフト（C0: +Y、C90(rotZ=+90°): -X に完全一致）

    // 車軸中心 (0, yShift, bladeRadius) に回転グループを配置し、ローカル Y 軸周りに実機同様スピンさせる
    const bladeSpinGroup = new THREE.Group();
    bladeSpinGroup.name = "spindle_flute";
    bladeSpinGroup.userData.spinAxis = "y";
    bladeSpinGroup.position.set(0, yShift, bladeRadius);

    // ディスクブレード本体（横当て警告時に色変更できるよう命名＆元色を記憶）
    const bladeGeo = new THREE.CylinderGeometry(bladeRadius, bladeRadius, dia, 36);
    const bladeMesh = new THREE.Mesh(bladeGeo, fluteMat);
    bladeMesh.name = "saw_blade_body";
    bladeMesh.userData.normalColor = fluteMat.color.getHex();
    bladeSpinGroup.add(bladeMesh);

    // 回転方向が視覚的にくっきり分かる放射スリット＆チップ装飾（6本）
    const slotMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
    });
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      const slotLen = bladeRadius * 0.46;
      const slotGeo = new THREE.BoxGeometry(slotLen, dia + 0.25, Math.max(0.7, bladeRadius * 0.045));
      const slotMesh = new THREE.Mesh(slotGeo, slotMat);
      const rMid = bladeRadius * 0.66;
      slotMesh.position.set(Math.cos(ang) * rMid, 0, Math.sin(ang) * rMid);
      slotMesh.rotation.y = -ang;
      bladeSpinGroup.add(slotMesh);
    }

    // 外周エッジリング（超硬チップの金属感）
    const rimGeo = new THREE.TorusGeometry(bladeRadius, Math.max(0.35, dia * 0.24), 8, 36);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.78,
      roughness: 0.22,
    });
    bladeSpinGroup.add(new THREE.Mesh(rimGeo, rimMat));

    // 中心フランジ
    const flangeGeo = new THREE.CylinderGeometry(
      bladeRadius * 0.32,
      bladeRadius * 0.32,
      dia + 2.4,
      20,
    );
    const flangeMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.74,
      roughness: 0.26,
    });
    bladeSpinGroup.add(new THREE.Mesh(flangeGeo, flangeMat));

    // 固定ヘッド側：上部のアーバー＆スピンドルホルダー（C軸と一緒に向きが変わるがスピンしない）
    const holderMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.68,
      roughness: 0.34,
      transparent: true,
      opacity: 0.88,
    });
    const arborGeo = new THREE.CylinderGeometry(
      Math.max(4.5, dia * 1.4),
      Math.max(3.8, dia * 1.2),
      shankLen,
      20,
    );
    arborGeo.rotateX(Math.PI / 2);
    arborGeo.translate(0, yShift, bladeRadius * 2 + shankLen * 0.45);

    // 上部ガードカバー（ブレード上縁を覆うコの字風フレーム）
    const guardGeo = new THREE.BoxGeometry(bladeRadius * 1.3, dia + 4.4, bladeRadius * 0.42);
    guardGeo.translate(0, yShift, bladeRadius * 1.88);
    const guardMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.6,
      roughness: 0.38,
      transparent: true,
      opacity: 0.72,
    });

    // 切込接地点のスリットマーカー（進行方向と刃厚が一目で分かる底面バー）
    const footGeo = new THREE.PlaneGeometry(bladeRadius * 0.85, Math.max(0.6, dia));
    const footMat = new THREE.MeshBasicMaterial({
      color: HOVER_COLORS.activeSelectedBlockNum,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const footMarker = new THREE.Mesh(footGeo, footMat);
    footMarker.name = "saw_foot_marker";
    footMarker.userData.normalColor = HOVER_COLORS.activeSelectedBlockNum;
    footMarker.position.set(0, yShift, 0.06);

    group.add(
      bladeSpinGroup,
      new THREE.Mesh(arborGeo, holderMat),
      new THREE.Mesh(guardGeo, guardMat),
      footMarker,
    );
    return;
  }

  const fluteGroup = new THREE.Group();
  fluteGroup.name = "spindle_flute";
  fluteGroup.userData.spinAxis = "z";

  if (shape === "drill" || shape === "chamfer") {
    const tipHeight = shape === "chamfer" ? radius : radius * 0.6;
    const coneGeo = new THREE.ConeGeometry(radius, tipHeight, 20);
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, tipHeight * 0.5);
    fluteGroup.add(new THREE.Mesh(coneGeo, fluteMat));

    const bodyLen = Math.max(10, fluteLen - tipHeight);
    const bodyGeo = new THREE.CylinderGeometry(radius, radius, bodyLen, 16);
    bodyGeo.rotateX(Math.PI / 2);
    bodyGeo.translate(0, 0, tipHeight + bodyLen * 0.5);
    fluteGroup.add(new THREE.Mesh(bodyGeo, fluteMat));
  } else if (shape === "ball") {
    const sphereGeo = new THREE.SphereGeometry(radius, 20, 14);
    sphereGeo.translate(0, 0, radius);
    fluteGroup.add(new THREE.Mesh(sphereGeo, fluteMat));

    const bodyLen = Math.max(10, fluteLen - radius);
    const bodyGeo = new THREE.CylinderGeometry(radius, radius, bodyLen, 16);
    bodyGeo.rotateX(Math.PI / 2);
    bodyGeo.translate(0, 0, radius + bodyLen * 0.5);
    fluteGroup.add(new THREE.Mesh(bodyGeo, fluteMat));
  } else if (shape === "tap") {
    const tipHeight = radius * 0.8;
    const coneGeo = new THREE.CylinderGeometry(radius, radius * 0.55, tipHeight, 16);
    coneGeo.rotateX(Math.PI / 2);
    coneGeo.translate(0, 0, tipHeight * 0.5);
    fluteGroup.add(new THREE.Mesh(coneGeo, fluteMat));

    const bodyGeo = new THREE.CylinderGeometry(radius * 0.85, radius, fluteLen - tipHeight, 16);
    bodyGeo.rotateX(Math.PI / 2);
    bodyGeo.translate(0, 0, tipHeight + (fluteLen - tipHeight) * 0.5);
    fluteGroup.add(new THREE.Mesh(bodyGeo, fluteMat));
  } else {
    const bodyGeo = new THREE.CylinderGeometry(radius, radius, fluteLen, 16);
    bodyGeo.rotateX(Math.PI / 2);
    bodyGeo.translate(0, 0, fluteLen * 0.5);
    fluteGroup.add(new THREE.Mesh(bodyGeo, fluteMat));
  }

  const stripeGeo = new THREE.BoxGeometry(
    radius * 2.04,
    Math.max(0.35, radius * 0.14),
    fluteLen * 0.72,
  );
  stripeGeo.translate(0, 0, fluteLen * 0.55);
  const stripeMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.45,
  });
  fluteGroup.add(new THREE.Mesh(stripeGeo, stripeMat));

  const holderGeo = new THREE.CylinderGeometry(radius * 1.45, radius * 1.15, shankLen, 20);
  holderGeo.rotateX(Math.PI / 2);
  holderGeo.translate(0, 0, fluteLen + shankLen * 0.5);
  const holderMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    metalness: 0.65,
    roughness: 0.35,
    transparent: true,
    opacity: 0.88,
  });

  const tipRingGeo = new THREE.RingGeometry(Math.max(0.2, radius - 0.35), radius, 28);
  const tipRingMat = new THREE.MeshBasicMaterial({
    color: HOVER_COLORS.activeSelectedBlockNum,
    side: THREE.DoubleSide,
  });
  const tipRing = new THREE.Mesh(tipRingGeo, tipRingMat);
  tipRing.position.set(0, 0, 0.05);

  group.add(fluteGroup, new THREE.Mesh(holderGeo, holderMat), tipRing);
}

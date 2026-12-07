import * as THREE from "three";
import { type MotionType, type ToolShape, getToolColor } from "../types/nc";

export type SnapKindColorKey = "endpoint" | "midpoint" | "center" | "onpath";

/** CSS Hex ("#rrggbb") を Three.js 用 24bit 数値へ変換 */
export function hexToNumber(hex: string): number {
  return Number.parseInt(hex.replace("#", ""), 16);
}

/**
 * 1. 通常軌跡（移動種別ごと）のカラー定義
 * - 早送り(赤破線) / 直線切削(シアン) / 円弧(エメラルド) / 固定サイクル(アンバー) / 補正前(フューシャ破線)
 */
export const MOTION_COLORS = {
  rapid: "#f87171",
  linear: "#38bdf8",
  arcCw: "#4ade80",
  arcCcw: "#34d399",
  cannedFeed: "#fbbf24",
  fallback: "#94a3b8",
  /** G41/G42 補正前プログラムパスの重ね表示（破線） */
  programPath: "#e879f9",
  programPathNum: 0xe879f9,
} as const;

/** 移動種別ごとの標準 CSS Hex カラー */
export function getMotionColorHex(type: MotionType): string {
  switch (type) {
    case "rapid":
    case "canned_rapid":
      return MOTION_COLORS.rapid;
    case "linear":
      return MOTION_COLORS.linear;
    case "arc_cw":
      return MOTION_COLORS.arcCw;
    case "arc_ccw":
      return MOTION_COLORS.arcCcw;
    case "canned_feed":
      return MOTION_COLORS.cannedFeed;
    default:
      return MOTION_COLORS.fallback;
  }
}

/**
 * 2. 工具外径（切削幅輪郭線）のカラー＆不透明度定義
 * - 工具別色分け OFF 時：全軌跡色と非衝突のラベンダーパープル (#a78bfa)
 * - 工具別色分け ON 時：中心パスと同工具色をソフト化（白へ 24% ブレンド）し、中心線との主従を明確化
 */
export const TOOL_OUTLINE_COLORS = {
  default: "#a78bfa",
  defaultNum: 0xa78bfa,
  defaultOpacity: 0.62,
  byToolOpacity: 0.58,
  dimOpacity: 0.3,
  byToolTintWeight: 0.24,
} as const;

const SOFT_WHITE = new THREE.Color("#f8fafc");

/** 工具外径（輪郭線）の Three.js カラーを取得（通常描画・リアルタイム伸長で完全統一） */
export function getToolOutlineColor(toolNumber: number, colorByTool: boolean): THREE.Color {
  if (!colorByTool) {
    return new THREE.Color(TOOL_OUTLINE_COLORS.default);
  }
  return new THREE.Color(getToolColor(toolNumber)).lerp(
    SOFT_WHITE,
    TOOL_OUTLINE_COLORS.byToolTintWeight,
  );
}

/** 工具外径（輪郭線）のアクティブ不透明度を取得 */
export function getToolOutlineOpacity(colorByTool: boolean): number {
  return colorByTool ? TOOL_OUTLINE_COLORS.byToolOpacity : TOOL_OUTLINE_COLORS.defaultOpacity;
}

/**
 * 3. 通常ホバー＆トレース選択ハイライトのカラー定義
 * - 対象パス中心は純白でどのパス色・背景でも最高視認性
 * - 円弧ホバー時は 外径(シアン) / 内径(オレンジ) で寒暖コントラスト＋通常工具外径の紫と完全分離
 * - 円弧中心は通常ホバー・計測スナップ共通でブライトイエローに統一
 */
export const HOVER_COLORS = {
  segment: "#ffffff",
  segmentNum: 0xffffff,
  startDot: "#4ade80",
  startDotNum: 0x4ade80,
  endDot: "#ffffff",
  endDotNum: 0xffffff,
  arcOuter: "#38bdf8",
  arcOuterNum: 0x38bdf8,
  arcOuterText: "#7dd3fc",
  arcInner: "#fb923c",
  arcInnerNum: 0xfb923c,
  arcInnerText: "#fdba74",
  arcCenter: "#facc15",
  arcCenterNum: 0xfacc15,
  arcGuide: "#fde047",
  arcGuideNum: 0xfde047,
  /** 一時停止・ステップ確認時の選択中ブロックおよび3D工具先端リング */
  activeSelectedBlock: "#fef08a",
  activeSelectedBlockNum: 0xfef08a,
} as const;

/**
 * 4. 計測モードのカラー定義（オレンジ系テーマ＋CAD標準スナップ4種［形＋固定色］）
 * - 計測ボタン・チェーン線・パス上スナップ・主役数値＝オレンジ統一
 * - 端点(□白) / 中点(△ライム緑) / 円弧中心(⊕黄) / パス上(○オレンジ) で色・形ともに一目で識別
 */
export const MEASURE_COLORS = {
  chain: "#f97316",
  chainNum: 0xf97316,
  chainStrokeRgba: "rgba(249, 115, 22, 0.92)",
  preview: "#fdba74",
  previewNum: 0xfdba74,
  hoverSegment: "#fed7aa",
  hoverSegmentNum: 0xfed7aa,
  committedArcOverlay: "#fb923c",
  committedArcOverlayNum: 0xfb923c,
  labelLengthTag: "#fb923c",
  labelLengthValue: "#f8fafc",
  snap: {
    endpoint: { hex: "#f8fafc", num: 0xf8fafc, textHex: "#f8fafc" },
    midpoint: { hex: "#4ade80", num: 0x4ade80, textHex: "#86efac" },
    center: { hex: "#facc15", num: 0xfacc15, textHex: "#fde047" },
    onpath: { hex: "#fb923c", num: 0xfb923c, textHex: "#fdba74" },
  } satisfies Record<SnapKindColorKey, { hex: string; num: number; textHex: string }>,
} as const;

/**
 * 5. 座標軸（UCS 原点ギズモ・DRO・3D 寸法ラベル・計測カード共通）
 */
export const AXIS_COLORS = {
  x: "#f87171",
  xNum: 0xf87171,
  y: "#4ade80",
  yNum: 0x4ade80,
  z: "#60a5fa",
  zNum: 0x60a5fa,
} as const;

/**
 * 6. 補助表示（加工範囲枠・透過ストック・3D 工具モデル形状色）
 */
export const HELPER_COLORS = {
  boundingBox: "#fbbf24",
  stockFill: 0x38bdf8,
  stockEdge: 0x7dd3fc,
} as const;

export const TOOL_SHAPE_COLORS: Record<ToolShape, number> = {
  endmill: 0x38bdf8,
  ball: 0x4ade80,
  drill: 0xfbbf24,
  chamfer: 0xfb923c,
  tap: 0xc084fc,
  saw: 0xf43f5e,
};

export type ViewportBgTheme = "dark_slate" | "deep_navy" | "pitch_black" | "cad_gray";

export interface AppPreferences {
  // 3D ビューポート操作・慣性
  enableCameraInertia: boolean;
  /** OrbitControls dampingFactor (0.03〜0.30: 小さいほど慣性が強く長い余韻、大きいほど素早く停止) */
  cameraDamping: number;
  enableZoomInertia: boolean;
  /** ホイールズーム慣性の収束係数 (0.04〜0.30: 小さいほど滑らかに長く減速、大きいほど即座に停止) */
  zoomDamping: number;
  zoomSpeed: number;
  invertZoom: boolean;
  zoomToCursor: boolean;
  rotateSpeed: number;
  panSpeed: number;
  defaultNavMode: "pan" | "orbit";
  highDpi: boolean;
  viewportBg: ViewportBgTheme;

  // トレース再生・シークバー
  smoothSeekBar: boolean;

  // NC エディタ・ファイル
  editorWordWrap: boolean;
  editorFollowTrace: boolean;
  defaultEncoding: "UTF-8" | "Shift-JIS";
  defaultWatchExternal: boolean;

  // 一般・システム・拡張機能
  autoCheckUpdate: boolean;
  extCsawEnabled: boolean;
}

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  enableCameraInertia: true,
  cameraDamping: 0.1,
  enableZoomInertia: true,
  zoomDamping: 0.12,
  zoomSpeed: 1.15,
  invertZoom: false,
  zoomToCursor: true,
  rotateSpeed: 0.85,
  panSpeed: 1.0,
  defaultNavMode: "pan",
  highDpi: true,
  viewportBg: "dark_slate",

  smoothSeekBar: true,

  editorWordWrap: false,
  editorFollowTrace: true,
  defaultEncoding: "UTF-8",
  defaultWatchExternal: true,

  autoCheckUpdate: true,
  extCsawEnabled: true,
};

export interface ViewportBgPreset {
  id: ViewportBgTheme;
  label: string;
  description: string;
  backgroundColor: string;
  backgroundImage: string;
  swatch: string;
}

export const VIEWPORT_BG_PRESETS: ReadonlyArray<ViewportBgPreset> = [
  {
    id: "dark_slate",
    label: "ダークスレート (標準)",
    description: "工具色の視認性と目の疲れにくさを両立",
    backgroundColor: "#141519",
    backgroundImage:
      "radial-gradient(circle at 22% 18%, rgba(56, 189, 248, 0.09), transparent 46%), radial-gradient(circle at 82% 80%, rgba(14, 165, 233, 0.065), transparent 44%)",
    swatch: "linear-gradient(135deg, #1b2230 0%, #141519 100%)",
  },
  {
    id: "deep_navy",
    label: "ディープネイビー",
    description: "CAMソフト風の落ち着いた濃紺グラデーション",
    backgroundColor: "#0c1222",
    backgroundImage:
      "radial-gradient(circle at 25% 15%, rgba(59, 130, 246, 0.16), transparent 50%), radial-gradient(circle at 80% 85%, rgba(14, 116, 144, 0.12), transparent 50%)",
    swatch: "linear-gradient(135deg, #172554 0%, #0c1222 100%)",
  },
  {
    id: "pitch_black",
    label: "ピッチブラック",
    description: "高コントラスト・有機ELや暗い現場向け",
    backgroundColor: "#08090c",
    backgroundImage: "none",
    swatch: "linear-gradient(135deg, #111318 0%, #050608 100%)",
  },
  {
    id: "cad_gray",
    label: "CAD グレー",
    description: "明るい工場照明下でも見やすい中間ダークグレー",
    backgroundColor: "#23262e",
    backgroundImage:
      "radial-gradient(circle at 50% 25%, rgba(148, 163, 184, 0.12), transparent 60%)",
    swatch: "linear-gradient(135deg, #333844 0%, #23262e 100%)",
  },
];

export function getViewportBgPreset(theme: ViewportBgTheme): ViewportBgPreset {
  return VIEWPORT_BG_PRESETS.find((p) => p.id === theme) ?? VIEWPORT_BG_PRESETS[0];
}

export interface ViewportFeelPreset {
  id: "cad_direct" | "balanced" | "cinematic";
  label: string;
  subtitle: string;
  patch: Partial<AppPreferences>;
}

export const VIEWPORT_FEEL_PRESETS: ReadonlyArray<ViewportFeelPreset> = [
  {
    id: "cad_direct",
    label: "ダイレクト (CAD風)",
    subtitle: "慣性なし・ピタッと即停止",
    patch: {
      enableCameraInertia: false,
      cameraDamping: 0.22,
      enableZoomInertia: false,
      zoomDamping: 0.24,
      zoomSpeed: 1.2,
      rotateSpeed: 0.9,
      panSpeed: 1.0,
    },
  },
  {
    id: "balanced",
    label: "バランス標準",
    subtitle: "程よい慣性・軽快な操作感",
    patch: {
      enableCameraInertia: true,
      cameraDamping: 0.1,
      enableZoomInertia: true,
      zoomDamping: 0.12,
      zoomSpeed: 1.15,
      rotateSpeed: 0.85,
      panSpeed: 1.0,
    },
  },
  {
    id: "cinematic",
    label: "なめらか (慣性強め)",
    subtitle: "しっとり減速・滑らかズーム",
    patch: {
      enableCameraInertia: true,
      cameraDamping: 0.05,
      enableZoomInertia: true,
      zoomDamping: 0.06,
      zoomSpeed: 1.05,
      rotateSpeed: 0.75,
      panSpeed: 0.95,
    },
  },
];

export type ViewportBgTheme = "dark_slate" | "deep_navy" | "pitch_black" | "cad_gray";

export type DefaultViewAngle =
  | "iso"
  | "top"
  | "bottom"
  | "front"
  | "back"
  | "right"
  | "left";

export const DEFAULT_VIEW_ANGLE_OPTIONS: ReadonlyArray<{
  value: DefaultViewAngle;
  shortLabel: string;
  label: string;
}> = [
  { value: "iso", shortLabel: "ISO 3D", label: "ISO 等角 (3D)" },
  { value: "top", shortLabel: "XY 上面", label: "XY 上面 (+Z)" },
  { value: "bottom", shortLabel: "XY 下面", label: "XY 下面 (-Z)" },
  { value: "front", shortLabel: "XZ 正面", label: "XZ 正面 (-Y)" },
  { value: "back", shortLabel: "XZ 背面", label: "XZ 背面 (+Y)" },
  { value: "right", shortLabel: "YZ 右側面", label: "YZ 右側面 (+X)" },
  { value: "left", shortLabel: "YZ 左側面", label: "YZ 左側面 (-X)" },
] as const;

export function isValidDefaultViewAngle(v: unknown): v is DefaultViewAngle {
  return (
    v === "iso" ||
    v === "top" ||
    v === "bottom" ||
    v === "front" ||
    v === "back" ||
    v === "right" ||
    v === "left"
  );
}

export const FUNCTION_KEYS = [
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
] as const;

export type FunctionKey = (typeof FUNCTION_KEYS)[number];

export type FunctionKeyAction =
  | "none"
  | "open_help"
  | "open_settings"
  | "open_file"
  | "save_file"
  | "new_file"
  | "camera_fit"
  | "camera_iso"
  | "camera_top"
  | "camera_front"
  | "camera_right"
  | "reset_views"
  | "toggle_play"
  | "rewind_sim"
  | "toggle_measure"
  | "toggle_tool_width"
  | "toggle_rapid"
  | "toggle_trace_clip"
  | "toggle_editor"
  | "toggle_sidebar"
  | "toggle_bottom"
  | "toggle_maximize_viewport"
  | "open_csaw";

export type FunctionKeyMap = Record<FunctionKey, FunctionKeyAction>;

export const FUNCTION_KEY_ACTION_OPTIONS: ReadonlyArray<{
  value: FunctionKeyAction;
  label: string;
  group: string;
}> = [
  { value: "none", label: "（割り当てなし）", group: "なし" },
  { value: "open_help", label: "ショートカット & ヘルプを開く", group: "一般" },
  { value: "open_settings", label: "環境設定を開く", group: "一般" },
  { value: "open_file", label: "NC ファイルを開く", group: "ファイル" },
  { value: "save_file", label: "上書き保存", group: "ファイル" },
  { value: "new_file", label: "新規 NC 作成", group: "ファイル" },
  { value: "camera_fit", label: "3Dビュー 全体表示 (フィット)", group: "3D視点" },
  { value: "camera_top", label: "平面図 (XY) へ切替", group: "3D視点" },
  { value: "camera_front", label: "正面図 (XZ) へ切替", group: "3D視点" },
  { value: "camera_right", label: "右側面図 (YZ) へ切替", group: "3D視点" },
  { value: "camera_iso", label: "等角図 (ISO) へ切替", group: "3D視点" },
  { value: "reset_views", label: "全ビュー角度を初期位置へリセット", group: "3D視点" },
  { value: "toggle_play", label: "トレース再生 / 一時停止", group: "シミュレーション" },
  { value: "rewind_sim", label: "トレースを全景 (0) へ戻す", group: "シミュレーション" },
  { value: "toggle_measure", label: "連続チェーン計測 ON / OFF", group: "検証ツール" },
  { value: "toggle_tool_width", label: "工具径輪郭 (工具幅) 表示 ON / OFF", group: "検証ツール" },
  { value: "toggle_rapid", label: "早送り (G00) 表示 ON / OFF", group: "検証ツール" },
  { value: "toggle_trace_clip", label: "軌跡クリップ (未来パス非表示) 切替", group: "検証ツール" },
  { value: "toggle_editor", label: "NC エディタ表示切替", group: "画面レイアウト" },
  { value: "toggle_sidebar", label: "左サイドバー表示切替", group: "画面レイアウト" },
  { value: "toggle_bottom", label: "下部パネル表示切替", group: "画面レイアウト" },
  { value: "toggle_maximize_viewport", label: "3Dビュー全画面表示切替", group: "画面レイアウト" },
  { value: "open_csaw", label: "C-SAW Gコード生成 (拡張機能) を開く", group: "拡張機能" },
];

export const DEFAULT_FUNCTION_KEY_MAP: FunctionKeyMap = {
  F1: "open_help",
  F2: "camera_fit",
  F3: "camera_top",
  F4: "camera_iso",
  F5: "toggle_play",
  F6: "rewind_sim",
  F7: "toggle_measure",
  F8: "toggle_tool_width",
  F9: "toggle_rapid",
  F10: "toggle_editor",
  F11: "toggle_maximize_viewport",
  F12: "open_csaw",
};

export function isValidFunctionKeyAction(v: unknown): v is FunctionKeyAction {
  return (
    typeof v === "string" && FUNCTION_KEY_ACTION_OPTIONS.some((opt) => opt.value === v)
  );
}

export function getFunctionKeyActionLabel(action: FunctionKeyAction): string {
  return FUNCTION_KEY_ACTION_OPTIONS.find((opt) => opt.value === action)?.label ?? action;
}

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
  /** ビューリセット時の既定視点（メイン / サブ1〜3） */
  defaultMainView: DefaultViewAngle;
  defaultSub1View: DefaultViewAngle;
  defaultSub2View: DefaultViewAngle;
  defaultSub3View: DefaultViewAngle;

  // トレース再生・シークバー
  smoothSeekBar: boolean;

  // NC エディタ・ファイル
  editorWordWrap: boolean;
  editorFollowTrace: boolean;
  /** エディタの行クリックと 3D ビューのシークバーを連動リンクする */
  editorLinkSeekBar: boolean;
  defaultEncoding: "UTF-8" | "Shift-JIS";
  defaultWatchExternal: boolean;

  // 一般・システム・拡張機能
  autoCheckUpdate: boolean;
  singleInstance: boolean;
  extCsawEnabled: boolean;
  functionKeys: FunctionKeyMap;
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
  defaultMainView: "iso",
  defaultSub1View: "top",
  defaultSub2View: "front",
  defaultSub3View: "right",

  smoothSeekBar: true,

  editorWordWrap: false,
  editorFollowTrace: true,
  editorLinkSeekBar: true,
  defaultEncoding: "UTF-8",
  defaultWatchExternal: true,

  autoCheckUpdate: true,
  singleInstance: true,
  extCsawEnabled: true,
  functionKeys: { ...DEFAULT_FUNCTION_KEY_MAP },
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

import type { SimReplaceRule } from "./nc";

export type UiThemeMode = "dark" | "light" | "system";

export type ViewportBgTheme =
  | "dark_slate"
  | "deep_navy"
  | "pitch_black"
  | "cad_gray"
  | "light_cad";

/** タイトルバー右上のクイック操作ウィジェット表示設定 */
export interface TopBarRightWidgets {
  /** 外部ファイル変更の自動監視トグル */
  showWatchExternal: boolean;
  /** 置換バッチ クイック一発実行ドロップダウン */
  showReplaceQuick: boolean;
  /** 定型文 クイック挿入ドロップダウン */
  showSnippetQuick: boolean;
  /** マシンプロファイル クイック切替ドロップダウン */
  showMachineSelector: boolean;
  /** 画面レイアウト3連トグル（サイドバー / エディタ / 下部パネル） */
  showLayoutToggles: boolean;
}

export const DEFAULT_TOP_BAR_WIDGETS: TopBarRightWidgets = {
  showWatchExternal: true,
  showReplaceQuick: true,
  showSnippetQuick: true,
  showMachineSelector: true,
  showLayoutToggles: true,
};

export const TOP_BAR_WIDGET_ITEMS: ReadonlyArray<{
  key: keyof TopBarRightWidgets;
  label: string;
  description: string;
}> = [
  {
    key: "showWatchExternal",
    label: "外部変更の自動監視トグル",
    description: "外部エディタや CAM で保存された際の自動リロード ON/OFF ボタン",
  },
  {
    key: "showReplaceQuick",
    label: "置換（クイック一発実行）",
    description: "登録済みの置換ルールセットを最短クリックで実行するドロップダウン",
  },
  {
    key: "showSnippetQuick",
    label: "定型文（クイック挿入）",
    description: "登録済みの定型文（スニペット）を最短クリックでカーソルへ挿入するドロップダウン",
  },
  {
    key: "showMachineSelector",
    label: "マシン切替セレクタ",
    description: "使用マシン（工具マガジン・早送り・ATC）を切り替えるドロップダウン",
  },
  {
    key: "showLayoutToggles",
    label: "パネルレイアウト 3連ボタン",
    description: "左サイドバー・NCエディタ・下部パネルの表示切替ボタン",
  },
];

/** エディタ既定のフォールバック等幅フォントスタック */
export const DEFAULT_EDITOR_FONT_STACK =
  '"JetBrains Mono", "SF Mono", Menlo, Consolas, "Courier New", monospace';

export interface EditorFontPreset {
  id: string;
  label: string;
  /** 保存値（空文字はシステム標準等幅スタック） */
  value: string;
  hint: string;
}

export const EDITOR_FONT_PRESETS: ReadonlyArray<EditorFontPreset> = [
  {
    id: "system_mono",
    label: "システム標準等幅 (既定)",
    value: "",
    hint: "JetBrains Mono / SF Mono / Menlo / Consolas",
  },
  {
    id: "sf_mono",
    label: "SF Mono (macOS モダン等幅)",
    value: '"SF Mono", ui-monospace, Menlo, monospace',
    hint: "Apple 標準のシャープな等幅フォント",
  },
  {
    id: "menlo",
    label: "Menlo (macOS 定番等幅)",
    value: 'Menlo, Consolas, monospace',
    hint: "記号・括弧がはっきり見える定番等幅",
  },
  {
    id: "monaco",
    label: "Monaco (macOS クラシック等幅)",
    value: 'Monaco, Consolas, monospace',
    hint: "0 の斜線が見分けやすいクラシック等幅",
  },
  {
    id: "courier_new",
    label: "Courier New (タイプライター等幅)",
    value: '"Courier New", Courier, monospace',
    hint: "セリフ付きで文字の識別性が高い等幅",
  },
  {
    id: "biz_ud_gothic",
    label: "BIZ UDゴシック (現場・0/O判別◎)",
    value: '"BIZ UDGothic", "BIZ UDゴシック", "Hiragino Kaku Gothic ProN", Consolas, monospace',
    hint: "数字の 0 と英字 O が見分けやすい UD フォント",
  },
  {
    id: "consolas",
    label: "Consolas (Windows 標準等幅)",
    value: 'Consolas, "Cascadia Mono", Menlo, monospace',
    hint: "Windows 標準の読みやすいプログラミング等幅",
  },
  {
    id: "cascadia_mono",
    label: "Cascadia Mono",
    value: '"Cascadia Mono", Consolas, Menlo, monospace',
    hint: "Windows Terminal 標準のモダン等幅フォント",
  },
  {
    id: "jetbrains_mono",
    label: "JetBrains Mono",
    value: '"JetBrains Mono", "SF Mono", Consolas, monospace',
    hint: "IDE 向けの縦長で見やすい等幅フォント",
  },
  {
    id: "hiragino_sans",
    label: "ヒラギノ角ゴ / 游ゴシック (ゴシック体)",
    value: '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Meiryo", sans-serif',
    hint: "日本語コメントが読みやすいゴシック体",
  },
  {
    id: "ms_gothic",
    label: "MS ゴシック (クラシック現場風)",
    value: '"MS Gothic", "ＭＳ ゴシック", Osaka-Mono, monospace',
    hint: "MIFES や従来の NC エディタに近い定番等幅",
  },
];

/** 保存された editorFontFamily 文字列を CSS font-family 値へ解決する */
export function resolveEditorFontFamily(fontFamily: string | undefined): string {
  const trimmed = (fontFamily ?? "").trim();
  if (!trimmed) return DEFAULT_EDITOR_FONT_STACK;
  if (trimmed.includes(",") || /\bmonospace\b/i.test(trimmed)) {
    return trimmed;
  }
  const quoted = /[\s"]/.test(trimmed)
    ? `"${trimmed.replace(/"/g, "")}"`
    : trimmed;
  return `${quoted}, ${DEFAULT_EDITOR_FONT_STACK}`;
}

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
  | "open_csaw"
  | "open_nc_merge_split";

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
  { value: "open_nc_merge_split", label: "NCファイル結合・分割ツール (拡張機能) を開く", group: "拡張機能" },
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
  editorFontFamily: string;
  editorWordWrap: boolean;
  editorFollowTrace: boolean;
  /** エディタの行クリックと 3D ビューのシークバーを連動リンクする */
  editorLinkSeekBar: boolean;
  defaultEncoding: "UTF-8" | "Shift-JIS";
  defaultWatchExternal: boolean;

  // シミュレーション専用グローバル置換（マシン設定に左右されず常時適用）
  globalSimReplaceRules: SimReplaceRule[];

  // タイトルバー右上の表示項目カスタマイズ
  topBarWidgets: TopBarRightWidgets;

  // 外観・表示倍率・タブ設定
  uiTheme: UiThemeMode;
  /** 3D ビューポートのリキッドグラス透過効果を有効にするか（false でソリッド表示） */
  liquidGlass: boolean;
  /** GUI 全体の拡大率 (0.80 〜 1.50、既定 1.0) */
  uiScale: number;
  /** 複数ファイルタブバーを有効にするか（false でシングルモード） */
  enableTabMode: boolean;
  /** 複数タブを開いている状態でウィンドウを閉じる際に警告を表示するか */
  confirmCloseMultiTabs: boolean;

  // 一般・システム・拡張機能
  autoCheckUpdate: boolean;
  singleInstance: boolean;
  extCsawEnabled: boolean;
  extNcMergeSplitEnabled: boolean;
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

  editorFontFamily: "",
  editorWordWrap: false,
  editorFollowTrace: true,
  editorLinkSeekBar: true,
  defaultEncoding: "Shift-JIS",
  defaultWatchExternal: true,

  globalSimReplaceRules: [],
  topBarWidgets: { ...DEFAULT_TOP_BAR_WIDGETS },

  uiTheme: "dark",
  liquidGlass: true,
  uiScale: 1.0,
  enableTabMode: true,
  confirmCloseMultiTabs: true,

  autoCheckUpdate: true,
  singleInstance: true,
  extCsawEnabled: true,
  extNcMergeSplitEnabled: true,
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
  {
    id: "light_cad",
    label: "ライト CAD (明色)",
    description: "ライトモードや印刷・明るい現場向けの淡いスレート背景",
    backgroundColor: "#e4e9f0",
    backgroundImage:
      "radial-gradient(circle at 50% 20%, rgba(255, 255, 255, 0.72), transparent 65%)",
    swatch: "linear-gradient(135deg, #f8fafc 0%, #cbd5e1 100%)",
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

import React from "react";
import { AlertTriangle, Cpu, FileCode2, Keyboard, Mouse, Scale, X } from "lucide-react";
import pkg from "../../package.json";
import appIconUrl from "../assets/app-icon.png";
import {
  DEFAULT_FUNCTION_KEY_MAP,
  FUNCTION_KEYS,
  type FunctionKeyMap,
  getFunctionKeyActionLabel,
} from "../types/preferences";

interface HelpModalProps {
  mode: "shortcuts" | "about";
  isMac: boolean;
  functionKeys?: FunctionKeyMap;
  onSecretLogoClick?: () => void;
  onClose: () => void;
}

export const HelpModal: React.FC<HelpModalProps> = ({
  mode,
  isMac,
  functionKeys = DEFAULT_FUNCTION_KEY_MAP,
  onSecretLogoClick,
  onClose,
}) => {
  const mod = isMac ? "⌘" : "Ctrl+";

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[#252526] border border-[#3c3c3c] rounded-lg shadow-2xl overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#323233] flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-[#f1f5f9] text-[13px]">
            {mode === "shortcuts" ? (
              <>
                <Keyboard className="w-4 h-4 text-[#38bdf8]" />
                <span>キーボードショートカット &amp; 3Dマウス操作ガイド</span>
              </>
            ) : (
              <>
                <FileCode2 className="w-4 h-4 text-[#38bdf8]" />
                <span>TomboGCoder について</span>
              </>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-[#8e95a2] hover:text-white hover:bg-[#323233]"
            title="閉じる (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === "shortcuts" ? (
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[70vh] overflow-y-auto">
            <section className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9cdcfe] flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5" /> ファイル・編集・表示
              </h3>
              <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md divide-y divide-[#2a2a2c]">
                {(
                  [
                    ["新規NC作成", `${mod}N`],
                    ["NCファイルを開く", `${mod}O`],
                    ["上書き保存", `${mod}S`],
                    ["名前を付けて保存", `${mod}Shift+S`],
                    ["エディタ内検索・置換", `${mod}F`],
                    ["元に戻す / やり直し", `${mod}Z / ${mod}Y`],
                    ["左サイドバー切替", `${mod}B`],
                    ["NCエディタ切替", `${mod}E`],
                    ["下部パネル切替", `${mod}J`],
                    ["環境設定を開く", `${mod},`],
                  ] as const
                ).map(([label, key]) => (
                  <div
                    key={label}
                    className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-[#cbd5e1]">{label}</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[#2d2d30] border border-[#3c3c3c] font-mono text-[10.5px] text-[#e2e8f0]">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <div className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9cdcfe] flex items-center gap-1.5">
                  <Mouse className="w-3.5 h-3.5" /> 3Dビュー操作 (CAD標準)
                </h3>
                <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md divide-y divide-[#2a2a2c]">
                  {(
                    [
                      ["拡大・縮小 (カーソル基準)", "ホイール上下"],
                      ["画面の平行移動 (パン)", "左 / 中ドラッグ"],
                      ["3D回転 (オービット)", "右 / Shift+中ドラッグ"],
                      ["全体表示へフィット", "中ダブルクリック / F"],
                      ["連続チェーン計測 ON/OFF", "M (Backspaceで1点戻す / Esc終了)"],
                      ["窓ズーム (範囲拡大)", "ビュー左上 窓ボタン"],
                    ] as const
                  ).map(([label, key]) => (
                    <div
                      key={label}
                      className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                    >
                      <span className="text-[#cbd5e1]">{label}</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-[#2d2d30] border border-[#3c3c3c] font-mono text-[10.5px] text-[#e2e8f0]">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9cdcfe]">
                  シミュレーション再生
                </h3>
                <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md divide-y divide-[#2a2a2c]">
                  {(
                    [
                      ["再生 / 一時停止", "Space"],
                      ["次のブロックへコマ送り", "→"],
                      ["前のブロックへコマ戻し", "←"],
                    ] as const
                  ).map(([label, key]) => (
                    <div
                      key={label}
                      className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                    >
                      <span className="text-[#cbd5e1]">{label}</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-[#2d2d30] border border-[#3c3c3c] font-mono text-[10.5px] text-[#e2e8f0]">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* ファンクションキー (F1〜F12) 現在の割り当て一覧 */}
            <section className="md:col-span-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9cdcfe] flex items-center gap-1.5">
                  <Keyboard className="w-3.5 h-3.5" /> ファンクションキー割り当て (環境設定から変更可)
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5">
                {FUNCTION_KEYS.map((fk) => {
                  const action = functionKeys[fk];
                  const isNone = action === "none";
                  return (
                    <div
                      key={fk}
                      className={`px-2 py-1.5 rounded-md bg-[#1e1e1e] border border-[#2f2f32] flex items-center gap-2 min-w-0 ${
                        isNone ? "opacity-50" : ""
                      }`}
                    >
                      <kbd className="px-1.5 py-0.5 rounded bg-[#2d2d30] border border-[#3c3c3c] font-mono text-[10.5px] font-semibold text-[#7dd3fc] shrink-0 w-9 text-center">
                        {fk}
                      </kbd>
                      <span className="text-[11px] text-[#cbd5e1] truncate">
                        {getFunctionKeyActionLabel(action)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        ) : (
          <div className="p-5 space-y-3.5 text-[#cbd5e1] max-h-[72vh] overflow-y-auto">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onSecretLogoClick}
                className="w-12 h-12 rounded-xl overflow-hidden ring-1 ring-[#38bdf8]/40 shadow-[0_4px_16px_rgba(56,189,248,0.18)] hover:brightness-110 transition-all shrink-0 cursor-pointer"
                title="TomboGCoder"
              >
                <img
                  src={appIconUrl}
                  alt="TomboGCoder"
                  className="w-full h-full object-cover pointer-events-none select-none"
                  draggable={false}
                />
              </button>
              <div>
                <div className="text-base font-bold text-white tracking-tight">TomboGCoder</div>
                <div className="text-[11.5px] text-[#94a3b8]">
                  Version {pkg.version} — FANUC 3軸マシニングセンタ向け NCビューア &amp; 事前検証ツール
                </div>
              </div>
            </div>

            <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md p-3 space-y-2 text-[11.5px]">
              <div className="font-semibold text-[#9cdcfe] flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5" /> 主な対応仕様
              </div>
              <ul className="list-disc list-inside space-y-1 text-[#cbd5e1]">
                <li>
                  FANUC 3軸 Gコード（G00/G01/G02/G03、平面選択 G17/18/19、G52/G54〜G59、G90/G91）
                </li>
                <li>固定サイクル展開（G73/G81/G82/G83/G84/G85/G86、G98/G99、K0対応）</li>
                <li>工具径補正シミュレーション（G40/G41/G42・内R不足/干渉エラー自動検出）</li>
                <li>
                  カスタムマクロB（変数・演算式・IF/GOTO/WHILE・G65引数展開）および M98/M99・複数O番号DNC
                </li>
                <li>
                  マシンプロファイル統合管理（早送り・ATC・T工具マガジン・D径補正・JSON入出力）
                </li>
                <li>Shift-JIS / UTF-8 自動判別＆元文字コード維持保存・D&amp;Dコード挿入</li>
              </ul>
            </div>

            {/* 安全・免責事項 */}
            <div className="bg-[#2c2115]/60 border border-[#f59e0b]/35 rounded-md p-3 space-y-1.5 text-[11px]">
              <div className="font-semibold text-[#fbbf24] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> 安全・免責事項
              </div>
              <p className="text-[#e2d5c3] leading-relaxed">
                本ソフトウェアは NC プログラムの事前確認・可視化を支援するための補助ツールであり、実機 CNC 制御装置のすべてのオプション機能・治具やホルダとの干渉・加工結果を保証するものではありません。実加工前には必ず実機でのドライランやシングルブロック確認を行ってください。本ソフトウェアの利用により生じたいかなる損害についても、開発者は責任を負いかねます。
              </p>
            </div>

            {/* OSS ライセンス & 商標表記 */}
            <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md p-3 space-y-2 text-[11px]">
              <div className="font-semibold text-[#9cdcfe] flex items-center gap-1.5">
                <Scale className="w-3.5 h-3.5 shrink-0" /> オープンソースライセンス &amp; 商標表記
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[10.5px] text-[#94a3b8]">
                <div>Tauri v2 — MIT / Apache-2.0</div>
                <div>React 19 — MIT</div>
                <div>Three.js — MIT</div>
                <div>CodeMirror 6 — MIT</div>
                <div>Tailwind CSS — MIT</div>
                <div>Lucide Icons — ISC</div>
                <div>Serde / serde_json — MIT / Apache-2.0</div>
                <div>encoding_rs — Apache-2.0 / MIT</div>
              </div>
              <p className="text-[10.5px] text-[#858585] leading-relaxed pt-1 border-t border-[#2b2b2e]">
                ※ 本ソフトウェア内に記載されている会社名・製品名・規格名（FANUC、MIFES 等）は、各社の商標または登録商標です。
              </p>
            </div>
          </div>
        )}

        <div className="px-5 py-3 bg-[#1e1e1e] border-t border-[#323233] flex justify-end">
          <button
            onClick={onClose}
            className="min-w-[100px] px-5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0ea5e9] text-[12.5px] text-white font-semibold shadow-sm transition-colors"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};

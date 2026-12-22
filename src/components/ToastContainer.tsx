import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, X } from "lucide-react";

export type ToastVariant = "success" | "info" | "warning" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  title: string;
  detail?: string;
  variant: ToastVariant;
  durationMs: number;
  action?: ToastAction;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
  /** "viewport": 3Dビュー右下(?)ヘルプボタン左側に静かに表示 / "global": ビュー未表示時の右下フォールバック */
  placement?: "viewport" | "global";
}

/** 通知メッセージ文字列から種別と「見出し / 詳細」を自動解析する */
export function buildToastPayload(
  rawMessage: string,
  explicitVariant?: ToastVariant,
): { title: string; detail?: string; variant: ToastVariant } {
  const variant: ToastVariant =
    explicitVariant ??
    (/エラー|失敗|できません/.test(rawMessage)
      ? "error"
      : /ありません|無効|注意|警告/.test(rawMessage)
        ? "warning"
        : /保存|作成|挿入|追記|書き出し|読み込み|反映|削除|クリア|適用|置換|再装填|結合|分割/.test(
              rawMessage,
            )
          ? "success"
          : "info");

  // `見出し: 詳細` の形式なら自動で分離
  const colonIdx = rawMessage.indexOf(": ");
  if (colonIdx > 0 && colonIdx < rawMessage.length - 2) {
    return {
      title: rawMessage.slice(0, colonIdx).trim(),
      detail: rawMessage.slice(colonIdx + 2).trim(),
      variant,
    };
  }
  return { title: rawMessage, variant };
}

/** AutoCAD コマンドライン風の控えめ通知行（警告・エラー・アクション付きのみ少し視認性を上げる） */
const CommandNoticeLine: React.FC<{
  item: ToastItem;
  onDismiss: (id: number) => void;
}> = ({ item, onDismiss }) => {
  const [exiting, setExiting] = useState(false);
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef<number>(item.durationMs);
  const startedAtRef = useRef<number>(Date.now());
  const timerRef = useRef<number | null>(null);

  const triggerClose = () => {
    if (exiting) return;
    setExiting(true);
    window.setTimeout(() => onDismiss(item.id), 220);
  };

  useEffect(() => {
    if (exiting || paused) return;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      setExiting(true);
      window.setTimeout(() => onDismiss(item.id), 220);
    }, Math.max(120, remainingRef.current));

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [paused, exiting, item.id, onDismiss]);

  const isProminent =
    item.variant === "warning" || item.variant === "error" || Boolean(item.action);

  if (isProminent) {
    const isError = item.variant === "error";
    const isWarn = item.variant === "warning";
    const accentBorder = isError
      ? "rgba(239, 68, 68, 0.58)"
      : isWarn
        ? "rgba(245, 158, 11, 0.55)"
        : "rgba(56, 189, 248, 0.45)";
    const textCls = isError
      ? "text-[#fee2e2]"
      : isWarn
        ? "text-[#fef3c7]"
        : "text-[#e0f2fe]";

    return (
      <div
        role="status"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        style={{ borderColor: accentBorder }}
        className={`liquid-glass-menu pointer-events-auto flex items-center gap-2 max-w-[min(520px,calc(100vw-6rem))] px-2.5 py-1.5 rounded-[8px] select-none text-[11px] leading-snug ${textCls} ${
          exiting ? "cmd-notice-exit" : "cmd-notice-enter"
        }`}
      >
        {isError ? (
          <AlertCircle className="w-3.5 h-3.5 text-[#f87171] shrink-0" />
        ) : isWarn ? (
          <AlertTriangle className="w-3.5 h-3.5 text-[#fbbf24] shrink-0" />
        ) : (
          <span className="font-mono text-[#38bdf8] font-bold shrink-0">&gt;</span>
        )}
        <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-1.5">
          <span className="font-medium break-words">{item.title}</span>
          {item.detail && (
            <span className="font-mono text-[10.5px] opacity-80 break-all">{item.detail}</span>
          )}
        </div>
        {item.action && (
          <button
            type="button"
            onClick={() => {
              item.action?.onClick();
              triggerClose();
            }}
            className="px-2 py-0.5 rounded bg-[#0284c7] hover:bg-[#0ea5e9] text-white text-[10px] font-semibold shrink-0 transition-colors"
          >
            {item.action.label}
          </button>
        )}
        <button
          type="button"
          onClick={triggerClose}
          className="p-0.5 rounded opacity-65 hover:opacity-100 hover:bg-white/10 transition-colors shrink-0"
          title="閉じる"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  }

  // 通常通知（info / success）：シャープ・リキッドグラス仕様の控えめ1行コマンド通知
  const promptColor = item.variant === "success" ? "text-[#4ade80]" : "text-[#38bdf8]";
  return (
    <div
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onClick={triggerClose}
      title="クリックで非表示"
      className={`liquid-glass pointer-events-auto group flex items-center gap-1.5 max-w-[min(520px,calc(100vw-6rem))] px-2.5 py-1 rounded-[7px] select-none cursor-pointer font-mono text-[10.5px] text-[#cbd5e1] hover:text-white transition-colors ${
        exiting ? "cmd-notice-exit" : "cmd-notice-enter"
      }`}
    >
      <span className={`${promptColor} font-bold shrink-0`}>&gt;</span>
      <span className="truncate">
        {item.title}
        {item.detail ? ` : ${item.detail}` : ""}
      </span>
      <X className="w-2.5 h-2.5 text-[#64748b] opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
    </div>
  );
};

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
  placement = "global",
}) => {
  if (toasts.length === 0) return null;

  const containerCls =
    placement === "viewport"
      ? "pointer-events-none absolute bottom-[104px] right-[52px] z-20 flex flex-col-reverse items-end gap-1 max-w-[calc(100%-68px)]"
      : "pointer-events-none fixed bottom-8 right-4 z-[60] flex flex-col-reverse items-end gap-1";

  return (
    <div aria-live="polite" className={containerCls}>
      {toasts.map((item) => (
        <CommandNoticeLine key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
};

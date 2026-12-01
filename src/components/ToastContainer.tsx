import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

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
}

const VARIANT_STYLES: Record<
  ToastVariant,
  {
    accentBar: string;
    border: string;
    iconBg: string;
    iconColor: string;
    progressBar: string;
    badgeLabel: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  success: {
    accentBar: "bg-[#22c55e]",
    border: "border-[#22c55e]/35",
    iconBg: "bg-[#14532d]/60 border-[#22c55e]/40",
    iconColor: "text-[#4ade80]",
    progressBar: "bg-gradient-to-r from-[#16a34a] to-[#4ade80]",
    badgeLabel: "完了",
    Icon: CheckCircle2,
  },
  info: {
    accentBar: "bg-[#38bdf8]",
    border: "border-[#38bdf8]/35",
    iconBg: "bg-[#0c4a6e]/60 border-[#38bdf8]/40",
    iconColor: "text-[#38bdf8]",
    progressBar: "bg-gradient-to-r from-[#0284c7] to-[#7dd3fc]",
    badgeLabel: "通知",
    Icon: Info,
  },
  warning: {
    accentBar: "bg-[#f59e0b]",
    border: "border-[#f59e0b]/40",
    iconBg: "bg-[#78350f]/55 border-[#f59e0b]/40",
    iconColor: "text-[#fbbf24]",
    progressBar: "bg-gradient-to-r from-[#d97706] to-[#fde047]",
    badgeLabel: "注意",
    Icon: AlertTriangle,
  },
  error: {
    accentBar: "bg-[#ef4444]",
    border: "border-[#ef4444]/45",
    iconBg: "bg-[#7f1d1d]/60 border-[#ef4444]/45",
    iconColor: "text-[#f87171]",
    progressBar: "bg-gradient-to-r from-[#dc2626] to-[#fca5a5]",
    badgeLabel: "エラー",
    Icon: AlertCircle,
  },
};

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
        : /保存|作成|挿入|追記|書き出し|読み込み|反映|削除|クリア|適用|置換/.test(rawMessage)
          ? "success"
          : "info");

  // `見出し: 詳細` の形式なら自動で2段に分離して視認性を高める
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

const ToastCard: React.FC<{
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
    window.setTimeout(() => onDismiss(item.id), 180);
  };

  useEffect(() => {
    if (exiting || paused) return;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      setExiting(true);
      window.setTimeout(() => onDismiss(item.id), 180);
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

  const style = VARIANT_STYLES[item.variant];
  const Icon = style.Icon;

  return (
    <div
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`pointer-events-auto relative w-[336px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl bg-[#161922]/96 border ${style.border} shadow-[0_14px_36px_rgba(0,0,0,0.55)] backdrop-blur-xl select-none ${
        exiting ? "toast-exit" : "toast-enter"
      }`}
    >
      {/* 左端アクセントバー */}
      <div className={`absolute left-0 top-0 bottom-0 w-[3px] ${style.accentBar}`} />

      <div className="pl-3.5 pr-2.5 py-2.5 flex items-start gap-2.5">
        {/* 種別アイコン */}
        <div
          className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${style.iconBg}`}
        >
          <Icon className={`w-4 h-4 ${style.iconColor}`} />
        </div>

        {/* テキスト本文 */}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-[12px] font-semibold text-[#f1f5f9] leading-snug break-words">
            {item.title}
          </div>
          {item.detail && (
            <div className="text-[11px] font-mono text-[#94a3b8] leading-snug break-all">
              {item.detail}
            </div>
          )}
          {item.action && (
            <div className="pt-1.5">
              <button
                type="button"
                onClick={() => {
                  item.action?.onClick();
                  triggerClose();
                }}
                className="px-2.5 py-1 rounded-md bg-[#0284c7] hover:bg-[#0ea5e9] text-white text-[10.5px] font-semibold transition-colors"
              >
                {item.action.label}
              </button>
            </div>
          )}
        </div>

        {/* 閉じるボタン */}
        <button
          type="button"
          onClick={triggerClose}
          className="p-1 rounded-md text-[#6e7789] hover:text-white hover:bg-[#262b38] transition-colors shrink-0"
          title="通知を閉じる"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* 下部カウントダウンバー（ホバー中は一時停止） */}
      <div className="h-[2px] w-full bg-[#232836] overflow-hidden">
        <div
          className={`h-full w-full origin-left ${style.progressBar} toast-progress`}
          style={{
            animationDuration: `${item.durationMs}ms`,
            animationPlayState: paused ? "paused" : "running",
          }}
        />
      </div>
    </div>
  );
};

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-8 right-4 z-[60] flex flex-col-reverse items-end gap-2"
    >
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
};

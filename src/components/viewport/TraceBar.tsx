import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from "lucide-react";
import {
  type Diagnostic,
  type PathSegment,
  formatDuration,
  getToolColor,
} from "../../types/nc";

interface TraceBarProps {
  segments: PathSegment[];
  breakpoints: number[];
  diagnostics: Diagnostic[];
  totalSteps: number;
  activeSegmentIndex: number;
  currentSegment: PathSegment | null;
  isPlaying: boolean;
  playbackSpeed: number;
  breakReason: string | null;
  barRef?: React.RefObject<HTMLDivElement | null>;
  liveTimeTextRef: React.RefObject<HTMLSpanElement | null>;
  seekFillRef: React.RefObject<HTMLDivElement | null>;
  seekKnobTrackRef: React.RefObject<HTMLDivElement | null>;
  seekScrubRatioRef: React.MutableRefObject<number | null>;
  onSelectSegmentIndex: (idx: number, keepPlaying?: boolean) => void;
  onTogglePlay: () => void;
  onChangePlaybackSpeed: (speed: number) => void;
}

const SPEED_OPTIONS: ReadonlyArray<{ value: number; label: string; hint?: string }> = [
  { value: 0.25, label: "0.25x", hint: "スロー" },
  { value: 0.5, label: "0.5x" },
  { value: 1, label: "1x", hint: "実機速度" },
  { value: 2, label: "2x" },
  { value: 5, label: "5x" },
  { value: 10, label: "10x" },
  { value: 30, label: "30x", hint: "高速" },
  { value: 100, label: "100x", hint: "超高速" },
];

interface ToolSpan {
  toolNumber: number;
  toolName: string;
  startStep: number; // 1-based
  endStep: number; // 1-based inclusive
  color: string;
}

interface TimelineMarker {
  step: number;
  kind: "bp" | "error" | "m00";
  label: string;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  phase: number;
  sway: number;
  color: string;
  kind: "chip" | "powder";
}

/** 四隅の繊細なフロスト結晶ライン＆微細ダスト SVG（Antigravity 風） */
const TraceBarFrostDecor: React.FC = () => (
  <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[17px]">
    {/* 上端のやわらかなフロスト光沢グラデーション */}
    <div
      className="absolute inset-x-0 top-0 h-5"
      style={{
        background:
          "radial-gradient(60% 100% at 50% 0%, rgba(186, 230, 253, 0.14) 0%, transparent 100%)",
      }}
    />
    {/* 左下コーナー：繊細なフロスト結晶 */}
    <svg
      className="tracebar-frost-svg absolute bottom-0 left-0 w-28 h-16"
      viewBox="0 0 112 64"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="tb-frost-bl" cx="0%" cy="100%" r="95%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.95" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g stroke="url(#tb-frost-bl)" strokeLinecap="round">
        <path d="M-2 66 L36 32 M10 66 L54 44 M2 52 L28 18 M20 66 L72 55" strokeWidth="0.8" />
        <path
          d="M14 50 L22 36 M22 44 L36 41 M8 42 L18 33 M32 54 L46 47 M18 58 L30 50 M40 58 L56 52"
          strokeWidth="0.55"
        />
        <path d="M4 34 L12 24 M26 30 L34 22 M44 48 L52 40" strokeWidth="0.45" />
      </g>
      <g fill="url(#tb-frost-bl)">
        <circle cx="8" cy="56" r="1.2" />
        <circle cx="19" cy="48" r="0.9" />
        <circle cx="31" cy="54" r="1.0" />
        <circle cx="44" cy="58" r="0.8" />
        <circle cx="14" cy="36" r="0.7" />
        <circle cx="27" cy="40" r="0.7" />
        <circle cx="56" cy="56" r="0.65" />
        <circle cx="6" cy="44" r="0.8" />
        <circle cx="37" cy="46" r="0.65" />
      </g>
    </svg>

    {/* 右上コーナー：繊細なフロスト結晶 */}
    <svg
      className="tracebar-frost-svg absolute top-0 right-0 w-32 h-16"
      viewBox="0 0 128 64"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="tb-frost-tr" cx="100%" cy="0%" r="95%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.95" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g stroke="url(#tb-frost-tr)" strokeLinecap="round">
        <path d="M130 -2 L82 36 M120 -2 L64 20 M126 12 L94 46 M108 -2 L48 10" strokeWidth="0.85" />
        <path
          d="M112 14 L98 18 M102 22 L90 34 M118 24 L104 34 M90 10 L76 20 M80 14 L68 24 M106 6 L96 14"
          strokeWidth="0.55"
        />
        <path d="M122 30 L110 42 M94 30 L84 40 M72 8 L60 16" strokeWidth="0.45" />
      </g>
      <g fill="url(#tb-frost-tr)">
        <circle cx="118" cy="8" r="1.2" />
        <circle cx="105" cy="15" r="0.95" />
        <circle cx="92" cy="11" r="0.85" />
        <circle cx="112" cy="24" r="0.9" />
        <circle cx="82" cy="22" r="0.75" />
        <circle cx="98" cy="28" r="0.7" />
        <circle cx="70" cy="14" r="0.65" />
        <circle cx="120" cy="36" r="0.7" />
        <circle cx="60" cy="10" r="0.6" />
      </g>
    </svg>
  </div>
);

export const TraceBar: React.FC<TraceBarProps> = ({
  segments,
  breakpoints,
  diagnostics,
  totalSteps,
  activeSegmentIndex,
  currentSegment,
  isPlaying,
  playbackSpeed,
  breakReason,
  barRef,
  liveTimeTextRef,
  seekFillRef,
  seekKnobTrackRef,
  seekScrubRatioRef,
  onSelectSegmentIndex,
  onTogglePlay,
  onChangePlaybackSpeed,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const particleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastHoverRef = useRef<{ step: number; ratio: number } | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoverTrack, setHoverTrack] = useState<{ step: number; ratio: number } | null>(null);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isScrubbingRef = useRef(isScrubbing);
  isScrubbingRef.current = isScrubbing;
  const activeRatioFallbackRef = useRef(0);
  activeRatioFallbackRef.current =
    totalSteps > 0 ? (activeSegmentIndex === 0 ? 1 : activeSegmentIndex / totalSteps) : 0;

  // トレース再生・スクラブ連動パーティクル演出（停止時は完全アイドルで CPU 0%）
  useEffect(() => {
    const canvas = particleCanvasRef.current;
    if (!canvas) return;
    if (!isPlaying && !isScrubbing) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const particles: SparkParticle[] = [];
    const HEADROOM = 52;
    // 粉雪×微細切削粉の繊細なカラーパレット（白・アイスシルバー・淡いスカイ・ほんのりシャンパン）
    const PALETTE_CHIP = ["#ffffff", "#f1f5f9", "#e0f2fe", "#bae6fd", "#fef3c7"];
    const PALETTE_POWDER = ["#ffffff", "#f8fafc", "#e0f2fe", "#cbd5e1"];

    const readPlayheadRatio = (): number => {
      const knobEl = seekKnobTrackRef.current;
      if (knobEl) {
        const m = knobEl.style.transform.match(/translate3d\(([-\d.]+)%/);
        if (m) {
          const pct = parseFloat(m[1]);
          if (Number.isFinite(pct)) return Math.max(0, Math.min(1, pct / 100));
        }
      }
      return activeRatioFallbackRef.current;
    };

    const syncCanvasSize = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) return { w: 0, h: 0 };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w, h };
    };

    let lastTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      const { w, h } = syncCanvasSize();
      if (w > 0 && h > 0) {
        ctx.clearRect(0, 0, w, h);

        const playing = isPlayingRef.current;
        const scrubbing = isScrubbingRef.current;

        if (playing || scrubbing) {
          const trackEl = trackRef.current;
          const canvasRect = canvas.getBoundingClientRect();
          let headX = w * readPlayheadRatio();
          let headY = HEADROOM + 14;
          if (trackEl) {
            const tr = trackEl.getBoundingClientRect();
            const ratio = readPlayheadRatio();
            headX = tr.left - canvasRect.left + tr.width * ratio;
            headY = tr.top - canvasRect.top + tr.height * 0.5;
          }

          // 刃先（プレイヘッド）から細かな切削粉が粉雪のようにふわっと飛び散る
          const spawnCount = playing ? (Math.random() < 0.85 ? 3 : 2) : 2;
          for (let i = 0; i < spawnCount; i++) {
            if (particles.length >= 110) break;
            const spread = -Math.PI * (0.14 + Math.random() * 0.72);
            const speed = (playing ? 18 : 14) + Math.random() * 34;
            particles.push({
              x: headX + (Math.random() - 0.5) * 5,
              y: headY + (Math.random() - 0.5) * 2.5,
              vx: Math.cos(spread) * speed - (playing ? 7 : 0),
              vy: Math.sin(spread) * speed - 6,
              life: 0,
              maxLife: 0.9 + Math.random() * 1.15,
              size: 0.45 + Math.random() * 0.85,
              phase: Math.random() * Math.PI * 2,
              sway: 6 + Math.random() * 14,
              color: PALETTE_CHIP[Math.floor(Math.random() * PALETTE_CHIP.length)],
              kind: "chip",
            });
          }

          // 再生中のみ、バー上空にも極細の粉雪ダストが静かに舞う
          if (playing && Math.random() < 0.45 && particles.length < 110) {
            particles.push({
              x: 20 + Math.random() * Math.max(10, w - 40),
              y: HEADROOM + 2 + Math.random() * 6,
              vx: (Math.random() - 0.5) * 8,
              vy: -(6 + Math.random() * 11),
              life: 0,
              maxLife: 1.4 + Math.random() * 1.3,
              size: 0.45 + Math.random() * 0.75,
              phase: Math.random() * Math.PI * 2,
              sway: 8 + Math.random() * 12,
              color: PALETTE_POWDER[Math.floor(Math.random() * PALETTE_POWDER.length)],
              kind: "powder",
            });
          }
        }

        // 粉雪のように空気抵抗でふわりと減速しながら揺らいで消える物理
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            particles.splice(i, 1);
            continue;
          }
          const t = p.life / p.maxLife;
          if (p.kind === "chip") {
            // 初速で飛び散ったあとすぐ空気抵抗で減速し、粉雪のようにふわりと漂う
            const drag = Math.exp(-2.6 * dt);
            p.vx *= drag;
            p.vy = p.vy * drag + 8.5 * dt;
            p.x += (p.vx + Math.sin(now * 0.0042 + p.phase) * p.sway * t) * dt;
            p.y += p.vy * dt;
          } else {
            p.vx *= Math.exp(-0.9 * dt);
            p.x += (p.vx + Math.sin(now * 0.0028 + p.phase) * p.sway) * dt;
            p.y += p.vy * dt;
          }

          // わずかな瞬き（パウダースノーのきらめき）
          const twinkle = 0.78 + 0.22 * Math.sin(now * 0.012 + p.phase * 3);
          const fade = t < 0.12 ? t / 0.12 : Math.pow(1 - (t - 0.12) / 0.88, 1.55);
          const alpha = Math.max(0, Math.min(1, fade * twinkle * 0.92));

          ctx.globalAlpha = alpha;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(0.35, p.size * (1 - t * 0.25)), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      if (isPlayingRef.current || isScrubbingRef.current || particles.length > 0) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        rafId = 0;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [isPlaying, isScrubbing, seekKnobTrackRef]);

  if (hoverTrack) {
    lastHoverRef.current = hoverTrack;
  }

  useEffect(() => {
    if (!speedMenuOpen) return;
    const close = () => setSpeedMenuOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [speedMenuOpen]);

  // 工具ごとのタイムラインカラー帯と、工具切替ジャンプ位置を事前計算
  const { toolSpans, toolChangeSteps, totalTimeSec } = useMemo(() => {
    const spans: ToolSpan[] = [];
    const changes: number[] = [];
    const n = segments.length;
    if (n === 0) {
      return { toolSpans: spans, toolChangeSteps: changes, totalTimeSec: 0 };
    }

    let curTool = segments[0].toolNumber;
    let curName = segments[0].modalState.toolName;
    let spanStart = 1;

    for (let i = 1; i < n; i++) {
      const seg = segments[i];
      if (seg.toolNumber !== curTool) {
        spans.push({
          toolNumber: curTool,
          toolName: curName,
          startStep: spanStart,
          endStep: i,
          color: curTool > 0 ? getToolColor(curTool) : "#38bdf8",
        });
        curTool = seg.toolNumber;
        curName = seg.modalState.toolName;
        spanStart = i + 1;
        changes.push(spanStart);
      } else if (!curName && seg.modalState.toolName) {
        curName = seg.modalState.toolName;
      }
    }
    spans.push({
      toolNumber: curTool,
      toolName: curName,
      startStep: spanStart,
      endStep: n,
      color: curTool > 0 ? getToolColor(curTool) : "#38bdf8",
    });

    return {
      toolSpans: spans,
      toolChangeSteps: changes,
      totalTimeSec: segments[n - 1].cumulativeTimeSec,
    };
  }, [segments]);

  // ブレイクポイント・エラー・M00 のタイムラインマーカー
  const markers = useMemo<TimelineMarker[]>(() => {
    if (segments.length === 0) return [];
    const bpSet = new Set(breakpoints);
    const errSet = new Set(
      diagnostics.filter((d) => d.severity === "error").map((d) => d.lineNumber),
    );
    const out: TimelineMarker[] = [];
    let lastLine = -1;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.lineNumber === lastLine && !seg.hasM00) continue;
      if (bpSet.has(seg.lineNumber)) {
        out.push({ step: i + 1, kind: "bp", label: `BP 行 ${seg.lineNumber}` });
        lastLine = seg.lineNumber;
      } else if (errSet.has(seg.lineNumber)) {
        out.push({ step: i + 1, kind: "error", label: `エラー 行 ${seg.lineNumber}` });
        lastLine = seg.lineNumber;
      } else if (seg.hasM00) {
        out.push({ step: i + 1, kind: "m00", label: `M00 停止 行 ${seg.lineNumber}` });
        lastLine = seg.lineNumber;
      }
      if (out.length >= 80) break;
    }
    return out;
  }, [segments, breakpoints, diagnostics]);

  const ratioFromClientX = (clientX: number): { ratio: number; step: number } => {
    const el = trackRef.current;
    if (!el || totalSteps === 0) return { ratio: 0, step: 0 };
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const step = Math.round(ratio * totalSteps);
    return { ratio, step };
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (totalSteps === 0 || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const { ratio, step } = ratioFromClientX(e.clientX);
    seekScrubRatioRef.current = ratio;
    setHoverTrack({ ratio, step });
    onSelectSegmentIndex(step, false);
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (totalSteps === 0) return;
    const { ratio, step } = ratioFromClientX(e.clientX);
    setHoverTrack({ ratio, step });
    if (isScrubbing) {
      seekScrubRatioRef.current = ratio;
      onSelectSegmentIndex(step, false);
    }
  };

  const endScrubbing = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isScrubbing) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      seekScrubRatioRef.current = null;
      setIsScrubbing(false);
    }
  };

  const jumpPrevTool = () => {
    if (totalSteps === 0) return;
    const cur = activeSegmentIndex === 0 ? totalSteps + 1 : activeSegmentIndex;
    const prev = [...toolChangeSteps].reverse().find((s) => s < cur);
    onSelectSegmentIndex(prev ?? 1, false);
  };

  const jumpNextTool = () => {
    if (totalSteps === 0) return;
    const cur = activeSegmentIndex;
    const next = toolChangeSteps.find((s) => s > cur);
    onSelectSegmentIndex(next ?? totalSteps, false);
  };

  const isOverview = activeSegmentIndex === 0;
  const displayHover = hoverTrack ?? lastHoverRef.current;
  const hoverSeg =
    displayHover && displayHover.step > 0
      ? segments[Math.min(segments.length - 1, displayHover.step - 1)]
      : null;

  const currentSpeedLabel =
    SPEED_OPTIONS.find((o) => o.value === playbackSpeed)?.label ?? `${playbackSpeed}x`;

  return (
    <div
      ref={barRef}
      data-playing={isPlaying ? "true" : "false"}
      data-break={breakReason ? "true" : "false"}
      className="tracebar-shell absolute bottom-4 left-5 right-5 max-w-[960px] mx-auto z-20 px-5 pt-2.5 pb-3 flex flex-col gap-2 select-none"
    >
      {/* 再生・スクラブ連動 粉雪・微細切削粉パーティクル（バー上空〜トラック上にふわっと舞う） */}
      <canvas
        ref={particleCanvasRef}
        className="pointer-events-none absolute -top-[52px] left-0 right-0 w-full h-[calc(100%+52px)] z-30"
        aria-hidden="true"
      />

      <TraceBarFrostDecor />

      {/* 上段：フル幅カスタム・カラータイムライン */}
      <div className="relative z-10 pt-0.5">
        {/* ホバー時のプレビューツールチップ（フェード＋スライドアニメーション） */}
        {displayHover && totalSteps > 0 && (
          <div
            className={`pointer-events-none absolute bottom-full mb-2 z-30 -translate-x-1/2 bg-[#161820]/96 border border-[#38bdf8]/45 rounded-lg px-2.5 py-1.5 shadow-2xl backdrop-blur-md font-mono text-[10px] whitespace-nowrap max-w-[260px] transition-[opacity,transform] duration-150 ease-out ${
              hoverTrack ? "opacity-100 translate-y-0 scale-100" : "opacity-0 translate-y-1 scale-95"
            }`}
            style={{
              left: `${Math.max(10, Math.min(90, displayHover.ratio * 100))}%`,
            }}
          >
            {displayHover.step === 0 ? (
              <div className="text-[#4ade80] font-semibold">0 — 加工終了後 (全景)</div>
            ) : hoverSeg ? (
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor:
                        hoverSeg.toolNumber > 0 ? getToolColor(hoverSeg.toolNumber) : "#38bdf8",
                    }}
                  />
                  <span className="text-[#fbbf24] font-semibold">
                    T{String(hoverSeg.toolNumber).padStart(2, "0")}
                    {hoverSeg.modalState.toolName ? ` (${hoverSeg.modalState.toolName})` : ""}
                  </span>
                  <span className="text-[#94a3b8]">行 {hoverSeg.lineNumber}</span>
                  <span className="text-[#38bdf8] ml-auto">
                    {formatDuration(hoverSeg.cumulativeTimeSec)}
                  </span>
                </div>
                <div className="text-[#cbd5e1] truncate text-[9.5px] opacity-85">
                  {hoverSeg.rawLine.trim()}
                </div>
              </div>
            ) : null}
          </div>
        )}

        <div
          ref={trackRef}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={endScrubbing}
          onPointerCancel={endScrubbing}
          onPointerLeave={() => {
            if (!isScrubbing) setHoverTrack(null);
          }}
          className={`group relative h-5 flex items-center touch-none ${
            totalSteps > 0 ? "cursor-pointer" : "opacity-40 cursor-default"
          }`}
        >
          {/* ベースレール + 工具別カラー区間 */}
          <div className="relative w-full h-[5px] group-hover:h-[7px] transition-[height] duration-150 ease-out rounded-full bg-[#232733] overflow-hidden">
            {/* 各工具の区間カラー帯（未再生側は落ち着いたトーン） */}
            {totalSteps > 0 &&
              toolSpans.map((sp) => {
                const leftPct = ((sp.startStep - 1) / totalSteps) * 100;
                const widthPct = ((sp.endStep - sp.startStep + 1) / totalSteps) * 100;
                return (
                  <div
                    key={`${sp.toolNumber}-${sp.startStep}`}
                    className="absolute top-0 bottom-0 transition-opacity duration-200"
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      backgroundColor: sp.color,
                      opacity: isOverview ? 0.45 : 0.24,
                    }}
                  />
                );
              })}

            {/* 再生済みハイライトバー（60fps rAF が scaleX / opacity を直接駆動） */}
            <div
              ref={seekFillRef}
              className={`absolute inset-0 origin-left transition-opacity duration-200 will-change-transform ${
                isPlaying
                  ? "bg-gradient-to-r from-[#0284c7] via-[#38bdf8] to-[#fb923c]"
                  : "bg-gradient-to-r from-[#0ea5e9] via-[#38bdf8] to-[#7dd3fc]"
              }`}
            />

            {/* 工具交換の区切りスリット */}
            {totalSteps > 0 &&
              toolChangeSteps.map((step) => (
                <div
                  key={`tc-${step}`}
                  className="absolute top-0 bottom-0 w-[1.5px] bg-[#0f1117]/90"
                  style={{ left: `${((step - 1) / totalSteps) * 100}%` }}
                />
              ))}
          </div>

          {/* ブレイクポイント / エラー / M00 マーカー */}
          {totalSteps > 0 &&
            markers.map((m, idx) => (
              <span
                key={`${m.kind}-${m.step}-${idx}`}
                className={`pointer-events-none absolute top-0.5 w-1.5 h-1.5 -translate-x-1/2 rounded-full ${
                  m.kind === "bp"
                    ? "bg-[#ef4444] shadow-[0_0_6px_rgba(239,68,68,0.85)]"
                    : m.kind === "error"
                      ? "bg-[#f97316]"
                      : "bg-[#facc15]"
                }`}
                style={{ left: `${(m.step / totalSteps) * 100}%` }}
              />
            ))}

          {/* ホバー位置ガイド線 */}
          <div
            className={`pointer-events-none absolute top-1 bottom-1 w-px bg-white/45 transition-opacity duration-150 ${
              hoverTrack && totalSteps > 0 ? "opacity-100" : "opacity-0"
            }`}
            style={{ left: `${(displayHover?.ratio ?? 0) * 100}%` }}
          />

          {/* プレイヘッド（精密ノブ：60fps rAF が translate3d で GPU 合成駆動） */}
          <div
            ref={seekKnobTrackRef}
            className={`pointer-events-none absolute inset-0 will-change-transform transition-opacity duration-150 ${
              totalSteps > 0 ? "opacity-100" : "opacity-0"
            }`}
          >
            {/* 再生中・ブレイク停止中の穏やかなグロウパルス（位置合わせとスケールを分離して中心ズレ防止） */}
            {(isPlaying || Boolean(breakReason)) && !isOverview && (
              <span className="absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center">
                <span
                  className={`w-full h-full rounded-full animate-ping ${
                    breakReason ? "bg-[#ef4444]/45" : "bg-[#fb923c]/40"
                  }`}
                />
              </span>
            )}
            <div
              className={`absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-[transform,background-color,border-color,box-shadow,width,height] duration-150 ease-out ${
                isScrubbing ? "scale-125" : "scale-100 group-hover:scale-115"
              } ${
                isOverview
                  ? "w-2.5 h-2.5 bg-[#4ade80] border-[#0f172a] shadow-[0_0_8px_rgba(74,222,128,0.75)]"
                  : breakReason
                    ? "w-3 h-3 bg-[#ef4444] border-white shadow-[0_0_12px_rgba(239,68,68,0.95)]"
                    : isPlaying
                      ? "w-3 h-3 bg-[#fb923c] border-white shadow-[0_0_12px_rgba(251,146,60,0.95)]"
                      : "w-3 h-3 bg-[#38bdf8] border-white shadow-[0_0_10px_rgba(56,189,248,0.85)]"
              }`}
            />
          </div>
        </div>
      </div>

        {/* 下段：コンパクト・トランスポートコントロール */}
        <div className="relative z-10 flex items-center justify-between gap-3 min-w-0">
        {/* 左：再生・ステップ・工具ジャンプ */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => onSelectSegmentIndex(0, false)}
            disabled={totalSteps === 0}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[#252a36] text-[#94a3b8] hover:text-white disabled:opacity-30 transition-colors"
            title="加工終了後 (全景 0) へ戻す (Esc)"
          >
            <ChevronFirst className="w-3.5 h-3.5" />
          </button>

          {toolChangeSteps.length > 0 && (
            <button
              onClick={jumpPrevTool}
              disabled={totalSteps === 0}
              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[#252a36] text-[#94a3b8] hover:text-[#fbbf24] disabled:opacity-30 transition-colors"
              title="前の工具交換位置へジャンプ"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={() => onSelectSegmentIndex(Math.max(0, activeSegmentIndex - 1), false)}
            disabled={totalSteps === 0 || activeSegmentIndex <= 0}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[#252a36] text-[#cbd5e1] hover:text-white disabled:opacity-30 transition-colors"
            title="1ブロック戻る (←)"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            onClick={onTogglePlay}
            disabled={totalSteps === 0}
            aria-label={isPlaying ? "一時停止" : "再生"}
            className={`mx-1.5 w-8 h-8 rounded-full flex items-center justify-center transition-all duration-150 active:scale-95 ${
              isPlaying
                ? "bg-gradient-to-r from-[#ea580c] to-[#f97316] hover:brightness-110 text-white shadow-[0_2px_14px_rgba(249,115,22,0.48)]"
                : "tracebar-play-btn-idle"
            } disabled:opacity-35`}
            title={isPlaying ? "一時停止 (Space)" : "実時間トレース再生 (Space)"}
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current translate-x-[1px]" />
            )}
          </button>

          <button
            onClick={() =>
              onSelectSegmentIndex(Math.min(totalSteps, activeSegmentIndex + 1), false)
            }
            disabled={totalSteps === 0 || activeSegmentIndex >= totalSteps}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[#252a36] text-[#cbd5e1] hover:text-white disabled:opacity-30 transition-colors"
            title="1ブロック進む (→)"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {toolChangeSteps.length > 0 && (
            <button
              onClick={jumpNextTool}
              disabled={totalSteps === 0}
              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[#252a36] text-[#94a3b8] hover:text-[#fbbf24] disabled:opacity-30 transition-colors"
              title="次の工具交換位置へジャンプ"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={() => onSelectSegmentIndex(totalSteps, false)}
            disabled={totalSteps === 0}
            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[#252a36] text-[#94a3b8] hover:text-white disabled:opacity-30 transition-colors"
            title="最終ブロックへ"
          >
            <ChevronLast className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 中央：ブレイク停止時はインライン BREAK ピル、通常時は現在工具インジケータ */}
        {breakReason ? (
          <div
            className="tracebar-break-pill flex items-center gap-1.5 min-w-0 max-w-[360px] px-2.5 py-0.5 rounded-full text-[10.5px] leading-tight"
            title={`ブレイク停止: ${breakReason}`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#ef4444] shadow-[0_0_6px_rgba(239,68,68,0.9)] animate-pulse shrink-0" />
            <span className="tracebar-break-tag font-mono text-[9.5px] font-bold tracking-wider shrink-0">
              BREAK
            </span>
            <span className="truncate font-medium">{breakReason}</span>
          </div>
        ) : (
          currentSegment && (
            <div className="hidden lg:flex items-center gap-1.5 min-w-0 text-[10.5px] font-mono text-[#94a3b8] px-2">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{
                  backgroundColor:
                    currentSegment.toolNumber > 0
                      ? getToolColor(currentSegment.toolNumber)
                      : "#38bdf8",
                }}
              />
              <span className="text-[#e2e8f0] font-semibold shrink-0">
                T{String(currentSegment.toolNumber).padStart(2, "0")}
              </span>
              {currentSegment.modalState.toolName && (
                <span className="truncate text-[#9cdcfe] max-w-[140px]">
                  {currentSegment.modalState.toolName}
                </span>
              )}
              <span className="text-[#4b5563]">·</span>
              <span className="truncate text-[#6e7681] max-w-[180px]">
                N{currentSegment.lineNumber} {currentSegment.rawLine.trim()}
              </span>
            </div>
          )
        )}

        {/* 右：速度ポップオーバー・ATCスキップ・タイムコード */}
        <div className="flex items-center gap-2 shrink-0">
          {/* カスタム再生速度メニュー */}
          <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
            <button
              onClick={() => setSpeedMenuOpen((v) => !v)}
              className={`h-7 px-2.5 rounded-full border font-mono text-[10.5px] flex items-center gap-1 transition-colors ${
                speedMenuOpen
                  ? "bg-[#0c4a6e]/70 border-[#38bdf8]/70 text-white"
                  : "bg-[#1b1e27] border-[#2e3340] text-[#cbd5e1] hover:border-[#475569] hover:text-white"
              }`}
              title="再生速度を切替 (1x = 実機加工時間)"
            >
              <span>{currentSpeedLabel}</span>
              <ChevronDown
                className={`w-3 h-3 opacity-70 transition-transform duration-150 ${
                  speedMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {speedMenuOpen && (
              <div className="absolute right-0 bottom-full mb-1.5 z-40 w-36 bg-[#1b1e26]/98 border border-[#343946] rounded-lg shadow-2xl py-1 text-[11px] backdrop-blur-md">
                {SPEED_OPTIONS.map((opt) => {
                  const active = opt.value === playbackSpeed;
                  return (
                    <button
                      key={opt.value}
                      onClick={() => {
                        onChangePlaybackSpeed(opt.value);
                        setSpeedMenuOpen(false);
                      }}
                      className={`w-full px-2.5 py-1 flex items-center justify-between font-mono text-[10.5px] transition-colors ${
                        active
                          ? "bg-[#094771]/85 text-white font-semibold"
                          : "text-[#cbd5e1] hover:bg-[#282d3a] hover:text-white"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {opt.hint && (
                        <span className="text-[9.5px] font-sans text-[#7c8594]">{opt.hint}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* ステップ & タイムコード */}
          <div className="flex items-center gap-2 pl-1.5 font-mono text-[10.5px] tabular-nums whitespace-nowrap">
            {isOverview ? (
              <span className="px-1.5 py-0.5 rounded bg-[#14532d]/45 border border-[#22c55e]/45 text-[#86efac] text-[9.5px] font-sans font-medium">
                全景
              </span>
            ) : (
              <span className="text-[#94a3b8]">
                <span className="text-[#e2e8f0]">{activeSegmentIndex}</span>/{totalSteps}
              </span>
            )}
            <span className="text-[#3b4252]">|</span>
            <span className="text-[#cbd5e1]">
              <span ref={liveTimeTextRef} className="text-[#38bdf8] font-semibold">
                {formatDuration(currentSegment?.cumulativeTimeSec ?? 0)}
              </span>
              <span className="text-[#64748b] hidden md:inline">
                {" "}
                / {formatDuration(totalTimeSec)}
              </span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

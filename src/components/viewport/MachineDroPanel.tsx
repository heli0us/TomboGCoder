import React from "react";

export interface DroRefs {
  x: React.RefObject<HTMLSpanElement | null>;
  y: React.RefObject<HTMLSpanElement | null>;
  z: React.RefObject<HTMLSpanElement | null>;
  cRow: React.RefObject<HTMLDivElement | null>;
  c: React.RefObject<HTMLSpanElement | null>;
  feed: React.RefObject<HTMLSpanElement | null>;
  spindle: React.RefObject<HTMLSpanElement | null>;
  tool: React.RefObject<HTMLSpanElement | null>;
  motion: React.RefObject<HTMLSpanElement | null>;
}

interface MachineDroPanelProps {
  visible: boolean;
  droRefs: DroRefs;
}

/** 左下（シークバー直上・左端揃え）：シャープ・リキッドグラス仕様の 60fps ライブ座標 DRO */
export const MachineDroPanel: React.FC<MachineDroPanelProps> = ({ visible, droRefs }) => (
  <div
    className={`liquid-glass pointer-events-auto absolute bottom-[88px] left-3 z-20 w-48 rounded-[9px] px-2.5 py-2 font-mono transition-opacity ${
      visible ? "opacity-100" : "opacity-0 pointer-events-none"
    }`}
  >
    <div className="lg-divider flex items-center justify-between border-b pb-1 mb-1.5 text-[10px]">
      <span className="text-[#94a3b8] tracking-wider font-sans font-semibold">DRO</span>
      <span
        ref={droRefs.motion}
        className="px-1.5 py-0 rounded bg-[#0284c7]/35 border border-[#38bdf8]/40 text-[#bae6fd] text-[10px]"
      >
        G00
      </span>
    </div>

    <div className="space-y-0.5 text-[13px] leading-tight tracking-tight">
      <div className="flex items-center justify-between">
        <span className="text-[#f87171] font-bold">X</span>
        <span ref={droRefs.x} className="text-[#f1f5f9] tabular-nums">
          0.000
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[#4ade80] font-bold">Y</span>
        <span ref={droRefs.y} className="text-[#f1f5f9] tabular-nums">
          0.000
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[#60a5fa] font-bold">Z</span>
        <span ref={droRefs.z} className="text-[#f1f5f9] tabular-nums">
          0.000
        </span>
      </div>
      <div
        ref={droRefs.cRow}
        style={{ display: "none" }}
        className="flex items-center justify-between"
      >
        <span className="text-[#fb923c] font-bold">C</span>
        <span ref={droRefs.c} className="text-[#fed7aa] tabular-nums">
          0.0°
        </span>
      </div>
    </div>

    <div className="lg-divider mt-1.5 pt-1 border-t flex items-center justify-between text-[10.5px] text-[#cbd5e1]">
      <span ref={droRefs.tool} className="text-[#fbbf24] font-semibold">
        T00
      </span>
      <span ref={droRefs.feed}>F0</span>
      <span ref={droRefs.spindle}>S0</span>
    </div>
  </div>
);

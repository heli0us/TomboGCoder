import React, { useEffect, useRef } from "react";
import type { CsawPieceRect, CsawSimSegment } from "./csawEngine";
import type { CsawEditableSimSegment } from "./csawAnalyzer";

interface CsawBoardCanvasProps {
  segments: Array<CsawSimSegment | CsawEditableSimSegment>;
  pieces: CsawPieceRect[];
  stockX: number;
  stockY: number;
  selectedCutId?: string | null;
  onSelectCutId?: (cutId: string | null) => void;
  heightClass?: string;
}

interface ScreenCutHit {
  cutId: string;
  sx1: number;
  sy1: number;
  sx2: number;
  sy2: number;
}

function pointToSegDist2D(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

/** 原板・異形ピース寸法ラベル・カット線（クリック選択対応）を描画する 2D 対話ボード */
export const CsawBoardCanvas: React.FC<CsawBoardCanvasProps> = ({
  segments,
  pieces,
  stockX,
  stockY,
  selectedCutId = null,
  onSelectCutId,
  heightClass = "h-[175px]",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitListRef = useRef<ScreenCutHit[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 360;
    const cssH = canvas.clientHeight || 180;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = "#080a0f";
    ctx.fillRect(0, 0, cssW, cssH);

    const safeStockX = Math.max(1, stockX || 900);
    const safeStockY = Math.max(1, stockY || 600);

    let minX = 0;
    let maxX = safeStockX;
    let minY = 0;
    let maxY = safeStockY;
    for (const p of pieces) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x + p.width);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y + p.height);
    }
    for (const s of segments) {
      minX = Math.min(minX, s.x1, s.x2);
      maxX = Math.max(maxX, s.x1, s.x2);
      minY = Math.min(minY, s.y1, s.y2);
      maxY = Math.max(maxY, s.y1, s.y2);
    }

    const spanW = Math.max(1, maxX - minX);
    const spanH = Math.max(1, maxY - minY);
    const pad = 24;
    const drawW = Math.max(10, cssW - pad * 2);
    const drawH = Math.max(10, cssH - pad * 2);
    const scale = Math.min(drawW / spanW, drawH / spanH);

    const offsetX = pad + (drawW - spanW * scale) * 0.5 - minX * scale;
    const offsetY = pad + (drawH - spanH * scale) * 0.5 - minY * scale;

    const tx = (x: number) => offsetX + x * scale;
    const ty = (y: number) => cssH - (offsetY + y * scale);

    // 1. 100mm グリッド
    ctx.strokeStyle = "rgba(255,255,255,0.045)";
    ctx.lineWidth = 1;
    const gxStart = Math.floor(minX / 100) * 100;
    const gyStart = Math.floor(minY / 100) * 100;
    ctx.beginPath();
    for (let x = gxStart; x <= maxX; x += 100) {
      const sx = tx(x);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, cssH);
    }
    for (let y = gyStart; y <= maxY; y += 100) {
      const sy = ty(y);
      ctx.moveTo(0, sy);
      ctx.lineTo(cssW, sy);
    }
    ctx.stroke();

    // 2. 原板（ストック）外形枠
    const stLeft = tx(0);
    const stTop = ty(safeStockY);
    const stW = safeStockX * scale;
    const stH = safeStockY * scale;
    const hasOverflow = pieces.some(
      (p) => p.x + p.width > safeStockX + 0.5 || p.y + p.height > safeStockY + 0.5,
    );
    ctx.save();
    ctx.fillStyle = "rgba(251, 146, 60, 0.045)";
    ctx.fillRect(stLeft, stTop, stW, stH);
    ctx.strokeStyle = hasOverflow ? "rgba(248, 113, 113, 0.85)" : "rgba(251, 146, 60, 0.52)";
    ctx.lineWidth = hasOverflow ? 1.6 : 1.2;
    ctx.strokeRect(stLeft, stTop, stW, stH);
    ctx.fillStyle = hasOverflow ? "rgba(252, 165, 165, 0.9)" : "rgba(251, 146, 60, 0.78)";
    ctx.font = "600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(
      `STOCK: ${safeStockX} x ${safeStockY}${hasOverflow ? " (原板超過!)" : ""}`,
      stLeft + 4,
      Math.max(12, stTop - 4),
    );
    ctx.restore();

    // 3. 各製品ピース仕上がり枠＋寸法ラベル（異形サイズ対応）
    for (const p of pieces) {
      const pLeft = tx(p.x);
      const pTop = ty(p.y + p.height);
      const pW = p.width * scale;
      const pH = p.height * scale;
      const outOfStock = p.x + p.width > safeStockX + 0.5 || p.y + p.height > safeStockY + 0.5;
      ctx.save();
      ctx.fillStyle = outOfStock ? "rgba(239, 68, 68, 0.14)" : "rgba(56, 189, 248, 0.08)";
      ctx.fillRect(pLeft, pTop, pW, pH);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = outOfStock ? "rgba(248, 113, 113, 0.85)" : "rgba(226, 232, 240, 0.58)";
      ctx.lineWidth = 1;
      ctx.strokeRect(pLeft, pTop, pW, pH);
      ctx.setLineDash([]);
      if (pW >= 34 && pH >= 16) {
        const wStr = Number.isInteger(p.width) ? String(p.width) : p.width.toFixed(1);
        const hStr = Number.isInteger(p.height) ? String(p.height) : p.height.toFixed(1);
        const label = `${wStr}×${hStr}`;
        ctx.fillStyle = outOfStock ? "#fecaca" : "#e2e8f0";
        ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, pLeft + pW * 0.5, pTop + pH * 0.5);
      }
      ctx.restore();
    }

    // 4. 早送り移動線（赤破線）
    for (const seg of segments) {
      if (seg.isCut) continue;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "rgba(248, 113, 113, 0.38)";
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(tx(seg.x1), ty(seg.y1));
      ctx.lineTo(tx(seg.x2), ty(seg.y2));
      ctx.stroke();
      ctx.restore();
    }

    // 5. 切断線（シアン実線、選択中カットはオレンジ〜イエロー強調＋進行矢印）
    const hits: ScreenCutHit[] = [];
    for (const seg of segments) {
      if (!seg.isCut) continue;
      const sx1 = tx(seg.x1);
      const sy1 = ty(seg.y1);
      const sx2 = tx(seg.x2);
      const sy2 = ty(seg.y2);
      const cutId = "cutId" in seg ? seg.cutId : null;
      const isSelected = Boolean(cutId && selectedCutId && cutId === selectedCutId);
      if (cutId) {
        hits.push({ cutId, sx1, sy1, sx2, sy2 });
      }

      ctx.save();
      ctx.strokeStyle = isSelected ? "#facc15" : "#38bdf8";
      ctx.lineWidth = isSelected ? 3.6 : 2.3;
      ctx.shadowColor = isSelected ? "rgba(250, 204, 21, 0.85)" : "rgba(56, 189, 248, 0.65)";
      ctx.shadowBlur = isSelected ? 10 : 6;
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
      ctx.stroke();

      // 選択中のカット線には始点ドットと進行方向矢印を描画
      if (isSelected) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#4ade80";
        ctx.beginPath();
        ctx.arc(sx1, sy1, 3.8, 0, Math.PI * 2);
        ctx.fill();

        const ang = Math.atan2(sy2 - sy1, sx2 - sx1);
        const mx = (sx1 + sx2) * 0.5;
        const my = (sy1 + sy2) * 0.5;
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.moveTo(mx + Math.cos(ang) * 6, my + Math.sin(ang) * 6);
        ctx.lineTo(mx + Math.cos(ang + 2.5) * 5, my + Math.sin(ang + 2.5) * 5);
        ctx.lineTo(mx + Math.cos(ang - 2.5) * 5, my + Math.sin(ang - 2.5) * 5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    hitListRef.current = hits;

    // 6. 最終位置マーカー
    if (segments.length > 0) {
      const last = segments[segments.length - 1];
      ctx.save();
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.arc(tx(last.x2), ty(last.y2), 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }, [segments, pieces, stockX, stockY, selectedCutId]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSelectCutId || hitListRef.current.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    let bestId: string | null = null;
    let bestDist = 11;
    for (const h of hitListRef.current) {
      const d = pointToSegDist2D(mx, my, h.sx1, h.sy1, h.sx2, h.sy2);
      if (d < bestDist) {
        bestDist = d;
        bestId = h.cutId;
      }
    }
    onSelectCutId(bestId);
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      className={`w-full ${heightClass} block ${onSelectCutId ? "cursor-pointer" : ""}`}
      title={onSelectCutId ? "カット線をクリックして選択・編集" : undefined}
    />
  );
};

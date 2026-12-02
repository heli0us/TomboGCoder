import {
  type MachineConfig,
  type ParseResult,
  formatDuration,
  getToolColor,
} from "../types/nc";
import { computeProgramStats } from "./filterResult";

function csvEscape(v: string | number): string {
  const s = String(v);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Excel対応のBOM付きUTF-8 CSVレポートを生成 */
export function buildCsvReport(
  fileName: string,
  config: MachineConfig,
  result: ParseResult,
): string {
  const ct = result.cycleTime;
  const bb = result.boundingBox;
  const lines: string[] = [];

  lines.push("TomboGCoder NC加工検証レポート");
  lines.push(`ファイル名,${csvEscape(fileName)}`);
  lines.push(`機械プロファイル,${csvEscape(config.profileName)}`);
  lines.push(
    `総サイクルタイム,${csvEscape(formatDuration(ct.totalTimeSec))},${ct.totalTimeSec.toFixed(2)}秒`,
  );
  lines.push(
    `切削時間,${csvEscape(formatDuration(ct.cutTimeSec))},切削距離,${ct.totalCutDistanceMm.toFixed(2)}mm`,
  );
  lines.push(
    `早送り時間,${csvEscape(formatDuration(ct.rapidTimeSec))},早送り距離,${ct.totalRapidDistanceMm.toFixed(2)}mm`,
  );
  lines.push(`工具交換回数,${ct.toolChanges},ATC合計,${ct.toolChangeTimeSec.toFixed(2)}秒`);
  if (bb.valid) {
    lines.push(
      `加工範囲(mm),X:${bb.min.x.toFixed(2)}..${bb.max.x.toFixed(2)},Y:${bb.min.y.toFixed(2)}..${bb.max.y.toFixed(2)},Z:${bb.min.z.toFixed(2)}..${bb.max.z.toFixed(2)}`,
    );
  }

  // プログラム (O番号) 別サマリー（単一・複数問わず工具割合付きで出力）
  if (result.detectedPrograms.length > 0) {
    const progMap = computeProgramStats(result);
    lines.push("");
    lines.push(
      "O番号,コメント,加工時間(秒),切削距離(mm),使用工具(割合),最小Z(mm)",
    );
    for (const prog of result.detectedPrograms) {
      const ps = progMap.get(prog);
      if (!ps) continue;
      const toolsStr = ps.toolUsages
        .map((u) => `T${String(u.toolNumber).padStart(2, "0")}(${u.sharePct.toFixed(1)}%)`)
        .join(" ");
      lines.push(
        [
          ps.programNumber,
          ps.comment,
          ps.timeSec.toFixed(2),
          ps.cutDistanceMm.toFixed(2),
          toolsStr,
          ps.count > 0 ? ps.minZ.toFixed(3) : "",
        ]
          .map(csvEscape)
          .join(","),
      );
    }
  }

  lines.push("");
  lines.push(
    "工具番号,H番号,D番号,工具径(mm),切削距離(mm),早送り距離(mm),切削時間(秒),合計時間(秒),最小Z(mm),コメント",
  );
  for (const t of ct.tools) {
    lines.push(
      [
        `T${String(t.toolNumber).padStart(2, "0")}`,
        (t.hNumbers ?? []).map((h) => `H${String(h).padStart(2, "0")}`).join(" "),
        t.dNumbers.map((d) => `D${String(d).padStart(2, "0")}`).join(" "),
        t.toolDiameter.toFixed(2),
        t.cutDistanceMm.toFixed(2),
        t.rapidDistanceMm.toFixed(2),
        t.cutTimeSec.toFixed(2),
        t.totalTimeSec.toFixed(2),
        t.minZ.toFixed(3),
        t.commentHint ?? "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }

  if (result.diagnostics.length > 0) {
    lines.push("");
    lines.push("診断レベル,行番号,コード,メッセージ");
    for (const d of result.diagnostics) {
      lines.push([d.severity, d.lineNumber, d.code, d.message].map(csvEscape).join(","));
    }
  }

  return "\uFEFF" + lines.join("\r\n");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** そのままブラウザ印刷して現場配布できるHTML加工検証レポートを生成 */
export function buildHtmlReport(
  fileName: string,
  config: MachineConfig,
  result: ParseResult,
  scopeLabel?: string,
): string {
  const ct = result.cycleTime;
  const bb = result.boundingBox;
  const now = new Date().toLocaleString("ja-JP");

  const totalSec = Math.max(ct.totalTimeSec, 0.001);
  const cutPct = (ct.cutTimeSec / totalSec) * 100;
  const rapidPct = (ct.rapidTimeSec / totalSec) * 100;
  const tcPct = (ct.toolChangeTimeSec / totalSec) * 100;
  const dwellPct = (ct.dwellTimeSec / totalSec) * 100;

  // プログラム (O番号) 別サマリー（1件単独でも複数件でもシークバー風工具割合バー付きで出力）
  const statsMap = computeProgramStats(result);
  const progList = result.detectedPrograms
    .map((p) => statsMap.get(p))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));
  const hasMultiPrograms = progList.length > 1;
  const singleProgram = progList.length === 1 ? progList[0] : null;

  let programSectionHtml = "";
  if (progList.length > 0) {
    const grandTime = Math.max(
      progList.reduce((acc, s) => acc + s.timeSec, 0),
      0.001,
    );

    const progRows = progList
      .map((p) => {
        const progSharePct = Math.min(100, (p.timeSec / grandTime) * 100);
        const dimText = p.boundingBox.valid
          ? `${(p.boundingBox.max.x - p.boundingBox.min.x).toFixed(0)}×${(p.boundingBox.max.y - p.boundingBox.min.y).toFixed(0)}×${(p.boundingBox.max.z - p.boundingBox.min.z).toFixed(0)}`
          : "-";
        const maxToolPct =
          p.toolUsages.length > 1 ? Math.max(...p.toolUsages.map((u) => u.sharePct)) : -1;

        const timelineHtml = p.toolTimeline
          .map((span) => {
            const color = span.toolNumber > 0 ? getToolColor(span.toolNumber) : "#64748b";
            const hText =
              span.hNumbers.length > 0
                ? ` / ${span.hNumbers.map((h) => `H${String(h).padStart(2, "0")}`).join(",")}`
                : "";
            const diaText = span.toolDiameter > 0 ? ` Ø${span.toolDiameter.toFixed(1)}` : "";
            const nameText = span.commentHint ? ` [${span.commentHint}]` : "";
            const tip = `T${String(span.toolNumber).padStart(2, "0")}${diaText}${hText}${nameText} — ${formatDuration(span.timeSec)} (${span.sharePct.toFixed(1)}%) · 切削 ${span.cutDistanceMm.toFixed(1)}mm`;
            return `<div class="tl-seg" style="width:${Math.max(1.5, span.sharePct).toFixed(2)}%;background:${color}" title="${escapeHtml(tip)}"></div>`;
          })
          .join("");

        const chipsHtml = p.toolUsages
          .map((u) => {
            const color = u.toolNumber > 0 ? getToolColor(u.toolNumber) : "#64748b";
            const isTop = maxToolPct > 0 && u.sharePct >= maxToolPct - 0.05;
            const pctText =
              u.sharePct >= 10 ? `${Math.round(u.sharePct)}%` : `${u.sharePct.toFixed(1)}%`;
            const hText =
              u.hNumbers.length > 0
                ? ` H${u.hNumbers.map((h) => String(h).padStart(2, "0")).join(",")}`
                : "";
            const dText =
              u.dNumbers.length > 0
                ? ` D${u.dNumbers.map((d) => String(d).padStart(2, "0")).join(",")}`
                : "";
            const tip = `T${String(u.toolNumber).padStart(2, "0")}${u.toolDiameter > 0 ? ` (Ø${u.toolDiameter.toFixed(1)})` : ""}${hText}${dText} — ${formatDuration(u.timeSec)} (${u.sharePct.toFixed(1)}%) / 切削 ${u.cutDistanceMm.toFixed(1)}mm / 最小Z ${u.minZ.toFixed(2)}`;
            return `<span class="tool-chip${isTop ? " top" : ""}" title="${escapeHtml(tip)}"><span class="dot" style="background:${color}"></span>T${String(u.toolNumber).padStart(2, "0")} <span class="pct">${pctText}</span></span>`;
          })
          .join("");

        const detailRowsHtml = p.toolUsages
          .map((u) => {
            const color = u.toolNumber > 0 ? getToolColor(u.toolNumber) : "#64748b";
            return `
              <tr>
                <td class="nowrap"><span class="dot" style="background:${color}"></span><strong>T${String(u.toolNumber).padStart(2, "0")}</strong></td>
                <td class="nowrap h-col">${u.hNumbers.length > 0 ? u.hNumbers.map((h) => `H${String(h).padStart(2, "0")}`).join(", ") : "-"}</td>
                <td class="nowrap">${u.dNumbers.length > 0 ? u.dNumbers.map((d) => `D${String(d).padStart(2, "0")}`).join(", ") : "-"} ${u.toolDiameter > 0 ? `(Ø${u.toolDiameter.toFixed(1)})` : ""}</td>
                <td class="share-cell">
                  <div class="mini-bar-wrap">
                    <span class="mini-bar-track"><span class="mini-bar-fill" style="width:${Math.max(3, u.sharePct).toFixed(1)}%;background:${color}"></span></span>
                    <span class="num time-val">${formatDuration(u.timeSec)}</span>
                    <span class="num pct-val">${u.sharePct.toFixed(1)}%</span>
                  </div>
                </td>
                <td class="num">${u.cutDistanceMm.toFixed(1)} mm</td>
                <td class="num">${u.minZ.toFixed(2)}</td>
                <td>${escapeHtml(u.commentHint || "-")}</td>
              </tr>`;
          })
          .join("");

        const detailsHtml = hasMultiPrograms
          ? `<details class="prog-details">
              <summary>工具明細 (${p.toolUsages.length}本)</summary>
              <table class="sub-table">
                <thead>
                  <tr>
                    <th>工具</th><th>H番号</th><th>D番号 / 径</th><th>時間・割合 (${escapeHtml(p.programNumber)} 内)</th><th>切削距離</th><th>最小Z</th><th>工具コメント</th>
                  </tr>
                </thead>
                <tbody>${detailRowsHtml}</tbody>
              </table>
            </details>`
          : "";

        const toolCellHtml =
          p.toolUsages.length > 0
            ? `<div class="prog-tools-cell">
                <div class="tl-bar">${timelineHtml}</div>
                <div class="chip-list">${chipsHtml}</div>
                ${detailsHtml}
              </div>`
            : `<span class="muted">-</span>`;

        return `
          <tr>
            <td class="nowrap"><strong>${escapeHtml(p.programNumber)}</strong></td>
            <td>${p.comment ? escapeHtml(p.comment) : `<span class="muted">-</span>`}</td>
            <td class="num nowrap">
              <div><strong>${formatDuration(p.timeSec)}</strong></div>
              <div class="prog-time-track"><div class="prog-time-fill" style="width:${Math.max(3, progSharePct).toFixed(1)}%"></div></div>
            </td>
            <td class="num nowrap">${p.cutDistanceMm.toFixed(1)} mm</td>
            <td>${toolCellHtml}</td>
            <td class="num nowrap">${dimText}</td>
            <td class="num nowrap">${p.count > 0 ? p.minZ.toFixed(2) : "-"}</td>
          </tr>`;
      })
      .join("");

    programSectionHtml = `
      <div class="section-head">
        <h2>プログラム (O番号) 別サマリー${hasMultiPrograms ? ` (${progList.length}件)` : singleProgram ? ` — ${escapeHtml(singleProgram.programNumber)}` : ""}</h2>
        ${
          hasMultiPrograms
            ? `<div class="head-actions no-print">
                <button type="button" onclick="toggleAllProgramDetails(true)">工具明細をすべて展開</button>
                <button type="button" onclick="toggleAllProgramDetails(false)">すべて折りたたむ</button>
              </div>`
            : ""
        }
      </div>
      <table>
        <thead>
          <tr>
            <th>O番号</th>
            <th>コメント</th>
            <th>加工時間</th>
            <th>切削距離</th>
            <th style="min-width:260px">使用工具・時間割合</th>
            <th>範囲 (X×Y×Z)</th>
            <th>最小Z</th>
          </tr>
        </thead>
        <tbody>${progRows}</tbody>
      </table>`;
  }

  const toolRows = ct.tools
    .map((t) => {
      const color = t.toolNumber > 0 ? getToolColor(t.toolNumber) : "#64748b";
      const toolPct = Math.min(100, (t.totalTimeSec / totalSec) * 100);
      return `
      <tr>
        <td class="nowrap"><span class="dot" style="background:${color}"></span><strong>T${String(t.toolNumber).padStart(2, "0")}</strong></td>
        <td class="nowrap h-col">${(t.hNumbers?.length ?? 0) > 0 ? t.hNumbers.map((h) => `H${String(h).padStart(2, "0")}`).join(", ") : "-"}</td>
        <td class="nowrap">${t.dNumbers.length > 0 ? t.dNumbers.map((d) => `D${String(d).padStart(2, "0")}`).join(", ") : "-"}</td>
        <td class="num nowrap">${t.toolDiameter > 0 ? `Ø${t.toolDiameter.toFixed(2)}` : "-"}</td>
        <td class="num nowrap">${t.cutDistanceMm.toFixed(1)} mm</td>
        <td class="num nowrap">${t.rapidDistanceMm.toFixed(1)} mm</td>
        <td class="num nowrap">${formatDuration(t.cutTimeSec)}</td>
        <td class="share-cell">
          <div class="mini-bar-wrap">
            <span class="mini-bar-track"><span class="mini-bar-fill" style="width:${Math.max(3, toolPct).toFixed(1)}%;background:${color}"></span></span>
            <span class="num time-val"><strong>${formatDuration(t.totalTimeSec)}</strong></span>
            <span class="num pct-val">${toolPct.toFixed(1)}%</span>
          </div>
        </td>
        <td class="num nowrap">${t.minZ.toFixed(2)}</td>
        <td>${escapeHtml(t.commentHint ?? "")}</td>
      </tr>`;
    })
    .join("");

  const diagRows =
    result.diagnostics.length === 0
      ? `<p class="ok">エラー・警告は検出されませんでした。</p>`
      : `<table>
          <thead><tr><th>レベル</th><th>行</th><th>コード</th><th>内容</th></tr></thead>
          <tbody>
            ${result.diagnostics
              .map(
                (d) => `
              <tr class="sev-${d.severity}">
                <td class="nowrap"><strong>${d.severity.toUpperCase()}</strong></td>
                <td class="num nowrap">${d.lineNumber}</td>
                <td class="nowrap">${escapeHtml(d.code)}</td>
                <td>${escapeHtml(d.message)}</td>
              </tr>`,
              )
              .join("")}
          </tbody>
        </table>`;

  const resolvedScope =
    scopeLabel ??
    (singleProgram
      ? `${singleProgram.programNumber}${singleProgram.comment ? ` (${singleProgram.comment})` : ""}`
      : hasMultiPrograms
        ? `全 ${progList.length} プログラム合算`
        : undefined);

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8" />
<title>NC加工検証レポート - ${escapeHtml(fileName)}${singleProgram ? ` (${escapeHtml(singleProgram.programNumber)})` : ""}</title>
<style>
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic", sans-serif; color: #1f2937; margin: 24px; font-size: 13px; background: #ffffff; }
  h1 { font-size: 20px; border-bottom: 2px solid #0284c7; padding-bottom: 6px; margin: 0 0 12px 0; color: #0f172a; }
  h2 { font-size: 15px; margin: 22px 0 8px 0; color: #0f172a; border-left: 4px solid #0284c7; padding-left: 8px; }
  .section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-top: 22px; margin-bottom: 8px; }
  .section-head h2 { margin: 0; }
  .head-actions { display: flex; gap: 6px; }
  .head-actions button { font-size: 11px; padding: 3px 9px; border-radius: 5px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0369a1; cursor: pointer; }
  .head-actions button:hover { background: #e0f2fe; border-color: #38bdf8; }
  .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 12px; border-radius: 6px; font-size: 12px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 12px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #ffffff; }
  .kpi .label { font-size: 11px; color: #64748b; }
  .kpi .val { font-size: 17px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #0369a1; margin-top: 2px; }
  .ratio-card { margin-top: 10px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 12px; background: #f8fafc; }
  .ratio-bar { width: 100%; height: 10px; border-radius: 999px; overflow: hidden; display: flex; background: #e2e8f0; }
  .ratio-legend { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 6px; font-size: 11px; color: #475569; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .ratio-legend span { display: inline-flex; align-items: center; gap: 5px; }
  .swatch { display: inline-block; width: 9px; height: 9px; border-radius: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 600; color: #334155; }
  tr { break-inside: avoid; }
  td.num, .num { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .nowrap { white-space: nowrap; }
  .muted { color: #94a3b8; }
  .h-col { color: #047857; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 600; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 999px; margin-right: 5px; vertical-align: middle; }
  .prog-time-track { width: 64px; height: 5px; background: #e2e8f0; border-radius: 999px; overflow: hidden; margin-left: auto; margin-top: 3px; }
  .prog-time-fill { height: 100%; background: #0284c7; border-radius: 999px; }
  .prog-tools-cell { display: flex; flex-direction: column; gap: 6px; min-width: 240px; }
  .tl-bar { width: 100%; height: 10px; border-radius: 999px; overflow: hidden; display: flex; background: #e2e8f0; border: 1px solid #cbd5e1; }
  .tl-seg { height: 100%; min-width: 3px; border-right: 1px solid rgba(255, 255, 255, 0.7); }
  .tl-seg:last-child { border-right: none; }
  .chip-list { display: flex; flex-wrap: wrap; gap: 4px; }
  .tool-chip { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 4px; border: 1px solid #cbd5e1; background: #f8fafc; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; color: #1e293b; }
  .tool-chip.top { background: #e0f2fe; border-color: #38bdf8; font-weight: 700; }
  .tool-chip .pct { color: #64748b; margin-left: 4px; font-weight: 500; }
  .prog-details { margin-top: 2px; }
  .prog-details summary { cursor: pointer; font-size: 10.5px; color: #0369a1; font-weight: 600; user-select: none; }
  .prog-details summary:hover { text-decoration: underline; }
  .sub-table { margin-top: 6px; font-size: 10.5px; background: #ffffff; }
  .sub-table th { background: #f8fafc; font-size: 10px; padding: 4px 6px; }
  .sub-table td { padding: 4px 6px; }
  .share-cell { min-width: 155px; }
  .mini-bar-wrap { display: flex; align-items: center; gap: 6px; }
  .mini-bar-track { flex: 1; height: 6px; background: #e2e8f0; border-radius: 999px; overflow: hidden; min-width: 44px; }
  .mini-bar-fill { display: block; height: 100%; border-radius: 999px; }
  .time-val { min-width: 48px; }
  .pct-val { min-width: 38px; color: #64748b; font-size: 10.5px; }
  .ok { color: #15803d; font-weight: 600; }
  .sev-error td { background: #fef2f2; color: #991b1b; }
  .sev-warning td { background: #fffbeb; color: #92400e; }
  .sev-info td { background: #f0f9ff; color: #075985; }
  @media print {
    body { margin: 10mm; font-size: 11px; }
    .no-print { display: none !important; }
    .meta { grid-template-columns: repeat(3, 1fr); padding: 8px; }
    .kpi .val { font-size: 14px; }
  }
</style>
</head>
<body>
  <h1>TomboGCoder — NC加工事前検証レポート${resolvedScope ? ` <span style="font-size:13px;font-weight:600;color:#0369a1;margin-left:8px">[${escapeHtml(resolvedScope)}]</span>` : ""}</h1>
  <div class="meta">
    <div><strong>ファイル名:</strong> ${escapeHtml(fileName)}</div>
    <div><strong>機械プロファイル:</strong> ${escapeHtml(config.profileName)}</div>
    <div><strong>出力日時:</strong> ${escapeHtml(now)}</div>
    <div><strong>ソース行数 / 展開ブロック:</strong> ${result.lineCount.toLocaleString()} 行 / ${result.expandedBlockCount.toLocaleString()} ブロック</div>
    <div><strong>早送り速度 (X/Y/Z):</strong> ${config.rapidRateX} / ${config.rapidRateY} / ${config.rapidRateZ} mm/min</div>
    <div><strong>加工範囲 (mm):</strong> ${
      bb.valid
        ? `X[${bb.min.x.toFixed(1)}..${bb.max.x.toFixed(1)}] Y[${bb.min.y.toFixed(1)}..${bb.max.y.toFixed(1)}] Z[${bb.min.z.toFixed(1)}..${bb.max.z.toFixed(1)}]`
        : "-"
    }</div>
  </div>

  <div class="kpi-grid">
    <div class="kpi"><div class="label">総サイクルタイム</div><div class="val">${formatDuration(ct.totalTimeSec)}</div></div>
    <div class="kpi"><div class="label">切削時間 / 距離</div><div class="val">${formatDuration(ct.cutTimeSec)} (${ct.totalCutDistanceMm.toFixed(0)}mm)</div></div>
    <div class="kpi"><div class="label">早送り時間 / 距離</div><div class="val">${formatDuration(ct.rapidTimeSec)} (${ct.totalRapidDistanceMm.toFixed(0)}mm)</div></div>
    <div class="kpi"><div class="label">工具交換 (ATC)</div><div class="val">${ct.toolChanges}回 (${formatDuration(ct.toolChangeTimeSec)})</div></div>
  </div>

  <div class="ratio-card">
    <div class="ratio-bar">
      <div style="width:${cutPct.toFixed(2)}%;background:#22c55e" title="切削 ${cutPct.toFixed(1)}%"></div>
      <div style="width:${rapidPct.toFixed(2)}%;background:#ef4444" title="早送り ${rapidPct.toFixed(1)}%"></div>
      <div style="width:${tcPct.toFixed(2)}%;background:#f59e0b" title="ATC ${tcPct.toFixed(1)}%"></div>
      <div style="width:${dwellPct.toFixed(2)}%;background:#a855f7" title="ドウェル ${dwellPct.toFixed(1)}%"></div>
    </div>
    <div class="ratio-legend">
      <span><i class="swatch" style="background:#22c55e"></i>切削 ${cutPct.toFixed(1)}%</span>
      <span><i class="swatch" style="background:#ef4444"></i>早送り ${rapidPct.toFixed(1)}%</span>
      <span><i class="swatch" style="background:#f59e0b"></i>ATC ${tcPct.toFixed(1)}%</span>
      ${dwellPct > 0.1 ? `<span><i class="swatch" style="background:#a855f7"></i>ドウェル ${dwellPct.toFixed(1)}%</span>` : ""}
    </div>
  </div>

  ${programSectionHtml}

  <h2>工具別加工サマリー${hasMultiPrograms ? ` (全 ${result.detectedPrograms.length} プログラム合算)` : ""}</h2>
  <table>
    <thead>
      <tr>
        <th>工具</th><th>H番号</th><th>D番号</th><th>工具径</th><th>切削距離</th><th>早送り距離</th><th>切削時間</th><th>合計時間・割合</th><th>最小Z</th><th>コメント</th>
      </tr>
    </thead>
    <tbody>${toolRows}</tbody>
  </table>

  <h2>事前検証・補正診断</h2>
  ${diagRows}

  <script>
    function toggleAllProgramDetails(open) {
      document.querySelectorAll("details.prog-details").forEach(function (el) {
        el.open = open;
      });
    }
  </script>
</body>
</html>`;
}

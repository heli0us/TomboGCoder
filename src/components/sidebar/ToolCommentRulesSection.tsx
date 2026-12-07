import React, { useState } from "react";
import { ChevronDown, ChevronRight, Plus, RotateCcw, Sliders, Trash2 } from "lucide-react";
import {
  DEFAULT_TOOL_COMMENT_RULES,
  type MachineConfig,
  type ToolChangeMode,
  type ToolCommentRule,
  type ToolShape,
} from "../../types/nc";

interface ToolCommentRulesSectionProps {
  config: MachineConfig;
  onUpdateConfig: (config: MachineConfig) => void;
}

const ATC_MODE_LABEL: Record<ToolChangeMode, string> = {
  auto: "自動",
  standard_fanuc: "標準FANUC",
  atc_spindle: "ATC+主軸",
};

export const ToolCommentRulesSection: React.FC<ToolCommentRulesSectionProps> = ({
  config,
  onUpdateConfig,
}) => {
  const [open, setOpen] = useState(false);
  const [newPrefix, setNewPrefix] = useState("");
  const [newKind, setNewKind] = useState<"dia" | "rad" | "fixed">("dia");
  const [newFixedDia, setNewFixedDia] = useState("3.0");
  const [newShape, setNewShape] = useState<ToolShape>("endmill");

  const rules = config.toolCommentRules ?? DEFAULT_TOOL_COMMENT_RULES;
  const enabledCount = rules.filter((r) => r.enabled).length;
  const atcMode: ToolChangeMode = config.toolChangeMode ?? "auto";

  const updateRules = (next: ToolCommentRule[]) => {
    onUpdateConfig({ ...config, toolCommentRules: next });
  };

  const handleAddRule = () => {
    const pfx = newPrefix.trim().toUpperCase();
    if (!pfx) return;
    const fixedDia = Math.max(0, parseFloat(newFixedDia) || 0);
    if (newKind === "fixed" && fixedDia <= 0) return;
    const rule: ToolCommentRule = {
      id: `rule-${Date.now()}`,
      prefix: pfx,
      mode: newKind === "fixed" ? "fixed_diameter" : "prefix_number",
      multiplier: newKind === "rad" ? 2 : 1,
      fixedDiameter: newKind === "fixed" ? fixedDia : 0,
      shape: newShape,
      enabled: true,
    };
    updateRules([...rules, rule]);
    setNewPrefix("");
  };

  const handleUpdateRule = (id: string, patch: Partial<ToolCommentRule>) => {
    updateRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleDeleteRule = (id: string) => {
    updateRules(rules.filter((r) => r.id !== id));
  };

  return (
    <div className="bg-[#1e1e1e] border border-[#2f2f32] rounded-md overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2 py-1.5 flex items-center justify-between gap-1.5 text-[10.5px] text-[#cbd5e1] hover:bg-[#252528] transition-colors"
      >
        <span className="flex items-center gap-1 font-medium truncate">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#8e95a2] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8e95a2] shrink-0" />
          )}
          <Sliders className="w-3 h-3 text-[#38bdf8] shrink-0" />
          <span className="truncate">ATC参照・工具名ルール</span>
        </span>
        <span className="text-[10px] font-mono text-[#9cdcfe] shrink-0">
          {ATC_MODE_LABEL[atcMode]} / {enabledCount}件
        </span>
      </button>

      {open && (
        <div className="px-2 pb-2 pt-1.5 border-t border-[#2b2b2e] space-y-2.5 text-[11px]">
          {/* ATC / 工具参照方式 */}
          <div className="space-y-1">
            <label className="block text-[10px] text-[#9cdcfe] font-semibold uppercase tracking-wider">
              ATC / 工具選択の参照方式
            </label>
            <select
              value={atcMode}
              onChange={(e) =>
                onUpdateConfig({
                  ...config,
                  toolChangeMode: e.target.value as ToolChangeMode,
                })
              }
              className="w-full bg-[#252526] border border-[#3c3c3c] rounded px-2 py-1 text-[11px] text-[#e2e8f0] focus:outline-none focus:border-[#0078d4]"
            >
              <option value="auto">自動（標準MC・ATCルータ両対応）</option>
              <option value="standard_fanuc">標準 FANUC（T→M06 プリセレクト）</option>
              <option value="atc_spindle">ATC＋主軸選択（M06T1XX → T01〜M05）</option>
            </select>
            <p className="text-[9.5px] text-[#787878] leading-snug">
              ATC＋主軸方式では M06 で装着した工具に直後の T01(工具名) コメントを紐付け、M05 で終了します。
            </p>
          </div>

          {/* コメント工具名ルール一覧 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-[#9cdcfe] font-semibold uppercase tracking-wider">
                コメント工具名ルール
              </span>
              <button
                onClick={() => updateRules(DEFAULT_TOOL_COMMENT_RULES.map((r) => ({ ...r })))}
                className="text-[10px] text-[#8e95a2] hover:text-white flex items-center gap-0.5"
                title="既定の抽出ルール (ST / TP / R / EM / DR) へ戻す"
              >
                <RotateCcw className="w-2.5 h-2.5" /> 既定
              </button>
            </div>

            {rules.length === 0 ? (
              <p className="text-[10.5px] text-[#787878] text-center py-1">
                カスタムルールなし（DIA= / Φ 等の標準表記のみ抽出）
              </p>
            ) : (
              <div className="space-y-1">
                {rules.map((rule) => {
                  const kindValue =
                    rule.mode === "fixed_diameter" ? "fixed" : rule.multiplier >= 1.9 ? "rad" : "dia";
                  return (
                    <div
                      key={rule.id}
                      className={`p-1.5 rounded border space-y-1 ${
                        rule.enabled
                          ? "bg-[#232428] border-[#33363f]"
                          : "bg-[#1a1a1c] border-[#29292c] opacity-60"
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) => handleUpdateRule(rule.id, { enabled: e.target.checked })}
                          className="accent-[#0078d4] shrink-0"
                        />
                        <input
                          type="text"
                          value={rule.prefix}
                          onChange={(e) =>
                            handleUpdateRule(rule.id, { prefix: e.target.value.toUpperCase() })
                          }
                          placeholder="接頭語"
                          className="w-16 bg-[#18191c] border border-[#3c3c3c] rounded px-1.5 py-0.5 font-mono text-[10.5px] text-white focus:outline-none focus:border-[#0078d4]"
                        />
                        <select
                          value={kindValue}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === "fixed") {
                              handleUpdateRule(rule.id, {
                                mode: "fixed_diameter",
                                fixedDiameter: rule.fixedDiameter > 0 ? rule.fixedDiameter : 3.0,
                              });
                            } else {
                              handleUpdateRule(rule.id, {
                                mode: "prefix_number",
                                multiplier: v === "rad" ? 2 : 1,
                              });
                            }
                          }}
                          className="flex-1 min-w-0 bg-[#18191c] border border-[#3c3c3c] rounded px-1 py-0.5 text-[10px] text-[#e2e8f0]"
                        >
                          <option value="dia">数値=Ø (×1)</option>
                          <option value="rad">数値=R (×2)</option>
                          <option value="fixed">固定径 Ø</option>
                        </select>
                        <button
                          onClick={() => handleDeleteRule(rule.id)}
                          className="p-0.5 text-[#8e95a2] hover:text-[#f87171] shrink-0"
                          title="このルールを削除"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1 pl-4">
                        {rule.mode === "fixed_diameter" && (
                          <div className="relative w-16 shrink-0">
                            <span className="absolute left-1 top-0.5 text-[9.5px] text-[#858585] font-mono">
                              Ø
                            </span>
                            <input
                              type="number"
                              step={0.5}
                              min={0}
                              value={rule.fixedDiameter}
                              onChange={(e) =>
                                handleUpdateRule(rule.id, {
                                  fixedDiameter: Math.max(0, parseFloat(e.target.value) || 0),
                                })
                              }
                              className="w-full bg-[#18191c] border border-[#3c3c3c] rounded pl-3.5 pr-1 py-0.5 font-mono text-right text-[10px] text-white"
                            />
                          </div>
                        )}
                        <select
                          value={rule.shape}
                          onChange={(e) =>
                            handleUpdateRule(rule.id, { shape: e.target.value as ToolShape })
                          }
                          className="flex-1 min-w-0 bg-[#18191c] border border-[#3c3c3c] rounded px-1 py-0.5 text-[10px] text-[#cbd5e1]"
                        >
                          <option value="endmill">フラットEM</option>
                          <option value="ball">ボールEM</option>
                          <option value="drill">ドリル</option>
                          <option value="chamfer">面取/テーパー</option>
                          <option value="tap">タップ</option>
                          <option value="saw">丸ノコ (C-SAW)</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ルール追加フォーム */}
            <div className="pt-1.5 border-t border-[#2b2b2e] space-y-1">
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  placeholder="例: C-SAW"
                  value={newPrefix}
                  onChange={(e) => setNewPrefix(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleAddRule();
                  }}
                  className="w-20 bg-[#18191c] border border-[#3c3c3c] rounded px-1.5 py-1 font-mono text-[10.5px] text-white focus:outline-none focus:border-[#0078d4]"
                />
                <select
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value as "dia" | "rad" | "fixed")}
                  className="flex-1 min-w-0 bg-[#18191c] border border-[#3c3c3c] rounded px-1 py-1 text-[10px] text-[#e2e8f0]"
                >
                  <option value="dia">数値=Ø (×1)</option>
                  <option value="rad">数値=R (×2)</option>
                  <option value="fixed">固定径 Ø</option>
                </select>
              </div>
              <div className="flex items-center gap-1">
                {newKind === "fixed" && (
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    placeholder="Ømm"
                    value={newFixedDia}
                    onChange={(e) => setNewFixedDia(e.target.value)}
                    className="w-16 bg-[#18191c] border border-[#3c3c3c] rounded px-1.5 py-1 font-mono text-right text-[10.5px] text-white"
                  />
                )}
                <select
                  value={newShape}
                  onChange={(e) => setNewShape(e.target.value as ToolShape)}
                  className="flex-1 min-w-0 bg-[#18191c] border border-[#3c3c3c] rounded px-1 py-1 text-[10px] text-[#cbd5e1]"
                >
                  <option value="endmill">フラットEM</option>
                  <option value="ball">ボールEM</option>
                  <option value="drill">ドリル</option>
                  <option value="chamfer">面取/テーパー</option>
                  <option value="tap">タップ</option>
                  <option value="saw">丸ノコ (C-SAW)</option>
                </select>
                <button
                  onClick={handleAddRule}
                  disabled={!newPrefix.trim()}
                  className="px-2 py-1 rounded bg-[#0078d4] hover:bg-[#1a8ad4] disabled:opacity-40 text-white shrink-0"
                  title="コメント抽出ルールを追加"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

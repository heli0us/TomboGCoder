import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  type DecorationSet,
  type Panel,
  type ViewUpdate,
} from "@codemirror/view";
import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  selectMatches,
  setSearchQuery,
} from "@codemirror/search";

export interface SearchScopeRange {
  from: number;
  to: number;
}

/** 選択範囲内検索・置換のロック範囲を設定/解除する StateEffect */
export const setSearchScopeEffect = StateEffect.define<SearchScopeRange | null>();

/** 置換入力欄の表示/非表示（置換モード）を切り替える StateEffect */
export const setSearchReplaceModeEffect = StateEffect.define<boolean>();

/** 置換モードの開閉状態を保持する StateField（既定: false＝検索のみ1行） */
export const searchReplaceModeField = StateField.define<boolean>({
  create() {
    return false;
  },
  update(val, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setSearchReplaceModeEffect)) {
        return eff.value;
      }
    }
    return val;
  },
});

const searchScopeMark = Decoration.mark({ class: "cm-search-scope" });
const searchScopeLine = Decoration.line({ class: "cm-search-scope-line" });

/** 選択範囲内検索・置換のロック範囲を保持し、編集に合わせて位置を自動追従＋背景ハイライトする StateField */
export const searchScopeField = StateField.define<SearchScopeRange | null>({
  create() {
    return null;
  },
  update(scope, tr) {
    let next = scope;
    if (next && tr.docChanged) {
      const from = tr.changes.mapPos(next.from, -1);
      const to = tr.changes.mapPos(next.to, 1);
      next = to >= from ? { from, to } : null;
    }
    for (const eff of tr.effects) {
      if (eff.is(setSearchScopeEffect)) {
        next = eff.value;
      }
    }
    return next;
  },
  provide: (f) =>
    EditorView.decorations.compute([f], (state): DecorationSet => {
      const scope = state.field(f);
      if (!scope || scope.to <= scope.from) return Decoration.none;
      const docLen = state.doc.length;
      const safeFrom = Math.max(0, Math.min(scope.from, docLen));
      const safeTo = Math.max(safeFrom, Math.min(scope.to, docLen));
      if (safeTo <= safeFrom) return Decoration.none;

      const builder = new RangeSetBuilder<Decoration>();
      const startLine = state.doc.lineAt(safeFrom).number;
      // 末尾が行頭ちょうど(改行直後)にある場合はその次の空行まで塗らない
      const endPosForLine =
        safeTo > safeFrom && state.doc.lineAt(safeTo).from === safeTo ? safeTo - 1 : safeTo;
      const endLine = state.doc.lineAt(endPosForLine).number;

      for (let ln = startLine; ln <= endLine; ln++) {
        const line = state.doc.line(ln);
        builder.add(line.from, line.from, searchScopeLine);
        const segFrom = Math.max(line.from, safeFrom);
        const segTo = Math.min(line.to, safeTo);
        if (segTo > segFrom) {
          builder.add(segFrom, segTo, searchScopeMark);
        }
      }
      return builder.finish();
    }),
});

/** 現在のロック範囲内マッチのみ許可する SearchQuery.test フィルタ */
function scopeMatchTest(
  _match: string,
  state: EditorState,
  from: number,
  to: number,
): boolean {
  const scope = state.field(searchScopeField, false);
  if (!scope) return true;
  return from >= scope.from && to <= scope.to;
}

function buildScopedQuery(
  base: {
    search: string;
    replace: string;
    caseSensitive: boolean;
    regexp: boolean;
    wholeWord: boolean;
  },
  useScope: boolean,
): SearchQuery {
  return new SearchQuery({
    search: base.search,
    replace: base.replace,
    caseSensitive: base.caseSensitive,
    regexp: base.regexp,
    wholeWord: base.wholeWord,
    test: useScope ? scopeMatchTest : undefined,
  });
}

/** 一致総数と、現在の選択位置が何番目のマッチかを軽量算出 */
function computeMatchStats(
  state: EditorState,
  query: SearchQuery,
  limit = 999,
): { total: number; current: number; overflow: boolean } {
  if (!query.valid) return { total: 0, current: 0, overflow: false };
  const scope = state.field(searchScopeField, false);
  const from = scope ? scope.from : 0;
  const to = scope ? scope.to : state.doc.length;
  const sel = state.selection.main;
  let total = 0;
  let current = 0;
  let overflow = false;

  try {
    const cursor = query.getCursor(state, from, to);
    while (true) {
      const step = cursor.next();
      if (step.done) break;
      total += 1;
      if (step.value.from === sel.from && step.value.to === sel.to) {
        current = total;
      }
      if (total > limit) {
        overflow = true;
        break;
      }
    }
  } catch {
    return { total: 0, current: 0, overflow: false };
  }
  return { total, current, overflow };
}

/** 検索ヒット位置がエディタ上端・下端（下部バー付近）に隠れないよう画面中央へ余裕を持ってスクロール */
export function scrollSearchMatchIntoView(view: EditorView): void {
  const sel = view.state.selection.main;
  view.dispatch({
    effects: EditorView.scrollIntoView(sel, { y: "center", yMargin: 56 }),
  });
}

export function findNextCentered(view: EditorView): boolean {
  const ok = findNext(view);
  if (ok) scrollSearchMatchIntoView(view);
  return ok;
}

export function findPreviousCentered(view: EditorView): boolean {
  const ok = findPrevious(view);
  if (ok) scrollSearchMatchIntoView(view);
  return ok;
}

/** 検索パネルの入力欄へ確実にフォーカスを当てる（パネル生成直後のフレームにも追従） */
function focusSearchInput(view: EditorView, focusReplace = false): void {
  const applyFocus = () => {
    const selector = focusReplace
      ? ".cm-search [data-replace-field]"
      : ".cm-search [main-field]";
    const target =
      view.dom.querySelector<HTMLInputElement>(selector) ??
      view.dom.querySelector<HTMLInputElement>(".cm-search [main-field]");
    if (target) {
      target.focus();
      target.select();
    }
  };
  applyFocus();
  window.requestAnimationFrame(applyFocus);
}

/**
 * 複数行または長文を選択した状態で開いた場合は自動的に「選択範囲内」を ON にして検索パネルを開く。
 * 1行内の短い語句選択時は従来通り検索欄へ自動セットする。
 */
export function openScopedSearchPanel(
  view: EditorView,
  options?: { openReplace?: boolean },
): boolean {
  const openReplace = options?.openReplace === true;
  const sel = view.state.selection.main;
  const isMultiLine =
    !sel.empty &&
    view.state.doc.lineAt(sel.from).number !== view.state.doc.lineAt(sel.to).number;
  const isLongSel = !sel.empty && sel.to - sel.from > 100;

  if (isMultiLine || isLongSel) {
    const prev = getSearchQuery(view.state);
    const scope: SearchScopeRange = { from: sel.from, to: sel.to };
    openSearchPanel(view);
    const effects: StateEffect<unknown>[] = [
      setSearchScopeEffect.of(scope),
      setSearchQuery.of(
        buildScopedQuery(
          {
            search: prev.search,
            replace: prev.replace,
            caseSensitive: prev.caseSensitive,
            regexp: prev.regexp,
            wholeWord: prev.wholeWord,
          },
          true,
        ),
      ),
    ];
    if (openReplace) {
      effects.push(setSearchReplaceModeEffect.of(true));
    }
    view.dispatch({ effects });
    focusSearchInput(view, false);
    return true;
  }

  openSearchPanel(view);
  const activeScope = view.state.field(searchScopeField, false);
  const effects: StateEffect<unknown>[] = [];
  if (activeScope) {
    const q = getSearchQuery(view.state);
    effects.push(
      setSearchQuery.of(
        buildScopedQuery(
          {
            search: q.search,
            replace: q.replace,
            caseSensitive: q.caseSensitive,
            regexp: q.regexp,
            wholeWord: q.wholeWord,
          },
          true,
        ),
      ),
    );
  }
  if (openReplace) {
    effects.push(setSearchReplaceModeEffect.of(true));
  }
  if (effects.length > 0) {
    view.dispatch({ effects });
  }
  const hasQuery = Boolean(getSearchQuery(view.state).search);
  focusSearchInput(view, openReplace && hasQuery);
  return true;
}

/** 置換モードを展開した状態で検索パネルを開くショートカット用コマンド */
export function openScopedReplacePanel(view: EditorView): boolean {
  return openScopedSearchPanel(view, { openReplace: true });
}

/** SVG アイコン生成ヘルパー */
function createSvgIcon(paths: string, size = 13): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.innerHTML = paths;
  return svg;
}

/** VS Code 風の2段固定レイアウト・選択範囲内検索/置換対応カスタムパネル */
function createCustomSearchPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-search cm-vsc-search";

  let optCase = false;
  let optRegex = false;
  let optWord = false;
  let flashMessage: { text: string; kind: "info" | "warn" } | null = null;
  let flashTimer: number | null = null;

  const setFlash = (text: string, kind: "info" | "warn" = "info", ms = 2200) => {
    flashMessage = { text, kind };
    renderStatusBar(view.state);
    if (flashTimer !== null) window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => {
      flashMessage = null;
      flashTimer = null;
      renderStatusBar(view.state);
    }, ms);
  };

  // --- 1行目：置換モードトグル＋検索入力（右端にインライントグル Aa / ab / .*）＋件数＋ナビ＋範囲＋閉じる ---
  const rowFind = document.createElement("div");
  rowFind.className = "cm-vsc-row";

  const replaceToggleBtn = document.createElement("button");
  replaceToggleBtn.type = "button";
  replaceToggleBtn.tabIndex = -1;
  replaceToggleBtn.className = "cm-vsc-icon-btn cm-vsc-replace-toggle";
  replaceToggleBtn.title = "置換モードを切替 (Ctrl+H / ⌘⌥F)";
  replaceToggleBtn.append(createSvgIcon('<path d="M6 4l4 4-4 4"/>', 12));
  replaceToggleBtn.addEventListener("mousedown", (e) => e.preventDefault());
  replaceToggleBtn.addEventListener("click", (e) => {
    e.preventDefault();
    const cur = view.state.field(searchReplaceModeField, false) ?? false;
    const next = !cur;
    view.dispatch({ effects: setSearchReplaceModeEffect.of(next) });
    if (next) {
      window.requestAnimationFrame(() => replaceInput.focus());
    } else {
      window.requestAnimationFrame(() => searchInput.focus());
    }
  });

  const findBox = document.createElement("div");
  findBox.className = "cm-vsc-input-wrap";

  const searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.className = "cm-vsc-input";
  searchInput.placeholder = "検索...";
  searchInput.setAttribute("main-field", "true");

  const makeInlineToggle = (
    label: string,
    title: string,
    onToggle: () => void,
  ): HTMLButtonElement => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.tabIndex = -1;
    btn.className = "cm-vsc-opt";
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      onToggle();
    });
    return btn;
  };

  const commitQuery = (explicitScope?: SearchScopeRange | null) => {
    const currentScope =
      explicitScope !== undefined
        ? explicitScope
        : (view.state.field(searchScopeField, false) ?? null);
    const useScope = currentScope !== null;
    const nextQuery = buildScopedQuery(
      {
        search: searchInput.value,
        replace: replaceInput.value,
        caseSensitive: optCase,
        regexp: optRegex,
        wholeWord: optWord,
      },
      useScope,
    );
    const effects: StateEffect<unknown>[] = [setSearchQuery.of(nextQuery)];
    if (explicitScope !== undefined) {
      effects.push(setSearchScopeEffect.of(explicitScope));
    }
    view.dispatch({ effects });
  };

  const caseBtn = makeInlineToggle("Aa", "大文字・小文字を区別", () => {
    optCase = !optCase;
    commitQuery();
  });
  const wordBtn = makeInlineToggle("ab", "単語単位で一致", () => {
    optWord = !optWord;
    commitQuery();
  });
  const regexBtn = makeInlineToggle(".*", "正規表現を使用 ($1..$9 で後方参照可)", () => {
    optRegex = !optRegex;
    commitQuery();
  });

  const optGroup = document.createElement("div");
  optGroup.className = "cm-vsc-opt-group";
  optGroup.append(caseBtn, wordBtn, regexBtn);
  findBox.append(searchInput, optGroup);

  const countLabel = document.createElement("span");
  countLabel.className = "cm-vsc-count";

  const makeIconBtn = (
    iconPaths: string,
    title: string,
    onClick: () => void,
    extraClass = "",
  ): HTMLButtonElement => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.tabIndex = -1;
    btn.className = extraClass ? `cm-vsc-icon-btn ${extraClass}` : "cm-vsc-icon-btn";
    btn.title = title;
    btn.append(createSvgIcon(iconPaths, 13));
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      onClick();
    });
    return btn;
  };

  const prevBtn = makeIconBtn(
    '<path d="M8 12V4"/><path d="M4.5 7.5L8 4l3.5 3.5"/>',
    "前の一致へ (Shift+Enter / Shift+F3)",
    () => {
      commitQuery();
      findPreviousCentered(view);
    },
  );
  const nextBtn = makeIconBtn(
    '<path d="M8 4v8"/><path d="M4.5 8.5L8 12l3.5-3.5"/>',
    "次の一致へ (Enter / F3)",
    () => {
      commitQuery();
      findNextCentered(view);
    },
  );
  // 選択範囲内トグルボタン（VS Code の "Find in Selection" アイコン）
  const scopeBtn = makeIconBtn(
    '<path d="M2.5 4h11"/><path d="M5 8h8.5"/><path d="M5 12h6.5"/><rect x="2" y="7" width="1.5" height="6" rx="0.5" fill="currentColor" stroke="none"/>',
    "選択範囲内のみ検索・置換 (ON/OFF)",
    () => {
      const activeScope = view.state.field(searchScopeField, false) ?? null;
      if (activeScope) {
        commitQuery(null);
      } else {
        const sel = view.state.selection.main;
        if (sel.empty) {
          setFlash("エディタで対象範囲をドラッグ選択してから押してください", "warn");
          return;
        }
        commitQuery({ from: sel.from, to: sel.to });
      }
    },
    "cm-vsc-scope-btn",
  );
  const closeBtn = makeIconBtn(
    '<path d="M4 4l8 8"/><path d="M12 4l-8 8"/>',
    "閉じる (Esc)",
    () => closeSearchPanel(view),
    "cm-vsc-close-btn",
  );
  // ※ name="close" を付けると @codemirror/search の組み込みCSS (position: absolute) が当たり
  // 隣のボタンへ被さるため data-action 属性を使用する
  closeBtn.dataset.action = "close";

  const findActions = document.createElement("div");
  findActions.className = "cm-vsc-actions";
  findActions.append(countLabel, prevBtn, nextBtn, scopeBtn, closeBtn);
  rowFind.append(replaceToggleBtn, findBox, findActions);

  // --- 2行目：置換入力（置換モード ON 時のみ表示）＋ 置換 / 全置換 / 全選択 ---
  const rowReplace = document.createElement("div");
  rowReplace.className = "cm-vsc-row cm-vsc-row-replace";

  const replaceBox = document.createElement("div");
  replaceBox.className = "cm-vsc-input-wrap";

  const replaceInput = document.createElement("input");
  replaceInput.type = "text";
  replaceInput.className = "cm-vsc-input";
  replaceInput.placeholder = "置換後...";
  replaceInput.setAttribute("data-replace-field", "true");
  replaceBox.append(replaceInput);

  const makeActionBtn = (
    text: string,
    title: string,
    onClick: () => void,
    extraClass = "",
  ): HTMLButtonElement => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.tabIndex = -1;
    btn.className = extraClass ? `cm-vsc-btn ${extraClass}` : "cm-vsc-btn";
    btn.textContent = text;
    btn.title = title;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      onClick();
    });
    return btn;
  };

  const runReplaceOne = () => {
    commitQuery();
    const q = getSearchQuery(view.state);
    if (!q.valid) return;
    const before = view.state.doc.toString();
    // 1回目でまだ一致箇所を選択していない場合は、即座に最初のマッチを選択してから置換する
    const sel = view.state.selection.main;
    const stats = computeMatchStats(view.state, q, 2000);
    if (stats.total === 0) {
      setFlash("一致する箇所がありません", "warn", 1600);
      return;
    }
    if (stats.current === 0) {
      findNextCentered(view);
      // 選択後にそのまま1件置換まで完了させる（1クリック空振り防止）
      if (view.state.selection.main.from !== sel.from || view.state.selection.main.to !== sel.to) {
        replaceNext(view);
        scrollSearchMatchIntoView(view);
      }
    } else {
      replaceNext(view);
      scrollSearchMatchIntoView(view);
    }
    if (view.state.doc.toString() !== before) {
      setFlash("1件置換しました", "info", 1400);
    }
  };

  const runReplaceAll = () => {
    commitQuery();
    const q = getSearchQuery(view.state);
    if (!q.valid) return;
    const stats = computeMatchStats(view.state, q, 10000);
    if (stats.total === 0) {
      setFlash("一致する箇所がありません", "warn", 1600);
      return;
    }
    const ok = replaceAll(view);
    if (ok) {
      const activeScope = view.state.field(searchScopeField, false);
      const label = activeScope ? "選択範囲内の " : "";
      const cnt = stats.overflow ? "10000+" : String(stats.total);
      setFlash(`${label}${cnt}件を置換しました (Ctrl+Z で戻せます)`, "info", 2400);
    }
  };

  const replaceBtn = makeActionBtn("置換", "1件置換して次へ (Enter)", runReplaceOne);
  const replaceAllBtn = makeActionBtn(
    "全置換",
    "一致箇所をすべて置換 (Ctrl/⌘+Enter)",
    runReplaceAll,
    "cm-vsc-btn-primary",
  );
  const selectAllBtn = makeActionBtn(
    "全選択",
    "一致箇所をすべてマルチカーソル選択",
    () => {
      commitQuery();
      selectMatches(view);
      view.focus();
    },
  );

  const replaceActions = document.createElement("div");
  replaceActions.className = "cm-vsc-actions";
  replaceActions.append(replaceBtn, replaceAllBtn, selectAllBtn);
  rowReplace.append(replaceBox, replaceActions);

  // --- 3行目（条件付き表示）：選択範囲ロック状態バー or 操作フィードバック ---
  const statusBar = document.createElement("div");
  statusBar.className = "cm-vsc-status";

  const statusText = document.createElement("span");
  statusText.className = "cm-vsc-status-text";

  const statusBtns = document.createElement("div");
  statusBtns.className = "cm-vsc-status-btns";

  const rebindScopeBtn = document.createElement("button");
  rebindScopeBtn.type = "button";
  rebindScopeBtn.tabIndex = -1;
  rebindScopeBtn.className = "cm-vsc-chip-btn";
  rebindScopeBtn.textContent = "今の選択に変更";
  rebindScopeBtn.addEventListener("mousedown", (e) => e.preventDefault());
  rebindScopeBtn.addEventListener("click", (e) => {
    e.preventDefault();
    const sel = view.state.selection.main;
    if (!sel.empty) {
      commitQuery({ from: sel.from, to: sel.to });
    }
  });

  const clearScopeBtn = document.createElement("button");
  clearScopeBtn.type = "button";
  clearScopeBtn.tabIndex = -1;
  clearScopeBtn.className = "cm-vsc-chip-btn";
  clearScopeBtn.textContent = "範囲解除";
  clearScopeBtn.addEventListener("mousedown", (e) => e.preventDefault());
  clearScopeBtn.addEventListener("click", (e) => {
    e.preventDefault();
    commitQuery(null);
  });

  statusBtns.append(rebindScopeBtn, clearScopeBtn);
  statusBar.append(statusText, statusBtns);

  dom.append(rowFind, rowReplace, statusBar);

  // キーボード操作（Tab で検索⇔置換へ即移動、Enter で検索/置換、Mod+Enter で全置換）
  searchInput.addEventListener("input", () => commitQuery());
  replaceInput.addEventListener("input", () => commitQuery());

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitQuery();
      if (e.shiftKey) findPreviousCentered(view);
      else findNextCentered(view);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
    }
  });

  replaceInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) {
        runReplaceAll();
      } else {
        runReplaceOne();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
    }
  });

  const renderStatusBar = (state: EditorState) => {
    const scope = state.field(searchScopeField, false) ?? null;
    const inScope = scope !== null && scope.to > scope.from;
    const sel = state.selection.main;
    const hasDifferentSel =
      inScope &&
      scope !== null &&
      !sel.empty &&
      (sel.from !== scope.from || sel.to !== scope.to) &&
      // 検索マッチ自身の選択（1箇所だけ選択）で誤表示しないよう、選択が範囲外または複数行のときに表示
      (sel.from < scope.from ||
        sel.to > scope.to ||
        state.doc.lineAt(sel.from).number !== state.doc.lineAt(sel.to).number);

    if (flashMessage) {
      statusBar.style.display = "flex";
      statusBar.className = `cm-vsc-status is-${flashMessage.kind}`;
      statusText.textContent = flashMessage.text;
      statusBtns.style.display = "none";
      return;
    }

    if (inScope && scope) {
      const sLine = state.doc.lineAt(scope.from).number;
      const eLine = state.doc.lineAt(scope.to).number;
      const lineCount = eLine - sLine + 1;
      const rangeStr = sLine === eLine ? `L${sLine}` : `L${sLine}〜L${eLine} (${lineCount}行)`;
      statusBar.style.display = "flex";
      statusBar.className = "cm-vsc-status is-scope";
      statusText.textContent = `選択範囲のみ対象: ${rangeStr}`;
      statusBtns.style.display = "flex";
      rebindScopeBtn.style.display = hasDifferentSel ? "inline-flex" : "none";
      clearScopeBtn.style.display = "inline-flex";
      return;
    }

    statusBar.style.display = "none";
  };

  const syncFromState = (state: EditorState) => {
    const q = getSearchQuery(state);
    if (document.activeElement !== searchInput && searchInput.value !== q.search) {
      searchInput.value = q.search;
    }
    if (document.activeElement !== replaceInput && replaceInput.value !== q.replace) {
      replaceInput.value = q.replace;
    }
    optCase = q.caseSensitive;
    optRegex = q.regexp;
    optWord = q.wholeWord;
    caseBtn.classList.toggle("is-active", optCase);
    wordBtn.classList.toggle("is-active", optWord);
    regexBtn.classList.toggle("is-active", optRegex);

    const scope = state.field(searchScopeField, false) ?? null;
    const inScope = scope !== null && scope.to > scope.from;
    scopeBtn.classList.toggle("is-active", inScope);
    replaceAllBtn.textContent = inScope ? "範囲全置換" : "全置換";
    replaceAllBtn.classList.toggle("is-scope", inScope);

    const replaceMode = state.field(searchReplaceModeField, false) ?? false;
    rowReplace.style.display = replaceMode ? "flex" : "none";
    replaceToggleBtn.classList.toggle("is-open", replaceMode);
    replaceToggleBtn.setAttribute("aria-expanded", String(replaceMode));

    if (!q.search) {
      countLabel.textContent = "";
      countLabel.classList.remove("is-zero", "is-invalid");
    } else if (!q.valid) {
      countLabel.textContent = "エラー";
      countLabel.classList.remove("is-zero");
      countLabel.classList.add("is-invalid");
    } else {
      const stats = computeMatchStats(state, q, 999);
      const totalStr = stats.overflow ? "999+" : String(stats.total);
      countLabel.textContent =
        stats.total === 0
          ? "0件"
          : stats.current > 0
            ? `${stats.current}/${totalStr}`
            : `${totalStr}件`;
      countLabel.classList.remove("is-invalid");
      countLabel.classList.toggle("is-zero", stats.total === 0);
    }

    renderStatusBar(state);
  };

  syncFromState(view.state);

  return {
    dom,
    top: true,
    mount() {
      // パネルが開かれた直後に検索入力欄へ確実にフォーカスする
      window.requestAnimationFrame(() => {
        const replaceMode = view.state.field(searchReplaceModeField, false) ?? false;
        const hasQuery = Boolean(getSearchQuery(view.state).search);
        const target = replaceMode && hasQuery ? replaceInput : searchInput;
        target.focus();
        target.select();
      });
    },
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.some((t) =>
          t.effects.some(
            (e) =>
              e.is(setSearchQuery) ||
              e.is(setSearchScopeEffect) ||
              e.is(setSearchReplaceModeEffect),
          ),
        )
      ) {
        syncFromState(update.state);
      }
    },
    destroy() {
      if (flashTimer !== null) window.clearTimeout(flashTimer);
      queueMicrotask(() => {
        const effects: StateEffect<unknown>[] = [];
        if (view.state.field(searchScopeField, false)) {
          effects.push(setSearchScopeEffect.of(null));
        }
        if (view.state.field(searchReplaceModeField, false)) {
          effects.push(setSearchReplaceModeEffect.of(false));
        }
        if (effects.length > 0) {
          view.dispatch({ effects });
        }
      });
    },
  };
}

/** 選択範囲内検索・置換対応の検索拡張一式 */
export function scopedSearchExtension(): Extension {
  return [
    searchScopeField,
    searchReplaceModeField,
    search({
      top: true,
      createPanel: createCustomSearchPanel,
    }),
  ];
}

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  Compartment,
  EditorState,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  ViewPlugin,
  type ViewUpdate,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  redo,
  selectAll,
  undo,
} from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import {
  findNextCentered,
  findPreviousCentered,
  openScopedReplacePanel,
  openScopedSearchPanel,
  scopedSearchExtension,
  setSearchScopeEffect,
} from "./editorSearchPanel";
import { computeLineDiff, type LineDiffKind } from "../utils/lineDiff";
import type { Diagnostic } from "../types/nc";
import { resolveEditorFontFamily } from "../types/preferences";

export interface EditorSelectionInfo {
  from: number;
  to: number;
  lineNumber: number;
  endLineNumber: number;
  selectedChars: number;
}

export interface EditorViewState {
  scrollTop: number;
  scrollLeft: number;
  anchor: number;
  head: number;
}

export interface NcEditorHandle {
  getSelectionInfo: () => EditorSelectionInfo;
  getSelectedText: () => { from: number; to: number; text: string } | null;
  getViewState: () => EditorViewState | null;
  insertAtSelection: (text: string) => boolean;
  appendToEnd: (text: string) => boolean;
  replaceRange: (from: number, to: number, text: string) => boolean;
  replaceEntireDocument: (nextText: string) => boolean;
  scrollToTop: () => void;
  scrollToLineTop: (lineNumber: number) => void;
  undo: () => void;
  redo: () => void;
  openSearch: (openReplace?: boolean) => void;
  selectAll: () => void;
}

export interface EditorExtensionMenuItem {
  id: string;
  label: string;
  badge?: string;
  onClick: () => void;
}

interface NcEditorProps {
  value: string;
  /** 保存済みの確定テキスト（指定時、保存前の変更箇所をガター＆行ハイライト表示） */
  savedValue?: string;
  onChange: (value: string) => void;
  documentKey?: number;
  initialViewState?: EditorViewState | null;
  fontSize?: number;
  fontFamily?: string;
  wordWrap?: boolean;
  followTrace?: boolean;
  activeLine: number | null;
  diagnostics: Diagnostic[];
  breakpoints: number[];
  onToggleBreakpoint: (lineNumber: number) => void;
  onLineClick?: (lineNumber: number) => void;
  onExplicitLineJump?: (lineNumber: number) => void;
  onSelectionChange?: (info: EditorSelectionInfo) => void;
  extensionMenuItems?: EditorExtensionMenuItem[];
}

// 外部から現在トレース行・診断行・ブレイクポイント・未保存変更行をエディタへ反映する StateEffect
const setTraceLineEffect = StateEffect.define<number | null>();
const setDiagnosticsEffect = StateEffect.define<Diagnostic[]>();
const setBreakpointsEffect = StateEffect.define<number[]>();
const setDiffLinesEffect = StateEffect.define<Array<[number, LineDiffKind]>>();

class DiffBarMarker extends GutterMarker {
  readonly kind: LineDiffKind;
  constructor(kind: LineDiffKind) {
    super();
    this.kind = kind;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className =
      this.kind === "added"
        ? "cm-diff-bar cm-diff-bar-added"
        : this.kind === "modified"
          ? "cm-diff-bar cm-diff-bar-modified"
          : "cm-diff-bar cm-diff-bar-deleted";
    el.title =
      this.kind === "added"
        ? "未保存の追加行"
        : this.kind === "modified"
          ? "未保存の変更行"
          : "未保存の削除箇所";
    return el;
  }
}

const diffAddedMarker = new DiffBarMarker("added");
const diffModifiedMarker = new DiffBarMarker("modified");
const diffDeletedMarker = new DiffBarMarker("deleted_above");
const diffSpacerMarker = new DiffBarMarker("modified");

const diffGutterStateField = StateField.define<RangeSet<GutterMarker>>({
  create() {
    return RangeSet.empty;
  },
  update(set, tr) {
    set = set.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setDiffLinesEffect)) {
        if (eff.value.length === 0) return RangeSet.empty;
        const builder = new RangeSetBuilder<GutterMarker>();
        for (const [lineNo, kind] of eff.value) {
          if (lineNo >= 1 && lineNo <= tr.state.doc.lines) {
            const line = tr.state.doc.line(lineNo);
            const marker =
              kind === "added"
                ? diffAddedMarker
                : kind === "modified"
                  ? diffModifiedMarker
                  : diffDeletedMarker;
            builder.add(line.from, line.from, marker);
          }
        }
        return builder.finish();
      }
    }
    return set;
  },
});

const diffLineDecorField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    decos = decos.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setDiffLinesEffect)) {
        if (eff.value.length === 0) return Decoration.none;
        const builder = new RangeSetBuilder<Decoration>();
        for (const [lineNo, kind] of eff.value) {
          if (lineNo >= 1 && lineNo <= tr.state.doc.lines) {
            const line = tr.state.doc.line(lineNo);
            const cls =
              kind === "added"
                ? "cm-diff-added-line"
                : kind === "modified"
                  ? "cm-diff-modified-line"
                  : "cm-diff-deleted-line";
            builder.add(line.from, line.from, Decoration.line({ class: cls }));
          }
        }
        return builder.finish();
      }
    }
    return decos;
  },
  provide: (f) => EditorView.decorations.from(f),
});

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bp-dot";
    el.title = "ブレイクポイント（クリックで解除）";
    return el;
  }
}

const bpMarker = new BreakpointMarker();

const breakpointStateField = StateField.define<RangeSet<GutterMarker>>({
  create() {
    return RangeSet.empty;
  },
  update(set, tr) {
    set = set.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setBreakpointsEffect)) {
        const sorted = [...eff.value].sort((a, b) => a - b);
        const builder = new RangeSetBuilder<GutterMarker>();
        for (const lineNo of sorted) {
          if (lineNo >= 1 && lineNo <= tr.state.doc.lines) {
            const line = tr.state.doc.line(lineNo);
            builder.add(line.from, line.from, bpMarker);
          }
        }
        return builder.finish();
      }
    }
    return set;
  },
});

const traceLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    decos = decos.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setTraceLineEffect)) {
        const lineNo = eff.value;
        if (lineNo !== null && lineNo >= 1 && lineNo <= tr.state.doc.lines) {
          const line = tr.state.doc.line(lineNo);
          const builder = new RangeSetBuilder<Decoration>();
          builder.add(
            line.from,
            line.from,
            Decoration.line({ class: "cm-trace-active-line" }),
          );
          return builder.finish();
        }
        return Decoration.none;
      }
    }
    return decos;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const diagnosticsLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    decos = decos.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setDiagnosticsEffect)) {
        const lineSeverity = new Map<number, "error" | "warning">();
        for (const d of eff.value) {
          if (d.severity === "error") {
            lineSeverity.set(d.lineNumber, "error");
          } else if (d.severity === "warning" && lineSeverity.get(d.lineNumber) !== "error") {
            lineSeverity.set(d.lineNumber, "warning");
          }
        }
        const sorted = Array.from(lineSeverity.entries()).sort((a, b) => a[0] - b[0]);
        const builder = new RangeSetBuilder<Decoration>();
        for (const [lineNo, sev] of sorted) {
          if (lineNo >= 1 && lineNo <= tr.state.doc.lines) {
            const line = tr.state.doc.line(lineNo);
            builder.add(
              line.from,
              line.from,
              Decoration.line({
                class: sev === "error" ? "cm-diag-error-line" : "cm-diag-warn-line",
              }),
            );
          }
        }
        return builder.finish();
      }
    }
    return decos;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// FANUC Gコード＋カスタムマクロB トークンハイライト（可視範囲のみ高速処理）
const TOKEN_REGEX =
  /(\([^)]*\)|;.*$|#\d+|\b(?:WHILE|DO|END|IF|THEN|GOTO|EQ|NE|GT|LT|GE|LE|AND|OR|XOR|MOD|SIN|COS|TAN|ASIN|ACOS|ATAN|SQRT|ABS|ROUND|FIX|FUP|LN|EXP)\b|\b[Oo]\d+\b|\b[Nn]\d+\b|\b[Gg]\d+(?:\.\d+)?|\b[Mm]\d+(?:\.\d+)?|\b[Xx](?:[+-]?\d*\.?\d+|#\d+)|\b[Yy](?:[+-]?\d*\.?\d+|#\d+)|\b[Zz](?:[+-]?\d*\.?\d+|#\d+)|\b[IiJjKkRr](?:[+-]?\d*\.?\d+|#\d+)|\b[FfSsTtHhDdPpQqLlAaBb](?:[+-]?\d*\.?\d+|#\d+))/gi;

const MACRO_KEYWORDS = new Set([
  "WHILE",
  "DO",
  "END",
  "IF",
  "THEN",
  "GOTO",
  "EQ",
  "NE",
  "GT",
  "LT",
  "GE",
  "LE",
  "AND",
  "OR",
  "XOR",
  "MOD",
  "SIN",
  "COS",
  "TAN",
  "ASIN",
  "ACOS",
  "ATAN",
  "SQRT",
  "ABS",
  "ROUND",
  "FIX",
  "FUP",
  "LN",
  "EXP",
]);

function buildGcodeDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const text = line.text;
      TOKEN_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = TOKEN_REGEX.exec(text)) !== null) {
        const tok = match[0];
        const start = line.from + match.index;
        const end = start + tok.length;
        let cls = "";
        if (tok.startsWith("(") || tok.startsWith(";")) {
          cls = "nc-tok-comment";
        } else if (tok.startsWith("#")) {
          cls = "nc-tok-macro-var";
        } else if (MACRO_KEYWORDS.has(tok.toUpperCase())) {
          cls = "nc-tok-macro-kw";
        } else {
          const ch = tok[0].toUpperCase();
          if (ch === "G") cls = "nc-tok-g";
          else if (ch === "M") cls = "nc-tok-m";
          else if (ch === "X") cls = "nc-tok-axis-x";
          else if (ch === "Y") cls = "nc-tok-axis-y";
          else if (ch === "Z") cls = "nc-tok-axis-z";
          else if (ch === "I" || ch === "J" || ch === "K" || ch === "R") cls = "nc-tok-ijk";
          else if (ch === "O" || ch === "N") cls = "nc-tok-prog";
          else cls = "nc-tok-param";
        }
        if (cls) {
          builder.add(start, end, Decoration.mark({ class: cls }));
        }
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const gcodeHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildGcodeDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildGcodeDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

const vscodeDarkTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#1e1e1e",
      color: "#d4d4d4",
    },
    ".cm-content": {
      caretColor: "#aeafad",
      padding: "6px 0",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#aeafad",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "#264f78",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.04)",
    },
  },
  { dark: true },
);

const JAPANESE_SEARCH_PHRASES = EditorState.phrases.of({
  Find: "検索文字列",
  Replace: "置換後文字列",
  next: "次へ",
  previous: "前へ",
  all: "全選択",
  "match case": "大小区別",
  regexp: "正規表現",
  "by word": "単語単位",
  replace: "置換",
  "replace all": "全置換",
  close: "閉じる",
});

export const NcEditor = forwardRef<NcEditorHandle, NcEditorProps>(
  (
    {
      value,
      savedValue,
      onChange,
      documentKey = 0,
      initialViewState = null,
      fontSize = 13,
      fontFamily = "",
      wordWrap = false,
      followTrace = true,
      activeLine,
      diagnostics,
      breakpoints,
      onToggleBreakpoint,
      onLineClick,
      onExplicitLineJump,
      onSelectionChange,
      extensionMenuItems = [],
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const wordWrapCompartmentRef = useRef<Compartment | null>(null);
    const historyCompartmentRef = useRef<Compartment | null>(null);
    const onChangeRef = useRef(onChange);
    const onLineClickRef = useRef(onLineClick);
    const onExplicitLineJumpRef = useRef(onExplicitLineJump);
    const onToggleBpRef = useRef(onToggleBreakpoint);
    const onSelectionChangeRef = useRef(onSelectionChange);
    const suppressEmitRef = useRef(false);
    const prevDocKeyRef = useRef<number>(documentKey);

    onChangeRef.current = onChange;
    onLineClickRef.current = onLineClick;
    onExplicitLineJumpRef.current = onExplicitLineJump;
    onToggleBpRef.current = onToggleBreakpoint;
    onSelectionChangeRef.current = onSelectionChange;

    const readSelectionInfo = (view: EditorView): EditorSelectionInfo => {
      const sel = view.state.selection.main;
      const startLine = view.state.doc.lineAt(sel.from).number;
      const endLine = view.state.doc.lineAt(sel.to).number;
      return {
        from: sel.from,
        to: sel.to,
        lineNumber: startLine,
        endLineNumber: endLine,
        selectedChars: Math.abs(sel.to - sel.from),
      };
    };

    /**
     * テキスト全体の丸ごと置換 (0..doc.length) によるカーソル末尾飛び・Undo時ジャンプを防ぐため、
     * 改行コードを CodeMirror 内部形式 (LF) へ正規化したうえで最小 ChangeSpec 群を生成し、
     * 元のカーソル行・列とスクロール位置を維持して反映する。
     */
    const dispatchPreservingCursor = (
      view: EditorView,
      nextText: string,
      userEvent?: string,
    ) => {
      const normalizedNext = nextText.replace(/\r\n?/g, "\n");
      const oldText = view.state.doc.toString();
      if (oldText === normalizedNext) return;

      const prevSel = view.state.selection.main;
      const prevAnchorLine = view.state.doc.lineAt(prevSel.anchor);
      const prevHeadLine = view.state.doc.lineAt(prevSel.head);
      const anchorLineNum = prevAnchorLine.number;
      const anchorCol = prevSel.anchor - prevAnchorLine.from;
      const headLineNum = prevHeadLine.number;
      const headCol = prevSel.head - prevHeadLine.from;
      const prevScrollTop = view.scrollDOM.scrollTop;
      const prevScrollLeft = view.scrollDOM.scrollLeft;

      // 変更箇所のみを抽出（同サイズ行数なら行単位の局所変更、行数変化時は共通前後を削った最小範囲）
      const oldLines = oldText.split("\n");
      const newLines = normalizedNext.split("\n");
      const changes: Array<{ from: number; to: number; insert: string }> = [];

      if (oldLines.length === newLines.length) {
        let pos = 0;
        for (let i = 0; i < oldLines.length; i++) {
          const oLine = oldLines[i];
          const nLine = newLines[i];
          if (oLine !== nLine) {
            changes.push({ from: pos, to: pos + oLine.length, insert: nLine });
          }
          pos += oLine.length + 1;
        }
      } else {
        let prefix = 0;
        const minLen = Math.min(oldText.length, normalizedNext.length);
        while (prefix < minLen && oldText.charCodeAt(prefix) === normalizedNext.charCodeAt(prefix)) {
          prefix++;
        }
        let suffix = 0;
        while (
          suffix < minLen - prefix &&
          oldText.charCodeAt(oldText.length - 1 - suffix) ===
            normalizedNext.charCodeAt(normalizedNext.length - 1 - suffix)
        ) {
          suffix++;
        }
        changes.push({
          from: prefix,
          to: oldText.length - suffix,
          insert: normalizedNext.slice(prefix, normalizedNext.length - suffix),
        });
      }

      if (changes.length === 0) return;

      // 変更後テキストで元の行・列に相当する安全なオフセットを算出
      const resolveOffset = (lineNum1: number, col: number): number => {
        const idx = Math.max(0, Math.min(newLines.length - 1, lineNum1 - 1));
        let off = 0;
        for (let i = 0; i < idx; i++) {
          off += newLines[i].length + 1;
        }
        return off + Math.max(0, Math.min(newLines[idx].length, col));
      };

      const nextAnchor = resolveOffset(anchorLineNum, anchorCol);
      const nextHead = resolveOffset(headLineNum, headCol);

      view.dispatch({
        changes,
        selection: { anchor: nextAnchor, head: nextHead },
        ...(userEvent ? { userEvent } : {}),
      });

      view.scrollDOM.scrollTop = prevScrollTop;
      view.scrollDOM.scrollLeft = prevScrollLeft;
      window.requestAnimationFrame(() => {
        if (viewRef.current === view) {
          view.scrollDOM.scrollTop = prevScrollTop;
          view.scrollDOM.scrollLeft = prevScrollLeft;
        }
      });
    };

    const performScrollToTop = (view: EditorView, resetHistory = false) => {
      const effects: StateEffect<unknown>[] = [
        EditorView.scrollIntoView(0, { y: "start" }),
        setSearchScopeEffect.of(null),
      ];
      if (resetHistory && historyCompartmentRef.current) {
        effects.push(historyCompartmentRef.current.reconfigure(history()));
      }
      view.dispatch({
        selection: { anchor: 0 },
        effects,
      });
      view.scrollDOM.scrollTop = 0;
      view.scrollDOM.scrollLeft = 0;
      window.requestAnimationFrame(() => {
        if (viewRef.current === view) {
          view.scrollDOM.scrollTop = 0;
          view.scrollDOM.scrollLeft = 0;
        }
      });
    };

    useImperativeHandle(
      ref,
      () => ({
        getSelectionInfo: () => {
          const view = viewRef.current;
          if (!view) {
            return { from: 0, to: 0, lineNumber: 1, endLineNumber: 1, selectedChars: 0 };
          }
          return readSelectionInfo(view);
        },
        getSelectedText: () => {
          const view = viewRef.current;
          if (!view) return null;
          const { from, to } = view.state.selection.main;
          if (from === to) return null;
          return {
            from,
            to,
            text: view.state.sliceDoc(from, to),
          };
        },
        getViewState: () => {
          const view = viewRef.current;
          if (!view) return null;
          const sel = view.state.selection.main;
          return {
            scrollTop: view.scrollDOM.scrollTop,
            scrollLeft: view.scrollDOM.scrollLeft,
            anchor: sel.anchor,
            head: sel.head,
          };
        },
        insertAtSelection: (text: string) => {
          const view = viewRef.current;
          if (!view) return false;
          const { from, to } = view.state.selection.main;
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.length },
            scrollIntoView: true,
          });
          view.focus();
          return true;
        },
        appendToEnd: (text: string) => {
          const view = viewRef.current;
          if (!view) return false;
          const len = view.state.doc.length;
          const needsNewline = len > 0 && !view.state.doc.sliceString(len - 1, len).endsWith("\n");
          const insertText = needsNewline ? `\n${text}` : text;
          view.dispatch({
            changes: { from: len, to: len, insert: insertText },
            selection: { anchor: len + insertText.length },
            scrollIntoView: true,
          });
          view.focus();
          return true;
        },
        replaceRange: (from: number, to: number, text: string) => {
          const view = viewRef.current;
          if (!view) return false;
          const docLen = view.state.doc.length;
          const safeFrom = Math.max(0, Math.min(from, docLen));
          const safeTo = Math.max(safeFrom, Math.min(to, docLen));
          view.dispatch({
            changes: { from: safeFrom, to: safeTo, insert: text },
            selection: { anchor: safeFrom, head: safeFrom + text.length },
            scrollIntoView: true,
          });
          view.focus();
          return true;
        },
        replaceEntireDocument: (nextText: string) => {
          const view = viewRef.current;
          if (!view) return false;
          dispatchPreservingCursor(view, nextText, "input.replace.batch");
          view.contentDOM.focus({ preventScroll: true });
          return true;
        },
        scrollToTop: () => {
          const view = viewRef.current;
          if (!view) return;
          performScrollToTop(view, false);
        },
        scrollToLineTop: (lineNumber: number) => {
          const view = viewRef.current;
          if (!view) return;
          const clamped = Math.max(1, Math.min(view.state.doc.lines, Math.round(lineNumber)));
          const line = view.state.doc.line(clamped);
          view.dispatch({
            selection: { anchor: line.from },
            effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 0 }),
          });
          window.requestAnimationFrame(() => {
            if (viewRef.current !== view) return;
            const ln = Math.max(1, Math.min(view.state.doc.lines, clamped));
            const targetLine = view.state.doc.line(ln);
            view.dispatch({
              effects: EditorView.scrollIntoView(targetLine.from, { y: "start", yMargin: 0 }),
            });
          });
        },
        undo: () => {
          const view = viewRef.current;
          if (!view) return;
          undo(view);
          view.focus();
        },
        redo: () => {
          const view = viewRef.current;
          if (!view) return;
          redo(view);
          view.focus();
        },
        openSearch: (openReplace = false) => {
          const view = viewRef.current;
          if (!view) return;
          openScopedSearchPanel(view, { openReplace });
        },
        selectAll: () => {
          const view = viewRef.current;
          if (!view) return;
          selectAll(view);
          view.focus();
        },
      }),
      [],
    );

  useEffect(() => {
    if (!containerRef.current) return;

    const breakpointGutter = gutter({
      class: "cm-breakpoint-gutter",
      markers: (v) => v.state.field(breakpointStateField),
      initialSpacer: () => bpMarker,
      domEventHandlers: {
        mousedown(view, line) {
          const lineNo = view.state.doc.lineAt(line.from).number;
          onToggleBpRef.current(lineNo);
          return true;
        },
      },
    });

    const diffGutter = gutter({
      class: "cm-diff-gutter",
      markers: (v) => v.state.field(diffGutterStateField),
      initialSpacer: () => diffSpacerMarker,
    });

    const wrapComp = new Compartment();
    wordWrapCompartmentRef.current = wrapComp;
    const histComp = new Compartment();
    historyCompartmentRef.current = histComp;

    const state = EditorState.create({
      doc: value,
      extensions: [
        breakpointStateField,
        breakpointGutter,
        lineNumbers(),
        diffGutterStateField,
        diffGutter,
        diffLineDecorField,
        highlightActiveLineGutter(),
        highlightActiveLine(),
        histComp.of(history()),
        JAPANESE_SEARCH_PHRASES,
        scopedSearchExtension(),
        EditorView.scrollMargins.of(() => ({ top: 28, bottom: 52 })),
        keymap.of([
          { key: "Mod-f", run: (v) => openScopedSearchPanel(v), scope: "editor search-panel" },
          { key: "Mod-h", run: openScopedReplacePanel, scope: "editor search-panel" },
          { key: "Mod-Alt-f", run: openScopedReplacePanel, scope: "editor search-panel" },
          {
            key: "F3",
            run: findNextCentered,
            shift: findPreviousCentered,
            scope: "editor search-panel",
          },
          {
            key: "Mod-g",
            run: findNextCentered,
            shift: findPreviousCentered,
            scope: "editor search-panel",
          },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        vscodeDarkTheme,
        wrapComp.of(wordWrap ? EditorView.lineWrapping : []),
        gcodeHighlightPlugin,
        traceLineField,
        diagnosticsLineField,
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !suppressEmitRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            onSelectionChangeRef.current?.(readSelectionInfo(update.view));
          }
          if (update.selectionSet && update.transactions.some((t) => t.isUserEvent("select"))) {
            const head = update.state.selection.main.head;
            const lineNo = update.state.doc.lineAt(head).number;
            onLineClickRef.current?.(lineNo);
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });
    viewRef.current = view;

    // タブ復帰時に保存済みのカーソル・スクロール位置があれば復元する
    if (initialViewState) {
      const docLen = view.state.doc.length;
      const anchor = Math.max(0, Math.min(initialViewState.anchor, docLen));
      const head = Math.max(0, Math.min(initialViewState.head, docLen));
      view.dispatch({ selection: { anchor, head } });
      window.requestAnimationFrame(() => {
        if (viewRef.current === view) {
          view.scrollDOM.scrollTop = initialViewState.scrollTop;
          view.scrollDOM.scrollLeft = initialViewState.scrollLeft;
        }
      });
    }

    onSelectionChangeRef.current?.(readSelectionInfo(view));

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // 初期化はマウント時のみ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外部からのソース更新を同期（CRLF を LF 正規化した上で、カーソル位置が末尾へ飛ばないよう最小差分で反映）
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    const normalizedValue = value.replace(/\r\n?/g, "\n");
    if (current !== normalizedValue) {
      suppressEmitRef.current = true;
      dispatchPreservingCursor(view, normalizedValue);
      suppressEmitRef.current = false;
    }
  }, [value]);

  // 新しくプログラムを開いた／新規作成したときに 1行目先頭へ頭出し＆履歴リセット
  useEffect(() => {
    if (documentKey === prevDocKeyRef.current) return;
    prevDocKeyRef.current = documentKey;
    const view = viewRef.current;
    if (!view) return;
    performScrollToTop(view, documentKey > 0);
    onSelectionChangeRef.current?.(readSelectionInfo(view));
  }, [documentKey]);

  // 保存済みテキスト (savedValue) と現在テキスト (value) の行差分をガター＆行背景へ反映
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (savedValue === undefined || savedValue === value) {
      view.dispatch({ effects: setDiffLinesEffect.of([]) });
      return;
    }
    const timer = window.setTimeout(() => {
      const v = viewRef.current;
      if (!v) return;
      const diff = computeLineDiff(savedValue, value);
      const sorted = Array.from(diff.lineChanges.entries()).sort((a, b) => a[0] - b[0]);
      v.dispatch({ effects: setDiffLinesEffect.of(sorted) });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [value, savedValue]);

  // 行の折り返し設定をリアルタイム反映
  useEffect(() => {
    const view = viewRef.current;
    const comp = wordWrapCompartmentRef.current;
    if (!view || !comp) return;
    view.dispatch({
      effects: comp.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap]);

  // 現在トレース行のハイライト＆自動スクロール
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const effects: StateEffect<unknown>[] = [setTraceLineEffect.of(activeLine)];
    if (
      followTrace &&
      activeLine !== null &&
      activeLine >= 1 &&
      activeLine <= view.state.doc.lines
    ) {
      const line = view.state.doc.line(activeLine);
      effects.push(EditorView.scrollIntoView(line.from, { y: "nearest" }));
    }
    view.dispatch({ effects });
  }, [activeLine, followTrace]);

  // 診断エラー・警告行のハイライト
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setDiagnosticsEffect.of(diagnostics) });
  }, [diagnostics]);

  // ブレイクポイント反映
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setBreakpointsEffect.of(breakpoints) });
  }, [breakpoints]);

  // プロ向けカスタム右クリックメニュー（ブラウザの「検証・再読み込み」を完全抑止）
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    lineNumber: number;
    hasSelection: boolean;
    hasBreakpoint: boolean;
  } | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", close, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", close);
    };
  }, [ctxMenu]);

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    // CodeMirror 内の検索入力ボックス（input）だけは通常の入力メニューを許可
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const view = viewRef.current;
    if (!view) return;
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
    const lineNumber = view.state.doc.lineAt(pos).number;
    const sel = view.state.selection.main;
    const hasSelection = sel.from !== sel.to;
    const menuW = 240;
    const extExtraH = extensionMenuItems.length > 0 ? 28 + extensionMenuItems.length * 28 : 0;
    const menuH = 272 + extExtraH;
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 8));
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 8));

    setCtxMenu({
      x,
      y,
      lineNumber,
      hasSelection,
      hasBreakpoint: breakpoints.includes(lineNumber),
    });
  };

  const runCopySelection = async () => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    const text = view.state.sliceDoc(from, to);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      document.execCommand("copy");
    }
  };

  const runCutSelection = async () => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    await runCopySelection();
    view.dispatch({
      changes: { from, to, insert: "" },
      selection: { anchor: from },
    });
    view.focus();
  };

  const runPasteAtSelection = async () => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
      view.focus();
    } catch {
      view.focus();
      document.execCommand("paste");
    }
  };

  const isMacOs = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const modKey = isMacOs ? "⌘" : "Ctrl+";

  // フォントサイズ・フォントファミリー変更時に CodeMirror の文字幅計測を即座に再計算
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const raf = window.requestAnimationFrame(() => {
      view.requestMeasure();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [fontSize, fontFamily]);

  const resolvedFontFamily = resolveEditorFontFamily(fontFamily);

  return (
    <div
      ref={containerRef}
      style={
        {
          "--nc-editor-font-size": `${fontSize}px`,
          "--nc-editor-font-family": resolvedFontFamily,
        } as React.CSSProperties
      }
      className="relative h-full w-full overflow-hidden"
      onContextMenu={handleContextMenu}
    >
      {ctxMenu && (
        <div
          className="fixed z-50 w-60 bg-[#252526] border border-[#3c3c3c] rounded-md shadow-2xl py-1 text-[11.5px] text-[#d4d4d4] select-none"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button
            disabled={!ctxMenu.hasSelection}
            onClick={() => {
              setCtxMenu(null);
              void runCutSelection();
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#d4d4d4]"
          >
            <span>切り取り</span>
            <span className="text-[10px] font-mono text-[#8e95a2]">{modKey}X</span>
          </button>
          <button
            disabled={!ctxMenu.hasSelection}
            onClick={() => {
              setCtxMenu(null);
              void runCopySelection();
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#d4d4d4]"
          >
            <span>コピー</span>
            <span className="text-[10px] font-mono text-[#8e95a2]">{modKey}C</span>
          </button>
          <button
            onClick={() => {
              setCtxMenu(null);
              void runPasteAtSelection();
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white"
          >
            <span>貼り付け</span>
            <span className="text-[10px] font-mono text-[#8e95a2]">{modKey}V</span>
          </button>
          <button
            onClick={() => {
              setCtxMenu(null);
              const view = viewRef.current;
              if (view) {
                selectAll(view);
                view.focus();
              }
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white"
          >
            <span>すべて選択</span>
            <span className="text-[10px] font-mono text-[#8e95a2]">{modKey}A</span>
          </button>

          <div className="my-1 border-t border-[#323233]" />

          <button
            onClick={() => {
              setCtxMenu(null);
              const view = viewRef.current;
              if (view) {
                undo(view);
                view.focus();
              }
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white"
          >
            <span>元に戻す</span>
            <span className="text-[10px] font-mono text-[#8e95a2]">{modKey}Z</span>
          </button>
          <button
            onClick={() => {
              setCtxMenu(null);
              const view = viewRef.current;
              if (view) {
                redo(view);
                view.focus();
              }
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white"
          >
            <span>やり直し</span>
            <span className="text-[10px] font-mono text-[#8e95a2]">{modKey}Y</span>
          </button>

          <div className="my-1 border-t border-[#323233]" />

          <button
            onClick={() => {
              setCtxMenu(null);
              const view = viewRef.current;
              if (view) {
                openScopedSearchPanel(view);
              }
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white"
          >
            <span>検索・置換...</span>
            <span className="text-[10px] font-mono text-[#8e95a2]">{modKey}F</span>
          </button>
          <button
            onClick={() => {
              const ln = ctxMenu.lineNumber;
              setCtxMenu(null);
              (onExplicitLineJumpRef.current ?? onLineClickRef.current)?.(ln);
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white"
          >
            <span>行 {ctxMenu.lineNumber} を3Dビューで表示</span>
          </button>
          <button
            onClick={() => {
              const ln = ctxMenu.lineNumber;
              setCtxMenu(null);
              onToggleBreakpoint(ln);
            }}
            className="w-full px-3 py-1 flex items-center justify-between hover:bg-[#094771] hover:text-white"
          >
            <span>
              行 {ctxMenu.lineNumber} のブレイクポイントを{ctxMenu.hasBreakpoint ? "解除" : "設定"}
            </span>
          </button>

          {extensionMenuItems.length > 0 && (
            <>
              <div className="my-1 border-t border-[#323233]" />
              <div className="px-3 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-[#7c8594]">
                拡張機能
              </div>
              {extensionMenuItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setCtxMenu(null);
                    item.onClick();
                  }}
                  className="w-full px-3 py-1 flex items-center justify-between gap-2 hover:bg-[#094771] hover:text-white"
                >
                  <span className="truncate text-[#7dd3fc]">{item.label}</span>
                  {item.badge && (
                    <span className="px-1 py-0 rounded bg-[#0c4a6e]/70 border border-[#38bdf8]/40 font-mono text-[9.5px] text-[#bae6fd] shrink-0">
                      {item.badge}
                    </span>
                  )}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
  },
);

NcEditor.displayName = "NcEditor";

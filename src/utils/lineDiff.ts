export type LineDiffKind = "added" | "modified" | "deleted_above";

export interface LineDiffResult {
  /** 1-based 行番号 -> 変更種別 */
  lineChanges: Map<number, LineDiffKind>;
  /** 変更・追加された行数（バッジ表示用） */
  changedLineCount: number;
}

/**
 * 保存済みテキスト (savedText) と現在テキスト (currentText) の行単位差分を高速算出する。
 * 前後の共通行を O(N) で除外したうえで、変更区間のみ LCS で厳密判定するため
 * 数万行の NC プログラムでも 1〜2ms 程度で動作する。
 */
export function computeLineDiff(savedText: string, currentText: string): LineDiffResult {
  const lineChanges = new Map<number, LineDiffKind>();
  if (savedText === currentText) {
    return { lineChanges, changedLineCount: 0 };
  }

  const oldLines = savedText.replace(/\r\n/g, "\n").split("\n");
  const newLines = currentText.replace(/\r\n/g, "\n").split("\n");
  const oldLen = oldLines.length;
  const newLen = newLines.length;

  // 1. 先頭・末尾の共通行をスキップ
  let prefix = 0;
  const minLen = Math.min(oldLen, newLen);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldLines[oldLen - 1 - suffix] === newLines[newLen - 1 - suffix]
  ) {
    suffix++;
  }

  const oldMidStart = prefix;
  const oldMidEnd = oldLen - suffix;
  const newMidStart = prefix;
  const newMidEnd = newLen - suffix;

  const m = oldMidEnd - oldMidStart;
  const n = newMidEnd - newMidStart;

  if (m === 0 && n === 0) {
    return { lineChanges, changedLineCount: 0 };
  }

  // 純粋な追加のみ
  if (m === 0) {
    for (let j = 0; j < n; j++) {
      lineChanges.set(newMidStart + j + 1, "added");
    }
    return { lineChanges, changedLineCount: n };
  }

  // 純粋な削除のみ
  if (n === 0) {
    const markerLine = Math.min(newLen, newMidStart + 1);
    if (markerLine >= 1) {
      lineChanges.set(markerLine, "deleted_above");
    }
    return { lineChanges, changedLineCount: 1 };
  }

  // 変更区間が大きい場合（一括置換など）の O(N) 高速フォールバック
  if (m * n > 120_000) {
    const overlap = Math.min(m, n);
    let count = 0;
    for (let i = 0; i < overlap; i++) {
      if (oldLines[oldMidStart + i] !== newLines[newMidStart + i]) {
        lineChanges.set(newMidStart + i + 1, "modified");
        count++;
      }
    }
    for (let j = overlap; j < n; j++) {
      lineChanges.set(newMidStart + j + 1, "added");
      count++;
    }
    if (m > n && count === 0) {
      const markerLine = Math.min(newLen, newMidStart + n + 1);
      lineChanges.set(markerLine, "deleted_above");
      count = 1;
    }
    return { lineChanges, changedLineCount: count };
  }

  // 2. 変更区間に対して LCS DP テーブルを構築
  const stride = n + 1;
  const dp = new Int32Array((m + 1) * stride);
  for (let i = m - 1; i >= 0; i--) {
    const oLine = oldLines[oldMidStart + i];
    const row = i * stride;
    const nextRow = (i + 1) * stride;
    for (let j = n - 1; j >= 0; j--) {
      if (oLine === newLines[newMidStart + j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  // 3. バックトラックして連続する削除・追加の塊を modified / added / deleted_above に分類
  let i = 0;
  let j = 0;
  let changedLineCount = 0;

  while (i < m || j < n) {
    if (i < m && j < n && oldLines[oldMidStart + i] === newLines[newMidStart + j]) {
      i++;
      j++;
      continue;
    }

    const delStart = i;
    const insStart = j;

    while (i < m || j < n) {
      if (i < m && j < n && oldLines[oldMidStart + i] === newLines[newMidStart + j]) {
        break;
      }
      if (i < m && (j === n || dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)])) {
        i++;
      } else {
        j++;
      }
    }

    const delCount = i - delStart;
    const insCount = j - insStart;

    if (delCount > 0 && insCount > 0) {
      // 削除と追加が同じ位置にある → 重なる分を modified、余った追加分を added
      const modCount = Math.min(delCount, insCount);
      for (let k = 0; k < modCount; k++) {
        lineChanges.set(newMidStart + insStart + k + 1, "modified");
        changedLineCount++;
      }
      for (let k = modCount; k < insCount; k++) {
        lineChanges.set(newMidStart + insStart + k + 1, "added");
        changedLineCount++;
      }
    } else if (insCount > 0) {
      for (let k = 0; k < insCount; k++) {
        lineChanges.set(newMidStart + insStart + k + 1, "added");
        changedLineCount++;
      }
    } else if (delCount > 0) {
      const markerLine = Math.min(newLen, newMidStart + insStart + 1);
      if (markerLine >= 1 && !lineChanges.has(markerLine)) {
        lineChanges.set(markerLine, "deleted_above");
        changedLineCount++;
      }
    }
  }

  return { lineChanges, changedLineCount };
}

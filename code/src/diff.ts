export interface DiffLine {
  kind: 'eq' | 'add' | 'del';
  text: string;
  oldLine?: number;
  newLine?: number;
}

/** Simple deterministic line-level LCS diff (bounded for huge files). */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  if (a.length * b.length > 400_000) {
    return [
      ...a.map((text, idx) => ({ kind: 'del' as const, text, oldLine: idx + 1 })),
      ...b.map((text, idx) => ({ kind: 'add' as const, text, newLine: idx + 1 })),
    ];
  }
  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: 'eq', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', text: a[i], oldLine: i + 1 });
      i++;
    } else {
      out.push({ kind: 'add', text: b[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ kind: 'del', text: a[i], oldLine: i + 1 });
    i++;
  }
  while (j < n) {
    out.push({ kind: 'add', text: b[j], newLine: j + 1 });
    j++;
  }
  return out;
}

export function formatUnifiedDiff(before: string, after: string, labelBefore: string, labelAfter: string): string {
  const lines = computeLineDiff(before, after);
  const changed = lines.filter((l) => l.kind !== 'eq').length;
  const header = `--- ${labelBefore}\n+++ ${labelAfter}\n@@ 共 ${changed} 行差异 @@`;
  const body = lines.map((l) => `${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '} ${l.text}`).join('\n');
  return `${header}\n${body}`;
}

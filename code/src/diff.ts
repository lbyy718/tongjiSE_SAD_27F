import { diffLines } from 'diff';

export interface DiffLine {
  kind: 'eq' | 'add' | 'del';
  text: string;
  oldLine?: number;
  newLine?: number;
}

function splitChunkLines(value: string): string[] {
  const lines = value.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Deterministic Myers line-level diff via `diff` (handles large files without collapsing). */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n');
  const b = after.replace(/\r\n/g, '\n');
  if (a === b) {
    return a.split('\n').map((text, idx) => ({ kind: 'eq', text, oldLine: idx + 1, newLine: idx + 1 }));
  }
  const chunks = diffLines(a, b);
  const out: DiffLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const chunk of chunks) {
    const lines = splitChunkLines(chunk.value);
    if (chunk.added) {
      for (const text of lines) {
        out.push({ kind: 'add', text, newLine: newLine++ });
      }
    } else if (chunk.removed) {
      for (const text of lines) {
        out.push({ kind: 'del', text, oldLine: oldLine++ });
      }
    } else {
      for (const text of lines) {
        out.push({ kind: 'eq', text, oldLine: oldLine++, newLine: newLine++ });
      }
    }
  }
  return out;
}

export function formatUnifiedDiff(before: string, after: string, labelBefore: string, labelAfter: string, contextLines = 3): string {
  const lines = computeLineDiff(before, after);
  const changedIdx: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== 'eq') changedIdx.push(i);
  }
  const header = `--- ${labelBefore}\n+++ ${labelAfter}\n@@ 共 ${changedIdx.length} 行差异 @@`;
  if (changedIdx.length === 0) return `${header}\n（无行级差异）`;
  // Emit hunks with contextLines surrounding changes for concise AI & human readability.
  const keep = new Uint8Array(lines.length);
  for (const idx of changedIdx) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(lines.length - 1, idx + contextLines);
    for (let k = start; k <= end; k++) keep[k] = 1;
  }
  const body: string[] = [];
  let skipping = false;
  for (let i = 0; i < lines.length; i++) {
    if (!keep[i]) {
      if (!skipping) {
        body.push('...');
        skipping = true;
      }
      continue;
    }
    skipping = false;
    const l = lines[i];
    body.push(`${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '} ${l.text}`);
  }
  return `${header}\n${body.join('\n')}`;
}

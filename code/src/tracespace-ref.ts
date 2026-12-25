import { branchStatusLabel, type Project } from './domain';

export const TRACESPACE_REF_PREFIX = 'tracespace://';

export type TraceSpaceRefPayload =
  | { kind: 'star'; branchId: string; turn: number; label: string; starTitle: string }
  | { kind: 'turn'; branchId: string; turn: number; label: string }
  | { kind: 'doc'; docId: string; path: string; versionNumber: number; label: string }
  | { kind: 'branch-summary'; branchId: string; label: string }
  | { kind: 'branch-full'; branchId: string; label: string };

export type ParsedTraceSpaceRef =
  | { kind: 'star'; branchId: string; turn: number }
  | { kind: 'turn'; branchId: string; turn: number }
  | { kind: 'doc'; docId: string; versionNumber: number }
  | { kind: 'branch-summary'; branchId: string }
  | { kind: 'branch-full'; branchId: string };

export interface MatchedTraceSpaceMention {
  start: number;
  end: number;
  label: string;
  ref: string;
  appearance: 'file' | 'session';
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeTagBody(value: string): string {
  return value.replace(/<\/tracespace_ref>/gi, '<\\/tracespace_ref>');
}

export function encodeTraceSpaceRef(payload: TraceSpaceRefPayload): string {
  if (payload.kind === 'star') return `${TRACESPACE_REF_PREFIX}star/${payload.branchId}/${payload.turn}`;
  if (payload.kind === 'turn') return `${TRACESPACE_REF_PREFIX}turn/${payload.branchId}/${payload.turn}`;
  if (payload.kind === 'doc') return `${TRACESPACE_REF_PREFIX}doc/${payload.docId}/v${payload.versionNumber}`;
  if (payload.kind === 'branch-summary') return `${TRACESPACE_REF_PREFIX}branch-summary/${payload.branchId}`;
  return `${TRACESPACE_REF_PREFIX}branch-full/${payload.branchId}`;
}

export function parseTraceSpaceRefUri(ref: string): ParsedTraceSpaceRef | undefined {
  if (!ref.startsWith(TRACESPACE_REF_PREFIX)) return undefined;
  const parts = ref.slice(TRACESPACE_REF_PREFIX.length).split('/');
  if ((parts[0] === 'star' || parts[0] === 'turn') && parts[1]) {
    const turn = Number(parts[2]);
    if (Number.isInteger(turn) && turn >= 1) {
      return { kind: parts[0], branchId: parts[1], turn };
    }
    return undefined;
  }
  if (parts[0] === 'doc' && parts[1]) {
    const versionNumber = Number((parts[2] ?? 'v1').replace(/^v/, ''));
    if (Number.isInteger(versionNumber) && versionNumber >= 1) {
      return { kind: 'doc', docId: parts[1], versionNumber };
    }
    return undefined;
  }
  if (parts[0] === 'branch-summary' && parts[1]) {
    return { kind: 'branch-summary', branchId: parts[1] };
  }
  if (parts[0] === 'branch-full' && parts[1]) {
    return { kind: 'branch-full', branchId: parts[1] };
  }
  return undefined;
}

export function formatTraceSpaceMention(label: string, ref: string): string {
  const safeLabel = label.replace(/[\r\n]+/g, ' ').replace(/[\\\]]/gu, (match) => `\\${match}`);
  return `@[${safeLabel}](${ref})`;
}

function unescapeMentionLabel(raw: string): string {
  return raw.replace(/\\([\\\]])/gu, '$1');
}

const MENTION_WIRE = /@\[((?:\\.|[^\]\n\\])+)\]\((tracespace:\/\/[^)\s]+)\)/uy;

export function matchNextTraceSpaceMention(text: string, from: number): MatchedTraceSpaceMention | undefined {
  for (let start = text.indexOf('@[', from); start >= 0; start = text.indexOf('@[', start + 2)) {
    MENTION_WIRE.lastIndex = start;
    const match = MENTION_WIRE.exec(text);
    if (!match) continue;
    const ref = match[2];
    const parsed = parseTraceSpaceRefUri(ref);
    if (!parsed) continue;
    return {
      start,
      end: start + match[0].length,
      label: unescapeMentionLabel(match[1]),
      ref,
      appearance: parsed.kind === 'doc' ? 'file' : 'session',
    };
  }
  return undefined;
}

export function extractTraceSpaceRefs(text: string): Array<{ label: string; ref: string }> {
  const seen = new Set<string>();
  const out: Array<{ label: string; ref: string }> = [];
  let cursor = 0;
  while (cursor < text.length) {
    const hit = matchNextTraceSpaceMention(text, cursor);
    if (!hit) break;
    cursor = hit.end;
    if (seen.has(hit.ref)) continue;
    seen.add(hit.ref);
    out.push({ label: hit.label, ref: hit.ref });
  }
  return out;
}

export function resolveTraceSpaceRefLabel(project: Project, ref: string): string {
  const parsed = parseTraceSpaceRefUri(ref);
  if (!parsed) return ref;
  if (parsed.kind === 'star') {
    const branch = project.branches.find((b) => b.id === parsed.branchId);
    const star = branch?.starredTurns.find((s) => s.turn === parsed.turn);
    if (branch && star) return `${branch.title}#${parsed.turn}★ ${star.starTitle}`;
    return branch ? `${branch.title}#${parsed.turn}` : ref;
  }
  if (parsed.kind === 'turn') {
    const branch = project.branches.find((b) => b.id === parsed.branchId);
    const star = branch?.starredTurns.find((s) => s.turn === parsed.turn);
    if (branch && star) return `${branch.title}#${parsed.turn}★ ${star.starTitle}`;
    return branch ? `${branch.title}#${parsed.turn}` : ref;
  }
  if (parsed.kind === 'doc') {
    const doc = project.documents.find((d) => d.id === parsed.docId);
    return doc ? `${doc.title}@v${parsed.versionNumber}` : ref;
  }
  const branch = project.branches.find((b) => b.id === parsed.branchId);
  const suffix = parsed.kind === 'branch-summary' ? '摘要' : '全文';
  return branch ? `${branch.title}（${suffix}）` : ref;
}

export function describeTraceSpaceRef(project: Project, ref: string): string {
  const parsed = parseTraceSpaceRefUri(ref);
  if (!parsed) return ref;
  if (parsed.kind === 'star') {
    const branch = project.branches.find((b) => b.id === parsed.branchId);
    const star = branch?.starredTurns.find((s) => s.turn === parsed.turn);
    return branch
      ? `标星重点 · ${branch.title} 第 ${parsed.turn} 轮${star ? `：${star.starTitle}` : ''}（点击预览）`
      : '标星重点（点击预览）';
  }
  if (parsed.kind === 'turn') {
    const branch = project.branches.find((b) => b.id === parsed.branchId);
    return branch ? `对话轮次 · ${branch.title} 第 ${parsed.turn} 轮（点击预览）` : `对话轮次 #${parsed.turn}（点击预览）`;
  }
  if (parsed.kind === 'doc') {
    const doc = project.documents.find((d) => d.id === parsed.docId);
    return doc ? `文档快照 · ${doc.path} (v${parsed.versionNumber})（点击查看）` : `文档快照 v${parsed.versionNumber}`;
  }
  const branch = project.branches.find((b) => b.id === parsed.branchId);
  if (parsed.kind === 'branch-summary') {
    return branch ? `分支摘要 · ${branch.title}（点击预览）` : '分支摘要（点击预览）';
  }
  return branch ? `分支完整记录 · ${branch.title}（${branch.turnSnapshots.length} 轮，点击预览）` : '分支完整记录（点击预览）';
}

/**
 * Resolve a compact `tracespace://...` wire reference into structured model context.
 * Called on the host side during `agent/pre-step` so the user chat bubble stays a compact chip.
 */
export function resolveTraceSpaceRefContext(project: Project, ref: string): string | undefined {
  const parsed = parseTraceSpaceRefUri(ref);
  if (!parsed) return undefined;

  if (parsed.kind === 'star' || parsed.kind === 'turn') {
    const branch = project.branches.find((b) => b.id === parsed.branchId);
    if (!branch) return undefined;
    const star = branch.starredTurns.find((s) => s.turn === parsed.turn);
    const snap = branch.turnSnapshots.find((s) => s.turn === parsed.turn);
    if (!star && !snap) return undefined;
    const question = star?.question ?? snap?.question;
    const answer = star?.answer ?? snap?.answer;
    const kindAttr = star ? 'starred_turn' : 'branch_turn';
    return [
      `<tracespace_ref kind="${kindAttr}" branch="${escapeXmlAttr(branch.title)}" turn="${parsed.turn}">`,
      star ? `标星结论：${escapeTagBody(star.starTitle)}` : '',
      question ? `原提问：${escapeTagBody(question)}` : '',
      answer ? `原回答：${escapeTagBody(answer)}` : '',
      '</tracespace_ref>',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (parsed.kind === 'doc') {
    const doc = project.documents.find((d) => d.id === parsed.docId);
    const ver = doc?.versions.find((v) => v.number === parsed.versionNumber);
    if (!doc || !ver) return undefined;
    const body = ver.content.length > 24000 ? `${ver.content.slice(0, 24000)}\n...(已截断)` : ver.content;
    return `<tracespace_ref kind="document_version" path="${escapeXmlAttr(doc.path)}" version="v${ver.number}">\n${escapeTagBody(body)}\n</tracespace_ref>`;
  }

  if (parsed.kind === 'branch-summary') {
    const branch = project.branches.find((b) => b.id === parsed.branchId);
    if (!branch) return undefined;
    const stars = branch.starredTurns.map((s) => `- #${s.turn} ★ ${escapeTagBody(s.starTitle)}`).join('\n');
    return [
      `<tracespace_ref kind="branch_summary" branch="${escapeXmlAttr(branch.title)}" status="${escapeXmlAttr(branchStatusLabel[branch.status])}">`,
      `进展概要：${escapeTagBody(branch.summary)}`,
      stars ? `标星要点：\n${stars}` : '',
      '</tracespace_ref>',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const branch = project.branches.find((b) => b.id === parsed.branchId);
  if (!branch) return undefined;
  const turns = branch.turnSnapshots
    .map((t) => `[第 ${t.turn} 轮]\nQ: ${t.question ?? ''}\nA: ${t.answer ?? ''}`)
    .join('\n\n');
  const body = turns.length > 24000 ? `${turns.slice(0, 24000)}\n...(已截断)` : turns;
  return `<tracespace_ref kind="branch_full" branch="${escapeXmlAttr(branch.title)}">\n概要：${escapeTagBody(branch.summary)}\n${escapeTagBody(body || '（暂无已记录轮次正文）')}\n</tracespace_ref>`;
}

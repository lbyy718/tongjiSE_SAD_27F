import { branchStatusLabel } from '../domain';
import type { InputTriggerCandidate, InputTriggerSource } from './host-contract';
import { runtimeBus } from './runtime-bus';

type TraceSpaceRefPayload =
  | { kind: 'star'; branchId: string; turn: number; label: string; starTitle: string }
  | { kind: 'doc'; docId: string; path: string; versionNumber: number; label: string }
  | { kind: 'branch-summary'; branchId: string; label: string }
  | { kind: 'branch-full'; branchId: string; label: string };

const REF_PREFIX = 'tracespace://';

function encodeRef(payload: TraceSpaceRefPayload): string {
  if (payload.kind === 'star') return `${REF_PREFIX}star/${payload.branchId}/${payload.turn}`;
  if (payload.kind === 'doc') return `${REF_PREFIX}doc/${payload.docId}/v${payload.versionNumber}`;
  if (payload.kind === 'branch-summary') return `${REF_PREFIX}branch-summary/${payload.branchId}`;
  return `${REF_PREFIX}branch-full/${payload.branchId}`;
}

function resolveRefDisplay(ref: string): string {
  const { project } = runtimeBus.getState();
  if (!ref.startsWith(REF_PREFIX)) return ref;
  const parts = ref.slice(REF_PREFIX.length).split('/');
  if (parts[0] === 'star') {
    const branch = project.branches.find((b) => b.id === parts[1]);
    const turn = Number(parts[2]);
    const star = branch?.starredTurns.find((s) => s.turn === turn);
    return branch ? `@[${branch.title}#${turn}★ ${star?.starTitle ?? ''}]` : ref;
  }
  if (parts[0] === 'doc') {
    const doc = project.documents.find((d) => d.id === parts[1]);
    const ver = parts[2] || 'v1';
    return doc ? `@${doc.path}@${ver}` : ref;
  }
  if (parts[0] === 'branch-summary' || parts[0] === 'branch-full') {
    const branch = project.branches.find((b) => b.id === parts[1]);
    const suffix = parts[0] === 'branch-summary' ? '摘要' : '全文';
    return branch ? `@[${branch.title}（${suffix}）]` : ref;
  }
  return ref;
}

function serializeRefForModel(ref: string): string {
  const { project } = runtimeBus.getState();
  if (!ref.startsWith(REF_PREFIX)) return ref;
  const parts = ref.slice(REF_PREFIX.length).split('/');

  if (parts[0] === 'star') {
    const branch = project.branches.find((b) => b.id === parts[1]);
    const turn = Number(parts[2]);
    const star = branch?.starredTurns.find((s) => s.turn === turn);
    if (!branch || !star) return resolveRefDisplay(ref);
    return [
      `<tracespace_ref kind="starred_turn" branch="${branch.title}" turn="${turn}">`,
      `标星结论：${star.starTitle}`,
      star.question ? `原提问：${star.question}` : '',
      star.answer ? `原回答：${star.answer}` : '',
      '</tracespace_ref>',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (parts[0] === 'doc') {
    const doc = project.documents.find((d) => d.id === parts[1]);
    const verNum = Number((parts[2] ?? 'v1').replace(/^v/, ''));
    const ver = doc?.versions.find((v) => v.number === verNum);
    if (!doc || !ver) return resolveRefDisplay(ref);
    const body = ver.content.length > 24000 ? `${ver.content.slice(0, 24000)}\n...(已截断)` : ver.content;
    return `<tracespace_ref kind="document_version" path="${doc.path}" version="v${ver.number}">\n${body}\n</tracespace_ref>`;
  }

  if (parts[0] === 'branch-summary') {
    const branch = project.branches.find((b) => b.id === parts[1]);
    if (!branch) return resolveRefDisplay(ref);
    const stars = branch.starredTurns.map((s) => `- #${s.turn} ★ ${s.starTitle}`).join('\n');
    return [
      `<tracespace_ref kind="branch_summary" branch="${branch.title}" status="${branchStatusLabel[branch.status]}">`,
      `进展概要：${branch.summary}`,
      stars ? `标星要点：\n${stars}` : '',
      '</tracespace_ref>',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (parts[0] === 'branch-full') {
    const branch = project.branches.find((b) => b.id === parts[1]);
    if (!branch) return resolveRefDisplay(ref);
    const turns = branch.turnSnapshots
      .map((t) => `[第 ${t.turn} 轮]\nQ: ${t.question ?? ''}\nA: ${t.answer ?? ''}`)
      .join('\n\n');
    const body = turns.length > 24000 ? `${turns.slice(0, 24000)}\n...(已截断)` : turns;
    return `<tracespace_ref kind="branch_full" branch="${branch.title}">\n概要：${branch.summary}\n${body || '（暂无已记录轮次正文）'}\n</tracespace_ref>`;
  }

  return resolveRefDisplay(ref);
}

/**
 * Custom `@` trigger source registered via DSH `ctx.inputTriggers.registerSource`.
 * Surfaces TraceSpace starred turns, versioned document snapshots, and cross-branch summaries/transcripts.
 */
export function createTraceSpaceInputTriggerSource(): InputTriggerSource {
  return {
    trigger: '@',
    name: 'TraceSpace',
    order: -10,
    showGroupTitle: false,
    async candidates(session, req) {
      if (!runtimeBus.isTrackedSession(session.sessionId)) return [];
      const { project } = runtimeBus.getState();
      const q = req.query.trim().toLowerCase();
      const items: InputTriggerCandidate[] = [];

      // 1. Starred turns across all branches (highest priority)
      for (const branch of project.branches) {
        if (branch.status === 'archived') continue;
        for (const star of branch.starredTurns) {
          const searchText = `${branch.title} ${star.starTitle} ${star.turn} ${star.answer ?? ''}`.toLowerCase();
          if (q && !searchText.includes(q)) continue;
          const payload: TraceSpaceRefPayload = {
            kind: 'star',
            branchId: branch.id,
            turn: star.turn,
            starTitle: star.starTitle,
            label: `${branch.title}#${star.turn}★ ${star.starTitle}`,
          };
          items.push({
            name: `${branch.title}#${star.turn}★`,
            label: star.starTitle,
            description: `${branch.title} · 第 ${star.turn} 轮`,
            icon: 'session',
            section: '⭐ TraceSpace 标星重点',
            value: JSON.stringify(payload),
          });
        }
      }

      // 2. Tracked document snapshots (each doc's versions, newest first)
      for (const doc of project.documents) {
        for (const ver of [...doc.versions].reverse()) {
          const searchText = `${doc.path} ${doc.title} v${ver.number} ${ver.lineage?.note ?? ''}`.toLowerCase();
          if (q && !searchText.includes(q)) continue;
          const payload: TraceSpaceRefPayload = {
            kind: 'doc',
            docId: doc.id,
            path: doc.path,
            versionNumber: ver.number,
            label: `${doc.title}@v${ver.number}`,
          };
          items.push({
            name: `${doc.path}@v${ver.number}`,
            label: `${doc.title} · v${ver.number}`,
            description: `${doc.path}${ver.lineage?.note ? ` · ${ver.lineage.note}` : ''}`,
            icon: 'file',
            section: '📄 TraceSpace 文档快照',
            value: JSON.stringify(payload),
          });
        }
      }

      // 3. Cross-branch summary & full references
      for (const branch of project.branches) {
        if (branch.status === 'archived' || branch.sessionId === session.sessionId) continue;
        const searchText = `${branch.title} ${branch.summary} 摘要 全文`.toLowerCase();
        if (q && !searchText.includes(q)) continue;
        const summaryPayload: TraceSpaceRefPayload = {
          kind: 'branch-summary',
          branchId: branch.id,
          label: `${branch.title}（摘要）`,
        };
        items.push({
          name: `${branch.title}-摘要`,
          label: `${branch.title}（整段摘要）`,
          description: branch.summary || branchStatusLabel[branch.status],
          icon: 'session',
          section: '🌿 TraceSpace 对话分支',
          value: JSON.stringify(summaryPayload),
        });
        const fullPayload: TraceSpaceRefPayload = {
          kind: 'branch-full',
          branchId: branch.id,
          label: `${branch.title}（全文）`,
        };
        items.push({
          name: `${branch.title}-全文`,
          label: `${branch.title}（完整记录）`,
          description: `${branch.turnSnapshots.length} 轮记录 · ${branch.starredTurns.length} 条标星`,
          icon: 'session',
          section: '🌿 TraceSpace 对话分支',
          value: JSON.stringify(fullPayload),
        });
      }

      return items.slice(0, 30);
    },
    onPick({ candidate, session }) {
      if (!candidate.value) return undefined;
      let payload: TraceSpaceRefPayload;
      try {
        payload = JSON.parse(candidate.value) as TraceSpaceRefPayload;
      } catch {
        return undefined;
      }
      const ref = encodeRef(payload);
      const handlers = runtimeBus.getHandlers();
      if (payload.kind === 'star') {
        handlers.recordCrossRef?.(session.sessionId, {
          targetBranchId: payload.branchId,
          kind: 'turn',
          turn: payload.turn,
          label: payload.label,
        });
      } else if (payload.kind === 'branch-summary' || payload.kind === 'branch-full') {
        handlers.recordCrossRef?.(session.sessionId, {
          targetBranchId: payload.branchId,
          kind: payload.kind,
          label: payload.label,
        });
      }
      return {
        insert: {
          source: 'TraceSpace',
          ref,
          label: payload.label,
          appearance: payload.kind === 'doc' ? 'file' : 'session',
          clipboardText: resolveRefDisplay(ref),
        },
      };
    },
    openReference(_session, { ref }) {
      if (!ref.startsWith(REF_PREFIX)) return false;
      const parts = ref.slice(REF_PREFIX.length).split('/');
      const handlers = runtimeBus.getHandlers();
      if (parts[0] === 'doc') {
        const verNum = Number((parts[2] ?? 'v1').replace(/^v/, ''));
        handlers.openDocReference?.(parts[1], Number.isFinite(verNum) ? verNum : undefined);
        return true;
      }
      if (parts[0] === 'star') {
        handlers.jumpToBranchTurn?.(parts[1], Number(parts[2]));
        return true;
      }
      if (parts[0] === 'branch-summary' || parts[0] === 'branch-full') {
        handlers.jumpToBranchTurn?.(parts[1], 1);
        return true;
      }
      return false;
    },
    codec: {
      clipboardText: (ref) => resolveRefDisplay(ref),
      serialize: async (ref) => serializeRefForModel(ref),
    },
  };
}

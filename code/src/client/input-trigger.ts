import { branchStatusLabel } from '../domain';
import {
  encodeTraceSpaceRef,
  formatTraceSpaceMention,
  matchNextTraceSpaceMention,
  parseTraceSpaceRefUri,
  resolveTraceSpaceRefLabel,
  type TraceSpaceRefPayload,
} from '../tracespace-ref';
import type { InputTriggerCandidate, InputTriggerSource, UserTextRule } from './host-contract';
import { runtimeBus } from './runtime-bus';

const DRILL_PREFIX = '分支:';

function formatWireForRef(ref: string): string {
  const { project } = runtimeBus.getState();
  const label = resolveTraceSpaceRefLabel(project, ref);
  return formatTraceSpaceMention(label, ref);
}

export function openTraceSpaceRef(ref: string): boolean {
  const parsed = parseTraceSpaceRefUri(ref);
  if (!parsed) return false;
  const handlers = runtimeBus.getHandlers();
  if (parsed.kind === 'doc') {
    handlers.openDocReference?.(parsed.docId, parsed.versionNumber);
    return true;
  }
  if (handlers.previewReference) {
    handlers.previewReference(ref);
    return true;
  }
  if (parsed.kind === 'star' || parsed.kind === 'turn') {
    handlers.jumpToBranchTurn?.(parsed.branchId, parsed.turn);
    return true;
  }
  handlers.jumpToBranchTurn?.(parsed.branchId, 1);
  return true;
}

export function createTraceSpaceUserTextRule(): UserTextRule {
  return {
    id: 'tracespace',
    order: 8,
    match(text, from) {
      const hit = matchNextTraceSpaceMention(text, from);
      if (!hit) return undefined;
      return {
        id: 'tracespace',
        start: hit.start,
        end: hit.end,
        data: {
          label: hit.label,
          ref: hit.ref,
          appearance: hit.appearance,
        },
      };
    },
  };
}

/**
 * Custom `@` trigger source registered via DSH `ctx.inputTriggers.registerSource`.
 * Keeps default suggestions concise and unique to TraceSpace (starred turns,
 * branches with drill-down for summary/full, and versioned document snapshots),
 * and serializes to compact `@[label](tracespace://...)` tokens rendered as chips.
 */
export function createTraceSpaceInputTriggerSource(): InputTriggerSource {
  return {
    trigger: '@',
    name: 'TraceSpace',
    order: -10,
    showGroupTitle: false,
    async candidates(session, req) {
      if (!runtimeBus.isTrackedSession(session.sessionId)) return [];
      const { project, diskStatuses, activeBranchId } = runtimeBus.getState();
      const rawQuery = req.query.trim();
      const q = rawQuery.toLowerCase();
      const items: InputTriggerCandidate[] = [];

      // Drilled into a single branch (`@分支:<branchId>/<subquery>`)
      if (rawQuery.startsWith(DRILL_PREFIX)) {
        const rest = rawQuery.slice(DRILL_PREFIX.length);
        const slashIdx = rest.indexOf('/');
        const targetId = (slashIdx >= 0 ? rest.slice(0, slashIdx) : rest).trim();
        const subQ = (slashIdx >= 0 ? rest.slice(slashIdx + 1) : '').trim().toLowerCase();
        const target = project.branches.find((b) => b.id === targetId);
        if (!target) return [];

        const section = `分支 · ${target.title}`;
        if (!subQ || '摘要 summary'.includes(subQ)) {
          const summaryPayload: TraceSpaceRefPayload = {
            kind: 'branch-summary',
            branchId: target.id,
            label: `${target.title}（摘要）`,
          };
          items.push({
            name: `${target.title}-摘要`,
            label: '分支摘要',
            description: target.summary || `${branchStatusLabel[target.status]} · ${target.starredTurns.length} 条标星`,
            icon: 'session',
            section,
            value: JSON.stringify(summaryPayload),
          });
        }
        if (!subQ || '全文 完整记录 full'.includes(subQ)) {
          const fullPayload: TraceSpaceRefPayload = {
            kind: 'branch-full',
            branchId: target.id,
            label: `${target.title}（全文）`,
          };
          items.push({
            name: `${target.title}-全文`,
            label: '完整对话记录',
            description: `${target.turnSnapshots.length} 轮对话 · ${target.starredTurns.length} 条标星`,
            icon: 'session',
            section,
            value: JSON.stringify(fullPayload),
          });
        }
        for (const star of target.starredTurns) {
          const searchText = `#${star.turn} ${star.starTitle} ${star.answer ?? ''}`.toLowerCase();
          if (subQ && !searchText.includes(subQ)) continue;
          const starPayload: TraceSpaceRefPayload = {
            kind: 'star',
            branchId: target.id,
            turn: star.turn,
            starTitle: star.starTitle,
            label: `${target.title}#${star.turn}★ ${star.starTitle}`,
          };
          items.push({
            name: `${target.title}#${star.turn}★`,
            label: `#${star.turn} ${star.starTitle}`,
            description: '标星重点',
            icon: 'session',
            section,
            value: JSON.stringify(starPayload),
          });
        }
        return items;
      }

      const isEmptyQuery = q.length === 0;
      const wantsFull = q.includes('全文') || q.includes('完整') || q.includes('full');

      // 1. Starred turns across active branches (include archived when explicitly searching)
      let starCount = 0;
      const starLimit = isEmptyQuery ? 5 : 10;
      for (const branch of project.branches) {
        if (isEmptyQuery && branch.status === 'archived') continue;
        for (const star of branch.starredTurns) {
          if (starCount >= starLimit) break;
          const searchText = `${branch.title} ${star.starTitle} #${star.turn} ${star.answer ?? ''} 标星`.toLowerCase();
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
            description: `${branch.title} · 第 ${star.turn} 轮${branch.status === 'archived' ? '（已归档）' : ''}`,
            icon: 'session',
            section: '标星重点',
            value: JSON.stringify(payload),
          });
          starCount++;
        }
      }

      // 2. Other branches: 1 concise row per branch (default pick = summary; drill `→` for full & stars)
      let branchCount = 0;
      const branchLimit = isEmptyQuery ? 6 : 10;
      for (const branch of project.branches) {
        if ((isEmptyQuery && branch.status === 'archived') || branch.sessionId === session.sessionId) continue;
        if (branchCount >= branchLimit) break;
        const searchText = `${branch.title} ${branch.summary} 分支 摘要 全文 完整 full`.toLowerCase();
        if (q && !searchText.includes(q)) continue;

        const summaryPayload: TraceSpaceRefPayload = {
          kind: 'branch-summary',
          branchId: branch.id,
          label: `${branch.title}（摘要）`,
        };
        const meta = `${branch.turnSnapshots.length} 轮${branch.starredTurns.length > 0 ? ` · ${branch.starredTurns.length} 标星` : ''}`;
        items.push({
          name: branch.title,
          label: branch.title,
          description: branch.summary ? `${branch.summary}（${meta}）` : meta,
          hint: '摘要 · →选全文',
          icon: 'session',
          section: '分支',
          drill: true,
          value: JSON.stringify(summaryPayload),
        });
        branchCount++;

        if (wantsFull) {
          const fullPayload: TraceSpaceRefPayload = {
            kind: 'branch-full',
            branchId: branch.id,
            label: `${branch.title}（全文）`,
          };
          items.push({
            name: `${branch.title}-全文`,
            label: `${branch.title}（全文）`,
            description: `${branch.turnSnapshots.length} 轮完整记录`,
            icon: 'session',
            section: '分支',
            value: JSON.stringify(fullPayload),
          });
        }
      }

      // 3. Versioned document snapshots:
      //    When query is empty, only surface docs with version history (>1 version) or disk/lock divergence
      //    so single-version disk-matching files don't duplicate DSH's native file picker below.
      const activeBranch = project.branches.find((b) => b.id === activeBranchId);
      const diskByDocId = new Map(diskStatuses.map((s) => [s.docId, s]));
      let docCount = 0;
      const docLimit = isEmptyQuery ? 6 : 12;

      for (const doc of project.documents) {
        if (docCount >= docLimit) break;
        const disk = diskByDocId.get(doc.id);
        const lockedVer = activeBranch?.docLocks[doc.id];
        const hasVersionDistinction =
          doc.versions.length > 1 ||
          Boolean(disk && disk.exists && disk.matchedVersion === undefined) ||
          Boolean(lockedVer && disk?.matchedVersion && lockedVer !== disk.matchedVersion);

        if (isEmptyQuery && !hasVersionDistinction) continue;

        for (const ver of [...doc.versions].reverse()) {
          if (docCount >= docLimit) break;
          const searchText = `${doc.path} ${doc.title} v${ver.number} ${ver.lineage?.note ?? ''} 快照 文档`.toLowerCase();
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
            section: '文档快照',
            value: JSON.stringify(payload),
          });
          docCount++;
        }
      }

      return items.slice(0, 20);
    },
    onPick({ candidate, action }) {
      if (!candidate.value) return undefined;
      let payload: TraceSpaceRefPayload;
      try {
        payload = JSON.parse(candidate.value) as TraceSpaceRefPayload;
      } catch {
        return undefined;
      }
      if (action === 'drill' && (payload.kind === 'branch-summary' || payload.kind === 'branch-full')) {
        return { text: `@${DRILL_PREFIX}${payload.branchId}/`, continue: true };
      }
      const ref = encodeTraceSpaceRef(payload);
      const wire = formatTraceSpaceMention(payload.label, ref);
      return {
        insert: {
          source: 'TraceSpace',
          ref,
          label: payload.label,
          appearance: payload.kind === 'doc' ? 'file' : 'session',
          clipboardText: wire,
        },
      };
    },
    openReference(_session, { ref }) {
      return openTraceSpaceRef(ref);
    },
    codec: {
      clipboardText: (ref) => formatWireForRef(ref),
      serialize: async (ref) => formatWireForRef(ref),
    },
  };
}

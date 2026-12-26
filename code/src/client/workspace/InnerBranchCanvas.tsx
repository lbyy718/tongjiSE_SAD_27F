import { useMemo, useState } from 'react';
import {
  BRANCH_STATUSES,
  branchStatusLabel,
  classifyBranchDocuments,
  docOriginLabel,
  plainExcerpt,
  type Branch,
  type BranchStatus,
  type CrossRef,
  type DiskDocStatus,
  type DocumentRecord,
  type Project,
  type StarredTurn,
} from '../../domain';

export function InnerBranchCanvas({
  project,
  branch,
  diskStatuses,
  onBackOuter,
  onOpenDoc,
  onCiteDoc,
  onCiteStar,
  onUpdateBranch,
  onUpdateStarTitle,
  onToggleStar,
  onJumpToTurn,
  onJumpToCrossRef,
  onStarToDoc,
  onRemoveCrossRef,
  onDetachDoc,
  onCreateDoc,
}: {
  project: Project;
  branch: Branch;
  diskStatuses: readonly DiskDocStatus[];
  onBackOuter: () => void;
  onOpenDoc: (docId: string, initialMode?: 'read' | 'edit' | 'diff', fromVer?: number, toVer?: number) => void;
  onCiteDoc: (doc: DocumentRecord, versionNumber: number) => void;
  onCiteStar: (star: StarredTurn) => void;
  onUpdateBranch: (patch: { title?: string; summary?: string; status?: BranchStatus }) => void;
  onUpdateStarTitle: (turn: number, starTitle: string) => void;
  onToggleStar: (turn: number) => void;
  onJumpToTurn: (turn: number, seq?: number) => void;
  onJumpToCrossRef?: (ref: CrossRef) => void;
  onStarToDoc: (star: StarredTurn) => void;
  onRemoveCrossRef: (refId: string) => void;
  onDetachDoc?: (doc: DocumentRecord) => void;
  onCreateDoc: () => void;
}) {
  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState(branch.summary);
  const [editingStarTurn, setEditingStarTurn] = useState<number | undefined>(undefined);
  const [starDraft, setStarDraft] = useState('');

  const buckets = useMemo(() => classifyBranchDocuments(project, branch), [project, branch]);
  const diskByDocId = useMemo(() => new Map(diskStatuses.map((s) => [s.docId, s])), [diskStatuses]);
  const parentBranch = branch.parentId ? project.branches.find((b) => b.id === branch.parentId) : undefined;

  function renderDocCard(
    doc: DocumentRecord,
    badgeText: string,
    variant: 'in' | 'iter' | 'out',
    lockedVer: number,
    fromVer?: number,
  ) {
    const disk = diskByDocId.get(doc.id);
    const isDirty = Boolean(disk && disk.exists && disk.matchedVersion === undefined);
    const isBehind = Boolean(disk?.matchedVersion && disk.matchedVersion !== lockedVer);
    const ver = doc.versions.find((v) => v.number === lockedVer) ?? doc.versions.at(-1);
    const origin = docOriginLabel(ver);

    return (
      <div
        key={doc.id}
        className={`ts-dcard ${variant}`}
        onClick={() => onOpenDoc(doc.id, variant === 'iter' ? 'diff' : 'read', variant === 'iter' ? fromVer : undefined, lockedVer)}
      >
        <div className="ts-dcard-top">
          <span className="ts-dcard-title" title={doc.path}>{doc.title}</span>
          <span className={`ts-ver-badge ${variant === 'iter' ? 'v2' : ''}`}>{badgeText}</span>
          {doc.aiGenerated && <span className="ts-ai-tag">AI</span>}
          {isDirty && <span className="ts-dirty-tag">磁盘已变更</span>}
          {!isDirty && isBehind && <span className="ts-ver-badge stale">盘 v{disk?.matchedVersion}</span>}
        </div>
        <div className="ts-dcard-sub" title={doc.path}>
          {doc.path}
          {ver?.lineage?.note ? ` · ${ver.lineage.note}` : ''}
        </div>
        <div className="ts-dcard-foot" onClick={(e) => e.stopPropagation()}>
          <span>{origin.badge} · 共 {doc.versions.length} 版</span>
          <div className="ts-row-acts">
            <button
              type="button"
              className="ts-mini-btn"
              onClick={() => onOpenDoc(doc.id, 'diff', fromVer, lockedVer)}
            >
              Diff
            </button>
            <button type="button" className="ts-mini-btn" onClick={() => onCiteDoc(doc, lockedVer)}>@ 引用</button>
            {onDetachDoc && (
              <button
                type="button"
                className="ts-mini-btn"
                title="从当前分支移出挂载（保留硬盘原文件与历史快照）"
                onClick={() => onDetachDoc(doc)}
              >
                移出
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ts-tab-body">
      <div className="ts-subbar">
        <div className="ts-subbar-l">
          <button type="button" className="ts-crumb-link" onClick={onBackOuter}>← 返回分支画布</button>
          <span className="ts-crumb-sep">/</span>
          <strong>{branch.title}</strong>
          <select
            className={`ts-st-select st-${branch.status}`}
            aria-label="分支状态"
            value={branch.status}
            onChange={(e) => onUpdateBranch({ status: e.target.value as BranchStatus })}
          >
            {BRANCH_STATUSES.map((st) => (
              <option key={st} value={st}>{branchStatusLabel[st]}</option>
            ))}
          </select>
          {parentBranch && (
            <span className="ts-muted-sm">
              继承自「{parentBranch.title}」{branch.forkTurn ? `第 ${branch.forkTurn} 轮` : ''}
            </span>
          )}
        </div>
        <div className="ts-subbar-r">
          <button type="button" className="ts-btn-outline" onClick={onCreateDoc}>+ 新建落盘文档</button>
        </div>
      </div>

      <div className="ts-inner-canvas">
        <div className="ts-summary-strip">
          <div className="ts-summary-main">
            <span className="ts-summary-label">本分支进展概要</span>
            {editingSummary ? (
              <input
                className="ts-input"
                value={summaryDraft}
                autoFocus
                onChange={(e) => setSummaryDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = summaryDraft.trim();
                  if (trimmed !== branch.summary.trim()) {
                    onUpdateBranch({ summary: trimmed });
                  }
                  setEditingSummary(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const trimmed = summaryDraft.trim();
                    if (trimmed !== branch.summary.trim()) {
                      onUpdateBranch({ summary: trimmed });
                    }
                    setEditingSummary(false);
                  } else if (e.key === 'Escape') {
                    setSummaryDraft(branch.summary);
                    setEditingSummary(false);
                  }
                }}
              />
            ) : (
              <span
                className="ts-summary-text"
                title="双击编辑进展概要"
                onDoubleClick={() => {
                  setSummaryDraft(branch.summary);
                  setEditingSummary(true);
                }}
              >
                {branch.summary || '双击填写本分支一句话进展概要（AI 也可自动更新）'}
              </span>
            )}
          </div>
          {!editingSummary && (
            <button
              type="button"
              className="ts-mini-btn"
              onClick={() => {
                setSummaryDraft(branch.summary);
                setEditingSummary(true);
              }}
            >
              编辑概要
            </button>
          )}
        </div>

        <div className="ts-doc-flow">
          <div className="ts-flow-grid-3">
            <div className="ts-flow-col">
              <div className="ts-flow-col-title">
                <span>① 参考 / 输入文档 & 跨分支 @ 引用</span>
                <span className="ts-count-pill">{buckets.inputs.length + branch.crossRefs.length}</span>
              </div>
              <div className="ts-flow-stack">
                {buckets.inputs.map(({ doc, version }) => renderDocCard(doc, `v${version}`, 'in', version))}
                {branch.crossRefs.map((ref) => (
                  <div
                    key={ref.id}
                    className="ts-dcard ref"
                    title="点击跳转到所引用的分支/轮次"
                    onClick={() => onJumpToCrossRef?.(ref)}
                  >
                    <div className="ts-dcard-top">
                      <span className="ts-dcard-title">{ref.label}</span>
                      <span className="ts-mpill">@ 跨分支</span>
                    </div>
                    <div className="ts-dcard-foot" onClick={(e) => e.stopPropagation()}>
                      <span>{ref.turn ? `第 ${ref.turn} 轮引用` : '分支引用'}</span>
                      <div className="ts-row-acts">
                        {onJumpToCrossRef && (
                          <button type="button" className="ts-mini-btn" onClick={() => onJumpToCrossRef(ref)}>查看</button>
                        )}
                        <button type="button" className="ts-mini-btn" onClick={() => onRemoveCrossRef(ref.id)}>移除</button>
                      </div>
                    </div>
                  </div>
                ))}
                {buckets.inputs.length === 0 && branch.crossRefs.length === 0 && (
                  <p className="ts-muted-empty">从左侧文件树挂载文档，或在对话中由 AI 自动读取后出现。</p>
                )}
              </div>
            </div>

            <div className="ts-flow-col iter">
              <div className="ts-flow-col-title">
                <span>② 本分支原地迭代文档</span>
                <span className="ts-count-pill">{buckets.iterated.length}</span>
              </div>
              <div className="ts-flow-stack">
                {buckets.iterated.map(({ doc, fromVersion, toVersion }) =>
                  renderDocCard(doc, `v${fromVersion} → v${toVersion}`, 'iter', toVersion, fromVersion),
                )}
                {buckets.iterated.length === 0 && (
                  <p className="ts-muted-empty">在本分支中修改已有文档并保存后，将原地升版展示在此（不重复占两列）。</p>
                )}
              </div>
            </div>

            <div className="ts-flow-col out">
              <div className="ts-flow-col-title">
                <span>③ 本分支新建产出文档</span>
                <span className="ts-count-pill">{buckets.created.length}</span>
              </div>
              <div className="ts-flow-stack">
                {buckets.created.map(({ doc, version }) => renderDocCard(doc, `v${version}`, 'out', version))}
                {buckets.created.length === 0 && (
                  <p className="ts-muted-empty">本分支新落盘或由 AI 新生成的文档会汇集在此。</p>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="ts-starred-box">
          <div className="ts-starred-head">
            <strong>⭐ 本分支标星重点轮次（{branch.starredTurns.length}）</strong>
            <span className="ts-muted-sm">在右侧 AI 回复底部点「⭐ 标星」即可加入；双击短标题可编辑</span>
          </div>
          {branch.starredTurns.length === 0 ? (
            <p className="ts-muted-empty">暂无标星重点。对有价值的结论点「⭐ 标星」，即可用于分支详情速览、分支对比和跨分支 @ 置顶引用。</p>
          ) : (
            <div className="ts-starred-list">
              {branch.starredTurns.map((star) => {
                const isEditing = editingStarTurn === star.turn;
                const excerpt = plainExcerpt(star.answer || star.question, 160);
                return (
                  <div
                    key={star.turn}
                    className="ts-star-item"
                    onClick={(e) => {
                      if (e.detail > 1 || isEditing) return;
                      onJumpToTurn(star.turn, star.seq);
                    }}
                  >
                    <div className="ts-star-body">
                      <div className="ts-star-title-line">
                        <span className="ts-mpill star">第 {star.turn} 轮 ★</span>
                        {isEditing ? (
                          <input
                            className="ts-inline-input"
                            value={starDraft}
                            autoFocus
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            onChange={(e) => setStarDraft(e.target.value)}
                            onBlur={() => {
                              if (starDraft.trim() && starDraft.trim() !== star.starTitle) {
                                onUpdateStarTitle(star.turn, starDraft.trim());
                              }
                              setEditingStarTurn(undefined);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (starDraft.trim() && starDraft.trim() !== star.starTitle) {
                                  onUpdateStarTitle(star.turn, starDraft.trim());
                                }
                                setEditingStarTurn(undefined);
                              } else if (e.key === 'Escape') {
                                setEditingStarTurn(undefined);
                              }
                            }}
                          />
                        ) : (
                          <span
                            className="ts-star-short-tag"
                            title="双击修改短标题"
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setStarDraft(star.starTitle);
                              setEditingStarTurn(star.turn);
                            }}
                          >
                            {star.starTitle}
                          </span>
                        )}
                      </div>
                      {excerpt && <div className="ts-star-excerpt">{excerpt}</div>}
                    </div>
                    <div className="ts-row-acts" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="ts-mini-btn"
                        onClick={() => {
                          setStarDraft(star.starTitle);
                          setEditingStarTurn(star.turn);
                        }}
                      >
                        改标题
                      </button>
                      <button type="button" className="ts-mini-btn" onClick={() => onCiteStar(star)}>@ 引用</button>
                      <button type="button" className="ts-mini-btn" onClick={() => onStarToDoc(star)}>转为文档</button>
                      <button type="button" className="ts-mini-btn" onClick={() => onToggleStar(star.turn)}>取消标星</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

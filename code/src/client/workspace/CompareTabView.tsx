import { useMemo } from 'react';
import {
  branchStatusLabel,
  classifyBranchDocuments,
  plainExcerpt,
  type Branch,
  type DocumentRecord,
  type Project,
  type StarredTurn,
} from '../../domain';

export function CompareTabView({
  project,
  branchA,
  branchB,
  activeBranch,
  onOpenDocDiff,
  onOpenDocRead,
  onCiteStarToActive,
  onAttachDocToActive,
  onSelectBranch,
}: {
  project: Project;
  branchA: Branch;
  branchB: Branch;
  activeBranch?: Branch;
  onOpenDocDiff: (docId: string, fromVersion: number, toVersion: number) => void;
  onOpenDocRead?: (docId: string, versionNumber: number) => void;
  onCiteStarToActive: (sourceBranch: Branch, star: StarredTurn) => void;
  onAttachDocToActive: (docId: string, versionNumber: number) => void;
  onSelectBranch: (branchId: string) => void;
}) {
  const allDocIds = useMemo(() => {
    const ids = new Set<string>([...Object.keys(branchA.docLocks), ...Object.keys(branchB.docLocks)]);
    return [...ids]
      .map((id) => project.documents.find((d) => d.id === id))
      .filter((d): d is DocumentRecord => Boolean(d));
  }, [project.documents, branchA.docLocks, branchB.docLocks]);

  const bucketsA = useMemo(() => classifyBranchDocuments(project, branchA), [project, branchA]);
  const bucketsB = useMemo(() => classifyBranchDocuments(project, branchB), [project, branchB]);

  const outputsA = [...bucketsA.iterated.map((x) => ({ doc: x.doc, ver: x.toVersion, tag: `迭代 v${x.fromVersion}→v${x.toVersion}` })), ...bucketsA.created.map((x) => ({ doc: x.doc, ver: x.version, tag: `新建 v${x.version}` }))];
  const outputsB = [...bucketsB.iterated.map((x) => ({ doc: x.doc, ver: x.toVersion, tag: `迭代 v${x.fromVersion}→v${x.toVersion}` })), ...bucketsB.created.map((x) => ({ doc: x.doc, ver: x.version, tag: `新建 v${x.version}` }))];

  return (
    <div className="ts-tab-body">
      <div className="ts-subbar">
        <div className="ts-subbar-l">
          <strong>两分支三栏对比</strong>
          <button type="button" className="ts-crumb-link" onClick={() => onSelectBranch(branchA.id)}>
            {branchA.title}（{branchStatusLabel[branchA.status]}）
          </button>
          <span className="ts-muted-sm">vs</span>
          <button type="button" className="ts-crumb-link" onClick={() => onSelectBranch(branchB.id)}>
            {branchB.title}（{branchStatusLabel[branchB.status]}）
          </button>
        </div>
        {activeBranch && (
          <div className="ts-subbar-r">
            <span className="ts-muted-sm">当前右侧对话：{activeBranch.title}</span>
          </div>
        )}
      </div>

      <div className="ts-cmp-wrap">
        <section className="ts-cmp-sec">
          <div className="ts-cmp-sec-title">
            <span>① 文档版本差异矩阵</span>
            <span className="ts-muted-sm">标黄项表示两分支锁定版本不同，可一键对比 Diff</span>
          </div>
          {allDocIds.length === 0 ? (
            <p className="ts-muted-empty">这两个分支暂未挂载文档。</p>
          ) : (
            <div className="ts-cmp-table-wrap">
              <table className="ts-cmp-table">
                <thead>
                  <tr>
                    <th>文档路径</th>
                    <th title={branchA.title}>{branchA.title}</th>
                    <th title={branchB.title}>{branchB.title}</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {allDocIds.map((doc) => {
                    const vA = branchA.docLocks[doc.id];
                    const vB = branchB.docLocks[doc.id];
                    const different = vA !== vB;
                    return (
                      <tr key={doc.id}>
                        <td><code>{doc.path}</code></td>
                        <td className={different ? 'ts-cmp-diff-cell' : ''}>{vA ? `v${vA}` : '未挂载'}</td>
                        <td className={different ? 'ts-cmp-diff-cell' : ''}>{vB ? `v${vB}` : '未挂载'}</td>
                        <td>
                          {vA && vB && vA !== vB ? (
                            <button type="button" className="ts-mini-btn" onClick={() => onOpenDocDiff(doc.id, vA, vB)}>
                              查看 v{vA} ↔ v{vB} Diff
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="ts-mini-btn"
                              onClick={() => {
                                const ver = vA ?? vB ?? 1;
                                if (onOpenDocRead) onOpenDocRead(doc.id, ver);
                                else onOpenDocDiff(doc.id, ver, ver);
                              }}
                            >
                              打开文档
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="ts-cmp-sec">
          <div className="ts-cmp-sec-title">
            <span>② 双方 ⭐ 标星重点轮次对照</span>
            <span className="ts-muted-sm">一键带入当前分支输入框进行综合决策</span>
          </div>
          <div className="ts-cmp-grid">
            {[branchA, branchB].map((br) => (
              <div key={br.id} className="ts-cmp-card">
                <div className="ts-cmp-card-head">
                  <strong>{br.title}</strong>
                  <span className="ts-mpill star">★ {br.starredTurns.length}</span>
                </div>
                {br.starredTurns.length === 0 ? (
                  <p className="ts-muted-empty">暂无标星轮次。</p>
                ) : (
                  <div className="ts-cmp-star-list">
                    {br.starredTurns.map((star) => (
                      <div key={star.turn} className="ts-star-item compact">
                        <div className="ts-star-body">
                          <div className="ts-star-title-line">
                            <span className="ts-mpill star">#{star.turn}</span>
                            <span className="ts-star-short-tag">{star.starTitle}</span>
                          </div>
                          {star.answer && <div className="ts-star-excerpt">{plainExcerpt(star.answer, 140)}</div>}
                        </div>
                        {activeBranch && (
                          <button
                            type="button"
                            className="ts-mini-btn"
                            onClick={() => onCiteStarToActive(br, star)}
                          >
                            @ 带入综合
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="ts-cmp-sec">
          <div className="ts-cmp-sec-title">
            <span>③ 产出与迭代文档清单差异</span>
            <span className="ts-muted-sm">可将对方产出直接挂载到当前分支</span>
          </div>
          <div className="ts-cmp-grid">
            {[
              { br: branchA, items: outputsA },
              { br: branchB, items: outputsB },
            ].map(({ br, items }) => (
              <div key={br.id} className="ts-cmp-card">
                <div className="ts-cmp-card-head">
                  <strong>{br.title}</strong>
                  <span className="ts-count-pill">{items.length} 项</span>
                </div>
                {items.length === 0 ? (
                  <p className="ts-muted-empty">暂无新增或原地迭代文档。</p>
                ) : (
                  <div className="ts-cmp-star-list">
                    {items.map((item) => {
                      const activeLockedVer = activeBranch?.docLocks[item.doc.id];
                      const alreadySame = Boolean(activeBranch && (br.id === activeBranch.id || activeLockedVer === item.ver));
                      return (
                        <div key={item.doc.id} className="ts-dcard out">
                          <div className="ts-dcard-top">
                            <span className="ts-dcard-title">{item.doc.path}</span>
                            <span className="ts-ver-badge v2">{item.tag}</span>
                          </div>
                          {activeBranch && (
                            <div className="ts-dcard-foot">
                              <span>
                                {alreadySame
                                  ? `当前分支已锁 v${item.ver}`
                                  : activeLockedVer !== undefined
                                    ? `当前分支锁 v${activeLockedVer}`
                                    : '可跨分支引入'}
                              </span>
                              {!alreadySame && (
                                <button
                                  type="button"
                                  className="ts-mini-btn"
                                  onClick={() => onAttachDocToActive(item.doc.id, item.ver)}
                                >
                                  {activeLockedVer !== undefined ? `切换为 v${item.ver}` : `挂载 v${item.ver} 到当前分支`}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

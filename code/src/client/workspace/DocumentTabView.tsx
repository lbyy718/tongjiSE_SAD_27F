import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  branchStatusLabel,
  docOriginLabel,
  type Branch,
  type DiskDocStatus,
  type DocumentRecord,
  type Project,
} from '../../domain';
import { computeLineDiff } from '../../diff';
import { RenderedFile } from '../RenderedFile';

export function DocumentTabView({
  project,
  doc,
  diskStatus,
  activeBranch,
  initialMode = 'read',
  initialCompareFrom,
  initialCompareTo,
  openNonce,
  onSaveEdit,
  onSyncFromDisk,
  onRestoreToDisk,
  onLockVersion,
  onCiteDoc,
  onSwitchBranch,
  onJumpToTurn,
  onError,
}: {
  project: Project;
  doc: DocumentRecord;
  diskStatus?: DiskDocStatus;
  activeBranch?: Branch;
  initialMode?: 'read' | 'edit' | 'diff';
  initialCompareFrom?: number;
  initialCompareTo?: number;
  openNonce?: number;
  onSaveEdit: (params: { docId: string; branchId: string; content: string; writeToDisk: boolean; note?: string }) => Promise<number | void>;
  onSyncFromDisk: (docId: string, branchId: string) => Promise<void>;
  onRestoreToDisk: (docId: string, versionNumber: number) => Promise<void>;
  onLockVersion: (branchId: string, docId: string, versionNumber: number) => void;
  onCiteDoc: (doc: DocumentRecord, versionNumber: number) => void;
  onSwitchBranch: (branchId: string) => void;
  onJumpToTurn: (branchId: string, turn: number) => void;
  onError?: (message: string) => void;
}) {
  const isLockedInBranch = Boolean(activeBranch && activeBranch.docLocks[doc.id] !== undefined);
  const lockedVersion = (activeBranch ? activeBranch.docLocks[doc.id] : undefined) ?? doc.versions.length;
  const [selectedVer, setSelectedVer] = useState<number>(initialCompareTo ?? lockedVersion);
  const [mode, setMode] = useState<'read' | 'edit' | 'diff'>(initialMode);
  const [diffBase, setDiffBase] = useState<number | 'disk'>(
    initialCompareFrom ?? (selectedVer > 1 ? selectedVer - 1 : 1),
  );
  const [draft, setDraft] = useState('');
  const [editNote, setEditNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [confirmDiskChoice, setConfirmDiskChoice] = useState(false);
  const [ignoreDiskDrift, setIgnoreDiskDrift] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setSelectedVer(initialCompareTo ?? lockedVersion);
  }, [doc.id, lockedVersion, initialCompareTo, openNonce]);

  useEffect(() => {
    setMode(initialMode);
    if (initialCompareFrom !== undefined) setDiffBase(initialCompareFrom);
    if (initialMode === 'edit') {
      const targetVerNum = initialCompareTo ?? lockedVersion;
      const targetObj = doc.versions.find((v) => v.number === targetVerNum) ?? doc.versions.at(-1);
      setDraft(targetObj?.content ?? '');
      setEditNote('');
      setConfirmDiskChoice(false);
    }
  }, [doc.id, initialMode, initialCompareFrom, initialCompareTo, openNonce]);

  // Auto-grow the frameless document editor height so long documents flow naturally without an inner scroll box.
  useLayoutEffect(() => {
    if (mode !== 'edit') return;
    const el = editorRef.current;
    if (!el) return;
    const syncHeight = () => {
      el.style.height = 'auto';
      el.style.height = `${Math.max(260, el.scrollHeight)}px`;
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        syncHeight();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [mode, draft]);

  // Reset dismissed Disk Drift banner whenever the disk file content actually changes again.
  useEffect(() => {
    setIgnoreDiskDrift(false);
  }, [doc.id, diskStatus?.diskSha256]);

  const currentVersionObj = doc.versions.find((v) => v.number === selectedVer) ?? doc.versions.at(-1)!;
  const isDirty = Boolean(diskStatus && diskStatus.exists && diskStatus.matchedVersion === undefined);
  const isMissingOnDisk = Boolean(diskStatus && !diskStatus.exists);
  const diskVersionNum = diskStatus?.matchedVersion;
  const isDiskAlreadySelected = Boolean(!isDirty && diskStatus?.exists && diskVersionNum === selectedVer);
  const isBranchBehindDisk = Boolean(
    !isDirty &&
    diskStatus?.exists &&
    diskVersionNum !== undefined &&
    activeBranch?.docLocks[doc.id] !== undefined &&
    diskVersionNum !== activeBranch.docLocks[doc.id],
  );
  const hasUnsavedChanges = mode === 'edit' && draft !== currentVersionObj.content;

  const usedByBranches = useMemo(
    () =>
      project.branches
        .filter((b) => b.docLocks[doc.id] !== undefined)
        .map((b) => ({ branch: b, ver: b.docLocks[doc.id]! })),
    [project.branches, doc.id],
  );

  const diskTextForDiff =
    diskStatus?.diskContent ??
    (diskVersionNum ? doc.versions.find((v) => v.number === diskVersionNum)?.content : undefined);
  const diskDiffUnavailable = mode === 'diff' && diffBase === 'disk' && diskTextForDiff === undefined;

  const diffLines = useMemo(() => {
    if (mode !== 'diff') return [];
    if (diffBase === 'disk') {
      if (diskTextForDiff === undefined) return [];
      // Compare selected snapshot vN (old) -> current disk content (new), so disk additions are green (+) and deletions are red (-).
      return computeLineDiff(currentVersionObj.content, diskTextForDiff);
    }
    const baseVer = doc.versions.find((v) => v.number === diffBase) ?? doc.versions[0];
    return computeLineDiff(baseVer.content, currentVersionObj.content);
  }, [mode, diffBase, currentVersionObj, doc.versions, diskTextForDiff]);

  function startEditing() {
    if (mode === 'edit') return;
    setDraft(currentVersionObj.content);
    setEditNote('');
    setConfirmDiskChoice(false);
    setMode('edit');
  }

  function selectVersion(nextVer: number) {
    if (nextVer === selectedVer) return;
    const prevContent = currentVersionObj.content;
    setSelectedVer(nextVer);
    if (mode === 'edit' && draft === prevContent) {
      const nextObj = doc.versions.find((v) => v.number === nextVer);
      if (nextObj) setDraft(nextObj.content);
    }
  }

  async function submitSave(writeToDisk: boolean) {
    if (!activeBranch || saving) return;
    setSaving(true);
    try {
      const savedVer = await onSaveEdit({
        docId: doc.id,
        branchId: activeBranch.id,
        content: draft,
        writeToDisk,
        note: editNote.trim() || undefined,
      });
      if (typeof savedVer === 'number' && savedVer >= 1) {
        setSelectedVer(savedVer);
      }
      setConfirmDiskChoice(false);
      setMode('read');
    } catch (cause) {
      onError?.(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }

  async function runDiskAction(task: () => Promise<void>) {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await task();
    } catch (cause) {
      onError?.(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(false);
    }
  }

  function handleSaveClick() {
    if (!activeBranch || !hasUnsavedChanges) return;
    // L1 Rule 1: if disk already moved to another version or was externally modified, let user choose snapshot-only vs write-disk
    if (isDirty || isBranchBehindDisk) {
      setConfirmDiskChoice(true);
      return;
    }
    void submitSave(true);
  }

  async function handleSyncDiskClick() {
    if (!activeBranch) return;
    const prevVer = selectedVer;
    await runDiskAction(async () => {
      await onSyncFromDisk(doc.id, activeBranch.id);
      if (mode === 'diff' && diffBase === 'disk') {
        setDiffBase(prevVer);
      }
    });
  }

  return (
    <div className="ts-tab-body">
      <div className="ts-detail-wrap">
        <div className="ts-detail-head">
          <div>
            <h2 className="ts-detail-title">{doc.title}</h2>
            <div className="ts-muted-sm">
              <code>{doc.path}</code>
              {activeBranch?.docLocks[doc.id] !== undefined && ` · 当前分支锁定 v${activeBranch.docLocks[doc.id]}`}
              {` · 共 ${doc.versions.length} 个快照版本`}
            </div>
          </div>
          <div className="ts-subbar-r">
            <select
              className="ts-select"
              aria-label="选择文档快照版本"
              value={selectedVer}
              onChange={(e) => selectVersion(Number(e.target.value))}
            >
              {doc.versions.map((v) => (
                <option key={v.id} value={v.number}>
                  v{v.number}（{docOriginLabel(v).short}）
                </option>
              ))}
            </select>
            {activeBranch && activeBranch.docLocks[doc.id] !== selectedVer && (
              <button
                type="button"
                className="ts-btn-outline"
                onClick={() => onLockVersion(activeBranch.id, doc.id, selectedVer)}
              >
                {isLockedInBranch ? `本分支改锁 v${selectedVer}` : `挂载 v${selectedVer} 到本分支`}
              </button>
            )}
            <div className="ts-seg">
              <button type="button" className={mode === 'read' ? 'active' : ''} onClick={() => setMode('read')}>阅读</button>
              <button type="button" className={mode === 'edit' ? 'active' : ''} onClick={startEditing} disabled={!activeBranch}>编辑</button>
              <button type="button" className={mode === 'diff' ? 'active' : ''} onClick={() => setMode('diff')}>Diff</button>
            </div>
            <button type="button" className="ts-btn-outline" onClick={() => onCiteDoc(doc, selectedVer)}>
              @ 引用 v{selectedVer}
            </button>
          </div>
        </div>

        {/* L1 Rule 3: External Disk Edit (Disk Drift) */}
        {isDirty && !ignoreDiskDrift && activeBranch && (
          <div className="ts-sync-banner dirty">
            <div>
              <strong>磁盘已变更（尚未存为新版本）</strong>：检测到外部编辑器修改了硬盘上的 <code>{doc.path}</code>，与{isLockedInBranch ? `当前锁定快照 v${lockedVersion}` : `最新快照 v${lockedVersion}`}不一致。
            </div>
            <div className="ts-subbar-r">
              <button
                type="button"
                className="ts-btn-warn"
                disabled={busyAction}
                onClick={() => void handleSyncDiskClick()}
              >
                {busyAction ? '同步中…' : `存为 v${doc.versions.length + 1}`}
              </button>
              <button
                type="button"
                className="ts-btn-outline"
                onClick={() => {
                  setSelectedVer(lockedVersion);
                  setDiffBase('disk');
                  setMode('diff');
                }}
              >
                对比磁盘 ↔ v{lockedVersion}
              </button>
              <button
                type="button"
                className="ts-btn-ghost"
                onClick={() => setIgnoreDiskDrift(true)}
              >
                暂不更新，继续用旧版
              </button>
            </div>
          </div>
        )}

        {/* L1 Rule 4: Branch locks older version while disk is at newer saved version */}
        {isBranchBehindDisk && activeBranch && diskVersionNum !== undefined && (
          <div className="ts-sync-banner behind">
            <div>
              <strong>分支锁 v{lockedVersion}（磁盘当前为 v{diskVersionNum}）</strong>：切换分支不会静默覆盖硬盘；下方默认展示本分支锁定的 v{lockedVersion} 快照。
            </div>
            <div className="ts-subbar-r">
              <button
                type="button"
                className="ts-btn-outline"
                onClick={() => onLockVersion(activeBranch.id, doc.id, diskVersionNum)}
              >
                更新本分支到 v{diskVersionNum}
              </button>
              <button
                type="button"
                className="ts-btn-outline"
                onClick={() => {
                  setSelectedVer(lockedVersion);
                  setDiffBase(diskVersionNum);
                  setMode('diff');
                }}
              >
                对比 v{diskVersionNum} ↔ v{lockedVersion}
              </button>
              <button
                type="button"
                className="ts-btn-warn"
                disabled={busyAction}
                onClick={() => void runDiskAction(() => onRestoreToDisk(doc.id, lockedVersion))}
              >
                {busyAction ? '恢复中…' : `恢复 v${lockedVersion} 到硬盘`}
              </button>
            </div>
          </div>
        )}

        {/* Missing on disk */}
        {isMissingOnDisk && (
          <div className="ts-sync-banner dirty">
            <div>
              <strong>磁盘文件已移除</strong>：工作区硬盘中未找到 <code>{doc.path}</code>，历史快照完好保留。
            </div>
            <button
              type="button"
              className="ts-btn-warn"
              disabled={busyAction}
              onClick={() => void runDiskAction(() => onRestoreToDisk(doc.id, selectedVer))}
            >
              {busyAction ? '恢复中…' : `恢复 v${selectedVer} 到硬盘`}
            </button>
          </div>
        )}

        {/* Lineage & cross-branch usage */}
        <div className="ts-lineage-box">
          <div className="ts-lineage-title">
            <span>自动演进链（点击版本切换）</span>
            {diskStatus?.exists && (
              <button
                type="button"
                className="ts-mini-btn"
                disabled={busyAction || isDiskAlreadySelected}
                title={
                  isDiskAlreadySelected
                    ? `当前硬盘内容已与 v${selectedVer} 一致`
                    : '将当前选中快照显式写回工作区硬盘（如有未存改盘会自动先存兜底快照）'
                }
                onClick={() => void runDiskAction(() => onRestoreToDisk(doc.id, selectedVer))}
              >
                {busyAction ? '恢复中…' : isDiskAlreadySelected ? `硬盘已是 v${selectedVer}` : `显式恢复 v${selectedVer} 到硬盘`}
              </button>
            )}
          </div>
          <div className="ts-lineage-chain">
            {doc.versions.map((v, idx) => {
              const sourceBranch = v.lineage?.branchId
                ? project.branches.find((b) => b.id === v.lineage?.branchId)
                : undefined;
              const origin = docOriginLabel(v);
              return (
                <span key={v.id} className="ts-lin-item">
                  {idx > 0 && <span className="ts-lin-arrow">→</span>}
                  <button
                    type="button"
                    className={`ts-lin-node ${v.number === selectedVer ? 'cur' : ''}`}
                    onClick={() => selectVersion(v.number)}
                    title={v.lineage?.note || v.savedAt}
                  >
                    v{v.number}
                    {origin.short !== '用户' ? ` · ${origin.short}` : ''}
                  </button>
                  {sourceBranch && v.lineage?.turn && (
                    <button
                      type="button"
                      className="ts-lin-node turn"
                      onClick={() => onJumpToTurn(sourceBranch.id, v.lineage!.turn!)}
                      title={`跳转到「${sourceBranch.title}」第 ${v.lineage.turn} 轮`}
                    >
                      {sourceBranch.title} #{v.lineage.turn}
                    </button>
                  )}
                </span>
              );
            })}
          </div>
          {usedByBranches.length > 0 && (
            <div className="ts-usage-row">
              <span>各分支使用情况：</span>
              {usedByBranches.map(({ branch, ver }) => (
                <button
                  type="button"
                  key={branch.id}
                  className="ts-usage-chip"
                  onClick={() => onSwitchBranch(branch.id)}
                >
                  {branch.title}（{branchStatusLabel[branch.status]}）· 锁 v{ver}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Main view body */}
        {mode === 'edit' ? (
          <div className="ts-edit-panel">
            <div className="ts-edit-bar">
              <input
                className="ts-input ts-edit-note"
                placeholder="可选：填写本次修改说明（会记录到演进链）"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
              />
              <div className="ts-edit-actions">
                <button type="button" className="ts-btn-ghost" onClick={() => setMode('read')}>取消</button>
                <button
                  type="button"
                  className="ts-btn-primary"
                  disabled={saving || !hasUnsavedChanges}
                  title={hasUnsavedChanges ? `保存修改并生成快照 v${doc.versions.length + 1}` : '内容未改动，编辑后可保存为新版本'}
                  onClick={handleSaveClick}
                >
                  {saving ? '正在保存…' : hasUnsavedChanges ? `保存为 v${doc.versions.length + 1}` : '内容未改动'}
                </button>
              </div>
            </div>
            {confirmDiskChoice && (
              <div className="ts-sync-banner dirty">
                <div>
                  <strong>检测到硬盘内容与当前分支锁定版本不同</strong>：请选择保存方式（不影响其他分支的版本锁）：
                </div>
                <div className="ts-subbar-r">
                  <button type="button" className="ts-btn-outline" disabled={saving} onClick={() => void submitSave(false)}>
                    仅存快照供本分支使用
                  </button>
                  <button type="button" className="ts-btn-warn" disabled={saving} onClick={() => void submitSave(true)}>
                    存快照并同步写盘
                  </button>
                  <button type="button" className="ts-btn-ghost" onClick={() => setConfirmDiskChoice(false)}>取消</button>
                </div>
              </div>
            )}
            <textarea
              ref={editorRef}
              className="ts-editor-area"
              aria-label={`编辑 ${doc.path}`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck={false}
            />
          </div>
        ) : mode === 'diff' ? (
          <div className="ts-diff-box">
            <div className="ts-diff-head">
              <span>{diffBase === 'disk' ? `行级对比（当前选中 v${selectedVer} → 磁盘当前内容）：` : '行级对比（基准 → 当前选中）：'}</span>
              <select
                className="ts-select"
                value={String(diffBase)}
                onChange={(e) => setDiffBase(e.target.value === 'disk' ? 'disk' : Number(e.target.value))}
              >
                {doc.versions.map((v) => (
                  <option key={v.id} value={String(v.number)}>基准 v{v.number}</option>
                ))}
                {diskStatus?.exists && <option value="disk">与磁盘当前内容对比</option>}
              </select>
              <span>{diffBase === 'disk' ? `v${selectedVer} → 磁盘` : `→ 当前选中 v${selectedVer}`}</span>
            </div>
            {diskDiffUnavailable ? (
              <p className="ts-muted-empty">磁盘当前内容过大（超过 200KB）或暂不可读，无法在线预览行级 Diff；可先点击「存为新版本」后对比快照。</p>
            ) : (
              <div className="ts-diff-lines">
                {diffLines.map((line, i) => (
                  <div key={i} className={`ts-diff-line ts-diff-${line.kind}`}>
                    <span className="ts-diff-sign">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}</span>
                    <span>{line.text || ' '}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="ts-content-box">
            <RenderedFile file={{ path: doc.path, text: currentVersionObj.content, eof: true }} />
          </div>
        )}
      </div>
    </div>
  );
}

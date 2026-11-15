import { relationLabel, roleLabel, type BlockVersion, type Command, type Plan, type Project, type Relation } from '../../domain';
import type { useCanvasInteraction } from './useCanvasInteraction';

const curve = (x1: number, y1: number, x2: number, y2: number, direction = 1) => {
  const bend = Math.max(60, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + bend * direction},${y1} ${x2 - bend * direction},${y2} ${x2},${y2}`;
};
export function CanvasObjects({ project, plan, selected, activeRelation, busy, marker, interaction, titleOf, onSelect, onEdit, onRelation, act }: {
  project: Project;
  plan?: Plan;
  selected?: string;
  activeRelation?: Relation;
  busy: boolean;
  marker: string;
  interaction: ReturnType<typeof useCanvasInteraction>;
  titleOf: (id: string) => string;
  onSelect: (id: string) => void;
  onEdit: (version: BlockVersion) => void;
  onRelation: (id: string) => void;
  act: (command: Command) => Promise<boolean>;
}) {
  const members = plan?.members ?? [];
  const { view, connection, getPosition, begin, move, end, startConnection } = interaction;
  return <div className="ts-graph-transform" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
    <svg className="ts-graph-edges" width={Math.max(1000, ...members.map((item) => item.x + 400))} height={Math.max(700, ...members.map((item) => item.y + 250))} aria-label="对象关系">
      <defs><marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="currentColor" /></marker></defs>
      {plan?.relations.map((relation) => {
        const from = getPosition(relation.source); const to = getPosition(relation.target);
        const direction = to.x >= from.x ? 1 : -1;
        const x1 = from.x + (direction === 1 ? 220 : 0); const y1 = from.y + 66;
        const x2 = to.x + (direction === 1 ? 0 : 220); const y2 = to.y + 66;
        const path = curve(x1, y1, x2, y2, direction);
        const label = `${titleOf(relation.source)} ${relationLabel(relation)} ${titleOf(relation.target)}`;
        return <g key={relation.id} role="button" tabIndex={0} aria-label={label} aria-pressed={activeRelation?.id === relation.id} className={`ts-edge${activeRelation?.id === relation.id ? ' ts-edge-selected' : ''}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onRelation(relation.id); }} onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onRelation(relation.id); }
        }}>
          <path className="ts-edge-hit" d={path} fill="none" />
          <path className="ts-edge-line" d={path} fill="none" markerEnd={`url(#${marker})`} />
          <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 + (direction === 1 ? -10 : 18)}>{relationLabel(relation)}</text>
          <title>{relation.description ?? label}</title>
        </g>;
      })}
      {connection && (() => {
        const from = getPosition(connection.source); const direction = connection.side === 'right' ? 1 : -1;
        return <path className="ts-edge-preview" d={curve(from.x + (direction === 1 ? 220 : 0), from.y + 66, connection.x, connection.y, direction)} fill="none" markerEnd={`url(#${marker})`} />;
      })()}
    </svg>
    {members.map((member) => {
      const block = project.blocks.find((item) => item.id === member.blockId)!;
      const version = block.versions.find((item) => item.id === member.versionId)!;
      const position = getPosition(member.blockId);
      const highlighted = selected === block.id || activeRelation?.source === block.id || activeRelation?.target === block.id;
      const metadata = [
        project.categories?.find((item) => item.id === member.categoryId)?.title,
        block.versions.at(-1)!.id !== version.id ? '有新版本' : '',
        project.plans.filter((item) => item.members.some((value) => value.blockId === block.id)).length > 1 ? '多方案使用' : '',
      ].filter(Boolean).join(' · ') || '对象';
      return <div role="button" tabIndex={0} key={block.id} data-block-id={block.id} aria-label={`${version.title} · ${roleLabel[member.role ?? 'note']} · v${version.number}`} aria-pressed={selected === block.id} className={`ts-block ts-role-${member.role ?? 'note'} ${highlighted ? 'ts-block-selected' : ''}${connection?.target === block.id ? ' ts-block-connect-target' : ''}`} style={{ left: position.x, top: position.y }}
        onPointerDown={(event) => { event.stopPropagation(); begin(event, block.id); }}
        onPointerMove={(event) => { event.stopPropagation(); move(event); }}
        onPointerUp={(event) => { event.stopPropagation(); end(); }}
        onDoubleClick={() => { onSelect(block.id); onEdit(version); }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter') { event.preventDefault(); onSelect(block.id); }
          if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) && plan && !busy) {
            event.preventDefault();
            void act({ type: 'member.move', planId: plan.id, blockId: block.id, x: position.x + (event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20 : 0), y: position.y + (event.key === 'ArrowUp' ? -20 : event.key === 'ArrowDown' ? 20 : 0) });
          }
        }}>
        <span className="ts-block-badges"><span>{roleLabel[member.role ?? 'note']}</span><small>对象 v{version.number}</small></span>
        <strong>{version.title}</strong>
        <span className="ts-block-description">{version.path ?? version.content.slice(0, 100)}</span>
        <span className="ts-block-role">{metadata}</span>
        {(['left', 'right'] as const).map((side) => <button key={side} className={`ts-connection-handle ts-connection-${side}`} aria-label={`从${version.title}${side === 'left' ? '左' : '右'}侧创建关系`} title="拖向目标对象" disabled={busy} onPointerDown={(event) => startConnection(event, block.id, side)} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} />)}
      </div>;
    })}
  </div>;
}

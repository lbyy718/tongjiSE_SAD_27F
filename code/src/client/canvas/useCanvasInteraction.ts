import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Command, Member, Plan } from '../../domain';
import { fitViewport, zoomAt, type Viewport } from '../canvas-viewport';

interface Connection { source: string; side: 'left' | 'right'; x: number; y: number; target?: string }
interface Drag { id?: string; x: number; y: number; left: number; top: number; moved: boolean }
interface Point { x: number; y: number }

export function useCanvasInteraction({ plan, revision, busy, act, onSelect, onClear, onStart, onConnect }: {
  plan?: Plan;
  revision: number;
  busy: boolean;
  act: (command: Command) => Promise<boolean>;
  onSelect: (id: string) => void;
  onClear: () => void;
  onStart: () => void;
  onConnect: (source: string, target: string) => void;
}) {
  const [view, setView] = useState<Viewport>({ x: 24, y: 24, zoom: 1 });
  const viewRef = useRef(view);
  const [positions, setPositions] = useState<Record<string, Point>>({});
  const positionsRef = useRef(positions);
  const [connection, setConnection] = useState<Connection>();
  const connectionRef = useRef<Connection | undefined>(undefined);
  const drag = useRef<Drag | undefined>(undefined);
  const stage = useRef<HTMLDivElement>(null);
  const members: Member[] = plan?.members ?? [];
  const getPosition = (id: string) => positionsRef.current[id] ?? members.find((item) => item.blockId === id) ?? { x: 0, y: 0 };
  function changeView(next: Viewport) { viewRef.current = next; setView(next); }
  function clearPositions() { positionsRef.current = {}; setPositions({}); }
  function localPoint(clientX: number, clientY: number) {
    const element = stage.current!;
    const bounds = element.getBoundingClientRect();
    return {
      x: (clientX - bounds.left) * element.clientWidth / Math.max(1, bounds.width),
      y: (clientY - bounds.top) * element.clientHeight / Math.max(1, bounds.height),
    };
  }
  function fit() {
    const element = stage.current;
    if (element) changeView(fitViewport(members.map((item) => getPosition(item.blockId)), element.clientWidth, element.clientHeight));
  }
  function cancelConnection() { connectionRef.current = undefined; setConnection(undefined); }
  function cancel() { drag.current = undefined; cancelConnection(); clearPositions(); }
  useEffect(() => { cancel(); }, [plan?.id]);
  useEffect(() => { clearPositions(); }, [revision]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    let frame: number;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => changeView(fitViewport(members, element.clientWidth, element.clientHeight)));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [plan?.id, members.length]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = localPoint(event.clientX, event.clientY);
      changeView(zoomAt(viewRef.current, viewRef.current.zoom * Math.exp(-event.deltaY * .0015), point.x, point.y));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [plan?.id]);
  function startConnection(event: PointerEvent<HTMLButtonElement>, source: string, side: 'left' | 'right') {
    event.stopPropagation(); event.preventDefault();
    if (event.button !== 0 || busy) return;
    drag.current = undefined; onStart();
    const point = localPoint(event.clientX, event.clientY);
    const value = { source, side, x: (point.x - viewRef.current.x) / viewRef.current.zoom, y: (point.y - viewRef.current.y) / viewRef.current.zoom };
    connectionRef.current = value; setConnection(value);
    stage.current?.focus(); stage.current?.setPointerCapture(event.pointerId);
  }
  function begin(event: PointerEvent<HTMLDivElement>, id?: string) {
    if (event.button !== 0 && event.button !== 1) return;
    if (id && busy) return;
    if (connectionRef.current || (!id && (event.target as Element).closest('.ts-block, .ts-edge, .ts-relation-editor'))) return;
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    const position = id ? getPosition(id) : viewRef.current;
    const point = localPoint(event.clientX, event.clientY);
    drag.current = { id, x: point.x, y: point.y, left: position.x, top: position.y, moved: false };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    if (connectionRef.current) {
      const point = localPoint(event.clientX, event.clientY);
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId;
      const value = {
        ...connectionRef.current,
        x: (point.x - viewRef.current.x) / viewRef.current.zoom,
        y: (point.y - viewRef.current.y) / viewRef.current.zoom,
        target: target && target !== connectionRef.current.source && members.some((item) => item.blockId === target) ? target : undefined,
      };
      connectionRef.current = value; setConnection(value); return;
    }
    const value = drag.current;
    if (!value) return;
    const point = localPoint(event.clientX, event.clientY);
    const dx = point.x - value.x; const dy = point.y - value.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) value.moved = true;
    if (!value.moved) return;
    if (value.id) {
      const next = { ...positionsRef.current, [value.id]: { x: Math.max(0, value.left + dx / viewRef.current.zoom), y: Math.max(0, value.top + dy / viewRef.current.zoom) } };
      positionsRef.current = next; setPositions(next);
    } else changeView({ ...viewRef.current, x: value.left + dx, y: value.top + dy });
  }
  function end() {
    if (connectionRef.current) {
      const value = connectionRef.current; cancelConnection();
      if (value.target) onConnect(value.source, value.target);
      return;
    }
    const value = drag.current; drag.current = undefined;
    if (!value) return;
    if (value.id && value.moved && plan) {
      const position = getPosition(value.id);
      void act({ type: 'member.move', planId: plan.id, blockId: value.id, x: position.x, y: position.y });
    } else if (value.id) onSelect(value.id);
    else if (!value.moved) onClear();
  }
  return { stage, view, viewRef, connection, getPosition, changeView, fit, cancel, cancelConnection, startConnection, begin, move, end };
}

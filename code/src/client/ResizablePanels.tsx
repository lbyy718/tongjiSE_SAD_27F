import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

const KEY = 'dsh-tracespace.panels.v1';
function loadWidths(): [number, number] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(value) && value.length === 2 && value.every((item) => Number.isFinite(item) && item >= 180 && item <= 1000)) return value as [number, number];
  } catch { /* Use initial geometry when storage is unavailable. */ }
  return [210, 360];
}

export function ResizablePanels({ files, content, chat }: { files?: ReactNode; content: ReactNode; chat: ReactNode }) {
  const [widths, setWidths] = useState(loadWidths);
  const [room, setRoom] = useState(0);
  const root = useRef<HTMLElement>(null);
  const drag = useRef<{ index: number; x: number; width: number } | undefined>(undefined);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(widths)); } catch { /* Layout remains usable in memory. */ } }, [widths]);
  const compact = room > 0 && room < 760;
  const centerReserve = 328;
  const chatWidth = Math.min(widths[1], Math.max(300, room - (files ? 190 : 0) - centerReserve));
  const fileWidth = Math.min(widths[0], Math.max(180, room - chatWidth - centerReserve));
  function resize(index: number, next: number) {
    const max = index === 0 ? Math.max(180, room - chatWidth - centerReserve) : Math.max(300, room - (files ? fileWidth : 0) - centerReserve);
    setWidths((value) => value.map((width, i) => i === index ? Math.max(index === 0 ? 180 : 300, Math.min(max, next)) : width) as [number, number]);
  }
  function start(event: PointerEvent<HTMLDivElement>, index: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { index, x: event.clientX, width: index === 0 ? fileWidth : chatWidth };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (state) resize(state.index, state.width + (event.clientX - state.x) * (state.index === 0 ? 1 : -1));
  }
  function key(event: KeyboardEvent, index: number) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    resize(index, event.key === 'Home' ? 180 : event.key === 'End' ? room : (index === 0 ? fileWidth : chatWidth) + (event.key === 'ArrowRight' ? 24 : -24) * (index === 0 ? 1 : -1));
  }
  function separator(index: number, label: string) {
    return <div role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={index === 0 ? 180 : 300} aria-valuemax={Math.max(index === 0 ? 180 : 300, room - centerReserve)} aria-valuenow={Math.round(index === 0 ? fileWidth : chatWidth)} tabIndex={0} className="ts-resizer" onPointerDown={(event) => start(event, index)} onPointerMove={move} onPointerUp={() => { drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }} onLostPointerCapture={() => { drag.current = undefined; }} onKeyDown={(event) => key(event, index)} />;
  }
  return <main ref={root} className={`ts-body ts-resizable ${files ? '' : 'ts-files-hidden'} ${compact ? 'ts-compact-panels' : ''}`} style={{ '--ts-files-width': `${fileWidth}px`, '--ts-chat-width': `${chatWidth}px` } as CSSProperties}>
    {files}{!compact && files && separator(0, '调整文件区宽度')}{content}{!compact && separator(1, '调整对话区宽度')}{chat}
  </main>;
}

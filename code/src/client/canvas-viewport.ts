export interface Viewport { x: number; y: number; zoom: number }
export const clampZoom = (zoom: number) => Math.max(.2, Math.min(2.5, zoom));
export function zoomAt(view: Viewport, zoom: number, x: number, y: number): Viewport {
  const next = clampZoom(zoom);
  const scale = next / view.zoom;
  return { zoom: next, x: x - (x - view.x) * scale, y: y - (y - view.y) * scale };
}
export function fitViewport(points: readonly { x: number; y: number }[], width: number, height: number): Viewport {
  if (!points.length) return { x: 36, y: 36, zoom: 1 };
  const left = Math.min(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  const contentWidth = Math.max(...points.map((point) => point.x + 268)) - left;
  const contentHeight = Math.max(...points.map((point) => point.y + 168)) - top;
  const zoom = Math.min(1, clampZoom(Math.min(Math.max(1, width - 96) / contentWidth, Math.max(1, height - 116) / contentHeight)));
  return { zoom, x: (width - contentWidth * zoom) / 2 - left * zoom, y: (height - contentHeight * zoom) / 2 - top * zoom };
}

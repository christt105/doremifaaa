import type { Osmd } from './osmd';

export interface MeasureBox {
  measure: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const UNIT_PX = 10;
const PAD_Y = 2;

/** Measure columns of the rendered score as one box per measure and system, spanning every staff, in OSMD units. */
export function measureBoxes(osmd: Osmd): MeasureBox[] {
  const boxes: MeasureBox[] = [];
  osmd.GraphicSheet.MeasureList.forEach((column, measure) => {
    const bySystem = new Map<unknown, { x0: number; y0: number; x1: number; y1: number }>();
    for (const gm of column) {
      if (!gm) continue;
      const pos = gm.PositionAndShape.AbsolutePosition;
      const size = gm.PositionAndShape.Size;
      const key = gm.ParentStaffLine?.ParentMusicSystem ?? 0;
      const b = bySystem.get(key);
      const x0 = pos.x;
      const y0 = pos.y;
      const x1 = pos.x + size.width;
      const y1 = pos.y + size.height;
      if (!b) bySystem.set(key, { x0, y0, x1, y1 });
      else {
        b.x0 = Math.min(b.x0, x0);
        b.y0 = Math.min(b.y0, y0);
        b.x1 = Math.max(b.x1, x1);
        b.y1 = Math.max(b.y1, y1);
      }
    }
    for (const b of bySystem.values()) boxes.push({ measure, x: b.x0, y: b.y0 - PAD_Y, width: b.x1 - b.x0, height: b.y1 - b.y0 + 2 * PAD_Y });
  });
  return boxes;
}

export function measureAtPoint(boxes: MeasureBox[], x: number, y: number): number | null {
  const hit = boxes.find((b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height);
  return hit ? hit.measure : null;
}

/** Maps a pointer position in client pixels to an OSMD unit position inside the rendered svg. The view box already carries the zoom; without one the zoom is applied directly. */
export function toOsmdUnits(svg: SVGSVGElement, zoom: number, clientX: number, clientY: number): { x: number; y: number } {
  const rect = svg.getBoundingClientRect();
  const view = svg.viewBox?.baseVal;
  const scale = view && view.width > 0 && rect.width > 0 ? view.width / rect.width / UNIT_PX : 1 / (UNIT_PX * zoom);
  return { x: (clientX - rect.left) * scale, y: (clientY - rect.top) * scale };
}

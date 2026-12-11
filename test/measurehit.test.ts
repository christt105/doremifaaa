import { describe, expect, it } from 'vitest';
import { measureAtPoint, toOsmdUnits, type MeasureBox } from '../src/lib/measurehit';

const boxes: MeasureBox[] = [
  { measure: 0, x: 0, y: 0, width: 20, height: 18 },
  { measure: 1, x: 20, y: 0, width: 20, height: 18 },
  { measure: 2, x: 0, y: 30, width: 25, height: 18 }
];

describe('measure hit testing', () => {
  it('finds the measure under a point on any system', () => {
    expect(measureAtPoint(boxes, 5, 9)).toBe(0);
    expect(measureAtPoint(boxes, 30, 17)).toBe(1);
    expect(measureAtPoint(boxes, 10, 40)).toBe(2);
  });

  it('returns null outside every measure', () => {
    expect(measureAtPoint(boxes, 10, 24)).toBeNull();
    expect(measureAtPoint(boxes, 90, 5)).toBeNull();
  });

  it('converts client pixels through the view box scale and the zoom', () => {
    const rect = { left: 100, top: 50, width: 400 };
    const withView = { getBoundingClientRect: () => rect, viewBox: { baseVal: { width: 200 } } } as unknown as SVGSVGElement;
    expect(toOsmdUnits(withView, 1, 300, 150)).toEqual({ x: 10, y: 5 });
    const zoomedView = { getBoundingClientRect: () => rect, viewBox: { baseVal: { width: 400 / 1.25 } } } as unknown as SVGSVGElement;
    expect(toOsmdUnits(zoomedView, 1.25, 300, 150)).toEqual({ x: 16, y: 8 });
    const noView = { getBoundingClientRect: () => rect, viewBox: { baseVal: { width: 0 } } } as unknown as SVGSVGElement;
    expect(toOsmdUnits(noView, 2, 300, 150)).toEqual({ x: 10, y: 5 });
  });
});

import type { IslandShape } from "@/lib/types";

export type LngLatPair = [number, number];

export type WindDomain = {
  nx: number;
  ny: number;
  cellM: number;
  // One byte per cell, row-major from cell (0, 0); 1 is a building.
  mask: Uint8Array;
  // Share of building cells in a window of about DENSITY_WINDOW_M around each cell, 0 to 255, same layout as mask.
  density: Uint8Array;
  // Grid corners (0, 0), (nx, 0), (nx, ny), (0, ny): texture origin first, as MapLibre image sources order them.
  corners: [LngLatPair, LngLatPair, LngLatPair, LngLatPair];
  // Cell centre in the island's local metres (x east, y north).
  toLocal(i: number, j: number): [number, number];
};

// minMarginM: the least open water on every side, whatever the island's size.
export type DomainOptions = { maxCells: [number, number]; minCellM: number; maxCellM: number; minMarginM?: number };

const MARGIN_UPWIND = 0.15;
const MARGIN_DOWNWIND = 0.35;
const MARGIN_SIDES = 0.15;
const MIN_EXTENT_M = 50;
const DENSITY_WINDOW_M = 18;
const METRES_PER_DEG_LAT = 110574;
const METRES_PER_DEG_LON_EQUATOR = 111320;

type Box = { minX: number; minY: number; maxX: number; maxY: number };

function rotationFor(windFromDeg: number) {
  const flowRad = ((windFromDeg + 180) * Math.PI) / 180;
  // d: where the air goes (+x in the solver); n: 90 degrees to its left (+y), so the frame stays right-handed.
  const d: [number, number] = [Math.sin(flowRad), Math.cos(flowRad)];
  const n: [number, number] = [-d[1], d[0]];
  return {
    toSolver: ([x, y]: [number, number]): [number, number] => [x * d[0] + y * d[1], x * n[0] + y * n[1]],
    toLocal: (sx: number, sy: number): [number, number] => [sx * d[0] + sy * n[0], sx * d[1] + sy * n[1]],
  };
}

function boundsOf(rings: [number, number][][]): Box | null {
  let box: Box | null = null;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (!box) box = { minX: x, minY: y, maxX: x, maxY: y };
      else {
        box.minX = Math.min(box.minX, x);
        box.minY = Math.min(box.minY, y);
        box.maxX = Math.max(box.maxX, x);
        box.maxY = Math.max(box.maxY, y);
      }
    }
  }
  return box;
}

// Even-odd scanline fill at cell centres; `ring` is in cell units.
function fillRing(mask: Uint8Array, nx: number, ny: number, ring: [number, number][]) {
  const crossings: number[] = [];
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of ring) {
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const jStart = Math.max(0, Math.ceil(minY - 0.5));
  const jEnd = Math.min(ny - 1, Math.floor(maxY - 0.5));
  for (let j = jStart; j <= jEnd; j++) {
    const yc = j + 0.5;
    crossings.length = 0;
    for (let k = 0; k < ring.length; k++) {
      const [x1, y1] = ring[k];
      const [x2, y2] = ring[(k + 1) % ring.length];
      if ((y1 <= yc) === (y2 <= yc)) continue;
      crossings.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const iStart = Math.max(0, Math.ceil(crossings[k] - 0.5));
      const iEnd = Math.min(nx - 1, Math.floor(crossings[k + 1] - 0.5));
      for (let i = iStart; i <= iEnd; i++) mask[j * nx + i] = 1;
    }
  }
}

// Box mean of the mask through a summed-area table, so the cost does not grow with the window.
function maskDensity(mask: Uint8Array, nx: number, ny: number, cellM: number): Uint8Array {
  const half = Math.max(1, Math.round(DENSITY_WINDOW_M / 2 / cellM));
  const w = nx + 1;
  const sums = new Uint32Array(w * (ny + 1));
  for (let j = 0; j < ny; j++) {
    let row = 0;
    for (let i = 0; i < nx; i++) {
      row += mask[j * nx + i] ? 1 : 0;
      sums[(j + 1) * w + i + 1] = sums[j * w + i + 1] + row;
    }
  }
  const density = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const j0 = Math.max(0, j - half);
    const j1 = Math.min(ny, j + half + 1);
    for (let i = 0; i < nx; i++) {
      const i0 = Math.max(0, i - half);
      const i1 = Math.min(nx, i + half + 1);
      const solid = sums[j1 * w + i1] - sums[j0 * w + i1] - sums[j1 * w + i0] + sums[j0 * w + i0];
      density[j * nx + i] = Math.round((255 * solid) / ((j1 - j0) * (i1 - i0)));
    }
  }
  return density;
}

export function buildDomain(shape: IslandShape, windFromDeg: number, opts: DomainOptions): WindDomain {
  const [maxNx, maxNy] = opts.maxCells;
  const rotation = rotationFor(windFromDeg);
  const rings = shape.buildings.map((b) => b.ring.map(rotation.toSolver));
  // The whole island counts, not just the built-up part, so long islands with a village in the middle are not cut off.
  const extentRings = [...rings, shape.outline.map(rotation.toSolver)];
  const built = boundsOf(extentRings) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  // Margins scale with the larger side so a narrow island still gets room upwind and in its wake.
  const span = Math.max(built.maxX - built.minX, built.maxY - built.minY, MIN_EXTENT_M);
  const margin = (fraction: number) => Math.max(fraction * span, opts.minMarginM ?? 0);
  const full: Box = {
    minX: built.minX - margin(MARGIN_UPWIND),
    maxX: built.maxX + margin(MARGIN_DOWNWIND),
    minY: built.minY - margin(MARGIN_SIDES),
    maxY: built.maxY + margin(MARGIN_SIDES),
  };
  const fullW = full.maxX - full.minX;
  const fullH = full.maxY - full.minY;

  // Never cropped: a window cut across the wind ran buildings wall to wall and stalled the flow. When the
  // budget would need cells coarser than maxCellM, the grid grows past maxCells instead.
  const cellM = Math.min(opts.maxCellM, Math.max(opts.minCellM, fullW / maxNx, fullH / maxNy));
  const origin: [number, number] = [full.minX, full.minY];
  const nx = Math.ceil(fullW / cellM);
  const ny = Math.ceil(fullH / cellM);

  const mask = new Uint8Array(nx * ny);
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const cells = ring.map(([x, y]): [number, number] => [(x - origin[0]) / cellM, (y - origin[1]) / cellM]);
    fillRing(mask, nx, ny, cells);
  }

  const gridToLocal = (gi: number, gj: number) => rotation.toLocal(origin[0] + gi * cellM, origin[1] + gj * cellM);
  const metresPerDegLon = METRES_PER_DEG_LON_EQUATOR * Math.cos((shape.lat * Math.PI) / 180);
  const toLngLat = ([x, y]: [number, number]): LngLatPair => [shape.lon + x / metresPerDegLon, shape.lat + y / METRES_PER_DEG_LAT];

  return {
    nx,
    ny,
    cellM,
    mask,
    density: maskDensity(mask, nx, ny, cellM),
    corners: [toLngLat(gridToLocal(0, 0)), toLngLat(gridToLocal(nx, 0)), toLngLat(gridToLocal(nx, ny)), toLngLat(gridToLocal(0, ny))],
    toLocal: (i, j) => gridToLocal(i + 0.5, j + 0.5),
  };
}

import type { IslandShape } from "@/lib/types";
import { buildDomain, type WindDomain } from "@/lib/windSim/raster";

const GRAVITY = 9.81;
export const MIN_CELLS_PER_WAVELENGTH = 10;
const MAX_CELLS_PER_WAVELENGTH = 20;
// Coefficient c dt / dx used by the leapfrog update; the 2D scheme is stable up to 1 / sqrt(2).
export const COURANT = 0.5;
// Open water kept on every side of the island, so the absorbing band (1.5 wavelengths) never touches the shore.
const MIN_MARGIN_WAVELENGTHS = 4;
// A grid larger than this is too much memory for one page; the view says so instead of coarsening below 10 cells per wavelength.
const MAX_SIDE_CELLS = 4096;

export type SwellWave = {
  periodS: number;
  // Deep-water linear theory: L = g T^2 / (2 pi), c = L / T.
  lengthM: number;
  speedMs: number;
};

export type SwellDomain = WindDomain & {
  wave: SwellWave;
  // Solver time step in seconds of real time.
  dtS: number;
  // Physical c dt / dx, at most COURANT.
  cfl: number;
};

export function swellWave(periodS: number): SwellWave {
  const lengthM = (GRAVITY * periodS * periodS) / (2 * Math.PI);
  return { periodS, lengthM, speedMs: lengthM / periodS };
}

// The time step that makes the scheme's wavelength along the grid equal the real one, from the leapfrog dispersion
// relation sin(w dt / 2) = C sin(k dx / 2). It keeps c dt / dx just under C.
export function timeStep(cellM: number, wave: SwellWave): number {
  const halfKdx = (Math.PI * cellM) / wave.lengthM;
  return (wave.periodS / Math.PI) * Math.asin(COURANT * Math.sin(halfKdx));
}

// The land (outline) is the obstacle, not the buildings: waves meet the shore, not the houses.
export function buildSwellDomain(shape: IslandShape, swellFromDeg: number, periodS: number, maxCells: [number, number], maxTotalCells: number): SwellDomain | null {
  const wave = swellWave(periodS);
  const land = { ...shape, buildings: [{ h: 0, ring: shape.outline }] };
  const domain = buildDomain(land, swellFromDeg, {
    maxCells,
    minCellM: wave.lengthM / MAX_CELLS_PER_WAVELENGTH,
    maxCellM: wave.lengthM / MIN_CELLS_PER_WAVELENGTH,
    minMarginM: MIN_MARGIN_WAVELENGTHS * wave.lengthM,
  });
  if (domain.nx * domain.ny > maxTotalCells || Math.max(domain.nx, domain.ny) > MAX_SIDE_CELLS) return null;
  const dtS = timeStep(domain.cellM, wave);
  return { ...domain, wave, dtS, cfl: (wave.speedMs * dtS) / domain.cellM };
}

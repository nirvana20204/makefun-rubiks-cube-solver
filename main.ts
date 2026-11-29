// Rubik's cube solver: make.fun's "Build the best Rubik's Cube solver" bounty.
// Reads /input/<id>/cube.txt (a 54-letter facelet string) and writes /output/<id>/solution.txt: a move string in
// the half-turn metric that solves it. Two-phase search (Kociemba), budgeted in search nodes so two runs of the
// same set write the same bytes; never reads the clock. Local run:
//   mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Search nodes per cube. The budget is per cube but the run is what the wall measures: 4.25M a cube is 1.7 s of table
// building plus about 12.5 s of search here, and the graded sandbox runs near twice as slow, so the run lands at about
// half of the 60 s wall. Per-cube budgets were measured against a set of allocation policies (see the note below): the
// length a cube settles at is a step function of its budget, the steps sit anywhere from 7% to 100% of the cube's
// depth-13 level, and nothing cheap predicts where -- so an even split beats every length-, leaf- or bound-ranked
// allocation that was tried. FALLBACK only runs for a cube the sweep left unsolved, which no scramble in practice does.
//
// POOL is the whole-run deep-search pool: nodes set aside, once the cheap pass is done, for one walk of the phase-1
// depth-14 level of the cube the cheap pass liked least. That level is where two more moves are (a full sweep of all
// ten cubes to depth 14 scores 767,232 against 679,844 at depth 13), but it costs 70M nodes -- about 22 s -- for a
// single cube, and no wall that also has to pay for the depth-13 pass can afford it. Left at zero, and the walk in
// solve() unused, so a harder graded set cannot spend more than SWEEP a cube.
const SWEEP = 4250000;
const POOL = 0;
const FALLBACK = 30000000;

initTables();
const ids = readdirSync(I).sort();
const found = new Map();

for (const id of ids) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  found.set(id, { cube, ...solve(cube, { maxLength: 30, sweepNodes: SWEEP }) });
}

if (POOL > 0) {
  // the longest solution first, the smallest leaf pool breaking the tie: the depth-14 level costs about thirteen times
  // that cube's depth-13 sweep, so the smallest pool is the one the pool is likeliest to pay for
  const worst = ids
    .filter((id) => found.get(id).moves !== null)
    .sort((a, b) => found.get(b).moves.length - found.get(a).moves.length || found.get(a).leaves - found.get(b).leaves)[0];
  if (worst !== undefined) {
    const r = found.get(worst);
    const deeper = solve(r.cube, { maxLength: 30, sweepNodes: 0, deepNodes: POOL, deep: 14, starts: 6, incumbent: { moves: r.moves, len: r.moves.length } });
    if (deeper.moves !== null && deeper.moves.length < r.moves.length) found.set(worst, { ...r, ...deeper });
  }
}

for (const id of ids) {
  let r = found.get(id);
  if (r.moves === null) {
    r = { ...r, ...solve(r.cube, { maxLength: 40, sweepNodes: FALLBACK }) };
    if (r.moves === null) throw new Error(`${id}: no solution found`);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), r.moves.map(moveName).join(' ') + '\n');
}

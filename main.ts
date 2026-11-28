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

// Search nodes per cube. Ten cubes at this budget take about 20 s of a 60 s wall on one core; the fallback below
// only runs if the budgeted search returns nothing at all, which no scramble in practice triggers.
const NODES = 5000000;
const FALLBACK_NODES = 15000000;

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  let { moves } = solve(cube, { maxLength: 30, nodes: NODES });
  if (moves === null) ({ moves } = solve(cube, { maxLength: 30, nodes: FALLBACK_NODES }));
  if (moves === null) throw new Error(`${id}: no solution found`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

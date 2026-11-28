# Rubik's cube solver — make.fun bounty entry

A dependency-free Node program for make.fun's *Build the best Rubik's Cube solver* bounty
(`rubiks-cube-solver-01-run-20261129`): it reads each `/input/<id>/cube.txt` (a 54-letter facelet string in
Kociemba's order) and writes `/output/<id>/solution.txt`, a move string in the half-turn metric that solves it.

## Method

Kociemba's two-phase algorithm on cubie coordinates, on typed arrays:

- **Phase 1** drives the cube into `<U, D, R2, F2, L2, B2>`. The bound is the max of three pruning tables:
  twist x slice, flip x slice, and — added here — twist x flip (4.48 M entries, built by BFS in about half a
  second). Children are visited in rising bound order, which buys roughly a move and a half per cube at the
  same node budget.
- **Phase 2** solves the rest optimally inside the moves phase 1 left over, from the phase-2 distance tables
  (corner permutation x slice, edge permutation x slice, parity).
- The search is budgeted in **search nodes**, never in wall-clock time, so two executions on the same set write
  the same bytes. Phase 1 runs by iterative deepening and keeps going for shorter totals until the budget is
  spent.

Ten cubes at 5 M nodes each take about 19 s of the 60 s wall on one core.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

The program takes no dependencies, reads nothing but the input files and writes nothing but the answers.

## Licence

MIT (LICENSE). `cube.mjs` and the search in `solver.mjs` are derived from cubejs 1.3.2 (MIT), whose copyright
lines are kept in NOTICE, as the kit's house baseline does.

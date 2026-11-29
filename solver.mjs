// Two-phase Rubik's cube solver: phase 1 by iterative deepening into <U, D, R2, F2, L2, B2>, phase 2 exact.
//
// The coordinates, move tables and phase-1 pruning tables follow cubejs 1.3.2's src/solve.coffee (MIT, "Copyright (c)
// 2013-2017 Petri Lehtinen <petri@digip.org>", "Copyright (c) 2018 Ludovic Fernandez"), as the kit's house baseline
// ports them. Two things differ, and they are what takes the solutions down:
//
//  * Phase 2 carries the exact corner permutation (8! states) and edge permutation (8! x 4! states, the four slice
//    edges included) and bounds with their exact distances, where cubejs bounds with a max of two tables that each
//    cover only part of the cube -- a bound whose gap reaches six moves, so a leaf looks six moves better than it is
//    and ranking leaves by it means nothing. With the exact bound a leaf's estimate is within a move or two of truth.
//  * Phase 1 is swept whole, not stopped at the first split that works: every leaf of depth 0..13 is scored and the
//    promising ones are verified in rising bound, so the answer is the shortest split the sweep can see rather than
//    whichever one the first dive happened to reach.
//
// The search is budgeted in search nodes (never the clock, never a random source), so two runs over the same set write
// the same bytes.

import { BASIC, Cube } from './cube.mjs';

const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};
const factorial = (n) => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotateLeft = (a, l, r) => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotateRight = (a, l, r) => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(our, 0, j);
          k--;
        }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[maxOur - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          rotateLeft(our, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;

const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// a node's children: every face but the one just turned and the face opposite it
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
// the root's children in an order that starts at face s: one start per face, so `starts` walks of one depth cover
// different parts of that level
const NEXT1R = Array.from({ length: 6 }, (_, s) =>
  Array.from({ length: 7 }, (_, last) => {
    const out = [];
    for (let i = 0; i < 6; i++) {
      const face = (s + i) % 6;
      if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
    return Int8Array.from(out);
  }),
);
const NEXT2I = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let k = 0; k < MOVES2.length; k++) {
    const face = (MOVES2[k] / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(k);
  }
  return Uint8Array.from(out);
});

const T = {};
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

const rank8 = (p) => {
  let r = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) c++;
    r = r * (8 - i) + c;
  }
  return r;
};
const rank4 = (p) => {
  let r = 0;
  for (let i = 0; i < 4; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (p[j] < p[i]) c++;
    r = r * (4 - i) + c;
  }
  return r;
};

function moveTable(corners, coord, size) {
  const table = new Uint16Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

/** Breadth-first distances over a coordinate: `move` holds n successors per state. */
function bfsDistances(dist, move, n) {
  let p = 0;
  for (let i = 0; i < dist.length; i++) if (dist[i] === 0) p++;
  let frontier = new Int32Array(p);
  let w = 0;
  for (let i = 0; i < dist.length; i++) if (dist[i] === 0) frontier[w++] = i;
  let depth = 0;
  while (p > 0) {
    const next = new Int32Array(p * n);
    let q = 0;
    for (let f = 0; f < p; f++) {
      const base = frontier[f] * n;
      for (let k = 0; k < n; k++) {
        const j = move[base + k];
        if (dist[j] === 255) {
          dist[j] = depth + 1;
          next[q++] = j;
        }
      }
    }
    frontier = next;
    p = q;
    depth++;
  }
}

export function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.twistFlip = pruningTable(N_TWIST * N_FLIP, all, (i, m) => T.twist[((i / N_FLIP) | 0) * 18 + m] * N_FLIP + T.flip[(i % N_FLIP) * 18 + m]);

  // phase-2 permutation coordinates: corners (8!) and edges (8! x 4!)
  const unrank8 = new Uint8Array(40320 * 8);
  {
    const avail = new Uint8Array(8);
    for (let r = 0; r < 40320; r++) {
      for (let i = 0; i < 8; i++) avail[i] = i;
      let n = 8;
      let x = r;
      for (let i = 0; i < 8; i++) {
        const f = FACT[7 - i];
        const d = (x / f) | 0;
        x -= d * f;
        unrank8[r * 8 + i] = avail[d];
        for (let j = d; j < n - 1; j++) avail[j] = avail[j + 1];
        n--;
      }
    }
  }
  const unrank4 = new Uint8Array(24 * 4);
  for (let r = 0; r < 24; r++) {
    const avail = [0, 1, 2, 3];
    let x = r;
    for (let i = 0; i < 4; i++) {
      const f = FACT[3 - i];
      const d = (x / f) | 0;
      x -= d * f;
      unrank4[r * 4 + i] = avail[d];
      avail.splice(d, 1);
    }
  }
  // one composed permutation per move 0..17 (U, U2, U', R, ...)
  const moveCp = [];
  const moveEp = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    let cp = [0, 1, 2, 3, 4, 5, 6, 7];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    for (let t = 0; t <= m % 3; t++) {
      const ncp = new Array(8);
      const nep = new Array(12);
      for (let to = 0; to < 8; to++) ncp[to] = cp[BASIC[face].cp[to]];
      for (let to = 0; to < 12; to++) nep[to] = ep[BASIC[face].ep[to]];
      cp = ncp;
      ep = nep;
    }
    moveCp.push(Int8Array.from(cp));
    moveEp.push(Int8Array.from(ep));
  }
  T.moveCp = moveCp;
  T.moveEp = moveEp;

  T.cpMove = new Int32Array(40320 * 10);
  {
    const p = new Uint8Array(8);
    for (let idx = 0; idx < 40320; idx++) {
      const src = idx * 8;
      for (let k = 0; k < 10; k++) {
        const mp = moveCp[MOVES2[k]];
        for (let to = 0; to < 8; to++) p[to] = unrank8[src + mp[to]];
        T.cpMove[idx * 10 + k] = rank8(p);
      }
    }
  }
  // the non-slice edges and the slice edges of the edge permutation move independently, so their tables are built
  // apart and joined: a few million reads instead of a few hundred million
  const e8Move = new Int32Array(40320 * 10);
  {
    const p = new Uint8Array(8);
    for (let idx = 0; idx < 40320; idx++) {
      const src = idx * 8;
      for (let k = 0; k < 10; k++) {
        const mp = moveEp[MOVES2[k]];
        for (let to = 0; to < 8; to++) p[to] = unrank8[src + mp[to]];
        e8Move[idx * 10 + k] = rank8(p);
      }
    }
  }
  const s4Move = new Int32Array(24 * 10);
  {
    const p = new Uint8Array(4);
    for (let idx = 0; idx < 24; idx++) {
      for (let k = 0; k < 10; k++) {
        const mp = moveEp[MOVES2[k]];
        for (let to = 0; to < 4; to++) p[to] = unrank4[idx * 4 + mp[8 + to] - 8];
        s4Move[idx * 10 + k] = rank4(p);
      }
    }
  }
  T.epMove = new Int32Array(967680 * 10);
  for (let idx = 0; idx < 967680; idx++) {
    const dst = idx * 10;
    const a = ((idx / 24) | 0) * 10;
    const b = (idx % 24) * 10;
    for (let k = 0; k < 10; k++) T.epMove[dst + k] = e8Move[a + k] * 24 + s4Move[b + k];
  }
  T.cpDist = new Uint8Array(40320).fill(255);
  T.cpDist[0] = 0;
  bfsDistances(T.cpDist, T.cpMove, 10);
  T.epDist = new Uint8Array(967680).fill(255);
  T.epDist[0] = 0;
  bfsDistances(T.epDist, T.epMove, 10);
  T.ready = true;
}

const STRIDE = 16;
/** Search nodes one cube's phase-1 sweep may spend. Every cube in a set finishes depth 13 well inside it. */
const SWEEP_BUDGET = 4250000;

/**
 * The shortest solution this search finds within `sweepNodes` search nodes: every phase-1 leaf of depth 0..13, kept
 * when its depth plus the exact phase-2 bound beats the incumbent, then verified in rising bound -- so the answer is
 * the shortest split that the sweep can see. {moves, nodes, leaves}; moves null when nothing was found.
 */
export function solve(cube, { maxLength = 30, sweepNodes = SWEEP_BUDGET, deepNodes = 0, deep = 14, starts = 6, slack = 3, incumbent = null } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const slice0 = (COORD.FRtoBR.get(cube) / 24) | 0;
  const cp0 = Int8Array.from(cube.cp);
  const ep0 = Int8Array.from(cube.ep);
  const h0 = Math.max(T.sliceFlip[N_SLICE1 * flip0 + slice0], T.sliceTwist[N_SLICE1 * twist0 + slice0], T.twistFlip[twist0 * N_FLIP + flip0]);

  const path = new Int8Array(64);
  const cpW = new Uint8Array(8);
  const epW = new Uint8Array(12);
  const cpT = new Uint8Array(8);
  const epT = new Uint8Array(12);
  const s4 = new Uint8Array(4);

  let best = incumbent === null ? null : incumbent.moves;
  let bestLen = incumbent === null ? maxLength + 1 : incumbent.len;
  let p1Nodes = 0;
  let p2Nodes = 0;
  let minEst = 255;
  let stop = false;
  let budget = 0;
  let rootNext = NEXT1;

  // leaves worth verifying, as parallel arrays; estimate 255 means spent
  let cap = 1 << 14;
  let poolN = 0;
  let lMoves = new Int8Array(cap * STRIDE);
  let lD1 = new Uint8Array(cap);
  let lEst = new Uint8Array(cap);
  let lCp = new Int32Array(cap);
  let lEp = new Int32Array(cap);
  function grow() {
    cap *= 2;
    const m = new Int8Array(cap * STRIDE); m.set(lMoves); lMoves = m;
    const d = new Uint8Array(cap); d.set(lD1); lD1 = d;
    const e = new Uint8Array(cap); e.set(lEst); lEst = e;
    const c = new Int32Array(cap); c.set(lCp); lCp = c;
    const p = new Int32Array(cap); p.set(lEp); lEp = p;
  }

  /** Records the leaf at the end of `path` of length d1 when its depth plus the exact phase-2 bound beats the incumbent. */
  function leaf(d1) {
    for (let i = 0; i < 8; i++) cpW[i] = cp0[i];
    for (let i = 0; i < 12; i++) epW[i] = ep0[i];
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      const mcp = T.moveCp[m];
      const mep = T.moveEp[m];
      for (let to = 0; to < 8; to++) cpT[to] = cpW[mcp[to]];
      for (let to = 0; to < 12; to++) epT[to] = epW[mep[to]];
      for (let to = 0; to < 8; to++) cpW[to] = cpT[to];
      for (let to = 0; to < 12; to++) epW[to] = epT[to];
    }
    // a phase-1 state is in the phase-2 subgroup when the four slice edges sit in the slice positions
    for (let i = 0; i < 8; i++) if (epW[i] > 7) return;
    for (let i = 8; i < 12; i++) {
      const v = epW[i];
      if (v < 8) return;
      s4[i - 8] = v - 8;
    }
    const cp = rank8(cpW);
    const ep = rank8(epW.subarray(0, 8)) * 24 + rank4(s4);
    const est = d1 + Math.max(T.cpDist[cp], T.epDist[ep]);
    if (est < minEst) minEst = est;
    if (est >= bestLen) return;
    if (poolN === cap) grow();
    const base = poolN * STRIDE;
    for (let i = 0; i < d1; i++) lMoves[base + i] = path[i];
    lD1[poolN] = d1;
    lEst[poolN] = est;
    lCp[poolN] = cp;
    lEp[poolN] = ep;
    poolN++;
  }

  function phase1(depth, togo, flip, twist, slice, h, last) {
    if (++p1Nodes > budget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (h === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) leaf(depth);
      return;
    }
    const next = depth === 0 ? rootNext[last] : NEXT1[last];
    const sliceBase = slice * 24 * 18;
    const lim = togo - 1;
    if (lim === 0) {
      // one move from the leaf: it is a phase-1 solution exactly when all three coordinates are zero
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        if (IN_MOVES2[m]) continue;
        if (T.flip[flip * 18 + m] !== 0) continue;
        if (T.twist[twist * 18 + m] !== 0) continue;
        if ((T.FRtoBR[sliceBase + m] / 24) | 0) continue;
        path[depth] = m;
        leaf(depth + 1);
      }
      return;
    }
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const f2 = T.flip[flip * 18 + m];
      const tw2 = T.twist[twist * 18 + m];
      const s2 = (T.FRtoBR[sliceBase + m] / 24) | 0;
      const h2 = Math.max(T.sliceFlip[N_SLICE1 * f2 + s2], T.sliceTwist[N_SLICE1 * tw2 + s2], T.twistFlip[tw2 * N_FLIP + f2]);
      if (h2 > lim) continue;
      path[depth] = m;
      phase1(depth + 1, lim, f2, tw2, s2, h2, (m / 3) | 0);
      if (stop) return;
    }
  }

  // phase 2 over the permutation coordinates, with their exact distances as the bound
  function phase2(depth, togo, cp, ep, last) {
    if (++p2Nodes > 20000000) {
      stop = true;
      return false;
    }
    if (togo === 0) return cp === 0 && ep === 0;
    if (T.cpDist[cp] > togo || T.epDist[ep] > togo) return false;
    const next = NEXT2I[last];
    for (let k = 0; k < next.length; k++) {
      const ki = next[k];
      path[depth] = MOVES2[ki];
      if (phase2(depth + 1, togo - 1, T.cpMove[cp * 10 + ki], T.epMove[ep * 10 + ki], (MOVES2[ki] / 3) | 0)) return true;
    }
    return false;
  }

  /** Verifies the leaves from `mark` on, in rising bound: the first length that verifies is the shortest seen. */
  function verify(mark) {
    stop = false;
    const buckets = Array.from({ length: 64 }, () => []);
    for (let i = mark; i < poolN; i++) buckets[lEst[i]].push(i);
    for (let est = 0; est < 64 && est < bestLen; est++) {
      for (const i of buckets[est]) {
        if (est >= bestLen) break;
        const d1 = lD1[i];
        const base = i * STRIDE;
        for (let j = 0; j < d1; j++) path[j] = lMoves[base + j];
        const last = d1 === 0 ? 6 : (lMoves[base + d1 - 1] / 3) | 0;
        const hi = Math.min(est + slack, bestLen - 1);
        for (let t = est; t <= hi; t++) {
          if (phase2(d1, t - d1, lCp[i], lEp[i], last)) {
            best = Array.from(path.subarray(0, t));
            bestLen = t;
            break;
          }
          if (stop) break;
        }
      }
    }
    stop = false;
  }

  // 1. the sweep: every leaf of depths 0..13, then verify them
  budget = sweepNodes;
  for (let d1 = 0; d1 <= 13 && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, h0, 6);
  const sweepUsed = p1Nodes;
  verify(0);

  // 2. the depth-`deep` walks: one per first face, each against the tightened incumbent and verified in turn
  let deepUsed = 0;
  if (deepNodes > 0) {
    const per = Math.floor(deepNodes / starts);
    for (let s = 0; s < starts; s++) {
      stop = false;
      const mark = poolN;
      p1Nodes = 0;
      budget = per;
      rootNext = NEXT1R[s % 6];
      phase1(0, deep, flip0, twist0, slice0, h0, 6);
      deepUsed += Math.min(p1Nodes, per);
      if (poolN > mark) verify(mark);
    }
    rootNext = NEXT1;
  }
  return { moves: best, sweepNodes: sweepUsed, deepNodes: deepUsed, p2Nodes, leaves: poolN, minEst };
}

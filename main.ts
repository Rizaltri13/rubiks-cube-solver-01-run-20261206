// Rubik's Cube solver for make.fun bounty rubiks-cube-solver-01-run-20261206.
//
// Herbert Kociemba's two-phase algorithm, written from scratch in this
// session (December 2026). No code copied from min2phase / kociemba /
// cubejs / the kit's baseline solver. The only reused material is the
// problem spec itself: the facelet layout, the six face turns and the
// move names, as defined in the kit's generator/subject/cube.mjs.
//
// How it works (prose):
//  - A cube is a corner permutation + corner orientations and an edge
//    permutation + edge orientations (the cubie model).
//  - Phase 1 drives a cube into the subgroup G1 = <U, D, R2, F2, L2, B2>:
//    all corners and edges oriented and the four UD-slice edges inside
//    the slice. Its coordinates are corner twist (2187), edge flip
//    (2048) and the slice-edge positions (495). Two BFS pruning tables
//    (twist x slice, flip x slice) give admissible lower bounds.
//  - Phase 2 solves a G1 cube with G1 moves only. Its coordinates are
//    the corner permutation (40320), the U/D edge permutation (40320)
//    and the slice permutation (24). Two more BFS pruning tables
//    (corner-perm x slice-perm, edge-perm x slice-perm) bound it.
//  - Search is IDA*: phase-1 depth grows from its lower bound; every
//    G1 state met is completed by a phase-2 IDA* that tries the
//    shortest completions first. The best solution found is kept and
//    the search keeps improving it while the node budget lasts.
//  - The budget is a fixed NODE COUNT shared by the whole set (never
//    wall clock), so two executions produce byte-identical output.
//  - No network, no file reads outside the input dir, no randomness.
//
// Entry point: main.ts at the repo root, run as `node /bot/main.ts`
// under Node 22 (erasable TypeScript only). Input in
// $MAKEFUN_INPUT_DIR/<id>/cube.txt (default /input), output written to
// $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/* ================= problem constants (kit spec) ================= */

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of face f is (f + 3) % 6

// The six quarter turns as cubie permutations and orientation deltas
// (cube.mjs BASIC, faces U R F D L B). Corners URF UFL ULB UBR DFR DLF
// DBL DRB = 0..7; edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11.
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions of each cubie (cube.mjs CORNER_FACELET / EDGE_FACELET).
const FL = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [FL('U', 9), FL('R', 1), FL('F', 3)],
  [FL('U', 7), FL('F', 1), FL('L', 3)],
  [FL('U', 1), FL('L', 1), FL('B', 3)],
  [FL('U', 3), FL('B', 1), FL('R', 3)],
  [FL('D', 3), FL('F', 9), FL('R', 7)],
  [FL('D', 1), FL('L', 9), FL('F', 7)],
  [FL('D', 7), FL('B', 9), FL('L', 7)],
  [FL('D', 9), FL('R', 9), FL('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [FL('U', 6), FL('R', 2)],
  [FL('U', 8), FL('F', 2)],
  [FL('U', 4), FL('L', 2)],
  [FL('U', 2), FL('B', 2)],
  [FL('D', 6), FL('R', 8)],
  [FL('D', 2), FL('F', 8)],
  [FL('D', 4), FL('L', 8)],
  [FL('D', 8), FL('B', 8)],
  [FL('F', 6), FL('R', 4)],
  [FL('F', 4), FL('L', 6)],
  [FL('B', 6), FL('L', 4)],
  [FL('B', 4), FL('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The 18 moves: move m = face * 3 + power (0 quarter, 1 half, 2 counter).
// moveName(m) = face letter + '' / '2' / "'".
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// Inverse move: same face, power (2 - power).
const INV_MOVE = (m: number): number => ((m / 3) | 0) * 3 + (2 - (m % 3));

// G1 moves (phase 2): U U2 U' D D2 D' R2 F2 L2 B2.
const G1MOVE = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const N_G1 = 10;

/* ================= small combinatorics ================= */

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n].push(0);
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const cnk = (n: number, k: number): number => (n < 0 || k < 0 || k > n ? 0 : CNK[n][k]);

// Lehmer-code rank of a permutation of 0..n-1 (0..n!-1).
function permRank(a: number[], n: number): number {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}

// Inverse: permutation of 0..n-1 with the given Lehmer rank.
function permUnrank(rank: number, n: number): number[] {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out = new Array(n);
  let r = rank;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (r / f) | 0;
    r -= d * f;
    out[i] = pool.splice(d, 1)[0];
  }
  return out;
}

// Combinadic rank of 4 sorted positions out of 12 (0..494).
function combRank(pos: number[]): number {
  return cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4);
}

// Inverse: the 4 sorted positions with the given combinadic rank.
function combUnrank(rank: number): number[] {
  const pos = [0, 0, 0, 0];
  let r = rank;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (cnk(p + 1, k + 1) <= r) p++;
    pos[k] = p;
    r -= cnk(p, k + 1);
  }
  return pos;
}

/* ================= cubie state and coordinates ================= */

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

// Facelet string -> cubie state (cube.mjs fromFacelets logic), or null.
function cubieFromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// All six coordinates of a cubie state. Solved slice positions are
// {8,9,10,11} -> combinadic rank 494; solved slice-perm rank is 0.
interface Coords { tw: number; fl: number; sl: number; sl2: number; cp: number; ep: number; sp: number; }
function coordsOf(c: Cubie): Coords {
  let tw = 0;
  for (let i = 6; i >= 0; i--) tw = tw * 3 + c.co[i];
  let fl = 0;
  for (let i = 10; i >= 0; i--) fl = fl * 2 + c.eo[i];
  const pos: number[] = [];
  const spArr: number[] = [];
  const epArr: number[] = [];
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 8) { pos.push(i); spArr.push(c.ep[i] - 8); }
    else epArr.push(c.ep[i]);
  }
  const sl = combRank(pos);
  const sp = permRank(spArr, 4);
  return { tw, fl, sl, sl2: sl * 24 + sp, cp: permRank(c.cp, 8), ep: permRank(epArr, 8), sp };
}

/* ================= the 18 composed moves ================= */

// MV_CP[m][i]: corner now at i came from MV_CP[m][i]; its twist grows by
// MV_CO[m][i] (mod 3). Same pattern for edges (mod 2). Built by composing
// the quarter turn (power + 1) times, following cube.mjs's multiply rule.
const MV_CP: number[][] = [];
const MV_CO: number[][] = [];
const MV_EP: number[][] = [];
const MV_EO: number[][] = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) {
    const m = f * 3 + p;
    let cp = [0, 1, 2, 3, 4, 5, 6, 7];
    let co = [0, 0, 0, 0, 0, 0, 0, 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k <= p; k++) {
      const ncp = new Array(8);
      const nco = new Array(8);
      for (let i = 0; i < 8; i++) {
        ncp[i] = cp[BASIC_CP[f][i]];
        nco[i] = (co[BASIC_CP[f][i]] + BASIC_CO[f][i]) % 3;
      }
      const nep = new Array(12);
      const neo = new Array(12);
      for (let i = 0; i < 12; i++) {
        nep[i] = ep[BASIC_EP[f][i]];
        neo[i] = (eo[BASIC_EP[f][i]] + BASIC_EO[f][i]) % 2;
      }
      cp = ncp; co = nco; ep = nep; eo = neo;
    }
    MV_CP[m] = cp; MV_CO[m] = co; MV_EP[m] = ep; MV_EO[m] = eo;
  }
}

/* ================= move tables (built once at start-up) ================= */

// twistMove[twist * 18 + m], flipMove[flip * 18 + m],
// sliceMove[slicePos * 18 + m], slice2Move[(slicePos * 24 + sp) * 18 + m],
// cpMove[cpRank * 18 + m], epMove[epRank * 18 + m],
// spMove[spRank * 10 + g] (g indexes G1MOVE).
let twistMove: Int16Array;
let flipMove: Int16Array;
let sliceMove: Int16Array;
let slice2Move: Int16Array;
let cpMove: Int32Array;
let epMove: Int32Array;
let spMove: Int16Array;

function buildMoveTables(): void {
  twistMove = new Int16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = new Array(8);
    let rem = t;
    let sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = rem % 3; rem = (rem / 3) | 0; sum += co[i]; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      let nt = 0;
      for (let i = 6; i >= 0; i--) nt = nt * 3 + ((co[MV_CP[m][i]] + MV_CO[m][i]) % 3);
      twistMove[t * 18 + m] = nt;
    }
  }
  flipMove = new Int16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = new Array(12);
    let sum = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; sum += eo[i]; }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      let nf = 0;
      for (let i = 10; i >= 0; i--) nf = nf * 2 + ((eo[MV_EP[m][i]] + MV_EO[m][i]) % 2);
      flipMove[f * 18 + m] = nf;
    }
  }
  // Slice tables: from the old slice-edge positions (and their order),
  // the new positions are { i : MV_EP[m][i] is an old slice position }.
  sliceMove = new Int16Array(495 * 18);
  slice2Move = new Int16Array(11880 * 18);
  for (let s = 0; s < 495; s++) {
    const pos = combUnrank(s);
    const inSlice = new Array(12).fill(false);
    for (const p of pos) inSlice[p] = true;
    for (let m = 0; m < 18; m++) {
      const npos: number[] = [];
      for (let i = 0; i < 12; i++) if (inSlice[MV_EP[m][i]]) npos.push(i);
      sliceMove[s * 18 + m] = combRank(npos);
    }
    for (let sp = 0; sp < 24; sp++) {
      const order = permUnrank(sp, 4); // slice edges (0..3) at pos[0..3]
      const atPos = new Array(12).fill(-1);
      for (let k = 0; k < 4; k++) atPos[pos[k]] = order[k];
      for (let m = 0; m < 18; m++) {
        const npos: number[] = [];
        const norder: number[] = [];
        for (let i = 0; i < 12; i++) {
          if (inSlice[MV_EP[m][i]]) { npos.push(i); norder.push(atPos[MV_EP[m][i]]); }
        }
        slice2Move[(s * 24 + sp) * 18 + m] = combRank(npos) * 24 + permRank(norder, 4);
      }
    }
  }
  cpMove = new Int32Array(40320 * 18);
  for (let r = 0; r < 40320; r++) {
    const cp = permUnrank(r, 8);
    for (let m = 0; m < 18; m++) {
      const ncp = new Array(8);
      for (let i = 0; i < 8; i++) ncp[i] = cp[MV_CP[m][i]];
      cpMove[r * 18 + m] = permRank(ncp, 8);
    }
  }
  epMove = new Int32Array(40320 * 18);
  for (let r = 0; r < 40320; r++) {
    const order = permUnrank(r, 8); // U/D edges at the 8 non-slice slots
    const ep = new Array(12);
    let k = 0;
    for (let i = 0; i < 12; i++) ep[i] = i >= 8 ? i : order[k++];
    for (let m = 0; m < 18; m++) {
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[MV_EP[m][i]];
      const norder: number[] = [];
      for (let i = 0; i < 12; i++) if (nep[i] < 8) norder.push(nep[i]);
      epMove[r * 18 + m] = permRank(norder, 8);
    }
  }
  // spMove: G1 states only; slice positions stay {8,9,10,11}.
  spMove = new Int16Array(24 * 10);
  for (let sp = 0; sp < 24; sp++) {
    const order = permUnrank(sp, 4); // slice edges at slots 8,9,10,11
    for (let g = 0; g < N_G1; g++) {
      const m = G1MOVE[g];
      const norder = [8, 9, 10, 11].map((slot) => order[MV_EP[m][slot] - 8]);
      spMove[sp * 10 + g] = permRank(norder, 4);
    }
  }
}

/* ================= pruning tables (BFS, built once) ================= */

// Generic BFS over a pair coordinate (a, b): next a via tabA (stride
// strideA, moves movesA), next b via tabB (stride strideB, moves movesB).
// Distances are measured from the pair `start` (the solved pair).
// Returns an Int8Array of exact pair distances from `start`; -1 means
// the pair is unreachable (never happens for a real cube; treated as no bound).
function bfsPrun(
  tabA: Int16Array, strideA: number, sizeA: number, movesA: number[],
  tabB: Int16Array, strideB: number, sizeB: number, movesB: number[],
  start: number,
): Int8Array {
  const n = sizeA * sizeB;
  const prun = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  prun[start] = 0;
  queue[qt++] = start;
  while (qh < qt) {
    const s = queue[qh++];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const d = prun[s] + 1;
    for (let k = 0; k < movesA.length; k++) {
      const na = tabA[a * strideA + movesA[k]];
      const nb = tabB[b * strideB + movesB[k]];
      const ns = na * sizeB + nb;
      if (prun[ns] < 0) { prun[ns] = d; queue[qt++] = ns; }
    }
  }
  return prun;
}

let twistSlicePrun: Int8Array;
let flipSlicePrun: Int8Array;
let cornSlicePrun: Int8Array;
let edgeSlicePrun: Int8Array;

function buildPrunTables(): void {
  const all18: number[] = [];
  for (let m = 0; m < 18; m++) all18.push(m);
  const g1idx: number[] = [];
  for (let g = 0; g < N_G1; g++) g1idx.push(g);
  // The solved pair of phase 1 is (twist/flip 0, slice positions
  // {8,9,10,11} -> rank 494); of phase 2 it is (perm 0, slice-perm 0).
  twistSlicePrun = bfsPrun(twistMove, 18, 2187, all18, sliceMove, 18, 495, all18, 494);
  flipSlicePrun = bfsPrun(flipMove, 18, 2048, all18, sliceMove, 18, 495, all18, 494);
  cornSlicePrun = bfsPrun(cpMove, 18, 40320, G1MOVE, spMove, 10, 24, g1idx, 0);
  edgeSlicePrun = bfsPrun(epMove, 18, 40320, G1MOVE, spMove, 10, 24, g1idx, 0);
}

/* ================= search ================= */

// Tuning constants (node counts, never wall clock, so runs are identical).
// NODE_BUDGET 225M: the smallest cut that keeps the full practice score.
// Measured 2026-12-07: every cube's last best-solution improvement lands
// within 19.7M nodes of its own solve (max: i004, d1=13); 200M still
// scores 667,388 and 175M drops to 663,744 (i004 loses its 20). 225M
// gives each cube a 22.5M share (~14% over the worst observed need) and
// runs ~13-14 s locally, so even a 4x slower sandbox stays under the
// 60 s wall. 300M was cut because at ~5M nodes/s it hits the wall.
const NODE_BUDGET = 225000000; // shared by the whole set
const STOP_AT = 18; // stop a cube's search once it reaches this length
const MAX_TOTAL = 22; // never look for a solution longer than this
const MAX_D1 = 13; // deepest phase-1 depth explored

// Search state (module level, mutated by the DFS and restored on exit).
let tw = 0; // corner twist (0..2186)
let fl = 0; // edge flip (0..2047)
let sl2 = 0; // slice coordinate (slicePos * 24 + slicePerm), 0..11879
let cp = 0; // corner permutation rank (0..40319)
let initEp: number[] = []; // edge permutation of the cube being solved
let c2 = 0; // phase-2 copies
let e2 = 0;
let s2 = 0;
let nodes = 0; // nodes visited so far (phase 1 + phase 2)
let nodeLimit = 0; // abort once nodes passes this
let aborted = false;
let bestLen = 0; // best total length found for the current cube
let bestMoves: number[] = []; // best solution (phase-1 prefix + phase-2)
let d1cur = 0; // phase-1 depth of the sweep currently running
let d2limit = 0; // phase-2 depth limit of the IDA* round currently running
const path1: number[] = new Array(MAX_D1 + 2).fill(0);
const path2: number[] = new Array(MAX_TOTAL + 2).fill(0);

// Phase-2 cache: G1 state -> its optimal completion (or a lower bound).
// The key packs (cp, ep, sp) into one number; the completion of a G1
// state does not depend on the cube it came from, so the cache is shared
// by every cube of the set.
interface CacheEntry { len: number; moves: number[] | null; lb: number; }
const phase2Cache = new Map<number, CacheEntry>();

// Phase-2 IDA* from the G1 state (c2, e2, s2). Tries depth limits from
// `lo` to `cap`; the first solution found is the shortest completion.
// Returns its moves, or null.
function dfs2(depthLeft: number, lastMove: number): boolean {
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return false; }
  if (depthLeft === 0) return c2 === 0 && e2 === 0 && s2 === 0;
  const pr = cornSlicePrun[c2 * 24 + s2] > edgeSlicePrun[e2 * 24 + s2]
    ? cornSlicePrun[c2 * 24 + s2] : edgeSlicePrun[e2 * 24 + s2];
  if (pr > depthLeft) return false;
  const lastFace = lastMove < 0 ? -1 : (lastMove / 3) | 0;
  for (let g = 0; g < N_G1; g++) {
    const m = G1MOVE[g];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    const oc = c2; const oe = e2; const os = s2;
    c2 = cpMove[c2 * 18 + m];
    e2 = epMove[e2 * 18 + m];
    s2 = spMove[s2 * 10 + g];
    path2[d2limit - depthLeft] = m;
    if (dfs2(depthLeft - 1, m)) return true;
    c2 = oc; e2 = oe; s2 = os;
    if (aborted) return false;
  }
  return false;
}

function phase2Search(cp0: number, ep0: number, sp0: number, lo: number, cap: number): number[] | null {
  for (let limit = lo; limit <= cap; limit++) {
    d2limit = limit;
    c2 = cp0; e2 = ep0; s2 = sp0;
    if (dfs2(limit, -1)) {
      // path2[k] is the (k+1)-th move: slot k was written when the
      // recursion had depthLeft = limit - k.
      return path2.slice(0, limit);
    }
    if (aborted) return null;
  }
  return null;
}

// Called at every phase-1 leaf that is in G1. Looks the completion up in
// the cache, or searches for it (only for an improvement over bestLen).
//
// The U/D edge permutation is NOT maintained during phase 1 (it is only
// defined inside G1, so no table of it is closed under all 18 moves).
// Instead it is recovered here by replaying the phase-1 path from the
// cube's initial edge permutation: G1 leaves are rare (a few hundred per
// cube), so the replay costs nothing next to the search.
function edgePermAtLeaf(): number {
  const epArr = initEp.slice();
  for (let k = 0; k < d1cur; k++) {
    const m = path1[k];
    const nep = new Array(12);
    for (let i = 0; i < 12; i++) nep[i] = epArr[MV_EP[m][i]];
    for (let i = 0; i < 12; i++) epArr[i] = nep[i];
  }
  const order: number[] = [];
  for (let i = 0; i < 12; i++) if (epArr[i] < 8) order.push(epArr[i]);
  return permRank(order, 8);
}

function tryPhase2(): void {
  const sp = sl2 % 24;
  const ep8 = edgePermAtLeaf();
  const key = (cp * 40320 + ep8) * 24 + sp;
  const cap = bestLen - 1 - d1cur < MAX_TOTAL - d1cur ? bestLen - 1 - d1cur : MAX_TOTAL - d1cur;
  if (cap < 0) return;
  const cached = phase2Cache.get(key);
  if (cached) {
    if (cached.moves !== null) {
      const total = d1cur + cached.len;
      if (total < bestLen) {
        bestLen = total;
        bestMoves = path1.slice(0, d1cur).concat(cached.moves);
      }
    } else if (cached.lb > cap) {
      return; // known: no completion within this cap
    } else {
      const sol = phase2Search(cp, ep8, sp, cached.lb, cap);
      if (aborted) return;
      if (sol !== null) {
        phase2Cache.set(key, { len: sol.length, moves: sol, lb: sol.length });
        const total = d1cur + sol.length;
        if (total < bestLen) {
          bestLen = total;
          bestMoves = path1.slice(0, d1cur).concat(sol);
        }
      } else {
        phase2Cache.set(key, { len: -1, moves: null, lb: cap + 1 });
      }
    }
    return;
  }
  const lb0 = cornSlicePrun[cp * 24 + sp] > edgeSlicePrun[ep8 * 24 + sp]
    ? cornSlicePrun[cp * 24 + sp] : edgeSlicePrun[ep8 * 24 + sp];
  if (lb0 > cap) {
    phase2Cache.set(key, { len: -1, moves: null, lb: lb0 });
    return;
  }
  const sol = phase2Search(cp, ep8, sp, lb0, cap);
  if (aborted) return;
  if (sol !== null) {
    phase2Cache.set(key, { len: sol.length, moves: sol, lb: sol.length });
    const total = d1cur + sol.length;
    if (total < bestLen) {
      bestLen = total;
      bestMoves = path1.slice(0, d1cur).concat(sol);
    }
  } else {
    phase2Cache.set(key, { len: -1, moves: null, lb: cap + 1 });
  }
}

// Phase-1 IDA* to exact depth `depthLeft`. Every G1 leaf is completed
// by tryPhase2. Move order restrictions (same face twice, opposite faces
// out of canonical order) keep the search canonical: any solution has a
// canonical form no longer than itself, so nothing is lost.
function dfs1(depthLeft: number, lastMove: number): void {
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return; }
  if (depthLeft === 0) {
    // In G1 iff twist and flip are 0 and the slice edges sit in the
    // slice positions (rank 494). The slice PERMUTATION may be anything:
    // G1 allows any order of the four slice edges inside the slice.
    if (tw === 0 && fl === 0 && ((sl2 / 24) | 0) === 494) tryPhase2();
    return;
  }
  const sl = (sl2 / 24) | 0;
  const a = twistSlicePrun[tw * 495 + sl];
  const b = flipSlicePrun[fl * 495 + sl];
  if ((a > b ? a : b) > depthLeft) return;
  const lastFace = lastMove < 0 ? -1 : (lastMove / 3) | 0;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    const otw = tw; const ofl = fl; const osl2 = sl2; const ocp = cp;
    tw = twistMove[tw * 18 + m];
    fl = flipMove[fl * 18 + m];
    sl2 = slice2Move[sl2 * 18 + m];
    cp = cpMove[cp * 18 + m];
    path1[d1cur - depthLeft] = m;
    dfs1(depthLeft - 1, m);
    tw = otw; fl = ofl; sl2 = osl2; cp = ocp;
    if (aborted) return;
  }
}

// Merge adjacent moves of the same face (U U -> U2, U U' -> cancel, ...).
// Only ever shortens the sequence; the cube it produces is unchanged.
function mergeMoves(moves: number[]): number[] {
  const out: { f: number; p: number }[] = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    const p = m % 3;
    const last = out[out.length - 1];
    if (last && last.f === f) {
      const total = (last.p + 1 + p + 1) % 4;
      if (total === 0) out.pop();
      else last.p = total - 1;
    } else {
      out.push({ f, p });
    }
  }
  return out.map((o) => o.f * 3 + o.p);
}

// Solve one cube (given by its coordinates and its initial edge
// permutation) with a node allowance. `stopAt`: stop the phase-1 sweeps
// once a solution this short is found. Returns the merged solution
// moves, or null if none was found.
function solveCube(start: Coords, startEp: number[], allowance: number, stopAt: number): number[] | null {
  const savedLimit = nodeLimit;
  nodeLimit = nodes + allowance;
  aborted = false;
  bestLen = MAX_TOTAL + 1;
  bestMoves = [];
  tw = start.tw; fl = start.fl; sl2 = start.sl2; cp = start.cp;
  initEp = startEp;
  const lb1a = twistSlicePrun[tw * 495 + ((sl2 / 24) | 0)];
  const lb1b = flipSlicePrun[fl * 495 + ((sl2 / 24) | 0)];
  const lb1 = lb1a > lb1b ? lb1a : lb1b;
  for (let d1 = lb1; d1 <= MAX_D1; d1++) {
    d1cur = d1;
    dfs1(d1, -1);
    if (aborted) break;
    if (bestLen <= stopAt) break;
  }
  nodeLimit = savedLimit;
  // bestLen stays MAX_TOTAL + 1 when no solution was found at all.
  // (An empty solution is a real solution: the cube was already solved.)
  if (bestLen > MAX_TOTAL) return null;
  return mergeMoves(bestMoves);
}

/* ================= driver ================= */

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();

  buildMoveTables();
  buildPrunTables();

  const starts: { id: string; coords: Coords | null; ep: number[] | null }[] = [];
  for (const id of ids) {
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cubie = cubieFromFacelets(facelets);
    starts.push({ id, coords: cubie === null ? null : coordsOf(cubie), ep: cubie === null ? null : cubie.ep });
  }

  const sols = new Map<string, number[]>();

  // Pass 1: every cube gets a fair share of what is left; a cube that
  // finishes early leaves its share to the cubes that follow.
  for (let i = 0; i < starts.length; i++) {
    const remaining = NODE_BUDGET - nodes;
    if (remaining <= 0 || starts[i].coords === null || starts[i].ep === null) continue;
    const share = Math.floor(remaining / (starts.length - i));
    const sol = solveCube(starts[i].coords as Coords, starts[i].ep as number[], share, STOP_AT);
    if (sol !== null) sols.set(starts[i].id, sol);
  }

  // Pass 2: spend what is left on the worst cube, one improvement at a
  // time (at most three re-solves). A re-solve only stops once it has
  // beaten the cube's current length, or the budget runs out.
  for (let round = 0; round < 3; round++) {
    const remaining = NODE_BUDGET - nodes;
    if (remaining < 1000000) break;
    let worstId: string | null = null;
    let worstLen = 0;
    for (const s of starts) {
      const cur = sols.get(s.id);
      if (s.coords === null || cur === undefined) continue;
      if (cur.length > worstLen) { worstLen = cur.length; worstId = s.id; }
    }
    if (worstId === null || worstLen <= STOP_AT - 1) break;
    const start = starts.find((s) => s.id === worstId) as { id: string; coords: Coords | null; ep: number[] | null };
    const sol = solveCube(start.coords as Coords, start.ep as number[], remaining, worstLen - 1);
    if (sol !== null && sol.length < worstLen) sols.set(worstId, sol);
    else break;
  }

  for (const s of starts) {
    const sol = sols.get(s.id);
    const text = sol === undefined ? '\n' : sol.map(moveName).join(' ') + '\n';
    mkdirSync(join(outputDir, s.id), { recursive: true });
    writeFileSync(join(outputDir, s.id, 'solution.txt'), text);
  }
}

main();

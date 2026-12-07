# Rubik's Cube Solver — Kociemba two-phase, from scratch

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Rizaltri13/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Rizaltri13/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

Entry for the [make.fun](https://make.fun) bounty
[**rubiks-cube-solver-01-run-20261206: Build the best Rubik's Cube
solver, 6 December 2026**](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

A single-file TypeScript program (`main.ts`, erasable syntax only — Node 22
runs it as-is) that solves 3×3 cubes with Herbert Kociemba's two-phase
algorithm, implemented from scratch from the algorithm's description. No
third-party solver code, no dependencies, no network.

## How it works

- **Cubie model.** The cube is corner/edge permutations plus orientations;
  the six quarter turns are cubie permutations, and a move number is
  face × 3 + power (quarter, half, counter-quarter).
- **Coordinates.** Corner orientation (2,187), edge orientation (2,048),
  the slice edges' positions + order (11,880; slice = index / 24, slice
  permutation = index % 24), corner permutation (40,320) and the U/D edge
  permutation (40,320, defined inside G1 only).
- **Tables built at start-up.** One move table per coordinate, and four
  breadth-first pruning tables: slice × twist and slice × flip for phase 1;
  slice-permutation × corner permutation and slice-permutation × edge
  permutation for phase 2. The phase-2 tables are fully covered (max depth
  14 / 12), which is what makes the search find short completions.
- **Search.** Iterative-deepening two-phase search (IDA*). Phase 1 deepens
  from depth 0 upward into the subgroup G1 = ⟨U, D, R2, F2, L2, B2⟩; every
  G1 state met is completed by a phase-2 search that tries the shortest
  completions first. The U/D edge permutation is recovered at each G1 leaf
  by replaying the phase-1 path (G1 leaves are rare, a few hundred per
  cube, so the replay costs nothing), and phase-2 completions are cached
  across the whole set — a G1 state's best completion does not depend on
  which cube it came from. The search keeps the best solution and stops
  after the phase-1 depth at which it reached 18 moves, or when its node
  budget is spent. A 300,000,000-node budget is shared by the set's cubes;
  a cube that finishes early leaves its share to the cubes that follow.
  The budget is a node count, never wall clock, so two runs produce
  byte-identical output.

## Result on the practice set

`grade-local` (kit command) on this run's practice set: **667,388**
against the house baseline's 585,405 — all ten cubes solved, average
19.7 moves, about 18 s per run on the build machine, well inside the
60 s wall.

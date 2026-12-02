/**
 * ------------------------------------------------------------------
 *  Title    |  The wiring modules, behind one import
 *  Ref      |  main.ts (import * as w22)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Kept separate so main.ts stays small: the wiring
 *           |  modules reach it through one import.
 *  How      |  Re-exports each module unchanged; main.ts calls
 *           |  w22.wireNotes(...) and the rest.
 * ------------------------------------------------------------------
 */

export * from './ab1';
// AM1: agent mail between threads (am1.ts), and the outbound guard moved out of main.ts (guards.ts).
export * from './am1';
export * from './ca6a';
export * from './cc5';
export * from './cd1a';
export * from './di1';
export * from './di3';
export * from './folders';
export * from './fr1';
export * from './guards';
export * from './k4';
export * from './lb46';
export * from './m11';
export * from './m13a';
export * from './nk1a';
export * from './rp1a';
export * from './rp1bc';
export * from './rp2a';
export * from './rp2b';
export * from './rp2c';
export * from './rx1';
export * from './w3';

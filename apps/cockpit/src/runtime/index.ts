/**
 * ------------------------------------------------------------------
 *  Title    |  Runtime
 *  Ref      |  DESIGN §13.10
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The small engine beside the tokens: what the person is
 *           |  using and where (context), how big each pane is (size
 *           |  classes), what each component last measured (size
 *           |  memory), how things morph to fit, and how richly the
 *           |  machine can draw (fidelity).
 *  How      |  Each part is its own file, re-exported from here.
 * ------------------------------------------------------------------
 */

export * from './attention';
export * from './context';
export * from './fidelity';
export * from './fit';
export * from './safe';
export * from './signals';
export * from './sizeClass';
export * from './sizeMemory';

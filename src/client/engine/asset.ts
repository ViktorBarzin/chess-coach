/**
 * Where the on-device engine is served from. scripts/copy-engine.ts copies
 * the package's lite single-threaded build to these fixed names, so a
 * stockfish version bump cannot leave this URL pointing at a file that is
 * gone. In a Worker the engine loads its wasm from the same path with
 * `.wasm` for `.js`.
 */
export const ENGINE_NAME = "stockfish";
export const ENGINE_URL = `/engine/${ENGINE_NAME}.js`;

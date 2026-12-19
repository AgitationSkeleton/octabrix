/**
 * One Lua VM for level scripts (docs/research/scripting.md): wasmoon (Lua 5.4 in WebAssembly) with
 * the runtime in ./lua loaded first. Used by the worker (vm.worker.ts) in the game and directly by
 * the Node tests (scripts/luatest.mjs).
 *
 * Nothing from JavaScript is handed to Lua: no JS objects (enableProxy off, injectObjects off), no
 * JS functions. The only calls are __init(json) and __step(json), strings in and out.
 */
import type { LuaEngine, LuaFactory } from 'wasmoon';

/** The runtime's files, in load order (core first). */
export const RUNTIME_FILES = ['core', 'types', 'luau', 'instance', 'services', 'bridge'] as const;

/** Lua heap limit (bytes): a script that grows past it gets "not enough memory". */
export const MEMORY_MAX = 96 * 1024 * 1024;

export interface ScriptVm {
  init(json: string): string;
  step(json: string): string;
  memory(): number;
  close(): void;
}

/**
 * Make a VM. `sources`: the runtime files' text by name. The standard libraries are opened for the
 * runtime; scripts only get the safe environment the runtime builds.
 */
export async function createVm(factory: LuaFactory, sources: Record<string, string>): Promise<ScriptVm> {
  const engine: LuaEngine = await factory.createEngine({ openStandardLibs: true, injectObjects: false, enableProxy: false, traceAllocations: true });
  engine.global.setMemoryMax(MEMORY_MAX);
  for (const name of RUNTIME_FILES) {
    const src = sources[name];
    if (src === undefined) throw new Error(`script runtime: missing ${name}.lua`);
    // (each file runs as its own chunk, named so errors point at it)
    engine.doStringSync(`local f = assert(load(${JSON.stringify(src)}, "=runtime/${name}")) f()`);
  }
  // after the runtime: the libraries scripts must never reach go away from the globals
  engine.doStringSync('io = nil os.execute = nil os.exit = nil os.remove = nil os.rename = nil os.tmpname = nil os.getenv = nil package = nil require = nil dofile = nil loadfile = nil debug = nil collectgarbage = nil');
  const initFn = engine.global.get('__init') as (s: string) => string;
  const stepFn = engine.global.get('__step') as (s: string) => string;
  return {
    init: (json) => String(initFn(json)),
    step: (json) => String(stepFn(json)),
    memory: () => engine.global.getMemoryUsed(),
    close: () => engine.global.close(),
  };
}

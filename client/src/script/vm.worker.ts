/**
 * The script VM's worker. One per VM (the host's server scripts, each player's local scripts), so
 * a VM that hangs can be stopped with Worker.terminate() without touching the game.
 *
 * Messages in:  {t: 'init', json} | {t: 'step', json}
 * Messages out: {t: 'out', json, mem} | {t: 'fatal', message}
 *
 * The Lua runtime never sees JavaScript; even so, once the engine is loaded this worker removes
 * every way out of itself it has no use for (network, storage, other workers), as a second wall.
 */
import { LuaFactory } from 'wasmoon';
import wasmUrl from 'wasmoon/dist/glue.wasm?url';
import core from './lua/core.lua?raw';
import types from './lua/types.lua?raw';
import luau from './lua/luau.lua?raw';
import instance from './lua/instance.lua?raw';
import services from './lua/services.lua?raw';
import bridge from './lua/bridge.lua?raw';
import { createVm, type ScriptVm } from './vm';

const scope = self as unknown as DedicatedWorkerGlobalScope & Record<string, unknown>;

function lockDown() {
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'SharedWorker', 'navigator']) {
    try {
      delete scope[k];
    } catch {
      /* not deletable */
    }
    try {
      Object.defineProperty(scope, k, { value: undefined, configurable: false, writable: false });
    } catch {
      /* fixed already */
    }
  }
}

let vm: ScriptVm | null = null;
let loading: Promise<ScriptVm> | null = null;

async function getVm(): Promise<ScriptVm> {
  if (vm) return vm;
  if (!loading)
    loading = (async () => {
      const factory = new LuaFactory(wasmUrl);
      const v = await createVm(factory, { core, types, luau, instance, services, bridge });
      lockDown();
      vm = v;
      return v;
    })();
  return loading;
}

scope.onmessage = async (ev: MessageEvent<{ t: 'init' | 'step'; json: string }>) => {
  const m = ev.data;
  try {
    const v = await getVm();
    const json = m.t === 'init' ? v.init(m.json) : v.step(m.json);
    scope.postMessage({ t: 'out', json, mem: v.memory() });
  } catch (e) {
    scope.postMessage({ t: 'fatal', message: String((e as Error)?.message ?? e) });
  }
};

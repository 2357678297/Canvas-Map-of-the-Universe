import { Script } from 'node:vm';
import { performance } from 'node:perf_hooks';
import { setImmediate as yieldHost } from 'node:timers/promises';
import { getQuickJS } from 'quickjs-emscripten';
import { maxCallScriptChars } from '../../shared/desktop-call-templates.js';
import { desktopError } from './store.js';

const TRANSFER_BYTES = 20 * 1024 * 1024;
const MEMORY_BYTES = 128 * 1024 * 1024;
let activeRuntimes = 0;
const invalid = message => desktopError(message, 'DESKTOP_CALL_SCRIPT_INVALID');
const failed = message => desktopError(message, 'DESKTOP_CALL_SCRIPT_FAILED', 502);
const definedEntry = code => `(function () {\n'use strict';\n${code}\n;return typeof main === 'function' ? main : null;\n})`;

export function validateCallSource(code) {
  if (typeof code !== 'string' || !code.trim() || code.length > maxCallScriptChars) throw invalid(`脚本需为 1 到 ${maxCallScriptChars} 字符。`);
  if (!/\bmain\b/.test(code)) throw invalid('请定义 main(params) 作为脚本入口。');
  // Parse only. User source executes exclusively inside the isolated Wasm runtime.
  try { new Script(definedEntry(code), { filename: 'call-script.js' }); }
  catch (error) { throw invalid(`脚本语法错误：${String(error.message).slice(0, 160)}`); }
  return code;
}

function encode(value) {
  const json = JSON.stringify(value) ?? 'null';
  if (Buffer.byteLength(json) > TRANSFER_BYTES) throw failed('调用脚本单次传输最多 20 MB，请减少参考图或输出数量。');
  return json;
}

function decode(json) {
  if (Buffer.byteLength(json) > TRANSFER_BYTES) throw failed('调用脚本单次传输最多 20 MB，请减少参考图或输出数量。');
  return JSON.parse(json);
}

const bridgeCode = `(() => {
  const rpc = globalThis.__studioRpc;
  delete globalThis.__studioRpc;
  const parse = JSON.parse, stringify = JSON.stringify, assign = Object.assign, freeze = Object.freeze;
  const invoke = async (name, data) => {
    const response = parse(await rpc(name, stringify(data) ?? 'null'));
    if (!response.ok) throw new Error(response.error);
    return response.value;
  };
  const utils = freeze({ request: data => invoke('request', data), runBuiltin: data => invoke('builtin', data) });
  return async (main, params) => stringify(await main(assign(parse(params), { utils }))) ?? 'null';
})()`;

export async function runCallScript(code, params, { request, runBuiltin, signal, timeout = 180_000 } = {}) {
  validateCallSource(code);
  if (signal?.aborted) throw failed('调用脚本已取消。');
  if (activeRuntimes >= 4) throw desktopError('当前运行的调用脚本过多，请稍后重试。', 'DESKTOP_CALL_SCRIPT_BUSY', 429);
  activeRuntimes++;
  let runtime, context, closing = false, abortListener;
  const stop = new AbortController();
  const timeoutSignal = AbortSignal.timeout(timeout);
  const combined = AbortSignal.any([stop.signal, timeoutSignal, ...(signal ? [signal] : [])]);
  const interrupted = new Promise(resolve => { abortListener = resolve; combined.addEventListener('abort', resolve, { once: true }); });
  const pending = new Map();
  const handles = [];
  let calls = 0, usedBuiltin = false, deadline = Infinity, remainingCpu = 1_000;
  const checkTime = () => {
    if (timeoutSignal.aborted) throw failed('调用脚本等待请求超时。');
    if (combined.aborted) throw failed('调用脚本已取消。');
    if (remainingCpu <= 0) throw failed('调用脚本执行超时，请检查循环或计算。');
  };
  const turn = fn => {
    checkTime();
    const start = performance.now();
    deadline = start + remainingCpu;
    try { return fn(); }
    finally { remainingCpu -= performance.now() - start; deadline = Infinity; }
  };
  const use = result => {
    if (result.error) {
      result.error.dispose();
      checkTime();
      throw failed('调用脚本执行失败，请检查 main(params)、返回值和资源用量。');
    }
    handles.push(result.value);
    return result.value;
  };
  try {
    const json = encode(params);
    const qjs = await getQuickJS();
    checkTime();
    runtime = qjs.newRuntime({ memoryLimitBytes: MEMORY_BYTES, maxStackSizeBytes: 384 * 1024 });
    runtime.setInterruptHandler(() => combined.aborted || performance.now() > deadline);
    context = runtime.newContext();
    const rpc = context.newFunction('__studioRpc', (operation, input) => {
      if (++calls > 6 || context.typeof(operation) !== 'string' || context.typeof(input) !== 'string') throw new Error('脚本调用次数已达上限或格式无效。');
      const name = context.getString(operation);
      if (name !== 'request' && name !== 'builtin') throw new Error('脚本调用方法无效。');
      if (name === 'builtin' && usedBuiltin) throw new Error('每次脚本只能调用一次原模板。');
      if (name === 'builtin') usedBuiltin = true;
      const data = decode(context.getString(input));
      const deferred = context.newPromise();
      const operationTask = Promise.resolve().then(async () => {
        checkTime();
        const handler = name === 'request' ? request : runBuiltin;
        if (typeof handler !== 'function') throw failed('此调用没有对应的工作台工具。');
        return encode({ ok: true, value: await handler(data, combined) });
      }).catch(error => encode({ ok: false, error: error?.code ? String(error.message).slice(0, 320) : '调用渠道接口失败。' })).then(result => {
        if (closing || combined.aborted || !deferred.alive) return;
        const value = context.newString(result);
        try { deferred.resolve(value); } finally { value.dispose(); }
      }).catch(() => { if (!closing) stop.abort(); }).finally(() => pending.delete(deferred));
      pending.set(deferred, operationTask);
      return deferred.handle;
    });
    try { context.setProp(context.global, '__studioRpc', rpc); } finally { rpc.dispose(); }
    const bridge = use(turn(() => context.evalCode(bridgeCode, 'studio-bridge.js')));
    const entry = use(turn(() => context.evalCode(`${definedEntry(code)}()`, 'call-script.js')));
    if (context.typeof(entry) !== 'function') throw invalid('请定义 main(params) 作为脚本入口。');
    const input = context.newString(json);
    handles.push(input);
    const promise = use(turn(() => context.callFunction(bridge, context.undefined, entry, input)));
    while (true) {
      checkTime();
      const state = context.getPromiseState(promise);
      if (state.type === 'fulfilled') {
        try {
          if (context.typeof(state.value) !== 'string') throw failed('调用脚本未返回有效结果。');
          return decode(context.getString(state.value));
        } finally { state.value.dispose(); }
      }
      if (state.type === 'rejected') {
        state.error.dispose();
        throw failed('调用脚本运行失败。请检查脚本或所选渠道的接口配置。');
      }
      if (runtime.hasPendingJob()) {
        const work = turn(() => runtime.executePendingJobs(32));
        if (work.error) { work.error.dispose(); checkTime(); throw failed('调用脚本的异步操作失败。'); }
        await yieldHost();
      } else if (pending.size) {
        await Promise.race([interrupted, ...pending.values()]);
      } else throw failed('调用脚本未返回结果，也没有待完成的请求。');
    }
  } finally {
    closing = true;
    combined.removeEventListener('abort', abortListener);
    stop.abort();
    activeRuntimes--;
    for (const deferred of pending.keys()) deferred.dispose();
    for (const handle of handles.reverse()) handle.dispose();
    context?.dispose();
    runtime?.dispose();
  }
}

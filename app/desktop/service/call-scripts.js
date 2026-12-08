import { randomUUID } from 'node:crypto';
import { builtInCallTemplates, callBundleFormat, makeCallScriptDocument, maxCallBundleBytes } from '../../shared/desktop-call-templates.js';
import { desktopAdapters } from '../../shared/desktop-model-config.js';
import { validateCallSource } from './call-script-runtime.js';
import { desktopError } from './store.js';

const MAX_SCRIPTS = 64;
const builtinMap = new Map(builtInCallTemplates.map(row => [row.id, row]));
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const customId = /^script_[A-Za-z0-9_-]{1,121}$/;
const invalid = message => desktopError(message, 'DESKTOP_CALL_SCRIPT_INVALID');
const missing = () => desktopError('找不到这个调用脚本。', 'DESKTOP_CALL_SCRIPT_MISSING', 404);

function normalize(id, input) {
  if (!customId.test(id) || !input || typeof input !== 'object' || Array.isArray(input)) throw invalid('脚本格式无效。');
  const { name, description = '', kind, baseAdapter, code } = input;
  if (typeof name !== 'string' || !name.trim() || name.length > 120 || /[\r\n\0]/.test(name)) throw invalid('脚本名称需为 1 到 120 字符。');
  if (typeof description !== 'string' || description.length > 1200 || description.includes('\0')) throw invalid('说明最多 1200 字符。');
  if (typeof baseAdapter !== 'string' || !Object.hasOwn(desktopAdapters, baseAdapter) || desktopAdapters[baseAdapter].kind !== kind) throw invalid('调用模板与适用类型不匹配。');
  return { id, name: name.trim(), description: description.trim(), kind, baseAdapter, code: validateCallSource(code), source: 'custom', icon: builtinMap.get(baseAdapter)?.icon || 'code' };
}

export function createCallScriptLibrary(store) {
  const get = id => store.read('callScript', id);
  const scripts = () => store.list('callScript');
  const hidden = () => store.list('hiddenCallScript').map(row => row.id);
  const inUse = () => [...new Set(store.list('connection').flatMap(row => row.models.map(model => model.callScriptId)).filter(Boolean))];
  const list = () => ({ scripts: scripts(), hidden: hidden(), inUse: inUse() });

  function save(id, input) {
    if (builtinMap.has(id) && input?.restore === true) {
      store.remove('hiddenCallScript', id);
      return builtinMap.get(id);
    }
    const row = normalize(id, input);
    const previous = get(id);
    if (!previous && scripts().length >= MAX_SCRIPTS) throw invalid('自定义调用脚本最多 64 个。');
    if (previous && inUse().includes(id) && (row.kind !== previous.kind || row.baseAdapter !== previous.baseAdapter)) {
      throw invalid('此脚本已有模型使用，不能更换适用类型。请另存副本。');
    }
    return store.write('callScript', id, row);
  }

  function remove(id) {
    if (builtinMap.has(id)) {
      store.write('hiddenCallScript', id, { id });
      return;
    }
    if (!customId.test(id) || !get(id)) throw missing();
    if (inUse().includes(id)) throw desktopError('此脚本仍有模型在使用，请先更改模型的调用方式。', 'DESKTOP_CALL_SCRIPT_IN_USE', 409);
    store.remove('callScript', id);
  }

  function prepareImport(items, { existingBuiltins = false } = {}) {
    if (!Array.isArray(items) || items.length > MAX_SCRIPTS + builtInCallTemplates.length || Buffer.byteLength(JSON.stringify(items)) > maxCallBundleBytes) throw invalid('脚本包过大或格式无效。');
    const seen = new Set();
    const mapping = new Map();
    const rows = [];
    const restored = [];
    for (const item of items) {
      if (typeof item?.id !== 'string' || !idPattern.test(item.id) || seen.has(item.id)) throw invalid('脚本包中的标识无效或重复。');
      seen.add(item.id);
      const builtin = existingBuiltins ? builtinMap.get(item.id) : null;
      if (builtin && ['name', 'kind', 'description', 'baseAdapter', 'code'].every(key => item[key] === builtin[key])) {
        if (store.read('hiddenCallScript', item.id)) restored.push(item.id);
        continue;
      }
      const id = 'script_' + randomUUID();
      mapping.set(item.id, id);
      rows.push(normalize(id, item));
    }
    if (scripts().length + rows.length > MAX_SCRIPTS) throw invalid('导入后将超过 64 个自定义调用脚本。');
    return { rows, mapping, restored };
  }

  function insert(rows) {
    for (const row of rows) store.write('callScript', row.id, row);
  }

  function importDocument(document) {
    if (document?.format !== callBundleFormat || document.version !== 1 || !document.scripts?.length) throw invalid('请选择工作台导出的调用脚本包。');
    const { rows, restored } = prepareImport(document.scripts, { existingBuiltins: true });
    store.transaction(() => {
      insert(rows);
      for (const id of restored) store.remove('hiddenCallScript', id);
    });
    return { ...list(), imported: rows.length, restored: restored.length };
  }

  function exportDocument(id) {
    if (!id) return makeCallScriptDocument([...builtInCallTemplates.filter(row => !hidden().includes(row.id)), ...scripts()]);
    const row = builtinMap.get(id) || get(id);
    if (!row) throw missing();
    return makeCallScriptDocument([row]);
  }

  return { list, save, get, remove, prepareImport, insert, importDocument, exportDocument };
}

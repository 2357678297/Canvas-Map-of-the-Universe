import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CARD_COUNT, DEFAULT_COVER_EXCLUDE_HOSTS, pickWeightedCards,
} from '../../server/utils/preset-card-mix.js';

/**
 * 提示词库（本机 JSON 版）
 * 数据与站上同源：server/data/prompt-library.json，打包时复制到 runtime/prompt-library.json。
 * 契约与站上的 GET /api/prompts 一致：page / pageSize / q / source / tag。
 */
const DEFAULT_FILE = fileURLToPath(new URL('./prompt-library.json', import.meta.url));

export function createPromptLibrary({ file = DEFAULT_FILE } = {}) {
  let db = null;
  let loadError = '';

  function load() {
    if (db || loadError) return db;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      db = {
        items: Array.isArray(parsed?.items) ? parsed.items : [],
        sources: Array.isArray(parsed?.sources) ? parsed.sources : [],
        tags: Array.isArray(parsed?.tags) ? parsed.tags : [],
        syncedAt: parsed?.syncedAt || null,
      };
      console.log(`[PROMPTS] loaded ${db.items.length} items`);
    } catch (cause) {
      loadError = cause?.message || '提示词库读取失败';
      console.warn('[PROMPTS] data load failed:', loadError);
      db = { items: [], sources: [], tags: [], syncedAt: null };
    }
    return db;
  }

  function query({ page = 1, pageSize = 24, q = '', source = '', tag = '' } = {}) {
    const data = load();
    const pageNumber = Math.max(1, Number.parseInt(page, 10) || 1);
    const size = Math.min(60, Math.max(1, Number.parseInt(pageSize, 10) || 24));
    const keyword = String(q || '').trim().toLowerCase();
    const sourceId = String(source || '').trim();
    const tagName = String(tag || '').trim();

    let items = data.items;
    if (sourceId) items = items.filter(item => item.sourceId === sourceId);
    if (tagName) items = items.filter(item => Array.isArray(item.tags) && item.tags.includes(tagName));
    if (keyword) {
      items = items.filter(item => (
        String(item.title || '').toLowerCase().includes(keyword)
        || String(item.prompt || '').toLowerCase().includes(keyword)
        || String(item.description || '').toLowerCase().includes(keyword)
        || (Array.isArray(item.tags) && item.tags.some(value => String(value).toLowerCase().includes(keyword)))
      ));
    }

    const total = items.length;
    const start = (pageNumber - 1) * size;
    return {
      items: items.slice(start, start + size),
      total,
      page: pageNumber,
      pageSize: size,
      sources: data.sources,
      tags: data.tags,
      syncedAt: data.syncedAt,
      partial: false,
      local: true,
    };
  }

  function trustedCover(item) {
    if (!item?.coverUrl) return false;
    try {
      const cover = new URL(item.coverUrl);
      return cover.protocol === 'https:' && !cover.port && !cover.username && !cover.password
        && !DEFAULT_COVER_EXCLUDE_HOSTS.includes(cover.hostname);
    } catch { return false; }
  }

  async function showcase(source, findCached) {
    const sourceId = typeof source === 'string' ? source.trim() : '';
    const seen = new Set();
    const covered = [], textOnly = [];
    for (const item of load().items) {
      if ((sourceId && item.sourceId !== sourceId) || !item?.id || seen.has(item.id)
          || typeof item.title !== 'string' || !item.title.trim()
          || typeof item.prompt !== 'string' || !item.prompt.trim()) continue;
      seen.add(item.id);
      if (trustedCover(item)) covered.push(item);
      else textOnly.push({ ...item, coverUrl: '' });
    }
    const cached = await findCached(covered);
    const items = [
      ...covered.filter(item => cached.has(item.id)),
      ...covered.filter(item => !cached.has(item.id)),
      ...textOnly,
    ].slice(0, 36);
    return { items, local: true };
  }

  async function recommendations(exclude = [], findCached) {
    const previousIds = (Array.isArray(exclude) ? exclude : [exclude])
      .filter(id => typeof id === 'string' && id.length > 0 && id.length <= 200)
      .slice(0, DEFAULT_CARD_COUNT);
    const items = load().items.filter(item => {
      return item?.id && typeof item.title === 'string' && item.title.trim()
        && typeof item.prompt === 'string' && item.prompt.trim() && trustedCover(item);
    });
    const cachedIds = await findCached(items);
    const cached = items.filter(item => cachedIds.has(item.id));
    const cards = [];
    function fill(pool, skip) {
      if (!pool.length || cards.length === DEFAULT_CARD_COUNT) return;
      cards.push(...pickWeightedCards({
        items: pool,
        count: DEFAULT_CARD_COUNT - cards.length,
        excludeIds: [...skip, ...cards.map(card => card.id)],
      }));
    }
    fill(cached, previousIds);
    fill(items, previousIds);
    if (previousIds.length) fill(items, []);
    return cards.map(card => ({ ...card, image: `/api/desktop/prompts/cover/${encodeURIComponent(card.id)}` }));
  }

  return {
    file,
    query,
    showcase,
    recommendations,
    itemById: id => load().items.find(item => item.id === id) || null,
    /** 数据集里出现过的封面域名，作为代取白名单。 */
    coverHosts: () => {
      const hosts = new Set();
      for (const item of load().items) {
        if (!item.coverUrl) continue;
        try {
          const parsed = new URL(item.coverUrl);
          if (parsed.protocol === 'https:') hosts.add(parsed.hostname.toLowerCase());
        } catch { /* 忽略坏地址 */ }
      }
      return hosts;
    },
    get size() { return load().items.length; },
    get error() { return loadError; },
  };
}

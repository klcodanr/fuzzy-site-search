import { loadFragment } from '../../fragment/fragment.js';
import { sanitizeHtml } from '../ui.js';

const sheetCache = new Map();

async function loadSheetRules(url) {
  if (!url) return [];
  if (!sheetCache.has(url)) {
    sheetCache.set(
      url,
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .then((payload) => (Array.isArray(payload) ? payload : payload?.data || []))
        .then((rows) => rows.map((row) => ({
          ...row,
          terms: typeof row.terms === 'string'
            ? row.terms.split(',').map((t) => t.trim()).filter(Boolean)
            : row.terms,
        })))
        .catch(() => []),
    );
  }
  return sheetCache.get(url);
}

function rules(config) {
  try { return JSON.parse(config['fragment-rules'] || '[]'); } catch { return []; }
}

function wrapItem(node) {
  if (node.tagName === 'LI') return node;
  const item = document.createElement('li');
  item.className = 'search-result search-fragment';
  item.append(node);
  return item;
}

export default {
  async render(query, container, { config }) {
    const allowed = String(config['fragment-slots'] || '')
      .split(',')
      .map((slot) => slot.trim())
      .filter(Boolean);
    const normalized = query.toLocaleLowerCase();
    const sheetRules = await loadSheetRules(config['fragment-sheet']);
    const rule = [...sheetRules, ...rules(config)].find((candidate) => (candidate.terms || [])
      .some((term) => normalized.includes(term.toLocaleLowerCase())));
    if (!rule) return;

    if (rule.fragment && rule.fragment.startsWith('/') && !rule.fragment.startsWith('//')) {
      const fragment = await loadFragment(rule.fragment).catch(() => null);
      if (fragment) container.prepend(wrapItem(fragment));
      return;
    }

    if (rule.html) {
      const div = document.createElement('div');
      div.className = 'search-fragment-html';
      div.innerHTML = sanitizeHtml(rule.html);
      container.prepend(wrapItem(div));
      return;
    }

    if (!allowed.includes(rule.slot)) return;
    const source = [...document.querySelectorAll('[data-search-fragment]')]
      .find((element) => element.dataset.searchFragment === rule.slot);
    if (!source) return;
    const clone = source.cloneNode(true);
    clone.hidden = false;
    container.prepend(wrapItem(clone));
  },
};

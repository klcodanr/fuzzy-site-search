import { buildSynonymMap, correctQuery, expandQuerySynonyms } from '../fuzzy.js';

let runtimePromise;

function list(value) {
  return String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
}

function normalizePrefix(value) {
  const clean = String(value || '').trim().replace(/\/+$/, '');
  return clean.startsWith('/') ? clean : `/${clean}`;
}

function matchesPathRules(urlValue, include = [], exclude = []) {
  if (!include.length && !exclude.length) return true;
  let pathname = String(urlValue || '/');
  try {
    pathname = new URL(pathname, 'https://search.invalid').pathname;
  } catch { /* use raw */ }
  const normalized = pathname.replace(/\/+$/, '') || '/';
  const isMatch = (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`);
  if (exclude.some(isMatch)) return false;
  if (!include.length) return true;
  return include.some(isMatch);
}

function canonicalPath(value) {
  const raw = String(value || '');
  try {
    const url = new URL(raw, 'https://search.invalid');
    return url.pathname.replace(/\/$/, '') || '/';
  } catch {
    return raw.replace(/\/$/, '') || '/';
  }
}

async function pagefind(config) {
  runtimePromise ||= import(config['pagefind-bundle'] || '/pagefind/pagefind.js')
    .then(async (module) => {
      const runtime = module.default || module;
      await runtime.options({ baseUrl: config['pagefind-base'] || '/pagefind/' });
      await runtime.init();
      return runtime;
    })
    .catch((error) => {
      runtimePromise = null;
      throw error;
    });
  return runtimePromise;
}

export default {
  async transformResults(query, results, { config }) {
    try {
      const pf = await pagefind(config);
      let response = await pf.search(query);
      if (!(response.results || []).length && String(query || '').trim().length >= 2) {
        const synHit = (await Promise.all(
          expandQuerySynonyms(query, buildSynonymMap(), 4).map((v) => pf.search(v)
            .then((r) => ({ v, r }))
            .catch(() => null)),
        )).find((x) => x?.r?.results?.length);
        if (synHit) response = synHit.r;
      }
      if (!(response.results || []).length && String(query || '').trim().length >= 3) {
        const tokens = String(query).trim().split(/\s+/).filter((t) => t.length >= 3);
        const prefixes = [...new Set(
          tokens.flatMap((t) => [t.slice(0, 2), t.slice(1, 3)]),
        )].filter((p) => p.length >= 2);
        const probeResponses = await Promise.all(
          prefixes.slice(0, 3).map((prefix) => pf.search(prefix).catch(() => null)),
        );
        const probeItems = probeResponses
          .flatMap((r) => (r?.results || []).slice(0, 8))
          .slice(0, 12);
        const probeData = await Promise.all(
          probeItems.map(({ data: getData }) => getData().catch(() => null)),
        );
        const vocab = new Set();
        probeData.filter(Boolean).forEach((item) => {
          const text = `${item.meta?.title || ''} ${item.excerpt || ''}`.replace(/<[^>]+>/g, ' ');
          text.split(/[^a-zA-Z0-9-]+/).forEach((word) => {
            if (word.length >= 3) vocab.add(word);
          });
        });
        const fixed = correctQuery(query, vocab);
        if (fixed) {
          const retry = await pf.search(fixed);
          if (retry?.results?.length) response = retry;
        }
      }
      const data = await Promise.all((response.results || []).slice(0, Number(config['pagefind-limit']) || 10).map(({ data: getData }) => getData()));
      const primary = new Set(results.map(({ document }) => canonicalPath(document.path)));
      const include = list(config['pagefind-paths'] || config.paths).map(normalizePrefix);
      const exclude = list(config['pagefind-exclude-paths'] || config['exclude-paths'])
        .map(normalizePrefix);
      const origin = config['pagefind-origin'];
      const extra = data
        .filter((item) => !primary.has(canonicalPath(item.url)))
        .filter((item) => matchesPathRules(item.url, include, exclude))
        .map((item) => ({
          document: {
            ...item.meta,
            path: origin && origin !== 'local' ? new URL(item.url, origin).href : item.url,
            title: item.meta?.title || item.url,
            description: item.excerpt || item.meta?.description || '',
          },
          matches: [],
        }));
      return [...results, ...extra];
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Pagefind search add-on failed.', error);
      return results;
    }
  },
};

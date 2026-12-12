const STOP_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'is', 'of', 'on', 'or', 'the', 'to', 'with',
]);

let sheetCachePromise;

function normalize(value) {
  return String(value ?? '').trim();
}

function stripTags(value) {
  return normalize(value)
    .replace(/<\/?(?:mark|strong|em|b|i|span|small)[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;|&apos;|&rsquo;|&#8217;/gi, "'")
    .replace(/&quot;|&ldquo;|&rdquo;|&#8220;|&#8221;/gi, '"')
    .replace(/&ndash;|&#8211;/gi, '–')
    .replace(/&mdash;|&#8212;/gi, '—')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clusterPhrases(query, items = [], fields = ['title']) {
  const needle = normalize(query).toLocaleLowerCase();
  if (!needle || !items.length) return [];

  const clusters = new Map();
  const addPhrase = (phrase, itemIndex, item, weight) => {
    const key = phrase.toLocaleLowerCase();
    if (key.length < needle.length) return;
    let entry = clusters.get(key);
    if (!entry) {
      entry = {
        label: phrase, hits: new Set(), score: 0, sample: item,
      };
      clusters.set(key, entry);
    }
    if (!entry.hits.has(itemIndex)) {
      entry.hits.add(itemIndex);
      const wordCount = phrase.split(/\s+/).length;
      entry.score += weight + (key.startsWith(needle) ? 2 : 0) + (wordCount >= 2 ? 1.5 : 0);
    }
  };

  const isMultiWord = needle.includes(' ');
  items.forEach((item, itemIndex) => {
    const sources = [
      ...fields.map((field) => ({ text: stripTags(item[field]), weight: field === 'title' ? 3 : 1.5 })),
      { text: stripTags(item.description), weight: 1 },
    ];
    sources.forEach(({ text, weight }) => {
      if (!text) return;
      const clauses = text.split(/\s*(?:\||–|—| - |: |\/|\(|\)|,|;|\.|!|\?)\s*/).filter(Boolean);
      clauses.forEach((clause) => {
        const tokens = (clause.match(/[\p{L}\p{N}'\u2019-]+/gu) || [])
          .filter((token) => token.length > 1 || /^\d+$/.test(token));
        for (let i = 0; i < tokens.length; i += 1) {
          if (!STOP_WORDS.has(tokens[i].toLocaleLowerCase())) {
            for (let size = 1; size <= 3 && i + size <= tokens.length; size += 1) {
              const slice = tokens.slice(i, i + size);
              if (!STOP_WORDS.has(slice.at(-1).toLocaleLowerCase())) {
                const phrase = slice.join(' ');
                const matches = isMultiWord
                  ? phrase.toLocaleLowerCase().includes(needle)
                  : slice.some((token) => token.toLocaleLowerCase().startsWith(needle));
                if (matches) addPhrase(phrase, itemIndex, item, weight);
              }
            }
          }
        }
      });
    });
  });

  const ranked = [...clusters.values()].sort(
    (a, b) => (b.hits.size * 4 + b.score) - (a.hits.size * 4 + a.score),
  );

  return ranked.filter((candidate) => {
    const key = candidate.label.toLocaleLowerCase();
    return !ranked.some((other) => other !== candidate
      && other.label.toLocaleLowerCase().includes(key)
      && other.hits.size >= candidate.hits.size * 0.7);
  });
}

async function loadSheet(url) {
  if (!url) return [];
  sheetCachePromise ||= fetch(url)
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => (Array.isArray(payload) ? payload : payload?.data || []))
    .catch(() => []);
  return sheetCachePromise;
}

export default {
  async suggest(query, { config = {} } = {}) {
    const needle = normalize(query).toLocaleLowerCase();
    if (!needle) return [];
    const limit = Math.max(1, Number(config['suggestion-limit']) || 8);
    const sheetRows = await loadSheet(config['suggestion-sheet']);
    const promoted = sheetRows
      .filter((row) => {
        const terms = String(row.terms || '')
          .split(',')
          .map((term) => term.trim().toLocaleLowerCase())
          .filter(Boolean);
        if (terms.length) {
          return terms.some((term) => needle.includes(term) || term.includes(needle));
        }
        return normalize(row.suggestion || row.title).toLocaleLowerCase().includes(needle);
      })
      .map((row) => ({
        ...row,
        suggestion: normalize(row.suggestion || row.title),
        group: row.group || 'Recommended',
        source: 'sheet',
      }))
      .filter((row) => row.suggestion || row.html);

    const fields = String(config['suggestion-fields'] || 'title')
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean);
    const clustered = Array.isArray(config.lastResults)
      ? clusterPhrases(query, config.lastResults.map((r) => r.document || r), fields)
        .map(({ label, hits, sample }) => ({
          suggestion: label,
          title: label,
          subtitle: hits.size > 1 ? `Related across ${hits.size} results` : (sample.category || ''),
          badge: sample.category || '',
          group: 'Suggestions',
          source: 'cluster',
        }))
      : [];

    return [...promoted, ...clustered].slice(0, limit);
  },
};

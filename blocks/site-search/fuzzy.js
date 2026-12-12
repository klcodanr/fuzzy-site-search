/**
 * Calculate restricted Damerau-Levenshtein distance (adjacent transpositions
 * count as one edit). Distances above maxDistance are capped at maxDistance + 1.
 * @param {string} first First token
 * @param {string} second Second token
 * @param {number} maxDistance Maximum useful distance
 * @returns {number} Edit distance, capped above maxDistance
 */
export function damerauLevenshtein(first, second, maxDistance = Infinity) {
  if (Math.abs(first.length - second.length) > maxDistance) {
    return maxDistance + 1;
  }

  const cap = maxDistance + 1;
  let previousPrevious = Array(second.length + 1).fill(cap);
  let previous = Array(second.length + 1).fill(cap);
  for (let j = 0; j <= second.length && j <= maxDistance; j += 1) {
    previous[j] = j;
  }

  for (let i = 1; i <= first.length; i += 1) {
    const current = Array(second.length + 1).fill(cap);
    if (i <= maxDistance) {
      current[0] = i;
    }
    const start = Math.max(1, i - maxDistance);
    const end = Math.min(second.length, i + maxDistance);
    let rowMin = current[0];

    for (let j = start; j <= end; j += 1) {
      const substitutionCost = first[i - 1] === second[j - 1] ? 0 : 1;
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitutionCost,
      );

      if (
        i > 1
        && j > 1
        && first[i - 1] === second[j - 2]
        && first[i - 2] === second[j - 1]
      ) {
        current[j] = Math.min(current[j], previousPrevious[j - 2] + 1);
      }
      rowMin = Math.min(rowMin, current[j]);
    }

    if (rowMin > maxDistance) {
      return cap;
    }
    previousPrevious = previous;
    previous = current;
  }

  return Math.min(previous[second.length], cap);
}

/**
 * Correct each token in a query against a set/array of known vocabulary words
 * using Damerau-Levenshtein distance. Returns null if nothing changed.
 * @param {string} query Raw user query
 * @param {Iterable<string>} vocabulary Known words from the index
 * @returns {string|null} Corrected query, or null if no correction found
 */
export function correctQuery(query, vocabulary) {
  const words = [...new Set(
    [...vocabulary].map((w) => String(w || '').toLowerCase().trim()).filter((w) => w.length >= 3),
  )];
  if (!words.length) return null;

  let changed = false;
  const tokens = String(query || '').trim().split(/\s+/).filter(Boolean);
  const corrected = tokens.map((raw) => {
    const token = raw.toLowerCase();
    if (token.length < 3 || words.includes(token)) return raw;
    const maxDistance = token.length <= 4 ? 1 : 2;
    let best = null;
    let bestDist = maxDistance + 1;
    words.forEach((candidate) => {
      const dist = damerauLevenshtein(token, candidate, maxDistance);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    });
    if (best) {
      changed = true;
      return best;
    }
    return raw;
  });

  return changed ? corrected.join(' ') : null;
}

/**
 * Compact built-in equivalence groups (comma-separated) for common web/docs/
 * commerce abbreviations and synonyms. Compresses to ~500 bytes gzipped.
 */
export const DEFAULT_SYNONYM_GROUPS = [
  'doc,docs,documentation,manual,manuals,guide,guides,handbook',
  'help,support,service,assist,assistance,troubleshoot,troubleshooting',
  'faq,faqs,question,questions',
  'price,pricing,cost,quote,estimate',
  'buy,purchase,order,shop,store',
  'contact,reach,email,phone,call,talk',
  'install,installation,setup,configure,configuration,config',
  'upgrade,retrofit,modernize,update',
  'spec,specs,specification,specifications,datasheet',
  'video,videos,demo,webinar',
  'blog,article,articles,news,post,posts',
  'job,jobs,career,careers,hiring',
];

/**
 * Builds an O(1) lookup Map<term, string[]> from compact synonym group strings/arrays.
 * @param {Array<string|string[]>} groups
 * @returns {Map<string, string[]>}
 */
export function buildSynonymMap(groups = DEFAULT_SYNONYM_GROUPS) {
  const map = new Map();
  groups.forEach((group) => {
    const words = (Array.isArray(group) ? group : String(group || '').split(','))
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
    if (words.length < 2) return;
    words.forEach((word) => {
      const existing = map.get(word) || [];
      words.forEach((other) => {
        if (other !== word && !existing.includes(other)) existing.push(other);
      });
      map.set(word, existing);
    });
  });
  return map;
}

/**
 * Returns alternative queries by substituting each token with its synonyms.
 * @param {string} query
 * @param {Map<string, string[]>} synonymMap
 * @param {number} maxVariants
 * @returns {string[]}
 */
export function expandQuerySynonyms(query, synonymMap = buildSynonymMap(), maxVariants = 4) {
  const tokens = String(query || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const variants = [];
  tokens.forEach((raw, idx) => {
    const alts = synonymMap.get(raw.toLowerCase()) || [];
    alts.forEach((alt) => {
      if (variants.length >= maxVariants) return;
      const copy = [...tokens];
      copy[idx] = alt;
      variants.push(copy.join(' '));
    });
  });
  return [...new Set(variants)];
}

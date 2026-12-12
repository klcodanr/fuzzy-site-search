import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSynonymMap,
  correctQuery,
  damerauLevenshtein,
  expandQuerySynonyms,
} from '../blocks/site-search/fuzzy.js';

test('damerauLevenshtein treats adjacent transposition as distance 1', () => {
  assert.equal(damerauLevenshtein('retorfit', 'retrofit', 2), 1);
  assert.equal(damerauLevenshtein('mchine', 'machine', 2), 1);
});

test('correctQuery fixes typos against index vocabulary and leaves valid words intact', () => {
  const vocab = ['CNC', 'Control', 'Retrofit', 'Machine', 'Router'];
  assert.equal(correctQuery('retorfit', vocab), 'retrofit');
  assert.equal(correctQuery('mchine roter', vocab), 'machine router');
  assert.equal(correctQuery('retrofit', vocab), null);
});

test('expandQuerySynonyms expands abbreviations and synonyms from compact groups', () => {
  const map = buildSynonymMap();
  const expanded = expandQuerySynonyms('docs', map, 6);
  assert.ok(expanded.includes('documentation'));
  assert.ok(expanded.includes('manual'));
  assert.ok(expanded.includes('guide'));
});

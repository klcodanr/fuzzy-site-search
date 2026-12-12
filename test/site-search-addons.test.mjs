import test from 'node:test';
import assert from 'node:assert/strict';
import { addonSuggestions, applyResultAddons, renderAddons } from '../blocks/site-search/addons.js';
import { clusterPhrases } from '../blocks/site-search/addons/suggestions.js';
import { prepareHtmlForPagefind } from '../scripts/pagefind-source.mjs';
import { renderLoading } from '../blocks/site-search/ui.js';

test('suggestions merge in plugin order and deduplicate case-insensitively', async () => {
  const addons = [
    { name: 'first', suggest: async () => [{ suggestion: 'Courses' }, { suggestion: 'News' }] },
    { name: 'second', suggest: async () => [{ suggestion: 'courses' }, { suggestion: 'Jobs' }] },
  ];
  assert.deepEqual(await addonSuggestions('co', addons), [
    { suggestion: 'Courses' },
    { suggestion: 'News' },
    { suggestion: 'Jobs' },
  ]);
});

test('result transforms run in order and isolate failures', async () => {
  const addons = [
    { name: 'broken', transformResults: async () => { throw new Error('nope'); } },
    { name: 'append', transformResults: async (query, results) => [...results, { document: { path: '/guide', title: query }, matches: [] }] },
  ];
  assert.deepEqual(await applyResultAddons('guide', [{ document: { path: '/home' }, matches: [] }], addons), [
    { document: { path: '/home' }, matches: [] },
    { document: { path: '/guide', title: 'guide' }, matches: [] },
  ]);
});

test('render hooks receive the final result context', async () => {
  let received;
  await renderAddons('warranty', {}, [{ name: 'fragment', render: async (query, container, context) => { received = { query, container, context }; } }], { config: { feature: true } });
  assert.equal(received.query, 'warranty');
  assert.equal(received.context.config.feature, true);
});

test('clusterPhrases extracts multi-hit phrases and ignores stray entities', () => {
  const clusters = clusterPhrases('nursing', [
    { title: 'Registered Nurse - Critical Care Nursing | Hospital A', description: 'Apply for <mark>Nursing</mark>&#39;s Critical Care Nursing.' },
    { title: 'Critical Care Nursing Certificate | Continuing Education', description: 'Advance your Critical Care Nursing skills.' },
    { title: 'Acute & Critical Care Nursing Program', description: 'Full-time nursing track.' },
  ]);
  assert.equal(clusters[0].label, 'Critical Care Nursing');
  assert.equal(clusters[0].hits.size, 3);
});

test('prepareHtmlForPagefind scopes to main and ignores cookie banners', () => {
  const prepared = prepareHtmlForPagefind('<html><head><title>Nursing | Acme</title></head><body><div class="cookie-banner">Cookies</div><main id="main"><p>Content</p></main></body></html>', { titleSuffix: 'Acme' });
  assert.match(prepared, /<main data-pagefind-body id="main">/);
  assert.match(prepared, /<div data-pagefind-ignore class="cookie-banner">/);
  assert.match(prepared, /<meta data-pagefind-meta="title" content="Nursing">/);
});

test('renderLoading renders customizable skeleton placeholders for card and list views', () => {
  const container = { dataset: {}, innerHTML: '' };
  renderLoading(container, { view: 'card', count: 3 });
  assert.equal(container.dataset.view, 'card');
  assert.equal((container.innerHTML.match(/site-search-skeleton/g) || []).length, 3);
  renderLoading(container, { view: 'list', count: 2 });
  assert.equal(container.dataset.view, 'list');
  assert.equal((container.innerHTML.match(/site-search-skeleton/g) || []).length, 2);
});

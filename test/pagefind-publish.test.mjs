import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changedPathsSince,
  filterApplicableConfigs,
  isConfigApplicable,
  outputDirFromConfig,
} from '../scripts/pagefind-publish.mjs';
import { appendSecretId } from '../scripts/setup-site-token.mjs';

const configs = [
  {
    name: 'machines',
    bundle: '/pagefind-machines/pagefind.js',
    paths: '/machines, /retrofits',
    'exclude-paths': '/machines/archive',
  },
  {
    name: 'blog',
    bundle: '/pagefind-blog/pagefind.js',
    paths: '/blog',
  },
  {
    name: 'site',
    bundle: '/pagefind/pagefind.js',
    'exclude-paths': '/fragments, /tools',
  },
];

test('filterApplicableConfigs matches only configs whose path rules cover the published page', () => {
  const matched = filterApplicableConfigs(configs, ['/machines/cnc-control-retrofit']);
  assert.deepEqual(matched.map((c) => c.name), ['machines', 'site']);
});

test('exclude-paths prevents a config from rebuilding when an excluded page publishes', () => {
  assert.equal(isConfigApplicable(configs[0], ['/machines/archive/old-mill']), false);
  assert.equal(isConfigApplicable(configs[2], ['/fragments/router-promo']), false);
  const matched = filterApplicableConfigs(configs, ['/fragments/router-promo']);
  assert.deepEqual(matched.map((c) => c.name), []);
});

test('empty changedPaths rebuilds all enabled configs', () => {
  const matched = filterApplicableConfigs(configs, []);
  assert.equal(matched.length, 3);
});

test('outputDirFromConfig derives bundle directory cleanly', () => {
  assert.equal(outputDirFromConfig({ bundle: '/pagefind-machines/pagefind.js' }), 'pagefind-machines');
  assert.equal(outputDirFromConfig({}), 'pagefind');
});

test('changedPathsSince filters only entries newer than last index timestamp', () => {
  const entries = [
    { path: '/old', lastModified: '2026-12-01T00:00:00Z' },
    { path: '/new-iso', lastModified: '2026-12-11T10:00:00Z' },
    { path: '/new-epoch', lastModified: 1797020000 },
  ];
  const since = Math.floor(Date.parse('2026-12-10T00:00:00Z') / 1000);
  assert.deepEqual(changedPathsSince(entries, since), ['/new-iso', '/new-epoch']);
});

test('appendSecretId appends id once without dropping existing access rules', () => {
  const first = appendSecretId({ allow: ['*@adobe.com'], secretId: ['a'] }, 'b');
  assert.deepEqual(first, { allow: ['*@adobe.com'], secretId: ['a', 'b'] });
  const dup = appendSecretId(first, 'b');
  assert.deepEqual(dup.secretId, ['a', 'b']);
});

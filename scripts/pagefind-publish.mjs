#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

function list(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
}

function normalizePrefix(value) {
  const clean = String(value || '').trim().replace(/\/+$/, '');
  if (!clean) return '/';
  return clean.startsWith('/') ? clean : `/${clean}`;
}

function normalizePath(urlOrPath) {
  let pathname = String(urlOrPath || '/');
  try {
    pathname = new URL(pathname, 'https://search.invalid').pathname;
  } catch { /* use raw */ }
  return pathname.replace(/\/+$/, '') || '/';
}

export function matchesPathRules(urlOrPath, include = [], exclude = []) {
  const includeRules = list(include).map(normalizePrefix);
  const excludeRules = list(exclude).map(normalizePrefix);
  if (!includeRules.length && !excludeRules.length) return true;
  const normalized = normalizePath(urlOrPath);
  const isMatch = (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`);
  if (excludeRules.some(isMatch)) return false;
  if (!includeRules.length) return true;
  return includeRules.some(isMatch);
}

export function isConfigApplicable(config, changedPaths = []) {
  const paths = list(changedPaths);
  if (!paths.length) return true;
  if (config?.enabled === false || config?.['pagefind-enabled'] === false) return false;
  const include = config?.paths || config?.include || '';
  const exclude = config?.['exclude-paths'] || config?.exclude || '';
  return paths.some((p) => matchesPathRules(p, include, exclude));
}

export function filterApplicableConfigs(configs, changedPaths = []) {
  return (Array.isArray(configs) ? configs : []).filter(
    (config) => isConfigApplicable(config, changedPaths),
  );
}

export function outputDirFromConfig(config = {}) {
  if (config.output) return String(config.output).replace(/^\/+|\/+$/g, '');
  const bundle = String(config.bundle || '/pagefind/pagefind.js').trim();
  const dir = bundle.replace(/^\/+/, '').replace(/\/[^/]+$/, '');
  return dir || 'pagefind';
}

function toEpochSec(value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return value > 1e12 ? Math.floor(value / 1000) : value;
  const num = Number(value);
  if (!Number.isNaN(num) && num > 0) return num > 1e12 ? Math.floor(num / 1000) : num;
  const ms = Date.parse(String(value));
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000);
}

export function changedPathsSince(entries, sinceEpochSec = 0) {
  if (!sinceEpochSec) return entries.map((e) => e.path).filter(Boolean);
  return [...new Set(
    entries
      .filter((e) => toEpochSec(e.lastModified) > sinceEpochSec)
      .map((e) => normalizePath(e.path)),
  )];
}

function getLastIndexTimestamp() {
  try {
    const out = execFileSync(
      'git',
      ['log', '-1', '--format=%ct', '--', 'pagefind*'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    return Number(out) || 0;
  } catch {
    return 0;
  }
}

async function fetchSiteChanges(site, sinceEpochSec) {
  const token = process.env.PAGEFIND_SITE_TOKEN;
  const headers = token
    ? { authorization: `Bearer ${token}`, 'x-auth-token': token }
    : undefined;
  const entries = [];

  try {
    const sm = await fetch(new URL('/sitemap.xml', site), { headers });
    if (sm.ok) {
      const xml = await sm.text();
      [...xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)].forEach((m) => {
        const loc = m[1].match(/<loc>\s*([^<]+?)\s*<\/loc>/i)?.[1];
        const lastmod = m[1].match(/<lastmod>\s*([^<]+?)\s*<\/lastmod>/i)?.[1];
        if (loc && lastmod) {
          entries.push({ path: new URL(loc, site).pathname, lastModified: lastmod });
        }
      });
    }
  } catch { /* optional */ }

  try {
    const idx = await fetch(new URL('/query-index.json?limit=500', site), { headers });
    if (idx.ok) {
      const json = await idx.json();
      (json?.data || []).forEach((row) => {
        if (row.path && row.lastModified) {
          entries.push({ path: row.path, lastModified: row.lastModified });
        }
      });
    }
  } catch { /* optional */ }

  if (!entries.length) return null;
  return changedPathsSince(entries, sinceEpochSec);
}

export async function loadSearchConfigs({ configFile = 'search-configs.json', site = '' } = {}) {
  try {
    const raw = await readFile(resolve(configFile), 'utf8');
    const parsed = JSON.parse(raw);
    const rows = Array.isArray(parsed) ? parsed : parsed?.data || parsed?.configs || [];
    if (rows.length) return rows;
  } catch { /* fall back to remote or default */ }

  if (site) {
    try {
      const headers = process.env.PAGEFIND_SITE_TOKEN
        ? { authorization: `Bearer ${process.env.PAGEFIND_SITE_TOKEN}` }
        : undefined;
      const resp = await fetch(new URL(`/${configFile.replace(/^\/+/, '')}`, site), { headers });
      if (resp.ok) {
        const parsed = await resp.json();
        const rows = Array.isArray(parsed) ? parsed : parsed?.data || parsed?.configs || [];
        if (rows.length) return rows;
      }
    } catch { /* fall back to default */ }
  }

  return [{
    name: 'default',
    bundle: '/pagefind/pagefind.js',
    output: 'pagefind',
    paths: '',
    'exclude-paths': '',
  }];
}

function runIndexBuild(args) {
  return new Promise((resolvePromise, reject) => {
    const script = new URL('./pagefind-source.mjs', import.meta.url).pathname;
    const child = spawn(process.execPath, [script, ...args], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0
      ? resolvePromise()
      : reject(new Error(`pagefind-source exited with ${code}`))));
  });
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith('--')) {
      pairs.push([value.slice(2), all[index + 1]?.startsWith('--') ? 'true' : all[index + 1]]);
    }
    return pairs;
  }, []));

  const site = args.site || process.env.SITE_URL;
  if (!site) throw new Error('--site or SITE_URL is required');

  const force = args.force === 'true' || process.env.FORCE_REBUILD === 'true';
  let changedPaths = list(args.paths || args.path || process.env.CHANGED_PATHS || '');

  if (!force && !changedPaths.length) {
    const since = getLastIndexTimestamp();
    if (since > 0) {
      const detected = await fetchSiteChanges(site, since);
      if (detected && !detected.length) {
        console.log(JSON.stringify({
          site,
          since,
          rebuilt: [],
          skipped: true,
          reason: 'No pages modified since last index commit',
        }));
        return;
      }
      if (detected?.length) changedPaths = detected;
    }
  }

  const configs = await loadSearchConfigs({
    configFile: args.configs || 'search-configs.json',
    site,
  });
  const applicable = filterApplicableConfigs(configs, changedPaths);

  if (!applicable.length) {
    console.log(JSON.stringify({
      site,
      changedPaths,
      rebuilt: [],
      skipped: configs.length,
      reason: 'No search configs apply to changed paths',
    }));
    return;
  }

  const rebuilt = [];
  // Sequential rebuilds avoid competing Playwright/Pagefind crawls against the same site.
  await applicable.reduce(async (prev, config) => {
    await prev;
    const output = outputDirFromConfig(config);
    const buildArgs = ['--site', site, '--output', output];
    if (config['title-suffix']) buildArgs.push('--title-suffix', config['title-suffix']);
    await runIndexBuild(buildArgs);
    rebuilt.push({ name: config.name || output, output });
  }, Promise.resolve());

  console.log(JSON.stringify({ site, changedPaths, rebuilt }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

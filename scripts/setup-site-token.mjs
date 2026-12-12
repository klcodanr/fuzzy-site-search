#!/usr/bin/env node
import { execFileSync } from 'node:child_process';

export function appendSecretId(existing = {}, id = '') {
  const current = Array.isArray(existing?.secretId) ? existing.secretId : [];
  return {
    ...existing,
    secretId: id && !current.includes(id) ? [...current, id] : current,
  };
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  if (!response.ok) throw new Error(`${response.status} ${url}: ${text}`);
  return text ? JSON.parse(text) : {};
}

async function attachSecretId(baseUrl, tier, id, headers) {
  const url = `${baseUrl}/access/${tier}.json`;
  let existing = {};
  try {
    existing = await requestJson(url, { headers });
  } catch (error) {
    if (!/^404\b/.test(error.message)) throw error;
  }
  const updated = appendSecretId(existing, id);
  await requestJson(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(updated),
  });
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith('--')) {
      pairs.push([value.slice(2), all[index + 1]?.startsWith('--') ? 'true' : all[index + 1]]);
    }
    return pairs;
  }, []));

  const org = args.org;
  const site = args.site;
  const repo = args.repo || (org && site ? `${org}/${site}` : '');
  const token = process.env.AEM_AUTH_TOKEN;

  if (!org || !site) throw new Error('--org and --site are required');
  if (!token) throw new Error('AEM_AUTH_TOKEN env var is required (never pass on CLI)');

  const baseUrl = `https://admin.hlx.page/config/${org}/sites/${site}`;
  const headers = { 'x-auth-token': token, 'content-type': 'application/json' };

  const { id, value } = await requestJson(`${baseUrl}/secrets.json`, {
    method: 'POST',
    headers,
  });
  if (!id || !value) throw new Error('secrets.json did not return id and value');

  await attachSecretId(baseUrl, 'preview', id, headers);
  if (args.live === 'true') {
    await attachSecretId(baseUrl, 'live', id, headers);
  }

  execFileSync('gh', ['secret', 'set', 'PAGEFIND_SITE_TOKEN', '--repo', repo], {
    input: value,
    stdio: ['pipe', 'inherit', 'inherit'],
  });

  // eslint-disable-next-line no-console
  console.log(JSON.stringify({
    org,
    site,
    repo,
    secretId: id,
    githubSecret: 'PAGEFIND_SITE_TOKEN',
  }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    // eslint-disable-next-line no-console
    console.error(error.message);
    process.exitCode = 1;
  });
}

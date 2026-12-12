#!/usr/bin/env node
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

export function resolvePublishedUrl(input) {
  const url = new URL(input);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !isLocal) throw new Error('Published site must use HTTPS');
  url.pathname = '/';
  url.search = '';
  url.hash = '';
  const { origin } = url;
  return { origin, sitemapUrl: `${origin}/sitemap.xml` };
}

export function pageUrlsFromSitemap(xml, origin) {
  const { host } = new URL(origin);
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)]
    .map((match) => new URL(match[1].replaceAll('&amp;', '&'), origin))
    .filter((url) => url.host === host && !/\.(?:pdf|json|css|js|png|jpe?g|gif|webp|svg)$/i.test(url.pathname))
    .map((url) => url.href);
}

async function get(url) {
  const token = process.env.PAGEFIND_SITE_TOKEN;
  const headers = token
    ? { authorization: `Bearer ${token}`, 'x-auth-token': token }
    : undefined;
  const response = await fetch(url, { redirect: 'follow', headers });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response;
}

const ASSET_EXT = /\.(?:pdf|json|css|js|png|jpe?g|gif|webp|svg|ico|woff2?|xml|txt)$/i;

async function crawlLinksFromRoot(origin, maxPages = 500) {
  const { host } = new URL(origin);
  const visited = new Set();
  const queue = [`${origin}/`];
  while (queue.length && visited.size < maxPages) {
    const url = queue.shift();
    if (!visited.has(url)) {
      visited.add(url);
      try {
        // eslint-disable-next-line no-await-in-loop
        const html = await get(url).then((r) => r.text());
        [...html.matchAll(/href=["']([^"'#]+)["']/gi)].forEach((m) => {
          try {
            const u = new URL(m[1], url);
            u.hash = '';
            u.search = '';
            if (u.host === host && !ASSET_EXT.test(u.pathname) && !visited.has(u.href)) {
              queue.push(u.href);
            }
          } catch { /* ignore invalid href */ }
        });
      } catch { /* skip broken link */ }
    }
  }
  return [...visited];
}

export async function discoverPageUrls(sitemapUrl, origin) {
  const pageUrls = [];
  const visited = new Set();
  const queued = [sitemapUrl];
  while (queued.length) {
    const url = queued.shift();
    if (!visited.has(url)) {
      visited.add(url);
      try {
        // eslint-disable-next-line no-await-in-loop
        const xml = await get(url).then((response) => response.text());
        pageUrlsFromSitemap(xml, origin).forEach((candidate) => {
          if (/\.xml$/i.test(new URL(candidate).pathname)) queued.push(candidate);
          else pageUrls.push(candidate);
        });
      } catch (error) {
        if (url === sitemapUrl && /^404\b/.test(error.message)) {
          return crawlLinksFromRoot(origin);
        }
        throw error;
      }
    }
  }
  return [...new Set(pageUrls)];
}

export function prepareHtmlForPagefind(html, { titleSuffix } = {}) {
  let documentTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    .replace(/<[^>]+>/g, '')
    .trim();
  if (documentTitle && titleSuffix) {
    documentTitle = documentTitle.replace(new RegExp(`\\s*[|–—-]\\s*${titleSuffix}.*$`, 'i'), '').trim();
  }
  let prepared = html
    .replace(/<h1\s+hidden>[\s\S]*?<\/h1>/gi, '')
    .replace(/<main\b(?![^>]*data-pagefind-body)/i, '<main data-pagefind-body')
    .replace(
      /<([a-z][\w-]*)\b([^>]*\b(?:class|id)=["'][^"']*(?:cookie|consent|onetrust|cmplz|gdpr)[^"']*["'][^>]*)>/gi,
      (match, tag, attrs) => (/data-pagefind-ignore/i.test(attrs) ? match : `<${tag} data-pagefind-ignore${attrs}>`),
    );
  if (documentTitle) {
    prepared = prepared.replace(
      /<head([^>]*)>/i,
      `<head$1><meta data-pagefind-meta="title" content="${documentTitle.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`,
    );
  }
  return prepared;
}

async function fetchPages(urls, concurrency, titleSuffix) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, async () => {
    while (next < urls.length) {
      const url = urls[next];
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      const response = await get(url);
      // eslint-disable-next-line no-await-in-loop
      const html = await response.text();
      results.push({ url, content: prepareHtmlForPagefind(html, { titleSuffix }) });
    }
  }));
  return results;
}

function filePath(root, pageUrl) {
  const pathname = new URL(pageUrl).pathname.replace(/^\/+/, '') || 'index';
  return resolve(root, pathname.endsWith('/') ? `${pathname}index.html` : `${pathname}.html`);
}

async function writePages(root, pages) {
  await Promise.all(pages.map(async (page) => {
    const path = filePath(root, page.url);
    await mkdir(resolve(path, '..'), { recursive: true });
    await writeFile(path, page.content);
  }));
}

function runPagefind(siteRoot, output) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('npx', ['--yes', 'pagefind', '--site', siteRoot, '--output-path', output], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`Pagefind exited ${code}`))));
  });
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]?.startsWith('--') ? true : all[index + 1]]);
    return pairs;
  }, []));
  if (!args.site) throw new Error('--site https://published-site.aem.live is required');
  const work = resolve(args.work || '.pagefind-publish');
  const siteRoot = resolve(work, 'site');
  const output = resolve(args.output || 'pagefind');
  const published = resolvePublishedUrl(args.site);
  const urls = await discoverPageUrls(published.sitemapUrl, published.origin);
  const pages = await fetchPages(urls, Number(args.concurrency) || 8, args['title-suffix']);
  await writePages(siteRoot, pages);
  await runPagefind(siteRoot, output);
  await rm(work, { recursive: true, force: true });
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ origin: published.origin, pages: pages.length, output }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    // eslint-disable-next-line no-console
    console.error(error.message);
    process.exitCode = 1;
  });
}

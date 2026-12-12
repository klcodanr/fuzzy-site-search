/*
 * Header search add-on.
 *
 * Adds a search entry point to the site header with two modes:
 * - link:    navigates straight to the search page (e.g. /search).
 * - overlay: opens a dialog, fetches the search page, and runs its search
 *            block (config rows and all) inside the overlay.
 *
 * Both modes lazy-load: nothing is fetched or imported until the user
 * interacts, so there is no CWV impact on pages without search usage.
 *
 * Configure via (in priority order): block config rows on the header block,
 * window.headerSearchConfig, or defaults.
 */

const DEFAULTS = {
  page: '/search',
  mode: 'overlay',
  label: 'Search',
  block: '',
};

function resolveConfig(preset = {}) {
  return { ...DEFAULTS, ...(window.headerSearchConfig || {}), ...preset };
}

const SEARCH_ICON = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>';

/**
 * Finds the search block inside a fetched search page document.
 * Prefers an explicit selector; otherwise the first element in <main> whose
 * class looks like a block name (kebab-case) and has a matching module.
 * @param {Document} doc parsed search page
 * @param {string} blockSelector explicit selector, e.g. ".site-search"
 * @returns {Element|null}
 */
export function findSearchBlock(doc, blockSelector = '') {
  if (blockSelector) {
    const el = doc.querySelector(blockSelector);
    if (el) return el;
  }
  const main = doc.querySelector('main') || doc.body;
  if (!main) return null;
  const candidates = [...main.querySelectorAll('[class]')].filter((el) => [...el.classList]
    .some((cls) => /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(cls)
      && !cls.startsWith('section-') && cls !== 'metadata'));
  return candidates[0] || null;
}

/**
 * Block-name candidates from an element's classes, most specific first.
 * @param {Element} el block element
 * @returns {string[]}
 */
export function blockCandidates(el) {
  return [...el.classList]
    .filter((cls) => /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(cls))
    .sort((a, b) => b.length - a.length);
}

async function loadBlockCss(name) {
  const { loadCSS } = await import('../../scripts/aem.js');
  await loadCSS(`${window.hlx.codeBasePath}/blocks/${name}/${name}.css`);
}

async function mountSearchBlock(container, doc, blockSelector) {
  const el = findSearchBlock(doc, blockSelector);
  if (!el) throw new Error('No search block found on the search page');
  const clone = el.cloneNode(true);
  clone.hidden = true;
  container.append(clone);

  let lastError;
  const tryModule = async (names) => {
    if (!names.length) throw lastError || new Error('No matching block module found');
    const [name, ...rest] = names;
    try {
      await loadBlockCss(name);
      const mod = await import(`../../blocks/${name}/${name}.js`);
      const decorate = mod.decorate || mod.default;
      if (typeof decorate === 'function') {
        await decorate(clone);
        clone.hidden = false;
        container.querySelector('.header-search-loading')?.remove();
        return;
      }
    } catch (error) {
      lastError = error;
    }
    await tryModule(rest);
  };
  await tryModule(blockCandidates(clone));
}

function createOverlay(config) {
  const overlay = document.createElement('div');
  overlay.className = 'header-search-overlay';
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="header-search-backdrop"></div>
    <div class="header-search-dialog" role="dialog" aria-modal="true" aria-label="${config.label}">
      <button type="button" class="header-search-close" aria-label="Close ${config.label}">&times;</button>
      <div class="header-search-content"></div>
    </div>`;
  document.body.append(overlay);

  const content = overlay.querySelector('.header-search-content');
  let previousFocus = null;
  let loading = false;

  const close = () => {
    overlay.hidden = true;
    document.body.style.overflowY = '';
    previousFocus?.focus?.();
  };

  const open = async () => {
    if (!overlay.hidden) return;
    previousFocus = document.activeElement;
    overlay.hidden = false;
    document.body.style.overflowY = 'hidden';
    overlay.querySelector('.header-search-close').focus();
    if (loading || content.childElementCount) return;
    loading = true;
    content.innerHTML = '<p class="header-search-loading" role="status">Loading search…</p>';
    try {
      const resp = await fetch(config.page);
      if (!resp.ok) throw new Error(`Search page returned ${resp.status}`);
      const doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
      await mountSearchBlock(content, doc, config.block);
    } catch (error) {
      content.innerHTML = `<p class="header-search-error" role="alert">Search could not be loaded.
        <a href="${config.page}">Open the search page</a>.</p>`;
    } finally {
      loading = false;
    }
  };

  overlay.querySelector('.header-search-backdrop').addEventListener('click', close);
  overlay.querySelector('.header-search-close').addEventListener('click', close);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !overlay.hidden) close();
  });

  return { open, close };
}

/**
 * Wires the header search entry point into the nav.
 * @param {HTMLElement} nav the header nav element
 * @param {Object} preset config rows captured from the header block
 */
export async function initHeaderSearch(nav, preset = {}) {
  const config = resolveConfig(preset);
  const { loadCSS } = await import('../../scripts/aem.js');
  await loadCSS(`${window.hlx.codeBasePath}/blocks/header-search/header-search.css`);
  const target = nav.querySelector('.nav-tools') || nav.querySelector('.nav-bar') || nav;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'nav-search';
  button.setAttribute('aria-label', config.label);
  button.innerHTML = `${SEARCH_ICON}<span class="nav-search-label">${config.label}</span>`;

  let overlay = null;
  if (config.mode === 'link') {
    button.addEventListener('click', () => { window.location.href = config.page; });
  } else {
    button.addEventListener('click', async () => {
      overlay = overlay || createOverlay(config);
      await overlay.open();
    });
    // Keyboard shortcut: Cmd/Ctrl+K or "/" opens search from anywhere.
    document.addEventListener('keydown', (event) => {
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if (typing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        overlay = overlay || createOverlay(config);
        overlay.open();
      } else if (event.key === '/' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        overlay = overlay || createOverlay(config);
        overlay.open();
      }
    });
  }

  target.prepend(button);
  return config;
}

export default initHeaderSearch;

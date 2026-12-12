import {
  createOptimizedPicture,
  decorateIcons,
} from '../../scripts/aem.js';
import { fetchPlaceholders } from '../../scripts/placeholders.js';
import {
  addonSuggestions, applyResultAddons, loadAddons, renderAddons,
} from './addons.js';

const searchParams = new URLSearchParams(window.location.search);

/**
 * Choose the heading level for search results based on the preceding page content.
 * @param {Element} el Search block element
 * @returns {string} Heading element name
 */
function findNextHeading(el) {
  let preceedingEl = el.parentElement.previousElement || el.parentElement.parentElement;
  let h = 'H2';
  while (preceedingEl) {
    const lastHeading = [...preceedingEl.querySelectorAll('h1, h2, h3, h4, h5, h6')].pop();
    if (lastHeading) {
      const level = parseInt(lastHeading.nodeName[1], 10);
      h = level < 6 ? `H${level + 1}` : 'H6';
      preceedingEl = false;
    } else {
      preceedingEl = preceedingEl.previousElement || preceedingEl.parentElement;
    }
  }
  return h;
}

/**
 * Wrap matching text in mark elements without treating result text as HTML.
 * @param {string[]} terms Text fragments to highlight
 * @param {Element[]} elements Elements whose text should be highlighted
 * @returns {void}
 */
function highlightTextElements(terms, elements) {
  elements.forEach((element) => {
    if (!element || !element.textContent) return;

    const matches = [];
    const { textContent } = element;
    terms.forEach((term) => {
      let start = 0;
      let offset = textContent.toLowerCase().indexOf(term.toLowerCase(), start);
      while (offset >= 0) {
        matches.push({ offset, term: textContent.substring(offset, offset + term.length) });
        start = offset + term.length;
        offset = textContent.toLowerCase().indexOf(term.toLowerCase(), start);
      }
    });

    if (!matches.length) {
      return;
    }

    matches.sort((a, b) => a.offset - b.offset);
    let currentIndex = 0;
    const fragment = matches.reduce((acc, { offset, term }) => {
      if (offset < currentIndex) return acc;
      const textBefore = textContent.substring(currentIndex, offset);
      if (textBefore) {
        acc.appendChild(document.createTextNode(textBefore));
      }
      const markedTerm = document.createElement('mark');
      markedTerm.textContent = term;
      acc.appendChild(markedTerm);
      currentIndex = offset + term.length;
      return acc;
    }, document.createDocumentFragment());
    const textAfter = textContent.substring(currentIndex);
    if (textAfter) {
      fragment.appendChild(document.createTextNode(textAfter));
    }
    element.innerHTML = '';
    element.appendChild(fragment);
  });
}

/**
 * Render one search result and highlight its matched title and description tokens.
 * @param {object} result Search document
 * @param {Array<{field: string, text: string}>} matches Matches for this result
 * @param {string} titleTag Heading element name for the result title
 * @returns {HTMLLIElement} Rendered result item
 */
function renderResult(result, matches, titleTag) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = result.path;
  if (result.image) {
    const wrapper = document.createElement('div');
    wrapper.className = 'search-result-image';
    const pic = createOptimizedPicture(result.image, '', false, [{ width: '375' }]);
    wrapper.append(pic);
    a.append(wrapper);
  }
  if (result.title) {
    const title = document.createElement(titleTag);
    title.className = 'search-result-title';
    const link = document.createElement('a');
    link.href = result.path;
    link.textContent = result.title;
    const titleMatches = matches
      .filter((match) => match.field === 'title')
      .map((match) => match.text);
    highlightTextElements(titleMatches, [link]);
    title.append(link);
    a.append(title);
  }
  if (result.description) {
    const description = document.createElement('p');
    description.textContent = result.description;
    const descriptionMatches = matches
      .filter((match) => match.field === 'description')
      .map((match) => match.text);
    highlightTextElements(descriptionMatches, [description]);
    a.append(description);
  }
  li.append(a);
  return li;
}

/**
 * Remove existing result items and the no-results state.
 * @param {Element} block Search block element
 * @returns {void}
 */
function clearSearchResults(block) {
  const searchResults = block.querySelector('.search-results');
  searchResults.innerHTML = '';
  searchResults.classList.remove('no-results');
}

/**
 * Render a localized message when the search service cannot answer the query.
 * @param {Element} block Search block element
 * @param {object} config Search block configuration
 * @returns {void}
 */
function renderSearchError(block, config) {
  clearSearchResults(block);
  const searchResults = block.querySelector('.search-results');
  const message = document.createElement('li');
  message.textContent = config.placeholders.searchError || 'Search is unavailable. Please try again later.';
  searchResults.classList.add('no-results');
  searchResults.append(message);
}

/**
 * Clear visible results and remove the query parameter from the page URL.
 * @param {Element} block Search block element
 * @returns {void}
 */
function clearSearch(block) {
  clearSearchResults(block);
  if (window.history.replaceState) {
    const url = new URL(window.location.href);
    searchParams.delete('q');
    url.search = searchParams.toString();
    window.history.replaceState({}, '', url.toString());
  }
}

/**
 * Render result data or the localized empty state.
 * @param {Element} block Search block element
 * @param {{placeholders: object}} config Search block configuration
 * @param {Array<{document: object, matches: Array}>} filteredData Search results
 * @param {boolean} [complete=true] Whether all source pages have been indexed
 * @param {boolean} [incomplete=false] Whether loading stopped before all rows arrived
 * @returns {void}
 */
async function renderResults(block, config, filteredData, complete = true, incomplete = false) {
  const { requestId } = config;
  const augmented = await applyResultAddons(config.query || '', filteredData, config.addons, { config, block });
  if (requestId !== config.requestId) return;

  clearSearchResults(block);
  const searchResults = block.querySelector('.search-results');
  const headingTag = searchResults.dataset.h;

  await renderAddons(config.query || '', searchResults, config.addons, { config, block, results: augmented });
  if (requestId !== config.requestId) return;

  if (augmented.length || searchResults.children.length) {
    searchResults.classList.remove('no-results');
    if (typeof config.ui?.renderResults === 'function') {
      config.ui.renderResults(searchResults, augmented, {
        config, block, headingTag, complete, incomplete,
      });
    } else {
      const renderItem = config.ui?.renderResult || renderResult;
      augmented.forEach(({ document: result, matches }) => {
        const li = renderItem(result, matches, headingTag);
        searchResults.append(li);
      });
    }
    if (!complete || incomplete) {
      const status = document.createElement('li');
      status.textContent = incomplete
        ? config.placeholders.searchIncomplete || 'Some results may be missing.'
        : config.placeholders.searchLoadingMore || 'Loading more results…';
      searchResults.append(status);
    }
  } else {
    const noResultsMessage = document.createElement('li');
    searchResults.classList.add('no-results');
    if (incomplete) {
      noResultsMessage.textContent = config.placeholders.searchLoadError || 'Could not load all search results.';
    } else if (complete) {
      noResultsMessage.textContent = config.placeholders.searchNoResults || 'No results found.';
    } else {
      noResultsMessage.textContent = config.placeholders.searchLoading || 'Searching…';
    }
    searchResults.append(noResultsMessage);
  }
}

/**
 * Queue a query in the search worker and ignore stale responses.
 * @param {Event} e Input event
 * @param {Element} block Search block element
 * @param {object} config Search block configuration
 * @returns {void}
 */
function handleSearch(e, block, config) {
  const searchValue = e.target.value;
  config.query = searchValue;
  config.requestId += 1;
  const { requestId } = config;
  const resultsEl = block.querySelector('.search-results');
  if (searchValue.trim().length >= 3 && typeof config.ui?.renderLoading === 'function' && resultsEl) {
    config.ui.renderLoading(resultsEl, { query: searchValue, view: config.renderer || 'card' });
  }

  searchParams.set('q', searchValue);
  if (window.history.replaceState) {
    const url = new URL(window.location.href);
    url.search = searchParams.toString();
    window.history.replaceState({}, '', url.toString());
  }

  if (searchValue.length < 3) {
    clearSearch(block);
    return;
  }

  if (config.worker) {
    config.worker.postMessage({ type: 'search', query: searchValue, requestId });
  } else {
    renderSearchError(block, config);
  }
}

/**
 * Create the accessible list that contains search results.
 * @param {Element} block Search block element
 * @returns {HTMLUListElement} Results container
 */
function searchResultsContainer(block) {
  const results = document.createElement('ul');
  results.className = 'search-results';
  results.dataset.h = findNextHeading(block);

  // add ARIA live region for screen reader announcements
  results.setAttribute('role', 'status');
  results.setAttribute('aria-live', 'polite');
  results.setAttribute('aria-atomic', true);

  return results;
}

/**
 * Start loading and building the search index in a worker on first interaction.
 * @param {Element} block Search block element
 * @param {object} config Search block configuration
 * @returns {void}
 */
function startSearchWorker(block, config) {
  if (config.worker) return;

  try {
    const worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
    config.worker = worker;
    worker.addEventListener('message', async ({ data }) => {
      if (data.type === 'results' && data.requestId === config.requestId) {
        await renderResults(block, config, data.results, data.complete, data.incomplete);
      } else if (data.type === 'error') {
        // eslint-disable-next-line no-console
        console.error('Unable to build or query the search index.', data.message);
        if (data.requestId === config.requestId) {
          if (data.fatal) renderSearchError(block, config);
          else renderResults(block, config, data.results || [], true, true);
        }
      }
    });
    worker.addEventListener('error', (error) => {
      // eslint-disable-next-line no-console
      console.error('Search worker failed.', error);
      config.worker = null;
      if (config.requestId) renderSearchError(block, config);
    });
    worker.postMessage({
      type: 'init',
      source: config.source,
      locale: config.locale,
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Unable to start the search worker.', error);
    config.worker = null;
  }
}

/**
 * Create the search input and connect its search and clear handlers.
 * @param {Element} block Search block element
 * @param {object} config Search block configuration
 * @returns {HTMLInputElement} Search input
 */
function searchInput(block, config) {
  const input = document.createElement('input');
  input.setAttribute('type', 'search');
  input.className = 'search-input';

  const searchPlaceholder = config.placeholders.searchPlaceholder || 'Search...';
  input.placeholder = searchPlaceholder;
  input.setAttribute('aria-label', searchPlaceholder);
  if (config.addons.some((addon) => addon.suggest)) {
    const list = document.createElement('datalist');
    list.id = `site-search-suggestions-${config.instanceId}`;
    list.className = 'search-suggestions';
    input.setAttribute('list', list.id);
    input.addEventListener('input', async () => {
      const query = input.value;
      config.suggestionRequestId = (config.suggestionRequestId || 0) + 1;
      const requestId = config.suggestionRequestId;
      const values = query.length >= 2
        ? await addonSuggestions(query, config.addons, { config, block })
        : [];
      if (requestId !== config.suggestionRequestId || query !== input.value) return;
      list.replaceChildren(...values.map(({ suggestion }) => {
        const option = document.createElement('option');
        option.value = suggestion;
        return option;
      }));
    });
    block.append(list);
  }

  input.addEventListener('focus', () => startSearchWorker(block, config));
  input.addEventListener('pointerdown', () => startSearchWorker(block, config));
  input.addEventListener('input', (e) => {
    startSearchWorker(block, config);
    handleSearch(e, block, config);
  });

  input.addEventListener('keyup', (e) => {
    if (e.code === 'Escape') {
      clearSearch(block);
    }
  });

  return input;
}

/**
 * Create the decorative search icon element.
 * @returns {HTMLSpanElement} Search icon
 */
function searchIcon() {
  const icon = document.createElement('span');
  icon.classList.add('icon', 'icon-search');
  return icon;
}

/**
 * Create the search input wrapper.
 * @param {Element} block Search block element
 * @param {object} config Search block configuration
 * @returns {HTMLDivElement} Search box
 */
function searchBox(block, config) {
  const box = document.createElement('div');
  box.classList.add('search-box');
  box.append(
    searchIcon(),
    searchInput(block, config),
  );

  return box;
}

/**
 * Decorate the authored search block and initialize its search service.
 * @param {Element} block Authored search block
 * @returns {Promise<void>}
 */
export default async function decorate(block, hooks = {}) {
  const sourceRow = [...block.children].find((row) => (
    row.firstElementChild?.textContent.trim().toLowerCase() !== 'search configuration'
    && row.querySelector('a[href]')
  ));
  const sourceLink = sourceRow?.querySelector('a[href]');
  const source = sourceLink ? sourceLink.href : '/query-index.json';
  const authoredConfig = {};
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    const first = cells[0]?.textContent.trim().toLowerCase();
    if (first === 'search configuration') {
      cells.slice(1).forEach((cell) => {
        const [key, value] = cell.children;
        if (key && value) {
          authoredConfig[key.textContent.trim().toLowerCase()] = value.textContent.trim();
        }
      });
    } else if (cells.length === 2 && first && first !== 'source') {
      authoredConfig[first] = cells[1].textContent.trim();
    }
  });
  const placeholders = await fetchPlaceholders();
  const locale = document.documentElement.lang || 'en';
  const uiModule = authoredConfig['ui-module']
    ? await import(authoredConfig['ui-module']).catch(() => ({}))
    : {};
  const searchConfig = {
    ...authoredConfig,
    source,
    locale,
    placeholders,
    addons: [],
    ui: { ...uiModule, ...hooks },
    instanceId: Math.random().toString(36).slice(2),
    worker: null,
    requestId: 0,
  };
  searchConfig.addons = await loadAddons(searchConfig);
  block.innerHTML = '';
  if (typeof searchConfig.ui.renderShell === 'function') {
    searchConfig.ui.renderShell(block, searchConfig);
  } else {
    block.append(
      searchBox(block, searchConfig),
      searchResultsContainer(block),
    );
  }

  if (searchParams.get('q')) {
    const input = block.querySelector('input');
    input.value = searchParams.get('q');
    input.dispatchEvent(new Event('input'));
  }

  decorateIcons(block);
}

const ALLOWED_TAGS = new Set([
  'a', 'b', 'br', 'code', 'div', 'em', 'h2', 'h3', 'h4', 'i', 'img', 'li', 'mark', 'p', 'small',
  'span', 'strong', 'sub', 'sup', 'ul',
]);

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

export function isSafeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (raw.startsWith('/') && !raw.startsWith('//')) return true;
  try {
    const parsed = new URL(raw, window.location.href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '');
  const clean = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.cloneNode(true);
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = node.tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      const frag = document.createDocumentFragment();
      [...node.childNodes].forEach((c) => { const n = clean(c); if (n) frag.appendChild(n); });
      return frag;
    }
    const el = document.createElement(tag);
    if (node.hasAttribute('class')) el.setAttribute('class', node.getAttribute('class'));
    if (tag === 'a') {
      const href = node.getAttribute('href');
      if (isSafeUrl(href)) el.setAttribute('href', href);
    }
    if (tag === 'img') {
      const src = node.getAttribute('src');
      if (!isSafeUrl(src)) return null;
      el.setAttribute('src', src);
      el.setAttribute('alt', node.getAttribute('alt') || '');
      if (node.hasAttribute('width')) el.setAttribute('width', node.getAttribute('width'));
      if (node.hasAttribute('height')) el.setAttribute('height', node.getAttribute('height'));
      el.setAttribute('loading', 'lazy');
    }
    [...node.childNodes].forEach((c) => { const n = clean(c); if (n) el.appendChild(n); });
    return el;
  };
  const wrap = document.createElement('div');
  [...template.content.childNodes].forEach((c) => {
    const n = clean(c);
    if (n) wrap.appendChild(n);
  });
  return wrap.innerHTML;
}

export function highlight(value, terms = []) {
  const text = String(value || '');
  if (/<mark>/i.test(text)) {
    return text.split(/(<mark>|<\/mark>)/gi)
      .map((part) => (/^<\/?mark>$/i.test(part) ? part.toLowerCase() : escapeHtml(part)))
      .join('');
  }
  const unique = [...new Set(terms.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!unique.length) return escapeHtml(text);
  const pattern = new RegExp(`(${unique.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu');
  return text.split(pattern).map((part, i) => (i % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part))).join('');
}

export function resolveHeadingTag(container) {
  const previous = [...document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6')]
    .filter((h) => !container.contains(h))
    .at(-1);
  const level = previous ? Math.min(6, Number(previous.tagName.slice(1)) + 1) : 2;
  return `h${level}`;
}

export function renderShell(block, {
  initialView = 'card',
  showViewToggle = true,
  label = 'Search',
  placeholder = 'What are you looking for?',
  buttonText = 'Search',
} = {}) {
  const toggleMarkup = showViewToggle ? `
    <div class="site-search-view-toggle" role="group" aria-label="Results view">
      <button type="button" data-view="card" aria-pressed="${initialView === 'card'}">Cards</button>
      <button type="button" data-view="list" aria-pressed="${initialView === 'list'}">List</button>
    </div>` : '';

  block.innerHTML = `
    <form class="site-search-form" role="search">
      <div class="site-search-combobox">
        <input type="search" name="q" aria-label="${escapeHtml(label)}" placeholder="${escapeHtml(placeholder)}"
          role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="site-search-suggestions" autocomplete="off">
        <div id="site-search-suggestions" class="site-search-suggestions" role="listbox" aria-label="Search suggestions" hidden></div>
      </div>
      <button type="submit">${escapeHtml(buttonText)}</button>
    </form>
    <div class="site-search-toolbar" hidden>
      <p class="site-search-count" aria-live="polite"></p>
      ${toggleMarkup}
    </div>
    <div class="site-search-results" data-view="${escapeHtml(initialView)}"></div>
    <div class="site-search-more" hidden>
      <p class="site-search-more-status"></p>
      <button type="button" class="site-search-more-btn">Load more results</button>
    </div>`;

  return {
    form: block.querySelector('form'),
    input: block.querySelector('input[type="search"]'),
    suggestions: block.querySelector('#site-search-suggestions'),
    toolbar: block.querySelector('.site-search-toolbar'),
    count: block.querySelector('.site-search-count'),
    viewToggle: block.querySelector('.site-search-view-toggle'),
    results: block.querySelector('.site-search-results'),
    more: block.querySelector('.site-search-more'),
    moreStatus: block.querySelector('.site-search-more-status'),
    moreBtn: block.querySelector('.site-search-more-btn'),
  };
}

export function renderLoading(container, { view = 'card', count = 6 } = {}) {
  container.dataset.view = view;
  const items = Array.from({ length: count }, () => (view === 'list'
    ? '<div class="site-search-item site-search-skeleton" aria-hidden="true"><div class="site-search-skel-line is-title"></div><div class="site-search-skel-line"></div></div>'
    : '<div class="site-search-item site-search-skeleton" data-view="card" aria-hidden="true"><div class="site-search-skel-box"></div><div class="site-search-skel-line is-title"></div><div class="site-search-skel-line"></div></div>'));
  container.innerHTML = items.join('');
}

export function renderResults(container, hits, { view = 'card', renderHit } = {}) {
  container.dataset.view = view;
  if (!hits.length) {
    container.innerHTML = '<p>No results found. Try a broader term.</p>';
    return;
  }

  const heading = resolveHeadingTag(container);
  container.innerHTML = hits.map((hit, index) => {
    const doc = hit.document || hit;
    if (typeof renderHit === 'function') {
      const custom = renderHit(doc, {
        view, index, heading, escapeHtml, highlight, sanitizeHtml,
      });
      if (typeof custom === 'string') return custom;
    }
    const titleTerms = (hit.matches || []).filter((m) => m.field === 'title').map(({ text }) => text);
    const descTerms = (hit.matches || []).filter((m) => m.field === 'description').map(({ text }) => text);
    const title = highlight(doc.title || doc.path || '', titleTerms);
    const description = doc.description ? `<p>${highlight(doc.description, descTerms)}</p>` : '';
    const isLogo = /company\.png|logo|placeholder/i.test(doc.image || '');
    const media = doc.image && isSafeUrl(doc.image)
      ? `<div class="site-search-media${isLogo ? ' is-logo' : ''}"><img src="${escapeHtml(doc.image)}" alt="${escapeHtml(doc.imageAlt || '')}" width="640" height="360" loading="${index < 3 ? 'eager' : 'lazy'}" decoding="async"></div>`
      : '';

    return `
      <article class="site-search-item" data-view="${escapeHtml(view)}">
        ${media}
        <div class="site-search-item-body">
          <${heading}><a href="${escapeHtml(doc.path || doc.url || '#')}">${title}</a></${heading}>
          ${description}
        </div>
      </article>`;
  }).join('');
}

export function renderSuggestions(container, items, { query, renderSuggestion } = {}) {
  if (!items.length) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  const hasMultipleGroups = new Set(items.map((item) => item.group || '')).size > 1;
  let lastGroup = null;
  const html = [];

  items.forEach((item, index) => {
    const group = item.group || '';
    const isPromoted = item.source === 'static' || item.source === 'sheet';
    if (group && (hasMultipleGroups || isPromoted) && group !== lastGroup) {
      html.push(`<div class="site-search-suggestion-group" role="presentation">${escapeHtml(group)}</div>`);
      lastGroup = group;
    }

    const optionId = `site-search-option-${index}`;
    const customMarkup = renderSuggestion?.(item, {
      query, index, escapeHtml, highlight, sanitizeHtml,
    });
    if (typeof customMarkup === 'string') {
      html.push(`<div id="${optionId}" class="site-search-suggestion" role="option" aria-selected="false" data-index="${index}" data-source="${escapeHtml(item.source || '')}">${sanitizeHtml(customMarkup)}</div>`);
      return;
    }

    const badge = item.badge
      ? `<span class="site-search-suggestion-badge${isPromoted ? ' is-promoted' : ''}">${escapeHtml(item.badge)}</span>`
      : '';
    const body = item.html
      ? `<div class="site-search-suggestion-custom">${sanitizeHtml(item.html)}</div>`
      : `<div class="site-search-suggestion-main"><span class="site-search-suggestion-title">${highlight(item.title || item.suggestion || '', [query])}</span>${item.subtitle ? `<span class="site-search-suggestion-sub">${escapeHtml(item.subtitle)}</span>` : ''}</div>`;
    html.push(`<div id="${optionId}" class="site-search-suggestion" role="option" aria-selected="false" data-index="${index}" data-source="${escapeHtml(item.source || '')}">${body}${badge}</div>`);
  });

  container.innerHTML = html.join('');
  container.hidden = false;
}

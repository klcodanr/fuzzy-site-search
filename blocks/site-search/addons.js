const EMPTY = Object.freeze({});

/**
 * Load only configured add-ons. Each module may export `suggest`,
 * `transformResults`, or `render` functions. Failures are isolated.
 * @param {object} config Parsed block configuration
 * @returns {Promise<object[]>} Loaded add-ons
 */
export async function loadAddons(config) {
  const modules = String(config.addons || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const addons = await Promise.all(modules.map(async (name) => {
    if (!/^[a-z0-9-]+$/i.test(name)) throw new Error(`Invalid add-on name: ${name}`);
    const module = await import(`./addons/${name}.js`);
    return { name, ...(module.default || module) };
  }));
  return addons;
}

export async function addonSuggestions(query, addons = [], context = EMPTY) {
  const values = (await Promise.all(addons.map(async (addon) => {
    if (!addon.suggest) return [];
    try { return await addon.suggest(query, context); } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Search add-on ${addon.name} failed during suggest.`, error);
      return [];
    }
  }))).flat().filter((item) => item?.suggestion);
  const unique = new Map();
  values.forEach((item) => {
    const key = item.suggestion.toLocaleLowerCase();
    if (!unique.has(key)) unique.set(key, item);
  });
  return [...unique.values()];
}

export async function renderAddons(query, container, addons = [], context = EMPTY) {
  await Promise.all(addons.map(async (addon) => {
    if (!addon.render) return;
    try { await addon.render(query, container, context); } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Search add-on ${addon.name} failed during render.`, error);
    }
  }));
}

export async function applyResultAddons(query, results, addons = [], context = EMPTY) {
  return addons.reduce(async (pending, addon) => {
    const next = await pending;
    if (!addon.transformResults) return next;
    try {
      return await addon.transformResults(query, next, context);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Search add-on ${addon.name} failed during transformResults.`, error);
      return next;
    }
  }, Promise.resolve(results));
}

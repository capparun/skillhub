// Executed in the target profile document. A recommendation is not evidence
// that its Services link belongs to the person whose profile was requested.
export function findProfileServicesLink({expectedProfileUrl = ''} = {}) {
  const visible = node => Boolean(node && node.getClientRects().length);
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const actual = new URL(location.href);
  if (actual.protocol !== 'https:' || actual.hostname !== 'www.linkedin.com' || !/^\/in\/[^/]+\/?$/.test(actual.pathname)) {
    throw new Error('services_profile_not_verified');
  }
  if (expectedProfileUrl) {
    const expected = new URL(expectedProfileUrl, location.href);
    if (expected.protocol !== 'https:' || expected.hostname !== 'www.linkedin.com' ||
        expected.pathname.replace(/\/$/, '') !== actual.pathname.replace(/\/$/, '')) {
      throw new Error('services_profile_mismatch');
    }
  }
  const main = document.querySelector('main');
  if (!main) throw new Error('services_main_not_observed');
  const urls = new Set();
  for (const section of main.querySelectorAll('section')) {
    if (!visible(section) || section.closest('aside')) continue;
    const heading = [...section.querySelectorAll('h2,h3')].find(node =>
      visible(node) && node.closest('section') === section && /^(services|providing services|服务|提供的服务)$/i.test(clean(node.innerText || node.textContent)));
    if (!heading) continue;
    for (const link of section.querySelectorAll('a[href]')) {
      // A nested section may be a recommendation card, not this Services block.
      if (!visible(link) || link.closest('aside') || link.closest('section') !== section) continue;
      try {
        const url = new URL(link.href, location.href);
        if (url.protocol === 'https:' && url.hostname === 'www.linkedin.com' && /^\/services\/page\/[^/]+\/?$/.test(url.pathname)) {
          urls.add(`https://www.linkedin.com${url.pathname.replace(/\/$/, '')}/`);
        }
      } catch { /* Ignore malformed links. */ }
    }
  }
  if (urls.size > 1) throw new Error('services_link_ambiguous');
  return {services_url: [...urls][0] || ''};
}

export function observeServicesPage() {
  return {url:location.href, main_text:(document.querySelector('main')?.innerText || '').slice(0,12000)};
}

function canonicalServicesUrl(value) {
  try {
    const url=new URL(value);
    return url.protocol==='https:' && url.hostname==='www.linkedin.com' && /^\/services\/page\/[^/]+\/?$/.test(url.pathname)
      ? url.pathname.replace(/\/$/,'') : null;
  } catch { return null; }
}

// Preserve the pinned upstream Services reader and its owner-only behavior;
// replace just the unscoped profile link locator.
export function withScopedServicesLink(upstream) {
  if (typeof upstream !== 'function' || !String(upstream).includes('buildFindServicesUrlScript()')) {
    throw new Error('Pinned services locator contract changed');
  }
  return async (page, args) => {
    let discoveredUrl='';
    const scoped = new Proxy(page, {get(target, key) {
      const value = target[key];
      if (key !== 'evaluate') return typeof value === 'function' ? value.bind(target) : value;
      return async (expression, ...params) => {
        if (typeof expression === 'string' && expression.includes('services_url') && expression.includes('querySelectorAll')) {
          if (!expression.includes('/services/page/')) throw new Error('Pinned services locator expression changed');
          const raw=await value.call(target, findProfileServicesLink, {expectedProfileUrl: args['profile-url'] || ''});
          const observed=raw && typeof raw==='object' && 'session' in raw && 'data' in raw ? raw.data : raw;
          discoveredUrl=observed?.services_url || '';
          return raw;
        }
        return value.call(target, expression, ...params);
      };
    }});
    const result=await upstream(scoped, args);
    if (!Array.isArray(result)) return result;
    const expected=canonicalServicesUrl(args['services-url'] || discoveredUrl);
    if (!expected || result.some(row=>canonicalServicesUrl(row?.service_url)!==expected)) {
      throw new Error('services_page_identity_mismatch');
    }
    // Owner-only upstream flows navigate to edit/media pages; do not mislabel
    // those later pages as the public Services page.
    if (process.env.HUNTER_PROFILE_EVIDENCE==='1' && (args['profile-url'] || args['services-url'])) {
      const raw=await page.evaluate(observeServicesPage);
      const observed=raw && typeof raw==='object' && 'session' in raw && 'data' in raw ? raw.data : raw;
      const samePage=canonicalServicesUrl(observed?.url)===expected;
      return result.map(row=>({...row,service_page_evidence:{same_page:samePage,
        page_excerpt:samePage ? String(observed?.main_text || '') : '',coverage:'visible_text_only'}}));
    }
    return result;
  };
}

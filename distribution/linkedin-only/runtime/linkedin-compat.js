import {reconcileRoles} from './packages/hunter-linkedin/lib/experience-delivery.js';
import {canonicalLinkedInProfileUrl} from './packages/hunter-linkedin/lib/profile-url.js';
import {loadSections} from './packages/hunter-linkedin/lib/profile-loading.js';
import {unwrapSection, navigateExperience, stagePage, sectionResult, sectionOutput, observeSection, assertSectionPage, readUndatedExperience, readExperienceCards, reconcileExperienceFrames, mergeExperienceCards, partitionExperienceRows, recoverExperienceLocations} from './packages/hunter-linkedin/lib/section-read.js';
import {observeExperience, assessExperience, readExperienceEmployer, selfEmploymentEvidence, directExperienceEvidence, experienceHeaderEvidence, inferredEmployerEvidence} from './packages/hunter-linkedin/lib/profile-evidence.js';
import {profileContent} from './packages/hunter-linkedin/lib/profile-content.js';
import {verifyProfileReference} from './packages/hunter-linkedin/lib/profile-reference-reader.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cli, getRegistry } from '@jackwener/opencli/registry';
import {withInboxRequestWait} from './packages/hunter-linkedin/lib/inbox-request-wait.js';
import {withScopedServicesLink} from './packages/hunter-linkedin/lib/services-scope.js';

// LinkedIn's 2026 UI scrolls main#workspace, not window. Keep this in our
// pinned runtime so reinstalling OpenCLI does not erase the compatibility fix.
export function scrollContent() {
  const main = document.querySelector('main#workspace');
  const scroller = main && /auto|scroll/.test(getComputedStyle(main).overflowY)
    ? main : document.scrollingElement;
  if (scroller) scroller.scrollTop += Math.max(500, scroller.clientHeight * 0.85);
}

// Bottom stability is a stop condition, not proof that LinkedIn has no more rows.
export function waitForExperienceChange(timeoutMs) {
  const root = document.querySelector('[aria-label="Primary content"],[aria-label="主要内容"],[aria-label="主要內容"]')
    || document.querySelector('main');
  const column = root?.querySelector('[data-testid="lazy-column"],[data-component-type="LazyColumn"][data-testid*="ExperienceDetailsSection"]');
  return new Promise(resolve => {
    if (!root || typeof MutationObserver !== 'function') {
      setTimeout(resolve, timeoutMs);
      return;
    }
    const observer = new MutationObserver(() => finish('changed'));
    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    function finish(reason) {
      clearTimeout(timer);
      observer.disconnect();
      resolve(reason);
    }
    observer.observe(column || root, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['aria-busy', 'role', 'componentkey'],
    });
  });
}

function advanceExperienceScroll(resetRestoredPosition, captureEvidence, useWindowScroll) {
  const workspace = document.querySelector('main#workspace');
  const content = document.querySelector('[aria-label="Primary content"]')
    || document.querySelector('[aria-label="主要内容"],[aria-label="主要內容"]') || document.querySelector('main');
  const column = content?.querySelector('[data-testid="lazy-column"]')
    || content?.querySelector('[data-component-type="LazyColumn"][data-testid*="ExperienceDetailsSection"]');
  let scroller = document.scrollingElement;
  for (let node = (column?.parentElement ? column : content) || workspace; node && node !== document.body; node = node.parentElement) {
    if (node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(node).overflowY)) {
      scroller = node;
      break;
    }
  }
  if (!scroller) return null;
  const text = content?.innerText || '';
  // Virtualized lists can replace the middle while preserving height, length and footer.
  let contentHash = 0;
  for (let i = 0; i < text.length; i++) contentHash = (Math.imul(contentHash, 31) + text.charCodeAt(i)) | 0;
  let paginationControls;
  if (captureEvidence && content) {
    paginationControls = [...content.querySelectorAll('button, a[href], [role="button"]')]
      .filter(element => element.getClientRects().length > 0)
      .map(element => ({
        label: (element.getAttribute('aria-label') || element.innerText || '').trim().slice(0, 120),
        rel: element.getAttribute('rel') || '',
        disabled: element.matches(':disabled,[aria-disabled="true"]'),
      }))
      .filter(control => /(?:^|\s)next(?:\s|$)/i.test(control.rel)
        || /^(?:next(?: page)?|load more(?: experience[s]?)?|show more(?: experience[s]?)?|显示更多|加载更多|下一页)$/i.test(control.label))
      .slice(0, 20);
  }
  // The pagination sentinel exists before the spinner, sometimes for seconds.
  // Lazy rows use display:contents wrappers. Short lists use direct cards.
  const rows = Array.from(column?.children || []);
  const isCard = row => row?.getAttribute?.('componentkey')?.startsWith('entity-collection-item-');
  const card = row => isCard(row) || (row?.hasAttribute?.('data-lazy-mount-id') && isCard(row.firstElementChild));
  const cards = rows.filter(card).length;
  const tail = rows.at(-1);
  const tailCard = card(tail) ? (isCard(tail) ? tail : tail.firstElementChild) : null;
  const tailKey = tailCard?.getAttribute('componentkey') ?? null;
  const listTail = !cards ? 'unknown' : tailCard?.innerText?.trim() ? 'card'
    : !tail.innerText?.trim() ? 'placeholder' : 'unknown';
  const rect = tail?.getBoundingClientRect?.();
  const tailY = rect ? Math.round(rect.top) : null;
  const state = {visibility:document.visibilityState, tail_y:tailY, list_tail: listTail, tail_key:tailKey, lazy_column:!!column, card_count: cards, top: scroller.scrollTop, height: scroller.scrollHeight, viewport: scroller.clientHeight,
    content_hash: contentHash, text_length: text.length, last_text: text.slice(-200),
    ...(captureEvidence ? {text_excerpt: text.slice(0, 6000), pagination_controls: paginationControls ?? []} : {}),
    busy: !!content?.querySelector('[aria-busy="true"],[role="progressbar"]')
      || !!content?.matches?.('[aria-busy="true"]')
      || (scroller !== document.scrollingElement && !!scroller.querySelector?.(':scope > [role="progressbar"],:scope > [aria-busy="true"]'))};
  if (resetRestoredPosition && state.top > 2) {
    scroller.scrollTo({top: 0, behavior: 'instant'});
    return {...state, reset_to_top: true, scroll_written: true};
  }
  if (state.top + state.viewport >= state.height - 2) {
    state.observe_changes = Boolean(content) && typeof MutationObserver === 'function';
    return state;
  }
  // OpenCLI scroll() targets window. Nested lists own their own scroll position.
  if (useWindowScroll && scroller === document.scrollingElement) {
    state.window_step = Math.max(1, Math.floor(state.viewport * 0.85));
    return state;
  }
  state.scroll_written = true;
  // Keep consecutive viewports overlapping so intermediate lazy rows can intersect.
  scroller.scrollTop += Math.max(1, Math.floor(state.viewport * 0.85));
  return state;
}

export function experiencePaginationObservations(entries) {
  return entries.flatMap(entry => {
    let url;
    try { url = new URL(entry.url); } catch { return []; }
    if (url.hostname !== 'www.linkedin.com'
      || url.pathname !== '/flagship-web/rsc-action/actions/pagination') return [];
    const preview = typeof entry.responsePreview === 'string' ? entry.responsePreview : '';
    const body = preview.startsWith('base64:')
      ? Buffer.from(preview.slice(7), 'base64').toString('utf8') : preview;
    return [{
      timestamp: entry.timestamp ?? null,
      status: entry.responseStatus ?? null,
      preview_truncated: entry.responseBodyTruncated === true,
      experience_continuation_observed: body.includes('PaginationRequest')
        && body.includes('com.linkedin.sdui.pagers.profile.details.experience'),
    }];
  });
}

export function experienceCoverageFromScroll(scroll) {
  const tail = scroll.last_sample;
  const response = scroll.pagination_trace?.responses.at(-1);
  if (!['terminal_card_stable', 'bottom_stable'].includes(scroll.reason)
    || !tail?.at_bottom || tail.list_tail !== 'card' || tail.busy
    || response?.experience_continuation_observed
    || (response?.status != null && (response.status < 200 || response.status >= 300))) {
    return 'partial';
  }
  // LinkedIn currently provides no verified explicit end-of-list marker.
  return 'likely_complete';
}

export async function scrollExperience(page, interval = 0.7, now = () => performance.now(), { navigationMs = 0, captureEvidence = false, fullObservation = captureEvidence, terminalOnly = false, stopOnHiddenStall = false, continuationPending = async () => false } = {}) {
  const started = now();
  const bottomQuietMs = navigationMs >= 6000 ? 7000 : 3500;
  let budget = 16000;
  const maxBudget = 24000;
  const lateBatchBudget = 32000;
  let loadedAdditionalCards = false;
  const budgetExtensions = [];
  const evidenceFrames = [];
  const scrollSamples = [];
  let activated = false, visibleAfterSelection = false;
  let pendingCards = null;
  let previous, firstTop = null, restoredTop = null, stableSince = null;
  let lastSample = null;
  let hiddenTailSince = null, stationarySince = null;
  let observations = 0;
  let scrollWrites = 0;
  let reason = 'scroll_budget';
  const recordScrollFailure = async operation => {
    try { return await operation(); }
    catch (cause) {
      const error = new Error(cause?.message ?? String(cause), { cause });
      Object.assign(error, {
        code: cause?.code,
        exitCode: cause?.exitCode,
        details: {...cause?.details, scroll_progress: {
          observations, elapsed_ms: Math.round(now() - started),
          scroll_budget_ms: Math.round(budget), last_height: previous?.height ?? null,
        }},
      });
      throw error;
    }
  };
  while (now() - started < budget) {
    const terminal = terminalOnly && !fullObservation && pendingCards !== null && previous?.list_tail === 'card'
      && previous.card_count > pendingCards && previous.visibility === 'visible' && !previous.busy
      && !previous.pagination_controls?.length;
    const state = unwrapSection(await recordScrollFailure(() => page.evaluate(advanceExperienceScroll,
      firstTop === null && restoredTop === null, captureEvidence, typeof page.scroll === 'function')));
    if (!state || !Number.isFinite(state.height)) { reason = 'scroll_state_unavailable'; break; }
    if (state.window_step) {
      await recordScrollFailure(() => page.scroll('down', state.window_step));
      scrollWrites++;
    } else if (state.scroll_written) scrollWrites++;
    if (captureEvidence && evidenceFrames.length < 80 && typeof state.text_excerpt === 'string'
      && (!evidenceFrames.length || evidenceFrames.at(-1).text_excerpt !== state.text_excerpt || evidenceFrames.at(-1).text_length !== state.text_length
        || JSON.stringify(evidenceFrames.at(-1).pagination_controls) !== JSON.stringify(state.pagination_controls))) {
      evidenceFrames.push({observed_ms: Math.round(now() - started), top: state.top,
        height: state.height, text_length: state.text_length, text_excerpt: state.text_excerpt, pagination_controls: state.pagination_controls});
    }
    if ((state.list_tail === 'placeholder' || state.busy) && state.card_count > 0) pendingCards = state.card_count;
    if (activated && state.visibility === 'visible') visibleAfterSelection = true;
    if (page.windowMode === 'foreground' && !activated && state.visibility === 'hidden'
      && state.list_tail === 'placeholder' && !state.busy) {
      const target = page.getActivePage?.();
      if (target && typeof page.selectTab === 'function') {
        await recordScrollFailure(() => page.selectTab(target));
        activated = true;
      }
    }
    if (state.reset_to_top) {
      restoredTop = state.top;
      await recordScrollFailure(() => page.wait({time: interval}));
      continue;
    }
    firstTop ??= state.top;
    observations++;
    const bottom = state.top + state.viewport >= state.height - 2;
    lastSample = {observed_ms: Math.round(now() - started), top: state.top,
      height: state.height, viewport: state.viewport, at_bottom: bottom, busy: state.busy,
      visibility:state.visibility, tail_y:state.tail_y, list_tail:state.list_tail, card_count:state.card_count};
    if (captureEvidence && scrollSamples.length < 80) scrollSamples.push(lastSample);
    const unchanged = previous && state.visibility === previous.visibility && state.list_tail === previous.list_tail && state.card_count === previous.card_count && state.height === previous.height && state.text_length === previous.text_length
      && state.tail_key === previous.tail_key && state.last_text === previous.last_text && state.content_hash === previous.content_hash;
    // A stationary viewport is not evidence that we reached the bottom.
    if (!fullObservation && (state.scroll_written || state.window_step) && state.card_count > 0 && state.list_tail === "card" && !bottom && !state.busy && unchanged && state.top === previous.top &&
        state.viewport === previous.viewport && state.viewport > 0) {
      stationarySince ??= now();
      if (now()-stationarySince >= 7000) {
        reason='scroll_stalled';
        previous=state;
        break;
      }
    } else stationarySince=null;
    // Keep the observed rows and report partial without a second navigation.
    if (stopOnHiddenStall && bottom && state.visibility === 'hidden' && !state.busy
      && (state.list_tail === 'placeholder' || (state.list_tail === 'unknown' && state.card_count === 0))) {
      hiddenTailSince = unchanged ? hiddenTailSince ?? now() : now();
      if (now() - hiddenTailSince >= 3500) {
        reason = 'hidden_tail_stalled';
        previous = state;
        break;
      }
    } else hiddenTailSince = null;
    const heightIncreased = previous && state.height > previous.height;
    const textGrewAtTail = previous && state.text_length > previous.text_length
      && state.last_text !== previous.last_text;
    // Some lists render new rows inside an existing scroll area. Give a changed
    // text tail time to settle even when the container keeps its height.
    const cardsGrew = previous && state.card_count > previous.card_count;
    loadedAdditionalCards ||= Boolean(cardsGrew && previous.card_count > 0);
    if ((heightIncreased || textGrewAtTail || cardsGrew) && budget - (now() - started) <= 3500) {
      const observedAt = now() - started;
      const nextBudget = Math.min(maxBudget, Math.max(budget, observedAt + 8000));
      if (nextBudget > budget) {
        budgetExtensions.push({observed_ms: Math.round(observedAt), previous_height: previous.height,
          observed_height: state.height, budget_ms: Math.round(nextBudget),
          ...(!heightIncreased ? { previous_text_length: previous.text_length, observed_text_length: state.text_length } : {})});
        budget = nextBudget;
      }
    }
    const settledTail = state.lazy_column ? state.list_tail === 'card' : state.list_tail !== 'placeholder';
    if (bottom && unchanged && !state.busy && settledTail && !state.pagination_controls?.length) {
      stableSince ??= now();
      const stop = terminal && now() - stableSince >= 3500 ? 'terminal_card_stable'
        : !terminalOnly && !fullObservation && now() - stableSince >= bottomQuietMs ? 'bottom_stable'
        : null;
      if (stop) {
        if (!(await continuationPending())) {
          reason = stop;
          previous = state;
          break;
        }
        budget = Math.max(budget, maxBudget);
      }
    } else stableSince = null;
    previous = state;
    const remaining = budget - (now() - started);
    const waitMs = Math.min(interval * 1000, remaining);
    if (waitMs > 0 && state.observe_changes) {
      const waitStarted = now();
      await recordScrollFailure(() => page.evaluate(waitForExperienceChange, waitMs));
      // Avoid a tight loop when the list is continuously mutating.
      const cooldown = Math.min(100, waitMs) - (now() - waitStarted);
      if (cooldown > 0) await recordScrollFailure(() => page.wait({time: cooldown / 1000}));
    } else if (waitMs > 0) {
      await recordScrollFailure(() => page.wait({time: waitMs / 1000}));
    }
    // Background timers can skip the final polling interval. Check after waking.
    if ((state.busy || (bottom && state.list_tail === 'placeholder'))
      && budget - (now() - started) <= 0) {
      const visiblePageStillLoading = loadedAdditionalCards && bottom && state.busy
        && state.visibility === 'visible' && state.list_tail === 'placeholder';
      const nextBudget = visiblePageStillLoading && budget >= maxBudget ? lateBatchBudget : maxBudget;
      if (nextBudget > maxBudget && budget < nextBudget) {
        budgetExtensions.push({observed_ms:Math.round(now()-started), budget_ms:nextBudget,
          reason:'visible_pagination_in_progress'});
      }
      budget = Math.max(budget, nextBudget);
    }
  }
  return {reason, observations, scroll_writes:scrollWrites, last_sample:lastSample, selection_requested:activated, visible_after_selection:visibleAfterSelection, list_tail: previous?.list_tail ?? 'unknown', card_count: previous?.card_count ?? null, reentered_bottom:false, deep_reentry:false, initial_scroll_top: firstTop, scroll_budget_ms:budget, bottom_quiet_ms:bottomQuietMs,
    ...(captureEvidence ? {evidence_frames: evidenceFrames, samples: scrollSamples} : {}),
    ...(restoredTop !== null ? {restored_scroll_top: restoredTop} : {}),
    ...(budgetExtensions.length ? {budget_extensions:budgetExtensions} : {})};
}

export function readProfilePage() {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const main = document.querySelector('main [aria-label="Primary content"]') || document.querySelector('main');
  if (!main) return null;
  const headings = [...main.querySelectorAll('h1,h2')];
  const headingText = h => clean(h.innerText).replace(/\s*(?:\(\d+\)|（\d+）)$/, '');
  const container = heading => {
    let result = heading;
    for (let node = heading?.parentElement; node && node !== main; node = node.parentElement) {
      if (node.querySelectorAll('h1,h2').length !== 1) break;
      result = node;
    }
    return result;
  };
  const section = pattern => {
    const heading = headings.find(h => pattern.test(headingText(h)));
    if (!heading) return '';
    const text = container(heading)?.innerText || '';
    return text.split(/\n+/).map(clean).filter(line => line && line !== clean(heading.innerText)
      && !/^(Show all|See more|Show less|显示全部|展开)/i.test(line)).join('\n');
  };
  const educationHeading = headings.find(h => /^(Education|教育经历|教育經歷|教育背景|學歷)$/i.test(headingText(h)));
  const educationRegion = container(educationHeading);
  const educationLink = [...(educationRegion?.querySelectorAll('a[href]') || [])].find(a =>
    a.origin === window.location.origin && a.pathname.replace(/\/$/, '') === window.location.pathname.replace(/\/$/, '') + '/details/education'
  );
  const first = headings[0];
  const intro = container(first);
  const name = clean(first?.innerText);
  const contact = intro?.querySelector('a[href*="/overlay/contact-info/"]');
  const contactRow = contact?.parentElement?.parentElement;
  const location = [...(contactRow?.querySelectorAll('p,span') || [])]
    .filter(e => !e.contains(contact)).map(e => clean(e.innerText)).find(t => t && t !== '·' && t !== '•') || '';
  const lines = (intro?.innerText || '').split(/\n+/).map(clean).filter(Boolean);
  const headline = lines.find(line => line !== name && line !== location && !/^[·•]|^((?:1st|2nd|3rd|[123]\s*度)\s*\+?|联系方式|聯絡資料|聯絡資訊|发消息|發訊息|更多|关注|關注|加为好友|she\s*\/\s*her|he\s*\/\s*him|they\s*\/\s*them|Contact info|Message|Follow|Connect|More|Open to|Add section|View .*verifications)$/i.test(line)) || '';
  const metrics = section(/^Analytics$|^分析$/i);
  return {
    section_probe: true, profile_url: locationHref(), name, headline, location,
    education_detail_url: educationLink?.href,
    education_dom: educationRegion ? {
      visible: clean(educationRegion.innerText),
      all_text: clean(educationRegion.textContent),
      link_label: clean(educationLink?.innerText || educationLink?.getAttribute('aria-label')),
    } : null,
    about:section(/^(About|关于|關於|简介|簡介)$/i), experience:section(/^(Experience|工作经历|工作經歷)$/i),
    education:section(/^(Education|教育经历|教育經歷|教育背景|學歷)$/i), services:section(/^Services$|^Providing services$|^服务$/i),
    featured:section(/^Featured$|^精选$/i), about_character_count:'', about_skills:'',
    raw_analytics: metrics + '\n' + lines.filter(l => /\b(connections?|followers?)\b/i.test(l)).join('\n') + '\n' + section(/^Activity$|^动态$/i).split('\n').filter(l => /followers?/i.test(l)).join('\n'),
  };
  function locationHref() { return window.location.href; }
}

// Read-only extraction: do not click generic "More" controls (which may be menus).
export function readPostCards() {
  const clean = value => String(value || '').replace(/\s+/g,' ').trim();
  const main = document.querySelector('main [aria-label="Primary content"]') || document.querySelector('main');
  if (!main) return [];
  return [...main.querySelectorAll('[role="listitem"][componentkey^="update-card-focus"], article, [role="article"], .feed-shared-update-v2, .occludable-update')].map(card => {
    const raw = card.innerText || '';
    const bodyNode = card.querySelector('[data-testid="expandable-text-box"], .update-components-text, .feed-shared-update-v2__description, .feed-shared-text');
    const body = clean(bodyNode?.innerText).replace(/(?:…|\.\.\.)\s*more$/i,'');
    const links = [...card.querySelectorAll('a[href]')];
    const permalink = links.find(a=>/\/(feed\/update|posts|pulse)\//.test(a.href));
    const analytics = links.find(a=>a.href.includes('/analytics/post-summary/urn:li:activity:'));
    const activity = analytics?.href.match(/urn:li:activity:(\d+)/)?.[0];
    const url = permalink?.href || (activity ? 'https://www.linkedin.com/feed/update/'+activity+'/' : '');
    const authorMenu = [...card.querySelectorAll('button[aria-label]')].find(b=>/^Open control menu for post by /i.test(b.getAttribute('aria-label')));
    const author = authorMenu?.getAttribute('aria-label').replace(/^Open control menu for post by /i,'') || clean(links.find(a=>/\/(in|company)\//.test(a.href)&&clean(a.innerText))?.innerText);
    const counterLabels = [...card.querySelectorAll('button,a,p')]
      .filter(node => !bodyNode || (!bodyNode.contains(node) && !node.contains(bodyNode)))
      .flatMap(node => [clean(node.getAttribute('aria-label')),clean(node.innerText)]);
    const metric = label => {
      for (const text of counterLabels) {
        const match = text.match(new RegExp('^(\\d[\\d,.]*\\s*[km]?)\\s+'+label+'$', 'i'));
        if (match) return match[1];
      }
      return null;
    };
    const images = [...card.querySelectorAll('img')].filter(i=>! /profile|company-logo|emoji|reaction|ghost-person/.test(i.src || ''));
    return {author,posted_at:(raw.match(/\b\d+\s*(?:mo|yr|min|s|m|h|d|w)\b/i)||[''])[0],body,url,
      reactions:metric('reactions?'),comments:metric('comments?'),reposts:metric('reposts?'),impressions:metric('impressions?'),
      media:[images.length?'image':'',card.querySelector('video')?'video':''].filter(Boolean).join(' | '),media_urls:images.map(i=>i.src).join(' | '),raw_text:clean(raw)};
  }).filter(row=>row.body||row.url);
}

export function normalizeVisiblePost(row, normalize, parseMetric) {
  const metrics=['reactions','comments','reposts','impressions'];
  const normalized=normalize({...row,...Object.fromEntries(metrics.map(k=>[k,row[k]==null?0:parseMetric(row[k])]))});
  for(const key of metrics) if(row[key]==null) normalized[key]=null;
  return normalized;
}

export async function installLinkedInCompatibility(packageRoot) {
  const upstream = name => import(pathToFileURL(path.join(packageRoot, 'clis/linkedin', name + '.js')).href);
  const [profile, experience, analytics, shared, posts, postAnalytics] = await Promise.all([
    upstream('profile-read'), upstream('profile-experience'), upstream('profile-analytics'), upstream('shared'), upstream('posts-core'), upstream('post-analytics'),
  ]);
  await upstream('posts');
  await upstream('inbox');
  await upstream('services-read');
  const originalInbox=getRegistry().get('linkedin/inbox');
  if(!String(originalInbox?.func).includes('findMessagingApiUrl.toString()'))throw new Error('Pinned inbox locator contract changed');
  // Inbox already navigates to its exact target. Skip the COOKIE strategy homepage pre-navigation.
  cli({...originalInbox,navigateBefore:false,func:withInboxRequestWait(originalInbox.func,{
    onTiming:process.env.HUNTER_INBOX_TIMING==='1'
      ? timing=>process.stderr.write(JSON.stringify({event:'linkedin_inbox_timing',adapter_ended_at_ms:Math.round(process.uptime()*1000),...timing})+'\n')
      : undefined,
  })});
  const originalServices=getRegistry().get('linkedin/services-read');
  cli({...originalServices,navigateBefore:false,func:withScopedServicesLink(originalServices?.func)});
  const register = (name, func, extra = {}) => {
    const original = getRegistry().get('linkedin/' + name);
    // A reused hidden tab can stall IntersectionObserver even at the scroll limit.
    // Keep other routes persistent and respect explicit OpenCLI session/window flags.
    const mode = name === 'profile-experience'
      ? {siteSession:'ephemeral', defaultWindowMode:'background'}
      : {siteSession:'persistent', ...(name === 'profile-read' ? {defaultWindowMode:'background'} : {})};
    cli({...original, ...extra, ...mode, navigateBefore:false, func});
  };
  const officialProfileRead = getRegistry().get('linkedin/profile-read').func;
  const openProfile = async (page, args, observations, analyticsMode = false) => {
    const url = profile.__test__.normalizeProfileReadUrl(args['profile-url']);
    // Delegate navigation, authentication and scrolling. An explicit URL also
    // avoids the upstream About editor navigation on an omitted profile URL.
    let row = {};
    if (analyticsMode) {
      await page.goto(url);
      await page.wait(5);
      await shared.assertLinkedInAuthenticated(page, 'Hunter LinkedIn profile reader');
    } else {
      const [original] = await officialProfileRead(page, {...args, 'profile-url':url});
      row = {...original};
    }
    // Empty summary: allow delayed rendering on this document only.
    const lastStep = analyticsMode ? 10 : 4;
    let resolution = {};
    for (let step = 0; step <= lastStep; step++) {
      if (observations) observations.push(shared.unwrapEvaluateResult(await page.evaluate(observeExperience)));
      const snapshot = shared.unwrapEvaluateResult(await page.evaluate(readProfilePage));
      if (!analyticsMode && !snapshot?.name) {
        throw Object.assign(new Error('Profile identity unavailable after extraction'), {code:'profile_identity_mismatch'});
      }
      if (snapshot) {
        if (!analyticsMode && (snapshot.profile_url !== row.profile_url ||
            (snapshot.name && profile.__test__.normalizeProfile(snapshot).name !== row.name))) {
          throw Object.assign(new Error('Profile changed during reading'), {code:'profile_identity_mismatch'});
        }
        if (!resolution.profile_url) resolution = await verifyProfileReference(page,url,snapshot);
        for (const [key,value] of Object.entries(snapshot)) {
          if (!value || key === "section_probe") continue;
          if (!analyticsMode && row[key]) {
            const incorrectHeadline = key === 'headline' && (row.headline === snapshot.location ||
              /^(she|he|they)\s*\//i.test(row.headline) || row.headline === row.location);
            if (!incorrectHeadline && key !== 'location') continue;
          }
          if (key === 'education_dom') {
            if (process.env.HUNTER_PROFILE_EVIDENCE === '1') (row.education_observations ||= []).push({step, ...value});
            continue;
          }
          if (key === 'raw_analytics') row[key] = [...new Set([row[key],value].filter(Boolean).flatMap(text=>text.split('\n')))].join('\n');
          else row[key] = value;
        }
      }
      if (step === lastStep) break;
      if (analyticsMode) {
        await page.evaluate(scrollContent);
        await page.wait(0.8);
      } else {
        if (snapshot.section_probe) {
          if (!url.includes('/in/ACo') && !/^\/in\/me\/?$/.test(new URL(url).pathname) && canonicalLinkedInProfileUrl(url)!==canonicalLinkedInProfileUrl(snapshot.profile_url)) {
            throw Object.assign(new Error('Unexpected profile route'), {code:'profile_identity_mismatch'});
          }
          const current = await loadSections(page,snapshot.profile_url);
          if (!current.name || current.name !== snapshot.name) throw Object.assign(new Error('Profile identity changed'), {code:'profile_identity_mismatch'});
          Object.assign(row,current.sections,{homepage:current});
          break;
        }
        if (profileContent(row).content_status === 'content_observed') break;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    // Preserve upstream validation and shape; never turn a login/empty page into a profile.
    profile.__test__.normalizeProfile(row);
    if(resolution.identity_resolution){
      const finalUrl=shared.unwrapEvaluateResult(await page.evaluate(() => location.href));
      if(finalUrl!==resolution.profile_url || row.profile_url!==resolution.profile_url || row.name!==resolution.name)throw Object.assign(new Error('Profile changed during reading'),{code:'profile_identity_mismatch'});
    }
    return {...row, requested_profile_url:resolution.requested_profile_url,profile_reference:resolution.profile_reference,identity_resolution:resolution.identity_resolution};
  };
  register('profile-read', async (page, args) => {
    const observations = process.env.HUNTER_PROFILE_EVIDENCE === '1' ? [] : undefined;
    const row = await openProfile(page,args,observations);
    const normalized = profile.__test__.normalizeProfile(row);
    return [{...normalized,...profileContent(normalized),
      homepage:row.homepage, collection_status:row.homepage?.reason==='stable'?'summary_only':'partial',
      education_coverage: normalized.education ? 'visible_summary_only' : 'not_observed',
      education_complete: false, education_detail_url: row.education_detail_url || null,
      ...(row.education_observations ? {education_observations: row.education_observations} : {}),...(observations ? {experience_evidence:assessExperience(observations,normalized)} : {}),requested_profile_url:row.requested_profile_url,profile_reference:row.profile_reference,identity_resolution:row.identity_resolution}];
  });
  register('profile-analytics', async (page,args) => {
    const row = await openProfile(page,args,undefined,true);
    return [analytics.__test__.normalizeAnalytics(row)];
  });
  const originalExperience = getRegistry().get('linkedin/profile-experience');
  register('profile-experience', async (page,args) => {
    const navigationPage = page;
    page = stagePage(page);
    const url = experience.__test__.normalizeProfileUrl(args['profile-url']);
    let resolved = url;
    if (new URL(url).pathname === '/in/me/') {
      await page.goto(url);
      await page.wait(4);
      await shared.assertLinkedInAuthenticated(page,'LinkedIn profile-experience');
      resolved = shared.unwrapEvaluateResult(await page.evaluate(() => window.location.href));
    }
    const details = experience.__test__.profileExperienceUrl(resolved);
    const navigationStartedAt = Date.now();
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const timings = {goto_completed_ms: null};
    let readiness;
    try {
      // The committed document probe already carries the first list observation.
      const navigation = await navigateExperience(navigationPage, details, resolved);
      readiness = navigation.readiness;
      timings.goto_ack_ms = navigation.goto_ack_ms;
      timings.document_checks = navigation.document_checks;
      timings.goto_completed_ms = elapsed();
    } catch (error) {
      error.details = {...error.details, navigation_timings: {...timings, ...error.details?.navigation_timings, failed_ms: elapsed()}};
      throw error;
    }

    const cardsReady = state => state.heading_found && state.candidate_count > 0
      && state.loading_observed === false && !state.network_error_observed;
    const waitStart = elapsed();
    let probes = 0;
    // Shorten only the pre-scroll wait. Keep scroll and coverage checks intact.
    while (!cardsReady(readiness) && probes < 10) {
      const remaining = 5000 - (elapsed() - waitStart);
      if (remaining <= 0) break;
      await page.wait({time:Math.min(500, remaining) / 1000});
      readiness = shared.unwrapEvaluateResult(await page.evaluate(observeSection));
      assertSectionPage(readiness, details);
      probes++;
    }
    timings.page_wait_completed_ms = elapsed();
    timings.page_wait_skipped = probes === 0;
    timings.page_wait_probes = probes;
    await shared.assertLinkedInAuthenticated(page,'LinkedIn profile-experience');
    timings.identity_and_auth_confirmed_ms = elapsed();
    const captureEvidence = process.env.HUNTER_PROFILE_EVIDENCE === '1';
    // Preserve the full evidence budget unless a visible list finishes a pending batch.
    const fullObservation = (captureEvidence && process.env.HUNTER_EXPERIENCE_ADAPTIVE === '0') || args['full-observation'] === true || args['full-observation'] === 'true';
    const capturePagination = process.env.HUNTER_EXPERIENCE_PAGINATION_TRACE !== '0';
    let paginationCapture = 'unavailable';
    if (capturePagination && page.startNetworkCapture && page.readNetworkCapture) {
      try {
        if (await page.startNetworkCapture('/actions/pagination')) paginationCapture = 'started';
      } catch {
        paginationCapture = 'capture_error';
      }
    }
    let responses = [];
    const readPagination = async () => {
      if (paginationCapture !== 'started') return false;
      try {
        const captured = experiencePaginationObservations(await page.readNetworkCapture());
        for (const response of captured) {
          if (!responses.some(previous => previous.timestamp === response.timestamp
            && previous.status === response.status
            && previous.experience_continuation_observed === response.experience_continuation_observed)) {
            responses.push(response);
          }
        }
        return responses.at(-1)?.experience_continuation_observed === true;
      } catch {
        paginationCapture = 'capture_error';
        return false;
      }
    };
    const firstFrame = shared.unwrapEvaluateResult(await page.evaluate(readExperienceCards,details));
    const scroll = await scrollExperience(page, undefined, undefined, {
      continuationPending: readPagination,
      stopOnHiddenStall: args.stopOnHiddenStall === true,
      navigationMs: timings.goto_completed_ms, captureEvidence, fullObservation,
      terminalOnly: captureEvidence && process.env.HUNTER_EXPERIENCE_ADAPTIVE !== '1',
    });
    timings.scroll_completed_ms = elapsed();
    if (capturePagination) {
      await readPagination();
      scroll.pagination_trace = {
        status: paginationCapture === 'started' ? 'observed' : paginationCapture,
        responses,
      };
    }
    const detailPage = shared.unwrapEvaluateResult(await page.evaluate(() => ({url:location.href, text:(document.querySelector('[aria-label="Primary content"]') || document.querySelector('main'))?.innerText || ''})));
    const samePage = detailPage.url.split(/[?#]/)[0].replace(/\/$/,'') === details.replace(/\/$/,'');
    if (!samePage) throw new Error('Experience page identity mismatch');
    const evidence = process.env.HUNTER_PROFILE_EVIDENCE === '1' ? detailPage : null;
    const payload = shared.unwrapEvaluateResult(await page.evaluate(experience.__test__.buildExperienceExtractionScript()));
    if (!Array.isArray(payload?.experienceRows)) throw new Error('LinkedIn experience extraction returned malformed data');
    const undated=shared.unwrapEvaluateResult(await page.evaluate(readUndatedExperience));
    let combined=[...payload.experienceRows];
    for(const candidate of undated) {
      if(!combined.some(row=>candidate.source_card_id ? row.source_card_id===candidate.source_card_id : row.title===candidate.title && row.company===candidate.company && !row.date_range)) combined.push(candidate);
    }
    const lastFrame=shared.unwrapEvaluateResult(await page.evaluate(readExperienceCards,details));
    const cardRows=Array.isArray(lastFrame)?lastFrame:lastFrame.rows;
    combined=mergeExperienceCards(combined,cardRows,resolved);
    combined=recoverExperienceLocations(combined,detailPage.text);
    const partition = partitionExperienceRows(combined, detailPage.text);
    const frames = reconcileExperienceFrames(firstFrame,lastFrame,partition.items,resolved);
    scroll.frame_check = frames.diagnostic;
    const rows = reconcileRoles(frames.items.map(row=>({...experience.__test__.normalizeExperience(row),...(row.observed_before_scroll?{observed_before_scroll:true}:{}),...(row.source_card_id?{source_card_id:row.source_card_id}: {}),...(row.date_status?{date_status:row.date_status}: {}),...(row.evidence_header?{evidence_header:row.evidence_header,evidence_lines:row.evidence_lines}: {}),...(row.group_evidence?{group_evidence:row.group_evidence}: {})})));
    const observation={...shared.unwrapEvaluateResult(await page.evaluate(observeSection)),rejected_rows:partition.rejected,ignored_inline_dates:partition.ignoredInlineDates,recovered_rows:combined.filter(row=>row.recovered_from).map(row=>({original:row.recovered_from,title:row.title,company:row.company,date_range:row.date_range,evidence_header:row.evidence_header}))};
    observation.scroll = {...scroll, full_observation:fullObservation};
    assertSectionPage(observation,details);
    if (args.diagnostics === true || args.diagnostics === 'true') {
      timings.extraction_completed_ms = elapsed();
      const browserTiming = shared.unwrapEvaluateResult(await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        if (!nav || nav.name.split(/[?#]/)[0] !== location.href.split(/[?#]/)[0]) return null;
        return {time_origin_ms: performance.timeOrigin, phases: Object.fromEntries(['requestStart','responseStart','responseEnd','domInteractive','domContentLoadedEventEnd','loadEventEnd'].map(
          key => [key, nav[key] > 0 ? Math.round(nav[key]) : null]
        ))};
      }));
      const freshDocument = browserTiming && browserTiming.time_origin_ms >= navigationStartedAt;
      observation.navigation_timings = {...timings,
        document_timing_scope: !browserTiming ? 'unavailable' : freshDocument ? 'current_navigation' : 'preexisting_document',
        document_ms_from_navigation_start: freshDocument ? browserTiming.phases : null,
      };
    }
    if (!rows.length && frames.diagnostic.unmatched_dates.length)
      observation.rejected_rows.push({reason:'unmatched_role_dates',dates:frames.diagnostic.unmatched_dates});
    if (!rows.length) return sectionOutput(sectionResult([],observation),args.diagnostics);
    // Upstream expands every skill/media dialog, which can exceed the 60s command
    // budget on normal profiles. Return visible evidence without opening overlays.
    const items = rows.map((row,index)=>{
      const employer = readExperienceEmployer(row, detailPage.text);
      row = employer.row;
      const result = {...row,rank:index+1,total_count:rows.length,overlay_details:'not_expanded'};
      if (evidence) {
        const selfEmployed = selfEmploymentEvidence(row, evidence.text);
        if (selfEmployed) {
          result.experience_evidence = {same_page:samePage,...selfEmployed};
          return result;
        }
        if(row.evidence_header){result.experience_evidence=experienceHeaderEvidence(row,evidence.text,samePage);return result;}
        const clean = value => String(value || '').replace(/\s+/g,' ').trim();
        const text = clean(evidence.text);
        const values = [row.title,row.company,row.date_range].map(clean);
        let start = values[0] ? text.indexOf(values[0]) : -1;
        while (start >= 0 && !text.slice(start,start+280).includes(values[2])) start=text.indexOf(values[0],start+1);
        const excerpt = start >= 0 ? text.slice(Math.max(0,start-120),start+360) : '';
        if (employer.company_excerpt && employer.role_excerpt) {
          result.experience_evidence = inferredEmployerEvidence(employer,samePage);
          return result;
        }
        result.experience_evidence = {same_page:samePage,page_excerpt:excerpt,
          verdict:samePage && directExperienceEvidence(row, evidence.text) ? 'fields_match' : 'needs_comparison'};
      }
      return result;
    });
    const result = sectionResult(items, observation);
    const incomplete = frames.diagnostic.conflicts || frames.diagnostic.unmatched_dates.length ||
      items.some(item=>!item.company && !/^self[- ]employed$/i.test(item.employment_type || ''));
    const coverage = result.status === 'ok' && !incomplete ? experienceCoverageFromScroll(scroll) : 'partial';
    result.coverage = coverage;
    result.items = items.map(item => ({...item, coverage}));
    if (result.status === 'ok') result.status = coverage;
    return args.diagnostics === true || args.diagnostics === 'true' ? result
      : ['partial', 'likely_complete'].includes(result.status) ? result.items : sectionOutput(result,false);
  },{args:[...originalExperience.args,{name:'diagnostics',type:'boolean',default:false,help:'Return items, status and observation diagnostics'},{name:'full-observation',type:'boolean',default:false,help:'Observe late-loading rows through the bounded scroll budget'}],description:originalExperience.description + ' (visible entries; skill/media overlays are not expanded)',columns:[...originalExperience.columns,'overlay_details']});
  const collectPosts = async (page,args) => {
    const limit=shared.parseLimit(args.limit,20,100);
    let url=profile.__test__.normalizeProfileReadUrl(args['profile-url']);
    if(new URL(url).pathname==='/in/me/') {
      await page.goto(url);await page.wait(4);
      await shared.assertLinkedInAuthenticated(page,'LinkedIn posts');
      url=shared.unwrapEvaluateResult(await page.evaluate(()=>window.location.href));
    }
    await page.goto(posts.activityUrl(url));await page.wait(5);
    await shared.assertLinkedInAuthenticated(page,'LinkedIn posts');
    const rows=new Map();
    for(let step=0;step<10;step++) {
      const raw=shared.unwrapEvaluateResult(await page.evaluate(readPostCards));
      if(!Array.isArray(raw))throw new Error('LinkedIn posts returned malformed extraction data');
      for(const item of raw) {
        const row=normalizeVisiblePost(item,posts.normalizePost,posts.parseMetric);
        const key=row.url||row.author+'::'+row.posted_at+'::'+row.body;
        rows.set(key,row);
      }
      if(rows.size>=limit)break;
      await page.evaluate(scrollContent);await page.wait(0.8);
    }
    if(!rows.size) {
      const {EmptyResultError}=await import('@jackwener/opencli/errors');
      throw new EmptyResultError('linkedin posts','No visible posts found after bounded scrolling.');
    }
    return [...rows.values()].slice(0,limit).map((row,index)=>({rank:index+1,...row}));
  };
  register('posts',collectPosts);
  register('post-analytics',async(page,args)=>{
    const rows=await collectPosts(page,args);
    const result=postAnalytics.__test__.summarize(rows);
    result.metric_coverage={};
    for(const field of ['reactions','comments','reposts','impressions']) {
      const known=rows.filter(row=>row[field]!==null);
      result.metric_coverage[field]={observed:known.length,total:rows.length};
      if(!known.length)result['total_'+field]=null;
      if(rows[0][field]===null)result['latest_'+field]=null;
    }
    return [result];
  });

}

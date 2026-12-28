import {reconcileRoles,roleFields} from './lib/experience-delivery.js';
import {collectionState} from './lib/profile-coverage.js';
import {captureProfilePhoto} from './lib/profile-photo.js';
import {loadSections} from './lib/profile-loading.js';
import {canonicalLinkedInProfileUrl} from './lib/profile-url.js';
import {stagePage,expiredBeforeDispatch} from './lib/section-read.js';
import {employmentTypeLabel} from './lib/profile-evidence.js';
import {inspectFailedSession} from './lib/session-diagnostic.js';
import {readEducation} from './lib/education-reader.js';
import {withProfileLock,unknownExecutionReason} from '../linkedin-workflow/src/profile-lock.mjs';
import {readState,saveState,riskReason,pauseReview} from '../linkedin-workflow/src/review-state.mjs';
import {profileContent} from './lib/profile-content.js';
import {validateResolvedProfile} from './lib/profile-reference.js';
import {verifyProfileReference} from './lib/profile-reference-reader.js';
import { cli, Strategy } from '@jackwener/opencli/registry';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {readJsonFile} from './lib/json-file.js';
import {
  experienceText,
} from './lib/anchor-sections.js';
import { createPacer, DEFAULT_PACING } from './lib/pacing.js';

const fail = (code, message) => { throw Object.assign(new Error(message ?? code), { code }); };

const sectionPatterns = String.raw`[/^(About|简介|簡介|关于|關於)$/i, /^(Experience|工作经历|工作經歷)(?:\s*(?:\(\d+\)|（\d+）))?$/i, /^(Education|教育经历|教育經歷|教育背景|學歷)(?:\s*(?:\(\d+\)|（\d+）))?$/i]`;

// Mirrors the bundled linkedin profile-read extraction so batch rows keep the same fields.
export function buildProfileExtractionScript() {
  return String.raw`(() => {
    const clean = (s) => String(s || '').replace(/[\u00a0\u202f]+/g, ' ').replace(/\s+/g, ' ').trim();
    const compact = (s) => {
      const text = clean(s);
      if (!text) return '';
      if (text.length % 2 === 0 && text.slice(0, text.length / 2) === text.slice(text.length / 2)) {
        return text.slice(0, text.length / 2);
      }
      return text;
    };
    const readSection = (headingPattern) => {
      const headings = Array.from(document.querySelectorAll('section h2, section h3, h2, h3'));
      const heading = headings.find((el) => headingPattern.test(clean(el.innerText || el.textContent || '')));
      const section = heading?.closest('section');
      if (!section) return '';
      const rows = (section.innerText || section.textContent || '').split(/\n+/).map(clean);
      if (headingPattern.test(rows[0])) rows.shift();
      return clean(rows.filter(row=>!/^(?:Show all\b|See more$|显示全部|查看全部|顯示全部|查看更多$)/i.test(row)).join(' '));
    };
    const nameHeading = document.querySelector('main h1, main h2');
    const intro = nameHeading?.closest('section') || document.querySelector('main section') || document.body;
    const lines = (intro.innerText || intro.textContent || '').split(/\n+/).map(clean).filter(Boolean);
    const name = compact(clean(nameHeading?.innerText || nameHeading?.textContent || lines[0] || ''));
    const skipIntro = (line) => !line
      || line === name
      || /^[·•]/.test(line)
      || /^((?:1st|2nd|3rd|[123]\s*度)\s*\+?|联系方式|聯絡資料|聯絡資訊|发消息|發訊息|更多|关注|關注|加为好友|she\s*\/\s*her|he\s*\/\s*him|they\s*\/\s*them|contact info|message|more|follow|connect|open to|add section|enhance profile|resources)$/i.test(line)
      || /^\d[\d,]*\s+(followers|connections)/i.test(line)
      || line === '·';
    // The location is in the identity block before Contact info; later text may
    // include comma-separated mutual connections or employer names, not locations.
    const contactIndex = lines.findIndex(line => /^(contact info|联系方式|聯絡資料|聯絡資訊)$/i.test(line));
    const identityLines = (contactIndex >= 0 ? lines.slice(0, contactIndex) : lines)
      .filter(line => !skipIntro(line));
    // A lone line before Contact info could be either a headline or a location.
    // Preserve it for review rather than assigning an unproven field.
    const identityUnclassified = contactIndex >= 0 && identityLines.length === 1 ? compact(identityLines[0]) : '';
    const headline = identityUnclassified ? '' : compact(identityLines[0] || '');
    const locationText = contactIndex >= 0 && identityLines.length >= 2
      ? compact(identityLines[identityLines.length - 1]) : '';
    const [about,experience,education] = ${sectionPatterns}.map(readSection);
    const featured = readSection(/^(Featured|精选|精選)$/i);
    const services = readSection(/^(Services|Providing services|服务|服務)$/i);
    const observedAt = new Date().toISOString();
    const otwLabel = [...intro.querySelectorAll('[alt], [aria-label]')].map(e => e.getAttribute('alt') || e.getAttribute('aria-label') || '').find(t => /#?open\s*to\s*work|愿意接受工作机会|正在求职/i.test(t));
    const otwSection = [...document.querySelectorAll('main section')].find(e => /^(?:open to work|求职意向|正在求职)$/im.test(e.innerText || ''));
    const openToWork = {status: otwLabel || otwSection ? 'publicly_visible' : name ? 'not_observed' : 'unknown', source: window.location.href, observed_at: observedAt, evidence: otwLabel || (otwSection?.innerText || '').slice(0, 300), headline_signal: /looking for (?:a |new )?(?:job|opportunit)|seeking .*opportunit/i.test(headline) ? headline : null};
    return { openToWork, profile_url: window.location.href, name, headline, location: locationText, identity_unclassified:identityUnclassified, about, experience, education, services, featured };
  })()`;
}

function normalizeProfileUrl(value) {
  let url;
  try { url = new URL(value); } catch { fail('invalid_profile_url'); }
  if (url.origin !== 'https://www.linkedin.com' || url.username || url.password || url.search || url.hash || !/^\/in\/[^/?#]+\/?$/.test(url.pathname)) fail('invalid_profile_url');
  url.pathname = url.pathname.replace(/\/?$/, '/');
  return url.href;
}

const sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms));

// Readiness replaces fixed waits: return as soon as the name and at least two
// profile sections are rendered; waitSeconds is only the slow-page hard cap.
const readinessScript = `(() => {
  const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const name = clean((document.querySelector('main h1, main h2') || {}).textContent || '');
  const headings = Array.from(document.querySelectorAll('h2, h3'), el => clean(el.textContent));
  const sections = ${sectionPatterns}
    .map(pattern => headings.some(title => pattern.test(title)) ? 1 : 0).join('');
  return { nameReady: Boolean(name), sections, loading: Boolean(document.querySelector('[aria-busy="true"]')) };
})()`;

async function waitForProfile(page, maxSeconds = 8) {
  const started = Date.now();
  for (;;) {
    const state = await page.evaluate(readinessScript);
    const readyCount = String(state?.sections ?? '').split('').filter(flag => flag === '1').length;
    if (state?.nameReady && !state?.loading && readyCount >= 2) return state;
    // A profile without About/Experience sections still becomes readable after a short wait.
    if (state?.nameReady && Date.now() - started >= 2000) return state;
    if (Date.now() - started >= Math.max(1, maxSeconds) * 1000) return state;
    await sleepMs(250);
  }
}

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function resolveCurrentEmployment(row) {
  const items = Array.isArray(row.experience_items) ? row.experience_items : [];
  const active = items.filter(item => /^(present|current|至今|现在|目前)$/i.test(clean(item?.end_date)));
  const roles = active.map(({title, company, date_range, rank}) => ({
    title: clean(title), company: employmentTypeLabel.test(clean(company)) ? '' : clean(company), date_range, rank,
  }));
  const reliable = ['complete','likely_complete','ok'].includes(row.experience_status)
    && !collectionState(row).incomplete_sections.includes('experience')
    && roles.every(role => role.title && role.company);
  const status = !reliable || !roles.length ? 'unresolved' : roles.length > 1 ? 'multiple' : 'single';
  return {source:'experience_items', status, primary:status === 'single' ? roles[0] : null, roles};
}

export function normalizeRow(row, expectedUrl) {
  if (!row || typeof row !== 'object') fail('malformed_profile_payload');
  const name = clean(row.name);
  if (!name) fail('profile_unreadable');
  return {
    profile_url: clean(row.profile_url) || expectedUrl,
    homepage: row.homepage, certification_detail: row.certification_detail, skills_detail: row.skills_detail, photo: row.photo,
    collection_timing_ms: row.collection_timing_ms ?? null,
    requested_profile_url: row.requested_profile_url,
    profile_reference: row.profile_reference,
    identity_resolution: row.identity_resolution,
    name,
    openToWork: row.openToWork ?? {status:'unknown',source:expectedUrl,observed_at:null,evidence:''},
    headline: clean(row.headline),
    location: clean(row.location),
    identity_unclassified: clean(row.identity_unclassified),
    about: clean(row.about),
    experience: clean(row.experience),
    education: clean(row.education),
    education_text_source: row.education_text_source ?? null,
    education_text_url: row.education_text_url ?? null,
    experience_items: Array.isArray(row.experience_items) ? row.experience_items : [],
    experience_diagnostics: row.experience_diagnostics ?? null,
    experience_status: row.experience_status ?? 'not_observed',
    experience_coverage: row.experience_coverage ?? 'unknown',
    education_status: row.education_status ?? 'not_observed',
    education_coverage: row.education_coverage ?? 'unknown',
    education_source_url: row.education_source_url ?? null,
    education_diagnostics: row.education_diagnostics ?? null,
    education_items: Array.isArray(row.education_items) ? row.education_items : [],
    services: clean(row.services),
    featured: clean(row.featured),
  };
}

function fatalCode(pageState) {
  const target = `${pageState?.url ?? ''} ${pageState?.title ?? ''}`;
  if (pageState?.warning) return 'unusual_activity';
  if (/\/checkpoint/i.test(target)) return 'verification_required';
  if (/\/login|\/authwall|\/uas\/login|LinkedIn Login/i.test(target)) return 'not_logged_in';
  return null;
}

function readProfileRows(file) {
  if (!fs.existsSync(file)) return [];
  const rows = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row?.profile_url) rows.push(row);
    } catch { /* ignore a truncated trailing line */ }
  }
  return rows;
}

function readCheckpoint(file, persisted) {
  if (!fs.existsSync(file)) return new Map();
  const done = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      // An acknowledgement closes the interrupted operation, not its saved partial body.
      if (entry?.status === 'failed' && entry.error === 'interrupted_unverified' &&
          done.get(entry.profile_url) === 'partial' &&
          persisted.get(entry.profile_url)?.collection_status === 'partial') continue;
      if (entry?.profile_url) done.set(entry.profile_url, entry.status ?? 'ok');
    } catch { /* ignore a truncated trailing line */ }
  }
  return done;
}

async function assertNoFatal(page) {
  const state = await page.evaluate(`({visibility:document.visibilityState,url:location.href,title:document.title,warning:[...document.querySelectorAll('[role="alert"],main h1,main h2')].some(e=>e.getClientRects().length && /unusual activity|profile viewing temporarily restricted|your ability to view profiles has been temporarily restricted|异常活动|浏览档案.*受限/i.test(e.innerText))})`);
  const fatal = fatalCode(state);
  if (fatal) fail(fatal);
  return state?.visibility;
}

// Detail reading follows the profile's own anchor pages after observing the
// main profile: basics come from /in/<handle>/, the structured lists come from
// /details/experience/ (bundled command) and /details/education/.
// Preserve the original error (including frozen transport errors) for stop and lock handling.
const failureStages = new WeakMap();
const interruptedProfiles = new WeakMap();
export async function readProfileFromPage(page, url, waitSeconds, options = {}) {
  const durations = {};
  let stage = 'basics';
  let started = performance.now();
  function advance(next) {
    const end = performance.now();
    durations[stage] = Math.round(end - started);
    started = end;
    stage = next;
  }
  try {
    const result = await collectProfile(page, url, waitSeconds, options, advance);
    return {...result,...collectionState(result)};
  } catch (error) {
    if (error && typeof error === 'object') {
      const failedStage = stage;
      advance(null);
      const snapshot = await options.inspectSession?.(page,error);
      failureStages.set(error, {
        ...(snapshot ? {session_diagnostic:snapshot} : {}),
        failed_stage: failedStage,
        ...(error.details?.portrait_stage ? {portrait_stage:error.details.portrait_stage} : {}),
        collection_timing_ms: durations,
        ...(error.details?.navigation_timings ? {navigation_timings:error.details.navigation_timings} : {}),
        ...(error.code === 'profile_identity_mismatch' && error.details?.page_identity_stage ? {
          identity_diagnostic: {
            stage: error.details.page_identity_stage,
            page_state: error.details.page_identity_state,
            pending_navigation_checks: error.details.pending_navigation_checks,
          },
        } : {}),
      });
    }
    throw error;
  }
}

const visitCallbacks = new WeakMap();
export function trackPageVisits(page, onVisit) {
  if (!onVisit) return page;
  const tracked = new Proxy(page, {get(target, key) {
    if (key === 'goto') return (...args) => { onVisit(); return target.goto(...args); };
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  visitCallbacks.set(tracked, onVisit);
  return tracked;
}

// Never select, focus or close the user's tab. A hidden predecessor can stall
// the next section's first paint. Allocate a scoped lease before dispatch.
async function createDetailPage(page, mode='background') {
  const {Page} = await import('@jackwener/opencli/browser/page');
  return new Page('site:linkedin:'+randomUUID(),120,page.contextId,mode,'adapter','ephemeral');
}

function isStaleDetailPage(error) {
  if (unknownExecutionReason(error) || riskReason(error) ||
      ['page_operation_timeout','bind_identity_mismatch'].includes(error?.code)) return false;
  const message = error?.message ?? String(error);
  return message.includes('stale page identity') || /^Page not found:\s*\S+\s*$/.test(message);
}

async function detailPageVisibility(page) {
  try {
    return await page.evaluate(() => document.visibilityState);
  } catch (error) {
    if (isStaleDetailPage(error)) {
      return 'stale';
    }
    throw error;
  }
}

// Reserve the adapter's idle slot before allocating the profile page. This
// keeps the candidate navigation off a recycled, potentially occluded tab.
export async function bindBlankHome(page) {
  if (!page.contextId || page.windowMode !== 'background' || page.surface !== 'adapter' ||
      page.siteSession !== 'ephemeral' || typeof page.newTab !== 'function' ||
      typeof page.setActivePage !== 'function' || page.getActivePage?.()) return null;
  const id = await page.newTab();
  if (typeof id !== 'string' || !id.trim()) fail('missing_homepage_target');
  page.setActivePage(id);
  if (page.getActivePage() !== id) fail('profile_identity_mismatch');
  return detailPageVisibility(page);
}

// OpenCLI can reuse an inactive tab. Select only the exact temporary adapter
// target returned by goto, never a tab index, user session or foreground window.
export async function prepareBackgroundHome(page, state) {
  if (state !== 'hidden' || !page.contextId || page.windowMode !== 'background' ||
      page.surface !== 'adapter' || page.siteSession !== 'ephemeral' ||
      typeof page.selectTab !== 'function') return null;
  const target = page.getActivePage?.();
  if (typeof target !== 'string' || !target.trim()) return null;
  await page.selectTab(target);
  if (page.getActivePage() !== target) fail('profile_identity_mismatch');
  return detailPageVisibility(page);
}

export function createDetailPagePool(create = createDetailPage) {
  let owned = null;
  return {
    async acquire(page) {
      if (owned) {
        if (await detailPageVisibility(owned) === 'visible') {
          return {page: owned, mode: 'reused_background'};
        }
        await this.close();
      }
      owned = await create(page);
      return {page: owned, mode: 'fresh_background'};
    },
    async close() {
      const previous = owned;
      owned = null;
      if (previous) await previous.closeWindow();
    },
  };
}

export async function withDetailPage(page, read, create = createDetailPage, pool, deadlineMs, isolateVisible=false) {
  const visibility = page.contextId ? await detailPageVisibility(page) : null;
  const needLease = visibility === 'stale' || (visibility === 'hidden' && page.windowMode !== 'foreground');
  const freshVisible = isolateVisible && page.windowMode === 'foreground' && Boolean(page.contextId);
  const lease = freshVisible ? {page:await create(page,'foreground'),mode:'fresh_foreground'} : needLease
    ? pool ? await pool.acquire(page) : {page: await create(page), mode: 'fresh_background'}
    : null;
  try {
    const tracked = lease ? trackPageVisits(lease.page, visitCallbacks.get(page)) : page;
    const detail = lease && deadlineMs ? stagePage(tracked,{deadlineMs,navigationTimeoutMs:40000}) : tracked;
    const result = await read(detail);
    try {
      await assertNoFatal(detail);
    } catch (error) {
      // A section adapter has already verified its page and produced a receipt.
      if (!result?.diagnostics || !isStaleDetailPage(error)) throw error;
      result.diagnostics.page_closed_after_read = true;
    }
    const mode=lease?.mode ?? 'reuse';
    if (result?.diagnostics) result.diagnostics.session_mode = mode;
    if (result && !Array.isArray(result) && result.trace) {
      result.session_mode=mode;
      result.pre_dispatch_visibility=visibility;
    }
    return result;
  } catch (error) {
    if (lease && pool && !freshVisible) await pool.close().catch(() => {});
    throw error;
  } finally {
    if (lease && (!pool || freshVisible)) await lease.page.closeWindow();
  }
}

export function missingDetailRoute(profile, home, key) {
  if (!['certifications','skills'].includes(key) || !home?.name || home.links?.[key] ||
      home.states?.[key]==='empty_section' ||
      !['hidden_stalled','hidden_timeout','timeout','core_ready_scroll_stalled','stable_with_unresolved_slots','education_deferred_homepage_partial','detail_routes_ready_homepage_partial'].includes(home.reason)) return null;
  const url=new URL(profile);
  if(url.origin!=='https://www.linkedin.com' || url.username || url.password ||
     !canonicalLinkedInProfileUrl(profile) || !/^\/in\/[^/]+\/?$/.test(url.pathname) ||
     /^\/in\/(me|ACo[^/]*)\/?$/i.test(url.pathname) || /[%](?:2f|5c)/i.test(url.pathname)) return null;
  return url.origin+url.pathname.replace(/\/$/,'')+'/details/'+key+'/';
}

async function collectProfile(page, url, waitSeconds, { getCommand, adaptive, certificates, skillsDetails, portrait, isolateVisible, educationWaitMs = 45000, detailPool, deadlineMs, freshHomepage = false }, advance) {
  const timingStart = Date.now();
  // Exclusive offsets inside basics. No extra browser calls.
  const phases = {};
  let previous = timingStart;
  const mark = key => {
    const now = Date.now();
    phases[key] = now - previous;
    previous = now;
  };
  if (deadlineMs) {
    const onVisit = visitCallbacks.get(page);
    page = stagePage(page,{deadlineMs,navigationTimeoutMs:40000});
    if (onVisit) visitCallbacks.set(page,onVisit);
  }
  // OpenCLI creates the actual tab on navigation. Do not dispatch an
  // evaluation against an unbound lease just to collect a diagnostic.
  const visibility = adaptive ? {
    after_creation: {state: freshHomepage ? 'not_materialized' : 'unobserved', ms: 0},
  } : null;
  if (visibility && freshHomepage) {
    const state = await bindBlankHome(page);
    if (state) visibility.after_creation = {state, ms: Date.now() - timingStart};
  }
  mark('bind');
  const navigationStarted = previous;
  await page.goto(url);
  mark('goto');
  const visibleState = await assertNoFatal(page);
  if (visibility) {
    visibility.after_navigation = {state: visibleState, ms: Date.now() - timingStart};
    const state = await prepareBackgroundHome(page, visibility.after_navigation.state);
    if (state) visibility.after_background_selection = {state, ms: Date.now() - timingStart};
  }
  mark('safety_and_visibility');
  await waitForProfile(page, waitSeconds);
  mark('readiness');
  const basics = await verifyProfileReference(page, url, await page.evaluate(buildProfileExtractionScript()));
  mark('extract_and_verify');
  const resolvedUrl = basics.profile_url;
  if (adaptive) {
    if (!url.includes('/in/ACo') && canonicalLinkedInProfileUrl(url)!==canonicalLinkedInProfileUrl(resolvedUrl)) fail('profile_identity_mismatch');
    const requestedDetails=[...(certificates?['certifications']:[]),...(skillsDetails?['skills']:[])];
    const home=await loadSections(page,resolvedUrl,deadlineMs,0,null,undefined,requestedDetails,true);
    if (!home.name || clean(home.name)!==clean(basics.name)) fail('profile_identity_mismatch');
    // SPA transitions may still expose the previous document's timings.
    if (!(home.document_navigation?.origin_ms >= navigationStarted)) home.document_navigation = null;
    const first = home.trace[0];
    visibility.first_observation = {
      state: first?.hidden === true ? 'hidden' : first?.hidden === false ? 'visible' : 'unobserved',
      ms: first?.ms ?? null,
      relative_to: 'homepage_observation_start',
    };
    Object.assign(basics,home.sections,{homepage:{...home, visibility_timeline:visibility, observed_at:new Date().toISOString()}});

  }
  mark('observation');
  const basicsMs = previous - timingStart;
  if (adaptive) basics.homepage.timing_ms = phases;
  let photoMs=0;
  if (adaptive && portrait) {
    advance('photo');
    const started=Date.now();
    basics.photo=await captureProfilePhoto(page,resolvedUrl,basics.name);
    photoMs=Date.now()-started;
  }
  if(adaptive&&!portrait)basics.photo={status:'unavailable',reason:'not_requested',profile_url:resolvedUrl};
  const deferred=[];
  let certificationMs=0;
  let skillsMs=0;
  for (const [key, enabled, field] of [
    ['certifications',certificates,'certification_detail'],['skills',skillsDetails,'skills_detail'],
  ]) {
    if (!enabled) continue;
    const expected=basics.homepage?.counts?.[key] ?? 0;
    const link=basics.homepage?.links?.[key];
    const route=missingDetailRoute(resolvedUrl,basics.homepage,key);
    if(route)deferred.push({key,field,route,expected});
    if (!link || new URL(link).origin!=='https://www.linkedin.com' || new URL(link).username || new URL(link).password || new URL(link).pathname.replace(/\/$/,'')!==new URL(resolvedUrl).pathname.replace(/\/$/,'')+'/details/'+key) {
      const homepage=basics.homepage;
      const observed=homepage?.states?.[key];
      const reason=link?'unverified_detail_link':
        observed==='empty_section'?'explicit_empty':
        homepage?.reason!=='stable'?'homepage_incomplete':'detail_link_not_observed';
      basics[field]={reason,cards:[]};
      continue;
    }
    advance(key);
    const started=Date.now();
    basics[field]=await withDetailPage(page,async detail=>{
      await detail.goto(link);
      return loadSections(detail,resolvedUrl,deadlineMs,expected,key,basics.homepage?.sections?.languages);
    },undefined,detailPool,deadlineMs,isolateVisible);
    if (key==='certifications') certificationMs=Date.now()-started;
    else skillsMs=Date.now()-started;
  }
  advance('experience');
  let experienceItems = [];
  let experienceDiagnostics = null;
  let experienceStatus = 'not_observed';
  let experienceCoverage = 'unknown';
  const experienceCommand = getCommand?.('linkedin/profile-experience');
  if (experienceCommand?.func) {
    const result = await withDetailPage(page, detail => experienceCommand.func(detail, {
      'profile-url': resolvedUrl, diagnostics: true,
      stopOnHiddenStall: detail.windowMode !== 'foreground',
    }), undefined, detailPool, deadlineMs, isolateVisible).catch(error => {
      if (error?.code === 'page_operation_timeout' && !riskReason(error)) {
        interruptedProfiles.set(error, {...basics, experience_status:'timeout', experience_coverage:'partial',
          experience_items:[], education_status:'not_observed', education_items:[]});
      }
      throw error;
    });
    if (!Array.isArray(result) && !Array.isArray(result?.items)) fail('invalid_section_payload');
    // Retain timing milestones without copying the full page or raw frames.
    if (result?.diagnostics) {
      const {navigation_timings, scroll} = result.diagnostics;
      experienceDiagnostics = {
        session_mode: result.diagnostics.session_mode,
        ...(result.diagnostics.page_closed_after_read ? {page_closed_after_read: true} : {}),
        navigation_timings: navigation_timings ?? null,
        rejected_rows: result.diagnostics.rejected_rows ?? [],
        ignored_inline_dates: result.diagnostics.ignored_inline_dates ?? [],
        scroll: scroll ? {
          reason: scroll.reason,
          frame_check: scroll.frame_check ?? null,
          full_observation: scroll.full_observation,
          observations: scroll.observations,
          scroll_writes: scroll.scroll_writes,
          scroll_budget_ms: scroll.scroll_budget_ms,
          reentered_bottom: scroll.reentered_bottom,
          deep_reentry: scroll.deep_reentry,
          last_sample: scroll.last_sample ?? scroll.samples?.at(-1) ?? null,
          ...(scroll.pagination_trace ? {pagination_trace: scroll.pagination_trace} : {}),
          ...(scroll.budget_extensions?.length ? {budget_extensions: scroll.budget_extensions.map(
            ({observed_ms, budget_ms, reason}) => ({observed_ms, budget_ms, ...(reason ? {reason} : {})}),
          )} : {}),
          ...(scroll.samples ? {loading_milestones: scroll.samples.filter((sample, index, samples) => {
            const previous = samples[index - 1];
            return !previous || sample.busy !== previous.busy
              || sample.card_count !== previous.card_count || sample.list_tail !== previous.list_tail;
          })} : {}),
        } : null,
      };
    }
    experienceItems = Array.isArray(result) ? result : result.items;
    experienceStatus = Array.isArray(result) ? 'observed' : result?.status ?? 'not_observed';
    experienceCoverage = Array.isArray(result) ? 'unknown' : result?.coverage ?? 'unknown';
  }

  experienceItems=reconcileRoles(experienceItems);
  const fieldIssues=experienceItems.flatMap((item,index)=>{
    const {missing}=roleFields(item);
    return missing.length?[{index:index+1,missing}]:[];
  });
  if(fieldIssues.length){
    experienceDiagnostics={...experienceDiagnostics,field_issues:fieldIssues};
    if(['complete','likely_complete','ok','observed'].includes(experienceStatus))experienceStatus='parser_miss';
  }
  const experienceMs = Date.now() - timingStart - basicsMs - certificationMs - skillsMs - photoMs;
  advance('education');
  const educationCommand = getCommand?.('hunter-linkedin/profile-education');
  const verified = { ...basics, experience_items:experienceItems, experience_status:experienceStatus,
    experience_coverage:experienceCoverage, experience_diagnostics:experienceDiagnostics,
    experience:experienceText(experienceItems) || clean(basics.experience) };
  let education;
  try {
    education = await withDetailPage(page, detail => educationCommand?.func
    ? educationCommand.func(detail, {'profile-url':resolvedUrl,diagnostics:true,'wait-ms':educationWaitMs,stopOnHiddenStall:detail.windowMode!=='foreground'})
    : readEducation(detail,resolvedUrl,{maxWaitMs:educationWaitMs,stopOnHiddenStall:detail.windowMode!=='foreground'}), undefined, detailPool, deadlineMs, isolateVisible);
  } catch (error) {
    if (error?.code === 'page_operation_timeout' && !riskReason(error)) {
      interruptedProfiles.set(error, {...verified, education_status:'timeout', education_coverage:'partial',
        education_items:[], education:'', education_diagnostics:{wait_timed_out:true,
          timeout_stage:error.details?.timeout_stage,timings:error.details?.timings,
          last_verified_items:error.details?.last_verified_items ?? []}});
    }
    throw error;
  }
  if (education?.status === 'network_error') fail('network_error','Education page reported a network error');
  if (!education || !Array.isArray(education.items) || !['ok','empty_section','not_rendered','parser_miss'].includes(education.status)) fail('invalid_section_payload');

  const detailText=education.items.map(item=>item.raw_text).filter(Boolean).join(' | ');
  const summaryText=!detailText && ['not_rendered','parser_miss'].includes(education.status)
    ? clean(basics.education) : '';
  const output = {
    ...verified,
    collection_timing_ms: {basics:basicsMs, photo:photoMs, certifications:certificationMs, skills:skillsMs, experience:experienceMs, education:Date.now()-timingStart-basicsMs-experienceMs-certificationMs-skillsMs-photoMs},
    education: detailText || summaryText,
    education_text_source: detailText ? 'detail' : summaryText ? 'homepage_summary' : null,
    education_text_url: detailText ? education.source_url : summaryText ? resolvedUrl : null,
    education_status: education.status,
    education_coverage: education.coverage,
    education_source_url: education.source_url,
    education_diagnostics: education.diagnostics,
    education_items: education.items,
  };
  // Optional routes never consume the budget for experience or education.
  for(const {key,field,route,expected} of deferred){
    if(deadlineMs && Date.now()>=deadlineMs)break;
    advance(key);
    const started=Date.now();
    try {
      const result=await withDetailPage(page,async detail=>{
        await detail.goto(route);
        return loadSections(detail,resolvedUrl,deadlineMs,expected,key,basics.homepage.sections.languages);
      },undefined,detailPool,deadlineMs,isolateVisible);
      output[field]={...result,expected:result.expected||null,route_source:'verified_profile_path'};
    } catch(error) {
      if(error?.code==='page_operation_timeout' && !riskReason(error))interruptedProfiles.set(error,output);
      throw error;
    }
    output.collection_timing_ms[key]=Date.now()-started;
  }
  return output;
}

export async function runProfileBatch({ page, urls, outputDir, resumeFile, waitSeconds = 8, limit, readProfile, pacer = null, sleep = sleepMs, budgetMs = 0, now = Date.now, accountProfile, stateRoot, onProgress = event => process.stderr.write(JSON.stringify(event) + "\n") } = {}) {
  if (!readProfile && !page) fail('browser_session_required');
  if (!Array.isArray(urls) || !urls.length) fail('profile_urls_required');
  if (accountProfile) {
    return withProfileLock(accountProfile, () => runLockedBatch({page, urls, outputDir, resumeFile, waitSeconds, limit, readProfile, pacer, sleep, budgetMs, now, accountProfile, stateRoot, onProgress}), undefined, {stateRoot});
  }
  return runLockedBatch({page, urls, outputDir, resumeFile, waitSeconds, limit, readProfile, pacer, sleep, budgetMs, now, onProgress});
}

async function runLockedBatch({page, urls, outputDir, resumeFile, waitSeconds, limit, readProfile, pacer, sleep, budgetMs, now, accountProfile, stateRoot, onProgress}) {
  const selected = [...new Set(urls.map(normalizeProfileUrl))].slice(0, Number.isInteger(limit) ? limit : undefined);
  fs.mkdirSync(outputDir, { recursive: true });
  if (accountProfile) {
    const binding = path.join(outputDir,'review-profile.json');
    try { fs.writeFileSync(binding,JSON.stringify(accountProfile),{flag:'wx',mode:0o600}); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (JSON.parse(fs.readFileSync(binding,'utf8')) !== accountProfile) fail('review_profile_mismatch');
    }
  }
  const checkpoint = resumeFile ?? path.join(outputDir, 'checkpoint.jsonl');
  // Append as we go so a kill, auth wall or budget stop never loses already-read bodies.
  const rowsFile = path.join(outputDir, 'profiles.jsonl');
  fs.appendFileSync(rowsFile, "");
  const persisted = new Map(readProfileRows(rowsFile).map(row => [row.requested_profile_url ?? row.profile_url, row]));
  try { for (const row of JSON.parse(fs.readFileSync(path.join(outputDir, 'profiles.json'), 'utf8'))) if (!persisted.has(row.requested_profile_url ?? row.profile_url)) persisted.set(row.requested_profile_url ?? row.profile_url, row); } catch { /* append log remains authoritative */ }
  const done = readCheckpoint(checkpoint, persisted);
  const missingBodies = selected.filter(url => ['ok','partial'].includes(done.get(url)) && !persisted.has(url));
  // A success checkpoint without its body is not a completed read.
  for (const url of missingBodies) done.delete(url);
  const ledger = accountProfile ? readState(accountProfile,'activity',stateRoot) ?? {attempts:done.size, page_visits:0, next_at:0} : null;
  if (ledger?.in_flight) throw Error('review_interrupted_inspect_before_resume');
  if (ledger && pacer?.preset && ledger.schedule && ledger.preset === pacer.preset)
    pacer = createPacer({preset:pacer.preset, schedule:ledger.schedule});
  const persist = () => saveState(accountProfile,'activity',ledger,stateRoot);
  // Only a top-card verified reference may stand in for its public URL.
  const canonicalRows = new Map();
  function rememberReference(row) {
    const requested = row.requested_profile_url;
    if (!requested || !row.identity_resolution || row.identity_resolution.url !== row.profile_url) return;
    const id = new URL(normalizeProfileUrl(requested)).pathname.split('/')[2];
    if (validateResolvedProfile({id,lookup_url:requested},row.identity_resolution))
      canonicalRows.set(normalizeProfileUrl(row.profile_url),row);
  }
  for (const [url,row] of persisted) {
    if (['ok','partial'].includes(done.get(url)) && row.requested_profile_url === url) rememberReference(row);
  }
  const checkpointUrls = new Set(done.keys());
  const reusedUrls = new Set();
  const pending = selected.filter(url => !done.has(url));
  function validateRow(row,url) {
      if (!row || normalizeProfileUrl(row.requested_profile_url ?? row.profile_url) !== url) fail("profile_identity_mismatch");
      if (normalizeProfileUrl(row.profile_url) !== url) {
        const id = new URL(url).pathname.split('/')[2];
        if (!validateResolvedProfile({id,lookup_url:url},row.identity_resolution) || row.identity_resolution.url !== row.profile_url) fail('profile_identity_mismatch');
      }
      Object.assign(row, profileContent(row), collectionState(row), {current_employment: resolveCurrentEmployment(row)});
  }
  const rows = [];
  const failureTimings = new Map();
  let stopped = null;
  let pacingWaitMs = 0;
  let processed = 0;
  const runStarted = now();
  const readOne = readProfile ?? (url => readProfileFromPage(page, url, waitSeconds));
  for (const [index, url] of pending.entries()) {
    const prior = canonicalRows.get(url);
    if (prior) {
      const status = collectionState(prior).collection_status;
      done.set(url,status);
      reusedUrls.add(url);
      processed++;
      onProgress({event:'profile_reused',profile_url:url,source:prior.requested_profile_url,status});
      continue;
    }
    const wait = ledger ? {ms:Math.max(0,ledger.next_at-now()),kind:ledger.wait_kind ?? 'gap'} : pacer ? pacer.delayBefore(index) : { ms: 0, kind: 'none' };
    // Stop before burning a pacing pause that would overrun the command budget:
    // the caller resumes from the checkpoint in a fresh process.
    if (budgetMs > 0 && (index > 0 || ledger) && now() - runStarted + Math.max(0, wait.ms) >= budgetMs) {
      stopped = 'time_budget';
      break;
    }
    if (wait.ms > 0) {
      const waitStarted = now();
      await sleep(wait.ms);
      const waitedMs = Math.max(0, now()-waitStarted);
      pacingWaitMs += waitedMs;
      onProgress({event:'profile_pacing_wait', kind:wait.kind, planned_ms:wait.ms, elapsed_ms:waitedMs});
      // A suspended machine or a delayed timer may wake much later than planned.
      // Recheck before dispatching another profile even if the planned wait fit.
      if (budgetMs > 0 && now() - runStarted >= budgetMs) {
        stopped = 'time_budget';
        break;
      }
    }
    if (ledger) {
      ledger.attempts++;
      ledger.in_flight = url;
      ledger.in_flight_pid = process.pid;
      ledger.in_flight_host = os.hostname();
      ledger.checkpoint = path.resolve(checkpoint);
      ledger.last_access = now();
      ledger.schedule = pacer?.schedule;
      ledger.preset = pacer?.preset;
      const reserve = pacer?.delayBefore(ledger.attempts) ?? {ms:0,kind:'none'};
      ledger.wait_kind = reserve.kind;
      ledger.wait_ms = reserve.ms;
      ledger.next_at = now() + reserve.ms;
      persist();
    }
    processed += 1;
    const started = Date.now();
    let outcomeUnknown = false;
    onProgress({event:"profile_started",profile_url:url,index:processed,total:pending.length});
    try {
      const row = await readOne(url, () => {
        if (ledger) { ledger.page_visits++; ledger.last_access=now(); persist(); }
      });
      validateRow(row,url);
      rememberReference(row);
      const status = row.collection_status;
      rows.push(row);
      fs.appendFileSync(rowsFile, JSON.stringify(row) + '\n');
      fs.appendFileSync(checkpoint, JSON.stringify({ profile_url: url, status, incomplete_sections:row.incomplete_sections, wait_ms: wait.ms, wait_kind: wait.kind, duration_ms: Date.now() - started }) + '\n');
      done.set(url, status);
      onProgress({event:'profile_completed',profile_url:url,status,incomplete_sections:row.incomplete_sections,duration_ms:Date.now()-started});
    } catch (error) {
      const stopCodes = new Set(['page_operation_timeout', 'max_attempts_exhausted', 'command_result_unknown', 'command_lost', 'result_evicted']);
      let cause = error;
      const seen = new Set();
      while (cause && typeof cause === 'object' && !seen.has(cause) && !stopCodes.has(cause.code)) {
        seen.add(cause);
        cause = cause.cause;
      }
      const unknown = unknownExecutionReason(error);
      const code = stopCodes.has(cause?.code) ? cause.code : unknown ?? error?.code ?? 'profile_read_failed';
      outcomeUnknown = Boolean(unknown) || (stopCodes.has(code) && !expiredBeforeDispatch(error));
      const errorMessage = String(error?.message ?? '').slice(0, 200);
      const diagnostic = {...failureStages.get(error)};
      if (code === 'page_operation_timeout') {
        diagnostic.page_timeout = {stage:cause?.details?.stage, budget_ms:cause?.details?.budget_ms,
          dispatch:expiredBeforeDispatch(error) ? 'not_sent' : 'outcome_unknown'};
      }
      const saved = interruptedProfiles.get(error);
      let status = 'failed';
      if (saved && ['experience','education','certifications','skills'].includes(diagnostic.failed_stage) && code === 'page_operation_timeout') {
        const partial = normalizeRow({...saved,collection_timing_ms:diagnostic.collection_timing_ms},url);
        validateRow(partial,url);
        fs.appendFileSync(rowsFile, JSON.stringify(partial)+'\n');
        rows.push(partial);
        status = 'partial';
      }
      done.set(url,status);
      if (diagnostic.failed_stage) failureTimings.set(url, diagnostic);
      onProgress({event:'profile_completed',profile_url:url,status,error:code,...diagnostic});
      fs.appendFileSync(checkpoint, JSON.stringify({ profile_url: url, status, error: code, error_message: errorMessage, ...diagnostic, wait_ms: wait.ms, wait_kind: wait.kind, duration_ms: Date.now() - started }) + '\n');
      const risk = riskReason(error);
      if (ledger && risk) pauseReview(accountProfile,risk,stateRoot);
      if (risk || outcomeUnknown || code === 'profile_identity_mismatch' || code === 'bind_identity_mismatch' || ['not_logged_in', 'verification_required', 'AUTH_REQUIRED', 'network_error', 'page_operation_timeout', 'command_result_unknown', 'command_lost', 'result_evicted'].includes(code) || /not logged in|authwall|checkpoint|login|AUTH_REQUIRED/i.test(error?.message ?? '')) {
        stopped = risk ?? (code === 'profile_read_failed' ? 'not_logged_in' : code);
        break;
      }
    } finally {
      if (ledger) {
        ledger.next_at = now() + ledger.wait_ms;
        if (!outcomeUnknown) { ledger.in_flight = null; ledger.in_flight_pid = null; ledger.in_flight_host = null; }
        persist();
      }
    }
  }
  const resultsFile = path.join(outputDir, 'profiles.json');
  const existing = (() => {
    try {
      const parsed = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  })();
  const merged = new Map(existing.map(row => [row.requested_profile_url ?? row.profile_url, row]));
  // The append log is authoritative: it also holds rows from runs that were killed
  // before profiles.json was rewritten.
  for (const row of readProfileRows(rowsFile)) merged.set(row.requested_profile_url ?? row.profile_url, row);
  for (const row of rows) merged.set(row.requested_profile_url ?? row.profile_url, row);
  for (const url of reusedUrls) {
    const prior = canonicalRows.get(url);
    const source = merged.get(prior.requested_profile_url);
    merged.set(prior.requested_profile_url,{...source,requested_profile_urls:[...new Set([...(source.requested_profile_urls ?? []),url])]});
  }
  const people = new Map();
  for (const row of merged.values()) {
    const key = normalizeProfileUrl(row.profile_url);
    const prior = people.get(key);
    people.set(key, {...prior, ...row,
      profile_reference: row.profile_reference ?? prior?.profile_reference,
      identity_resolution: row.identity_resolution ?? prior?.identity_resolution,
      requested_profile_urls: [...new Set([...(prior?.requested_profile_urls ?? []), ...(row.requested_profile_urls ?? []), row.requested_profile_url ?? row.profile_url])],
    });
  }
  const uniqueProfiles = [...people.values()].map(row => ({...row, ...profileContent(row), ...collectionState(row), current_employment: resolveCurrentEmployment(row)}));
  fs.writeFileSync(resultsFile, JSON.stringify(uniqueProfiles, null, 2) + '\n');
  const outcomes = selected.map(profile_url => {
    const row = reusedUrls.has(profile_url) ? canonicalRows.get(profile_url) : merged.get(profile_url);
    const state = row && collectionState(row);
    return {
      profile_url, ...failureTimings.get(profile_url),
      experience_status:row?.experience_status ?? 'not_observed',
      education_status:row?.education_status ?? 'not_observed',
      content_status:row && profileContent(row).content_status,
      experience_coverage:row?.experience_coverage ?? 'unknown',
      education_coverage:row?.education_coverage ?? 'unknown',
      incomplete_sections:state?.incomplete_sections ?? ['experience','education'],
      status:state?.collection_status ?? (done.get(profile_url)==='failed' ? 'failed' : 'not_processed'),
    };
  });
  const elapsedMs = Math.max(0, now() - runStarted);
  const summary = {
    handoff_version: 1,
    pacing_preset:pacer?.preset ?? (pacer ? 'custom' : 'none'),
    pacing_wait_ms:pacingWaitMs,
    budget_scope:'between_profiles',
    budget_ms:budgetMs,
    elapsed_ms:elapsedMs,
    budget_exceeded:budgetMs>0 && elapsedMs>budgetMs,
    collection_status: stopped || outcomes.some(o=>o.status !== 'ok') ? 'partial' : 'ok',
    experience_incomplete:outcomes.filter(o=>o.incomplete_sections.includes('experience')).map(o=>o.profile_url),
    partial_profiles:outcomes.filter(o=>o.status==='partial').map(o=>o.profile_url),
    education_incomplete:outcomes.filter(o=>o.incomplete_sections.includes('education')).map(o=>o.profile_url),
    outcomes,
    failed_profiles: outcomes.filter(row => row.status === 'failed').map(row => row.profile_url),
    unprocessed_profiles: outcomes.filter(row => row.status === 'not_processed').map(row => row.profile_url),
    checkpoint_missing_bodies: missingBodies,
    selected_results_total: outcomes.filter(row => ['ok','partial'].includes(row.status)).length,
    selected_complete_total: outcomes.filter(row => row.status === 'ok').length,
    requested: selected.length,
    account_activity: ledger,
    recovery_required: Boolean(ledger?.in_flight),
    recovery_reason: ledger?.in_flight ? stopped : null,
    pending_before_run: pending.length,
    reused_verified_urls: [...reusedUrls],
    resumed_from_checkpoint: selected.filter(url => ['ok','partial'].includes(done.get(url))
      && checkpointUrls.has(reusedUrls.has(url) ? canonicalRows.get(url).requested_profile_url : url)).length,
    skipped_failed_from_checkpoint: selected.filter(url => done.get(url) === 'failed' && !pending.includes(url)).length,
    read_ok: rows.filter(row => row.collection_status === 'ok' && row.content_status === 'content_observed').length,
    content_unavailable_profiles: outcomes.filter(row => row.content_status === 'content_unavailable').map(row => row.profile_url),
    results_total: uniqueProfiles.length,
    stopped: stopped,
    remaining_after_run: pending.length - processed,
    checkpoint,
    rows_log: rowsFile,
    output_dir: outputDir,
  };
  fs.writeFileSync(path.join(outputDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  onProgress({event:'batch_completed', collection_status:summary.collection_status, stopped, remaining_after_run:summary.remaining_after_run, budget_scope:summary.budget_scope, elapsed_ms:elapsedMs, budget_exceeded:summary.budget_exceeded});
  return { rows, summary, profiles: uniqueProfiles };
}

cli({
  site: 'hunter-linkedin',
  name: 'profile-read-batch',
  // Inline detail readers inherit the batch page, not their command defaults.
  siteSession: 'ephemeral',
  defaultWindowMode: 'background',
  description: '单个浏览器会话内顺序读取多个 LinkedIn 主页，逐条写检查点；中断后用同一输出目录续读',
  domain: 'www.linkedin.com',
  access: 'read',
  browser: true,
  // The first profile navigation follows input validation and the account lock.
  navigateBefore: false,
  strategy: Strategy.COOKIE,
  args: [
    { name: 'input', type: 'string', required: true, help: 'JSON 文件，字段 profile_urls[]（可选 output、resume、wait_seconds、education_wait_ms、profile_photo（默认 true）、skills_details、certification_details、limit）' },
    { name: 'output', type: 'string', required: false, help: '结果与检查点目录；默认 ~/.hunter/channels/linkedin/profile-batch' },
    { name: 'resume', type: 'string', required: false, help: '已有检查点文件；默认输出目录下的 checkpoint.jsonl' },
    { name: 'wait', type: 'number', required: false, help: '主页身份初检上限秒数，默认 8；就绪后立即读取' },
    { name: 'education-wait-ms', type: 'int', help: '每人教育详情导航与观察预算（1–60000 毫秒，默认 45000）' },
    { name: 'limit', type: 'number', required: false, help: '本次最多读取人数' },
    { name: 'pacing', type: 'string', required: false, help: '读取节奏：steady（稳健，默认 5–15 秒）/ conservative（45–90 秒）/ standard（15–25 秒）/ none' },
    { name: 'budget', type: 'int', required: false, help: '开始下一人前检查的时间预算秒数，正在读取的人完成后停止并保留检查点；默认 240' },
    { name: 'timeout', type: 'int', default: 300, help: '浏览器命令超时秒数；节奏等待计入该预算，默认 300' },
  ],
  func: async (page, args) => {
    if (!page) fail('browser_session_required');
    const file = path.resolve(args.input);
    if (!fs.existsSync(file)) fail('input_file_missing');
    const input = readJsonFile(file);
    const outputDir = path.resolve(args.output ?? input.output ?? path.join(process.env.HUNTER_DATA_DIR || path.join(os.homedir(), '.hunter'), 'channels', 'linkedin', 'profile-batch'));
    // Detail reading is anchor-based: main page for basics, /details/experience/ and
    // /details/education/ for the structured lists (bounded homepage observation).
    const { getRegistry } = await import('@jackwener/opencli/registry');
    const waitSeconds = args.wait ?? input.wait_seconds ?? 8;
    const educationWaitMs = args['education-wait-ms'] ?? input.education_wait_ms ?? 45000;
    if (!Number.isInteger(educationWaitMs) || educationWaitMs < 1 || educationWaitMs > 60000) fail('invalid_education_wait_ms');
    const preset = String(args.pacing ?? input.pacing ?? DEFAULT_PACING);
    const pacer = preset === 'none' ? null : createPacer({ preset });
    const budgetSeconds = Number(args.budget ?? input.budget_seconds ?? 240);
    if (!Number.isInteger(budgetSeconds) || budgetSeconds < 1) fail('invalid_budget');
    if (!page.contextId) fail('explicit_bridge_profile_required');
    // Share one page-operation deadline across all profiles, including leased detail tabs.
    const seconds = Number(args.timeout ?? 300);
    if (!Number.isInteger(seconds) || seconds < 1) fail('invalid_timeout');
    // OpenCLI adds 30s of runtime padding. Charge startup and bridge wait to our own
    // command clock instead of starting another full timeout after dispatch.
    const remainingMs = Math.floor(seconds * 1000 - process.uptime() * 1000);
    if (remainingMs <= 0) fail('batch_deadline_before_dispatch');
    const deadlineMs = Date.now() + remainingMs;
    const detailPool = createDetailPagePool();
    const scopedBackground = page.windowMode === 'background' && page.surface === 'adapter' &&
      page.siteSession === 'ephemeral' && typeof page.newTab === 'function';
    const readProfile = async (url, onVisit) => {
      const started = Date.now();
      const isolateVisible = input.isolate_visible_details === true;
      if (scopedBackground && !page.getActivePage?.()) await bindBlankHome(stagePage(page,{deadlineMs}));
      const home = scopedBackground ? await createDetailPage(page) : isolateVisible && page.windowMode === 'foreground'
        ? await createDetailPage(page,'foreground') : page;
      const prepareMs = Date.now() - started;
      let row;
      try {
        row = normalizeRow(
          await readProfileFromPage(trackPageVisits(home, onVisit), url, waitSeconds, { adaptive:true, freshHomepage:home !== page, certificates:input.certification_details === true, skillsDetails:input.skills_details === true, portrait:input.profile_photo !== false, isolateVisible, getCommand: name => getRegistry().get(name), educationWaitMs, detailPool, deadlineMs, inspectSession:inspectFailedSession }),
          url,
        );
      } finally {
        const cleanupStart = Date.now();
        if (home !== page) await home.closeWindow();
        if (row?.homepage) row.homepage.window_timing_ms = {prepare:prepareMs,cleanup:Date.now()-cleanupStart};
      }
      return row;
    };
    try {
      const result = await runProfileBatch({
        page,
        accountProfile:page.contextId,
        urls: input.profile_urls,
        outputDir,
        resumeFile: args.resume ? path.resolve(args.resume) : input.resume ? path.resolve(input.resume) : undefined,
        waitSeconds,
        limit: args.limit ?? input.limit,
        readProfile,
        pacer,
        budgetMs: Math.min(budgetSeconds * 1000,remainingMs),
      });
      return result.rows;
    } finally {
      await detailPool.close();
    }
  },
});

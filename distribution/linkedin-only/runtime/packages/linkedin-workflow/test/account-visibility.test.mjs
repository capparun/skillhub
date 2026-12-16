import test from 'node:test';
import assert from 'node:assert/strict';
import { accountCheck } from '../src/account-check.mjs';

const input = { profile: 'fixture', expected_identity: 'Test Account' };
const header = '[1]<button id=hue-menu-trigger-test>\n  <span />\n  <span>Test Account</span>';
const workspace = [
  'title: Sales Navigator',
  'href=/sales/search/people?viewAllFilters=true',
  'href=/sales/search/company?viewAllFilters=true',
].join('\n');

function fixture({ disconnected = false, delayedCompanyHeader = false, redirectCompany = false } = {}) {
  let url;
  const visits = [];
  const activations = [];
  const transport = {
    profiles: async () => ({ profiles: [{ contextId: input.profile, connected: !disconnected }] }),
    open: async target => { url = target; visits.push(target); },
    state: async () => {
      if (url.endsWith('/feed/')) {
        return {
          url: url + 'foryou/',
          snapshot: '<aside aria-label=Sidebar />\n  <a href=/in/fixture/ />',
        };
      }
      const company = url.includes('/search/company') && activations.includes(url);
      const controls = company ? [
        'placeholder=Search keywords',
        'Expand Company headcount filter',
        'Expand Headquarters location filter',
        'Expand Industry filter',
      ].join('\n') : '';
      const companyWaiting = delayedCompanyHeader && url.includes('/search/company') && !company;
      const observedUrl = companyWaiting && redirectCompany ? 'https://www.linkedin.com/premium/' : url;
      return { url: observedUrl, snapshot: [companyWaiting ? '' : header, url.endsWith('/sales/') ? workspace : controls].join('\n') };
    },
    readPageVisibility: async () => ({ url, visibility: 'hidden' }),
    activateSearchPage: async () => {
      activations.push(url);
      return { url, visible: url.includes('/search/company'), focused: false, ready_state: 'complete' };
    },
  };
  return { transport, visits, activations };
}

test('activates each hidden search page at most once and reports permissions separately', async () => {
  const { transport, activations } = fixture();
  const report = await accountCheck(input, transport, { attempts: 2, delay: 0 });
  assert.deepEqual(activations.map(url => new URL(url).pathname), [
    '/sales/search/company',
    '/sales/search/people',
  ]);
  assert.equal(report.account_binding.status, 'observed');
  assert.equal(report.salesnav_access.status, 'available');
  assert.equal(report.account_search_access.status, 'available');
  assert.deepEqual(report.lead_search_access, { status: 'unknown', reason: 'window_not_visible' });
  assert.equal(report.next_action, 'make_opencli_chrome_window_visible');
  assert.deepEqual(report.evidence.find(entry => entry.capability === 'lead_search_access').activation, {
    same_page: true, visible: false, focused: false, ready_state: 'complete',
  });
});

test('does not visit Sales Navigator when the selected profile is disconnected', async () => {
  const { transport, visits, activations } = fixture({ disconnected: true });
  const report = await accountCheck(input, transport, { sleep: async () => {} });
  assert.equal(report.salesnav_access.reason, 'profile_not_connected');
  assert.deepEqual(visits, []);
  assert.deepEqual(activations, []);
});

test('waits for the selected profile when another profile connects first', async () => {
  const { transport, visits } = fixture();
  const listProfiles = transport.profiles;
  let checks = 0;
  transport.profiles = async () => {
    checks++;
    assert.deepEqual(visits, []);
    return checks < 6
      ? { profiles: [{ contextId: 'another-profile', connected: true }] }
      : listProfiles();
  };
  const report = await accountCheck(input, transport, { sleep: async () => {} });
  assert.equal(checks, 6);
  assert.equal(report.salesnav_access.status, 'available');
});

test('can activate an owned search tab before its account header renders', async () => {
  const { transport, activations } = fixture({ delayedCompanyHeader: true });
  const report = await accountCheck(input, transport, { attempts: 2, sleep: async () => {} });
  assert.equal(new URL(activations[0]).pathname, '/sales/search/company');
  assert.equal(report.account_search_access.status, 'available');
});

test('does not activate a redirected page with no account header', async () => {
  const { transport, activations } = fixture({ delayedCompanyHeader: true, redirectCompany: true });
  const report = await accountCheck(input, transport, { attempts: 2, sleep: async () => {} });
  assert.deepEqual(activations, []);
  assert.equal(report.identity_match, null);
  assert.equal(report.account_search_access.status, 'unknown');
});

test('allows the activated search page to become visible within the remaining observation budget', async () => {
  const { transport, activations } = fixture();
  const state = transport.state;
  const readVisibility = transport.readPageVisibility;
  let leadObservations = 0;
  transport.readPageVisibility = async context => {
    const observation = await readVisibility(context);
    return observation.url.includes('/search/people') && leadObservations >= 3
      ? { ...observation, visibility: 'visible' }
      : observation;
  };
  transport.state = async context => {
    const observed = await state(context);
    if (!observed.url.includes('/search/people')) return observed;
    if (++leadObservations < 3) return observed;
    return {
      ...observed,
      snapshot: [header, 'placeholder=Search keywords', 'Expand Current company filter',
        'Expand Geography filter', 'Expand Current job title filter'].join('\n'),
    };
  };
  const report = await accountCheck(input, transport, { attempts: 3, sleep: async () => {} });
  assert.equal(leadObservations, 3);
  assert.equal(activations.filter(url => url.includes('/search/people')).length, 1);
  assert.equal(report.lead_search_access.status, 'available');
});

test('hidden second page resumes when visible and preserves a cursor when still hidden', async t => {
  const { collectPages, queryFingerprint } = await import('../src/pagination.mjs');
  const query = '(keywords:Microsoft)';
  const url = new URL('https://www.linkedin.com/sales/search/company');
  url.searchParams.set('query', query);
  url.searchParams.set('page', '2');
  const task = {
    search_type: 'account', expected_identity: input.expected_identity, filters: {},
    keywords: 'Microsoft', binding: {}, query, page: 2,
    results: [{ id: '9', hits: [{page: 1, position: 1}] }],
    covered: {'1:0': '9'}, completed_pages: [1],
    query_fingerprint: queryFingerprint(query, 'account', {}),
  };
  let activations = 0;
  let visibilityChecks = 0;
  const transport = {
    readSearchFrame: async () => ({
      url: url.href, identity: input.expected_identity, ready: true,
      keywords: 'Microsoft', visibility: visibilityChecks === 2 ? 'visible' : 'hidden',
      page_label: 'Page 2 of 2', current_page: 'Page 2', next_enabled: false, total_text: '2 results',
      slots: [visibilityChecks === 2 ? { index: 0, name: 'Microsoft', href: '/sales/company/1' } : { index: 0 }],
    }),
    scrollResultSlot: async () => ({ dispatched: true }),
    activateSearchPage: async () => { activations++; return { url: url.href, visible: false }; },
    readPageVisibility: async () => ({ url: url.href, visibility: ++visibilityChecks === 2 ? 'visible' : 'hidden' }),
  };
  const result = await collectPages(task, transport, {}, { limit: 2, sleep: async () => {} });
  assert.equal(activations, 1);
  assert.equal(visibilityChecks, 2);
  assert.deepEqual(result.results.map(row => row.id), ['9', '1']);
  assert.equal(result.card_recovery.page, 2);
  assert.deepEqual(result.card_recovery.visibility_checks, [
    {same_page:true,visible:false}, {same_page:true,visible:false}, {same_page:true,visible:true},
  ]);
  assert.equal(result.interruption, undefined);

  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'hunter-hidden-checkpoint-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { readCheckpoint } = await import('../src/checkpoints.mjs');
  visibilityChecks = 0;
  const hidden = await collectPages(task, {
    ...transport,
    readSearchFrame: async () => ({ ...await transport.readSearchFrame(), slots: [] }),
    readPageVisibility: async () => ({ url: url.href, visibility: 'hidden' }),
    scrollResultSlot: async () => assert.fail('No slot exists to scroll to'),
  }, {}, { limit: 2, sleep: async () => {}, checkpointOptions: { root } });
  assert.equal(activations, 2);
  assert.equal(hidden.new_count, 0);
  assert.equal(hidden.interruption.code, 'window_not_visible');
  assert.equal(hidden.interruption.next_action, 'make_opencli_chrome_window_visible');
  assert.equal(hidden.interruption.recovery, 'resume_with_same_account_and_query');
  const saved = await readCheckpoint(hidden.cursor, { root });
  assert.equal(saved.page, 2);
  assert.deepEqual(saved.results, task.results);

  const moved = await collectPages(task, {
    ...transport,
    readPageVisibility: async () => ({
      url: 'https://www.linkedin.com/sales/search/company?page=3',
      visibility: 'visible',
    }),
  }, {}, { limit: 2, sleep: async () => {}, checkpointOptions: { root } });
  assert.equal(moved.new_count, 0);
  assert.equal(moved.interruption.code, 'page_changed');
  assert.deepEqual(moved.card_recovery.visibility_checks, [
    {same_page:true,visible:false}, {same_page:false,visible:true},
  ]);
  assert.equal(moved.interruption.next_action, undefined);
  const original = await readCheckpoint(moved.cursor, { root });
  assert.equal(original.page, 2);
  assert.equal(original.query_fingerprint, task.query_fingerprint);
  assert.deepEqual(original.results, task.results);
});

test('resume verifies identity and workspace before validating the exact saved query page', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { queryFingerprint, searchPage } = await import('../src/pagination.mjs');
  const { saveCheckpoint } = await import('../src/checkpoints.mjs');
  const root = await mkdtemp(join(tmpdir(), 'hunter-resume-visibility-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const binding = { ...input, expected_profile_url: 'https://www.linkedin.com/in/fixture/' };
  const query = '(keywords:Microsoft)';
  const task = {
    ...binding, search_type: 'account', filters: {}, binding, keywords: 'Microsoft', query, page: 2,
    query_fingerprint: queryFingerprint(query, 'account', binding),
    results: [{id:'9',hits:[]}], covered: {'1:0':'9'}, completed_pages: [1],
  };
  const cursor = await saveCheckpoint(task, { root });
  const {transport, visits} = fixture();
  transport.readSearchFrame = async () => ({
    url: visits.at(-1), identity: input.expected_identity, ready: true, keywords: 'Microsoft',
    page_label: 'Page 2 of 2', current_page: 'Page 2', next_enabled: false, total_text: '2 results',
    slots: [{ index: 0, name: 'Microsoft', href: '/sales/company/1' }],
  });
  const result = await searchPage({...binding,cursor,limit:2},transport,{checkpointOptions:{root},sleep:async()=>{}});
  assert.deepEqual(result.results.map(row=>row.id),['9','1']);
  assert.equal(visits.filter(url=>url.includes('/search/company')).length,1);
  assert.equal(new URL(visits.at(-1)).searchParams.get('page'),'2');
  assert.equal(result.interruption,undefined);
});

test('installed plugin exposes account check reason without exposing URLs or identity text', async () => {
  const { runtimeFailure } = await import('../src/plugin/runner.mjs');
  const error = runtimeFailure({
    code: 'account_unconfirmed',
    details: {
      stage:'account_check', identity_match:false, binding_status:'unknown',
      access:{reason:'bridge_timeout'}, target_access:{reason:'check_interrupted'},
      last_marker:'https://example.invalid/private', observed_identity:'Fixture User',
    },
  });
  assert.deepEqual(error.diagnostic, {
    stage:'account_check', identity_match:false, binding_status:'unknown',
    workspace_reason:'bridge_timeout', target_reason:'check_interrupted',
  });
  assert.match(error.message, /workspace_reason=bridge_timeout/);
  assert.doesNotMatch(error.message, /example\.invalid|Fixture User/);
});

test('company detail checks the workspace and exact target without unrelated search pages', async () => {
  const { accountRead } = await import('../src/account-read.mjs');
  const request = {...input, expected_profile_url:'https://www.linkedin.com/in/fixture/', company:'42'};
  const {transport, visits} = fixture();
  const exact = 'https://www.linkedin.com/sales/company/42';
  transport.readCompany = async () => ({url:exact, ready:true, fields:{name:'Fixture Company'}});
  const options = {sleep:async()=>{}};
  const result = await accountRead(request, transport, options);
  assert.equal(result.results[0].id, '42');
  assert.deepEqual(visits.filter(url => url.includes('/sales/')), ['https://www.linkedin.com/sales/', exact]);

  const state = transport.state;
  transport.state = async context => {
    const page = await state(context);
    return page.url === exact ? {...page,url:'https://www.linkedin.com/sales/company/43'} : page;
  };
  transport.readCompany = async () => assert.fail('Unexpected extraction on a different target');
  await assert.rejects(accountRead(request, transport, options), {code:'page_changed'});

  transport.state = state;
  transport.readCompany = async () => ({
    url:'https://www.linkedin.com/sales/company/43', ready:true, expandable:true,
  });
  transport.expandCompanyAbout = async () => assert.fail('Unexpected expansion on a different target');
  await assert.rejects(accountRead(request, transport, options), {code:'page_changed'});
});

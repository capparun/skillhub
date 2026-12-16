import { cli, Strategy } from '@jackwener/opencli/registry';
import { AuthRequiredError, CommandExecutionError } from '@jackwener/opencli/errors';
import { buildThreadSnapshot, canonicalizeThreadUrl, identifyThreadRoute, normalizeWhitespace, parseMaxScrolls } from './lib/thread-snapshot.js';
import { inspectMessageEntry } from './lib/message-entry.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function inspectionScript(maxScrolls, threadUrl) {
  return `(async () => {
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const visible = element => Boolean(element && element.getClientRects().length);
    const authRequired = /linkedin\\.com\\/(login|checkpoint|authwall)/i.test(location.href)
      || /captcha|verification required/i.test(document.body?.innerText || '');
    const route = (${identifyThreadRoute.toString()})(location.href);
    const expectedId = ${JSON.stringify(identifyThreadRoute(threadUrl).id)};
    const sameThread = route.kind === 'thread' && route.id === expectedId;
    if (authRequired || !sameThread) {
      return {url: location.href, authRequired};
    }
    const thread = [...document.querySelectorAll('[id^="message-thread-"]')].find(visible);
    const header = thread?.querySelector('#thread-detail-jump-target');
    const list = thread?.querySelector('[id^="message-list-"]');
    let previousHeight = -1, stable = 0, attempts = 0;
    for (let index = 0; list && index < ${maxScrolls}; index += 1) {
      attempts += 1; list.scrollTop = 0; await sleep(750);
      const height = list.scrollHeight || 0;
      stable = height === previousHeight ? stable + 1 : 0; previousHeight = height;
      if (stable >= 3) break;
    }
    const messages = [...(list?.querySelectorAll('.msg-s-event-listitem') || [])]
      .filter(item => visible(item) && item.querySelector('.msg-s-event-listitem__body'))
      .map(item => ({
        speaker: [...item.querySelectorAll('a[href*="/in/"] span')]
          .map(element => element.innerText.trim())
          .find(name => name && !/^View .+ profile$/i.test(name)) || '',
        speakerProfileUrl: item.querySelector('a[href*="/in/"]')?.href || '',
        other: item.classList.contains('msg-s-event-listitem--other'),
        text: [...item.querySelectorAll('.msg-s-event-listitem__body')].map(e => e.innerText).join('\\n'),
        timestamp: item.querySelector('time')?.innerText || '',
      }));
    const bodyText = document.body?.innerText || '';
    return {
      url: location.href,
      headerName: header?.querySelector('h2')?.innerText || '',
      headerProfileUrl: header?.querySelector('a[href*="/in/"]')?.href || '',
      messages,
      scrollAttempts: attempts,
      scrollStopReason: !list ? 'message_list_not_observed' : ${maxScrolls} === 0 ? 'scroll_disabled' : stable >= 3 ? 'height_stable' : 'scroll_limit',
      stable: ${maxScrolls} === 0 ? true : stable >= 3,
      authRequired: /linkedin\\.com\\/(login|checkpoint|authwall)/i.test(location.href) || /captcha|verification required/i.test(bodyText),
    };
  })()`;
}

export async function executeThreadSnapshot(page, args) {
  const threadUrl = canonicalizeThreadUrl(args.threadUrl);
  const expectedName = normalizeWhitespace(args.expectedName);
  const maxScrolls = parseMaxScrolls(args.maxScrolls);
  await page.goto(threadUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(2500);
  const observation = await page.evaluate(inspectionScript(maxScrolls, threadUrl));
  if (observation?.authRequired) throw new AuthRequiredError('www.linkedin.com', 'LinkedIn thread-snapshot requires an active signed-in browser session');
  const observed = identifyThreadRoute(observation?.url);
  if (observed.kind !== 'thread' || observed.id !== identifyThreadRoute(threadUrl).id) {
    const route = observed.kind === 'thread' ? 'other_thread' : observed.kind;
    throw new CommandExecutionError(`LinkedIn thread-snapshot blocked: thread_url_mismatch (${route})`);
  }
  if (maxScrolls >= 4 && !observation.stable) throw new CommandExecutionError('LinkedIn thread history did not stabilize before maxScrolls');
  let snapshot;
  try {
    snapshot = buildThreadSnapshot(observation, expectedName, { selfName: args.selfName, expectedProfileUrl: args.expectedProfileUrl });
  } catch (error) {
    // Resolve only an opaque LinkedIn profile ID, and only from the verified
    // target's own message button; never infer an alias from matching names.
    let requestedProfile;
    try { requestedProfile = new URL(args.expectedProfileUrl); } catch { throw error; }
    if (!args.expectedProfileUrl || error.message !== 'LinkedIn thread-snapshot profile mismatch'
      || requestedProfile.protocol !== 'https:' || requestedProfile.hostname !== 'www.linkedin.com'
      || !/^\/in\/[^/]+\/?$/.test(requestedProfile.pathname)
      || !/^https:\/\/www\.linkedin\.com\/in\/ACo[A-Za-z0-9_-]+\/?(?:\?.*)?$/.test(observation?.headerProfileUrl || '')) throw error;
    await page.goto(args.expectedProfileUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(1200);
    const verifiedMessageEntry = await page.evaluate(inspectMessageEntry, { profileUrl: args.expectedProfileUrl, expectedName });
    snapshot = buildThreadSnapshot(observation, expectedName, { selfName: args.selfName, expectedProfileUrl: args.expectedProfileUrl, verifiedMessageEntry });
  }
  const latestText = snapshot.messages.at(-1)?.text || '';
  return [{
    threadUrl, recipient: snapshot.recipient, profileUrl: snapshot.profileUrl,
    messageCount: snapshot.messages.length, latestText,
    snapshotJson: JSON.stringify({
      threadUrl, ...snapshot,
      historyObservation: { maxScrolls, attempts: observation.scrollAttempts, stopReason: observation.scrollStopReason },
      extractedAt: new Date().toISOString(), source: 'hunter-linkedin-visible-thread' }),
  }];
}

cli({
  site: 'hunter-linkedin', name: 'thread-snapshot', access: 'read',
  description: '从精确 LinkedIn 会话页面读取可见线程快照，不修改官方 OpenCLI。',
  domain: 'www.linkedin.com', browser: true, strategy: Strategy.UI, siteSession: 'ephemeral',
  args: [
    { name: 'threadUrl', type: 'string', required: true, positional: true, description: '精确 LinkedIn 消息线程 URL' },
    { name: 'expectedName', type: 'string', required: true, description: '线程标题必须精确匹配的候选人姓名' },
    { name: 'selfName', type: 'string', description: '已核验当前账号姓名，用于明确标注 outgoing/incoming/unknown' },
    { name: 'expectedProfileUrl', type: 'string', description: '可选，独立核对的会话标题主页链接；姓名展示不同须精确链接匹配' },
    { name: 'maxScrolls', type: 'int', default: 30, description: '向上加载历史消息的最大次数，范围 0–80' },
  ],
  columns: ['threadUrl', 'recipient', 'profileUrl', 'messageCount', 'latestText', 'snapshotJson'],
  func: executeThreadSnapshot,
});

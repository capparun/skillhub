import { ArgumentError, CommandExecutionError, EmptyResultError } from '@jackwener/opencli/errors';

export const normalizeWhitespace = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// Shared with browser inspection. Compare decoded IDs, while keeping the
// original navigation URL and rejecting encoded path separators.
export function identifyThreadRoute(value) {
  let url;
  try { url = new URL(value); } catch { return {kind: 'unavailable'}; }
  if (url.origin !== 'https://www.linkedin.com') return {kind: 'other_origin'};
  if (url.pathname === '/messaging/' || url.pathname === '/messaging') return {kind: 'inbox'};
  const match = url.pathname.match(/^\/messaging\/thread\/([^/]+)\/?$/i);
  if (!match) return {kind: 'other_linkedin_page'};
  let id;
  try { id = decodeURIComponent(match[1]); } catch { return {kind: 'invalid_thread'}; }
  if (!id || /[\/\\]/.test(id)) return {kind: 'invalid_thread'};
  return {kind: 'thread', id};
}

export function canonicalizeThreadUrl(value) {
  let url;
  try { url = new URL(normalizeWhitespace(value)); }
  catch { throw new ArgumentError('threadUrl must be an exact LinkedIn messaging thread URL'); }
  const match = url.pathname.match(/^\/messaging\/thread\/([^/]+)\/?$/i);
  if (identifyThreadRoute(url.href).kind !== 'thread' || !match) {
    throw new ArgumentError('threadUrl must be an exact https://www.linkedin.com/messaging/thread/<id>/ URL');
  }
  return `https://www.linkedin.com/messaging/thread/${match[1]}/`;
}

export function parseMaxScrolls(value) {
  const parsed = value === undefined || value === null || value === '' ? 30 : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 80) {
    throw new ArgumentError('maxScrolls must be an integer between 0 and 80');
  }
  return parsed;
}

function profileKey(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'www.linkedin.com' && /^\/in\/[^/]+\/?$/.test(url.pathname)
      ? url.pathname.replace(/\/$/, '') : null;
  } catch { return null; }
}

export function buildThreadSnapshot(observation, expectedName, options = {}) {
  const recipient = normalizeWhitespace(observation?.headerName);
  const expectedProfile = profileKey(options.expectedProfileUrl);
  const observedProfile = profileKey(observation?.headerProfileUrl);
  const entry = options.verifiedMessageEntry;
  const observedId = observedProfile?.match(/^\/in\/(ACo[A-Za-z0-9_-]+)$/)?.[1];
  const aliasMatched = Boolean(expectedProfile && observedId && entry?.status === 'entry_observed'
    && entry.route === 'compose' && entry.recipient === observedId
    && profileKey(entry.profileUrl) === expectedProfile
    && normalizeWhitespace(entry.expectedName) === normalizeWhitespace(expectedName)
    && recipient === normalizeWhitespace(expectedName));
  const directMatched = Boolean(expectedProfile && expectedProfile === observedProfile);
  const profileMatched = directMatched || aliasMatched;
  if (options.expectedProfileUrl && !profileMatched) throw new CommandExecutionError('LinkedIn thread-snapshot profile mismatch');
  if (!recipient || (recipient !== normalizeWhitespace(expectedName) && !profileMatched)) {
    throw new CommandExecutionError(`LinkedIn thread-snapshot recipient mismatch: expected ${expectedName}; visible ${recipient || 'unknown'}`);
  }
  const messages = Array.isArray(observation?.messages)
    ? observation.messages.map((message, index) => ({
      index,
      speaker: normalizeWhitespace(message?.speaker) || (message?.other === true && profileKey(observation?.headerProfileUrl) ? recipient : ''),
      direction: message?.other === true ? 'incoming' : options.selfName && normalizeWhitespace(message?.speaker) === normalizeWhitespace(options.selfName) ? 'outgoing' : 'unknown',
      directionEvidence: message?.other === true ? 'page_other_marker' : options.selfName && normalizeWhitespace(message?.speaker) === normalizeWhitespace(options.selfName) ? 'verified_account_name' : 'unavailable',
      text: String(message?.text ?? '').replace(/\r\n/g, '\n').trim(),
      timestamp: normalizeWhitespace(message?.timestamp) || null,
    })).filter(message => message.text)
    : [];
  if (!messages.length) {
    throw new EmptyResultError('hunter-linkedin thread-snapshot', 'No rendered messages were found in the exact LinkedIn thread');
  }
  return { recipient, identityEvidence: directMatched ? 'exact_profile_url' : aliasMatched ? 'profile_message_entry_recipient_id' : 'exact_name', historyCoverage: 'rendered_messages_only', profileUrl: normalizeWhitespace(observation?.headerProfileUrl) || null, messages };
}

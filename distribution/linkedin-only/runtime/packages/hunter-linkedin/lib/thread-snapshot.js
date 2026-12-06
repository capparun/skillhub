import { ArgumentError, CommandExecutionError, EmptyResultError } from '@jackwener/opencli/errors';

export const normalizeWhitespace = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function canonicalizeThreadUrl(value) {
  let url;
  try { url = new URL(normalizeWhitespace(value)); }
  catch { throw new ArgumentError('threadUrl must be an exact LinkedIn messaging thread URL'); }
  const match = url.pathname.match(/^\/messaging\/thread\/([^/]+)\/?$/i);
  if (url.protocol !== 'https:' || url.hostname !== 'www.linkedin.com' || !match) {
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
  const profileMatched = Boolean(expectedProfile && expectedProfile === profileKey(observation?.headerProfileUrl));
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
  return { recipient, identityEvidence: profileMatched ? 'exact_profile_url' : 'exact_name', historyCoverage: 'rendered_messages_only', profileUrl: normalizeWhitespace(observation?.headerProfileUrl) || null, messages };
}

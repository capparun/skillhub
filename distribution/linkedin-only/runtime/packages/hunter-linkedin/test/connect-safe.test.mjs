import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {executeConnectSafe} from '../connect-safe.js';
import {validateConnectDialog, validatePendingInvitation} from '../lib/connect-safe.js';

const request = {
  profileUrl: 'https://www.linkedin.com/in/fixture/',
  expectedName: 'Fixture Person',
  note: 'Fixture note',
  send: true,
};

test('invalid or mismatched approval blocks real invite before navigation', async () => {
  const page = {goto: () => assert.fail('approval must be checked before browser access')};
  await assert.rejects(() => executeConnectSafe(page, request), /缺少当前对话/);
  const directory = await mkdtemp(join(tmpdir(), 'connect-approval-'));
  const approval = join(directory, 'approval.json');
  const base = {
    approved: true,
    source: 'current_conversation',
    approvedAt: new Date().toISOString(),
    profileUrl: request.profileUrl,
    channel: 'connect',
    content: request.note,
  };
  try {
    for (const [change, error] of [
      [{profileUrl: 'https://www.linkedin.com/in/other/'}, /主页与发送目标不一致/],
      [{content: 'Changed note'}, /内容与邀请附言不一致/],
      [{channel: 'message'}, /渠道必须是 connect/],
    ]) {
      await writeFile(approval, JSON.stringify({...base, ...change}));
      await assert.rejects(() => executeConnectSafe(page, {...request, approval}), error);
    }
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('invitation copy is a fallback only if the dialog has no explicit recipient', () => {
  const dialog = {
    dialogVisible: true,
    sendButtonVisible: true,
    dialogText: 'Personalize your invitation to Fixture Person by adding a note.',
  };
  assert.equal(validateConnectDialog(dialog, request.expectedName).valid, true);
  assert.deepEqual(validateConnectDialog({...dialog, recipientName: 'Other Person'}, request.expectedName), {
    valid: false,
    reason: 'recipient_mismatch',
  });
});

test('pending verification requires both the exact profile and the named invitation', () => {
  const pendingLabels = ['Pending, click to withdraw invitation sent to Fixture Person'];
  assert.equal(validatePendingInvitation({profileUrl: request.profileUrl, pendingLabels}, request).valid, true);
  assert.equal(validatePendingInvitation({profileUrl: request.profileUrl, pendingLabels: ['Pending']}, request).valid, false);
  assert.equal(validatePendingInvitation({profileUrl: 'https://www.linkedin.com/in/other/', pendingLabels}, request).valid, false);
});

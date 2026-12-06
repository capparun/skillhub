import test from 'node:test';
import assert from 'node:assert/strict';
import {profileReferenceFromKeys, validateResolvedProfile} from '../lib/profile-reference.js';

test('extracts one opaque reference and rejects ambiguous cards', () => {
  const reference = profileReferenceFromKeys(['SearchResultssnippet_ACoFixture_123']);
  assert.equal(reference.lookup_url, 'https://www.linkedin.com/in/ACoFixture_123/');
  assert.equal(reference.status, 'unresolved');
  assert.equal(profileReferenceFromKeys(['SearchResultssnippet_ACoOne', 'SearchResultssnippet_ACoTwo']), null);
  assert.equal(profileReferenceFromKeys(['unrelated_ACoOne']), null);
});

test('a redirect alone cannot establish target identity', () => {
  const reference = profileReferenceFromKeys(['SearchResultssnippet_ACoFixture']);
  const observation = {requested_url:reference.lookup_url,url:'https://www.linkedin.com/in/fixture/',name:'Fixture'};
  assert.equal(validateResolvedProfile(reference, observation), false);
  assert.equal(validateResolvedProfile(reference, {...observation,observed_reference:'ACoFixture'}), true);
  assert.equal(validateResolvedProfile(reference, {...observation,observed_reference:'ACoOther'}), false);
  assert.equal(validateResolvedProfile(reference, {...observation,observed_reference:'ACoFixture',url:'https://example.com/in/fixture/'}), false);
});

import {verifyProfileReference} from '../lib/profile-reference-reader.js';
test('reader validates top-card identity and retains request for resume', async () => {
  const requested = 'https://www.linkedin.com/in/ACoFixture/';
  const basics = {profile_url:'https://www.linkedin.com/in/fixture/',name:'Fixture'};
  const page = {evaluate:async () => ({url:basics.profile_url,observed_reference:'ACoFixture'})};
  const row = await verifyProfileReference(page,requested,basics);
  assert.equal(row.requested_profile_url,requested);
  assert.equal(row.identity_resolution.status,'resolved');
  await assert.rejects(verifyProfileReference({evaluate:async()=>({url:basics.profile_url,observed_reference:'ACoOther'})},requested,basics),{code:'profile_identity_mismatch'});
});

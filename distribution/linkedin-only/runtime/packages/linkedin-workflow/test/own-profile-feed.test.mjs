import test from 'node:test';
import assert from 'node:assert/strict';
import {readOwnProfile} from '../src/identity.mjs';

test('accepts the observed For You feed while keeping the unique sidebar identity requirement', () => {
  const url = 'https://www.linkedin.com/feed/foryou/';
  const snapshot = '<aside aria-label=Sidebar />\n  <a href=/in/fixture/ />';
  assert.equal(readOwnProfile({url, snapshot}), 'https://www.linkedin.com/in/fixture/');
  assert.equal(readOwnProfile({url, snapshot: snapshot + '\n  <a href=/in/another/ />'}), null);
  assert.equal(readOwnProfile({url: 'https://www.linkedin.com/feed/update/', snapshot}), null);
});

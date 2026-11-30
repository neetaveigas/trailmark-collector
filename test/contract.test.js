'use strict';

// Contract check (Issue #8): the collector accepts every example event that
// the extension promises to send. The fixture file is identical in both
// repositories; see DESIGN.md section 4 in Trailmark--ChromeExten.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startCollector, postEvent, getEvents } = require('./helpers.js');

const fixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'contract-examples.json'), 'utf8')
);

test('the fixture is contract version 1 and has an example of every event type', () => {
  assert.equal(fixture.contractVersion, 1);
  const names = new Set(fixture.events.map((event) => event.event));
  for (const name of [
    'tmPageView',
    'tmClick',
    'tmScroll',
    'tmTypingBurst',
    'tmTabActivated',
    'tmTabClosed',
    'tmBrowserBlur',
    'tmBrowserFocus',
  ]) {
    assert.ok(names.has(name), `missing example for ${name}`);
  }
});

test('every contract example is accepted with 204 and stored exactly as sent', async (t) => {
  const { port } = await startCollector(t);

  for (const event of fixture.events) {
    const response = await postEvent(port, event);
    assert.equal(response.status, 204, `${event.event} was rejected: ${response.text}`);
  }

  const stored = await getEvents(port);
  assert.deepEqual(stored, [...fixture.events].reverse(), 'stored as received, newest first');
});

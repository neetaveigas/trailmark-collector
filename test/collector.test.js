'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startCollector, request, postEvent, getEvents, validEvent } = require('./helpers.js');
const { mediaType, validateEvent } = require('../server.js');

const CORS_HEADERS = [
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-allow-credentials',
];

function assertNoCors(response) {
  for (const header of CORS_HEADERS) {
    assert.equal(response.headers[header], undefined, `unexpected ${header}`);
  }
}

// ---- POST /events ----

test('a valid JSON event is stored and returns 204', async (t) => {
  const { port } = await startCollector(t);
  const event = validEvent();

  const response = await postEvent(port, event);
  assert.equal(response.status, 204);
  assert.equal(response.text, '');
  assert.deepEqual(await getEvents(port), [event]);
});

test('application/json with a charset and in any letter case is accepted', async (t) => {
  const { port } = await startCollector(t);
  assert.equal((await postEvent(port, validEvent(), 'application/json; charset=utf-8')).status, 204);
  assert.equal((await postEvent(port, validEvent(), 'Application/JSON')).status, 204);
  assert.equal((await getEvents(port)).length, 2);
});

for (const [label, contentType] of [
  ['text/plain', 'text/plain'],
  ['text/plain with a charset', 'text/plain;charset=UTF-8'],
  ['a URL-encoded form', 'application/x-www-form-urlencoded'],
  ['a multipart form', 'multipart/form-data; boundary=----trailmark'],
  ['no Content-Type', null],
]) {
  test(`${label} gets 415 and stores nothing (Issue #4)`, async (t) => {
    const { port } = await startCollector(t);

    const response = await postEvent(port, validEvent(), contentType);
    assert.equal(response.status, 415);
    assert.deepEqual(JSON.parse(response.text), { error: 'Content-Type must be application/json' });
    assertNoCors(response);
    assert.deepEqual(await getEvents(port), []);
  });
}

for (const field of ['event', 'siteKey', 'collectedAt']) {
  test(`a missing "${field}" gets 400 and stores nothing`, async (t) => {
    const { port } = await startCollector(t);
    const event = validEvent();
    delete event[field];

    const response = await postEvent(port, event);
    assert.equal(response.status, 400);
    assert.match(JSON.parse(response.text).error, new RegExp(field));
    assert.deepEqual(await getEvents(port), []);
  });
}

test('invalid bodies and field types get 400 and store nothing', async (t) => {
  const { port } = await startCollector(t);
  const bad = [
    '{ not json',
    '[]',
    'null',
    '"tmClick"',
    JSON.stringify(validEvent({ event: '' })),
    JSON.stringify(validEvent({ event: 42 })),
    JSON.stringify(validEvent({ siteKey: null })),
    JSON.stringify(validEvent({ collectedAt: 'yesterday' })),
    JSON.stringify(validEvent({ collectedAt: '2026-13-45T99:00:00Z' })),
    JSON.stringify(validEvent({ collectedAt: 1764493200000 })),
  ];
  for (const body of bad) {
    const response = await postEvent(port, body);
    assert.equal(response.status, 400, body);
  }
  assert.deepEqual(await getEvents(port), []);
});

test('a 400 error never repeats event values', async (t) => {
  const { port } = await startCollector(t);
  const response = await postEvent(port, validEvent({ collectedAt: '<script>secret</script>' }));
  assert.equal(response.status, 400);
  assert.ok(!response.text.includes('secret'));
});

test('a body larger than 64 KB gets 413 and stores nothing', async (t) => {
  const { port } = await startCollector(t);
  const event = validEvent({ class: 'x'.repeat(70 * 1024) });

  const response = await postEvent(port, event);
  assert.equal(response.status, 413);
  assert.deepEqual(await getEvents(port), []);
});

test('unknown event names and extra fields are stored as received', async (t) => {
  const { port } = await startCollector(t);
  const event = validEvent({ event: 'tmSomethingNew', extra: { nested: true } });
  assert.equal((await postEvent(port, event)).status, 204);
  assert.deepEqual(await getEvents(port), [event]);
});

// ---- GET /events ----

test('GET /events returns the latest 200 events, newest first', async (t) => {
  const { port } = await startCollector(t);
  for (let i = 0; i < 205; i += 1) {
    assert.equal((await postEvent(port, validEvent({ sequence: i }))).status, 204);
  }

  const events = await getEvents(port);
  assert.equal(events.length, 200);
  assert.equal(events[0].sequence, 204, 'newest first');
  assert.equal(events[199].sequence, 5, 'the 5 oldest were dropped');
});

test('GET /events is JSON with nosniff and no CORS headers', async (t) => {
  const { port } = await startCollector(t);
  const response = await request(port, { path: '/events' });

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /^application\/json/);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assertNoCors(response);
});

// ---- pages ----

test('GET / serves the static dashboard with CSP and nosniff', async (t) => {
  const { port } = await startCollector(t);
  const response = await request(port, { path: '/' });

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /^text\/html/);
  assert.equal(response.headers['content-security-policy'], "default-src 'self'");
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assertNoCors(response);
  assert.match(response.text, /<table>/);
  assert.match(response.text, /<script src="\/dashboard-format\.js"><\/script>/);
  assert.match(response.text, /<script src="\/dashboard\.js"><\/script>/);
  assert.doesNotMatch(response.text, /<script>/, 'no inline scripts');
});

test('GET /test serves the manual test page with buttons, a scroll area, a text field and a password field', async (t) => {
  const { port } = await startCollector(t);
  const response = await request(port, { path: '/test' });

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /^text\/html/);
  assert.equal(response.headers['content-security-policy'], "default-src 'self'");
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.match(response.text, /<button/);
  assert.match(response.text, /class="scroll-area"/);
  assert.match(response.text, /type="text"/);
  assert.match(response.text, /type="password"/);
});

test('the dashboard scripts and stylesheet are served with the right types', async (t) => {
  const { port } = await startCollector(t);
  for (const [path, type] of [
    ['/dashboard.js', /^text\/javascript/],
    ['/dashboard-format.js', /^text\/javascript/],
    ['/styles.css', /^text\/css/],
  ]) {
    const response = await request(port, { path });
    assert.equal(response.status, 200, path);
    assert.match(response.headers['content-type'], type, path);
    assert.equal(response.headers['x-content-type-options'], 'nosniff', path);
  }
});

test('the dashboard page never contains event data (the table is built in the browser)', async (t) => {
  const { port } = await startCollector(t);
  const attack = '<img src=x onerror=alert(1)>';
  await postEvent(port, validEvent({ class: attack, id: 'unique-marker-123' }));

  const page = await request(port, { path: '/' });
  assert.ok(!page.text.includes('unique-marker-123'));
  assert.ok(!page.text.includes(attack));

  const events = await getEvents(port);
  assert.equal(events[0].class, attack, 'the value is returned only as JSON data');
});

test('anything else gets 404 with nosniff and no CORS headers', async (t) => {
  const { port } = await startCollector(t);
  for (const [method, path] of [
    ['GET', '/nothing-here'],
    ['GET', '/../server.js'],
    ['GET', '/public/dashboard.html'],
    ['PUT', '/events'],
    ['DELETE', '/events'],
    ['OPTIONS', '/events'],
    ['POST', '/'],
  ]) {
    const response = await request(port, {
      method,
      path,
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(response.status, 404, `${method} ${path}`);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assertNoCors(response);
  }
});

test('a request from another website gets no CORS approval', async (t) => {
  const { port } = await startCollector(t);
  const response = await request(port, {
    method: 'POST',
    path: '/events',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify(validEvent()),
  });
  // A browser would block a page from reading this response.
  assertNoCors(response);
});

// ---- pure helpers ----

test('mediaType ignores parameters and letter case', () => {
  assert.equal(mediaType('application/json; charset=utf-8'), 'application/json');
  assert.equal(mediaType('  Application/JSON  '), 'application/json');
  assert.equal(mediaType(undefined), '');
  assert.equal(mediaType('text/plain'), 'text/plain');
});

test('validateEvent checks only event, siteKey and collectedAt', () => {
  assert.equal(validateEvent({ event: 'x', siteKey: 'k', collectedAt: '2026-11-30T09:00:00Z' }), null);
  assert.equal(validateEvent({ event: 'x', siteKey: 'k', collectedAt: '2026-11-30T09:00:00.123+05:30' }), null);
  assert.match(validateEvent({ siteKey: 'k', collectedAt: '2026-11-30T09:00:00Z' }), /"event"/);
  assert.match(validateEvent({ event: 'x', collectedAt: '2026-11-30T09:00:00Z' }), /"siteKey"/);
  assert.match(validateEvent({ event: 'x', siteKey: 'k', collectedAt: '2026-11-30' }), /"collectedAt"/);
  assert.match(validateEvent([]), /one JSON object/);
});

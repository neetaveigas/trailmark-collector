'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { COLUMNS, toRowCells } = require('../public/dashboard-format.js');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

test('toRowCells returns one plain string per column', () => {
  const cells = toRowCells({
    event: 'tmClick',
    siteKey: 'tmTestSiteKey_0123-abc',
    installId: '3f1c2a9e-6b7d-4e21-9a5f-1c2d3e4f5a6b',
    browserSessionId: '8a7b6c5d-4e3f-4a1b-9c8d-7e6f5a4b3c2d',
    collectedAt: '2026-11-30T09:00:05.000Z',
    sentAt: '2026-11-30T09:00:05.040Z',
    source: 'page',
    hostname: 'example.com',
    tag: 'button',
    id: 'save',
    type: 'submit',
  });

  assert.equal(cells.length, COLUMNS.length);
  assert.deepEqual(cells, [
    '2026-11-30T09:00:05.000Z',
    'tmClick',
    'tmTestSiteKey_0123-abc',
    'page',
    'example.com',
    'tag=button, id=save, type=submit',
  ]);
  for (const cell of cells) {
    assert.equal(typeof cell, 'string');
  }
});

test('toRowCells keeps a malicious class string as exactly the same plain text', () => {
  const attack = '<img src=x onerror=alert(1)>';
  const cells = toRowCells({
    event: 'tmClick',
    siteKey: 'k',
    collectedAt: '2026-11-30T09:00:05.000Z',
    source: 'page',
    hostname: 'example.com',
    class: attack,
  });

  assert.equal(cells[5], `class=${attack}`, 'not escaped, removed or turned into markup');
});

test('toRowCells shows restricted tabs without a hostname', () => {
  const cells = toRowCells({
    event: 'tmTabActivated',
    siteKey: 'k',
    collectedAt: '2026-11-30T09:02:00.000Z',
    source: 'worker',
    tabId: 418,
    restricted: true,
    previousTabId: 412,
    previousHostname: 'docs.example.com',
    previousDwellMs: 60000,
  });

  assert.equal(cells[4], '(restricted)');
  assert.equal(cells[5], 'tabId=418, previousTabId=412, previousHostname=docs.example.com, previousDwellMs=60000');
});

test('toRowCells turns odd values into strings and never throws', () => {
  assert.deepEqual(toRowCells(null), ['', '', '', '', '', '']);
  assert.deepEqual(toRowCells([]), ['', '', '', '', '', '']);
  assert.deepEqual(toRowCells('tmClick'), ['', '', '', '', '', '']);

  const cells = toRowCells({ event: 7, siteKey: null, collectedAt: undefined, nested: { a: [1, 2] }, flag: false });
  assert.deepEqual(cells, ['', '7', '', '', '', 'nested={"a":[1,2]}, flag=false']);

  const cyclic = { event: 'x' };
  cyclic.self = cyclic;
  assert.doesNotThrow(() => toRowCells(cyclic));
});

test('dashboard.js builds cells with textContent and never turns data into HTML (NFR-3)', () => {
  const source = fs.readFileSync(path.join(PUBLIC_DIR, 'dashboard.js'), 'utf8');
  assert.match(source, /\.textContent = value/);
  for (const banned of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.ok(!source.includes(banned), `dashboard.js must not use ${banned}`);
  }
});

test('dashboard.html has no inline scripts, inline handlers or event data', () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'dashboard.html'), 'utf8');
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.match(html, /<tbody id="event-rows"><\/tbody>/);
});

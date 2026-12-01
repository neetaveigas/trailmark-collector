'use strict';

// Shared test helpers (no tests in this file).

const http = require('node:http');
const { createCollector } = require('../server.js');

/** Starts a fresh collector on a free port. Stopped automatically after the test. */
async function startCollector(t, options) {
  const collector = createCollector(options);
  const server = http.createServer({ requireHostHeader: false }, collector.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return { ...collector, port, base: `http://127.0.0.1:${port}` };
}

/**
 * Sends one request with full control over the headers (fetch always adds a
 * Content-Type for string bodies, so it cannot send "no Content-Type").
 */
function request(port, { method = 'GET', path = '/', headers = {}, body, host, noHost = false } = {}) {
  return new Promise((resolve, reject) => {
    // By default Node sends "Host: 127.0.0.1:<port>", which the collector
    // accepts. `host` sends a different Host value; `noHost` sends none.
    const allHeaders = host === undefined ? headers : { ...headers, Host: host };
    const options = { host: '127.0.0.1', port, method, path, headers: allHeaders, setHost: !noHost };
    const req = http.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text });
      });
    });
    req.on('error', reject);
    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

function postEvent(port, event, contentType = 'application/json') {
  const headers = contentType === null ? {} : { 'Content-Type': contentType };
  const body = typeof event === 'string' ? event : JSON.stringify(event);
  return request(port, { method: 'POST', path: '/events', headers, body });
}

async function getEvents(port) {
  const response = await request(port, { path: '/events' });
  return JSON.parse(response.text);
}

function validEvent(overrides = {}) {
  return {
    event: 'tmClick',
    siteKey: 'tmTestSiteKey_0123-abc',
    installId: '3f1c2a9e-6b7d-4e21-9a5f-1c2d3e4f5a6b',
    browserSessionId: '8a7b6c5d-4e3f-4a1b-9c8d-7e6f5a4b3c2d',
    collectedAt: '2026-11-30T09:00:00.000Z',
    sentAt: '2026-11-30T09:00:00.050Z',
    source: 'page',
    hostname: 'example.com',
    tag: 'button',
    ...overrides,
  };
}

module.exports = { startCollector, request, postEvent, getEvents, validEvent };

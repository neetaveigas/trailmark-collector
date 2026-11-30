/*
 * Trailmark dashboard (browser only).
 *
 * Fetches GET /events every 2 seconds and builds the table with
 * document.createElement and textContent only, never any way of turning
 * data into HTML (NFR-3, DESIGN.md section 3).
 */
(function () {
  'use strict';

  const REFRESH_MS = 2000;
  const Format = globalThis.TrailmarkDashboardFormat;
  const body = document.getElementById('event-rows');
  const status = document.getElementById('status');
  const head = document.getElementById('event-head');

  function buildHead() {
    const row = document.createElement('tr');
    for (const column of Format.COLUMNS) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = column;
      row.appendChild(cell);
    }
    head.replaceChildren(row);
  }

  function render(events) {
    const rows = events.map((event) => {
      const row = document.createElement('tr');
      for (const value of Format.toRowCells(event)) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      }
      return row;
    });
    body.replaceChildren(...rows);
    status.textContent =
      events.length === 0
        ? 'No events yet. Load the extension and browse an allowed site.'
        : `Showing the latest ${events.length} event${events.length === 1 ? '' : 's'}, newest first.`;
  }

  async function refresh() {
    try {
      const response = await fetch('/events', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const events = await response.json();
      render(Array.isArray(events) ? events : []);
    } catch (error) {
      status.textContent = `Could not load events (${error.message}). Is the collector running?`;
    }
  }

  buildHead();
  refresh();
  setInterval(refresh, REFRESH_MS);
})();

/*
 * Trailmark dashboard formatting (pure, no DOM).
 *
 * Turns one event into the plain strings shown in one dashboard row. The
 * browser loads it with <script src="/dashboard-format.js"> (as
 * globalThis.TrailmarkDashboardFormat); Node tests load it with require().
 * It never produces HTML: dashboard.js puts each string into a cell with
 * textContent, so a value such as "<img src=x onerror=...>" stays plain text.
 */
(function (root) {
  'use strict';

  /** Column headings, in the same order as the cells from toRowCells(). */
  const COLUMNS = ['Time', 'Event', 'Site key', 'Source', 'Hostname', 'Details'];

  /** Fields shown in their own columns, so they are left out of Details. */
  const OWN_COLUMNS = ['collectedAt', 'event', 'siteKey', 'source', 'hostname'];
  /** Fields not useful on the dashboard. */
  const HIDDEN = ['installId', 'browserSessionId', 'sentAt'];

  function text(value) {
    if (value === undefined || value === null) {
      return '';
    }
    if (typeof value === 'object') {
      try {
        return JSON.stringify(value);
      } catch (error) {
        return '';
      }
    }
    return String(value);
  }

  function hostnameCell(event) {
    if (event.hostname !== undefined) {
      return text(event.hostname);
    }
    return event.restricted === true ? '(restricted)' : '';
  }

  function detailsCell(event) {
    return Object.keys(event)
      .filter((key) => !OWN_COLUMNS.includes(key) && !HIDDEN.includes(key))
      .filter((key) => !(key === 'restricted' && event.hostname === undefined))
      .map((key) => `${key}=${text(event[key])}`)
      .join(', ');
  }

  /**
   * Returns the cells of one event row as plain strings:
   * [time, event, siteKey, source, hostname, details].
   */
  function toRowCells(event) {
    if (event === null || typeof event !== 'object' || Array.isArray(event)) {
      return ['', '', '', '', '', ''];
    }
    return [
      text(event.collectedAt),
      text(event.event),
      text(event.siteKey),
      text(event.source),
      hostnameCell(event),
      detailsCell(event),
    ];
  }

  const DashboardFormat = { COLUMNS, toRowCells };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = DashboardFormat;
  } else {
    root.TrailmarkDashboardFormat = DashboardFormat;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

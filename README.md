# trailmark-collector

Local Node collector for the [Trailmark](https://github.com/neetaveigas/Trailmark--ChromeExten)
Chrome extension. It receives events from the extension at
`http://localhost:4317`, keeps the latest 200 plus running totals, and shows
them on a dashboard. It also serves a manual test page.

Everything runs on your own computer. The collector uses only Node built-ins
(no Express or other packages) and sends nothing anywhere else.

> **Status:** day 3 (issue
> [#11](https://github.com/neetaveigas/Trailmark--ChromeExten/issues/11)):
> the server, dashboard, test page and tests are in place. Running totals and
> `GET /summary` are added on day 8 (issue
> [#17](https://github.com/neetaveigas/Trailmark--ChromeExten/issues/17)).
> The design is in the extension repository's
> [DESIGN.md](https://github.com/neetaveigas/Trailmark--ChromeExten/blob/main/DESIGN.md).

## Install and start

Requirements: Node 18 or newer. There are no packages to install.

```sh
git clone https://github.com/neetaveigas/trailmark-collector.git
cd trailmark-collector
npm start            # or: npm run collector
```

The collector starts at <http://localhost:4317>. Stop it with `Ctrl+C`.

- Dashboard: <http://localhost:4317/> (refreshes every 2 seconds)
- Manual test page: <http://localhost:4317/test>

It listens only on this computer's loopback addresses (`127.0.0.1` and, if
available, `::1`), never on your network.

Clone this repository **next to** the extension repository (same parent
folder). The extension's own `npm run collector` then starts this collector
with `npm --prefix ../trailmark-collector start`.

Run the tests (no browser needed):

```sh
npm test
```

## Endpoints

| Request | Response |
| --- | --- |
| `POST /events` with `Content-Type: application/json` and one event as the body | `204 No Content` when the event is stored |
| `POST /events` whose `Content-Type` is not `application/json` (or is missing) | `415 Unsupported Media Type`; nothing stored |
| `POST /events` with invalid JSON, or missing `event`, `siteKey` or `collectedAt` | `400 Bad Request`; nothing stored |
| `POST /events` with a body larger than 64 KB | `413 Payload Too Large`; nothing stored |
| `GET /events` | Latest 200 events, newest first, as JSON |
| `GET /summary` | Running totals of every stored event, as JSON (below). **Planned for day 8 (#17)**; returns `404` until then. |
| `GET /` | Dashboard: tables of the latest events and the totals |
| `GET /test` | Manual test page: buttons, a long scroll area, a text field and a password field |
| `GET /dashboard.js`, `/dashboard-format.js`, `/styles.css` | The dashboard's script and style files |
| Any request whose `Host` is not `localhost:4317`, `127.0.0.1:4317` or `[::1]:4317` (or has no `Host`) | `403 Forbidden`; checked before anything else, nothing read or stored |
| Anything else | `404 Not Found` |

Error responses have a JSON body `{ "error": "<short reason>" }`.

**Security rules:**
- Every request must use the collector's own address: the `Host` header must
  be `localhost:4317`, `127.0.0.1:4317` or `[::1]:4317`. Anything else,
  including a missing `Host`, gets `403` with
  `{ "error": "unexpected Host header" }` and nothing is read or stored. This
  stops *DNS rebinding*, where another website points its own name at
  `127.0.0.1` to reach the collector as if it were its own site.
- No response sends CORS headers. That, plus the `application/json`-only
  rule for `POST /events`, stops other websites from posting fake events or
  reading your event log.
- The dashboard page is fixed HTML. Its script fetches `/events` and
  `/summary` and builds the tables with `textContent`, never `innerHTML`.
- The dashboard and the test page are served with
  `Content-Security-Policy: default-src 'self'`, so inline scripts and inline
  event handlers cannot run.
- Every response sets `X-Content-Type-Options: nosniff`.

`GET /summary` example (day 8):

```json
{
  "totalEvents": 1234,
  "countsByEvent": [{ "event": "tmClick", "count": 812 }],
  "dwellMsByHostname": [{ "hostname": "example.com", "dwellMs": 523000 }],
  "restrictedDwellMs": 41000
}
```

The totals count every event received since the collector started, not just
the latest 200. Events and totals are kept in memory and reset when the
collector restarts.

## Files

| File | What it does |
| --- | --- |
| `server.js` | HTTP routes, the `415`/`400`/`413` checks, and the in-memory list of the latest 200 events |
| `public/dashboard.html` | Static dashboard page (no event data inside) |
| `public/dashboard.js` | Runs in the browser: fetches `/events` and builds the table with `textContent` |
| `public/dashboard-format.js` | Pure `toRowCells(event)`: turns one event into the plain strings of one table row |
| `public/test-page.html` | Manual test page |
| `public/styles.css` | Styles for both pages |
| `test/` | `npm test`: routes and status codes, headers, dashboard formatting, contract examples |

## Event fields the collector expects

The event format is the **contract** between this repository and the
extension. The full definition is in
[DESIGN.md section 4](https://github.com/neetaveigas/Trailmark--ChromeExten/blob/main/DESIGN.md#4-event-contract-between-the-two-repositories)
in the extension repository. This is a summary of **contract version 1**.

**Required by the collector** (otherwise `400`): `event` (string), `siteKey`
(string), `collectedAt` (ISO date string).

**Common fields on every event:**

| Field | Meaning |
| --- | --- |
| `event` | Event name, such as `tmClick` |
| `siteKey` | 22-character tenant key |
| `installId` | Random UUID, stable for one extension install |
| `browserSessionId` | Random UUID for the current browser session |
| `collectedAt` | When the event happened (ISO format) |
| `sentAt` | When the extension sent it (ISO format) |
| `source` | `page` or `worker` |
| `hostname` | **Page events only** (`source: "page"`): hostname of the page, such as `example.com`; never the full address |

**Event-specific fields:**

| Event | Fields |
| --- | --- |
| `tmPageView` | `hostname`, `path` (no query or fragment), `referrerHostname` (optional) |
| `tmClick` | `hostname`; `tag`, `id`, `name`, `class`, `type` (each optional); never text or values |
| `tmScroll` | `hostname`, `direction` (`up`/`down`), `duration`, `startPosition`, `endPosition` |
| `tmTypingBurst` | `hostname`, `keyCount`, `duration`; never which keys |
| `tmTabActivated` | `tabId`; `hostname` or `restricted: true`; `previousTabId`, `previousDwellMs`, and `previousHostname` or `previousRestricted: true` (previous-tab fields omitted on the first activation) |
| `tmTabClosed` | `tabId`; `hostname` or `restricted: true` |
| `tmBrowserBlur`, `tmBrowserFocus` | Common fields only |

No event ever contains a full URL, query string, page text, typed text, key
values, password data, or a tab title.

The collector checks only the three required fields and stores events as
received, so it does not reject unknown event names or extra fields.

### Keeping the two repositories in agreement

`test/fixtures/contract-examples.json` holds one valid example of every
event type. An identical copy lives in the extension repository. This
repository's tests check that the collector accepts every example, and the
extension's tests check that it builds events with exactly these fields.

To change the contract:
1. Update DESIGN.md section 4.
2. Bump `contractVersion`.
3. Update the fixture file in both repositories on the same day.

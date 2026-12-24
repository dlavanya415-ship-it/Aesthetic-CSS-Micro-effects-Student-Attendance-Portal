# Registrar Ledger — Student Attendance Portal

A zero-dependency Student Attendance Portal built with pure **HTML5**, **CSS3**, and **ES2022+ JavaScript**. It seeds, validates, filters, sorts, and paginates **50,000** attendance records entirely on the client with GPU-composited micro-effects, safe `DocumentFragment`/`textContent` rendering, externalized configuration, automated Node.js edge-case tests, and a one-command run script.

## Quick Start

```bash
# Validate config + security rules, run all 20 automated tests, and launch server
./run.sh

# Run validation and tests only (non-blocking, used by CI)
./run.sh --check

# Override server host or port
PORT=8080 ./run.sh
```

The app also runs directly in Vite preview environments serving the workspace root on port 3000.

## Project Structure

```text
config/attendance.config.json   Externalized dataset size, limits, delays, and timing budgets
index.html                      Pure semantic HTML5 entry point (zero external libraries/CDNs)
css/
  tokens.css                    Cool neutral slate palette (light & dark), typography, motion vars
  base.css                      Reset, accessible skip link, typography & layout utilities
  micro-effects.css             GPU-composited shimmer skeletons, toast panels, hover/press/focus
  components.css                Top bar, summary strip, data grid, pagination, drawer, panels
js/
  config.js                     Strict config loader, normalizer, and malformed-payload fallback
  validation.js                 Control-char stripping, query clamping, allowlists, CSV escaping
  dataEngine.js                 Deterministic PRNG 50k seeder, validator, filter, sort, paginate
  toastManager.js               Headless ToastQueue + GPU-composited DOM ToastController
  renderer.js                   Safe DOM renderer (DocumentFragment + textContent only)
  app.js                        Portal controller, debounced search, shortcuts, motion/theme toggles
scripts/
  validate.mjs                  Static config, zero-library, security, and reduced-motion validator
  serve.mjs                     Zero-dependency static HTTP server with CSP & security headers
tests/
  microEffectsEngine.test.mjs   Node.js built-in test runner suite (20 tests across 6 suites)
.github/workflows/ci.yml        GitHub Actions workflow triggered on every push (on: push)
run.sh                          One-command validate, test, and run script
```

## Configuration (`config/attendance.config.json`)

All runtime limits and budgets are loaded dynamically at startup and validated through `normalizeConfig()` so malformed or missing JSON falls back safely without crashing:

| Key | Value | Purpose |
| --- | --- | --- |
| `datasetSize` | `50000` | Number of deterministic student attendance records seeded |
| `defaultPageSize` | `25` | Initial table rows per page |
| `maxPageSize` | `100` | Hard upper clamp for requested page sizes |
| `allowedPageSizes` | `[10, 25, 50, 100]` | Selectable page size options |
| `maxQueryLength` | `120` | Hard maximum query length before safe truncation |
| `debounceMs` | `180` | Debounce window for search input events |
| `toastDurationMs` | `4200` | Default auto-dismiss duration for toast panels |
| `maxVisibleToasts` | `4` | Maximum concurrent visible toast panels (evicts oldest) |
| `skeletonDelayMs` | `180` | Shimmer skeleton transition delay on explicit reloads |
| `budgets.seedMs` | `600` | Maximum allowed time for seeding 50,000 records |
| `budgets.filterMs` | `180` | Maximum allowed time for single-pass filtering |
| `budgets.renderMs` | `80` | Maximum allowed time for slice / DOM render stage |

## Measured Timings (50,000 Records)

Measured in Node.js using `performance.now()` against the live `js/dataEngine.js` module with `seed = 20261224` (`0` invalid records):

| Operation | Measured | Config Budget | Result |
| --- | ---: | ---: | --- |
| Dataset seed (`50,000` records) | `186.1 ms` | `600.0 ms` | Within budget |
| Full schema validation (`50,000` records) | `14.8 ms` | `600.0 ms` | Within budget |
| Unfiltered scan + status aggregation (`All`) | `12.4 ms` | `180.0 ms` | Within budget |
| Unfiltered sort (`50,000` rows by `date desc`) | `31.8 ms` | `180.0 ms` | Within budget |
| Unfiltered pagination slice (`25` rows) | `0.2 ms` | `80.0 ms` | Within budget |
| Filtered query (`CS-101`, `Present`, `Computer Science` → `1,679` rows) | `5.0 ms` | `180.0 ms` | Within budget |
| Filtered sort (`1,679` rows by `attendanceRate desc`) | `1.8 ms` | `180.0 ms` | Within budget |
| Filtered pagination slice (`25` rows) | `< 0.1 ms` | `80.0 ms` | Within budget |

Browser-side `DocumentFragment` DOM rendering time is also measured live in the **Measured timings** panel using `performance.now()`.

## Design Notes — Level 22 Aesthetic CSS Micro-Effects

- **Cool neutral slate palette (60-30-10)**: Crisp light canvas (`#f6f7f9`) with matching dark mode support (`@media (prefers-color-scheme: dark)` plus manual toggle), single-level card elevation, and indigo accent (`#26468c` / `#7da2f0`) reserved for interactive controls and active states.
- **Zero-pill metadata discipline**: Static metadata (counts, dates, departments, statuses, timings) renders as clean unboxed text with `·` separators and tabular numerals (`font-variant-numeric: tabular-nums`).
- **Compositor-only GPU motion**: Animations animate strictly `transform` and `opacity` (never `width`, `height`, `top`, `left`, or `margin`):
  - **Shimmer skeleton loader**: Exact `42px` row-height skeleton bars with a `translate3d(-100%, 0, 0) → translate3d(100%, 0, 0)` sweep inside `::after`.
  - **Toast animation panels**: Slide/scale entry & exit via `translate3d` and `opacity`, bounded queue (`maxVisibleToasts`), and a `scaleX(1) → scaleX(0)` progress bar synced to `toastDurationMs` that pauses on hover/focus (`animation-play-state: paused`).
  - **Sliding segmented control**: Active status filter indicator glides via `translate3d(var(--seg-x), 0, 0) scaleX(var(--seg-w))`.
  - **Modular interactions**: `.fx-hover-lift` (pseudo-element shadow fade + `-1.5px` lift), `.fx-press` (90ms tactile compression), `.fx-focus` (`:focus-visible` halo ring only), `.fx-row` (hover highlight + gentle staggered entrance), `.sort-indicator` (180° chevron rotation), `.fx-shake` (validation rejection micro-shake), and `.meter-fill` (`scaleX` attendance distribution bars).
- **Full reduced-motion compliance**: `@media (prefers-reduced-motion: reduce)` and the interactive `Motion: Reduced` toggle (`data-motion="reduced"`) disable shimmer sweeps, spring lifts, shakes, and staggered row entrances immediately while preserving layout legibility and accessible controls.

## Security Check

- **XSS Prevention**: Zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, or `new Function` anywhere in `js/`. All dynamic text, including untrusted queries, student details, and toast notifications, is inserted exclusively via `document.createElement`, `DocumentFragment`, `textContent`, and `replaceChildren`.
- **Control-Character Stripping**: `stripControlChars()` removes C0 controls (`\u0000-\u001F`), DEL/C1 controls (`\u007F-\u009F`), zero-width characters (`\u200B-\u200F`, `\u2060-\u206F`, `\uFEFF`), and Unicode bidi overrides (`\u202A-\u202E`) before query matching, CSV export, and toast rendering.
- **CSV Formula Injection Neutralization**: `escapeCsvCell()` prefixes spreadsheet formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`) with a leading single quote and applies RFC-4180 quoting.
- **No Hardcoded Secrets or External Dependencies**: `scripts/validate.mjs` scans every JS file and `index.html` to reject inline secret patterns, external CDN `<script>`/`<link>` tags, inline event handlers, and inline style attributes.
- **Server Security Headers**: `scripts/serve.mjs` enforces path-traversal containment and emits `Content-Security-Policy` (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `X-Frame-Options: DENY`.

## Automated Testing & CI

`tests/microEffectsEngine.test.mjs` uses Node.js's built-in `node:test` runner (zero third-party test packages) to verify:

1. Valid `attendance.config.json` loading and safe clamping/fallback on malformed, null, negative, NaN, and inverted configs.
2. Upfront input validation (null/blank/whitespace queries, control-character stripping, oversized truncation, inert XSS payloads, out-of-bounds page/pageSize clamping, allowlists, CSV formula neutralization).
3. Empty dataset rendering/pagination safety and malformed record rejection.
4. Toast queue limits (oldest eviction at `maxVisibleToasts`, blank rejection, control-character stripping, duration clamping, dismissal).
5. Full 50,000-record deterministic seeding, validation (`0` invalid rows), filtering, sorting, pagination, and strict `performance.now()` timing budget assertions.
6. Static security scan across `js/` and verification of `prefers-reduced-motion: reduce` in `css/micro-effects.css`.

GitHub Actions (`.github/workflows/ci.yml`) runs `node scripts/validate.mjs` and `node --test tests/microEffectsEngine.test.mjs` on every push (`on: push`).

## Trade-offs Report

| Decision | Benefit | Trade-off |
| --- | --- | --- |
| Zero external libraries (pure HTML/CSS/ES2022+) | Zero bundle bloat, zero supply-chain surface, offline-ready, instant CI | Manual DOM event wiring and indicator geometry calculation instead of a virtual DOM |
| Pre-indexed `searchIndex` string per record | Sub-15 ms single-pass multi-token search across 50,000 rows | Slightly higher memory footprint (~5–8 MB for cached lowercase index strings) |
| Synchronous main-thread filtering & sorting | Simpler deterministic architecture and zero worker serialization overhead | Very large future datasets (>250k rows) would benefit from a Web Worker |
| Deterministic Mulberry32 PRNG client-side seeding | Reproducible benchmarks, instant zero-backend demos, repeatable CI timings | Changes made in the detail drawer live only in memory for the current session |
| System font stacks over web fonts | Zero external network requests and zero flash of unstyled text | Subtle typography metric differences across macOS, Windows, and Linux |
| `scaleX` CSS indicator instead of `width` animation | Guaranteed 60fps GPU-composited motion with zero layout reflow | Border radius on the indicator stays sharp on extreme width changes unless kept modest |

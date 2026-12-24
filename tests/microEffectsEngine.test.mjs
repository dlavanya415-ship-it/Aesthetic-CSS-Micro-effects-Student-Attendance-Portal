/**
 * Automated edge-case, security, and 50,000-record performance budget tests.
 * Uses only Node.js built-in test runner (node:test) and assertions (node:assert/strict).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_CONFIG, normalizeConfig } from '../js/config.js';
import {
  buildAttendanceCsv,
  computeDepartmentStats,
  queryAttendanceRecords,
  seedAttendanceRecords,
} from '../js/dataEngine.js';
import { ToastQueue } from '../js/toastManager.js';
import {
  clampPage,
  clampPageSize,
  escapeCsvCell,
  sanitizeQuery,
  stripControlChars,
  validateAttendanceRecord,
  validateDepartmentFilter,
  validateSort,
  validateStatusFilter,
} from '../js/validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configRaw = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'config/attendance.config.json'), 'utf8')
);
const { config: APP_CONFIG, isValid: CONFIG_VALID } = normalizeConfig(configRaw);

describe('Configuration validation & malformed config handling', () => {
  it('loads attendance.config.json cleanly with 50,000 datasetSize', () => {
    assert.equal(CONFIG_VALID, true);
    assert.equal(APP_CONFIG.datasetSize, 50000);
    assert.equal(APP_CONFIG.defaultPageSize, 25);
    assert.equal(APP_CONFIG.maxPageSize, 100);
    assert.ok(APP_CONFIG.maxQueryLength > 0);
    assert.ok(APP_CONFIG.maxVisibleToasts >= 1);
    assert.ok(APP_CONFIG.budgets.seedMs > 0);
    assert.ok(APP_CONFIG.budgets.filterMs > 0);
    assert.ok(APP_CONFIG.budgets.renderMs > 0);
  });

  it('falls back safely for null, arrays, and primitive malformed configs', () => {
    for (const bad of [null, undefined, 'invalid', 42, []]) {
      const res = normalizeConfig(bad);
      assert.equal(res.isValid, false);
      assert.ok(res.warnings.length > 0);
      assert.equal(res.config.datasetSize, DEFAULT_CONFIG.datasetSize);
      assert.equal(res.config.maxPageSize, DEFAULT_CONFIG.maxPageSize);
    }
  });

  it('clamps negative, NaN, oversized, and inverted pageSize fields', () => {
    const res = normalizeConfig({
      datasetSize: -100,
      maxPageSize: 20,
      defaultPageSize: 500,
      allowedPageSizes: [-5, 'bad', 999],
      maxQueryLength: Number.NaN,
      debounceMs: -50,
      toastDurationMs: 100,
      maxVisibleToasts: 99,
      skeletonDelayMs: 99999,
      budgets: { seedMs: -1, filterMs: 'fast', renderMs: 0 },
    });

    assert.equal(res.isValid, false);
    assert.equal(res.config.datasetSize, 0);
    assert.equal(res.config.maxPageSize, 20);
    assert.equal(res.config.defaultPageSize, 20);
    assert.deepEqual(res.config.allowedPageSizes, [1, 20]);
    assert.equal(res.config.maxQueryLength, DEFAULT_CONFIG.maxQueryLength);
    assert.equal(res.config.debounceMs, 0);
    assert.equal(res.config.toastDurationMs, 1000);
    assert.equal(res.config.maxVisibleToasts, 10);
    assert.equal(res.config.skeletonDelayMs, 2000);
    assert.equal(res.config.budgets.seedMs, 10);
    assert.equal(res.config.budgets.filterMs, DEFAULT_CONFIG.budgets.filterMs);
    assert.equal(res.config.budgets.renderMs, 5);
  });
});

describe('Upfront input validation & control-character stripping', () => {
  it('handles null, undefined, blank, and whitespace-only queries', () => {
    assert.equal(sanitizeQuery(null, 120).value, '');
    assert.equal(sanitizeQuery(undefined, 120).value, '');
    assert.equal(sanitizeQuery('    \t\n  ', 120).value, '');
  });

  it('strips C0/C1, zero-width, and bidi override control characters', () => {
    const dirty = 'Aarav\u0000\u0007\u200B\u202E\u009F Patel';
    const clean = stripControlChars(dirty);
    assert.equal(clean, 'Aarav Patel');

    const info = sanitizeQuery(dirty, 120);
    assert.equal(info.value, 'Aarav Patel');
    assert.equal(info.sanitized, true);
    assert.equal(info.strippedCount, 5);
  });

  it('truncates oversized queries strictly to maxQueryLength', () => {
    const oversized = 'A'.repeat(APP_CONFIG.maxQueryLength + 75);
    const info = sanitizeQuery(oversized, APP_CONFIG.maxQueryLength);
    assert.equal(info.value.length, APP_CONFIG.maxQueryLength);
    assert.equal(info.truncated, true);
    assert.equal(info.reason, 'truncated');
  });

  it('treats XSS-like payloads as inert plain text strings without throwing', () => {
    const payload = '<img src=x onerror=alert(1)>';
    const info = sanitizeQuery(payload, 120);
    assert.equal(info.value, payload);
  });

  it('clamps page and pageSize cleanly across out-of-bounds inputs', () => {
    assert.equal(clampPageSize(0, 25, 100), 1);
    assert.equal(clampPageSize(-10, 25, 100), 1);
    assert.equal(clampPageSize(9999, 25, 100), 100);
    assert.equal(clampPageSize('not-a-number', 25, 100), 25);

    assert.deepEqual(clampPage(-5, 100, 25), { page: 1, totalPages: 4, clamped: true });
    assert.deepEqual(clampPage(999, 100, 25), { page: 4, totalPages: 4, clamped: true });
    assert.deepEqual(clampPage(2, 0, 25), { page: 1, totalPages: 1, clamped: true });
    assert.deepEqual(clampPage(1, 0, 25), { page: 1, totalPages: 1, clamped: false });
  });

  it('validates status, department, and sort allowlists', () => {
    assert.equal(validateStatusFilter('Present'), 'Present');
    assert.equal(validateStatusFilter('DROP TABLE'), 'All');
    assert.equal(validateDepartmentFilter('Physics', ['Physics']), 'Physics');
    assert.equal(validateDepartmentFilter('Unknown', ['Physics']), 'All');
    assert.deepEqual(validateSort('__proto__', 'sideways'), { key: 'date', direction: 'desc' });
  });

  it('neutralizes CSV formula injection payloads', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('+cmd|calc'), "'+cmd|calc");
    assert.equal(escapeCsvCell('@evil'), "'@evil");
    assert.equal(escapeCsvCell('Hello, "World"'), '"Hello, ""World"""');
  });
});

describe('Empty dataset & boundary queries', () => {
  it('returns safe empty result with zero crashes on empty array', () => {
    const result = queryAttendanceRecords(
      [],
      { query: 'STU-10001', status: 'Present', page: 50, pageSize: 500 },
      APP_CONFIG
    );
    assert.equal(result.totalRecords, 0);
    assert.equal(result.totalMatched, 0);
    assert.equal(result.rows.length, 0);
    assert.equal(result.page, 1);
    assert.equal(result.totalPages, 1);
    assert.equal(result.startIndex, 0);
    assert.equal(result.endIndex, 0);
    assert.equal(result.pageSize, APP_CONFIG.maxPageSize);
    assert.equal(result.pageClamped, true);
    assert.deepEqual(computeDepartmentStats([]), []);
  });

  it('rejects malformed attendance records during validation', () => {
    assert.equal(validateAttendanceRecord(null), false);
    assert.equal(
      validateAttendanceRecord({
        studentId: 'STU-1',
        studentName: 'Test',
        department: 'Physics',
        courseCode: 'PHYS-101',
        date: 'bad-date',
        status: 'Present',
        attendanceRate: 90,
      }),
      false
    );
    assert.equal(
      validateAttendanceRecord({
        studentId: 'STU-1',
        studentName: 'Test',
        department: 'Physics',
        courseCode: 'PHYS-101',
        date: '2026-12-24',
        status: 'Present',
        attendanceRate: 150,
      }),
      false
    );
  });
});

describe('Toast queue limits & sanitization', () => {
  it('evicts oldest toast when maxVisibleToasts is exceeded', () => {
    const queue = new ToastQueue({ maxVisibleToasts: 3, toastDurationMs: 4000 });
    const t1 = queue.enqueue({ title: 'First', message: '1', variant: 'info' }).added;
    queue.enqueue({ title: 'Second', message: '2', variant: 'success' });
    queue.enqueue({ title: 'Third', message: '3', variant: 'warning' });
    const fourth = queue.enqueue({ title: 'Fourth', message: '4', variant: 'error' });

    assert.equal(queue.size, 3);
    assert.equal(fourth.evicted.length, 1);
    assert.equal(fourth.evicted[0].id, t1.id);
    assert.deepEqual(
      queue.getActive().map((t) => t.title),
      ['Second', 'Third', 'Fourth']
    );
  });

  it('rejects blank toasts and strips control characters', () => {
    const queue = new ToastQueue({ maxVisibleToasts: 4, toastDurationMs: 4200 });
    const blank = queue.enqueue({ title: '   ', message: '\u0000\u200B' });
    assert.equal(blank.added, null);
    assert.equal(queue.size, 0);

    const safe = queue.enqueue({
      title: 'Alert\u0007',
      message: 'Line\u0000break',
      variant: 'unknown',
      durationMs: 100,
    }).added;
    assert.equal(safe.title, 'Alert');
    assert.equal(safe.message, 'Linebreak');
    assert.equal(safe.variant, 'info');
    assert.equal(safe.durationMs, 1000);

    queue.dismiss(safe.id);
    assert.equal(queue.size, 0);
  });
});

describe('50,000-record dataset integrity & timing budgets', () => {
  const seeded = seedAttendanceRecords(APP_CONFIG.datasetSize);

  it('seeds exactly 50,000 valid records within seed budget', () => {
    assert.equal(seeded.records.length, 50000);
    assert.equal(seeded.invalidCount, 0);
    assert.ok(
      seeded.timings.seedMs <= APP_CONFIG.budgets.seedMs,
      `Seed time ${seeded.timings.seedMs.toFixed(1)}ms exceeded budget ${APP_CONFIG.budgets.seedMs}ms`
    );
  });

  it('filters, sorts, and paginates 50,000 records within filter budget', () => {
    const filtered = queryAttendanceRecords(
      seeded.records,
      {
        query: 'CS-101',
        status: 'Present',
        department: 'Computer Science',
        sortKey: 'attendanceRate',
        sortDirection: 'desc',
        page: 1,
        pageSize: 25,
      },
      APP_CONFIG
    );

    assert.ok(filtered.totalMatched > 0);
    assert.equal(filtered.rows.length, Math.min(25, filtered.totalMatched));
    for (let i = 1; i < filtered.rows.length; i++) {
      assert.ok(filtered.rows[i - 1].attendanceRate >= filtered.rows[i].attendanceRate);
    }
    assert.ok(
      filtered.timings.filterMs <= APP_CONFIG.budgets.filterMs,
      `Filter time ${filtered.timings.filterMs.toFixed(1)}ms exceeded budget ${APP_CONFIG.budgets.filterMs}ms`
    );
    assert.ok(
      filtered.timings.paginateMs <= APP_CONFIG.budgets.renderMs,
      `Paginate time ${filtered.timings.paginateMs.toFixed(1)}ms exceeded budget ${APP_CONFIG.budgets.renderMs}ms`
    );
  });

  it('handles unmatched XSS query over 50,000 rows safely with zero matches', () => {
    const result = queryAttendanceRecords(
      seeded.records,
      { query: '<script>alert(1)</script>', status: 'All', page: 1, pageSize: 25 },
      APP_CONFIG
    );
    assert.equal(result.totalMatched, 0);
    assert.equal(result.rows.length, 0);
  });

  it('exports safe CSV rows including formula neutralization', () => {
    const csv = buildAttendanceCsv([
      {
        studentId: '=STU-1',
        studentName: 'Aarav, "Test"',
        department: 'Physics',
        courseCode: 'PHYS-115',
        courseTitle: 'Classical Mechanics',
        date: '2026-12-24',
        sessionTime: '10:00',
        room: 'Hall A-102',
        status: 'Present',
        attendanceRate: 95.4,
      },
    ]);
    assert.ok(csv.includes("'=STU-1"));
    assert.ok(csv.includes('"Aarav, ""Test"""'));
  });
});

describe('Static security & reduced-motion guarantees', () => {
  it('contains zero innerHTML, outerHTML, insertAdjacentHTML, document.write, or eval in js/', () => {
    const jsDir = path.join(rootDir, 'js');
    for (const file of fs.readdirSync(jsDir)) {
      if (!file.endsWith('.js')) continue;
      const source = fs.readFileSync(path.join(jsDir, file), 'utf8');
      assert.equal(/\.innerHTML\b/.test(source), false, `Found innerHTML in js/${file}`);
      assert.equal(/\.outerHTML\b/.test(source), false, `Found outerHTML in js/${file}`);
      assert.equal(/\binsertAdjacentHTML\b/.test(source), false, `Found insertAdjacentHTML in js/${file}`);
      assert.equal(/\bdocument\.write(ln)?\s*\(/.test(source), false, `Found document.write in js/${file}`);
      assert.equal(/\beval\s*\(/.test(source), false, `Found eval in js/${file}`);
      assert.equal(/\bnew\s+Function\s*\(/.test(source), false, `Found new Function in js/${file}`);
    }
  });

  it('declares prefers-reduced-motion: reduce in css/micro-effects.css', () => {
    const css = fs.readFileSync(path.join(rootDir, 'css/micro-effects.css'), 'utf8');
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
  });
});

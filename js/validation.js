/**
 * Upfront input validation, control-character stripping, clamping, and CSV safety helpers.
 * Pure ES2022+ with zero external dependencies.
 */

export const VALID_STATUSES = Object.freeze(['Present', 'Absent', 'Late', 'Excused']);
export const STATUS_FILTER_OPTIONS = Object.freeze(['All', ...VALID_STATUSES]);

export const VALID_SORT_KEYS = Object.freeze([
  'studentId',
  'studentName',
  'department',
  'courseCode',
  'date',
  'status',
  'attendanceRate',
]);

// Matches C0 controls, DEL, C1 controls, zero-width chars, and Unicode bidi overrides
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const MULTI_SPACE_REGEX = /\s+/g;

/**
 * Strip invisible control characters, zero-width joiners, and bidi overrides.
 * Converts null/undefined safely to an empty string.
 */
export function stripControlChars(input) {
  if (input === null || input === undefined) {
    return '';
  }
  const str = typeof input === 'string' ? input : String(input);
  return str.replace(CONTROL_CHAR_REGEX, '');
}

/**
 * Validate and sanitize a search query before filtering.
 * Returns structured diagnostics so the UI can communicate sanitization transparently.
 */
export function sanitizeQuery(rawQuery, maxQueryLength = 120) {
  const safeMax =
    typeof maxQueryLength === 'number' && Number.isFinite(maxQueryLength) && maxQueryLength >= 1
      ? Math.floor(maxQueryLength)
      : 120;

  if (rawQuery === null || rawQuery === undefined) {
    return { value: '', sanitized: false, truncated: false, strippedCount: 0, reason: 'empty' };
  }

  const rawString = typeof rawQuery === 'string' ? rawQuery : String(rawQuery);
  const withoutControls = stripControlChars(rawString);
  const strippedCount = rawString.length - withoutControls.length;
  const collapsed = withoutControls.replace(MULTI_SPACE_REGEX, ' ').trim();

  if (collapsed.length === 0) {
    return {
      value: '',
      sanitized: strippedCount > 0,
      truncated: false,
      strippedCount,
      reason: strippedCount > 0 ? 'controls-stripped' : 'blank',
    };
  }

  let value = collapsed;
  let truncated = false;
  if (collapsed.length > safeMax) {
    value = collapsed.slice(0, safeMax);
    truncated = true;
  }

  const reason = truncated
    ? 'truncated'
    : strippedCount > 0
      ? 'controls-stripped'
      : 'ok';

  return {
    value,
    sanitized: strippedCount > 0 || truncated,
    truncated,
    strippedCount,
    reason,
  };
}

/**
 * Clamp requested page size to [1, maxPageSize].
 */
export function clampPageSize(rawSize, fallback = 25, maxPageSize = 100) {
  const safeMax =
    typeof maxPageSize === 'number' && Number.isFinite(maxPageSize) && maxPageSize >= 1
      ? Math.floor(maxPageSize)
      : 100;
  const safeFallback = Math.min(
    safeMax,
    Math.max(1, Number.isFinite(fallback) ? Math.floor(fallback) : 25)
  );
  const numeric = typeof rawSize === 'number' ? rawSize : Number(rawSize);
  if (!Number.isFinite(numeric)) {
    return safeFallback;
  }
  return Math.min(safeMax, Math.max(1, Math.floor(numeric)));
}

/**
 * Clamp page index to [1, totalPages]. When totalItems is 0, page is always 1.
 */
export function clampPage(rawPage, totalItems, pageSize) {
  const safeItems =
    typeof totalItems === 'number' && Number.isFinite(totalItems) && totalItems > 0
      ? Math.floor(totalItems)
      : 0;
  const safeSize =
    typeof pageSize === 'number' && Number.isFinite(pageSize) && pageSize >= 1
      ? Math.floor(pageSize)
      : 25;
  const totalPages = Math.max(1, Math.ceil(safeItems / safeSize));

  const numeric = typeof rawPage === 'number' ? rawPage : Number(rawPage);
  if (!Number.isFinite(numeric)) {
    return { page: 1, totalPages, clamped: rawPage !== undefined && rawPage !== null && rawPage !== '' };
  }
  const intPage = Math.floor(numeric);
  const clampedPage = Math.min(totalPages, Math.max(1, intPage));
  return {
    page: clampedPage,
    totalPages,
    clamped: clampedPage !== intPage,
  };
}

/**
 * Allowlist check for status filter.
 */
export function validateStatusFilter(rawStatus) {
  if (typeof rawStatus !== 'string') {
    return 'All';
  }
  const cleaned = stripControlChars(rawStatus).trim();
  return STATUS_FILTER_OPTIONS.includes(cleaned) ? cleaned : 'All';
}

/**
 * Allowlist check for department filter.
 */
export function validateDepartmentFilter(rawDepartment, validDepartments) {
  if (typeof rawDepartment !== 'string' || !Array.isArray(validDepartments)) {
    return 'All';
  }
  const cleaned = stripControlChars(rawDepartment).trim();
  return cleaned === 'All' || validDepartments.includes(cleaned) ? cleaned : 'All';
}

/**
 * Allowlist check for sort column and direction.
 */
export function validateSort(rawKey, rawDirection) {
  const key = VALID_SORT_KEYS.includes(rawKey) ? rawKey : 'date';
  const direction = rawDirection === 'asc' || rawDirection === 'desc' ? rawDirection : 'desc';
  return { key, direction };
}

/**
 * Validate a single attendance record structure.
 */
export function validateAttendanceRecord(record) {
  if (!record || typeof record !== 'object') {
    return false;
  }
  if (typeof record.studentId !== 'string' || record.studentId.trim().length === 0) {
    return false;
  }
  if (typeof record.studentName !== 'string' || record.studentName.trim().length === 0) {
    return false;
  }
  if (typeof record.department !== 'string' || record.department.trim().length === 0) {
    return false;
  }
  if (typeof record.courseCode !== 'string' || record.courseCode.trim().length === 0) {
    return false;
  }
  if (typeof record.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.date)) {
    return false;
  }
  if (!VALID_STATUSES.includes(record.status)) {
    return false;
  }
  if (
    typeof record.attendanceRate !== 'number' ||
    !Number.isFinite(record.attendanceRate) ||
    record.attendanceRate < 0 ||
    record.attendanceRate > 100
  ) {
    return false;
  }
  return true;
}

/**
 * Escape a value for RFC-4180 CSV export while neutralizing formula injection.
 */
export function escapeCsvCell(value) {
  const clean = stripControlChars(value);
  const formulaNeutralized = /^[=+\-@\t\r]/.test(clean) ? `'${clean}` : clean;
  if (/[",\n\r]/.test(formulaNeutralized)) {
    return `"${formulaNeutralized.replace(/"/g, '""')}"`;
  }
  return formulaNeutralized;
}

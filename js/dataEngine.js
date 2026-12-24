/**
 * Deterministic 50,000-record Student Attendance data engine.
 * Includes seeded PRNG generation, record validation, fast single-pass filtering,
 * stable sorting, pagination, summary aggregations, and performance.now() timing.
 */

import {
  VALID_STATUSES,
  clampPage,
  clampPageSize,
  escapeCsvCell,
  sanitizeQuery,
  validateAttendanceRecord,
  validateDepartmentFilter,
  validateSort,
  validateStatusFilter,
} from './validation.js';

export const DEPARTMENTS = Object.freeze([
  'Computer Science',
  'Mathematics',
  'Physics',
  'Electrical Eng',
  'Mechanical Eng',
  'Biology',
  'Economics',
  'Architecture',
  'Chemistry',
  'Psychology',
  'Data Science',
  'Civil Eng',
]);

const COURSES_BY_DEPT = Object.freeze({
  'Computer Science': [
    ['CS-101', 'Algorithms & Data Structures'],
    ['CS-214', 'Operating Systems'],
  ],
  Mathematics: [
    ['MATH-202', 'Linear Algebra'],
    ['MATH-310', 'Probability Theory'],
  ],
  Physics: [
    ['PHYS-115', 'Classical Mechanics'],
    ['PHYS-240', 'Electromagnetism'],
  ],
  'Electrical Eng': [
    ['EE-180', 'Circuit Analysis'],
    ['EE-305', 'Signal Processing'],
  ],
  'Mechanical Eng': [
    ['ME-140', 'Thermodynamics'],
    ['ME-260', 'Fluid Mechanics'],
  ],
  Biology: [
    ['BIO-112', 'Molecular Genetics'],
    ['BIO-228', 'Cellular Physiology'],
  ],
  Economics: [
    ['ECON-105', 'Macroeconomics'],
    ['ECON-230', 'Econometrics'],
  ],
  Architecture: [
    ['ARCH-120', 'Structural Design'],
    ['ARCH-215', 'Urban Systems'],
  ],
  Chemistry: [
    ['CHEM-108', 'Organic Chemistry'],
    ['CHEM-244', 'Physical Chemistry'],
  ],
  Psychology: [
    ['PSY-101', 'Cognitive Science'],
    ['PSY-220', 'Research Methods'],
  ],
  'Data Science': [
    ['DS-201', 'Statistical Inference'],
    ['DS-320', 'Applied Modeling'],
  ],
  'Civil Eng': [
    ['CE-150', 'Geotechnical Engineering'],
    ['CE-275', 'Structural Dynamics'],
  ],
});

const FIRST_NAMES = Object.freeze([
  'Aarav', 'Aditi', 'Amelia', 'Arjun', 'Ben', 'Camila', 'Chloe', 'Daniel',
  'Diya', 'Elena', 'Ethan', 'Farah', 'Gabriel', 'Hannah', 'Harsh', 'Isaac',
  'Isla', 'Julian', 'Kavya', 'Liam', 'Maya', 'Meera', 'Nathan', 'Nisha',
  'Noah', 'Olivia', 'Omar', 'Priya', 'Rohan', 'Sofia', 'Tanvi', 'Vikram',
  'Yuki', 'Zara', 'Lucas', 'Ananya',
]);

const LAST_NAMES = Object.freeze([
  'Agarwal', 'Bhatia', 'Brooks', 'Chen', 'Chowdhury', 'Das', 'Diaz', 'Foster',
  'Gupta', 'Hassan', 'Hayes', 'Iyer', 'Jain', 'Kapoor', 'Khan', 'Kim',
  'Kulkarni', 'Lin', 'Mehta', 'Menon', 'Miller', 'Nair', 'Patel', 'Rao',
  'Reddy', 'Rivera', 'Shah', 'Sharma', 'Singh', 'Sinha', 'Tanaka', 'Turner',
  'Varma', 'Walker', 'Wu', 'Zhang',
]);

const SESSIONS = Object.freeze(['08:30', '10:00', '11:30', '13:30', '15:00', '16:30']);
const ROOMS = Object.freeze(['Hall A-102', 'Hall B-204', 'Lab C-14', 'Studio D-08', 'Auditorium 1', 'Room E-312']);
const REMARKS = Object.freeze({
  Present: 'Checked in on time via classroom roster.',
  Absent: 'No check-in recorded for this session.',
  Late: 'Arrived 9 minutes after session start.',
  Excused: 'Approved academic or medical leave on file.',
});

// High-resolution monotonic clock available in browsers and Node.js
function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) so benchmarks and tests are reproducible.
 */
function createSeededRandom(seed = 20261224) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildDateLookup(dayCount = 120) {
  const dates = new Array(dayCount);
  // Fixed anchor date so output is deterministic across runs and time zones
  const baseUtc = Date.UTC(2026, 11, 24);
  for (let i = 0; i < dayCount; i++) {
    const d = new Date(baseUtc - i * 86400000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    dates[i] = `${y}-${m}-${day}`;
  }
  return dates;
}

/**
 * Weighted status selector mirroring realistic university attendance distribution.
 * ~79% Present, ~9% Late, ~8% Absent, ~4% Excused.
 */
function pickStatus(r) {
  if (r < 0.79) return 'Present';
  if (r < 0.88) return 'Late';
  if (r < 0.96) return 'Absent';
  return 'Excused';
}

/**
 * Seed and validate attendance records, returning measured timings.
 */
export function seedAttendanceRecords(count, seed = 20261224) {
  const safeCount =
    typeof count === 'number' && Number.isFinite(count) && count > 0
      ? Math.floor(count)
      : 0;

  const seedStart = nowMs();
  const rand = createSeededRandom(seed);
  const dates = buildDateLookup(120);
  const deptLen = DEPARTMENTS.length;
  const firstLen = FIRST_NAMES.length;
  const lastLen = LAST_NAMES.length;
  const sessionLen = SESSIONS.length;
  const roomLen = ROOMS.length;

  const records = new Array(safeCount);
  for (let i = 0; i < safeCount; i++) {
    const deptIdx = (rand() * deptLen) | 0;
    const department = DEPARTMENTS[deptIdx];
    const courses = COURSES_BY_DEPT[department];
    const coursePair = courses[(rand() * courses.length) | 0];
    const first = FIRST_NAMES[(rand() * firstLen) | 0];
    const last = LAST_NAMES[(rand() * lastLen) | 0];
    const studentName = `${first} ${last}`;
    const studentNum = 10000 + (i % 12000);
    const studentId = `STU-${studentNum}`;
    const cohortYear = 2024 + (studentNum % 4);
    const dateIdx = (rand() * dates.length) | 0;
    const date = dates[dateIdx];
    const sessionTime = SESSIONS[(rand() * sessionLen) | 0];
    const room = ROOMS[(rand() * roomLen) | 0];
    const status = pickStatus(rand());
    const baseRate =
      status === 'Present'
        ? 86 + rand() * 14
        : status === 'Excused'
          ? 78 + rand() * 18
          : status === 'Late'
            ? 70 + rand() * 22
            : 48 + rand() * 34;
    const attendanceRate = Math.round(baseRate * 10) / 10;
    const recordId = i + 1;

    records[i] = {
      id: recordId,
      studentId,
      studentName,
      department,
      courseCode: coursePair[0],
      courseTitle: coursePair[1],
      cohort: `Cohort ${cohortYear}`,
      date,
      sessionTime,
      room,
      status,
      attendanceRate,
      notes: REMARKS[status],
      // Pre-indexed lowercase string avoids per-keystroke allocations over 50k rows
      searchIndex: `${studentId} ${studentName} ${department} ${coursePair[0]} ${coursePair[1]} ${date} ${status} ${room}`.toLowerCase(),
    };
  }
  const seedMs = nowMs() - seedStart;

  const validateStart = nowMs();
  let invalidCount = 0;
  for (let i = 0; i < records.length; i++) {
    if (!validateAttendanceRecord(records[i])) {
      invalidCount++;
    }
  }
  const validateMs = nowMs() - validateStart;

  return {
    records,
    invalidCount,
    timings: {
      seedMs,
      validateMs,
    },
  };
}

/**
 * Filter, aggregate, sort, and paginate attendance records with measured timings.
 */
export function queryAttendanceRecords(records, params, config) {
  const safeRecords = Array.isArray(records) ? records : [];
  const queryInfo = sanitizeQuery(params?.query, config?.maxQueryLength);
  const statusFilter = validateStatusFilter(params?.status);
  const departmentFilter = validateDepartmentFilter(params?.department, DEPARTMENTS);
  const { key: sortKey, direction: sortDirection } = validateSort(
    params?.sortKey,
    params?.sortDirection
  );
  const pageSize = clampPageSize(
    params?.pageSize,
    config?.defaultPageSize,
    config?.maxPageSize
  );

  // Single-pass filter + status distribution counts over the dataset
  const filterStart = nowMs();
  const hasQuery = queryInfo.value.length > 0;
  const tokens = hasQuery ? queryInfo.value.toLowerCase().split(' ') : null;
  const tokenCount = tokens ? tokens.length : 0;
  const hasStatus = statusFilter !== 'All';
  const hasDepartment = departmentFilter !== 'All';

  const statusCounts = {
    Present: 0,
    Absent: 0,
    Late: 0,
    Excused: 0,
  };
  let rateSum = 0;
  const matched = [];

  for (let i = 0; i < safeRecords.length; i++) {
    const rec = safeRecords[i];
    if (hasDepartment && rec.department !== departmentFilter) {
      continue;
    }
    if (hasQuery) {
      const idx = rec.searchIndex ?? `${rec.studentId} ${rec.studentName} ${rec.department} ${rec.courseCode} ${rec.date} ${rec.status}`.toLowerCase();
      let allMatch = true;
      for (let t = 0; t < tokenCount; t++) {
        if (idx.indexOf(tokens[t]) === -1) {
          allMatch = false;
          break;
        }
      }
      if (!allMatch) {
        continue;
      }
    }

    // Track status totals for the current query + department slice
    statusCounts[rec.status] = (statusCounts[rec.status] ?? 0) + 1;

    if (hasStatus && rec.status !== statusFilter) {
      continue;
    }

    matched.push(rec);
    rateSum += rec.attendanceRate;
  }
  const filterMs = nowMs() - filterStart;

  // Sort matched records
  const sortStart = nowMs();
  const dir = sortDirection === 'asc' ? 1 : -1;
  if (matched.length > 1) {
    if (sortKey === 'attendanceRate') {
      matched.sort((a, b) => (a.attendanceRate - b.attendanceRate) * dir || a.id - b.id);
    } else if (sortKey === 'date') {
      matched.sort((a, b) => {
        if (a.date === b.date) {
          return (a.id - b.id) * dir;
        }
        return (a.date < b.date ? -1 : 1) * dir;
      });
    } else {
      matched.sort((a, b) => {
        const av = a[sortKey];
        const bv = b[sortKey];
        if (av === bv) {
          return a.id - b.id;
        }
        return (av < bv ? -1 : 1) * dir;
      });
    }
  }
  const sortMs = nowMs() - sortStart;

  // Paginate safely with out-of-bounds clamping
  const pageStart = nowMs();
  const pagination = clampPage(params?.page, matched.length, pageSize);
  const startIndex = (pagination.page - 1) * pageSize;
  const endIndex = Math.min(matched.length, startIndex + pageSize);
  const rows = matched.slice(startIndex, endIndex);
  const paginateMs = nowMs() - pageStart;

  const averageRate = matched.length > 0 ? rateSum / matched.length : 0;
  const sliceTotal =
    statusCounts.Present + statusCounts.Absent + statusCounts.Late + statusCounts.Excused;
  const presentShare = sliceTotal > 0 ? (statusCounts.Present / sliceTotal) * 100 : 0;

  return {
    rows,
    matched,
    totalRecords: safeRecords.length,
    totalMatched: matched.length,
    page: pagination.page,
    totalPages: pagination.totalPages,
    pageClamped: pagination.clamped,
    pageSize,
    startIndex: matched.length > 0 ? startIndex + 1 : 0,
    endIndex,
    queryInfo,
    statusFilter,
    departmentFilter,
    sortKey,
    sortDirection,
    summary: {
      statusCounts,
      sliceTotal,
      averageRate,
      presentShare,
      statuses: VALID_STATUSES,
    },
    timings: {
      filterMs,
      sortMs,
      paginateMs,
      totalQueryMs: filterMs + sortMs + paginateMs,
    },
  };
}

/**
 * Compute per-department attendance rate overview across all records.
 */
export function computeDepartmentStats(records) {
  const safeRecords = Array.isArray(records) ? records : [];
  const stats = new Map();
  for (const dept of DEPARTMENTS) {
    stats.set(dept, { department: dept, total: 0, present: 0, rateSum: 0 });
  }
  for (let i = 0; i < safeRecords.length; i++) {
    const rec = safeRecords[i];
    const bucket = stats.get(rec.department);
    if (!bucket) continue;
    bucket.total++;
    if (rec.status === 'Present') {
      bucket.present++;
    }
    bucket.rateSum += rec.attendanceRate;
  }
  return Array.from(stats.values())
    .filter((entry) => entry.total > 0)
    .map((entry) => ({
      department: entry.department,
      total: entry.total,
      presentRate: (entry.present / entry.total) * 100,
      averageRate: entry.rateSum / entry.total,
    }))
    .sort((a, b) => b.presentRate - a.presentRate);
}

/**
 * Build a formula-injection-safe CSV string for the provided rows.
 */
export function buildAttendanceCsv(rows) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const header = [
    'Student ID',
    'Student Name',
    'Department',
    'Course Code',
    'Course Title',
    'Date',
    'Session',
    'Room',
    'Status',
    'Attendance Rate (%)',
  ].join(',');

  const lines = [header];
  for (let i = 0; i < safeRows.length; i++) {
    const r = safeRows[i];
    lines.push(
      [
        escapeCsvCell(r.studentId),
        escapeCsvCell(r.studentName),
        escapeCsvCell(r.department),
        escapeCsvCell(r.courseCode),
        escapeCsvCell(r.courseTitle),
        escapeCsvCell(r.date),
        escapeCsvCell(r.sessionTime),
        escapeCsvCell(r.room),
        escapeCsvCell(r.status),
        escapeCsvCell(r.attendanceRate.toFixed(1)),
      ].join(',')
    );
  }
  return lines.join('\r\n');
}

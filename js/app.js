/**
 * Application controller for Registrar Ledger — Student Attendance Portal.
 * Coordinates config loading, deterministic 50k seeding, input validation,
 * debounced search, skeleton delay transitions, GPU toast queue, and safe rendering.
 */

import { loadConfig } from './config.js';
import {
  DEPARTMENTS,
  buildAttendanceCsv,
  computeDepartmentStats,
  queryAttendanceRecords,
  seedAttendanceRecords,
} from './dataEngine.js';
import {
  formatInt,
  formatMs,
  formatPct,
  renderAttendanceRows,
  renderConfigSummary,
  renderDepartmentBreakdown,
  renderDepartmentOptions,
  renderDrawerDetails,
  renderPageSizeOptions,
  renderSkeletonRows,
  renderStatusBreakdown,
  renderTimingLedger,
} from './renderer.js';
import { ToastController } from './toastManager.js';
import { VALID_STATUSES, clampPageSize, sanitizeQuery } from './validation.js';

const el = (id) => document.getElementById(id);

const DOM = {
  // Metrics
  metricTotal: el('metric-total'),
  metricFiltered: el('metric-filtered'),
  metricPresent: el('metric-present'),
  metricQueryTime: el('metric-query-time'),
  metricFilteredNote: el('metric-filtered-note'),
  metricPresentNote: el('metric-present-note'),
  metricQueryNote: el('metric-query-note'),
  metaSummary: el('header-meta-summary'),

  // Controls
  searchInput: el('search-input'),
  searchClear: el('search-clear'),
  departmentSelect: el('department-select'),
  pageSizeSelect: el('page-size-select'),
  statusSegmented: el('status-segmented'),
  segmentIndicator: el('segment-indicator'),
  resetFiltersBtn: el('reset-filters-btn'),
  validationLine: el('validation-line'),
  validationText: el('validation-text'),
  validationCount: el('validation-count'),

  // Table & States
  tableWrap: el('table-wrap'),
  tableBody: el('attendance-tbody'),
  emptyState: el('empty-state'),
  emptyResetBtn: el('empty-reset-btn'),

  // Pagination
  paginationMeta: el('pagination-meta'),
  pageFirstBtn: el('page-first-btn'),
  pagePrevBtn: el('page-prev-btn'),
  pageNextBtn: el('page-next-btn'),
  pageLastBtn: el('page-last-btn'),
  pageJumpForm: el('page-jump-form'),
  pageJumpInput: el('page-jump-input'),
  pageTotalLabel: el('page-total-label'),

  // Panels
  statusBreakdown: el('status-breakdown'),
  deptBreakdown: el('dept-breakdown'),
  configSummary: el('config-summary'),
  timingBody: el('timing-tbody'),

  // Actions
  exportCsvBtn: el('export-csv-btn'),
  themeToggleBtn: el('theme-toggle-btn'),
  motionToggleBtn: el('motion-toggle-btn'),
  motionModeBtn: el('motion-mode-btn'),
  replaySkeletonBtn: el('replay-skeleton-btn'),
  toastInfoBtn: el('toast-info-btn'),
  toastSuccessBtn: el('toast-success-btn'),
  toastWarnBtn: el('toast-warn-btn'),
  toastErrorBtn: el('toast-error-btn'),
  toastFloodBtn: el('toast-flood-btn'),
  toastClearBtn: el('toast-clear-btn'),
  rebenchmarkBtn: el('rebenchmark-btn'),
  toastViewport: el('toast-viewport'),

  // Drawer
  drawerBackdrop: el('drawer-backdrop'),
  drawerPanel: el('drawer-panel'),
  drawerTitle: el('drawer-title'),
  drawerSubtitle: el('drawer-subtitle'),
  drawerDetails: el('drawer-details'),
  drawerCloseBtn: el('drawer-close-btn'),
  drawerStatusActions: el('drawer-status-actions'),
};

const state = {
  config: null,
  records: [],
  deptStats: [],
  lastQueryResult: null,
  selectedRecordId: null,
  query: '',
  status: 'All',
  department: 'All',
  sortKey: 'date',
  sortDirection: 'desc',
  page: 1,
  pageSize: 25,
  debounceTimer: null,
  skeletonTimer: null,
  loadingToken: 0,
  reducedMotionOverride: false,
  timings: {
    seedMs: 0,
    validateMs: 0,
    filterMs: 0,
    sortMs: 0,
    paginateMs: 0,
    renderMs: 0,
  },
  toasts: null,
};

function isReducedMotion() {
  if (state.reducedMotionOverride) return true;
  return (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function updateSegmentIndicator() {
  const activeBtn = DOM.statusSegmented.querySelector('.segment-btn[aria-pressed="true"]');
  if (!activeBtn) return;
  const trackRect = DOM.statusSegmented.getBoundingClientRect();
  const btnRect = activeBtn.getBoundingClientRect();
  const offsetX = btnRect.left - trackRect.left + DOM.statusSegmented.scrollLeft;
  DOM.segmentIndicator.style.setProperty('--seg-x', `${offsetX.toFixed(1)}px`);
  DOM.segmentIndicator.style.setProperty('--seg-w', `${btnRect.width.toFixed(1)}`);
}

function triggerInputShake() {
  DOM.searchInput.classList.remove('fx-shake');
  // Force reflow so rapid consecutive invalid inputs re-trigger the animation cleanly
  void DOM.searchInput.offsetWidth;
  DOM.searchInput.classList.add('fx-shake');
}

function setValidationFeedback(text, tone = 'neutral', countLabel = '') {
  DOM.validationLine.dataset.tone = tone;
  DOM.validationText.textContent = text;
  DOM.validationCount.textContent = countLabel;
}

function updateSortHeaders() {
  const headers = document.querySelectorAll('th[data-sort-key]');
  for (const th of headers) {
    const key = th.dataset.sortKey;
    if (key === state.sortKey) {
      th.setAttribute('aria-sort', state.sortDirection === 'asc' ? 'ascending' : 'descending');
    } else {
      th.setAttribute('aria-sort', 'none');
    }
  }
}

function updateMetricsAndPagination(result) {
  DOM.metricTotal.textContent = formatInt(result.totalRecords);
  DOM.metricFiltered.textContent = formatInt(result.totalMatched);
  const matchShare =
    result.totalRecords > 0 ? (result.totalMatched / result.totalRecords) * 100 : 0;
  DOM.metricFilteredNote.textContent = `${formatPct(matchShare)} of dataset`;

  DOM.metricPresent.textContent = formatPct(result.summary.presentShare);
  DOM.metricPresentNote.textContent = `${formatInt(result.summary.statusCounts.Present)} present in view`;

  DOM.metricQueryTime.textContent = formatMs(result.timings.totalQueryMs);
  const withinBudget = result.timings.filterMs <= state.config.budgets.filterMs;
  DOM.metricQueryNote.textContent = withinBudget
    ? `Filter budget ${state.config.budgets.filterMs} ms met`
    : `Above ${state.config.budgets.filterMs} ms filter budget`;

  DOM.paginationMeta.textContent =
    result.totalMatched === 0
      ? 'Showing 0 records'
      : `Showing ${formatInt(result.startIndex)}–${formatInt(result.endIndex)} of ${formatInt(result.totalMatched)}`;

  DOM.pageTotalLabel.textContent = `of ${formatInt(result.totalPages)}`;
  DOM.pageJumpInput.value = String(result.page);
  DOM.pageJumpInput.max = String(result.totalPages);

  DOM.pageFirstBtn.disabled = result.page <= 1;
  DOM.pagePrevBtn.disabled = result.page <= 1;
  DOM.pageNextBtn.disabled = result.page >= result.totalPages;
  DOM.pageLastBtn.disabled = result.page >= result.totalPages;
}

function executeQueryAndRender({ showSkeleton = false, skeletonMs = 0 } = {}) {
  const token = ++state.loadingToken;
  window.clearTimeout(state.skeletonTimer);

  const runCommit = () => {
    if (token !== state.loadingToken) return;

    const result = queryAttendanceRecords(
      state.records,
      {
        query: state.query,
        status: state.status,
        department: state.department,
        sortKey: state.sortKey,
        sortDirection: state.sortDirection,
        page: state.page,
        pageSize: state.pageSize,
      },
      state.config
    );

    state.page = result.page;
    state.pageSize = result.pageSize;
    state.lastQueryResult = result;

    const renderStart = performance.now();
    if (result.totalMatched === 0) {
      DOM.tableWrap.hidden = true;
      DOM.emptyState.hidden = false;
      DOM.tableBody.replaceChildren();
    } else {
      DOM.tableWrap.hidden = false;
      DOM.emptyState.hidden = true;
      renderAttendanceRows(DOM.tableBody, result.rows, state.selectedRecordId, openDrawer);
    }
    const renderMs = performance.now() - renderStart;

    state.timings = {
      ...state.timings,
      filterMs: result.timings.filterMs,
      sortMs: result.timings.sortMs,
      paginateMs: result.timings.paginateMs,
      renderMs,
    };

    updateSortHeaders();
    updateMetricsAndPagination(result);
    renderStatusBreakdown(DOM.statusBreakdown, result.summary);
    renderTimingLedger(DOM.timingBody, state.timings, state.config.budgets);

    if (result.queryInfo.truncated) {
      setValidationFeedback(
        `Query exceeded ${state.config.maxQueryLength} characters and was safely clamped.`,
        'warning',
        `${result.queryInfo.value.length}/${state.config.maxQueryLength} chars`
      );
    } else if (result.queryInfo.strippedCount > 0) {
      setValidationFeedback(
        `Removed ${result.queryInfo.strippedCount} control character(s) before filtering.`,
        'warning',
        `${result.queryInfo.value.length}/${state.config.maxQueryLength} chars`
      );
    } else {
      const scope =
        result.queryInfo.value.length > 0
          ? `Filtered safely with DocumentFragment rendering for "${result.queryInfo.value}".`
          : `Ready. Enter student ID, name, course, room, or date (max ${state.config.maxQueryLength} chars).`;
      setValidationFeedback(
        scope,
        'neutral',
        `${result.queryInfo.value.length}/${state.config.maxQueryLength} chars`
      );
    }

    if (result.pageClamped) {
      state.toasts.show({
        title: 'Page clamped',
        message: `Requested page was out of bounds and clamped to page ${result.page} of ${result.totalPages}.`,
        variant: 'warning',
      });
    }
  };

  if (showSkeleton) {
    DOM.tableWrap.hidden = false;
    DOM.emptyState.hidden = true;
    const delay = isReducedMotion() ? 40 : skeletonMs || state.config.skeletonDelayMs;
    renderSkeletonRows(DOM.tableBody, Math.min(state.pageSize, 12));
    state.skeletonTimer = window.setTimeout(runCommit, delay);
  } else {
    runCommit();
  }
}

function openDrawer(record) {
  state.selectedRecordId = record.id;
  DOM.drawerTitle.textContent = record.studentName;
  DOM.drawerSubtitle.textContent = `${record.studentId} · ${record.courseCode} · ${record.date}`;
  renderDrawerDetails(DOM.drawerDetails, record);

  const actionFrag = document.createDocumentFragment();
  for (const status of VALID_STATUSES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      status === record.status
        ? 'btn btn-sm btn-primary fx-focus fx-press'
        : 'btn btn-sm btn-secondary fx-focus fx-press';
    btn.textContent = status;
    btn.disabled = status === record.status;
    btn.addEventListener('click', () => updateRecordStatus(record.id, status));
    actionFrag.appendChild(btn);
  }
  DOM.drawerStatusActions.replaceChildren(actionFrag);

  DOM.drawerBackdrop.classList.add('is-open');
  DOM.drawerPanel.classList.add('is-open');
  DOM.drawerPanel.setAttribute('aria-hidden', 'false');
  DOM.drawerCloseBtn.focus();

  // Highlight selected row in place without re-running 50k filter
  if (state.lastQueryResult) {
    renderAttendanceRows(
      DOM.tableBody,
      state.lastQueryResult.rows,
      state.selectedRecordId,
      openDrawer
    );
  }
}

function closeDrawer() {
  DOM.drawerBackdrop.classList.remove('is-open');
  DOM.drawerPanel.classList.remove('is-open');
  DOM.drawerPanel.setAttribute('aria-hidden', 'true');
  state.selectedRecordId = null;
  if (state.lastQueryResult) {
    renderAttendanceRows(
      DOM.tableBody,
      state.lastQueryResult.rows,
      null,
      openDrawer
    );
  }
}

function updateRecordStatus(recordId, nextStatus) {
  const idx = state.records.findIndex((r) => r.id === recordId);
  if (idx === -1) return;

  const target = state.records[idx];
  const prevStatus = target.status;
  target.status = nextStatus;
  target.notes = `Updated manually from ${prevStatus} to ${nextStatus}.`;
  target.searchIndex = `${target.studentId} ${target.studentName} ${target.department} ${target.courseCode} ${target.courseTitle} ${target.date} ${target.status} ${target.room}`.toLowerCase();

  state.deptStats = computeDepartmentStats(state.records);
  renderDepartmentBreakdown(DOM.deptBreakdown, state.deptStats);
  executeQueryAndRender({ showSkeleton: false });
  openDrawer(target);

  state.toasts.show({
    title: 'Attendance updated',
    message: `${target.studentName} (${target.studentId}) marked ${nextStatus}.`,
    variant: 'success',
  });
}

function resetAllFilters() {
  state.query = '';
  state.status = 'All';
  state.department = 'All';
  state.sortKey = 'date';
  state.sortDirection = 'desc';
  state.page = 1;

  DOM.searchInput.value = '';
  DOM.searchClear.hidden = true;
  DOM.departmentSelect.value = 'All';
  for (const btn of DOM.statusSegmented.querySelectorAll('.segment-btn')) {
    btn.setAttribute('aria-pressed', btn.dataset.status === 'All' ? 'true' : 'false');
  }
  updateSegmentIndicator();
  executeQueryAndRender({ showSkeleton: false });
  state.toasts.show({
    title: 'Filters reset',
    message: 'Showing all attendance records sorted by most recent date.',
    variant: 'info',
  });
}

function exportFilteredCsv() {
  const rows = state.lastQueryResult ? state.lastQueryResult.matched : [];
  if (rows.length === 0) {
    state.toasts.show({
      title: 'Nothing to export',
      message: 'Adjust your filters so at least one attendance record is matched.',
      variant: 'warning',
    });
    return;
  }

  const csv = buildAttendanceCsv(rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `attendance-export-${rows.length}-rows.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  state.toasts.show({
    title: 'CSV exported',
    message: `Downloaded ${formatInt(rows.length)} sanitized attendance record(s).`,
    variant: 'success',
  });
}

function toggleTheme() {
  const root = document.documentElement;
  const current = root.getAttribute('data-theme');
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const next =
    current === 'dark'
      ? 'light'
      : current === 'light'
        ? 'dark'
        : systemDark
          ? 'light'
          : 'dark';
  root.setAttribute('data-theme', next);
  DOM.themeToggleBtn.textContent = next === 'dark' ? 'Light theme' : 'Dark theme';
  state.toasts.show({
    title: `Switched to ${next} theme`,
    message: 'Surface tokens updated with WCAG AA contrast.',
    variant: 'info',
  });
}

function toggleMotionMode() {
  state.reducedMotionOverride = !state.reducedMotionOverride;
  const root = document.documentElement;
  if (state.reducedMotionOverride) {
    root.setAttribute('data-motion', 'reduced');
  } else {
    root.removeAttribute('data-motion');
  }
  const label = state.reducedMotionOverride ? 'Motion: Reduced' : 'Motion: System';
  DOM.motionToggleBtn.textContent = label;
  DOM.motionModeBtn.textContent = label;
  DOM.motionToggleBtn.setAttribute('aria-pressed', String(state.reducedMotionOverride));
  DOM.motionModeBtn.setAttribute('aria-pressed', String(state.reducedMotionOverride));

  state.toasts.show({
    title: state.reducedMotionOverride ? 'Reduced motion enabled' : 'System motion restored',
    message: state.reducedMotionOverride
      ? 'Transitions, shimmer sweeps, and spring lifts are minimized.'
      : 'Micro-effects follow your operating system motion preference.',
    variant: 'info',
  });
}

function bindEvents() {
  // Debounced search input with upfront control-char & length sanitization
  DOM.searchInput.addEventListener('input', () => {
    const raw = DOM.searchInput.value;
    DOM.searchClear.hidden = raw.length === 0;

    const checked = sanitizeQuery(raw, state.config.maxQueryLength);
    if (checked.truncated) {
      triggerInputShake();
      setValidationFeedback(
        `Maximum query length is ${state.config.maxQueryLength} characters. Input was clamped.`,
        'warning',
        `${checked.value.length}/${state.config.maxQueryLength} chars`
      );
    } else if (checked.strippedCount > 0) {
      setValidationFeedback(
        `Control characters detected and stripped (${checked.strippedCount}).`,
        'warning',
        `${checked.value.length}/${state.config.maxQueryLength} chars`
      );
    }

    window.clearTimeout(state.debounceTimer);
    state.debounceTimer = window.setTimeout(() => {
      state.query = raw;
      state.page = 1;
      executeQueryAndRender({ showSkeleton: false });
    }, state.config.debounceMs);
  });

  DOM.searchClear.addEventListener('click', () => {
    DOM.searchInput.value = '';
    DOM.searchClear.hidden = true;
    state.query = '';
    state.page = 1;
    executeQueryAndRender({ showSkeleton: false });
    DOM.searchInput.focus();
  });

  // Department dropdown
  DOM.departmentSelect.addEventListener('change', () => {
    state.department = DOM.departmentSelect.value;
    state.page = 1;
    executeQueryAndRender({ showSkeleton: true, skeletonMs: state.config.skeletonDelayMs });
  });

  // Page size dropdown
  DOM.pageSizeSelect.addEventListener('change', () => {
    state.pageSize = clampPageSize(
      DOM.pageSizeSelect.value,
      state.config.defaultPageSize,
      state.config.maxPageSize
    );
    state.page = 1;
    executeQueryAndRender({ showSkeleton: false });
  });

  // Segmented status control
  DOM.statusSegmented.addEventListener('click', (event) => {
    const btn = event.target.closest('.segment-btn');
    if (!btn) return;
    const nextStatus = btn.dataset.status;
    if (!nextStatus || nextStatus === state.status) return;

    state.status = nextStatus;
    state.page = 1;
    for (const item of DOM.statusSegmented.querySelectorAll('.segment-btn')) {
      item.setAttribute('aria-pressed', item === btn ? 'true' : 'false');
    }
    updateSegmentIndicator();
    executeQueryAndRender({ showSkeleton: false });
  });

  // Sortable column headers
  for (const btn of document.querySelectorAll('.th-sort-btn')) {
    btn.addEventListener('click', () => {
      const th = btn.closest('th');
      const key = th?.dataset.sortKey;
      if (!key) return;
      if (state.sortKey === key) {
        state.sortDirection = state.sortDirection === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortKey = key;
        state.sortDirection = key === 'attendanceRate' || key === 'date' ? 'desc' : 'asc';
      }
      state.page = 1;
      executeQueryAndRender({ showSkeleton: false });
    });
  }

  // Pagination controls
  DOM.pageFirstBtn.addEventListener('click', () => {
    state.page = 1;
    executeQueryAndRender({ showSkeleton: false });
  });
  DOM.pagePrevBtn.addEventListener('click', () => {
    state.page = Math.max(1, state.page - 1);
    executeQueryAndRender({ showSkeleton: false });
  });
  DOM.pageNextBtn.addEventListener('click', () => {
    const maxPage = state.lastQueryResult?.totalPages ?? 1;
    state.page = Math.min(maxPage, state.page + 1);
    executeQueryAndRender({ showSkeleton: false });
  });
  DOM.pageLastBtn.addEventListener('click', () => {
    state.page = state.lastQueryResult?.totalPages ?? 1;
    executeQueryAndRender({ showSkeleton: false });
  });
  DOM.pageJumpForm.addEventListener('submit', (event) => {
    event.preventDefault();
    state.page = Number(DOM.pageJumpInput.value);
    executeQueryAndRender({ showSkeleton: false });
  });

  // Reset & Export
  DOM.resetFiltersBtn.addEventListener('click', resetAllFilters);
  DOM.emptyResetBtn.addEventListener('click', resetAllFilters);
  DOM.exportCsvBtn.addEventListener('click', exportFilteredCsv);

  // Preferences
  DOM.themeToggleBtn.addEventListener('click', toggleTheme);
  DOM.motionToggleBtn.addEventListener('click', toggleMotionMode);
  DOM.motionModeBtn.addEventListener('click', toggleMotionMode);

  // Micro-Effects Lab Controls
  DOM.replaySkeletonBtn.addEventListener('click', () => {
    executeQueryAndRender({ showSkeleton: true, skeletonMs: Math.max(650, state.config.skeletonDelayMs) });
    state.toasts.show({
      title: 'Skeleton transition replayed',
      message: 'GPU-composited shimmer bars match live table row geometry.',
      variant: 'info',
    });
  });

  DOM.toastInfoBtn.addEventListener('click', () =>
    state.toasts.show({
      title: 'Attendance sync ready',
      message: `Queue allows up to ${state.config.maxVisibleToasts} concurrent panels.`,
      variant: 'info',
    })
  );
  DOM.toastSuccessBtn.addEventListener('click', () =>
    state.toasts.show({
      title: 'Roster verified',
      message: `${formatInt(state.records.length)} attendance entries passed schema checks.`,
      variant: 'success',
    })
  );
  DOM.toastWarnBtn.addEventListener('click', () =>
    state.toasts.show({
      title: 'Query clamped',
      message: `Input trimmed to ${state.config.maxQueryLength} characters safely.`,
      variant: 'warning',
    })
  );
  DOM.toastErrorBtn.addEventListener('click', () =>
    state.toasts.show({
      title: 'Malformed request blocked',
      message: 'Control characters stripped before entering the filter pipeline.',
      variant: 'error',
    })
  );
  DOM.toastFloodBtn.addEventListener('click', () => {
    const variants = ['info', 'success', 'warning', 'error'];
    for (let i = 1; i <= state.config.maxVisibleToasts + 2; i++) {
      state.toasts.show({
        title: `Queued notice ${i}`,
        message: `Oldest toast evicts automatically at limit ${state.config.maxVisibleToasts}.`,
        variant: variants[(i - 1) % variants.length],
      });
    }
  });
  DOM.toastClearBtn.addEventListener('click', () => state.toasts.clearAll());

  // Re-run seed & query benchmark
  DOM.rebenchmarkBtn.addEventListener('click', () => {
    const seeded = seedAttendanceRecords(state.config.datasetSize);
    state.records = seeded.records;
    state.timings.seedMs = seeded.timings.seedMs;
    state.timings.validateMs = seeded.timings.validateMs;
    state.deptStats = computeDepartmentStats(state.records);
    renderDepartmentBreakdown(DOM.deptBreakdown, state.deptStats);
    executeQueryAndRender({ showSkeleton: true, skeletonMs: state.config.skeletonDelayMs });
    state.toasts.show({
      title: 'Benchmark complete',
      message: `Seeded ${formatInt(state.records.length)} rows in ${formatMs(seeded.timings.seedMs)}.`,
      variant: 'success',
    });
  });

  // Drawer dismissal
  DOM.drawerCloseBtn.addEventListener('click', closeDrawer);
  DOM.drawerBackdrop.addEventListener('click', closeDrawer);

  // Keyboard shortcuts
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && document.activeElement !== DOM.searchInput) {
      const tag = document.activeElement?.tagName;
      if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
        event.preventDefault();
        DOM.searchInput.focus();
      }
    } else if (event.key === 'Escape') {
      if (DOM.drawerPanel.classList.contains('is-open')) {
        closeDrawer();
      } else {
        state.toasts.dismissLatest();
      }
    }
  });

  // Reposition sliding segment indicator on viewport resize
  window.addEventListener('resize', () => {
    requestAnimationFrame(updateSegmentIndicator);
  });

  // Highlight active nav link cleanly on click
  for (const link of document.querySelectorAll('.topbar-nav a')) {
    link.addEventListener('click', () => {
      for (const item of document.querySelectorAll('.topbar-nav a')) {
        item.classList.remove('is-active');
      }
      link.classList.add('is-active');
    });
  }
}

async function bootstrap() {
  const { config, warnings } = await loadConfig('./config/attendance.config.json');
  state.config = config;
  state.pageSize = config.defaultPageSize;
  document.documentElement.style.setProperty('--toast-duration', `${config.toastDurationMs}ms`);

  state.toasts = new ToastController(DOM.toastViewport, config);

  // Initial shimmer skeleton while seeding 50,000 records
  renderSkeletonRows(DOM.tableBody, 10);
  renderDepartmentOptions(DOM.departmentSelect, DEPARTMENTS);
  renderPageSizeOptions(DOM.pageSizeSelect, config.allowedPageSizes, state.pageSize);
  renderConfigSummary(DOM.configSummary, config);

  // Let browser paint the shimmer skeleton cleanly before seeding
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  const seeded = seedAttendanceRecords(config.datasetSize);
  state.records = seeded.records;
  state.timings.seedMs = seeded.timings.seedMs;
  state.timings.validateMs = seeded.timings.validateMs;
  state.deptStats = computeDepartmentStats(state.records);
  renderDepartmentBreakdown(DOM.deptBreakdown, state.deptStats);

  DOM.metaSummary.textContent = `${formatInt(config.datasetSize)} records · ${DEPARTMENTS.length} departments · ${seeded.invalidCount} invalid rows`;

  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  DOM.themeToggleBtn.textContent = prefersDark ? 'Light theme' : 'Dark theme';

  bindEvents();
  executeQueryAndRender({ showSkeleton: true, skeletonMs: config.skeletonDelayMs });
  requestAnimationFrame(updateSegmentIndicator);

  if (warnings.length > 0) {
    state.toasts.show({
      title: 'Config fallback applied',
      message: warnings[0],
      variant: 'warning',
    });
  } else {
    state.toasts.show({
      title: 'Portal initialized',
      message: `Loaded ${formatInt(config.datasetSize)} validated records in ${formatMs(seeded.timings.seedMs)}.`,
      variant: 'success',
    });
  }
}

bootstrap();

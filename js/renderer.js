/**
 * Safe DOM rendering module using strictly DocumentFragment, createElement,
 * textContent, and replaceChildren. Zero innerHTML or string-based HTML sinks.
 */

const INTEGER_FMT = new Intl.NumberFormat('en-US');

export function formatInt(value) {
  return INTEGER_FMT.format(Number.isFinite(value) ? Math.round(value) : 0);
}

export function formatMs(value) {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toFixed(1)} ms`;
}

export function formatPct(value) {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toFixed(1)}%`;
}

/**
 * Populate department filter <select> options safely.
 */
export function renderDepartmentOptions(selectEl, departments) {
  const fragment = document.createDocumentFragment();

  const allOpt = document.createElement('option');
  allOpt.value = 'All';
  allOpt.textContent = 'All departments';
  fragment.appendChild(allOpt);

  for (const dept of departments) {
    const opt = document.createElement('option');
    opt.value = dept;
    opt.textContent = dept;
    fragment.appendChild(opt);
  }

  selectEl.replaceChildren(fragment);
}

/**
 * Populate page size <select> options from validated config.allowedPageSizes.
 */
export function renderPageSizeOptions(selectEl, allowedPageSizes, selectedSize) {
  const fragment = document.createDocumentFragment();
  for (const size of allowedPageSizes) {
    const opt = document.createElement('option');
    opt.value = String(size);
    opt.textContent = `${size} per page`;
    if (size === selectedSize) {
      opt.selected = true;
    }
    fragment.appendChild(opt);
  }
  selectEl.replaceChildren(fragment);
}

/**
 * Render exact-geometry shimmer skeleton rows during loading transitions.
 */
export function renderSkeletonRows(tbodyEl, rowCount) {
  const safeRows = Math.min(25, Math.max(5, rowCount || 10));
  const fragment = document.createDocumentFragment();
  const widths = ['68%', '76%', '62%', '54%', '66%', '48%', '42%'];

  for (let i = 0; i < safeRows; i++) {
    const tr = document.createElement('tr');
    tr.setAttribute('aria-hidden', 'true');
    for (let col = 0; col < widths.length; col++) {
      const td = document.createElement('td');
      if (col === 6) {
        td.className = 'is-numeric';
      }
      const bar = document.createElement('span');
      bar.className = 'skeleton-bar';
      const jitter = ((i + col) % 3) * 8;
      bar.style.width = `calc(${widths[col]} - ${jitter}%)`;
      if (col === 6) {
        bar.style.marginLeft = 'auto';
      }
      td.appendChild(bar);
      tr.appendChild(td);
    }
    fragment.appendChild(tr);
  }

  tbodyEl.replaceChildren(fragment);
}

/**
 * Render attendance data rows into tbody using DocumentFragment and textContent.
 */
export function renderAttendanceRows(tbodyEl, rows, selectedId, onSelectRow) {
  const fragment = document.createDocumentFragment();

  for (let i = 0; i < rows.length; i++) {
    const rec = rows[i];
    const tr = document.createElement('tr');
    tr.className = 'fx-row fx-row-enter is-interactive';
    if (rec.id === selectedId) {
      tr.classList.add('is-selected');
    }
    tr.style.setProperty('--row-index', String(Math.min(i, 12)));
    tr.tabIndex = 0;
    tr.setAttribute('aria-label', `Open details for ${rec.studentName}, ${rec.courseCode}, ${rec.status}`);

    const tdId = document.createElement('td');
    tdId.className = 'mono cell-muted';
    tdId.textContent = rec.studentId;

    const tdName = document.createElement('td');
    tdName.className = 'student-name';
    tdName.textContent = rec.studentName;

    const tdDept = document.createElement('td');
    tdDept.className = 'cell-secondary';
    tdDept.textContent = rec.department;

    const tdCourse = document.createElement('td');
    tdCourse.className = 'mono cell-secondary';
    tdCourse.textContent = rec.courseCode;

    const tdDate = document.createElement('td');
    tdDate.className = 'mono cell-muted';
    tdDate.textContent = rec.date;

    const tdStatus = document.createElement('td');
    const statusSpan = document.createElement('span');
    statusSpan.className = 'status-text';
    statusSpan.dataset.status = rec.status;
    statusSpan.textContent = rec.status;
    tdStatus.appendChild(statusSpan);

    const tdRate = document.createElement('td');
    tdRate.className = 'mono is-numeric';
    tdRate.textContent = formatPct(rec.attendanceRate);

    tr.appendChild(tdId);
    tr.appendChild(tdName);
    tr.appendChild(tdDept);
    tr.appendChild(tdCourse);
    tr.appendChild(tdDate);
    tr.appendChild(tdStatus);
    tr.appendChild(tdRate);

    tr.addEventListener('click', () => onSelectRow(rec));
    tr.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onSelectRow(rec);
      }
    });

    fragment.appendChild(tr);
  }

  tbodyEl.replaceChildren(fragment);
}

/**
 * Render status distribution micro-bars inside Summary section.
 */
export function renderStatusBreakdown(containerEl, summary) {
  const fragment = document.createDocumentFragment();
  const total = summary.sliceTotal || 0;

  for (const status of summary.statuses) {
    const count = summary.statusCounts[status] || 0;
    const share = total > 0 ? count / total : 0;

    const row = document.createElement('div');
    row.className = 'meter-row';

    const header = document.createElement('div');
    header.className = 'meter-header';

    const label = document.createElement('span');
    label.className = 'status-text';
    label.dataset.status = status;
    label.textContent = status;

    const value = document.createElement('span');
    value.className = 'mono cell-secondary';
    value.textContent = `${formatInt(count)} · ${formatPct(share * 100)}`;

    header.appendChild(label);
    header.appendChild(value);

    const track = document.createElement('div');
    track.className = 'meter-track';

    const fill = document.createElement('div');
    fill.className = 'meter-fill';
    fill.dataset.status = status;
    fill.style.setProperty('--meter-scale', share.toFixed(4));
    track.appendChild(fill);

    row.appendChild(header);
    row.appendChild(track);
    fragment.appendChild(row);
  }

  containerEl.replaceChildren(fragment);
}

/**
 * Render top department attendance rate micro-bars.
 */
export function renderDepartmentBreakdown(containerEl, deptStats) {
  const fragment = document.createDocumentFragment();
  const items = deptStats.slice(0, 6);

  for (const entry of items) {
    const row = document.createElement('div');
    row.className = 'meter-row';

    const header = document.createElement('div');
    header.className = 'meter-header';

    const label = document.createElement('span');
    label.textContent = entry.department;

    const value = document.createElement('span');
    value.className = 'mono cell-secondary';
    value.textContent = `${formatPct(entry.presentRate)} present · ${formatInt(entry.total)}`;

    header.appendChild(label);
    header.appendChild(value);

    const track = document.createElement('div');
    track.className = 'meter-track';

    const fill = document.createElement('div');
    fill.className = 'meter-fill';
    fill.dataset.status = 'accent';
    fill.style.setProperty('--meter-scale', Math.min(1, entry.presentRate / 100).toFixed(4));
    track.appendChild(fill);

    row.appendChild(header);
    row.appendChild(track);
    fragment.appendChild(row);
  }

  containerEl.replaceChildren(fragment);
}

/**
 * Render loaded config parameters into a definition list.
 */
export function renderConfigSummary(dlEl, config) {
  const entries = [
    ['Dataset size', `${formatInt(config.datasetSize)} records`],
    ['Page size bounds', `${config.defaultPageSize} default / ${config.maxPageSize} max`],
    ['Max query length', `${config.maxQueryLength} chars`],
    ['Search debounce', `${config.debounceMs} ms`],
    ['Toast duration', `${config.toastDurationMs} ms`],
    ['Max visible toasts', `${config.maxVisibleToasts}`],
    ['Skeleton delay', `${config.skeletonDelayMs} ms`],
    ['Budgets (S / F / R)', `${config.budgets.seedMs} / ${config.budgets.filterMs} / ${config.budgets.renderMs} ms`],
  ];

  const fragment = document.createDocumentFragment();
  for (const [term, desc] of entries) {
    const wrap = document.createElement('div');
    wrap.className = 'config-item';

    const dt = document.createElement('dt');
    dt.textContent = term;

    const dd = document.createElement('dd');
    dd.className = 'mono';
    dd.textContent = desc;

    wrap.appendChild(dt);
    wrap.appendChild(dd);
    fragment.appendChild(wrap);
  }

  dlEl.replaceChildren(fragment);
}

/**
 * Render measured performance.now() timing ledger compared against config budgets.
 */
export function renderTimingLedger(tbodyEl, timings, budgets) {
  const rows = [
    ['Dataset seed (50,000 rows)', timings.seedMs, budgets.seedMs],
    ['Record schema validation', timings.validateMs, budgets.seedMs],
    ['Filter & status aggregation', timings.filterMs, budgets.filterMs],
    ['Stable sort', timings.sortMs, budgets.filterMs],
    ['Pagination slice', timings.paginateMs, budgets.renderMs],
    ['Safe DOM render (DocumentFragment)', timings.renderMs, budgets.renderMs],
  ];

  const fragment = document.createDocumentFragment();
  for (const [label, measured, budget] of rows) {
    const tr = document.createElement('tr');

    const tdLabel = document.createElement('td');
    tdLabel.textContent = label;

    const tdMeasured = document.createElement('td');
    tdMeasured.className = 'mono is-numeric';
    tdMeasured.textContent = formatMs(measured);

    const tdBudget = document.createElement('td');
    tdBudget.className = 'mono is-numeric cell-muted';
    tdBudget.textContent = formatMs(budget);

    const tdState = document.createElement('td');
    tdState.className = 'is-numeric';
    const badge = document.createElement('span');
    const withinBudget = measured <= budget;
    badge.className = withinBudget ? 'budget-pass' : 'budget-warn';
    badge.textContent = withinBudget ? 'Within budget' : 'Over budget';
    tdState.appendChild(badge);

    tr.appendChild(tdLabel);
    tr.appendChild(tdMeasured);
    tr.appendChild(tdBudget);
    tr.appendChild(tdState);
    fragment.appendChild(tr);
  }

  tbodyEl.replaceChildren(fragment);
}

/**
 * Render record detail fields inside the slide-over drawer.
 */
export function renderDrawerDetails(dlEl, record) {
  const fields = [
    ['Student ID', record.studentId, true, false],
    ['Cohort', record.cohort, false, false],
    ['Department', record.department, false, false],
    ['Course', `${record.courseCode} — ${record.courseTitle}`, false, true],
    ['Date', record.date, true, false],
    ['Session', record.sessionTime, true, false],
    ['Room', record.room, false, false],
    ['Attendance rate', formatPct(record.attendanceRate), true, false],
    ['Status', record.status, false, false],
    ['Attendance note', record.notes, false, true],
  ];

  const fragment = document.createDocumentFragment();
  for (const [label, value, isMono, isFull] of fields) {
    const wrap = document.createElement('div');
    wrap.className = isFull ? 'detail-field detail-field-full' : 'detail-field';

    const dt = document.createElement('dt');
    dt.textContent = label;

    const dd = document.createElement('dd');
    if (isMono) {
      dd.className = 'mono';
    }
    if (label === 'Status') {
      const span = document.createElement('span');
      span.className = 'status-text';
      span.dataset.status = value;
      span.textContent = value;
      dd.appendChild(span);
    } else {
      dd.textContent = value;
    }

    wrap.appendChild(dt);
    wrap.appendChild(dd);
    fragment.appendChild(wrap);
  }

  dlEl.replaceChildren(fragment);
}

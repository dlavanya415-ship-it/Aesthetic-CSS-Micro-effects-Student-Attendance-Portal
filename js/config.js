/**
 * Configuration loader and strict validator for attendance.config.json.
 * Designed to run identically in browsers and Node.js ES2022+ environments.
 */

export const DEFAULT_CONFIG = Object.freeze({
  datasetSize: 50000,
  defaultPageSize: 25,
  maxPageSize: 100,
  allowedPageSizes: Object.freeze([10, 25, 50, 100]),
  maxQueryLength: 120,
  debounceMs: 180,
  toastDurationMs: 4200,
  maxVisibleToasts: 4,
  skeletonDelayMs: 180,
  budgets: Object.freeze({
    seedMs: 600,
    filterMs: 180,
    renderMs: 80,
  }),
});

/**
 * Clamp a numeric input to [min, max] integer range with fallback reporting.
 */
function sanitizeInteger(value, fallback, min, max, label, warnings) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    warnings.push(`${label} was missing or non-numeric; defaulted to ${fallback}.`);
    return fallback;
  }
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) {
    const clamped = Math.min(max, Math.max(min, rounded));
    warnings.push(`${label} (${value}) was out of bounds [${min}, ${max}]; clamped to ${clamped}.`);
    return clamped;
  }
  return rounded;
}

/**
 * Validate and normalize raw JSON config into a frozen runtime contract.
 * Never throws on malformed input; returns { config, warnings, isValid }.
 */
export function normalizeConfig(raw) {
  const warnings = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('Configuration payload was malformed; using built-in defaults.');
    return {
      config: DEFAULT_CONFIG,
      warnings,
      isValid: false,
    };
  }

  const datasetSize = sanitizeInteger(
    raw.datasetSize,
    DEFAULT_CONFIG.datasetSize,
    0,
    250000,
    'datasetSize',
    warnings
  );

  const maxPageSize = sanitizeInteger(
    raw.maxPageSize,
    DEFAULT_CONFIG.maxPageSize,
    1,
    500,
    'maxPageSize',
    warnings
  );

  const rawDefaultPageSize = sanitizeInteger(
    raw.defaultPageSize,
    DEFAULT_CONFIG.defaultPageSize,
    1,
    maxPageSize,
    'defaultPageSize',
    warnings
  );

  let allowedPageSizes;
  if (Array.isArray(raw.allowedPageSizes)) {
    const unique = new Set();
    for (const entry of raw.allowedPageSizes) {
      if (typeof entry === 'number' && Number.isFinite(entry)) {
        const clamped = Math.min(maxPageSize, Math.max(1, Math.round(entry)));
        unique.add(clamped);
      }
    }
    allowedPageSizes = Array.from(unique).sort((a, b) => a - b);
    if (allowedPageSizes.length === 0) {
      warnings.push('allowedPageSizes contained no valid integers; using defaults bounded by maxPageSize.');
      allowedPageSizes = DEFAULT_CONFIG.allowedPageSizes.filter((size) => size <= maxPageSize);
    }
  } else {
    warnings.push('allowedPageSizes was missing or invalid; using default options.');
    allowedPageSizes = DEFAULT_CONFIG.allowedPageSizes.filter((size) => size <= maxPageSize);
  }

  if (allowedPageSizes.length === 0) {
    allowedPageSizes = [rawDefaultPageSize];
  } else if (!allowedPageSizes.includes(rawDefaultPageSize)) {
    allowedPageSizes = [...allowedPageSizes, rawDefaultPageSize].sort((a, b) => a - b);
  }

  const maxQueryLength = sanitizeInteger(
    raw.maxQueryLength,
    DEFAULT_CONFIG.maxQueryLength,
    1,
    512,
    'maxQueryLength',
    warnings
  );

  const debounceMs = sanitizeInteger(
    raw.debounceMs,
    DEFAULT_CONFIG.debounceMs,
    0,
    2000,
    'debounceMs',
    warnings
  );

  const toastDurationMs = sanitizeInteger(
    raw.toastDurationMs,
    DEFAULT_CONFIG.toastDurationMs,
    1000,
    30000,
    'toastDurationMs',
    warnings
  );

  const maxVisibleToasts = sanitizeInteger(
    raw.maxVisibleToasts,
    DEFAULT_CONFIG.maxVisibleToasts,
    1,
    10,
    'maxVisibleToasts',
    warnings
  );

  const skeletonDelayMs = sanitizeInteger(
    raw.skeletonDelayMs,
    DEFAULT_CONFIG.skeletonDelayMs,
    0,
    2000,
    'skeletonDelayMs',
    warnings
  );

  const rawBudgets =
    raw.budgets && typeof raw.budgets === 'object' && !Array.isArray(raw.budgets)
      ? raw.budgets
      : null;

  if (!rawBudgets) {
    warnings.push('budgets object was missing or invalid; using default timing budgets.');
  }

  const budgets = Object.freeze({
    seedMs: sanitizeInteger(
      rawBudgets?.seedMs,
      DEFAULT_CONFIG.budgets.seedMs,
      10,
      10000,
      'budgets.seedMs',
      warnings
    ),
    filterMs: sanitizeInteger(
      rawBudgets?.filterMs,
      DEFAULT_CONFIG.budgets.filterMs,
      5,
      5000,
      'budgets.filterMs',
      warnings
    ),
    renderMs: sanitizeInteger(
      rawBudgets?.renderMs,
      DEFAULT_CONFIG.budgets.renderMs,
      5,
      2000,
      'budgets.renderMs',
      warnings
    ),
  });

  const config = Object.freeze({
    datasetSize,
    defaultPageSize: rawDefaultPageSize,
    maxPageSize,
    allowedPageSizes: Object.freeze(allowedPageSizes),
    maxQueryLength,
    debounceMs,
    toastDurationMs,
    maxVisibleToasts,
    skeletonDelayMs,
    budgets,
  });

  return {
    config,
    warnings,
    isValid: warnings.length === 0,
  };
}

/**
 * Fetch and validate config/attendance.config.json in the browser.
 * Falls back safely to DEFAULT_CONFIG on network or JSON syntax errors.
 */
export async function loadConfig(configUrl = './config/attendance.config.json') {
  try {
    const response = await fetch(configUrl, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return {
        config: DEFAULT_CONFIG,
        warnings: [`Failed to fetch config (HTTP ${response.status}); using built-in defaults.`],
        isValid: false,
      };
    }
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return {
        config: DEFAULT_CONFIG,
        warnings: ['Config JSON could not be parsed; using built-in defaults.'],
        isValid: false,
      };
    }
    return normalizeConfig(parsed);
  } catch {
    return {
      config: DEFAULT_CONFIG,
      warnings: ['Network error loading attendance.config.json; using built-in defaults.'],
      isValid: false,
    };
  }
}

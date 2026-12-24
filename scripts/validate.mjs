/**
 * Zero-dependency validation script for the Student Attendance Portal.
 * Checks required files, attendance.config.json schema, banned unsafe DOM sinks,
 * hardcoded secrets patterns, and external library/CDN references.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeConfig } from '../js/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const REQUIRED_FILES = [
  'index.html',
  'config/attendance.config.json',
  'css/tokens.css',
  'css/base.css',
  'css/micro-effects.css',
  'css/components.css',
  'js/config.js',
  'js/validation.js',
  'js/dataEngine.js',
  'js/toastManager.js',
  'js/renderer.js',
  'js/app.js',
  'tests/microEffectsEngine.test.mjs',
  '.github/workflows/ci.yml',
  'run.sh',
  'README.md',
];

const BANNED_JS_PATTERNS = [
  { name: 'innerHTML assignment/read', regex: /\.innerHTML\b/ },
  { name: 'outerHTML assignment/read', regex: /\.outerHTML\b/ },
  { name: 'insertAdjacentHTML', regex: /\binsertAdjacentHTML\b/ },
  { name: 'document.write', regex: /\bdocument\.write(ln)?\s*\(/ },
  { name: 'eval()', regex: /\beval\s*\(/ },
  { name: 'new Function()', regex: /\bnew\s+Function\s*\(/ },
  { name: 'inline secret pattern', regex: /(api[_-]?key|secret|password|bearer\s+[a-z0-9\-_.]{12,})\s*[:=]\s*['"][^'"]{8,}['"]/i },
];

const errors = [];

// 1. Check required files exist
for (const rel of REQUIRED_FILES) {
  const full = path.join(rootDir, rel);
  if (!fs.existsSync(full)) {
    errors.push(`Missing required file: ${rel}`);
  }
}

// 2. Validate config/attendance.config.json strictly
const configPath = path.join(rootDir, 'config/attendance.config.json');
if (fs.existsSync(configPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const result = normalizeConfig(raw);
    if (!result.isValid) {
      errors.push(`Invalid attendance.config.json: ${result.warnings.join('; ')}`);
    }
    if (result.config.datasetSize !== 50000) {
      errors.push(`Expected datasetSize === 50000, got ${result.config.datasetSize}`);
    }
  } catch (err) {
    errors.push(`Failed parsing config/attendance.config.json: ${err.message}`);
  }
}

// 3. Security & zero-external-dependency scan on JS files
const jsDir = path.join(rootDir, 'js');
if (fs.existsSync(jsDir)) {
  for (const file of fs.readdirSync(jsDir)) {
    if (!file.endsWith('.js')) continue;
    const rel = `js/${file}`;
    const content = fs.readFileSync(path.join(jsDir, file), 'utf8');
    for (const rule of BANNED_JS_PATTERNS) {
      if (rule.regex.test(content)) {
        errors.push(`Security violation (${rule.name}) found in ${rel}`);
      }
    }
    if (/https?:\/\/(?!localhost|127\.0\.0\.1)/i.test(content)) {
      errors.push(`Unexpected external URL reference found in ${rel}`);
    }
  }
}

// 4. Verify index.html has no external CDN scripts/stylesheets or inline event handlers
const indexPath = path.join(rootDir, 'index.html');
if (fs.existsSync(indexPath)) {
  const html = fs.readFileSync(indexPath, 'utf8');
  if (/<script[^>]+src=["']https?:\/\//i.test(html)) {
    errors.push('External script CDN found in index.html');
  }
  if (/<link[^>]+href=["']https?:\/\//i.test(html)) {
    errors.push('External stylesheet/font CDN found in index.html');
  }
  if (/\son[a-z]+\s*=/i.test(html)) {
    errors.push('Inline event handler attribute found in index.html');
  }
  if (/\sstyle\s*=/i.test(html)) {
    errors.push('Inline style attribute found in index.html');
  }
}

// 5. Verify reduced-motion rules exist in micro-effects.css
const fxCssPath = path.join(rootDir, 'css/micro-effects.css');
if (fs.existsSync(fxCssPath)) {
  const css = fs.readFileSync(fxCssPath, 'utf8');
  if (!css.includes('prefers-reduced-motion: reduce')) {
    errors.push('Missing prefers-reduced-motion: reduce media query in css/micro-effects.css');
  }
}

if (errors.length > 0) {
  console.error('Validation failed:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log('Validation passed: config, zero-library purity, safe DOM rules, and reduced-motion verified.');

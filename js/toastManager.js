/**
 * Headless Toast Queue engine + GPU-composited safe DOM renderer.
 * Enforces maxVisibleToasts, toastDurationMs, control-char stripping,
 * and DocumentFragment/textContent-only rendering (zero innerHTML).
 */

import { stripControlChars } from './validation.js';

const ALLOWED_VARIANTS = new Set(['info', 'success', 'warning', 'error']);
const VARIANT_LABELS = Object.freeze({
  info: 'Notice',
  success: 'Completed',
  warning: 'Attention',
  error: 'Error',
});

/**
 * Pure headless queue class (directly testable in Node.js without DOM APIs).
 */
export class ToastQueue {
  constructor(options = {}) {
    this.maxVisibleToasts =
      typeof options.maxVisibleToasts === 'number' &&
      Number.isFinite(options.maxVisibleToasts) &&
      options.maxVisibleToasts >= 1
        ? Math.min(10, Math.floor(options.maxVisibleToasts))
        : 4;

    this.toastDurationMs =
      typeof options.toastDurationMs === 'number' &&
      Number.isFinite(options.toastDurationMs) &&
      options.toastDurationMs >= 1000
        ? Math.min(30000, Math.floor(options.toastDurationMs))
        : 4200;

    this._seq = 0;
    this._items = [];
  }

  enqueue({ title, message, variant = 'info', durationMs } = {}) {
    const cleanTitle = stripControlChars(title).trim().slice(0, 80);
    const cleanMessage = stripControlChars(message).trim().slice(0, 220);
    if (!cleanTitle && !cleanMessage) {
      return { added: null, evicted: [] };
    }

    const safeVariant = ALLOWED_VARIANTS.has(variant) ? variant : 'info';
    const rawDuration = durationMs ?? this.toastDurationMs;
    const safeDuration =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration)
        ? Math.min(30000, Math.max(1000, Math.floor(rawDuration)))
        : this.toastDurationMs;

    const item = Object.freeze({
      id: `toast-${++this._seq}`,
      title: cleanTitle || VARIANT_LABELS[safeVariant],
      message: cleanMessage,
      variant: safeVariant,
      durationMs: safeDuration,
      createdAt: Date.now(),
    });

    const evicted = [];
    while (this._items.length >= this.maxVisibleToasts) {
      evicted.push(this._items.shift());
    }
    this._items.push(item);

    return { added: item, evicted };
  }

  dismiss(id) {
    const index = this._items.findIndex((item) => item.id === id);
    if (index === -1) {
      return null;
    }
    const [removed] = this._items.splice(index, 1);
    return removed;
  }

  clear() {
    const removed = [...this._items];
    this._items = [];
    return removed;
  }

  getActive() {
    return [...this._items];
  }

  get size() {
    return this._items.length;
  }
}

/**
 * Browser DOM adapter rendering GPU-composited toast panels with hover-pausable
 * scaleX countdown bars and safe textContent insertion.
 */
export class ToastController {
  constructor(viewportElement, config) {
    this.viewport = viewportElement;
    this.queue = new ToastQueue({
      maxVisibleToasts: config.maxVisibleToasts,
      toastDurationMs: config.toastDurationMs,
    });
    this.elements = new Map();
    this.timers = new Map();
  }

  show(payload) {
    const { added, evicted } = this.queue.enqueue(payload);
    if (!added) {
      return null;
    }
    for (const item of evicted) {
      this._removeElement(item.id);
    }
    this._mountElement(added);
    return added.id;
  }

  dismiss(id) {
    const removed = this.queue.dismiss(id);
    if (removed) {
      this._removeElement(id);
    }
  }

  dismissLatest() {
    const active = this.queue.getActive();
    if (active.length === 0) return;
    this.dismiss(active[active.length - 1].id);
  }

  clearAll() {
    const removed = this.queue.clear();
    for (const item of removed) {
      this._removeElement(item.id);
    }
  }

  _mountElement(item) {
    const panel = document.createElement('div');
    panel.className = 'toast-panel';
    panel.dataset.variant = item.variant;
    panel.dataset.toastId = item.id;
    panel.style.setProperty('--toast-duration', `${item.durationMs}ms`);
    panel.setAttribute('role', item.variant === 'error' ? 'alert' : 'status');
    panel.setAttribute('aria-live', item.variant === 'error' ? 'assertive' : 'polite');

    const copy = document.createElement('div');

    const kind = document.createElement('div');
    kind.className = 'toast-kind';
    kind.textContent = VARIANT_LABELS[item.variant];

    const title = document.createElement('div');
    title.className = 'toast-title';
    title.textContent = item.title;

    copy.appendChild(kind);
    copy.appendChild(title);

    if (item.message) {
      const msg = document.createElement('div');
      msg.className = 'toast-message';
      msg.textContent = item.message;
      copy.appendChild(msg);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close fx-focus fx-press';
    closeBtn.setAttribute('aria-label', `Dismiss ${item.title}`);
    closeBtn.textContent = '\u00D7';
    closeBtn.addEventListener('click', () => this.dismiss(item.id));

    const track = document.createElement('div');
    track.className = 'toast-progress-track';
    track.setAttribute('aria-hidden', 'true');

    const bar = document.createElement('div');
    bar.className = 'toast-progress-bar';
    track.appendChild(bar);

    panel.appendChild(copy);
    panel.appendChild(closeBtn);
    panel.appendChild(track);

    // Pause/resume auto-dismiss JS timer in sync with CSS hover/focus pause
    const state = {
      remaining: item.durationMs,
      startedAt: performance.now(),
      timerId: null,
      paused: false,
    };

    const schedule = (delay) => {
      clearTimeout(state.timerId);
      state.startedAt = performance.now();
      state.timerId = window.setTimeout(() => {
        this.dismiss(item.id);
      }, Math.max(80, delay));
    };

    const pause = () => {
      if (state.paused) return;
      state.paused = true;
      clearTimeout(state.timerId);
      state.remaining = Math.max(0, state.remaining - (performance.now() - state.startedAt));
    };

    const resume = () => {
      if (!state.paused) return;
      state.paused = false;
      schedule(state.remaining);
    };

    panel.addEventListener('mouseenter', pause);
    panel.addEventListener('mouseleave', resume);
    panel.addEventListener('focusin', pause);
    panel.addEventListener('focusout', resume);

    this.elements.set(item.id, panel);
    this.timers.set(item.id, state);
    this.viewport.appendChild(panel);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        panel.classList.add('is-visible');
      });
    });

    schedule(item.durationMs);
  }

  _removeElement(id) {
    const state = this.timers.get(id);
    if (state) {
      clearTimeout(state.timerId);
      this.timers.delete(id);
    }

    const panel = this.elements.get(id);
    if (!panel) return;
    this.elements.delete(id);

    panel.classList.remove('is-visible');
    panel.classList.add('is-leaving');

    window.setTimeout(() => {
      panel.remove();
    }, 260);
  }
}

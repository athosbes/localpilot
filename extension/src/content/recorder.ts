import type { RecordedSignal } from '../shared/messages.js';
import { MAX_RECORDED_WAIT_MS, MIN_RECORDED_IDLE_MS } from '../shared/constants.js';
import {
  actionableText,
  isSensitiveElement,
  occurrenceOf,
  rowTextFor,
  selectorFor,
  xpathFor
} from './selectors.js';

export interface RecorderController {
  stop: () => void;
  recordWait: (durationMs: number) => void;
  recordScreenshot: () => void;
}

/** Elements that represent a real user control rather than decoration inside one. */
const ACTIONABLE =
  'button, a, input, select, textarea, label, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [onclick]';

/**
 * The control the user actually operated.
 *
 * Two things make `event.target` the wrong answer on real pages: a submit event fires on
 * the `<form>`, not on the button that triggered it, and a click lands on whatever
 * `<span>` or `<svg>` happens to be painted inside the button.
 */
function controlFor(event: Event): HTMLElement | null {
  if (event.type === 'submit') {
    const submitter = (event as SubmitEvent).submitter;
    if (submitter instanceof HTMLElement) return submitter;

    // Keyboard submits have no submitter; fall back to the form's default button
    const form = event.target;
    if (form instanceof HTMLFormElement) {
      const fallback = form.querySelector<HTMLElement>('button[type="submit"], input[type="submit"], button:not([type])');
      if (fallback) return fallback;
    }
    // Recording the form itself would produce a step that clicks nothing
    return null;
  }

  const target = event.target;
  if (!(target instanceof HTMLElement)) return null;
  return target.closest<HTMLElement>(ACTIONABLE) ?? target;
}

export function startRecorder(onSignal: (signal: RecordedSignal) => void): RecorderController {
  const timers = new WeakMap<HTMLElement, number>();
  // A click on a submit button fires click *and* submit; without this the same press
  // would be recorded twice.
  const lastEmittedAt = new WeakMap<HTMLElement, number>();
  let lastActionTime = Date.now();

  const emitSignal = (baseSignal: RecordedSignal) => {
    const now = Date.now();
    const elapsed = now - lastActionTime;
    lastActionTime = now;

    // A natural pause before this interaction is attributed to the *preceding* step
    // by the background recorder; explicit waits carry their own duration instead.
    const idle =
      baseSignal.type !== 'wait' && elapsed > MIN_RECORDED_IDLE_MS
        ? Math.min(elapsed, MAX_RECORDED_WAIT_MS)
        : undefined;

    onSignal({ ...baseSignal, waitAfter: baseSignal.waitAfter ?? idle });
  };

  const handler = (event: Event) => {
    const control = controlFor(event);
    if (!control || control.closest('[data-localpilot-recording]')) return;

    const previous = lastEmittedAt.get(control);
    if (previous && Date.now() - previous < 600) return;

    const isField =
      control instanceof HTMLInputElement ||
      control instanceof HTMLTextAreaElement ||
      control instanceof HTMLSelectElement;

    // A password or token is not recorded: it would be persisted in storage, travel in an
    // export and reach a remote provider. The step is still recorded, asking for the value.
    const sensitive = isField && isSensitiveElement(control);
    const value = isField && !sensitive ? control.value : undefined;

    const selector = selectorFor(control);

    const signal: RecordedSignal = {
      type:
        event.type === 'input'
          ? 'input'
          : event.type === 'change'
            ? 'change'
            : event.type === 'submit'
              ? 'submit'
              : 'click',
      selector,
      // Recorded alongside the selector so replay can still find the control on pages
      // that regenerate their ids, or that render it only after an async step.
      xpath: xpathFor(control),
      targetText: actionableText(control),
      // Tells repeated controls apart: the Edit button of *this* table row
      targetRowText: rowTextFor(control),
      occurrence: occurrenceOf(control, selector),
      value,
      sensitive: sensitive || undefined
    };

    const emit = () => {
      lastEmittedAt.set(control, Date.now());
      emitSignal(signal);
    };

    if (event.type === 'input') {
      const old = timers.get(control);
      if (old) clearTimeout(old);
      timers.set(control, window.setTimeout(emit, 350));
    } else {
      emit();
    }
  };

  const onScroll = () => emitSignal({ type: 'scroll', value: scrollY > 0 ? 'down' : 'up' });
  const onNavigation = () => emitSignal({ type: 'navigation', url: location.href });
  const events = ['click', 'input', 'change', 'submit'];

  events.forEach((name) => document.addEventListener(name, handler, true));
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('popstate', onNavigation);
  addEventListener('hashchange', onNavigation);

  return {
    stop: () => {
      events.forEach((name) => document.removeEventListener(name, handler, true));
      removeEventListener('scroll', onScroll);
      removeEventListener('popstate', onNavigation);
      removeEventListener('hashchange', onNavigation);
    },
    // An explicit "+2s" / "+5s" click becomes a dedicated wait step; it must not also
    // contribute a waitAfter, or the pause would be applied twice during replay.
    recordWait: (durationMs: number) => emitSignal({ type: 'wait', durationMs }),
    recordScreenshot: () => emitSignal({ type: 'screenshot' })
  };
}

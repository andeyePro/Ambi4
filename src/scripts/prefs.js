/**
 * Consent-gated storage for the Ambi4 site — v4 contract
 * (docs/engine-v2-contract.md § "v4 addendum → Consent + storage").
 *
 * All persistence (localStorage under the 'ambi4:' namespace) is gated on an
 * explicit user decision. Before consent is granted, values live only in an
 * in-module memory Map (session-scoped); on the transition to granted the
 * memory layer is flushed into localStorage so nothing chosen pre-consent is
 * lost.
 *
 * The consent decision itself is recorded in a first-party cookie
 * 'ambi4-consent'. Rationale: the record of the user's consent choice is
 * "strictly necessary" — without it we could not honour a refusal, so it is
 * itself exempt from consent (the standard ePrivacy strictly-necessary
 * exemption).
 *
 * Pure module: no imports, import-time safe in bare node (all environment
 * access — document, localStorage, location — is lazy and guarded).
 */

const NAMESPACE = 'ambi4:';
const CONSENT_COOKIE = 'ambi4-consent';
const CONSENT_MAX_AGE = 31536000; // 1 year in seconds

/** Session-scoped fallback layer; also the only layer pre-consent. */
const memory = new Map();

/** container → pending Promise, for consentPrompt idempotency. */
const pendingPrompts = new WeakMap();

function getLocalStorage() {
  try {
    // typeof guard first (bare node); access itself can throw SecurityError
    // in sandboxed browsing contexts — treat both as "no storage".
    if (typeof localStorage === 'undefined' || localStorage === null) return null;
    return localStorage;
  } catch (_) {
    return null;
  }
}

function readConsent() {
  try {
    if (typeof document === 'undefined' || typeof document.cookie !== 'string') {
      return null;
    }
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.indexOf(CONSENT_COOKIE + '=') === 0) {
        const value = trimmed.slice(CONSENT_COOKIE.length + 1);
        if (value === 'granted' || value === 'denied') return value;
        // A stray duplicate with a bad value (another Path or Domain) must
        // not hide the real answer behind it (2026-11-06 hunt): keep looking.
        continue;
      }
    }
  } catch (_) {
    /* unreadable cookie jar → treated as unasked */
  }
  return null;
}

function writeConsentCookie(value) {
  try {
    if (typeof document === 'undefined') return;
    let cookie =
      CONSENT_COOKIE + '=' + value +
      '; Path=/; Max-Age=' + CONSENT_MAX_AGE + '; SameSite=Lax';
    try {
      if (typeof location !== 'undefined' && location.protocol === 'https:') {
        cookie += '; Secure';
      }
    } catch (_) { /* no location → no Secure flag */ }
    document.cookie = cookie;
  } catch (_) {
    /* cookie write refused → decision lives only for this page view */
  }
}

// What set() last saw the consent cookie say (see set()).
let lastConsentSeen = null;

// fc-43 (2026-12-04): whether this browser keeps anything at all. A private
// window (older Safari) or a locked-down browser either has no localStorage
// or refuses every write, and the page used to ask "Remember your settings
// on this device", take a yes that kept nothing, and then call a refused
// preset Save "storage is full". One throwaway key, written and removed at
// once, is the whole probe: it is how the store's own existence is checked,
// it holds nothing of the visitor's and outlives no instant, so it needs no
// consent of its own (the cookie that records the answer is the same kind).
const PROBE_KEY = NAMESPACE + 'probe';
let storageProbed = null; // null = not yet probed; true/false after
function probeStorage() {
  const store = getLocalStorage();
  if (!store) return false;
  try {
    store.setItem(PROBE_KEY, '1');
    store.removeItem(PROBE_KEY);
    return true;
  } catch (_) {
    try { store.removeItem(PROBE_KEY); } catch (_) { /* ignore */ }
    // A store filled to the last few bytes refuses even the probe, but it
    // HOLDS things: that is full, not dead. A store that keeps nothing holds
    // nothing (a private window's refused every write it was given).
    try { return store.length > 0; } catch (_) { return false; }
  }
}
// Why the last set() did not reach localStorage: 'unavailable' (this browser
// keeps nothing: no store, or even a one-byte write refused), 'full' (the
// store works but refused THIS value), 'unasked' or 'declined' (consent), or
// null when the last set() landed.
let lastFailure = null;

/**
 * Flush everything chosen pre-consent into localStorage (on grant).
 *
 * onlyMissing: the grant was made in ANOTHER tab, which has been saving
 * since — so a key storage already holds is newer than this tab's memory
 * copy and must not be overwritten (2026-11-06 review: an unasked tab's
 * first write after another tab's grant replaced that tab's presets with its
 * own stale list). Such a key is dropped from memory instead, so get() reads
 * the stored value. A grant made in THIS tab (setConsent) flushes everything.
 */
function flushMemory(onlyMissing = false) {
  const store = getLocalStorage();
  if (!store) return;
  for (const [key, value] of memory) {
    try {
      if (onlyMissing && store.getItem(NAMESPACE + key) !== null) {
        memory.delete(key);
        continue;
      }
      store.setItem(NAMESPACE + key, JSON.stringify(value));
      memory.delete(key);
    } catch (_) {
      /* quota/security — keep this entry in memory */
    }
  }
}

/** Remove every ambi4:-namespaced key; never touch anything else. */
function wipeNamespace() {
  const store = getLocalStorage();
  if (!store) return;
  try {
    const doomed = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && key.indexOf(NAMESPACE) === 0) doomed.push(key);
    }
    for (const key of doomed) store.removeItem(key);
  } catch (_) {
    /* storage unavailable mid-wipe — nothing more we can do */
  }
}

export const prefs = {
  /** 'granted' | 'denied' | null (unasked). */
  consent() {
    return readConsent();
  },

  /** Persist the decision; grant flushes memory, denial wipes our namespace. */
  setConsent(granted) {
    writeConsentCookie(granted ? 'granted' : 'denied');
    // This tab made the decision, so set() must not take it for a grant seen
    // from another tab: that flush drops from memory every key storage
    // already holds, and a key the store refused just now (full) is exactly
    // such a key — its older stored copy would win (review of v0.0.312).
    lastConsentSeen = granted ? 'granted' : 'denied';
    if (granted) flushMemory();
    else wipeNamespace();
  },

  /**
   * fc-43: true when this browser keeps anything at all for the site. A yes
   * is probed once (one throwaway key, removed at once) and remembered; a no
   * is probed again on each ask, so a store that comes back (or a no left by
   * a write refused earlier) is never taken as dead from memory; a write
   * refused later re-probes too, so the answer follows a store that dies.
   */
  storageWorks() {
    if (storageProbed !== true) storageProbed = probeStorage();
    return storageProbed;
  },

  /** fc-43: why the last set() kept nothing — see lastFailure above. */
  lastFailure() {
    return lastFailure;
  },

  /** Returns true only when the value was persisted to localStorage. */
  set(key, value) {
    const consent = readConsent();
    // Consent granted in ANOTHER tab reaches this one only through the
    // cookie: the first write after it lands flushes everything this tab had
    // been holding in memory (2026-11-06 hunt: only keys rewritten afterwards
    // reached storage — earlier presets did not) — but only the keys storage
    // does not already hold, since the granting tab's are newer.
    if (consent === 'granted' && lastConsentSeen !== 'granted' && memory.size) flushMemory(true);
    lastConsentSeen = consent;
    if (consent === 'granted') {
      const store = getLocalStorage();
      if (store) {
        try {
          store.setItem(NAMESPACE + key, JSON.stringify(value));
          memory.delete(key); // memory is read first; don't shadow the store
          lastFailure = null;
          storageProbed = true;
          return true;
        } catch (_) {
          // Degrade to memory, but keep the reason (fc-43): a store that
          // takes a one-byte write is full; one that refuses even that keeps
          // nothing at all, and "full" would send the visitor deleting
          // presets to make room that can never exist.
          storageProbed = probeStorage();
          lastFailure = storageProbed ? 'full' : 'unavailable';
        }
      } else {
        storageProbed = false;
        lastFailure = 'unavailable';
      }
    } else {
      lastFailure = consent === 'denied' ? 'declined' : 'unasked';
    }
    memory.set(key, value);
    return false;
  },

  get(key) {
    if (memory.has(key)) return memory.get(key);
    const store = getLocalStorage();
    if (!store) return null;
    let raw = null;
    try {
      raw = store.getItem(NAMESPACE + key);
    } catch (_) {
      return null;
    }
    if (raw === null || raw === undefined) return null;
    try {
      return JSON.parse(raw);
    } catch (_) {
      try { store.removeItem(NAMESPACE + key); } catch (_) { /* ignore */ }
      return null;
    }
  },

  /**
   * The stored text of a key as it stands NOW, in every tab, or null. Never
   * this tab's memory copy: it is how a tab sees what another one has written
   * since (the page's keepers).
   */
  raw(key) {
    try {
      return getLocalStorage()?.getItem(NAMESPACE + key) ?? null;
    } catch (_) {
      return null;
    }
  },

  remove(key) {
    memory.delete(key);
    const store = getLocalStorage();
    if (store) {
      try { store.removeItem(NAMESPACE + key); } catch (_) { /* ignore */ }
    }
  },
};

function styleCard(card) {
  if (!card.style) return;
  card.style.background = 'var(--bg)';
  card.style.color = 'var(--text)';
  card.style.border = '1px solid var(--border)';
  card.style.borderRadius = 'var(--radius)';
  card.style.padding = '12px 16px';
  card.style.margin = '8px 0';
  card.style.font = 'inherit';
}

function styleButton(button, primary) {
  if (!button.style) return;
  button.style.font = 'inherit';
  button.style.padding = '6px 14px';
  button.style.borderRadius = 'var(--radius)';
  button.style.cursor = 'pointer';
  if (primary) {
    button.style.background = 'var(--link)';
    button.style.color = 'var(--bg)';
    button.style.border = '1px solid var(--link)';
  } else {
    button.style.background = 'transparent';
    button.style.color = 'var(--secondary)';
    button.style.border = '1px solid var(--border)';
  }
}

/**
 * Render an inline consent ask into `container`. Resolves with the user's
 * choice (true = granted) after calling prefs.setConsent() and removing the
 * card. Idempotent per container; short-circuits if consent is already
 * decided, unless the object form carries reask: true (fc-44, the footer's
 * Remember on this device); resolves false without rendering outside a browser.
 */
export function consentPrompt(container, message) {
  const pending = container && typeof container === 'object'
    ? pendingPrompts.get(container)
    : undefined;
  if (pending) return pending;

  // fc-44: { reask: true } is the visitor asking for the choice again (the
  // footer's Remember on this device, shown only after No thanks), so an
  // answer already given does not short-circuit it.
  const reask = Boolean(message && typeof message === 'object' && message.reask);
  const decided = readConsent();
  if (decided !== null && !reask) return Promise.resolve(decided === 'granted');

  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    !container ||
    typeof container.appendChild !== 'function'
  ) {
    return Promise.resolve(false);
  }

  const card = document.createElement('div');
  card.setAttribute('role', 'group');
  card.setAttribute('tabindex', '-1');
  styleCard(card);

  // v0.0.46: `message` may be a plain string (the original contract, still
  // supported) or { message, detail, privacyUrl }. The extra fields exist
  // because consent has to be INFORMED: the one-line question told the user the
  // purpose but never what is stored, nor that answering at all sets a cookie.
  const spec = typeof message === 'string' ? { message } : message || {};
  // AUDIT FIX: the label was set from the raw argument BEFORE the object form
  // was unpacked, so the object form announced "[object Object]" to a screen
  // reader — the consent card, of all things.
  card.setAttribute('aria-label', typeof spec.message === 'string' ? spec.message : 'Cookie choice');

  const text = document.createElement('p');
  text.textContent = spec.message || '';
  if (text.style) {
    text.style.margin = '0 0 6px';
    text.style.color = 'var(--text)';
  }
  card.appendChild(text);

  if (spec.detail) {
    const detail = document.createElement('p');
    detail.textContent = spec.detail;
    if (detail.style) {
      detail.style.margin = '0 0 10px';
      detail.style.fontSize = '0.8125rem';
      detail.style.lineHeight = '1.5';
      detail.style.color = 'var(--secondary)';
    }
    if (spec.privacyUrl) {
      detail.appendChild(document.createTextNode(' '));
      const link = document.createElement('a');
      link.href = spec.privacyUrl;
      link.textContent = 'Privacy';
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      detail.appendChild(link);
      detail.appendChild(document.createTextNode('.'));
    }
    card.appendChild(detail);
  }

  const row = document.createElement('div');
  if (row.style) {
    row.style.display = 'flex';
    row.style.gap = '8px';
    row.style.flexWrap = 'wrap';
  }

  const accept = document.createElement('button');
  accept.setAttribute('type', 'button');
  accept.textContent = 'Save on this device';
  styleButton(accept, true);

  const decline = document.createElement('button');
  decline.setAttribute('type', 'button');
  decline.textContent = 'No thanks';
  styleButton(decline, false);

  row.appendChild(accept);
  row.appendChild(decline);
  card.appendChild(row);

  const promise = new Promise((resolve) => {
    // Answered in another tab while this card stood: the answer is that one.
    // Left up, a No pressed here later deleted what the other tab had since
    // been told to keep.
    const heard = () => {
      const now = reask ? null : readConsent();
      if (now !== null) finish(now === 'granted', false);
    };
    const wires = [];
    const listen = (target, type) => {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, heard);
      wires.push(() => target.removeEventListener(type, heard));
    };
    if (typeof window !== 'undefined') {
      listen(window, 'storage');
      listen(window, 'focus');
    }
    listen(document, 'visibilitychange');
    const finish = (granted, answeredHere = true) => {
      for (const off of wires.splice(0)) off();
      pendingPrompts.delete(container);
      if (answeredHere) prefs.setConsent(granted);
      if (typeof card.remove === 'function') card.remove();
      else if (card.parentNode && card.parentNode.removeChild) {
        card.parentNode.removeChild(card);
      }
      resolve(granted);
    };
    accept.addEventListener('click', () => finish(true));
    decline.addEventListener('click', () => finish(false));
  });

  pendingPrompts.set(container, promise);
  container.appendChild(card);
  // Focus only when the visitor asked for the choice (reask). The first ask
  // comes by itself, as the page boots or a dial moves: taking focus then
  // pulled a keyboard visitor past the skip link and the heading, or off the
  // dial under their hand. The page's slot is a polite live region instead.
  try {
    if (reask && typeof card.focus === 'function') card.focus({ preventScroll: true });
  } catch (_) { /* focus is best-effort */ }

  return promise;
}

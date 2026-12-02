// AETHER-OBSERVATORY — shareable view deep-links (?mode=&theme=&node=).
// Pure module: zero DOM, zero network. Safe to import from Node unit tests.

export const OBS_MODES = ['vector', 'braille', 'dither'];
export const OBS_THEMES = ['dark', 'light'];

function normalizeMode(mode) {
  const m = String(mode || '').toLowerCase();
  return OBS_MODES.includes(m) ? m : null;
}

function normalizeTheme(theme) {
  const t = String(theme || '').toLowerCase();
  return OBS_THEMES.includes(t) ? t : null;
}

function normalizeNodePort(port) {
  const n = Number.parseInt(String(port ?? ''), 10);
  if (!Number.isFinite(n) || n < 1 || n > 65535) return null;
  return n;
}

/**
 * Encode an observatory view into a shareable query string (no leading '?').
 * Example: mode=braille&theme=light&node=8160 (node omitted when null).
 */
export function encodeObservatoryParams(state) {
  state = state || {};
  const mode = normalizeMode(state.mode) || 'vector';
  const theme = normalizeTheme(state.theme) || 'dark';
  const node = normalizeNodePort(state.node);
  let qs = `mode=${mode}&theme=${theme}`;
  if (node != null) qs += `&node=${node}`;
  return qs;
}

/**
 * Decode a query string (with or without leading '?', or a full URL)
 * back into an observatory view. Returns null when no recognized
 * ?mode=/theme=/node= parameter is present.
 */
export function decodeObservatoryParams(query) {
  const q = String(query || '');
  const qm = q.indexOf('?');
  const clean = (qm !== -1 ? q.slice(qm + 1) : q).split('#')[0];
  const params = new URLSearchParams(clean);
  const out = {};
  let found = false;

  if (params.has('mode')) {
    found = true;
    const mode = normalizeMode(params.get('mode'));
    if (mode) out.mode = mode;
  }
  if (params.has('theme')) {
    found = true;
    const theme = normalizeTheme(params.get('theme'));
    if (theme) out.theme = theme;
  }
  if (params.has('node')) {
    found = true;
    const node = normalizeNodePort(params.get('node'));
    if (node != null) out.node = node;
  }

  return found ? out : null;
}

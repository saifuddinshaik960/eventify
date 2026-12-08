export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CATEGORY_ALIASES = new Map([
  ['hackathon', 'Hackathon'],
  ['hackaton', 'Hackathon'],
  ['hackthon', 'Hackathon'],
  ['hackton', 'Hackathon'],
  ['workshop', 'Workshop'],
  ['workshops', 'Workshop'],
  ['tech talk', 'Tech Talk'],
  ['tech-talk', 'Tech Talk'],
  ['techtalk', 'Tech Talk'],
]);

/**
 * Throws an HTTP error handled cleanly by the Express error middleware.
 */
export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Normalizes known category typos/spacing variants while preserving custom labels.
 */
export function normalizeCategory(raw) {
  const trimmed = clean(raw).replace(/\s+/g, ' ');
  if (!trimmed) return '';
  return CATEGORY_ALIASES.get(trimmed.toLowerCase()) || trimmed;
}

export function parseStrictInt(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string' && value.trim() === '') return NaN;
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
}

export function parseIdParam(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function matchesEventQuery(ev, q) {
  return (
    !q ||
    [ev.name, ev.college_name, ev.college_city, ev.category, ev.description]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}

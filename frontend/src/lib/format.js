/**
 * Rule R20: Show money as ₹ with Indian digit grouping, and 0 as Free.
 */
export function formatInr(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 'Free';
  return `₹${n.toLocaleString('en-IN')}`;
}

export function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const EVENT_CATEGORIES = [
  'Hackathon',
  'Workshop',
  'Tech Talk',
  'Competition',
  'Seminar',
  'Cultural',
];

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

export function normalizeCategory(raw) {
  const trimmed = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!trimmed) return '';
  return CATEGORY_ALIASES.get(trimmed.toLowerCase()) || trimmed;
}

const rawName = (import.meta.env.VITE_APP_NAME || '').trim();
const rawApiUrl = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

function normalizeApiBase(value) {
  if (!value) return '/api';
  if (/^https?:\/\/[^/]+$/i.test(value)) {
    return `${value}/api`;
  }
  return value;
}

export const APP_NAME = rawName || 'Campus Events';
export const API_BASE = normalizeApiBase(rawApiUrl);

/**
 * Creates a bounded per-IP fixed-window rate limiter middleware.
 */
export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 10,
  maxEntries = 10_000,
  message = 'Too many login attempts. Please try again later.',
  keyFn = (req) => req.ip || req.socket?.remoteAddress || 'unknown',
} = {}) {
  const hits = new Map();

  function evictIfNeeded(now) {
    if (hits.size < maxEntries) return;
    for (const [k, v] of hits) {
      if (now >= v.resetAt) hits.delete(k);
    }
    while (hits.size >= maxEntries) {
      const oldestKey = hits.keys().next().value;
      if (oldestKey === undefined) break;
      hits.delete(oldestKey);
    }
  }

  function middleware(req, res, next) {
    const now = Date.now();
    const key = keyFn(req);
    let entry = hits.get(key);

    if (!entry || now >= entry.resetAt) {
      if (!entry) evictIfNeeded(now);
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message });
    }

    next();
  }

  middleware.reset = () => hits.clear();
  return middleware;
}

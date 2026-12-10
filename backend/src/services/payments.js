import crypto from 'node:crypto';

export const TICKET_CODE_RE = /^EVF-[0-9A-F]{8}$/;

export function generateTicketCode() {
  return 'EVF-' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

/**
 * Rule R13: verifies Razorpay signature using HMAC SHA-256 of
 * `${orderId}|${paymentId}` with constant-time comparison.
 */
export function verifyRazorpaySignature({
  orderId,
  paymentId,
  signature,
  keySecret,
}) {
  if (
    typeof orderId !== 'string' ||
    !orderId ||
    typeof paymentId !== 'string' ||
    !paymentId ||
    typeof signature !== 'string' ||
    !signature ||
    typeof keySecret !== 'string' ||
    !keySecret
  ) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const givenBuf = Buffer.from(signature.trim(), 'utf8');

  if (expectedBuf.length !== givenBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, givenBuf);
}

/**
 * Verifies a Razorpay webhook `X-Razorpay-Signature` header against exact raw body bytes
 * using constant-time HMAC SHA-256 comparison.
 */
export function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
  if (
    rawBody === undefined ||
    rawBody === null ||
    typeof signature !== 'string' ||
    !signature.trim() ||
    typeof webhookSecret !== 'string' ||
    !webhookSecret.trim()
  ) {
    return false;
  }

  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const expected = crypto
    .createHmac('sha256', webhookSecret.trim())
    .update(bodyBuf)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const givenBuf = Buffer.from(signature.trim(), 'utf8');

  if (expectedBuf.length !== givenBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, givenBuf);
}

/**
 * Creates a Razorpay order via REST Basic Auth (amount in paise, currency INR).
 */
export async function createRazorpayOrder({
  amountInRupees,
  receipt,
  notes = {},
  keyId,
  keySecret,
  fetchImpl = fetch,
  timeoutMs = 15_000,
}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const res = await fetchImpl('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify({
        amount: amountInRupees * 100,
        currency: 'INR',
        receipt,
        notes,
      }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.id) {
      const err = new Error(
        data?.error?.description || 'Could not start the payment'
      );
      err.status = 502;
      throw err;
    }

    return data;
  } catch (err) {
    if (err.status) throw err;
    const wrapped = new Error('Could not reach payment provider');
    wrapped.status = 502;
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

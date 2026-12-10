import { clean } from '../lib/validation.js';

export const DECLARATION_VERSION = 'v1';
export const MAX_IMAGE_CHARS = 2_500_000;

export const ID_DATA_URL_RE =
  /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

// Words removed during college name comparison per Rule R10
export const STOP_WORDS = new Set([
  'college',
  'institute',
  'university',
  'engineering',
  'technology',
  'autonomous',
  'of',
  'the',
  'and',
  'for',
]);

export const ID_PROMPT = `You are reading a photo of a college student ID card. Reply with JSON only, in exactly this shape:
{"is_college_id": true or false, "readable": true or false, "name": string or null, "college_name": string or null, "id_number": string or null, "confidence": number}
Rules: copy text exactly as printed; use null for anything you cannot clearly see; never guess; confidence is between 0 and 1.`;

export function words(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Rule R10: every word of one array appears in the other (case-insensitive).
 */
export function subsetMatch(a, b) {
  if (!a.length || !b.length) return false;
  const setA = new Set(a);
  const setB = new Set(b);
  return a.every((w) => setB.has(w)) || b.every((w) => setA.has(w));
}

export function sameName(a, b) {
  return subsetMatch(words(a), words(b));
}

export function sameCollege(a, b) {
  const filterStop = (list) => list.filter((w) => !STOP_WORDS.has(w));
  return subsetMatch(filterStop(words(a)), filterStop(words(b)));
}

export function idKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function isValidImageDataUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_CHARS) return false;
  const match = value.match(ID_DATA_URL_RE);
  if (!match) return false;
  return match[2].replace(/\s+/g, '').length > 0;
}

function sanitizeExtracted(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const confidence = Number(raw.confidence);
  return {
    is_college_id: raw.is_college_id === true,
    readable: raw.readable === true,
    name: typeof raw.name === 'string' ? raw.name.trim() || null : null,
    college_name:
      typeof raw.college_name === 'string' ? raw.college_name.trim() || null : null,
    id_number:
      typeof raw.id_number === 'string' ? raw.id_number.trim() || null : null,
    confidence: Number.isFinite(confidence) ? confidence : 0,
  };
}

/**
 * Calls Google Gemini generateContent REST API to read a student ID image.
 * Never throws; any missing key, error, or 20s timeout falls back to manual review.
 */
export async function readIdCard(
  dataUrl,
  {
    apiKey = process.env.GEMINI_API_KEY,
    model = process.env.GEMINI_MODEL || 'gemini-3.6-flash',
    fetchImpl = fetch,
    timeoutMs = 20_000,
  } = {}
) {
  const key = clean(apiKey);
  if (!key) return { skipped: true };

  const match = typeof dataUrl === 'string' ? dataUrl.match(ID_DATA_URL_RE) : null;
  if (!match) return { error: true };

  const mimeType = match[1];
  const base64Data = match[2].replace(/\s+/g, '');
  if (!base64Data) return { error: true };

  const selectedModel = clean(model) || 'gemini-3.6-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    selectedModel
  )}:generateContent`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: ID_PROMPT },
              { inline_data: { mime_type: mimeType, data: base64Data } },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0,
          responseSchema: {
            type: 'OBJECT',
            properties: {
              is_college_id: { type: 'BOOLEAN' },
              readable: { type: 'BOOLEAN' },
              name: { type: 'STRING', nullable: true },
              college_name: { type: 'STRING', nullable: true },
              id_number: { type: 'STRING', nullable: true },
              confidence: { type: 'NUMBER' },
            },
            required: [
              'is_college_id',
              'readable',
              'name',
              'college_name',
              'id_number',
              'confidence',
            ],
          },
        },
      }),
    });

    if (!res.ok) {
      console.warn(`Gemini ID check failed with status ${res.status}`);
      return { error: true };
    }

    const payload = await res.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return { error: true };
    }

    const parsed = sanitizeExtracted(JSON.parse(rawText));
    return parsed ? { data: parsed } : { error: true };
  } catch (err) {
    console.warn('Gemini ID check error:', err?.message || 'request failed');
    return { error: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Evaluates Rules R8–R10. Any flag sends the registration to pending organizer review.
 */
export function evaluateRegistration({
  details,
  aiResult,
  db,
  otherRegistrations,
  eventId,
  userId,
  imgHash,
}) {
  const flags = [];
  let extracted = null;

  if (aiResult?.skipped) {
    flags.push('Automatic ID reading is switched off');
  } else if (aiResult?.error) {
    flags.push('Automatic ID reading failed, so this needs a manual look');
  } else {
    const x = sanitizeExtracted(aiResult?.data);
    if (!x) {
      flags.push('Automatic ID reading failed, so this needs a manual look');
    } else {
      extracted = {
        name: x.name,
        college_name: x.college_name,
        id_number: x.id_number,
      };
      if (x.is_college_id !== true) {
        flags.push('The photo does not look like a college ID card');
      }
      if (x.readable !== true || !(x.confidence >= 0.7)) {
        flags.push('The ID photo is hard to read');
      }
      if (!x.name) {
        flags.push('Could not read the name on the ID');
      } else if (!sameName(x.name, details.id_card_name)) {
        flags.push('Name on the ID differs from what the student typed');
      }
      if (!x.college_name) {
        flags.push('Could not read the college name on the ID');
      } else if (!sameCollege(x.college_name, details.student_college)) {
        flags.push('College on the ID differs from the college typed');
      }
      if (!x.id_number) {
        flags.push('Could not read the ID number on the ID');
      } else if (idKey(x.id_number) !== idKey(details.college_id_number)) {
        flags.push('ID number on the card differs from what the student typed');
      }
    }
  }

  if (!sameName(details.student_name, details.id_card_name)) {
    flags.push('Student name differs from the name typed for the ID');
  }
  if (!idKey(details.college_id_number)) {
    flags.push('College ID number looks invalid');
  }

  const others = Array.isArray(otherRegistrations)
    ? otherRegistrations
    : db
        .prepare(
          'SELECT college_id_number, student_college, id_image_hash FROM registrations WHERE event_id = ? AND user_id != ?'
        )
        .all(eventId, userId);

  if (
    idKey(details.college_id_number) &&
    others.some(
      (o) =>
        idKey(o.college_id_number) &&
        idKey(o.college_id_number) === idKey(details.college_id_number) &&
        sameCollege(o.student_college, details.student_college)
    )
  ) {
    flags.push('This college ID number is already used by another registration');
  }

  if (others.some((o) => o.id_image_hash && o.id_image_hash === imgHash)) {
    flags.push('The same ID photo is used by another account');
  }

  return { flags, extracted };
}

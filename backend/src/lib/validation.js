export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'trashmail.com',
  'temp-mail.org',
  'maildrop.cc',
  'throwawaymail.com',
  'fakeinbox.com',
]);

const DUMMY_PHONE_SEQUENCES = new Set([
  '0000000000',
  '1234567890',
  '0123456789',
  '9876543210',
  '12345678',
  '123456789',
  '987654321',
  '87654321',
]);

function isDisposableDomain(domain) {
  for (const blocked of DISPOSABLE_EMAIL_DOMAINS) {
    if (domain === blocked || domain.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  return false;
}

function isDummyDigitSequence(digits) {
  if (/^(\d)\1+$/.test(digits)) return true;
  return DUMMY_PHONE_SEQUENCES.has(digits);
}

/**
 * Normalizes and validates an email address structure, rejecting whitespace,
 * consecutive dots, invalid domain labels, and throwaway domains.
 */
export function validateEmail(raw) {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!email || email.length > 254 || /\s/.test(email) || /\.\./.test(email)) {
    return { valid: false, error: 'Enter a valid email address' };
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) {
    return { valid: false, error: 'Enter a valid email address' };
  }
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  if (
    !local ||
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
  ) {
    return { valid: false, error: 'Enter a valid email address' };
  }
  const labels = domain.split('.');
  if (
    labels.length < 2 ||
    labels.some((lbl) => !lbl || !/^[a-z0-9-]+$/i.test(lbl) || lbl.startsWith('-') || lbl.endsWith('-')) ||
    labels[labels.length - 1].length < 2 ||
    !/^[a-z]{2,}$/i.test(labels[labels.length - 1])
  ) {
    return { valid: false, error: 'Enter a valid email address' };
  }
  if (isDisposableDomain(domain)) {
    return {
      valid: false,
      error: 'Please use a real email address (disposable domains are not allowed)',
    };
  }
  return { valid: true, email };
}

/**
 * Trims and collapses whitespace and ensures a human/college name has >= 2 chars
 * and at least one alphabetic letter.
 */
export function validateHumanText(raw, fieldLabel = 'Name') {
  const value = clean(raw).replace(/\s+/g, ' ');
  if (value.length < 2 || !/\p{L}/u.test(value)) {
    return {
      valid: false,
      error: `${fieldLabel} must be at least 2 characters and include letters`,
    };
  }
  return { valid: true, value };
}

/**
 * Validates an optional phone number after stripping spaces, dashes, and parentheses.
 * Accepts 10-digit Indian mobile numbers (6-9 start) or international E.164 numbers,
 * rejecting obvious dummy/sequential placeholders.
 */
export function validatePhone(raw) {
  const trimmed = clean(raw);
  if (!trimmed) {
    return { valid: true, phone: '' };
  }
  const normalized = trimmed.replace(/[\s\-()]/g, '');
  const isIndian10 = /^[6-9]\d{9}$/.test(normalized);
  const isInternational = /^\+[1-9]\d{7,14}$/.test(normalized);
  const isBareIntl = /^[1-9]\d{7,14}$/.test(normalized) && normalized.length !== 10;

  if (!isIndian10 && !isInternational && !isBareIntl) {
    return {
      valid: false,
      error: 'Enter a valid 10-digit mobile number or international E.164 phone number',
    };
  }

  const digits = normalized.startsWith('+') ? normalized.slice(1) : normalized;
  if (isDummyDigitSequence(digits)) {
    return {
      valid: false,
      error: 'Enter a real phone number',
    };
  }

  if (normalized.startsWith('+91') && normalized.length === 13) {
    const localIndian = normalized.slice(3);
    if (!/^[6-9]\d{9}$/.test(localIndian) || isDummyDigitSequence(localIndian)) {
      return {
        valid: false,
        error: 'Enter a valid 10-digit Indian mobile number',
      };
    }
  }

  return { valid: true, phone: normalized };
}

/**
 * Enforces strong password rules (min 8 chars, non-blank) for signup and resets.
 */
export function validateStrongPassword(raw) {
  const password = typeof raw === 'string' ? raw : '';
  if (password.length < 8 || !password.trim()) {
    return {
      valid: false,
      error: 'Password must be at least 8 characters',
    };
  }
  return { valid: true, password };
}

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

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, leading control whitespace)
 * and RFC-4180 quotes a CSV cell.
 */
export function sanitizeCsvCell(value) {
  if (value === undefined || value === null) return '""';
  let str = String(value).replace(/\r\n/g, '\n');
  if (/^[\t\r ]*[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

const CUSTOM_FIELD_TYPES = new Set([
  'text',
  'textarea',
  'number',
  'select',
  'checkbox',
  'url',
]);
const MAX_CUSTOM_FIELDS = 15;
const MAX_SELECT_OPTIONS = 20;

function slugifyFieldId(raw, fallbackIndex, usedIds) {
  const base = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || `field_${fallbackIndex + 1}`;
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base.slice(0, 35)}_${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * Validates organizer-defined registration form field schemas (max 15 fields).
 */
export function validateCustomFields(raw) {
  if (raw === undefined || raw === null) {
    return { valid: true, fields: [] };
  }
  if (!Array.isArray(raw)) {
    return { valid: false, error: 'Custom fields must be an array' };
  }
  if (raw.length > MAX_CUSTOM_FIELDS) {
    return {
      valid: false,
      error: `Events can have at most ${MAX_CUSTOM_FIELDS} custom registration fields`,
    };
  }

  const usedIds = new Set();
  const fields = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { valid: false, error: `Custom field #${i + 1} must be an object` };
    }

    const label = clean(item.label).replace(/\s+/g, ' ');
    if (!label || label.length > 80) {
      return {
        valid: false,
        error: `Custom field #${i + 1} must have a non-empty label (max 80 characters)`,
      };
    }

    const type = clean(item.type).toLowerCase();
    if (!CUSTOM_FIELD_TYPES.has(type)) {
      return {
        valid: false,
        error: `Custom field "${label}" has an invalid type`,
      };
    }

    if (item.required !== undefined && typeof item.required !== 'boolean') {
      return {
        valid: false,
        error: `Custom field "${label}" required flag must be a boolean`,
      };
    }
    const required = Boolean(item.required);
    const placeholder = clean(item.placeholder).slice(0, 120);

    let options = [];
    if (type === 'select') {
      if (!Array.isArray(item.options) || item.options.length === 0) {
        return {
          valid: false,
          error: `Dropdown field "${label}" must include at least one option`,
        };
      }
      if (item.options.length > MAX_SELECT_OPTIONS) {
        return {
          valid: false,
          error: `Dropdown field "${label}" can have at most ${MAX_SELECT_OPTIONS} options`,
        };
      }
      const seen = new Set();
      for (const opt of item.options) {
        if (typeof opt !== 'string') {
          return {
            valid: false,
            error: `Options for "${label}" must be strings`,
          };
        }
        const cleanedOpt = opt.trim().replace(/\s+/g, ' ');
        if (!cleanedOpt || cleanedOpt.length > 60) {
          return {
            valid: false,
            error: `Each option in "${label}" must be 1 to 60 characters`,
          };
        }
        if (!seen.has(cleanedOpt)) {
          seen.add(cleanedOpt);
          options.push(cleanedOpt);
        }
      }
    }

    const id = slugifyFieldId(clean(item.id) || label, i, usedIds);
    fields.push({ id, label, type, required, placeholder, options });
  }

  return { valid: true, fields };
}

/**
 * Validates and sanitizes student custom_responses against an event's custom_fields,
 * stripping unknown keys and enforcing per-type and max-length (500 char) constraints.
 */
export function validateCustomResponses(rawResponses, customFields = []) {
  const fields = Array.isArray(customFields) ? customFields : [];
  if (fields.length === 0) {
    return { valid: true, responses: {} };
  }
  if (
    rawResponses !== undefined &&
    rawResponses !== null &&
    (typeof rawResponses !== 'object' || Array.isArray(rawResponses))
  ) {
    return { valid: false, error: 'Custom registration answers must be an object' };
  }

  const input = rawResponses || {};
  const responses = {};

  for (const field of fields) {
    const rawVal = input[field.id];
    const hasVal = rawVal !== undefined && rawVal !== null;

    if (field.type === 'checkbox') {
      if (hasVal && typeof rawVal !== 'boolean') {
        return { valid: false, error: `"${field.label}" must be checked or unchecked` };
      }
      const checked = Boolean(rawVal);
      if (field.required && !checked) {
        return { valid: false, error: `Please check "${field.label}"` };
      }
      if (hasVal) {
        responses[field.id] = checked;
      }
      continue;
    }

    if (field.type === 'number') {
      const strVal = hasVal ? String(rawVal).trim() : '';
      if (!strVal) {
        if (field.required) {
          return { valid: false, error: `"${field.label}" is required` };
        }
        continue;
      }
      if (typeof rawVal === 'boolean' || strVal.length > 500) {
        return { valid: false, error: `Enter a valid number for "${field.label}"` };
      }
      const num = Number(strVal);
      if (!Number.isFinite(num)) {
        return { valid: false, error: `Enter a valid number for "${field.label}"` };
      }
      responses[field.id] = num;
      continue;
    }

    if (typeof rawVal === 'object' && hasVal) {
      return { valid: false, error: `Invalid answer for "${field.label}"` };
    }
    const textVal = hasVal ? String(rawVal).trim() : '';
    if (!textVal) {
      if (field.required) {
        return { valid: false, error: `"${field.label}" is required` };
      }
      continue;
    }
    if (textVal.length > 500) {
      return { valid: false, error: `"${field.label}" must be 500 characters or fewer` };
    }

    if (field.type === 'select') {
      const allowed = Array.isArray(field.options) ? field.options : [];
      if (!allowed.includes(textVal)) {
        return { valid: false, error: `Choose a valid option for "${field.label}"` };
      }
    } else if (field.type === 'url') {
      try {
        const parsedUrl = new URL(textVal);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          return { valid: false, error: `Enter an http:// or https:// URL for "${field.label}"` };
        }
      } catch {
        return { valid: false, error: `Enter a valid URL for "${field.label}"` };
      }
    }

    responses[field.id] = textVal;
  }

  return { valid: true, responses };
}

export function buildRegistrationsCsv(rows, customFields = []) {
  const fields = Array.isArray(customFields) ? customFields : [];
  const headers = [
    'Registration ID',
    'Student Name',
    'ID Card Name',
    'Student College',
    'College ID Number',
    'Email',
    'Phone',
    'Status',
    'Verification',
    'Review Method',
    'Reject Reason',
    'Amount (INR)',
    'Ticket Code',
    'Checked In',
    'Created At',
    ...fields.map((f) => f.label),
  ];

  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const r of rows) {
    let custom = r.custom_responses;
    if (typeof custom === 'string') {
      try {
        custom = JSON.parse(custom);
      } catch {
        custom = {};
      }
    }
    const customObj =
      custom && typeof custom === 'object' && !Array.isArray(custom) ? custom : {};

    const customCells = fields.map((f) => {
      const val = customObj[f.id];
      if (val === undefined || val === null) return '';
      if (typeof val === 'boolean') return val ? 'Yes' : 'No';
      return val;
    });

    const row = [
      r.id,
      r.student_name || r.attendee_name || '',
      r.id_card_name || '',
      r.student_college || '',
      r.college_id_number || '',
      r.attendee_email || '',
      r.attendee_phone || '',
      r.status || '',
      r.verification || '',
      r.review_method || '',
      r.reject_reason || '',
      Number(r.amount ?? 0),
      r.ticket_code || '',
      Number(r.checked_in ?? 0) === 1 ? 'Yes' : 'No',
      r.created_at || '',
      ...customCells,
    ];
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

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

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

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

export const CUSTOM_FIELD_TYPE_OPTIONS = [
  { value: 'text', label: 'Short text' },
  { value: 'textarea', label: 'Long text' },
  { value: 'number', label: 'Number' },
  { value: 'select', label: 'Dropdown select' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'url', label: 'Link / URL' },
];

export function parseCustomFieldOptions(optionsInput) {
  const rawList = Array.isArray(optionsInput)
    ? optionsInput
    : String(optionsInput || '').split(',');
  const seen = new Set();
  const options = [];
  for (const entry of rawList) {
    const cleaned = String(entry || '').trim().replace(/\s+/g, ' ');
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      options.push(cleaned);
    }
  }
  return options;
}

export function validateCustomFieldsInput(fields = []) {
  if (!Array.isArray(fields)) {
    return { valid: false, error: 'Custom fields must be a list.' };
  }
  if (fields.length > 15) {
    return { valid: false, error: 'You can add up to 15 custom registration fields.' };
  }

  const normalized = [];
  for (let i = 0; i < fields.length; i += 1) {
    const f = fields[i] || {};
    const label = String(f.label || '').trim().replace(/\s+/g, ' ');
    if (!label || label.length > 80) {
      return {
        valid: false,
        error: `Custom field #${i + 1} needs a label (max 80 characters).`,
      };
    }
    const type = String(f.type || 'text').trim().toLowerCase();
    const options =
      type === 'select'
        ? parseCustomFieldOptions(f.optionsText !== undefined ? f.optionsText : f.options)
        : [];
    if (type === 'select') {
      if (options.length === 0 || options.length > 20 || options.some((o) => o.length > 60)) {
        return {
          valid: false,
          error: `Dropdown "${label}" needs 1 to 20 options (max 60 characters each).`,
        };
      }
    }
    normalized.push({
      ...(f.id ? { id: String(f.id) } : {}),
      label,
      type,
      required: Boolean(f.required),
      placeholder: String(f.placeholder || '').trim().slice(0, 120),
      options,
    });
  }

  return { valid: true, fields: normalized };
}

export function validateCustomResponsesInput(responses = {}, customFields = []) {
  const fields = Array.isArray(customFields) ? customFields : [];
  if (fields.length === 0) {
    return { valid: true, responses: {} };
  }

  const cleaned = {};
  for (const field of fields) {
    const raw = responses[field.id];
    if (field.type === 'checkbox') {
      const checked = Boolean(raw);
      if (field.required && !checked) {
        return { valid: false, error: `Please check "${field.label}".` };
      }
      if (raw !== undefined) cleaned[field.id] = checked;
      continue;
    }

    if (field.type === 'number') {
      const str = raw !== undefined && raw !== null ? String(raw).trim() : '';
      if (!str) {
        if (field.required) return { valid: false, error: `"${field.label}" is required.` };
        continue;
      }
      const num = Number(str);
      if (!Number.isFinite(num) || str.length > 500) {
        return { valid: false, error: `Enter a valid number for "${field.label}".` };
      }
      cleaned[field.id] = num;
      continue;
    }

    const str = raw !== undefined && raw !== null ? String(raw).trim() : '';
    if (!str) {
      if (field.required) return { valid: false, error: `"${field.label}" is required.` };
      continue;
    }
    if (str.length > 500) {
      return { valid: false, error: `"${field.label}" must be 500 characters or fewer.` };
    }
    if (field.type === 'select' && !(field.options || []).includes(str)) {
      return { valid: false, error: `Choose a valid option for "${field.label}".` };
    }
    if (field.type === 'url') {
      try {
        const parsed = new URL(str);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return {
            valid: false,
            error: `Enter an http:// or https:// URL for "${field.label}".`,
          };
        }
      } catch {
        return { valid: false, error: `Enter a valid URL for "${field.label}".` };
      }
    }
    cleaned[field.id] = str;
  }

  return { valid: true, responses: cleaned };
}

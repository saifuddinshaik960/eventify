import { CUSTOM_FIELD_TYPE_OPTIONS } from '../lib/validation.js';

export function toBuilderFields(fields = []) {
  if (!Array.isArray(fields)) return [];
  return fields.map((f) => ({
    id: f.id || '',
    label: f.label || '',
    type: f.type || 'text',
    required: Boolean(f.required),
    placeholder: f.placeholder || '',
    optionsText: Array.isArray(f.options) ? f.options.join(', ') : f.optionsText || '',
  }));
}

export function CustomFieldsBuilder({
  fields = [],
  onChange,
  idPrefix = 'cf',
}) {
  const list = Array.isArray(fields) ? fields : [];

  const updateAt = (index, patch) => {
    onChange(list.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const addField = () => {
    if (list.length >= 15) return;
    onChange([
      ...list,
      {
        id: '',
        label: '',
        type: 'text',
        required: false,
        placeholder: '',
        optionsText: '',
      },
    ]);
  };

  const removeAt = (index) => {
    onChange(list.filter((_, i) => i !== index));
  };

  const move = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const copy = [...list];
    const [picked] = copy.splice(index, 1);
    copy.splice(target, 0, picked);
    onChange(copy);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-label-md text-ink">
            Custom Registration Fields ({list.length}/15)
          </span>
          <p className="text-caption text-body-light m-0">
            Collect extra answers like team name, GitHub link, or T-shirt size during verification.
          </p>
        </div>
        <button
          type="button"
          onClick={addField}
          disabled={list.length >= 15}
          className="btn-outline"
        >
          Add custom field
        </button>
      </div>

      {list.length > 0 && (
        <div className="flex flex-col gap-3">
          {list.map((field, idx) => (
            <div
              key={`${idPrefix}-${idx}-${field.id || 'new'}`}
              className="rounded-md border border-outline-variant bg-surface-container p-4 flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-caption font-semibold text-ink">
                  Field {idx + 1}
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => move(idx, -1)}
                    aria-label={`Move field ${idx + 1} up`}
                    className="btn-outline"
                  >
                    Up
                  </button>
                  <button
                    type="button"
                    disabled={idx === list.length - 1}
                    onClick={() => move(idx, 1)}
                    aria-label={`Move field ${idx + 1} down`}
                    className="btn-outline"
                  >
                    Down
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAt(idx)}
                    aria-label={`Remove field ${idx + 1}`}
                    className="btn-outline"
                  >
                    Remove
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${idPrefix}-label-${idx}`} className="text-label-md text-ink">
                    Label
                  </label>
                  <input
                    id={`${idPrefix}-label-${idx}`}
                    required
                    maxLength={80}
                    value={field.label}
                    onChange={(e) => updateAt(idx, { label: e.target.value })}
                    placeholder="e.g. GitHub profile or Team name"
                    className="input-field"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={`${idPrefix}-type-${idx}`} className="text-label-md text-ink">
                    Field type
                  </label>
                  <select
                    id={`${idPrefix}-type-${idx}`}
                    value={field.type}
                    onChange={(e) => updateAt(idx, { type: e.target.value })}
                    className="input-field"
                  >
                    {CUSTOM_FIELD_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {field.type === 'select' ? (
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${idPrefix}-opts-${idx}`} className="text-label-md text-ink">
                    Dropdown options (comma-separated)
                  </label>
                  <input
                    id={`${idPrefix}-opts-${idx}`}
                    required
                    value={field.optionsText || ''}
                    onChange={(e) => updateAt(idx, { optionsText: e.target.value })}
                    placeholder="e.g. S, M, L, XL"
                    className="input-field"
                  />
                </div>
              ) : (
                field.type !== 'checkbox' && (
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${idPrefix}-ph-${idx}`} className="text-label-md text-ink">
                      Placeholder (optional)
                    </label>
                    <input
                      id={`${idPrefix}-ph-${idx}`}
                      maxLength={120}
                      value={field.placeholder || ''}
                      onChange={(e) => updateAt(idx, { placeholder: e.target.value })}
                      placeholder="Helper hint inside the input"
                      className="input-field"
                    />
                  </div>
                )
              )}

              <label htmlFor={`${idPrefix}-req-${idx}`} className="flex items-center gap-2 cursor-pointer self-start">
                <input
                  id={`${idPrefix}-req-${idx}`}
                  type="checkbox"
                  checked={Boolean(field.required)}
                  onChange={(e) => updateAt(idx, { required: e.target.checked })}
                  className="h-4 w-4"
                />
                <span className="text-label-md text-ink">Required field</span>
              </label>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

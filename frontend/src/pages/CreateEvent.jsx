import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { shrinkImageToJpeg } from '../lib/imageResize.js';
import { EVENT_CATEGORIES, normalizeCategory } from '../lib/format.js';
import { validateCustomFieldsInput } from '../lib/validation.js';
import { CustomFieldsBuilder } from '../components/CustomFieldsBuilder.jsx';

export default function CreateEvent() {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: '',
    description: '',
    category: '',
    venue: '',
    starts_at: '',
    ends_at: '',
    price: '0',
    capacity: '100',
  });
  const [coverImage, setCoverImage] = useState('');
  const [customFields, setCustomFields] = useState([]);
  const [createdEventId, setCreatedEventId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handleCoverPick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const resized = await shrinkImageToJpeg(file, 1280, 0.8);
      setCoverImage(resized);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const startsMs = Date.parse(form.starts_at);
    const endsMs = Date.parse(form.ends_at);
    if (!Number.isFinite(startsMs) || !Number.isFinite(endsMs)) {
      setError('Start and end time are required');
      return;
    }
    if (endsMs <= startsMs) {
      setError('End time must be after start time');
      return;
    }

    const priceNum = Number(form.price);
    const capNum = Number(form.capacity);
    if (!Number.isInteger(priceNum) || priceNum < 0) {
      setError('Price must be a whole number of rupees (0 for free)');
      return;
    }
    if (!Number.isInteger(capNum) || capNum < 1) {
      setError('Capacity must be at least 1');
      return;
    }

    const cfCheck = validateCustomFieldsInput(customFields);
    if (!cfCheck.valid) {
      setError(cfCheck.error);
      return;
    }

    setBusy(true);
    try {
      let targetEventId = createdEventId;
      if (!targetEventId) {
        const created = await api('/events', {
          method: 'POST',
          body: {
            name: form.name,
            description: form.description,
            category: normalizeCategory(form.category),
            venue: form.venue,
            price: priceNum,
            capacity: capNum,
            starts_at: new Date(startsMs).toISOString(),
            ends_at: new Date(endsMs).toISOString(),
            custom_fields: cfCheck.fields,
            ...(coverImage ? { cover_image: coverImage } : {}),
          },
        });
        targetEventId = created?.event?.id || null;
        if (targetEventId && !created?.event?.cover_image && coverImage) {
          setCreatedEventId(targetEventId);
        }
      } else if (coverImage) {
        await api(`/events/${targetEventId}/cover`, {
          method: 'POST',
          body: { cover_image: coverImage },
        });
      }

      navigate('/organizer');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col gap-6">
      <Link to="/organizer" className="text-label-md text-ink underline self-start">
        Back to dashboard
      </Link>

      <div className="max-w-3xl card-surface p-5 sm:p-8 flex flex-col gap-6">
        <div className="flex flex-col gap-1 border-b border-outline-variant pb-4">
          <h1 className="text-section-heading text-ink m-0">Create event</h1>
          <p className="text-caption text-body-light m-0">
            Publish your campus event with exact seat capacity, pricing, and an optional 16:9 cover banner.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-6">
          <section aria-label="Event basics" className="flex flex-col gap-4">
            <h2 className="text-label-md uppercase tracking-wide text-body-light m-0">
              1. Event basics
            </h2>
            <div className="flex flex-col gap-1">
              <label htmlFor="ev-name" className="text-label-md text-ink">
                Event Name
              </label>
              <input
                id="ev-name"
                required
                value={form.name}
                onChange={update('name')}
                placeholder="Event Name"
                className="input-field"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="ev-desc" className="text-label-md text-ink">
                Description
              </label>
              <textarea
                id="ev-desc"
                rows={3}
                value={form.description}
                onChange={update('description')}
                placeholder="Event description"
                className="input-field"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <label htmlFor="ev-category" className="text-label-md text-ink">
                  Category
                </label>
                <input
                  id="ev-category"
                  list="ev-category-options"
                  value={form.category}
                  onChange={update('category')}
                  placeholder="Category"
                  className="input-field"
                />
                <datalist id="ev-category-options">
                  {EVENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="ev-venue" className="text-label-md text-ink">
                  Venue
                </label>
                <input
                  id="ev-venue"
                  required
                  value={form.venue}
                  onChange={update('venue')}
                  placeholder="Venue"
                  className="input-field"
                />
              </div>
            </div>
          </section>

          <section aria-label="Schedule and tickets" className="flex flex-col gap-4 pt-5 border-t border-outline-variant">
            <h2 className="text-label-md uppercase tracking-wide text-body-light m-0">
              2. Schedule & tickets
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <label htmlFor="ev-starts" className="text-label-md text-ink">
                  Starts
                </label>
                <input
                  id="ev-starts"
                  type="datetime-local"
                  required
                  value={form.starts_at}
                  onChange={update('starts_at')}
                  className="input-field"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="ev-ends" className="text-label-md text-ink">
                  Ends
                </label>
                <input
                  id="ev-ends"
                  type="datetime-local"
                  required
                  value={form.ends_at}
                  onChange={update('ends_at')}
                  className="input-field"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <label htmlFor="ev-price" className="text-label-md text-ink">
                  ₹ Price (0 for Free)
                </label>
                <input
                  id="ev-price"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  required
                  value={form.price}
                  onChange={update('price')}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder="₹ Price"
                  className="input-field"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="ev-capacity" className="text-label-md text-ink">
                  Seats
                </label>
                <input
                  id="ev-capacity"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  required
                  value={form.capacity}
                  onChange={update('capacity')}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder="Seats"
                  className="input-field"
                />
              </div>
            </div>
          </section>

          <section aria-label="Event banner" className="flex flex-col gap-3 pt-5 border-t border-outline-variant">
            <h2 className="text-label-md uppercase tracking-wide text-body-light m-0">
              3. Cover banner
            </h2>
            <div className="flex flex-col gap-2">
              <label htmlFor="ev-cover" className="text-label-md text-ink">
                Cover photo (optional)
              </label>
              <input
                id="ev-cover"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleCoverPick}
                className="input-field"
              />
              {coverImage ? (
                <div className="flex flex-col gap-2 items-start pt-1">
                  <img
                    src={coverImage}
                    alt="Preview of event cover photo"
                    className="max-w-md w-full aspect-video object-cover rounded-md border border-outline-variant"
                  />
                  <button
                    type="button"
                    onClick={() => setCoverImage('')}
                    className="btn-outline"
                  >
                    Remove cover
                  </button>
                </div>
              ) : (
                <p className="text-caption text-body-light m-0">
                  JPEG, PNG, or WebP recommended in 16:9 ratio. Events without a photo show a clean gradient placeholder.
                </p>
              )}
            </div>
          </section>

          <section aria-label="Custom registration fields" className="flex flex-col gap-3 pt-5 border-t border-outline-variant">
            <h2 className="text-label-md uppercase tracking-wide text-body-light m-0">
              4. Registration questions (optional)
            </h2>
            <CustomFieldsBuilder
              fields={customFields}
              onChange={setCustomFields}
              idPrefix="ev-cf"
            />
          </section>

          {error && (
            <div role="alert" className="rounded-md border border-error bg-error-tint px-4 py-3 text-label-md text-error">
              {error}
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy} className="btn-primary w-full sm:w-auto">
              {busy ? 'Publishing…' : 'Publish event'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

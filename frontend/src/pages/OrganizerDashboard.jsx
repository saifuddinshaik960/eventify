import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { EVENT_CATEGORIES, formatDateTime, formatInr } from '../lib/format.js';
import { validateCustomFieldsInput } from '../lib/validation.js';
import { usePollingFetch } from '../lib/usePollingFetch.js';
import { useAuth } from '../context/AuthContext.jsx';
import { CustomFieldsBuilder, toBuilderFields } from '../components/CustomFieldsBuilder.jsx';
import { EventCover } from '../components/EventCover.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../components/StatePanels.jsx';

function toLocalDateInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function OrganizerDashboard() {
  const { user } = useAuth();
  const {
    data,
    loading,
    error,
    reload,
  } = usePollingFetch('/organizer/events', { intervalMs: 8000, initialValue: { events: [] } });
  const events = data?.events || [];

  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [confirmCancelId, setConfirmCancelId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState('');

  const ticketsSold = events.reduce((sum, ev) => sum + (ev.registered || 0), 0);
  const collected = events.reduce((sum, ev) => sum + (ev.revenue || 0), 0);
  const awaitingReview = events.reduce((sum, ev) => sum + (ev.to_review || 0), 0);
  const autoApproved = events.reduce((sum, ev) => sum + (ev.auto_approved || 0), 0);

  const startEdit = (ev) => {
    setActionError('');
    setActionMsg('');
    setConfirmCancelId(null);
    setEditingId(ev.id);
    setEditForm({
      name: ev.name || '',
      description: ev.description || '',
      category: ev.category || '',
      venue: ev.venue || '',
      starts_at: toLocalDateInput(ev.starts_at),
      ends_at: toLocalDateInput(ev.ends_at),
      price: String(ev.price ?? 0),
      capacity: String(ev.capacity ?? 100),
      custom_fields: toBuilderFields(ev.custom_fields),
    });
  };

  const handleSaveEdit = async (e, evId) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    const startsMs = Date.parse(editForm.starts_at);
    const endsMs = Date.parse(editForm.ends_at);
    if (!Number.isFinite(startsMs) || !Number.isFinite(endsMs)) {
      setActionError('Start and end time are required.');
      return;
    }
    if (endsMs <= startsMs) {
      setActionError('End time must be after start time.');
      return;
    }
    const priceNum = Number(editForm.price);
    const capNum = Number(editForm.capacity);
    if (!Number.isInteger(priceNum) || priceNum < 0) {
      setActionError('Price must be a whole number of rupees (0 for free).');
      return;
    }
    if (!Number.isInteger(capNum) || capNum < 1) {
      setActionError('Capacity must be at least 1.');
      return;
    }

    const cfCheck = validateCustomFieldsInput(editForm.custom_fields || []);
    if (!cfCheck.valid) {
      setActionError(cfCheck.error);
      return;
    }

    setBusyId(evId);
    try {
      await api(`/events/${evId}`, {
        method: 'PATCH',
        body: {
          name: editForm.name,
          description: editForm.description,
          category: editForm.category,
          venue: editForm.venue,
          starts_at: new Date(startsMs).toISOString(),
          ends_at: new Date(endsMs).toISOString(),
          price: priceNum,
          capacity: capNum,
          custom_fields: cfCheck.fields,
        },
      });
      setEditingId(null);
      setEditForm(null);
      setActionMsg('Event details updated.');
      reload(true);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelEvent = async (evId) => {
    setActionError('');
    setActionMsg('');
    setBusyId(evId);
    try {
      await api(`/events/${evId}/cancel`, { method: 'POST' });
      setConfirmCancelId(null);
      setEditingId(null);
      setActionMsg('Event cancelled.');
      reload(true);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-page-title text-ink m-0">
            {user?.college_name || 'College Name'}
          </h1>
          <p className="text-body-lg text-body-light m-0">
            {[user?.college_city, user?.college_state].filter(Boolean).join(', ')}
            {user?.college_website ? ` · ${user.college_website}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-3 w-full sm:w-auto">
          <Link to="/organizer/checkin" className="btn-outline flex-1 sm:flex-initial no-underline">
            Gate check-in
          </Link>
          <Link to="/organizer/events/new" className="btn-primary flex-1 sm:flex-initial no-underline">
            Create event
          </Link>
        </div>
      </div>

      <section
        aria-label="College statistics"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4"
      >
        <div className="card-surface p-4 sm:p-5 min-w-0">
          <span className="text-caption text-body-light">Events</span>
          <div className="font-display tabular-nums text-section-heading text-ink">{events.length}</div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0">
          <span className="text-caption text-body-light">Tickets sold</span>
          <div className="font-display tabular-nums text-section-heading text-ink">{ticketsSold}</div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0 col-span-2 sm:col-span-1">
          <span className="text-caption text-body-light">Collected</span>
          <div className="font-display tabular-nums text-section-heading text-ink break-words">
            {collected === 0 ? '₹0' : formatInr(collected)}
          </div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0">
          <span className="text-caption text-body-light">Awaiting review</span>
          <div className="font-display tabular-nums text-section-heading text-ink">{awaitingReview}</div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0">
          <span className="text-caption text-body-light">Auto-approved</span>
          <div className="font-display tabular-nums text-section-heading text-ink">{autoApproved}</div>
        </div>
      </section>

      {actionMsg && (
        <p
          role="status"
          aria-live="polite"
          className="rounded-md bg-success-tint text-on-success-tint px-4 py-2 text-label-md m-0 self-start"
        >
          {actionMsg}
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-label-md text-error m-0">
          {actionError}
        </p>
      )}

      {loading && <LoadingState label="Loading organizer events…" variant="list" />}
      {!loading && error && <ErrorState message={error} onRetry={() => reload(false)} />}
      {!loading && !error && events.length === 0 && (
        <EmptyState
          title="No events published yet"
          description="Create your first campus event to start accepting student verifications."
          action={
            <Link to="/organizer/events/new" className="btn-outline">
              Create event
            </Link>
          }
        />
      )}

      {!loading && !error && events.length > 0 && (
        <div className="flex flex-col gap-4">
          {events.map((ev) => {
            const pct = ev.capacity > 0
              ? Math.min(100, Math.round(((ev.registered || 0) / ev.capacity) * 100))
              : 0;
            const isCancelled = ev.status === 'Cancelled' || ev.cancelled;
            const isEditing = editingId === ev.id && editForm;
            return (
              <article
                key={ev.id}
                className="group card-surface overflow-hidden flex flex-col"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-0">
                  <div className="w-full md:w-72 md:pl-5 md:py-4 shrink-0">
                    <EventCover
                      src={ev.cover_image}
                      alt={`${ev.name} cover`}
                      flush
                      className="md:rounded-md md:border md:border-outline-variant"
                    />
                  </div>
                  <div className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 flex-1 min-w-0">
                    <div className="flex flex-col gap-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-card-title text-ink m-0">{ev.name}</h2>
                        <StatusBadge
                          label={ev.status}
                          tone={
                            isCancelled
                              ? 'error'
                              : ev.status === 'Ongoing'
                                ? 'ok'
                                : 'neutral'
                          }
                        />
                        {ev.is_demo && <StatusBadge label="Demo" tone="dark" />}
                        {ev.category && <StatusBadge label={ev.category} />}
                        {ev.to_review > 0 && (
                          <StatusBadge label={`${ev.to_review} to review`} tone="dark" />
                        )}
                      </div>
                      <p className="text-caption text-body-light m-0">
                        {formatDateTime(ev.starts_at)} · {ev.venue} · {formatInr(ev.price)}
                      </p>
                      <div className="max-w-sm flex flex-col gap-1.5 pt-1">
                        <div className="flex justify-between text-caption text-body-light">
                          <span className="tabular-nums">
                            {ev.registered}/{ev.capacity} seats sold
                          </span>
                          <span className="tabular-nums font-semibold text-ink">
                            {ev.revenue === 0 ? '₹0' : formatInr(ev.revenue)} collected
                          </span>
                        </div>
                        <div
                          role="progressbar"
                          aria-label={`Seats sold for ${ev.name}`}
                          aria-valuemin={0}
                          aria-valuemax={ev.capacity}
                          aria-valuenow={ev.registered || 0}
                          className="h-2.5 w-full rounded-full border border-ink bg-surface-container overflow-hidden"
                        >
                          <div
                            className="h-full bg-ink transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Link
                        to={`/organizer/events/${ev.id}/students`}
                        className="btn-outline whitespace-nowrap no-underline"
                      >
                        Review students
                      </Link>
                      {!isCancelled && (
                        <>
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingId(null) : startEdit(ev))}
                            className="btn-outline whitespace-nowrap"
                          >
                            {isEditing ? 'Close edit' : 'Edit'}
                          </button>
                          {confirmCancelId === ev.id ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === ev.id}
                                onClick={() => handleCancelEvent(ev.id)}
                                className="btn-secondary whitespace-nowrap"
                              >
                                {busyId === ev.id ? 'Cancelling…' : 'Confirm cancel'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmCancelId(null)}
                                className="btn-outline whitespace-nowrap"
                              >
                                Keep
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setConfirmCancelId(ev.id);
                              }}
                              className="btn-outline whitespace-nowrap"
                            >
                              Cancel event
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {isEditing && (
                  <form
                    onSubmit={(e) => handleSaveEdit(e, ev.id)}
                    className="border-t border-outline-variant bg-paper p-5 sm:p-6 flex flex-col gap-4"
                  >
                    <h3 className="text-label-md uppercase tracking-wide text-body-light m-0">
                      Edit event details
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`edit-name-${ev.id}`} className="text-label-md text-ink">
                          Event Name
                        </label>
                        <input
                          id={`edit-name-${ev.id}`}
                          required
                          value={editForm.name}
                          onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                          className="input-field"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`edit-venue-${ev.id}`} className="text-label-md text-ink">
                          Venue
                        </label>
                        <input
                          id={`edit-venue-${ev.id}`}
                          required
                          value={editForm.venue}
                          onChange={(e) => setEditForm((f) => ({ ...f, venue: e.target.value }))}
                          className="input-field"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor={`edit-desc-${ev.id}`} className="text-label-md text-ink">
                        Description
                      </label>
                      <textarea
                        id={`edit-desc-${ev.id}`}
                        rows={2}
                        value={editForm.description}
                        onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))}
                        className="input-field"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`edit-cat-${ev.id}`} className="text-label-md text-ink">
                          Category
                        </label>
                        <input
                          id={`edit-cat-${ev.id}`}
                          list={`edit-cat-opts-${ev.id}`}
                          value={editForm.category}
                          onChange={(e) => setEditForm((f) => ({ ...f, category: e.target.value }))}
                          className="input-field"
                        />
                        <datalist id={`edit-cat-opts-${ev.id}`}>
                          {EVENT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat} />
                          ))}
                        </datalist>
                      </div>
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`edit-price-${ev.id}`} className="text-label-md text-ink">
                          ₹ Price
                        </label>
                        <input
                          id={`edit-price-${ev.id}`}
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          required
                          value={editForm.price}
                          onChange={(e) => setEditForm((f) => ({ ...f, price: e.target.value }))}
                          onWheel={(e) => e.currentTarget.blur()}
                          className="input-field"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`edit-cap-${ev.id}`} className="text-label-md text-ink">
                          Seats
                        </label>
                        <input
                          id={`edit-cap-${ev.id}`}
                          type="number"
                          inputMode="numeric"
                          min="1"
                          step="1"
                          required
                          value={editForm.capacity}
                          onChange={(e) => setEditForm((f) => ({ ...f, capacity: e.target.value }))}
                          onWheel={(e) => e.currentTarget.blur()}
                          className="input-field"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`edit-starts-${ev.id}`} className="text-label-md text-ink">
                          Starts
                        </label>
                        <input
                          id={`edit-starts-${ev.id}`}
                          type="datetime-local"
                          required
                          value={editForm.starts_at}
                          onChange={(e) => setEditForm((f) => ({ ...f, starts_at: e.target.value }))}
                          className="input-field"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`edit-ends-${ev.id}`} className="text-label-md text-ink">
                          Ends
                        </label>
                        <input
                          id={`edit-ends-${ev.id}`}
                          type="datetime-local"
                          required
                          value={editForm.ends_at}
                          onChange={(e) => setEditForm((f) => ({ ...f, ends_at: e.target.value }))}
                          className="input-field"
                        />
                      </div>
                    </div>

                    <div className="pt-2 border-t border-outline-variant">
                      <CustomFieldsBuilder
                        fields={editForm.custom_fields || []}
                        onChange={(nextFields) =>
                          setEditForm((f) => ({ ...f, custom_fields: nextFields }))
                        }
                        idPrefix={`edit-cf-${ev.id}`}
                      />
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <button
                        type="submit"
                        disabled={busyId === ev.id}
                        className="btn-secondary"
                      >
                        {busyId === ev.id ? 'Saving…' : 'Save changes'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="btn-outline"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

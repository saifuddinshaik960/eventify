import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { formatDateTime, formatInr } from '../lib/format.js';
import { EventCover } from '../components/EventCover.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../components/StatePanels.jsx';

export default function EventDetail() {
  const { id } = useParams();
  const [event, setEvent] = useState(null);
  const [registration, setRegistration] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    Promise.all([
      api(`/events/${id}`),
      api('/my/registrations').catch(() => ({ registrations: [] })),
    ])
      .then(([evData, regData]) => {
        setEvent(evData.event || null);
        const match = (regData.registrations || []).find(
          (r) => String(r.event_id) === String(id)
        );
        setRegistration(match || null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(load, [id]);

  const isPast = event?.status === 'Past';
  const isFull = event ? event.seats_left <= 0 : false;
  const closed = isPast || isFull;

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col gap-6">
      <Link to="/explore" className="text-label-md text-ink underline self-start">
        Back to events
      </Link>

      {loading && <LoadingState label="Loading event details…" variant="list" />}
      {!loading && error && <ErrorState message={error} onRetry={load} />}
      {!loading && !error && !event && (
        <EmptyState title="Event not found" description="Select an active event from Explore." />
      )}

      {!loading && !error && event && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 flex flex-col gap-6">
            <article className="card-surface overflow-hidden flex flex-col">
              <EventCover src={event.cover_image} alt={`${event.name} cover`} flush />
              <div className="p-5 sm:p-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    label={event.status}
                    tone={event.status === 'Ongoing' ? 'ok' : 'neutral'}
                  />
                  {event.is_demo && <StatusBadge label="Demo" tone="dark" />}
                  {event.category && <StatusBadge label={event.category} />}
                </div>
                <h1 className="text-section-heading text-ink m-0">{event.name}</h1>
                <p className="text-body-lg text-body-light m-0">
                  {event.description || 'No description added yet.'}
                </p>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-outline-variant m-0">
                  <div>
                    <dt className="text-caption text-body-light">Starts</dt>
                    <dd className="text-label-md text-ink m-0">{formatDateTime(event.starts_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-body-light">Ends</dt>
                    <dd className="text-label-md text-ink m-0">{formatDateTime(event.ends_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-body-light">Venue</dt>
                    <dd className="text-label-md text-ink m-0">{event.venue}</dd>
                  </div>
                  {event.category && (
                    <div>
                      <dt className="text-caption text-body-light">Category</dt>
                      <dd className="text-label-md text-ink m-0">{event.category}</dd>
                    </div>
                  )}
                </dl>
                {Array.isArray(event.custom_fields) && event.custom_fields.length > 0 && (
                  <p className="text-caption text-body-light m-0 pt-2 border-t border-outline-variant">
                    Registration questions:{' '}
                    {event.custom_fields.map((f) => f.label).join(', ')}
                  </p>
                )}
              </div>
            </article>

            <section className="card-surface p-6 flex flex-col gap-1" aria-label="Host college">
              <span className="text-caption text-body-light">Hosted by</span>
              <h2 className="text-card-title text-ink m-0">{event.college_name}</h2>
              <p className="text-caption text-body-light m-0">
                {[event.college_city, event.college_state].filter(Boolean).join(', ')}
              </p>
            </section>
          </div>

          <aside className="card-surface p-5 sm:p-6 flex flex-col gap-4 lg:sticky lg:top-20">
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-section-heading text-ink">{formatInr(event.price)}</div>
              <span className="text-caption text-body-light">
                {event.seats_left > 0 ? `${event.seats_left} of ${event.capacity} left` : 'Full'}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={`Seats filled for ${event.name}`}
              aria-valuemin={0}
              aria-valuemax={event.capacity}
              aria-valuenow={Math.max(0, (event.capacity || 0) - (event.seats_left || 0))}
              className="h-2 w-full rounded-full bg-surface-container overflow-hidden"
            >
              <div
                className="h-full bg-ink transition-all"
                style={{
                  width: `${
                    event.capacity > 0
                      ? Math.min(
                          100,
                          Math.round(((event.capacity - event.seats_left) / event.capacity) * 100)
                        )
                      : 0
                  }%`,
                }}
              />
            </div>

            {registration?.status === 'confirmed' && (
              <>
                <StatusBadge label="Ticket confirmed" tone="ok" />
                <p className="text-body-lg text-ink m-0">
                  Your seat is confirmed and your QR admit card is ready.
                </p>
                <Link to={`/tickets/${registration.id}`} className="btn-primary w-full">
                  View ticket
                </Link>
              </>
            )}

            {registration?.status !== 'confirmed' && registration?.verification === 'approved' && (
              <>
                <StatusBadge label="Verified" tone="ok" />
                <p className="text-body-lg text-ink m-0">
                  You’re verified. Carry your original college ID to the event.
                </p>
                {closed ? (
                  <p className="text-caption text-error m-0">
                    {isPast ? 'This event has ended.' : 'This event is sold out.'}
                  </p>
                ) : (
                  <Link to={`/events/${event.id}/verify`} className="btn-primary w-full">
                    {event.price === 0
                      ? 'Confirm my free spot'
                      : `Pay ${formatInr(event.price)}`}
                  </Link>
                )}
              </>
            )}

            {registration?.status !== 'confirmed' && registration?.verification === 'pending' && (
              <>
                <StatusBadge label="Waiting for organizer" tone="neutral" />
                <p className="text-body-lg text-body-light m-0">
                  The organizer will take a quick look. This page updates by itself.
                </p>
                <Link to={`/events/${event.id}/verify`} className="btn-primary w-full">
                  Check verification status
                </Link>
              </>
            )}

            {registration?.verification === 'rejected' && (
              <>
                <StatusBadge label="Needs correction" tone="error" />
                <p role="alert" className="text-label-md text-error m-0">
                  Not verified: {registration.reject_reason}
                </p>
                {!closed && (
                  <Link to={`/events/${event.id}/verify`} className="btn-primary w-full">
                    Fix details & resubmit
                  </Link>
                )}
              </>
            )}

            {!registration && (
              <>
                {closed ? (
                  <p className="text-body-lg text-body-light m-0">
                    {isPast ? 'This event has ended.' : 'This event is sold out.'}
                  </p>
                ) : (
                  <Link to={`/events/${event.id}/verify`} className="btn-primary w-full">
                    Register now
                  </Link>
                )}
              </>
            )}

            <p className="text-caption text-body-light m-0">
              Verify your ID, pay, then get your QR ticket.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}

import { Link } from 'react-router-dom';
import { formatDateTime, formatInr } from '../lib/format.js';
import { usePollingFetch } from '../lib/usePollingFetch.js';
import { useAuth } from '../context/AuthContext.jsx';
import { EventCover } from '../components/EventCover.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../components/StatePanels.jsx';

export default function OrganizerDashboard() {
  const { user } = useAuth();
  const {
    data,
    loading,
    error,
    reload,
  } = usePollingFetch('/organizer/events', { intervalMs: 8000, initialValue: { events: [] } });
  const events = data?.events || [];

  const ticketsSold = events.reduce((sum, ev) => sum + (ev.registered || 0), 0);
  const collected = events.reduce((sum, ev) => sum + (ev.revenue || 0), 0);
  const awaitingReview = events.reduce((sum, ev) => sum + (ev.to_review || 0), 0);
  const autoApproved = events.reduce((sum, ev) => sum + (ev.auto_approved || 0), 0);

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
          <div className="font-display text-section-heading text-ink">{events.length}</div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0">
          <span className="text-caption text-body-light">Tickets sold</span>
          <div className="font-display text-section-heading text-ink">{ticketsSold}</div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0 col-span-2 sm:col-span-1">
          <span className="text-caption text-body-light">Collected</span>
          <div className="font-display text-section-heading text-ink break-words">
            {collected === 0 ? '₹0' : formatInr(collected)}
          </div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0">
          <span className="text-caption text-body-light">Awaiting review</span>
          <div className="font-display text-section-heading text-ink">{awaitingReview}</div>
        </div>
        <div className="card-surface p-4 sm:p-5 min-w-0">
          <span className="text-caption text-body-light">Auto-approved</span>
          <div className="font-display text-section-heading text-ink">{autoApproved}</div>
        </div>
      </section>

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
            return (
              <article
                key={ev.id}
                className="group card-surface overflow-hidden flex flex-col md:flex-row md:items-center justify-between gap-0"
              >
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
                        tone={ev.status === 'Ongoing' ? 'ok' : 'neutral'}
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
                        <span>
                          {ev.registered}/{ev.capacity} seats sold
                        </span>
                        <span>{ev.revenue === 0 ? '₹0' : formatInr(ev.revenue)} collected</span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`Seats sold for ${ev.name}`}
                        aria-valuemin={0}
                        aria-valuemax={ev.capacity}
                        aria-valuenow={ev.registered || 0}
                        className="h-2 w-full rounded-full bg-surface-container overflow-hidden"
                      >
                        <div
                          className="h-full bg-ink transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <Link
                      to={`/organizer/events/${ev.id}/students`}
                      className="btn-outline whitespace-nowrap no-underline"
                    >
                      Review students
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

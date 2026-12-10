import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { formatDateTime, formatInr } from '../lib/format.js';
import { TicketCard } from '../components/TicketCard.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../components/StatePanels.jsx';

export default function MyTickets() {
  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    api('/my/registrations')
      .then((data) => setRegistrations(data.registrations || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const tickets = registrations.filter((r) => r.status === 'confirmed');
  const otherRegistrations = registrations.filter((r) => r.status !== 'confirmed');

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-page-title text-ink m-0">My tickets</h1>
          {!loading && !error && tickets.length > 0 && (
            <span className="text-label-md text-body-light">
              {tickets.length} confirmed
            </span>
          )}
        </div>
        {registrations.length > 0 && (
          <Link to="/explore" className="btn-primary no-underline w-full sm:w-auto">
            Find an event
          </Link>
        )}
      </div>

      {loading && <LoadingState label="Loading your tickets…" variant="list" />}
      {!loading && error && <ErrorState message={error} onRetry={load} />}
      {!loading && !error && registrations.length === 0 && (
        <EmptyState
          title="No tickets yet"
          description="Verify your student ID and complete registration for an event to receive your QR ticket."
          action={
            <Link to="/explore" className="btn-primary">
              Find an event
            </Link>
          }
        />
      )}

      {!loading && !error && tickets.length > 0 && (
        <section aria-label="Confirmed tickets" className="flex flex-col gap-6">
          {tickets.map((ticket) => (
            <div key={ticket.id} className="flex flex-col gap-2 items-start">
              <TicketCard ticket={ticket} />
              <Link to={`/tickets/${ticket.id}`} className="btn-outline no-underline">
                Open admit card
              </Link>
            </div>
          ))}
        </section>
      )}

      {!loading && !error && otherRegistrations.length > 0 && (
        <section aria-label="Registrations in progress" className="flex flex-col gap-4">
          <h2 className="text-section-heading text-ink m-0">Registrations in progress</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {otherRegistrations.map((reg) => {
              const isApproved = reg.verification === 'approved';
              const isRejected = reg.verification === 'rejected';
              return (
                <article
                  key={reg.id}
                  className="card-surface p-5 flex flex-col gap-3 justify-between"
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge
                        label={
                          isApproved
                            ? 'Verified'
                            : isRejected
                              ? 'Needs correction'
                              : 'Waiting for organizer'
                        }
                        tone={isApproved ? 'ok' : isRejected ? 'error' : 'neutral'}
                      />
                      <span className="text-label-md text-ink">{formatInr(reg.amount)}</span>
                    </div>
                    <h3 className="text-card-title text-ink m-0">{reg.event_name}</h3>
                    <p className="text-caption text-body-light m-0">
                      {formatDateTime(reg.starts_at)} · {reg.venue}
                    </p>
                    {isRejected ? (
                      <p role="alert" className="text-label-md text-error m-0">
                        Not verified: {reg.reject_reason}
                      </p>
                    ) : isApproved ? (
                      <p className="text-caption text-ink m-0">
                        You’re verified. Carry your original college ID to the event.
                      </p>
                    ) : (
                      <p className="text-caption text-body-light m-0">
                        The organizer will take a quick look. This page updates by itself.
                      </p>
                    )}
                  </div>

                  <Link
                    to={`/events/${reg.event_id}/verify`}
                    className="btn-outline no-underline self-start"
                  >
                    {isRejected
                      ? 'Fix details & resubmit'
                      : isApproved
                        ? Number(reg.amount) === 0
                          ? 'Confirm my free spot'
                          : `Pay ${formatInr(reg.amount)}`
                        : 'Check verification status'}
                  </Link>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

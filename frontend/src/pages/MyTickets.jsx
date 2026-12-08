import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { TicketCard } from '../components/TicketCard.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/StatePanels.jsx';

export default function MyTickets() {
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    api('/my/registrations')
      .then((data) =>
        setTickets((data.registrations || []).filter((r) => r.status === 'confirmed'))
      )
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-page-title text-ink m-0">My tickets</h1>
          {!loading && !error && tickets.length > 0 && (
            <span className="text-label-md text-body-light">
              {tickets.length} confirmed
            </span>
          )}
        </div>
        {tickets.length > 0 && (
          <Link to="/explore" className="btn-primary no-underline w-full sm:w-auto">
            Find an event
          </Link>
        )}
      </div>

      {loading && <LoadingState label="Loading your tickets…" variant="list" />}
      {!loading && error && <ErrorState message={error} onRetry={load} />}
      {!loading && !error && tickets.length === 0 && (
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
        <div className="flex flex-col gap-6">
          {tickets.map((ticket) => (
            <div key={ticket.id} className="flex flex-col gap-2 items-start">
              <TicketCard ticket={ticket} />
              <Link to={`/tickets/${ticket.id}`} className="btn-outline no-underline">
                Open admit card
              </Link>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

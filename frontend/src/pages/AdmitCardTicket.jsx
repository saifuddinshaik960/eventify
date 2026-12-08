import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { TicketCard } from '../components/TicketCard.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/StatePanels.jsx';

export default function AdmitCardTicket() {
  const { id } = useParams();
  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    api('/my/registrations')
      .then((data) => {
        const match = (data.registrations || []).find(
          (r) => String(r.id) === String(id) && r.status === 'confirmed'
        );
        setTicket(match || null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(load, [id]);

  return (
    <div className="max-w-container mx-auto px-6 py-14 flex flex-col gap-6">
      <Link to="/tickets" className="text-label-md text-ink underline">
        Back to my tickets
      </Link>

      <h1 className="text-page-title text-ink m-0">Admit card</h1>

      {loading && <LoadingState label="Loading admit card…" />}
      {!loading && error && <ErrorState message={error} onRetry={load} />}
      {!loading && !error && !ticket && (
        <EmptyState
          title="Ticket not found"
          description="Confirmed event tickets will appear here once issued."
          action={
            <Link to="/explore" className="btn-primary">
              Find events
            </Link>
          }
        />
      )}

      {!loading && !error && ticket && <TicketCard ticket={ticket} />}
    </div>
  );
}

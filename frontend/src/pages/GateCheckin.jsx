import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { StatusBadge } from '../components/StatePanels.jsx';

export default function GateCheckin() {
  const [ticketCode, setTicketCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    setBusy(true);
    try {
      const data = await api('/organizer/checkin', {
        method: 'POST',
        body: { ticket_code: ticketCode },
      });
      setResult(data);
      setTicketCode('');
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

      <div className="max-w-md mx-auto w-full card-surface p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h1 className="text-section-heading text-ink m-0">Gate check-in</h1>
          <div
            role="note"
            className="rounded-md border border-outline-variant bg-surface-container px-4 py-3 text-label-md text-ink"
          >
            Compare with the original ID card.
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="gate-ticket-code" className="text-label-md text-ink">
              Ticket code
            </label>
            <input
              id="gate-ticket-code"
              required
              autoComplete="off"
              autoCapitalize="characters"
              value={ticketCode}
              onChange={(e) => setTicketCode(e.target.value)}
              placeholder="EVF-XXXXXXXX"
              className="input-field min-h-[56px] font-mono text-card-title uppercase tracking-wider"
            />
          </div>
          <button type="submit" disabled={busy} className="btn-primary w-full min-h-[48px]">
            {busy ? 'Checking…' : 'Check in'}
          </button>
        </form>

        {result && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-md border border-success bg-success-tint/35 p-4 flex flex-col gap-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge label="Checked in" tone="ok" />
              <code className="text-label-md font-bold text-ink">{result.ticket_code}</code>
            </div>
            <p className="text-card-title text-ink m-0">{result.attendee_name}</p>
            <p className="text-caption text-body-light m-0">{result.event_name}</p>
          </div>
        )}

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="rounded-md border border-error bg-error-tint p-4 text-error"
          >
            <p className="text-body-lg font-semibold m-0">{error}</p>
          </div>
        )}
      </div>
    </div>
  );
}

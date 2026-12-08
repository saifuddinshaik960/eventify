import { QRCodeSVG } from 'qrcode.react';
import { formatDateTime, formatInr } from '../lib/format.js';
import { StatusBadge } from './StatePanels.jsx';

export function TicketCard({ ticket }) {
  return (
    <article className="max-w-3xl grid grid-cols-1 md:grid-cols-[1fr_auto] rounded-lg overflow-hidden border border-outline-variant shadow-sm">
      <div className="bg-surface p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge label="Paid" tone="ok" />
          {ticket.checked_in === 1 && <StatusBadge label="Checked in" tone="ok" />}
        </div>

        <div>
          <p className="text-caption text-body-light m-0">
            {ticket.college_name}
            {ticket.college_city ? `, ${ticket.college_city}` : ''}
          </p>
          <h2 className="text-card-title text-ink m-0">{ticket.event_name}</h2>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 m-0">
          <div>
            <dt className="text-caption text-body-light">Attendee</dt>
            <dd className="text-label-md text-ink m-0">{ticket.attendee_name}</dd>
          </div>
          <div>
            <dt className="text-caption text-body-light">When</dt>
            <dd className="text-label-md text-ink m-0">
              {formatDateTime(ticket.starts_at)}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-body-light">Where</dt>
            <dd className="text-label-md text-ink m-0">{ticket.venue}</dd>
          </div>
          <div>
            <dt className="text-caption text-body-light">Paid</dt>
            <dd className="text-label-md text-ink m-0">
              {formatInr(ticket.amount)}
            </dd>
          </div>
        </dl>

        <p className="text-caption text-body-light m-0">
          Carry your original college ID. Entry can be refused without it.
        </p>
      </div>

      <div className="ticket-stub-notch p-6 flex flex-col items-center justify-center gap-3 min-w-[200px]">
        <div className="p-2 rounded bg-surface">
          <QRCodeSVG value={ticket.ticket_code || ''} size={136} />
        </div>
        <code className="text-label-md font-bold tracking-wider">
          {ticket.ticket_code}
        </code>
      </div>
    </article>
  );
}

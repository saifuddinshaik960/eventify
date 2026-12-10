import { QRCodeSVG } from 'qrcode.react';
import { formatDateTime, formatInr } from '../lib/format.js';
import { StatusBadge } from './StatePanels.jsx';

export function TicketCard({ ticket }) {
  return (
    <article className="max-w-3xl w-full grid grid-cols-1 md:grid-cols-[1fr_auto] rounded-md overflow-hidden border-2 border-ink shadow-zine bg-surface">
      <div className="bg-surface p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge label="Paid" tone="ok" />
            {ticket.checked_in === 1 && <StatusBadge label="Checked in" tone="ok" />}
          </div>
          <span className="font-mono text-caption font-bold uppercase tracking-wider text-body-light">
            Boarding pass
          </span>
        </div>

        <div>
          <p className="text-caption text-body-light m-0">
            {ticket.college_name}
            {ticket.college_city ? `, ${ticket.college_city}` : ''}
          </p>
          <h2 className="text-card-title text-ink m-0">{ticket.event_name}</h2>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 m-0 pt-2 border-t-2 border-dashed border-ink/30">
          <div>
            <dt className="text-caption text-body-light">Attendee</dt>
            <dd className="text-label-md text-ink m-0">{ticket.attendee_name}</dd>
          </div>
          <div>
            <dt className="text-caption text-body-light">When</dt>
            <dd className="text-label-md text-ink m-0 tabular-nums">
              {formatDateTime(ticket.starts_at)}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-body-light">Where</dt>
            <dd className="text-label-md text-ink m-0">{ticket.venue}</dd>
          </div>
          <div>
            <dt className="text-caption text-body-light">Paid</dt>
            <dd className="text-label-md text-ink m-0 font-mono tabular-nums font-bold">
              {formatInr(ticket.amount)}
            </dd>
          </div>
        </dl>

        <p className="text-caption text-body-light m-0 pt-2 border-t-2 border-ink/15">
          Carry your original college ID. Entry can be refused without it.
        </p>
      </div>

      <div className="ticket-stub-notch border-t-2 md:border-t-0 md:border-l-2 border-dashed border-ink p-6 flex flex-col items-center justify-center gap-3 min-w-[210px]">
        <div className="p-2.5 rounded-md border-2 border-ink bg-surface shadow-zine-sm">
          <QRCodeSVG value={ticket.ticket_code || ''} size={136} />
        </div>
        <code className="font-mono tabular-nums text-label-md font-bold tracking-wider px-2.5 py-1 rounded border-2 border-ink bg-paper text-ink">
          {ticket.ticket_code}
        </code>
      </div>
    </article>
  );
}

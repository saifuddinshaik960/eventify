import { Link } from 'react-router-dom';
import { formatDateTime, formatInr, normalizeCategory } from '../lib/format.js';
import { EventCover } from './EventCover.jsx';
import { StatusBadge } from './StatePanels.jsx';

export function EventCard({ event, showCollege = false }) {
  const category = normalizeCategory(event.category);
  const customFields = Array.isArray(event.custom_fields) ? event.custom_fields : [];
  const hasCapacity = Number.isFinite(Number(event.capacity)) && Number(event.capacity) > 0;
  const capacity = hasCapacity ? Number(event.capacity) : 0;
  const seatsLeft = Math.max(0, Number(event.seats_left ?? 0));
  const filledPct = hasCapacity
    ? Math.min(100, Math.max(0, Math.round(((capacity - seatsLeft) / capacity) * 100)))
    : 0;

  return (
    <Link
      to={`/events/${event.id}`}
      className="group card-surface card-interactive overflow-hidden flex flex-col no-underline"
    >
      <EventCover src={event.cover_image} alt={`${event.name} cover`} flush />
      <div className="p-5 flex-1 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              label={event.status}
              tone={event.status === 'Ongoing' ? 'ok' : 'neutral'}
            />
            {event.is_demo && <StatusBadge label="Demo" tone="dark" />}
            {category && <StatusBadge label={category} />}
          </div>
          <span className="font-mono tabular-nums text-label-md font-bold px-2.5 py-0.5 rounded-md border-2 border-ink bg-primary text-ink shrink-0">
            {formatInr(event.price)}
          </span>
        </div>

        <h3 className="text-card-title text-ink m-0">{event.name}</h3>

        {customFields.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Custom registration fields">
            {customFields.slice(0, 2).map((field) => (
              <span
                key={field.id || field.label}
                className="text-[12px] font-semibold px-2 py-0.5 rounded border border-ink bg-surface-container text-ink"
              >
                {field.label}
              </span>
            ))}
            {customFields.length > 2 && (
              <span className="text-[12px] font-semibold px-2 py-0.5 rounded border border-ink bg-surface-container text-body-light tabular-nums">
                +{customFields.length - 2} more
              </span>
            )}
          </div>
        )}

        <p className="text-caption text-body-light m-0">
          {showCollege
            ? `${event.college_name}, ${event.college_city}`
            : `${formatDateTime(event.starts_at)} · ${event.venue}`}
        </p>

        <div className="mt-auto pt-3 border-t-2 border-ink flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-caption">
            {showCollege ? (
              <span className="text-body-light truncate">{formatDateTime(event.starts_at)}</span>
            ) : (
              <span className="text-body-light">
                {hasCapacity ? `${filledPct}% filled` : 'Live seats'}
              </span>
            )}
            <span className="font-mono font-bold text-ink tabular-nums shrink-0">
              {seatsLeft > 0
                ? hasCapacity
                  ? `${seatsLeft}/${capacity} left`
                  : `${seatsLeft} left`
                : 'Full'}
            </span>
          </div>

          {hasCapacity && (
            <div
              role="progressbar"
              aria-label={`Seat occupancy for ${event.name}`}
              aria-valuemin={0}
              aria-valuemax={capacity}
              aria-valuenow={Math.max(0, capacity - seatsLeft)}
              className="h-2 w-full rounded-full border border-ink bg-surface-container overflow-hidden"
            >
              <div
                className="h-full bg-ink transition-all"
                style={{ width: `${filledPct}%` }}
              />
            </div>
          )}
        </div>
      </div>
    </Link>
  );
}

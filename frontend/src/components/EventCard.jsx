import { Link } from 'react-router-dom';
import { formatDateTime, formatInr, normalizeCategory } from '../lib/format.js';
import { EventCover } from './EventCover.jsx';
import { StatusBadge } from './StatePanels.jsx';

export function EventCard({ event, showCollege = false }) {
  const category = normalizeCategory(event.category);

  return (
    <Link
      to={`/events/${event.id}`}
      className="group card-surface card-interactive overflow-hidden flex flex-col no-underline"
    >
      <EventCover src={event.cover_image} alt={`${event.name} cover`} flush />
      <div className="p-5 flex-1 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              label={event.status}
              tone={event.status === 'Ongoing' ? 'ok' : 'neutral'}
            />
            {event.is_demo && <StatusBadge label="Demo" tone="dark" />}
            {category && <StatusBadge label={category} />}
          </div>
          <span className="text-label-md text-ink shrink-0">{formatInr(event.price)}</span>
        </div>

        <h3 className="text-card-title text-ink m-0">{event.name}</h3>

        {showCollege ? (
          <>
            <p className="text-caption text-body-light m-0">
              {event.college_name}, {event.college_city}
            </p>
            <p className="text-caption text-body-light m-0 mt-auto pt-2 border-t border-outline-variant flex items-center justify-between gap-2">
              <span>{formatDateTime(event.starts_at)}</span>
              <span className="font-semibold text-ink shrink-0">
                {event.seats_left > 0 ? `${event.seats_left} seats left` : 'Full'}
              </span>
            </p>
          </>
        ) : (
          <>
            <p className="text-caption text-body-light m-0">
              {formatDateTime(event.starts_at)} · {event.venue}
            </p>
            <p className="text-caption text-ink font-semibold m-0 mt-auto pt-2 border-t border-outline-variant">
              {event.seats_left > 0 ? `${event.seats_left} seats left` : 'Full'}
            </p>
          </>
        )}
      </div>
    </Link>
  );
}

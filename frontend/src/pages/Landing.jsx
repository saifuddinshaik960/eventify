import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { formatInr, normalizeCategory } from '../lib/format.js';
import { EventCard } from '../components/EventCard.jsx';
import { EventCover } from '../components/EventCover.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../components/StatePanels.jsx';

export default function Landing() {
  const navigate = useNavigate();
  const [heroQuery, setHeroQuery] = useState('');

  // Public events for "Happening this week"
  const [publicEvents, setPublicEvents] = useState([]);
  const [publicLoading, setPublicLoading] = useState(true);
  const [publicError, setPublicError] = useState('');

  // Try-it live search (up to 3 results, zero yellow)
  const [tryQuery, setTryQuery] = useState('');
  const [tryResults, setTryResults] = useState([]);
  const [tryLoading, setTryLoading] = useState(true);
  const [tryError, setTryError] = useState('');

  // Try-it browser-only organizer calculator (Rule R19)
  const [calcPrice, setCalcPrice] = useState('');
  const [calcSeats, setCalcSeats] = useState('');

  const loadHappening = () => {
    setPublicLoading(true);
    setPublicError('');
    api('/public/events')
      .then((data) => setPublicEvents(data.events || []))
      .catch((err) => setPublicError(err.message))
      .finally(() => setPublicLoading(false));
  };

  useEffect(loadHappening, []);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setTryLoading(true);
      setTryError('');
      api(`/public/events?q=${encodeURIComponent(tryQuery.trim())}`)
        .then((data) => {
          if (active) setTryResults((data.events || []).slice(0, 3));
        })
        .catch((err) => {
          if (active) setTryError(err.message);
        })
        .finally(() => {
          if (active) setTryLoading(false);
        });
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [tryQuery]);

  const handleHeroSearch = (e) => {
    e.preventDefault();
    const target = heroQuery.trim()
      ? `/explore?q=${encodeURIComponent(heroQuery.trim())}`
      : '/explore';
    navigate(target);
  };

  const categories = [
    ...new Map(
      publicEvents
        .map((ev) => normalizeCategory(ev.category))
        .filter(Boolean)
        .map((cat) => [cat.toLowerCase(), cat])
    ).values(),
  ].slice(0, 6);

  // Rule R19 validation & calculation
  let calcMessage = 'Enter a ticket price and seat count to estimate collection.';
  let calcIsError = false;
  if (calcPrice.trim() !== '' || calcSeats.trim() !== '') {
    const priceNum = Number(calcPrice);
    const seatsNum = Number(calcSeats);
    if (
      calcPrice.trim() === '' ||
      !Number.isInteger(priceNum) ||
      priceNum < 0
    ) {
      calcMessage = 'Enter a whole rupee price of 0 or more.';
      calcIsError = true;
    } else if (
      calcSeats.trim() === '' ||
      !Number.isInteger(seatsNum) ||
      seatsNum < 1
    ) {
      calcMessage = 'Enter a whole seat count of at least 1.';
      calcIsError = true;
    } else {
      const total = priceNum * seatsNum;
      calcMessage = `Estimated collection: ₹${total.toLocaleString('en-IN')}`;
    }
  }

  return (
    <div>
      {/* Hero dark band */}
      <section className="band-dark relative overflow-hidden py-10 sm:py-16">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-20 grid grid-cols-3 sm:grid-cols-6 gap-4 p-6 pointer-events-none"
        >
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="card-dark h-32" />
          ))}
        </div>

        <div className="relative max-w-container mx-auto px-4 sm:px-6 flex flex-col gap-5 sm:gap-6">
          <div className="max-w-3xl flex flex-col gap-3 sm:gap-4">
            <h1 className="text-page-title text-heading-dark m-0">
              Stop hunting for college events in WhatsApp groups.
            </h1>
            <p className="text-body-lg text-body-dark m-0">
              Search every college’s events in one place. Verify once, pay by UPI, walk in with a QR ticket.
            </p>
          </div>

          <form
            onSubmit={handleHeroSearch}
            className="card-surface p-5 sm:p-6 max-w-3xl flex flex-col gap-4"
          >
            <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 items-stretch sm:items-end">
              <div className="flex-1 flex flex-col gap-1.5">
                <label htmlFor="landing-search" className="text-label-md text-ink">
                  Search events
                </label>
                <input
                  id="landing-search"
                  type="search"
                  value={heroQuery}
                  onChange={(e) => setHeroQuery(e.target.value)}
                  placeholder="Search by college, city or event"
                  className="input-field"
                />
              </div>
              <button type="submit" className="btn-primary whitespace-nowrap w-full sm:w-auto">
                Find events
              </button>
            </div>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Quick filters and categories">
              <Link to="/explore?price=free" className="filter-pill no-underline">
                Free events
              </Link>
              {categories.map((cat) => (
                <Link
                  key={cat}
                  to={`/explore?q=${encodeURIComponent(cat)}`}
                  className="filter-pill no-underline"
                >
                  {cat}
                </Link>
              ))}
            </div>
          </form>
        </div>
      </section>

      {/* Try it section (zero yellow per Section 7) */}
      <section className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <h2 className="text-section-heading text-ink mb-6">Try it</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="card-surface p-5 sm:p-6 flex flex-col gap-4">
            <h3 className="text-card-title text-ink m-0">Live event search</h3>
            <div className="flex flex-col gap-1">
              <label htmlFor="try-search" className="text-label-md text-ink">
                Search by college, city or event
              </label>
              <input
                id="try-search"
                type="search"
                value={tryQuery}
                onChange={(e) => setTryQuery(e.target.value)}
                placeholder="Search by college, city or event"
                className="input-field"
              />
            </div>

            {tryLoading && <LoadingState label="Searching…" variant="compact" />}
            {!tryLoading && tryError && (
              <p role="alert" className="text-label-md text-error m-0">
                {tryError}
              </p>
            )}
            {!tryLoading && !tryError && tryResults.length === 0 && (
              <p className="text-body-lg text-body-light m-0">
                {tryQuery.trim()
                  ? 'No matching events found.'
                  : 'No public events published yet.'}
              </p>
            )}
            {!tryLoading && !tryError && tryResults.length > 0 && (
              <ul className="list-none p-0 m-0 flex flex-col gap-3">
                {tryResults.map((ev) => (
                  <li
                    key={ev.id}
                    className="group rounded-md border border-outline-variant bg-paper p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-ink transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-24 sm:w-28 shrink-0">
                        <EventCover
                          src={ev.cover_image}
                          alt={`${ev.name} cover`}
                          compact
                        />
                      </div>
                      <div className="flex flex-col gap-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-label-md text-ink font-semibold truncate">
                            {ev.name}
                          </span>
                          <StatusBadge
                            label={ev.status}
                            tone={ev.status === 'Ongoing' ? 'ok' : 'neutral'}
                          />
                          {ev.is_demo && <StatusBadge label="Demo" tone="dark" />}
                        </div>
                        <span className="text-caption text-body-light">
                          {ev.college_name}, {ev.college_city} · {formatInr(ev.price)} ·{' '}
                          {ev.seats_left} seats left
                        </span>
                      </div>
                    </div>
                    <Link to={`/events/${ev.id}`} className="btn-outline no-underline whitespace-nowrap shrink-0">
                      View event
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card-surface p-5 sm:p-6 flex flex-col gap-4">
            <h3 className="text-card-title text-ink m-0">Organizer estimate calculator</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-2">
                <label htmlFor="calc-price" className="text-label-md text-ink">
                  ₹ Price
                </label>
                <input
                  id="calc-price"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  value={calcPrice}
                  onChange={(e) => setCalcPrice(e.target.value)}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder="₹ Price"
                  className="input-field"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="calc-seats" className="text-label-md text-ink">
                  Seats
                </label>
                <input
                  id="calc-seats"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={calcSeats}
                  onChange={(e) => setCalcSeats(e.target.value)}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder="Seats"
                  className="input-field"
                />
              </div>
            </div>
            <div
              role="status"
              aria-live="polite"
              className={`rounded-md border border-outline-variant bg-paper px-4 py-3 text-body-lg m-0 mt-auto ${
                calcIsError ? 'text-error font-semibold' : 'text-ink'
              }`}
            >
              {calcMessage}
            </div>
          </div>
        </div>
      </section>

      {/* Happening this week */}
      <section className="max-w-container mx-auto px-4 sm:px-6 pb-12 sm:pb-14">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-6">
          <h2 className="text-section-heading text-ink m-0">Happening this week</h2>
          {!publicLoading && !publicError && publicEvents.length > 0 && (
            <Link to="/explore" className="text-label-md text-ink underline">
              Browse all events
            </Link>
          )}
        </div>
        {publicLoading && <LoadingState label="Loading events…" variant="cards" />}
        {!publicLoading && publicError && (
          <ErrorState message={publicError} onRetry={loadHappening} />
        )}
        {!publicLoading && !publicError && publicEvents.length === 0 && (
          <EmptyState
            title="No upcoming events yet"
            description="Published college events will appear here automatically."
          />
        )}
        {!publicLoading && !publicError && publicEvents.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {publicEvents.slice(0, 6).map((ev) => (
              <EventCard key={ev.id} event={ev} showCollege />
            ))}
          </div>
        )}
      </section>

      {/* How it works */}
      <section className="max-w-container mx-auto px-4 sm:px-6 pb-12 sm:pb-14">
        <h2 className="text-section-heading text-ink mb-6">How it works</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            'Verify your student ID',
            'Pay securely',
            'Show your QR ticket',
          ].map((step, index) => (
            <div key={step} className="card-surface p-6 flex flex-col gap-2">
              <span className="text-label-md text-body-light">Step {index + 1}</span>
              <h3 className="text-card-title text-ink m-0">{step}</h3>
            </div>
          ))}
        </div>
      </section>

      {/* Organizer band (outlined button, never yellow) */}
      <section className="band-dark py-12 sm:py-14">
        <div className="max-w-container mx-auto px-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="max-w-2xl flex flex-col gap-3">
            <h2 className="text-section-heading text-heading-dark m-0">
              Still counting UPI screenshots and Google Form rows?
            </h2>
            <p className="text-body-lg text-body-dark m-0">
              Collect payments, check student IDs and manage entry in one dashboard.
            </p>
          </div>
          <Link to="/login" className="btn-outline-dark whitespace-nowrap no-underline">
            Register your college
          </Link>
        </div>
      </section>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { normalizeCategory } from '../lib/format.js';
import { EventCard } from '../components/EventCard.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/StatePanels.jsx';

export default function Explore() {
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get('q') || '');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priceFilter, setPriceFilter] = useState(
    params.get('price') === 'free' ? 'free' : params.get('price') === 'paid' ? 'paid' : 'all'
  );
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState('');

  const hasLoadedRef = useRef(false);
  const abortRef = useRef(null);
  const debounceRef = useRef(null);
  const lastFetchedQueryRef = useRef(null);

  const loadEvents = useCallback((searchText) => {
    const trimmed = searchText.trim();
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    lastFetchedQueryRef.current = trimmed;

    if (hasLoadedRef.current) {
      setIsSearching(true);
    } else {
      setLoading(true);
    }
    setError('');

    api(`/events?q=${encodeURIComponent(trimmed)}`, { signal: ctrl.signal })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        hasLoadedRef.current = true;
        setEvents(data.events || []);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted && err.name !== 'AbortError') {
          setError(err.message);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) {
          setLoading(false);
          setIsSearching(false);
        }
      });
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!hasLoadedRef.current && lastFetchedQueryRef.current === null) {
      loadEvents(trimmed);
      return () => {
        abortRef.current?.abort();
      };
    }

    if (lastFetchedQueryRef.current === trimmed) {
      return undefined;
    }

    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => loadEvents(trimmed), 200);
    return () => {
      clearTimeout(debounceRef.current);
    };
  }, [query, loadEvents]);

  useEffect(() => () => {
    clearTimeout(debounceRef.current);
    abortRef.current?.abort();
  }, []);

  const categories = [...new Map(
    events
      .map((ev) => normalizeCategory(ev.category))
      .filter(Boolean)
      .map((cat) => [cat.toLowerCase(), cat])
  ).values()];

  const filtered = events.filter((ev) => {
    if (statusFilter === 'ongoing' && ev.status !== 'Ongoing') return false;
    if (statusFilter === 'upcoming' && ev.status !== 'Upcoming') return false;
    if (priceFilter === 'free' && ev.price !== 0) return false;
    if (priceFilter === 'paid' && ev.price <= 0) return false;
    if (
      categoryFilter !== 'all' &&
      normalizeCategory(ev.category).toLowerCase() !== categoryFilter.toLowerCase()
    ) {
      return false;
    }
    return true;
  });

  const groupedByCollege = filtered.reduce((acc, ev) => {
    const key = String(ev.college_id);
    if (!acc[key]) {
      acc[key] = {
        name: ev.college_name,
        city: ev.college_city,
        items: [],
      };
    }
    acc[key].items.push(ev);
    return acc;
  }, {});

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = query.trim();
    clearTimeout(debounceRef.current);
    setParams(trimmed ? { q: trimmed } : {});
    if (lastFetchedQueryRef.current !== trimmed) {
      loadEvents(trimmed);
    }
  };

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col gap-6">
      <div className="card-surface p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-page-title text-ink m-0">Explore events</h1>
          {!loading && !error && (
            <span className="text-label-md text-body-light" aria-live="polite">
              {isSearching
                ? 'Updating results…'
                : `${filtered.length} ${filtered.length === 1 ? 'event' : 'events'}`}
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-4 items-stretch sm:items-end">
          <div className="flex-1 flex flex-col gap-2">
            <label htmlFor="explore-search" className="text-label-md text-ink">
              Search events
            </label>
            <input
              id="explore-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by college, city or event"
              className="input-field"
            />
          </div>
          <button type="submit" className="btn-primary whitespace-nowrap">
            Find events
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter events">
          {[
            ['all', 'All'],
            ['ongoing', 'Ongoing'],
            ['upcoming', 'Upcoming'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={statusFilter === key}
              onClick={() => setStatusFilter(key)}
              className={`filter-pill ${statusFilter === key ? 'filter-pill-active' : ''}`}
            >
              {label}
            </button>
          ))}

          {[
            ['all', 'Any price'],
            ['free', 'Free'],
            ['paid', 'Paid'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={priceFilter === key}
              onClick={() => setPriceFilter(key)}
              className={`filter-pill ${priceFilter === key ? 'filter-pill-active' : ''}`}
            >
              {label}
            </button>
          ))}

          {categories.map((cat) => {
            const active = categoryFilter.toLowerCase() === cat.toLowerCase();
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryFilter((prev) => (prev.toLowerCase() === cat.toLowerCase() ? 'all' : cat))}
                className={`filter-pill ${active ? 'filter-pill-active' : ''}`}
              >
                {cat}
              </button>
            );
          })}

          {(statusFilter !== 'all' || priceFilter !== 'all' || categoryFilter !== 'all' || query.trim() !== '') && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setStatusFilter('all');
                setPriceFilter('all');
                setCategoryFilter('all');
                setParams({});
              }}
              className="filter-pill underline"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {loading && <LoadingState label="Loading events…" />}
      {!loading && error && <ErrorState message={error} onRetry={() => loadEvents(query)} />}
      {!loading && !error && filtered.length === 0 && (
        <EmptyState
          title="No matching events"
          description={
            query.trim()
              ? 'Try clearing your search or filters to see all active college events.'
              : 'No ongoing or upcoming events are published yet.'
          }
        />
      )}

      {!loading &&
        !error &&
        Object.entries(groupedByCollege).map(([collegeId, group]) => (
          <section key={collegeId} className="flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-outline-variant pb-2">
              <h2 className="text-section-heading text-ink m-0">
                {group.name}{' '}
                <span className="text-body-lg font-normal text-body-light">
                  {group.city}
                </span>
              </h2>
              <span className="text-caption text-body-light">
                {group.items.length} {group.items.length === 1 ? 'event' : 'events'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {group.items.map((ev) => (
                <EventCard key={ev.id} event={ev} />
              ))}
            </div>
          </section>
        ))}
    </div>
  );
}

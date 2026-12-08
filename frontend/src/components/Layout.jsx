import { useEffect } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { APP_NAME } from '../config.js';
import { useAuth } from '../context/AuthContext.jsx';

export function Layout({ children, liveAnnouncement = '' }) {
  const { user, logout } = useAuth();

  useEffect(() => {
    document.title = APP_NAME;
  }, []);

  const navLinkClass = ({ isActive }) =>
    `text-nav-btn py-1.5 border-b-2 transition-colors whitespace-nowrap ${
      isActive
        ? 'text-heading-dark border-highlighter'
        : 'text-body-dark border-transparent hover:text-heading-dark'
    }`;

  return (
    <div className="min-h-screen flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 btn-secondary"
      >
        Skip to main content
      </a>
      <header className="band-dark sticky top-0 z-30 border-b border-outline-dark">
        <div className="max-w-container mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <Link
            to="/"
            className="font-display text-card-title text-heading-dark no-underline tracking-tight inline-flex items-center gap-2"
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-full bg-highlighter shrink-0"
            />
            <span>{APP_NAME}</span>
          </Link>

          <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-4 sm:gap-6">
            {!user && (
              <>
                <NavLink to="/" end className={navLinkClass}>
                  Home
                </NavLink>
                <NavLink to="/login" className="btn-outline-dark no-underline">
                  Log in
                </NavLink>
              </>
            )}

            {user?.role === 'participant' && (
              <>
                <NavLink to="/explore" className={navLinkClass}>
                  Explore
                </NavLink>
                <NavLink to="/tickets" className={navLinkClass}>
                  My tickets
                </NavLink>
              </>
            )}

            {user?.role === 'organizer' && (
              <>
                <NavLink to="/organizer" end className={navLinkClass}>
                  Dashboard
                </NavLink>
                <NavLink to="/organizer/events/new" className={navLinkClass}>
                  Create event
                </NavLink>
                <NavLink to="/organizer/checkin" className={navLinkClass}>
                  Gate check-in
                </NavLink>
              </>
            )}

            {user && (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-label-md text-body-dark">{user.name}</span>
                <button type="button" onClick={logout} className="btn-outline-dark">
                  Log out
                </button>
              </div>
            )}
          </nav>
        </div>
      </header>

      <div className="sr-only" role="status" aria-live="polite">
        {liveAnnouncement}
      </div>

      <main id="main-content" className="flex-1">{children}</main>

      <footer className="band-dark border-t border-outline-dark mt-auto">
        <div className="max-w-container mx-auto px-4 sm:px-6 py-8 flex flex-wrap items-center justify-between gap-4 text-caption text-body-dark">
          <span className="font-semibold text-heading-dark">{APP_NAME}</span>
          <span>Campus events, student verification, and QR gate entry.</span>
        </div>
      </footer>
    </div>
  );
}

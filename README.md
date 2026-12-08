# Campus Events Portal

Campus event discovery, AI-assisted student ID verification, UPI checkout via Razorpay, QR admit cards (`EVF-...`), and single-use gate check-in — supporting **Narayana Engineering College** (Nellore, Andhra Pradesh) and multi-college campus organizers.

> Product branding is strictly environment-configured via `APP_NAME` (`backend/.env`) and `VITE_APP_NAME` (`frontend/.env`) with zero hard-coded branding in application code.

---

## Core Flow: Gemini ID Verification, Fallback & Campus Ticketing

1. **Organizer Publishing:** College organizers publish events with exact seat capacity, INR pricing (`0` for Free), canonical categories, and 16:9 cover banners.
2. **Automated Gemini Vision ID Check + Safe Fallback:** Students submit their registration form, accept the `v1` integrity declaration, and upload a client-resized (~900 px JPEG) college ID card. `readIdCard()` calls Gemini Vision with strict JSON schema (`20s` timeout). When fields match Rules `R8`–`R10` (high readability/confidence, name/college/ID match, no duplicate ID/image hash), the student is auto-approved immediately; if `GEMINI_API_KEY` is missing, malformed, timed out, or flagged (`R9`), the registration routes seamlessly to **manual organizer review** (approve, bulk-approve, or reject with reason).
3. **Razorpay Checkout & Single-Use QR Gate Check-In:** Verified students either confirm free spots directly or complete Razorpay checkout verified via constant-time HMAC SHA-256 (`crypto.timingSafeEqual`), receiving an atomic `EVF-XXXXXXXX` QR admit card checked once at the event gate.

---

## Architecture & Repository Layout

```text
eventify/
  SPEC.md                         Functional rules (R1–R20) & acceptance criteria
  DESIGN.md                       Color tokens, typography, and layout specs
  .gitignore                      Protects .env*, demo-data.json, *.db* SQLite & prototype archives
  backend/
    src/
      index.js                    Express HTTP entrypoint
      app.js                      REST API routes, auth middleware, authorization, error handler
      db.js                       SQLite (better-sqlite3) schema, migrations, hot indexes
      lib/validation.js           Shared input parsing, query matching & category normalization
      middleware/rateLimit.js     Per-IP fixed-window login rate limiter
      services/
        verification.js           Gemini ID reader (20s timeout + JSON schema) & R8–R10 evaluator
        payments.js               Razorpay REST order creation, HMAC SHA-256 verification, ticket codes
        demo.js                   Human-dataset demo seeder & cleanup (seedDemo / clearDemo)
      scripts/
        seedDemo.js               CLI runner for npm run seed:demo
        clearDemo.js              CLI runner for npm run clear:demo
    test/                         23 automated unit, integration, hardening & E2E tests
  frontend/
    src/
      App.jsx                     11 React Router routes with role guards
      config.js                   VITE_APP_NAME & VITE_API_URL normalization
      index.css                   Tailwind components, focus rings, reduced-motion overrides
      components/                 EventCard, EventCover, Layout, ProtectedRoute, StatePanels, TicketCard
      context/AuthContext.jsx     JWT session hydration & role routing
      lib/                        api, declaration (v1), format, imageResize, usePollingFetch
      pages/                      Landing, Login, Explore, EventDetail, Verify, AdmitCardTicket,
                                  MyTickets, OrganizerDashboard, CreateEvent, ReviewStudents, GateCheckin
    test/                         7 automated SSR, design-rule, copy, and input-guard checks
```

---

## Prerequisites & Environment Setup

- **Node.js 18.11+** (verified on `v24.19.0`) and **npm**

Copy the example templates locally and populate secrets in `.env` (`.env` files are git-ignored — never commit keys or tokens):

1. **Backend** ([backend/.env.example](backend/.env.example) → `backend/.env`):
   - `PORT` — API port (default `3001`)
   - `JWT_SECRET` — secret key for signing 7-day JWT session tokens
   - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` — Razorpay Test Mode credentials for paid event checkout
   - `GEMINI_API_KEY` — optional Google Gemini API key for automatic student ID verification (gracefully falls back to manual organizer review when empty, malformed, or timed out)
   - `GEMINI_MODEL` — Gemini model ID (default `gemini-3.6-flash`)
   - `DEMO_MODE` — set `true` to expose `Demo` badges on seeded demo events (`is_demo = 1`)
   - `DB_FILE` — SQLite database path (default `eventify.db`; missing parent directories are created automatically)
   - `APP_NAME` — product name reported by `/api/health`
   - `CORS_ORIGIN` — allowed frontend origin(s) in production (e.g. `http://localhost:5173`)
2. **Frontend** ([frontend/.env.example](frontend/.env.example) → `frontend/.env`):
   - `VITE_APP_NAME` — application display title
   - `VITE_API_URL` — optional API base URL (defaults to `/api`, proxied by Vite to `http://localhost:3001` in development)

---

## Running Locally

Install dependencies and run backend + frontend in two terminals:

```bash
# Terminal 1: Backend API on http://localhost:3001
cd backend
npm install
npm start        # or `npm run dev` for watch mode

# Terminal 2: Frontend Vite dev server on http://localhost:5173
cd frontend
npm install
npm run dev
```

### Demo Dataset Commands (`seed:demo` / `clear:demo`)

No sample colleges, events, prices, people, or photos are bundled in committed source files. If you supply a git-ignored `backend/demo-data.json` (or `DEMO_DATA_FILE`) matching [backend/demo-data.example.json](backend/demo-data.example.json):

```bash
cd backend
npm run seed:demo   # Seeds from demo-data.json without overwriting existing non-demo records
npm run clear:demo  # Removes only is_demo = 1 rows while preserving real colleges/events
```

---

## Verification Commands

```bash
# Backend unit, integration, hardening & 11-step E2E acceptance suite
cd backend
npm test
npm run test:e2e

# Frontend verification & production bundle
cd frontend
npm test
npm run build
```

---

## Evaluation Checklist (Six Shortlisting Parameters)

| Parameter | Implementation Evidence |
| --- | --- |
| **1. Problem Statement Alignment** | Full Narayana Engineering College & multi-campus workflow: organizer event creation (`POST /api/events` with exact seat count & 16:9 banners), Gemini ID card extraction with manual review fallback & `v1` declaration, Razorpay checkout, `EVF-XXXXXXXX` QR admit cards, single-use gate check-in (`POST /api/organizer/checkin`), and `DEMO_MODE` demo badges. |
| **2. Code Quality & Modularity** | Modular backend layers (`lib/validation.js`, `services/verification.js`, `services/payments.js`, `services/demo.js`, `middleware/rateLimit.js`) and shared frontend primitives (`EventCard`, `EventCover`, `usePollingFetch`, `StatePanels`). Consistent `{ error: message }` error contract across `400`, `401`, `403`, `404`, `409`, `413`, `502`, and `503`. |
| **3. Security** | Parameterized SQLite queries across every DB call (`0` interpolated queries); `bcryptjs` (`10` rounds); DB-checked 7-day JWTs; strict college ownership (`404` on cross-college access); per-IP login rate limiter; 3 MB payload limit & 2.5 MB image cap; constant-time (`crypto.timingSafeEqual`) Razorpay HMAC SHA-256 verification; strict `.gitignore` coverage (`.env`, `.env.*`, `backend/demo-data.json`, `*.db*`); and zero secret/PII leakage (`password_hash`, `auto_check`, ID images omitted from list responses). |
| **4. Efficiency** | 6 SQLite indexes on hot foreign-key and sort/lookup columns ([db.js](backend/src/db.js)); atomic seat capacity transactions; ~900px client-side JPEG downscaling ([imageResize.js](frontend/src/lib/imageResize.js)); public query cap (`LIMIT 10`); and abort-safe polling cleanup (`AbortController` + `clearInterval` via [usePollingFetch.js](frontend/src/lib/usePollingFetch.js)). |
| **5. Testing** | Backend: `23` automated tests (`npm test`, including the 11-step E2E flow in `e2e_acceptance.test.js`). Frontend: `7` automated checks (`npm test`, SSR markup across all 11 routes, Section 10 copy, wheel-guard & category normalization checks) + clean `vite build`. |
| **6. Accessibility & Responsiveness** | Explicit `<label>` bindings, `Skip to main content` link, modal keyboard/`Escape` focus handling, `3px solid #FFD84D` `:focus-visible` outlines, `aria-live="polite"` feedback regions, `prefers-reduced-motion: reduce` support, WCAG AA+ contrast tokens, and verified zero console/network/overflow errors across `1280x800` desktop and `375x812` mobile viewports. |

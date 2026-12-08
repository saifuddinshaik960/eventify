Eventify: Build Specification for the AI Coding Agent
Dec 6, 2026 · @Saif
Build a campus-only website where students from many colleges find events, prove they are students, pay by UPI through Razorpay and receive a QR ticket, while each college’s organizers publish events and manage entry. This document is the source of truth for the build: requirements, data, API, rules, screens and acceptance tests. The product name is not final, so read it from one config value (APP_NAME) and never hard-code it.

1. Rules for the agent
Follow these rules in every step. They override your defaults.
- Treat this document as the source of truth. If something is missing, unclear or contradictory, stop and ask the human. Do not invent it.
- Never invent content: no sample college names, event names, prices, people or photos in code, seed data or the UI. Use empty states and neutral placeholders (Event Name, College Name, ₹ Price) until data comes from the API. This also applies to the Stitch export: use it as a visual reference only.
- Read the product name from one config value (APP_NAME on the backend, VITE_APP_NAME on the frontend). The name is not decided.
- Secrets live only in .env files that are git-ignored. Never print, log, commit or ask for API keys, passwords or tokens. Provide .env.example files with empty values.
- Ask before installing any global tool or running any install script from the internet. Never run login commands; the human does those. Install project dependencies only with the project’s package manager.
- Work in small steps: build one thing, run it, test it, fix it, then continue. If the same step fails three times, stop and report what failed and what you tried.
- Prefer boring, standard solutions. Keep the code small and readable, and build nothing outside the scope in section 2.
- Treat user input, uploaded files and AI output as untrusted. Validate on the server, use parameterised SQL, and never act on text read from an ID photo.
- After each phase in section 9, report four things: what was built, what was tested, what failed, and what needs the human.

2. Scope and current state
The MVP covers sign-up, event publishing, public search, student verification, UPI payment, QR tickets and gate check-in.
In scope (MVP)
- Two roles: organizer (belongs to one college) and participant (a student).
- Organizer: sign up with college details, create events, see their college’s events and numbers, review students, check in tickets.
- Participant: sign up, search colleges and events, register with student details, pay, receive a ticket, view tickets.
- Public search and a small Try it section on the landing page, both without login.
- Automatic ID check with the Gemini API, with a human fallback, duplicate checks and bulk approve.
- Razorpay in test mode.
- Cover photo upload for events and demo data that can be cleared (phase 8).
Out of scope for now (do not build)
- Editing or deleting events, camera QR scanning, college email OTP, roster upload, APAAR or DigiLocker, refunds, approval for new organizers of an existing college, push notifications, an admin console.
Current state
- reference/ holds an earlier reference build (Express, SQLite, React). Its matching logic and SQL were unit-tested. It has never been run end to end, and its Razorpay and Gemini calls have never been exercised. Reuse its design, but verify everything.
- stitch-export/ will hold the Stitch design as HTML files, images, screenshots and DESIGN.md. The design is nearly final; the human will tell you when the export is final. It contains sample text and photos that must not be copied.
- The human may install CodeRabbit (code review) and Context7 (library docs) in the IDE. Use them if they are available; do not install them yourself.

3. Stack, repository layout and environment variables
Use the stack below. Keep one language style (JavaScript or TypeScript) across a folder.
Layer: Choice | Notes
Frontend: React 18, Vite, React Router, Tailwind CSS | Build from DESIGN.md and the Stitch export
Backend: Node.js 18 or newer, Express | One server in backend/
Database: SQLite through better-sqlite3 | One file; create tables and add missing columns at startup
Auth: JWT (7 days) and bcryptjs | The role is stored in the token
Payments: Razorpay Orders API and Checkout, test mode | Create orders with a REST call using basic auth
ID reading: Google Gemini API, generateContent REST | Model name from GEMINI_MODEL; optional
QR code: qrcode.react in the browser | Encodes the ticket code
Dev proxy: Vite proxy from /api to the backend port | Avoids CORS in development

campus-events/
  stitch-export/   design reference (read only)
  reference/       earlier reference build (read only)
  DESIGN.md        design tokens extracted from the design
  backend/         Express API, SQLite file, .env, .env.example
  frontend/        React app, .env.example

Variable | Used by | Meaning
PORT | backend | Server port; use 3001
JWT_SECRET | backend | Long random string
RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET | backend | Test keys, provided by the human
GEMINI_API_KEY | backend | Optional; empty means every registration goes to manual review
GEMINI_MODEL | backend | Model name; the human checks the current name in Google AI Studio; start with gemini-3.6-flash
DEMO_MODE | backend | true shows a Demo badge on demo events (phase 8)
DB_FILE | backend | Optional database path
VITE_APP_NAME | frontend | Product name

4. Data model
Create these four tables. Money is stored as whole rupees. Times are stored as ISO 8601 strings in UTC.
Table | Columns
colleges | id, name (unique, case-insensitive), city, state, website, contact_phone, is_demo
users | id, role (organizer or participant), name, email (unique), password_hash, phone, college_id (organizers only), home_college (participants), is_demo
events | id, college_id, organizer_id, name, description, category, venue, starts_at, ends_at, price (0 means free), capacity, cover_image, created_at, is_demo
registrations | id, event_id, user_id, status (pending or confirmed), verification (pending, approved or rejected), reject_reason, student_name, id_card_name, student_college, college_id_number, college_address, id_card_image (data URL), id_image_hash (SHA-256), auto_check (JSON with flags and extracted values), review_method (auto or organizer), declaration_accepted_at, declaration_version, amount, ticket_code (unique), razorpay_order_id, razorpay_payment_id, checked_in (0 or 1), created_at, is_demo
Constraints and computed values:
- registrations has a unique pair (event_id, user_id).
- Event status is computed, not stored: Upcoming, Ongoing or Past (rule R4).
- seats_left is computed: capacity minus the count of confirmed registrations (rule R5).
- Add missing columns at startup so an older database file still works.

5. Business rules and user flows
Implement every rule below. Refer to them by number in tests and commit messages.
Rule | Requirement
R1 | An organizer belongs to exactly one college. At sign-up the college is matched by name (case-insensitive) or created.
R2 | Only organizers create events, always for their own college. Organizers see only their own college’s events, students and revenue.
R3 | Event name and venue are required. The end must be after the start. Price is a whole number of rupees, 0 or more (0 means free). Capacity is an integer of 1 or more.
R4 | Event status is Upcoming (now before start), Ongoing (between start and end) or Past. Students do not see Past events and cannot register for them.
R5 | Seats left equals capacity minus confirmed registrations. Pending registrations do not hold seats.
R6 | One registration per student per event.
R7 | Registration needs all five student fields, an ID photo (jpeg, png or webp data URL, at most 2.5 million characters; the browser resizes it to about 900 px JPEG) and accept_declaration set to true. Store the acceptance time and version v1.
R8 | After submission run the automatic check (R9 and R10). With no flags set verification to approved and review_method to auto. With any flag set verification to pending.
R9 | Any one of these flags blocks auto-approval: the photo does not look like a college ID; the photo is unreadable or confidence is below 0.7; name, college or ID number cannot be read from the card; the name on the card differs from the typed ID name; the college on the card differs from the typed college; the ID number on the card differs from the typed number (ignore case, spaces and punctuation); the student name differs from the typed ID name; the typed college ID number is empty after normalising; the same college ID number and college is already used by another user in the same event; the same photo hash is used by another user in the same event; automatic reading is off or failed.
R10 | Name match: every word of one name appears in the other (case-insensitive). College match: the same rule after removing the words college, institute, university, engineering, technology, autonomous, of, the, and, for.
R11 | The AI never rejects anyone. Only an organizer rejects, and a reason is required.
R12 | A student can pay only when verification is approved. A rejected student may edit and resubmit, which runs the automatic check again and resets the reject reason.
R13 | Paid events: the server creates a Razorpay order (amount is price times 100 paise, currency INR), the browser opens Checkout, and the server verifies the signature (HMAC SHA-256 of order_id, a vertical bar, then payment_id, using the key secret, compared in constant time) before confirming. Never trust a browser claim of success. Free events confirm without payment.
R14 | On confirmation create a unique ticket_code: EVF- followed by 8 uppercase hex characters. The ticket shows student name, event, college, date, venue, amount, a QR code of the ticket code and the line Carry your original college ID.
R15 | Students never see auto_check, flags or other students’ data. An organizer can open an ID photo only for registrations of events of their own college.
R16 | Organizers can approve or reject one student, or bulk approve selected students. A decision cannot be changed after the student has paid.
R17 | Gate check-in: the organizer enters a ticket code. It is valid only for a confirmed ticket of an event of their own college. A second use returns an already-used error. Success sets checked_in.
R18 | Public search returns only: event id, name, category, venue, start, end, price, seats left, status, college name and city. Never revenue, review counts, student data or emails.
R19 | The Try it organizer calculator runs in the browser only. Estimated collection equals ticket price times seats. Handle empty or invalid input with a friendly message.
R20 | Show money as ₹ with Indian digit grouping, and free events as Free.

Student flow
1. Search a college or event (public search, no login).
2. Open the event and choose Register. If not logged in, sign up or log in first.
3. Fill the student form, upload the ID photo, read and tick the declaration, then send.
4. The page shows Checking your ID, then either Approved (go to step 6) or Waiting for the organizer (step 5). The page polls every 5 seconds.
5. If the organizer rejects, the page shows the reason and the form again.
6. Pay through Razorpay Checkout (or confirm a free spot).
7. The ticket with QR code appears and is listed under My tickets.
8. At the gate the staff compare the original ID card with the ticket.

Organizer flow
1. Sign up with college details and open the dashboard.
2. Create an event with name, description, category, venue, start, end, price, seats and an optional cover photo.
3. Open Review Students for an event. Use the tabs Needs review, Auto-approved and All. Needs review is sorted with the most flags first.
4. Approve or reject with a reason, or select several and approve in bulk.
5. The dashboard refreshes about every 8 seconds, so new payments appear without reloading.
6. At the gate, enter the ticket code on the check-in page.

6. API specification
All paths start with /api and use JSON. Send the token as Authorization: Bearer plus the token. Errors return {error: message} with status 400 (validation), 401 (not logged in), 403 (wrong role or not allowed yet), 404 (not found, also used for other colleges’ data), 409 (conflict), 502 or 503 (payment provider or missing configuration).
Method and path | Who | What it does
POST /auth/signup | public | Create a participant or an organizer. An organizer sends college (name, city, state, website). Returns token and user.
POST /auth/login | public | Returns token and user.
GET /me | any user | Current user with college details.
GET /health | public | NEW. Returns ok.
GET /public/events?q= | public | NEW. Search events and colleges, at most 10 results, only the safe fields of rule R18.
GET /events?q= | logged in | Search events and colleges. Excludes Past events. Includes status and seats_left.
GET /events/:id | logged in | Event detail.
POST /events | organizer | Create an event for the organizer’s college (rule R3).
POST /events/:id/cover | organizer | NEW. Upload a cover image (jpg, png or webp, size limit). Own college only.
GET /organizer/events | organizer | Own college’s events with registered, revenue and to_review counts.
GET /organizer/events/:id/registrations | organizer | All registrations of the event with student fields, verification, review_method and auto_check. No image data.
GET /organizer/registrations/:id/id-card | organizer | Returns {image} as a data URL.
POST /organizer/registrations/:id/review | organizer | Body {decision: approve or reject, reason}. A reason is required for reject.
POST /organizer/events/:id/review-bulk | organizer | Body {ids: [...]}. Approves only. Skips students who have paid.
POST /organizer/checkin | organizer | Body {ticket_code}. Rule R17.
POST /events/:id/register | participant | Body: student_name, id_card_name, student_college, college_id_number, college_address, id_card_image, accept_declaration. Runs the automatic check and returns the registration without auto_check.
POST /registrations/:id/pay | participant | Approved registrations only. Free events return the confirmed registration. Paid events return key_id, order_id, amount, currency and registration_id.
POST /payments/verify | participant | Body: registration_id, razorpay_order_id, razorpay_payment_id, razorpay_signature. Verifies and confirms (rule R13).
GET /my/registrations | participant | The student’s own registrations, without auto_check.

7. Screens and UI requirements
Build 11 routes that cover the 15 Stitch screens (the Verify page has five states). Match DESIGN.md, the HTML files and the screenshots in stitch-export. Every screen needs loading, empty and error states.
Screen | Route | Who | Must contain | States
Landing | / | public | Hero, search card with category chips, Try it section, Happening this week cards loaded from the API, three How it works steps, organizer band, footer | Loading, no events
Log in and Sign up | /login | public | Tabs, role toggle (student or college organizer), organizer college fields (name, city, state, website) | Validation errors
Student Explore | /explore | student | Search bar, filter chips (Ongoing, Upcoming, Free, Paid, categories), results grouped under college headings | Loading, empty, error
Event Detail | /events/:id | student | Cover photo, title, college, status badge, description, details grid (starts, ends, venue, category), organizer card, sticky ticket card | Not registered, pending, approved, confirmed, full, past
Verify | /events/:id/verify | student | Four-step progress bar (Verify ID, Organizer check, Pay, Ticket), the student form, ID upload with preview, the declaration with a checkbox | Form, Checking ID, Approved, Waiting, Rejected
Admit Card Ticket | /tickets/:id | student | Admit card with notched yellow stub, QR code, ticket code, ID notice | Checked in
My Tickets | /tickets | student | List of ticket cards with Paid and Checked in badges | Empty with a Find an event button
Organizer Dashboard | /organizer | organizer | College header, stat cards (Events, Tickets sold, Collected, Awaiting review, Auto-approved), events list with a seats-sold bar and a to-review badge | Empty
Create Event | /organizer/events/new | organizer | Form with every event field and a cover photo upload | Validation errors
Review Students | /organizer/events/:id/students | organizer | Tabs, flag reasons, Read from the card line, View ID card, Approve, Reject with reason, Select all, Approve selected | Empty tabs
Gate Check-in | /organizer/checkin | organizer | Large ticket code input for phones, result with name and event, banner, Check in button | Invalid code, already used

Design rules
- 60-30-10 colour rule. 60% neutral: page backgrounds use a grey-white gradient from #F4F5F8 to #E4E7ED, and dark bands (top bar, hero, bands, footer) use a gradient from #0B0D12 to #1C1F2A at 160 degrees. 30% structure: cards in #F7F8FA with a 1px #D5D9E2 border and a soft shadow. 10% accent: highlighter yellow #FFD84D with #0B0D12 text, used only for the single primary button on each screen.
- Never use pure white (#FFFFFF). Secondary buttons are black or outlined, never yellow. Green appears only for verified or ok states and red only for errors, as small badges. Use no indigo as a surface colour.
- Text colours: on light areas headings #0B0D12 and body #3B4252; on dark areas headings #F2F4F8 and body #B8BFCC. Meet WCAG AA contrast.
- Fonts: Bricolage Grotesque for headings, Instrument Sans for body. Sizes: body 18px, labels and captions at least 14px, navigation and buttons 16px, card titles 22px, section headings 32 to 40px, page titles 44 to 56px, line height 1.5.
- Layout: content container at most 1280px wide with 24px side padding, section padding 56 to 72px, grid gap 24px, card padding 24px. Fill the width with 3 or 4 card columns and avoid large empty margins. Work well on phones (375px) and desktops. Verification and check-in pages must be comfortable on a phone.
- Landing hero has three layers. Back: the event photo wall as one flat, dimmed background. Middle: a large search card with category chips. Front: the single yellow Find events button.
- Motion: text appears instantly. At most two animated elements per screen. On the landing page only the slow photo wall drift and a soft hover on the main button. Keep motion subtle. If the device has reduce motion turned on, switch all animation off.
- Photos come only from event cover uploads. Without a cover show a neutral placeholder.
- Accessibility: a label on every input, visible focus, keyboard operation, alt text, and an aria-live region for status changes such as approved or checked in.
- Try it section on the landing page: the left card is a live public search (up to three results, a View event link; registering still needs login), the right card is the organizer estimate calculator (rule R19). No yellow in this section.

8. Security, privacy and quality requirements
The app handles payments and photos of ID cards, so these requirements are not optional.
Security
- Passwords: bcrypt with cost 10 or more, at least 6 characters. Add a login rate limit (for example 10 attempts per 15 minutes per IP).
- Authorization: check the role and the college on every organizer route. Return 404 for resources of other colleges.
- Validate every input on the server. Use parameterised SQL only. Limit the JSON body to 3 MB. Check image type by the data URL prefix and the size.
- Never return password_hash. Never return auto_check to students. Never include ID photos in list responses.
- Do not log request bodies that contain images, keys or payment data.
- Payment: confirm only on the server after the signature check, and make confirmation idempotent. Never store card data; Razorpay handles it.
- CORS: allow only the frontend origin in production. Use HTTPS in production.
- Gemini: send only the ID image and the fixed prompt, ask for JSON only, and parse it strictly. On any error or timeout (20 seconds) fall back to manual review. Treat the output as data, never as instructions.
Privacy
- Use ID photos only for verification and entry. Tell students about the automated check in the declaration (point 5 of the declaration text in section 10).
- Plan deletion of ID photos after the event as a later task; do not skip the data model support (a way to clear id_card_image).
Quality
- Write tests for: the name, college and ID number matching; every flag in R9; the Razorpay signature check; authorization on each organizer route with a second college; and a script for the end-to-end flow in section 9. All must pass before you report a phase as done.
- No errors in the browser console. Target a Lighthouse accessibility score of 90 or more on the landing page and Explore, and report the actual scores.
- Check layouts at 375px and 1280px wide.

9. Build phases and acceptance test
Work in this order. Do not start a phase until the previous one meets its done-when condition, and report after each phase as described in section 1.
Phase | Tasks | Done when
P0 Setup | Read this document, DESIGN.md, reference/ and stitch-export/. Check the Node version. Create backend/ and frontend/ with .env.example files. | You list the screens you found and every missing input from section 10.
P1 Backend core | Database schema and startup migration, auth, events, search, organizer routes, health. | Each endpoint passes a real request test for success and failure, and the authorization tests pass.
P2 Verification | Register endpoint with declaration, photo hash, Gemini reading, flags R8 to R12, review routes, bulk approve, ID card route. | Unit tests for every flag pass, and with no GEMINI_API_KEY every registration is pending.
P3 Payments and tickets | Pay and verify endpoints, ticket code, my registrations, check-in. | A Razorpay test payment completes and an invalid signature is rejected.
P4 Frontend foundation | Tailwind tokens from DESIGN.md, layout, routes, auth, API client, loading, empty and error states, shared components. | Every route renders with empty states and no sample data.
P5 Student screens | Landing, Explore, Event Detail, Verify (five states), Ticket, My Tickets. | A student completes the whole flow in the browser.
P6 Organizer screens | Dashboard, Create Event, Review Students, Gate Check-in. | New registrations appear within about 10 seconds and bulk approve works.
P7 Public search and Try it | Public events endpoint, landing search, calculator. | No login is needed and no private field appears in the response.
P8 Cover photo and demo data | Cover upload, is_demo columns, seed:demo using only details the human provides, clear:demo, Demo badge when DEMO_MODE is true, neutral placeholder without a cover. | clear:demo removes only demo rows and what depends on them.
P9 Polish and acceptance | Run the end-to-end test, compare each page with the screenshots in stitch-export and fix differences, check accessibility and responsiveness, write a README with run steps. | The acceptance test below passes.

End-to-end acceptance test
1. Organizer A signs up with college X and creates a paid event that starts soon.
2. A visitor who is not logged in finds the event through the public search on the landing page.
3. Student 1 signs up, opens the event, submits details that match a clear ID photo, and ticks the declaration. With a Gemini key the registration is approved automatically and Pay appears.
4. Student 1 pays with a Razorpay test payment. The ticket with QR code appears, and the organizer dashboard shows the payment within about 10 seconds.
5. Student 2 submits details that do not match the photo. The registration is pending, the organizer sees the flags, and the student sees that the organizer will take a quick look.
6. The organizer rejects Student 2 with a reason. Student 2 sees the reason, fixes the details and resubmits, the organizer approves, and Student 2 pays.
7. Student 3 submits the same college ID number as Student 1 and is flagged as a duplicate.
8. The organizer checks in Student 1 by ticket code. A second attempt returns an already-used error.
9. Organizer B from another college cannot see the event, its students or its ID photos (404).
10. A student calling pay before approval gets 403, and cannot read other students’ registrations.
11. Without GEMINI_API_KEY every new registration is pending.

10. Fixed texts and inputs only the human can provide
Use the texts below word for word. Everything else on screen comes from the API.
Fixed texts
- Landing headline: Stop hunting for college events in WhatsApp groups.
- Landing subtext: Search every college’s events in one place. Verify once, pay by UPI, walk in with a QR ticket.
- Search placeholder: Search by college, city or event
- Hero button (yellow): Find events
- How it works steps: Verify your student ID; Pay securely; Show your QR ticket.
- Organizer band headline: Still counting UPI screenshots and Google Form rows?
- Organizer band subtext: Collect payments, check student IDs and manage entry in one dashboard.
- Organizer band button (outlined, not yellow): Register your college
- Note under the event button: Verify your ID, pay, then get your QR ticket.
- Waiting message: The organizer will take a quick look. This page updates by itself.
- Approved message: You’re verified. Carry your original college ID to the event.
- Ticket notice: Carry your original college ID. Entry can be refused without it.
- Gate banner: Compare with the original ID card.
Student declaration (version v1)
Show all five points above a checkbox labelled I have read and agree to the declaration. Keep the submit button disabled until it is ticked. The wording is plain language and must be reviewed by the college or a legal adviser before real use.
1. I will carry my original college ID card to the event and show it at the gate. Entry can be refused without it.
2. All the details and the ID photo I submit are true, and the ID card is mine.
3. If I give false information or use someone else’s ID, my registration and ticket can be cancelled and I can be refused entry. The organizer or college may take further action as per their rules and the law.
4. I will follow the event and college rules. Violence, harassment or any other misconduct can lead to removal from the event and action by the organizer, college or police.
5. I agree that my details and ID photo will be checked by the organizer and by automated (AI) tools, and used only to verify me and let me into this event.
Inputs only the human can provide (ask, do not guess)
- The final product name.
- Razorpay test Key ID and Key Secret, placed in .env by the human.
- The Gemini API key and the current model name, and whether the AI check is on for the demo.
- Demo college and event details (names, dates, prices, and photos used with permission).
- The hackathon theme, judging criteria, deadline and demo format.
- Confirmation that the Stitch export is final.
- Legal review of the declaration, privacy policy and terms.
- A decision on how organizers join an existing college before a public launch (rule R1 currently matches by name only).

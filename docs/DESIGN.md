# Design system: SeatRush

> Status: v0.1. This document and the component kit in `web/` are the shared base of the web frontend in `public/` (served under `/ui`). Nothing here changes API behaviour. Tokens: `web/styles/tokens.css`. Components: `web/components/`. Internal kit page: `npm run ui:kit`, then open `http://127.0.0.1:4173/kit/`.

## 1. Users
Taken from `docs/06_PRD.md` §4 and the roles in `docs/02_API_CONTRACT.md`.

| User | Role | Needs from a screen |
|---|---|---|
| Ayesha, 22, student, Lahore | `customer` | Uses a phone (390 px), often when sales open. Find an event, pick seats, hold them, pay once, see a clear confirmed booking and the hold countdown. |
| Bilal, 34, promoter, Karachi | `organizer` | Laptop (1280 px). Revenue, seats sold and held, and ratings for his own events at a glance. |
| Box office staff | `box_office` | Tablet or desktop. Look up any booking by id. |
| Admin | `admin` | Desktop. Staff directory, daily sales report, delete reviews. |
| Examiner and student operator | operator | Run setup, load tests and checks from the command line (Flows E and F). |

## 2. Main flows
From `docs/05_APP_FLOW.md` §2. Layouts for each are in §6.

- **A. Registration and sign-in**: register, sign in, see profile, sign out.
- **B. Find an event and book seats (main flow)**: search, event detail, choose seats, hold (10 minutes), pay, confirmation.
- **C. Manage bookings and review**: view a booking, cancel it, review an attended event, read reviews.
- **D. Organizer dashboard**: sales from PostgreSQL plus ratings from MongoDB for one event.
- **E. Error recovery and operations**: outages and stuck outbox, operator-only.
- **F. Concurrency demo**: the `#/demo` screen, or the load scripts on the command line.

## 3. Tokens
Every colour, size and spacing value lives in `web/styles/tokens.css` as a CSS custom property. Components and screens never write a raw colour, length or duration; `tests/ui/kit.test.js` fails if `components.css` does.

### 3.1 Colour
Light and dark values are defined together with `light-dark()`; the user's system setting picks one. Ratios are WCAG 2.x contrast against the background they are used on.

| Token | Light | Dark | Use | Contrast light (bg / surface) | Contrast dark (bg / surface) |
|---|---|---|---|---|---|
| `--color-bg` | `#ffffff` | `#12141a` | Page background | — | — |
| `--color-surface` | `#f4f5f7` | `#1c1f27` | Header, footer, table head, state panels | — | — |
| `--color-text` | `#1a1d23` | `#eef0f4` | Body text | 16.88 / 15.48 | 16.14 / 14.44 |
| `--color-text-muted` | `#4a5160` | `#b4bac6` | Hints, footer | 7.96 / 7.30 | 9.45 / 8.46 |
| `--color-border` | `#6b7280` | `#8a93a3` | Control borders (non-text, needs 3:1) | 4.83 / 4.43 | 5.95 / 5.32 |
| `--color-border-subtle` | `#d5d8de` | `#333845` | Decorative dividers only, never a control edge | decorative | decorative |
| `--color-primary` | `#1d4ed8` | `#8fb0ff` | Links, primary buttons | 6.70 / 6.14 | 8.61 / 7.71 |
| `--color-on-primary` | `#ffffff` | `#0b1220` | Text on primary | 6.70 on primary | 8.76 on primary |
| `--color-focus` | `#1d4ed8` | `#8fb0ff` | Focus ring | 6.70 / 6.14 | 8.61 / 7.71 |
| `--color-danger` | `#b42318` | `#ff8a80` | Errors, destructive buttons | 6.57 / 6.03 | 8.06 / 7.22 |
| `--color-on-danger` | `#ffffff` | `#12141a` | Text on danger | 6.57 on danger | 8.06 on danger |
| `--color-success` | `#1e7a3c` | `#6fd38f` | Confirmed status | 5.38 / 4.93 | 9.99 / 8.94 |
| `--color-warning` | `#8a5a00` | `#f2c46d` | Held / expiring status | 5.93 / 5.43 | 11.30 / 10.11 |
| `--color-backdrop` | 55% `#12141a` | 70% black | Dialog backdrop | — | — |

Every text pair is at least 4.5:1 and every control edge and focus ring at least 3:1. Toasts invert text and background (16.88 light, 16.14 dark). Colour is never the only signal: statuses also carry a word ("Held", "Confirmed") and errors carry text.

### 3.2 Type scale
System font stack (`--font-family-base`), no web fonts. Base 16 px, line height 1.5 (headings 1.25).

| Token | Size | Use |
|---|---|---|
| `--font-size-sm` | 14 px | Hints, errors, footer, table meta |
| `--font-size-md` | 16 px | Body, controls (16 px stops iOS zoom on focus) |
| `--font-size-lg` | 20 px | h3, state titles |
| `--font-size-xl` | 24 px | h2 |
| `--font-size-2xl` | 32 px | h1, one per page |

Weights: `--font-weight-regular` 400, `--font-weight-bold` 650. Numbers in tables use tabular figures.

### 3.3 Spacing, sizes, radii, elevation
- **Spacing** (4 px base): `--space-1` 4, `--space-2` 8, `--space-3` 12, `--space-4` 16, `--space-5` 24, `--space-6` 32, `--space-7` 48 px.
- **Sizes**: `--size-target` 44 px minimum height and width for every control; `--size-focus-ring` 3 px with 2 px offset; `--size-content-max` 1152 px; `--size-dialog-max` 512 px.
- **Radii**: `--radius-sm` 4 (inputs), `--radius-md` 8 (buttons, panels, toasts), `--radius-lg` 12 (dialogs), `--radius-full` (spinner, pills).
- **Elevation**: `--elevation-0` flat; `--elevation-1` cards; `--elevation-2` hover and toasts; `--elevation-3` dialogs.

### 3.4 Motion
- Durations: `--motion-duration-fast` 120 ms (hover, focus), `--motion-duration-base` 200 ms (enter and leave), `--motion-duration-spin` 900 ms (spinner). Easing `--motion-easing`.
- Motion only supports a change the user caused; nothing moves on its own except the loading spinner. No parallax, no auto-advancing content.
- **Reduced motion**: under `prefers-reduced-motion: reduce` all duration tokens become 0 ms, the spinner stops (the "Loading…" text stays), and transitions are removed.

### 3.5 Breakpoints
Mobile first. Media queries cannot read custom properties, so `components.css` repeats these values and the tokens file records them as `--breakpoint-*`.

| Name | Width | Layout |
|---|---|---|
| sm (base) | 390 px | One column, nav wraps under the brand, tables scroll inside their own region, dialogs fill the width minus 16 px each side. |
| md | 768 px | Two-column grids, wider page padding. |
| lg | 1280 px | Three-column grids, content capped at 1152 px and centred. |

The page never scrolls sideways at any width.

## 4. Components
All in `web/components/` (ES modules, import from `index.mjs`). Components return HTML strings with every text value escaped; `body`, `action` and `content` arguments take trusted component output.

| Component | Purpose and accessibility contract |
|---|---|
| `Shell` | Skip link to `#main`, `header` with brand and `nav aria-label="Primary"`, `main id="main" tabindex="-1"` holding the single `h1`, `footer`, and the shared `role="status"` live region for toasts. Current nav item gets `aria-current="page"`. |
| `Button` | Native `button`, variants primary, secondary, danger; `disabled` uses the native attribute. Always a visible label. |
| `Link` | Native `a` with underline; for navigation only, never for actions. |
| `Field` | `label for` the input; hint (`id-hint`) and error (`id-error`) listed in `aria-describedby`; `aria-invalid="true"` with an error. |
| `Select` | Native `select` with the same label, hint and error wiring. |
| `ChoiceGroup` | Checkbox or radio group in a `fieldset` with `legend`; each option has its own `label`; hint and error described on the fieldset. |
| `Table` | `caption`, `th scope="col"` headers, optional `th scope="row"` column; wrapped in a focusable, labelled region that scrolls on its own. |
| `Dialog` + `createDialogController` | Native `dialog` opened with `showModal()`, labelled by its `h2`, described by its body. Focus goes to the first control, Tab and Shift+Tab wrap inside, Escape closes, focus returns to the opener. Result: `confirm`, `cancel` or `dismiss`. |
| `showToast` | Adds a message to the Shell's polite live region; removed after 6 s. For confirmations that need no action. |
| `LoadingState` | Spinner plus text, `role="status"`. |
| `EmptyState` | Title, message, optional next action. |
| `ErrorState` | `role="alert"`, plain message, optional "Try again". |

Wording: use the same names everywhere: "event", "seat", "booking", "hold", "pay", "cancel booking", "review". Errors say what happened and what to do next.

## 5. Screen rules
- Build screens from these components and tokens only; no inline colours, spacing or font sizes.
- Every screen that shows data has loading, empty, error and populated states.
- Forms show errors next to the field (never only in a toast) and move focus to the first invalid field on submit.
- After navigation, focus moves to `main` (the `h1` is its first child).
- API errors map to states: `400` field errors, `401` back to sign-in with a message, `403` error state "You do not have access to this", `404` empty or "not found" state, `409` field or page error, `503` error state with "Try again".

## 6. Layouts by flow
Content order is the order in the DOM, top to bottom. All screens sit inside `Shell`.

### Flow A: Registration and sign-in
- **Register** (`/register`). Regions: main only. Order: h1 "Create an account"; form with Field Email, Field Full name (hint "1–100 characters"), Field Password (hint "8 to 72 characters"), Field City (optional); Button "Create account"; Link "Sign in instead". States: submitting (button disabled, LoadingState text "Creating your account…"); `400` field errors; `409` error on Email "An account with this email already exists"; `503` ErrorState. Success: go to Sign in with toast "Account created. Sign in to continue." Responsive: single column at every width, form max width 32 rem.
- **Sign in** (`/sign-in`). Order: h1 "Sign in"; Field Email; Field Password; Button "Sign in"; Link "Create an account". `401` shows one form-level ErrorState "Email or password is incorrect" (no hint which). Success returns to the page that asked for sign-in.
- **Profile** (`/account`). Order: h1 "Your account"; definition list name, email, city, role; Button secondary "Sign out". Expired token on any page: go to Sign in with message "Your session ended. Sign in again."

### Flow B: Find an event and book seats
- **Events** (`/events`). Order: h1 "Events"; search form (Field "Search", Select "City", ChoiceGroup "Categories", Button "Search"); result count in a status region; list of event cards (title as h2 link, date, venue, city, price from, rating); pagination links. States: Loading, Empty "No events found" with "Change filters", Error. Responsive: filters stack above results at 390; filters beside results at 1280; cards 1/2/3 columns.
- **Event detail** (`/events/{id}`). Order: h1 event title; date, venue, city; availability counts (available, held, sold) as text; rating; description; Button "Choose seats"; recent reviews. States: Loading, `404` Empty "This event was not found", Error. Event not `on_sale`: Choose seats replaced by text "Not on sale".
- **Choose seats** (`/events/{id}/seats`). Order: h1 "Choose seats"; Select "Section"; Table "Available seats" (row header Seat, columns Section, Row, Price) with a Checkbox per row, or Field "Quantity" (1–6); summary of chosen seats and total; Button "Hold seats". Errors: more than 6 seats, seats taken (`409`) as an ErrorState above the table with the table refreshed. Responsive: summary follows the table at 390 and sits in a side column at 1280.
- **Pay** (`/bookings/{id}/pay`). Order: h1 "Pay for your booking"; hold countdown "Seats held until 14:32" (text, updated each minute, not announced every second); booking summary; ChoiceGroup radio "Payment method"; Button "Pay now". Expired hold: ErrorState "Your hold expired" with Link "Choose seats again". Double click is prevented by disabling the button while paying.
- **Confirmation** (`/bookings/{id}`). Order: h1 "Booking confirmed"; booking id, event, seats Table, amount, payment status; Links "View your bookings" and "Write a review" (after the event).

### Flow C: Manage bookings and review
- **Your bookings** (`/bookings`). Order: h1 "Your bookings"; Table "Your bookings" (row header Event, columns Date, Seats, Status, Amount) with a Link "View" per row. States: Loading, Empty "You have no bookings yet" with Link "Find events", Error.
- **Booking detail** (`/bookings/{id}`). As Confirmation, plus status word (Held, Confirmed, Cancelled) and Button danger "Cancel booking" that opens Dialog "Cancel this booking?" (Keep booking / Cancel booking). Success: toast "Booking cancelled. A paid booking is refunded." and status updates. `403`/`404`: ErrorState. Box office and admin see the same page read-only.
- **Write a review** (`/bookings/{id}/review`). Order: h1 "Review {event}"; ChoiceGroup radio "Rating" (1–5); Field "Title"; textarea field "Your review" with hint length; Button "Post review". Only reachable with a confirmed booking; otherwise ErrorState "You can review an event after you have a confirmed booking".
- **Reviews** (`/events/{id}/reviews`). List of reviews (rating as text "4 out of 5", title, body, date). Admin sees Button danger "Delete review" with a Dialog confirm.

### Flow D: Organizer dashboard
- **Your events** (`/organizer/events`). Table "Your events" (row header Event, columns Date, Status, Sold, Held) with Link "Dashboard" per row. Empty: "You have no events yet".
- **Event dashboard** (`/organizer/events/{id}/dashboard`). Order: h1 event title; summary figures as a list (revenue, seats sold, seats held, average rating); Table "Sales by section"; recent reviews list; data sources line. States: Loading, `403` ErrorState "You can only see dashboards for your own events", `503` ErrorState. MongoDB down (`ratings: null`): figures still show, ratings panel shows ErrorState "Ratings are unavailable right now". Responsive: figures 1/2/4 across (390/768/1280); tables scroll in their region.
- **Admin** (`/admin/staff`, `/admin/reports/daily-sales`). Table "Staff" and Table "Daily sales" with Field date filters; same states.

### Flow E: Error recovery and operations
Operator-only, command line (`psql`, npm scripts). No screen. Screens reflect outages through the states above: `503` ErrorState with "Try again", MongoDB-only failures degrade the affected panel and keep the rest of the page.

### Flow F: Concurrency demo
`#/demo` sends simultaneous `POST /bookings` for the same seats and reports winners, failures and a double-sale check. Load scripts (`npm run load:*`) remain; `/demo/bookings` is not implemented.

## 7. Browser tests
`ui-e2e/kit.spec.js` opens the kit at 390, 768 and 1280 px, runs `@axe-core/playwright` expecting zero violations, checks there is no horizontal overflow, tabs through every control in order, and checks the dialog and toast. Run with `npm run test:ui`. It uses the dev dependencies `@playwright/test` and `@axe-core/playwright`; install the browser once with `npx playwright install chromium`. It is not part of `npm test`. Node unit tests in `tests/ui/` cover Field, Select, ChoiceGroup, Table and Dialog (labels, keyboard, focus) and token use, and run with `npm test`.

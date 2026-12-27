# Design system: SeatRush

> Status: v0.2, Night Stage. This document and the component kit in `web/` are the shared base of the web frontend in `public/` (served under `/ui`). Nothing here changes API behaviour. Tokens: `web/styles/tokens.css`. Components: `web/components/`. Internal kit page: `npm run ui:kit`, then open `http://127.0.0.1:4173/kit/`.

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

## 3. Tokens: "Night Stage"
The chosen look is **Night Stage**: a dark, poster-like consumer UI with large event cards, big date blocks, a glowing stage-facing seat map and a prominent hold countdown, so the rush for seats feels live. Density is medium-low with generous spacing.

Every colour, size and spacing value lives in `web/styles/tokens.css` as a CSS custom property. Components and screens never write a raw colour, length or duration; `tests/ui/kit.test.js` fails if `components.css` does.

### 3.1 Colour
Each colour is a `light-dark()` pair. Night Stage (dark) is the default (`color-scheme: dark`); the light value is a daylight counterpart with the same hues, used when `<html data-scheme="light">` is set. Ratios are WCAG 2.x contrast against bg / surface / raised.

| Token | Dark (Night Stage) | Light | Use | Contrast dark | Contrast light |
|---|---|---|---|---|---|
| `--color-bg` | `#0E0F14` | `#FFFFFF` | Page background | — | — |
| `--color-surface` | `#181A22` | `#F4F4F7` | Header, footer, cards, panels, inputs, dialogs | — | — |
| `--color-raised` | `#232633` | `#E9EAF0` | Secondary buttons, current nav item, toasts, bars | — | — |
| `--color-text` | `#F2F2F5` | `#14151C` | Body text | 17.13 / 15.54 / 13.46 | 18.20 / 16.58 / 15.16 |
| `--color-text-muted` | `#9A9DB0` | `#50546A` | Hints, meta, footer, table heads | 7.13 / 6.47 / 5.60 | 7.45 / 6.79 / 6.21 |
| `--color-border` | `#7A7E93` | `#767A8C` | Control edges (needs 3:1) | 4.77 / 4.33 / 3.75 | 4.26 / 3.88 / 3.55 |
| `--color-border-subtle` | `#2C2F3D` | `#D9DAE2` | Decorative dividers only, never a control edge | decorative | decorative |
| `--color-primary` | `#FF3D7F` magenta | `#C8155A` | Primary buttons, links, glow, VIP tier | 5.67 / 5.15 / 4.46* | 5.66 / 5.16 / 4.71 |
| `--color-on-primary` | `#0E0F14` | `#FFFFFF` | Text on primary | 5.67 on primary | 5.66 on primary |
| `--color-secondary` | `#4C8DFF` electric blue | `#1F5FD6` | Info badges, Premium tier, queue lanes | 5.98 / 5.42 / 4.70 | 5.73 / 5.22 / 4.77 |
| `--color-focus` | `#4C8DFF` | `#1F5FD6` | Focus ring (3 px) | 5.98 / 5.42 / 4.70 | 5.73 / 5.22 / 4.77 |
| `--color-success` | `#3DDC97` | `#13784C` | Available seats, confirmed, winners | 10.83 / 9.82 / 8.51 | 5.50 / 5.01 / 4.58 |
| `--color-warning` | `#FFC24B` | `#8A5A00` | Held seats, pending, hold countdown | 11.91 / 10.80 / 9.36 | 5.93 / 5.40 / 4.94 |
| `--color-danger` | `#FF5A5A` | `#C0262D` | Errors, destructive actions, failed attempts | 6.25 / 5.67 / 4.91 | 5.90 / 5.38 / 4.92 |
| `--color-on-danger` | `#0E0F14` | `#FFFFFF` | Text on danger | 6.25 on danger | 5.90 on danger |
| `--color-sold` | `#3A3D4A` | `#C9CBD4` | Sold seat fill (non-text, decorative) | 1.77 (decorative) | 1.62 (decorative) |
| `--color-tint-*` | 10% of the hue | 10% of the hue | Badge backgrounds | text on tint ≥ 4.5 (axe-checked) | same |
| `--color-glow-*` | 40–50% of the hue | 20–25% of the hue | Glows on primary button, live dots, countdown | decorative | decorative |
| `--color-backdrop`, `--color-fade` | 70% black, 92% bg | 55% ink, 92% white | Dialog backdrop, floating booking bar | — | — |

Rules: body text ≥ 4.5:1 and large text and control edges ≥ 3:1, as listed. *Magenta text on `--color-raised` is 4.46, so magenta text sits only on bg or surface; on raised use `--color-text`. Colour is never the only signal: seat states carry a word or legend ("Available", "Held", "Sold", "Your pick"), badges always hold a word, and errors carry text. Sold seats are not controls, so their low contrast fill is paired with the word "Sold" in the accessible name and legend.

### 3.2 Type scale
- Headings: `--font-family-heading` 'Space Grotesk', 'Helvetica Neue', Arial, sans-serif; bold (700); tight tracking `--letter-spacing-tight` (-0.02em); line height 1.1.
- Body: `--font-family-base` Inter, system-ui; 16 px, line height 1.55.
- Mono: `--font-family-mono` 'JetBrains Mono', for timers, figures, badges, logs and table numbers. No web fonts are bundled; the stacks fall back to system fonts.
- Small caps labels use `--letter-spacing-wide` (0.12em) uppercase in mono.

| Token | < 768 px | ≥ 768 px | Use |
|---|---|---|---|
| `--font-size-sm` | 14 | 14 | Hints, errors, meta, nav links, badges, tables |
| `--font-size-md` | 16 | 16 | Body, controls (16 px stops iOS zoom) |
| `--font-size-lg` | 20 | 20 | h3, card titles, state titles, brand |
| `--font-size-xl` | 26 | 32 | h2, totals, figures |
| `--font-size-2xl` | 34 | 48 | h1 and hero titles, one per page |
| `--font-size-date` | 44 | 56 | Date block on event cards |
| `--font-size-timer` | 48 | 64 | Hold countdown |

### 3.3 Spacing, sizes, radii, elevation
- **Spacing** (4 px base): `--space-1` 4, `--space-2` 8, `--space-3` 12, `--space-4` 16, `--space-5` 24, `--space-6` 32, `--space-7` 48, `--space-8` 64 px. Page gutter `--space-page` 16 → 32 px and card padding `--space-card` 14 → 24 px at 768 px.
- **Sizes**: `--size-target` 44 px minimum for every control; `--size-control` 48 px buttons and inputs; `--size-nav` 64 px top bar; focus ring 3 px with 2 px offset; content max 1200 px; dialog max 512 px.
- **Radii**: `--radius-sm` 6 (seats), `--radius-md` 12 (inputs, panels, toasts), `--radius-lg` 20 (cards, dialogs, booking bar), `--radius-full` (buttons, pills, nav items, spinner).
- **Elevation**: `--elevation-0` flat; `--elevation-1` cards; `--elevation-2` hover; `--elevation-3` dialogs, toasts and the floating booking bar (0 24 60 shade). Glows (`--glow` 18 px, `--glow-small` 8 px) mark the one primary action, live dots, the stage and the countdown, never more than one glowing action per view.

### 3.4 Motion
- Durations: `--motion-duration-fast` 120 ms (hover, focus), `--motion-duration-base` 200 ms (enter and leave), `--motion-duration-spin` 900 ms (spinner), `--motion-duration-pulse` 1.6 s (live dot on badges for values that update on their own). Easing `--motion-easing`.
- Motion only supports a change the user caused or shows that data is live. No parallax, no auto-advancing content; the countdown changes text but does not animate.
- **Reduced motion**: under `prefers-reduced-motion: reduce` all duration tokens become 0 ms, the spinner and live dots stop (the "Loading…" text and badge words stay), and transitions are removed.

### 3.5 Breakpoints
Mobile first. Media queries cannot read custom properties, so `tokens.css` and `components.css` repeat these values and the tokens file records them as `--breakpoint-*`.

| Name | Width | Layout |
|---|---|---|
| sm (base) | 390 px | One column, nav wraps under the brand, 16 px gutters, smaller type and seats, tables scroll inside their own region, dialogs fill the width minus 16 px each side. |
| md | 768 px | Two-column grids, 32 px gutters, full type scale. |
| lg | 1280 px | Three-column card grid, content capped at 1200 px and centred. |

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
| `Badge` | Status pill (`neutral`, `primary`, `secondary`, `success`, `warning`, `danger`) that always shows a word; `live: true` adds a pulsing dot hidden from assistive tech. Used for seat, booking and event status. |

Wording: use the same names everywhere: "event", "seat", "booking", "hold", "pay", "cancel booking", "review". Errors say what happened and what to do next.

## 5. Screen rules
- Build screens from these components and tokens only; no inline colours, spacing or font sizes.
- Every screen that shows data has loading, empty, error and populated states.
- Forms show errors next to the field (never only in a toast) and move focus to the first invalid field on submit.
- After navigation, focus moves to `main` (the `h1` is its first child).
- API errors map to states: `400` field errors, `401` back to sign-in with a message, `403` error state "You do not have access to this", `404` empty or "not found" state, `409` field or page error, `503` error state with "Try again".

## 6. Layouts by flow
Content order is the order in the DOM, top to bottom. All screens sit inside `Shell`.

**Night Stage frame (every screen).** Regions: top navigation bar (64 px, surface, brand left, nav pills right, current item on raised), `main` capped at 1200 px with 16/32 px gutters, footer in muted small text. One h1 per page in the heading font. Content sits on surface cards with 20 px radius and a subtle divider border; there is at most one glowing primary Button per view. Data screens show LoadingState, EmptyState or ErrorState in the place the content will appear, so the page does not jump. An "Under the hood" panel (dashed border, mono text, `.hood`) may follow the main content on screens that call the API.

**Night Stage screen patterns** used below:
- *Search hero*: on Events the h1 is a large hero title, followed by the search Field (full width, 48 px) and Search Button as the most prominent control, then filters as a wrapping row of Fields and Selects.
- *Event card*: a surface card with a large date block (day number at `--font-size-date`, month and weekday in small uppercase), an availability Badge ("102 left", "Selling fast", "Sold out"), a category Badge, the title as an h2 Link, venue and time in muted text, and a footer row with "from PKR …" and rating as text. Cards sit in a 1/2/3 column grid at 390/768/1280.
- *Seat map*: full-width card with a glowing "Stage" bar at the top, sections stacked by tier (VIP magenta, Premium blue, Standard green) each with its name and price, rows labelled on both sides in mono. Held seats are amber, sold seats are dark grey, the user's picks are white with a magenta outline, and a legend repeats every state as a word. Each selectable seat is a native checkbox with a label like "VIP row A seat 8, PKR 7,500"; sold and held seats are disabled. At 390 px seats shrink and the map scrolls inside its own labelled region rather than the page.
- *Booking bar*: a sticky bar at the bottom of the seat map (`--color-fade` background, magenta border, elevation 3) with the chosen seats summary, total in large heading type and the primary Button "Hold seats". It wraps to two lines at 390 px.
- *Hold countdown*: mono `--font-size-timer` amber with glow, a progress bar for time left, and the text "Seats held until 19:41". The visible timer updates each second but is `aria-hidden`; a status region announces only at 5 and 1 minutes left.

### Flow A: Registration and sign-in
- **Register** (`/register`). Regions: main only. Order: h1 "Create an account"; form with Field Email, Field Full name (hint "1–100 characters"), Field Password (hint "8 to 72 characters"), Field City (optional); Button "Create account"; Link "Sign in instead". States: submitting (button disabled, LoadingState text "Creating your account…"); `400` field errors; `409` error on Email "An account with this email already exists"; `503` ErrorState. Success: go to Sign in with toast "Account created. Sign in to continue." Responsive: single column at every width, form max width 32 rem.
- **Sign in** (`/sign-in`). Order: h1 "Sign in"; Field Email; Field Password; Button "Sign in"; Link "Create an account". `401` shows one form-level ErrorState "Email or password is incorrect" (no hint which). Success returns to the page that asked for sign-in.
- **Profile** (`/account`). Order: h1 "Your account"; definition list name, email, city, role; Button secondary "Sign out". Expired token on any page: go to Sign in with message "Your session ended. Sign in again."

### Flow B: Find an event and book seats
- **Events** (`/events`). Search hero pattern. Order: h1 hero title ("Events"); search form (Field "Search", Select "City", ChoiceGroup "Categories", Button "Search"); result count in a status region; list of event cards (Event card pattern); pagination links. States: Loading, Empty "No events found" with "Change filters", Error. Responsive: filters stack above results at 390; filters beside results at 1280; cards 1/2/3 columns.
- **Event detail** (`/events/{id}`). Order: breadcrumb text; h1 event title with status Badge ("On sale", live dot); date, venue, city; availability counts (available, held, sold) as three mono figure tiles in one row (stacked at 390); rating; description; Button "Choose seats"; recent reviews. States: Loading, `404` Empty "This event was not found", Error. Event not `on_sale`: Choose seats replaced by text "Not on sale".
- **Choose seats** (`/events/{id}/seats`). Seat map and Booking bar patterns; the Table below is the accessible fallback and the list at 390 px. Order: h1 "Choose seats"; Select "Section"; Table "Available seats" (row header Seat, columns Section, Row, Price) with a Checkbox per row, or Field "Quantity" (1–6); summary of chosen seats and total; Button "Hold seats". Errors: more than 6 seats, seats taken (`409`) as an ErrorState above the table with the table refreshed. Responsive: summary follows the table at 390 and sits in a side column at 1280.
- **Pay** (`/bookings/{id}/pay`). Two columns at 1280 (summary card 3/5, payment card 2/5), one column below 860. Order: h1 "Pay for your booking"; status Badge "Held"; Hold countdown pattern; booking summary; ChoiceGroup radio "Payment method"; Button "Pay now". Expired hold: ErrorState "Your hold expired" with Link "Choose seats again". Double click is prevented by disabling the button while paying.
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
`#/demo` sends simultaneous `POST /bookings` for the same seats and reports winners, failures and a double-sale check. Layout: full-screen race timeline. Order: h1 "Concurrency demo"; Fields for event, seats and number of buyers and Button "Start the race"; four mono figure tiles (attempts, winners, failed, double sales) in 2 columns at 390 and 4 at 1280; one lane per buyer (label in mono, a track with blue waiting time, then green for the winner or red for a failed attempt, and the result as a word) along a shared time axis; then a Table of attempts. States: idle (EmptyState explaining the demo), running (LoadingState), finished, ErrorState. Lanes stay within the width at 390 px by shrinking the track, never by scrolling the page. Load scripts (`npm run load:*`) remain; `/demo/bookings` is not implemented.

## 7. Browser tests
`ui-e2e/kit.spec.js` opens the kit at 390, 768 and 1280 px, runs `@axe-core/playwright` expecting zero violations, checks there is no horizontal overflow, tabs through every control in order, and checks the dialog and toast. Run with `npm run test:ui`. It uses the dev dependencies `@playwright/test` and `@axe-core/playwright`; install the browser once with `npx playwright install chromium`. It is not part of `npm test`. Node unit tests in `tests/ui/` cover Field, Select, ChoiceGroup, Table, Dialog (labels, keyboard, focus), Badge and token use, and run with `npm test`.

# Festive Monitor

Dashboard that audits https://festive.fivehotelsandresorts.com and notifies you when something changes.

## What it detects
| Change | How |
|---|---|
| New event | appears on the homepage / in WordPress |
| Event set to **draft**, private or deleted | drops out of the WordPress API and its page returns 404 |
| Event removed from the homepage | still published, but no longer listed |
| **Broken link** (404 / 5xx / no response) | every "Learn More", title and event-page link is opened, re-checked once before alerting |
| Edits | title, venue, price, date, hotel, category, description, links; plus "edited in WordPress" |

**Baseline:** the first audit records the site as the *ideal* state. "Open issues" lists everything that still differs from it until it's fixed or you click **Accept as baseline**. Notifications fire only for *new* changes since the previous audit, so you're not re-alerted every run.

**Ended events:** an event taken down *after* its date (read from the card's date badge, e.g. "THURS 24", "DEC 1-31", or "…to 30th December" in its description; over at 06:00 Dubai the next morning) is logged as *Ended*, dropped from the baseline automatically and never alerted on. Taken down *before* its date → still a critical alert.

**Accepting changes:** each open issue has **✓ Accept** to make that event's current state part of the baseline (e.g. a planned new event). **Accept all** resets the whole baseline to the latest audit — use it to start a new festive season.

Links answering 403/429 (the site's firewall) show as "couldn't verify" and never trigger alerts.

## The Penthouse (`/penthouse`), Bohemia (`/bohemia`), Playa Pacha (`/playa-pacha`) and Pacha ICONS (`/pacha-icons`)
Checks every event on thepenthouse.co/dubai/events, bohemiadubai.com/events and playapachadubai.com/events and follows each **visible** booking button on the event's own page (buttons in blocks Webflow hides are ignored):

| Button | Checked |
|---|---|
| **BUY NOW / Book tickets** | The page's hidden `event-id` is looked up in the Penthouse ticket feed (the same data the page uses to build its Fourvenues checkout) — the checkout's event **name and date must match the page** |
| **Book VIP Zone** | `vip.thepenthouse.co` is opened — it must show the **same event and date** (an empty VIP page is flagged) |
| **SevenRooms buttons** (`sevn.ly`) | Opened — the experience name must match the event (warning if not) |
| **Fourvenues links** (e.g. COMPLIMENTARY ACCESS guest list) | The address names the event — its Fourvenues code and date must match the page's checkout |

Buttons that appear on most pages (a generic beach-day booking, a promo for another night) are link-checked but not name-matched. Playa Pacha's Pacha ICONS pages use the ICONS feed and `vip.pachaicons.com` — each page is checked against the feed it loads. Pacha ICONS' own site (pachaicons.com) is the master source for those nights and is the reference in Across sites.

Pages with no ticketing event are fine when they book another way (Bohemia's weekly LOST / brunch days use SevenRooms only).

Also flagged: events **on sale with no page** on the website, pages whose checkout event is no longer on sale, and broken booking links.

Failed checks are open issues from the first audit (not absorbed into the baseline) until fixed or **✓ Accept**ed. New weekly events that pass every check join the baseline automatically; past events drop off after their date. Both sites run on the same schedule.

## Restaurant & club venues (Paradiso, Tête-à-Tête, Goose Island JVC / JBR, Soul Street, BLING, Maiden Shanghai, The Mansion, Ronin)

Plain event pages booked through SevenRooms (no ticket feed) — `lib/pages.ts`. Every event page on the venue's events listing is opened and checked:

- the page loads; its name, date line ("31st December, 8PM") and start time are read for Across sites;
- wrong weekdays in the page text and in the SEO / social-share description;
- a description exists, and the page has an SEO meta description;
- its own **BOOK NOW** (sevn.ly → SevenRooms experience) books the same event, on the same date, at this venue's SevenRooms (not another venue's);
- every other link on the page and the listing.

The venue's general "book a table" link (on most pages) is link-checked only. Pages without a single date (weekly nights, offers, "18th November – 30th December") are treated as ongoing.

## FIVE Palm Jumeirah (`/five-palm`)
Checks every card on palmjumeirah.fivehotelsandresorts.com/experience-five/ — the Events slider and **every batch of the grid**, loaded the way its SHOW MORE button does (the site's own `admin-ajax.php?action=event_listing_filter`; ~76 cards):

| Check | |
|---|---|
| **BOOK NOW / title link open the same event** | Destination page name must match the card (date-only SevenRooms names are skipped); dated venue pages must match the card's date |
| **Title and BOOK NOW go to the same place** | Unless the title opens the hotel's own details page (by design) |
| **SevenRooms venue** | `sevenrooms.com/experiences/<venue>/…` should be the card's venue (or the group) |
| **WhatsApp message** | Must be about this card (generic "about Bohemia" is fine) |
| **Past events still listed** | Card date (or range end) has passed |

## Exact wording (every site)

Two kinds of name check run everywhere: a tolerant **"same event?"** check (critical — a card or button that opens a different event) and an **exact-wording** check (warning — `lib/wording.ts`). "New Year’s" vs "New Year’s Eve" is a different night, so wording must match word for word between:

- a card and the page it opens (festive, hotel and venue events pages — including menu links to an event);
- an event page and its checkout / VIP / SevenRooms booking name;
- the same event on different sites (Across sites), and card vs page descriptions.

Ignored: case, accents, punctuation and separators, venue / brand names wherever they sit, the order of “|” parts, and the date / time a booking system appends (“| 12 DECEMBER FROM 10PM” — dates and times are checked on their own). Booking systems may show fewer parts (“MASH-UP FRIDAYS” for “Mash Up Fridays | Throwback Night Dubai”), but every part they show must match.

## Content checks (every site)
| | |
|---|---|
| **Names** | Listing/homepage card ↔ event page ↔ checkout / VIP / SevenRooms / venue page |
| **Dates** | Card date & weekday ↔ page date ↔ checkout ↔ VIP; dates written in descriptions must be the event's date (±1 day); every "weekday + date" in visible text, feed descriptions and meta / social-share descriptions must be the right weekday |
| **Descriptions** | Must exist; festive card description must come from its event page |
| **Prices** | Festive card "From AED" = lowest adult price on the event page |
| **Links** | Booking links (critical) and every other link on event pages — menus, descriptions, footers (warning) |
| **Booking-page copy** | Every SevenRooms experience a card or page books: its date line and description must be for the event's date (and year), its start time must match, and it's checked for slips guests see (a sentence split over two paragraphs, a repeated word, a price with no currency). Weekly cards: a dated experience whose date has passed |
| **Ticket feeds** | Every Fourvenues event's description and name — including ones with no website page — must give its own date; page start time not before the ticket's; "from AED" in the event's text = the checkout's lowest price; the same night on sale twice |
| **Single-day copy** | A description naming one day that isn't the event's day ("savour your Sunday" on a Thursday); a full date with the wrong year is flagged even when the right date is also there |
| **Per site** | The same description, or the same social-share image, used for different events; a WhatsApp message that asks about another of the venue's events |
| **Hotel page cache** | Each hotel page is read as visitors get it (cached) and fresh; cards only in one copy are flagged ("Removed, but visitors still see it" / "Not shown to visitors yet") |

Failed checks and broken links found on a site's first audit are open issues too — they're never absorbed into the baseline. Scheduled runs audit all sites in parallel (~1.5 min).

## Across sites (`/across-sites`)
The same event promoted on several sites (festive, the three hotels and every venue site) must say the same thing everywhere. Runs after the other site audits, from their data (no extra requests).

- **Matching:** one site links to another's event page (after redirects), or — for the hotel's own events on festive + FIVE Palm — same date and a strong name + venue match (one-to-one).
- **Compared:** name, date, start time, "from" price (flagged for review — accept if intended), description, SEO title, meta description, share title / description (copy must be identical; a card teaser that is an exact excerpt of the full copy counts as identical), plus missing / placeholder share images, copy reused from another event, and events promoted on festive / FIVE Palm that the venue no longer lists.
- **Screen:** one row per shared event; **▸ Compare** opens a field-by-field table per site with differences highlighted.

### Data sources (all public — what a visitor's browser loads; no logins or private APIs)
| Site | Read |
|---|---|
| Festive | homepage HTML · `/wp-json/wp/v2/experience-five` (WordPress REST API) |
| The Penthouse | `/dubai/events` + event pages · `penthouseweb.fivepachaworkers.com` (ticket feed the pages load) · `vip.thepenthouse.co/?external_id=…` |
| Bohemia | `/events` + event pages · `bohemiaweb.fivepachaworkers.com` · `vip.bohemiadubai.com?external_id=…` |
| Playa Pacha | `/events` + event pages · `playapachaweb.fivepachaworkers.com` (and `iconsdubaiweb…` for ICONS pages) · `vip.playapachadubai.com` / `vip.pachaicons.com` |
| Pacha ICONS | `pachaicons.com/events` + `/dubai/events/…` pages · `iconsdubaiweb.fivepachaworkers.com` · `vip.pachaicons.com` |
| Restaurant & club venues | each venue's events listing + event pages · SevenRooms experience pages (via sevn.ly) |
| FIVE Palm | `/experience-five/` page · each card's destination page (venue sites, SevenRooms, hotel pages) |
| SevenRooms | `sevn.ly/…` → `sevenrooms.com/experiences/…` |

Venue settings (sites, feeds, VIP hosts, intended bookings) live in `VENUES` in `lib/venue.ts`.

## Run locally
```bash
npm install
npm run dev        # http://localhost:3000 — data is stored in .data/store.json
```

## Deploy to Vercel
1. `vercel` (or import the folder in the Vercel dashboard).
2. **Storage → Create → Upstash for Redis** and connect it to the project (adds `KV_REST_API_URL` / `KV_REST_API_TOKEN`).
3. Environment variables (see `.env.example`):
   - `CRON_SECRET` — any long random string.
   - Notifications, any of: `SLACK_WEBHOOK_URL` · `RESEND_API_KEY` + `NOTIFY_EMAIL_TO` (+ `NOTIFY_EMAIL_FROM`) · `NOTIFY_WEBHOOK_URL`.
   - Optional `DASHBOARD_PASSWORD` to password-protect the dashboard (user `admin`).
4. Redeploy, open the dashboard and click **Run audit now** to set the baseline.
5. Set up cron-job.org (below).

### Scheduling (cron-job.org)
Audits run **daily at 09:00 and 19:00 Dubai time** by default — change the times any time with **Schedule audit** in the dashboard.

Vercel can't wake itself up, so a free [cron-job.org](https://cron-job.org) job pings the app; the app decides whether an audit is due:

1. Create a cron-job.org account → **Create cronjob**.
2. URL: `https://<your-app>.vercel.app/api/cron?key=<CRON_SECRET>`
3. Schedule: **every 15 minutes**.
4. Save. Each ping replies instantly (`skipped` or `started`); the audit itself runs in the background, so cron-job.org's 30 s timeout is never a problem.

Pinging every 15 min (rather than only at 09:00/19:00) means changing times in the dashboard needs no cron-job.org changes. `…/api/cron?key=<CRON_SECRET>&force=1` runs an audit immediately.

## Layout
- `lib/scrape.ts` — homepage cards + WordPress API (`/wp-json/wp/v2/experience-five`)
- `lib/links.ts` — gentle link checker (3 at a time, retries non-OK links)
- `lib/diff.ts` — snapshot comparison → changes
- `lib/audit.ts` — runs an audit, stores snapshot/history, sends notifications
- `lib/notify.ts` — Slack / email (Resend) / webhook
- `app/components/Dashboard.tsx` — the dashboard UI
- `data/` — tracker spreadsheets and earlier scrape output (not deployed)

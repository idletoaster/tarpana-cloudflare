# Tarpana Restriction Calendar

A PWA that finds the dates on which **sesame (tila) tarpana should be avoided**, using
Drik Ganita Panchang (tithi + nakshatra at sunrise) — and, in a second view, the
**auspicious and special days** of the vedic calendar.

Live site: **https://tarpana.projectlock.work** (Cloudflare Pages: `https://tarpana-cloudflare.pages.dev`)

---

## What it does

1. You enter a **city** and — optionally — your **vedic birthday** (the lunar month and the
   tithi, chosen from the two drop-downs at the top or calculated from your birth details
   in the panel below).
2. The app geocodes the city (Open-Meteo geocoding API) and computes, for every day in the
   selected lookahead window, the **tithi, nakshatra, yoga, lunar month (masa)** and the
   special events of that day — all **at sunrise in the selected city**.
3. **Restricted days** (the 🚫 view) are flagged when:
   - **Sunday + Saptami Tithi**
   - **Friday + Nanda Tithi** (Pratipada / Shashthi / Ekadashi)
   - **Sunday + Bharani / Krittika / Magha** Nakshatra
   - your **vedic birthday** (same lunar month + same tithi as your birth)

   These are exactly the restrictions listed by the source,
   [vedicastrologer.org/tarpana](https://www.vedicastrologer.org/tarpana/)
   ("Tarpana with water containing sesame seeds should not be performed: on a
   Sunday that has saptami tithi, on a Friday that has a nanda tithi, on a
   Sunday with Moon in Bharani, Krittika or Magha nakshatra, and on one's
   birthday"). On those days tarpana may still be done with **plain water and
   akshatas** instead of sesame seeds.

   The source does **not** mention the Janma Nakshatra or the Janma Tithi as
   separate filters, so those two filters are **disabled** (commented out in
   `index.html`, `app.js` and `_worker.js`) and can be restored at any time.
4. **Auspicious / special days** (the ✨ view) list the days the same source calls
   "particularly good times for performing tarpana":
   - **Amavasya** (new moon)
   - **eclipse** days (only the ones visible from the chosen place)
   - **Vyatipata yoga** days
   - **Sankranti** (solar ingress) days
   - the **Pitri Paksha** — "Krishna Pratipada to Amavasya of Bhadrapada month",
     i.e. from the day after the Purnima to the Mahalaya Amavasya
   - plus **Purnima** (full moon) as a general vedic special day
5. You get a results table with a "Drik Panchang ↗" verification link per date, plus:
   - a **live auto-sync feed URL** for Google Calendar / Apple Calendar
     - `/calendar.ics` → the restricted days
     - `/auspicious.ics` → the auspicious / special days
   - a **one-time `.ics` download** for either list

## Vedic birthday (Janma)

The app can compute the **masa and tithi of your birth**:

- enter the date, the time and the place of birth → the app derives the lunar month and
  the tithi of that instant (the tithi is unambiguous: it is the one running at that
  exact instant).
- Only the **derived** values (`masa` + `tithi`) are stored in `localStorage` and put into
  the feed URL. **Your date of birth, time and birthplace are never stored and never sent
  to any server.**
- Every year the app then marks the day on which that same tithi falls in that same lunar
  month, with the reason **“Janma Tithi — Kartika Amavasya”** (masa + tithi).

## Theme

The app ships with a **warm dark theme by default** and a **light theme**, switchable with the
🌙/☀️ button in the header.

- The dark palette is **derived from the light theme** — the same cream, amber and brown hues
  (`#191310` → `#251b14` background, `#f0c274` headings, `#f59e0b` accents), only the
  lightness is inverted. It is deliberately *not* a generic blue/grey dark theme.
- All colours are CSS custom properties (`--bg-top`, `--card-bg`, `--btn-grad`, …) declared
  once for `:root` and once for `[data-theme="dark"]`.
- The choice is stored in `localStorage` under `tarpana-theme` and applied by a tiny inline
  script in `<head>`, so the page never flashes the wrong theme on load.
- `color-scheme` is set per theme, so native dropdowns, scrollbars and form controls follow along.

## Architecture (100% Cloudflare Pages compatible)

| File | Role |
|---|---|
| `index.html` | the page (loads `app.js` as an ES module; the only inline script sets the theme before paint) |
| `app.js` | client logic: geocoding, table, view switch, Janma card, ICS download |
| `js/astro-core.js` | **the single source of truth** for every calculation (see below) |
| `js/eclipse-data.js` | bundled NASA/Espenak eclipse catalogue 2001–2100 (small, static) |
| `_worker.js` | Cloudflare Pages Worker (advanced mode) serving `/calendar.ics` and `/auspicious.ics` |
| `sw.js` | service worker (network-first, offline fallback) |
| `manifest.json`, `icon.svg` | PWA manifest and icon |
| `icons/` | Source SVGs + generated PNGs (`apple-touch-icon.png` for iOS, 192/512 `any` and `maskable` for Android, 32px favicon) |

**No build step, no npm dependencies, no third-party runtime dependency.**
`app.js` and `_worker.js` both import `js/astro-core.js`, so the table on the page and
the subscribed calendar feeds always agree — the maths exists exactly once.

### `js/astro-core.js`

Everything is *computed*, nothing is looked up (except the eclipse catalogue):

- **Tithi / nakshatra / yoga** — sidereal longitudes of Sun and Moon (Lahiri ayanamsa),
  evaluated at sunrise in the selected city. The yoga uses Drik's own rule
  `floor((λ_moon + λ_sun) / (360/27)) mod 27 + 1` (validated against 166 Drik days).
- **Lunar months** — the app uses the **amanta** months: a lunar month begins on the
  **sunrise after a new moon** and ends with the **Amavasya** (the 15th tithi of the month
  is the Purnima), and it is named after the sidereal rashi the Sun enters during it.
  Because the month and the tithi are taken from the same scheme, a day is never called
  "Kartika Amavasya" and "Margashirsha Shukla Pratipada" at the same time — 08/12/2026 is
  "Kartika Amavasya" (Drik's own *Amanta* column for that day).
  The purnimanta months (Purnima → Purnima) are computed as well and are kept in
  `dayFeatures().purnimantaMasa` for reference; both schemes were checked against
  Drik Panchang. Two consecutive months with the same ingress → the second one is the
  **Adhika masa**; the name the year skips is the **Kshaya masa**.
- **Sankranti** — solved as a *sidereal* solar ingress (`λ_sun_sidereal = 30k`).
- **Pitri Paksha** — from the Krishna Pratipada (the day after the Purnima) to the
  Mahalaya Amavasya (the new moon that opens the Kartika month), as the source defines it:
  "Krishna Pratipada to Amavasya of Bhadrapada month".
- **Janma** — the masa + tithi of a birth instant and the yearly recurrence of that tithi.
- **Time zone** — the offset is derived from the IANA zone name of the city
  (`Intl.DateTimeFormat` with `timeZoneName: "longOffset"`), for the birth date when a
  birthday is calculated and for today otherwise.
- **Eclipses** — the global catalogue decides *when*; the geography (the point of greatest
  eclipse, the path width, the sub-solar point) and the Sun's/Moon's altitude decide
  *whether it is visible from the chosen place*.

The module was validated against Drik Panchang's own 2026 day-panchang data (tithi,
nakshatra, amanta and purnimanta month names, sankranti dates: **128/128 days match**).

## Deploying

`index.html` loads `/app.js?v=8` and `sw.js` holds the same version in `APP_VERSION`.
Cloudflare serves `/app.js` with `max-age=14400`, so a browser could otherwise pair a
fresh `index.html` with a stale `app.js` after a deploy and break the app (the service
worker therefore also revalidates every request with `cache: "no-cache"`).
**Bump `?v=` in `index.html` and `APP_VERSION` in `sw.js` whenever `app.js` changes.**

## Local development (same runtime as production)

```bash
npx wrangler pages dev . --port 8788
# → http://127.0.0.1:8788
```

`wrangler pages dev` runs the code in **workerd**, the exact engine Cloudflare Pages uses in
production, including the `_worker.js` advanced-mode Worker.

## Accuracy note

The sunrise Julian Day must subtract the longitude correction **exactly once**
(`jd0` already contains `- lon / 360`, so `Jstar` must not subtract it again).
Subtracting it twice puts sunrise ~5 h early and shifts the tithi by one step on roughly a
third of all days — which would silently change which dates get flagged.

The implementation was validated against NASA JPL's `astronomy-engine` and against
Drik Panchang's own day panchang pages (e.g. New Delhi, 2026‑09‑04 → Krishna Ashtami /
Rohini, which the code reproduces).

### Which moment is used: sunrise

The tithi and nakshatra are taken **at sunrise in the selected city** (the sunrise is
computed from that city's latitude/longitude). This is the standard convention and it is
what Drik Panchang itself states — *"In Panchang day starts and ends with sunrise"* — so
"a Sunday that has saptami tithi" means the saptami that is running at sunrise on that
Sunday.

Measured over 730 days in four cities, using local noon instead of sunrise changes the
flagged set on only 12–21 days (~2–3 %). Reading it as "the day *has* the tithi at any
hour between sunrise and sunset" would flag roughly 3–4× more days, which is a much
looser rule than the panchang day itself.

### Verify links

The "Drik Panchang ↗" links use Drik's own date format, which is **DD/MM/YYYY**
(`?date=04/12/2026` opens 4 December 2026). The date displayed in the table follows the
country of the selected city, but the link always uses Drik's format.

Note that Drik Panchang shows the panchang for **New Delhi** unless the visitor picks
their own city on the site (their location is stored in a cookie, not in the URL), so
near a tithi boundary the values can legitimately differ from the app.

### Date display format

The date shown in the table follows the country of the selected city:

| Format | Countries |
|---|---|
| `MM/DD/YYYY` | USA and the usual companions (US, LR, MM, FM, PW, PH, and US territories) |
| `DD/MM/YYYY` | India, UK, most of Europe, Australia, NZ, most of Asia/Africa/Americas (default) |
| `YYYY/MM/DD` | Japan, China, Korea, Taiwan, Mongolia, Iran, Afghanistan, Kazakhstan |
| `YYYY-MM-DD` | Sweden |

Only the *display* is localised — the calculations and the `.ics` feed always use the
ISO `YYYY-MM-DD` form, which is what the iCalendar standard requires.

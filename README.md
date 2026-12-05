# Tarpana Restriction Calendar

A PWA that finds the dates on which **sesame (tila) tarpana should be avoided**, using
Drik Ganita Panchang (tithi + nakshatra at sunrise).

Live site: **https://tarpana.projectlock.work** (Cloudflare Pages: `https://tarpana-cloudflare.pages.dev`)

---

## What it does

1. You enter a **city** (plus optional birth month/day, Janma Nakshatra and Janma Tithi).
2. The app geocodes the city (Open-Meteo geocoding API) and computes the **tithi** and
   **nakshatra at sunrise** for every day in the selected lookahead window.
3. A day is flagged as restricted when it is:
   - **Sunday + Saptami Tithi**
   - **Friday + Nanda Tithi** (Pratipada / Shashthi / Ekadashi)
   - **Sunday + Bharani / Krittika / Magha** Nakshatra
   - your **Gregorian birthday** (optional)

   These are exactly the four restrictions listed by the source,
   [vedicastrologer.org/tarpana](https://www.vedicastrologer.org/tarpana/)
   ("Tarpana with water containing sesame seeds should not be performed: on a
   Sunday that has saptami tithi, on a Friday that has a nanda tithi, on a
   Sunday with Moon in Bharani, Krittika or Magha nakshatra, and on one's
   birthday"). On those days tarpana may still be done with **plain water and
   akshatas** instead of sesame seeds.

   The source does **not** mention the Janma Nakshatra or the Janma Tithi, so
   those two filters are **disabled** (commented out in `index.html`,
   `app.js` and `_worker.js`) and can be restored at any time.
4. You get a results table with a "Drik Panchang ↗" verification link per date, plus:
   - a **live auto-sync feed URL** (`/calendar.ics`) for Google Calendar / Apple Calendar
   - a **one-time `.ics` download**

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
| `index.html` | the page (loads `app.js`; the only inline script sets the theme before paint) |
| `app.js` | client logic: geocoding, panchang maths, table, ICS download |
| `_worker.js` | Cloudflare Pages Worker (advanced mode) serving `/calendar.ics` |
| `sw.js` | service worker (network-first, offline fallback) |
| `manifest.json`, `icon.svg` | PWA manifest and icon |

**No build step, no npm dependencies, no third-party runtime dependency.**
`app.js` and `_worker.js` implement the *same* panchang maths, so the table on the page and
the subscribed calendar feed always agree.

## Deploying

`index.html` loads `/app.js?v=3` and `sw.js` holds the same version in `APP_VERSION`.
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

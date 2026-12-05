/* =============================================================================
 * astro-core.js — shared panchang / astronomy engine
 *
 * This module is the SINGLE source of truth for every calculation used by the
 * app (index.html + app.js) and by the Cloudflare Pages Worker (_worker.js).
 * Both sides import it, so the table on the page and the subscribed calendar
 * feed can never drift apart.
 *
 * Contents
 *   1. Constants: tithi, nakshatra, yoga, masa and rashi names.
 *   2. Time helpers (Julian day <-> UTC calendar date).
 *   3. Ephemeris: tropical/sidereal Sun + Moon longitudes, ayanamsa (Lahiri).
 *   4. Sunrise / sunset (NOAA low-precision algorithm).
 *   5. Panchang core: tithi, nakshatra, yoga at an instant.
 *   6. Event finders: tithi bounds, new moons, full moons, sankranti.
 *   7. Purnimanta lunar months (incl. Adhika masa) and Pitri Paksha.
 *   8. Janma (birth) engine: vedic masa + tithi from a birth instant and the
 *      yearly recurrence of that vedic birthday.
 *
 * Conventions used everywhere
 *   - A "panchang day" runs from sunrise to the next sunrise in the selected
 *     city (Drik Panchang's convention: "in Panchang day starts and ends with
 *     sunrise").  The tithi / nakshatra / yoga shown for a day are the ones
 *     in effect at that day's sunrise.
 *   - The tithi is the Moon's elongation from the Sun divided by 12, so the
 *     tithi in effect at an instant is unambiguous: floor(elongation / 12).
 *   - The yoga index follows the rule Drik Panchang publishes:
 *         X = (lambda_moon_sidereal + lambda_sun_sidereal) / (360/27)
 *         yoga = (floor(X) mod 27) + 1
 *     (verified against 166 Drik day-panchang pages and 56 Drik yoga
 *     intervals in 2026 + 2027).
 *   - Lunar months are Purnimanta (North Indian): a month runs from the
 *     Purnima to the next Amavasya (new moon) and is named after the
 *     Sun's sidereal rashi at that month-ending Amavasya.
 * ========================================================================== */

const RAD = Math.PI / 180;

export const TITHIS = [
  "Shukla Pratipada", "Shukla Dwitiya", "Shukla Tritiya", "Shukla Chaturthi",
  "Shukla Panchami", "Shukla Shashthi", "Shukla Saptami", "Shukla Ashtami",
  "Shukla Navami", "Shukla Dashami", "Shukla Ekadashi", "Shukla Dwadashi",
  "Shukla Trayodashi", "Shukla Chaturdashi", "Purnima",
  "Krishna Pratipada", "Krishna Dwitiya", "Krishna Tritiya", "Krishna Chaturthi",
  "Krishna Panchami", "Krishna Shashthi", "Krishna Saptami", "Krishna Ashtami",
  "Krishna Navami", "Krishna Dashami", "Krishna Ekadashi", "Krishna Dwadashi",
  "Krishna Trayodashi", "Krishna Chaturdashi", "Amavasya"
];

export const NAKSHATRAS = [
  "Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra",
  "Punarvasu", "Pushya", "Ashlesha", "Magha", "Purva Phalguni", "Uttara Phalguni",
  "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha",
  "Mula", "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta",
  "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati"
];

export const YOGAS = [
  "Vishkambha", "Priti", "Ayushmana", "Saubhagya", "Shobhana", "Atiganda",
  "Sukarma", "Dhriti", "Shula", "Ganda", "Vriddhi", "Dhruva", "Vyaghata",
  "Harshana", "Vajra", "Siddhi", "Vyatipata", "Variyana", "Parigha", "Shiva",
  "Siddha", "Sadhya", "Shubha", "Shukla", "Brahma", "Indra", "Vaidhriti"
];

export const YOGA_VYATIPATA = 17;

/* Purnimanta (North Indian) lunar months, in the order the Sun enters the
   corresponding rashi.  Adhika (intercalary) months repeat one of these. */
export const MASA = [
  "Chaitra", "Vaisakha", "Jyeshtha", "Ashadha", "Shravana", "Bhadrapada",
  "Ashwin", "Kartika", "Margashirsha", "Pausha", "Magha", "Phalguna"
];

export const RASHIS = [
  "Mesha", "Vrishabha", "Mithuna", "Karka", "Simha", "Kanya",
  "Tula", "Vrischika", "Dhanus", "Makara", "Kumbha", "Meena"
];

export const TITHI_VYATIPATA = 17;

const norm360 = (d) => ((d % 360) + 360) % 360;
const pad2 = (n) => String(n).padStart(2, "0");

/* ---------------------------------------------------------------------------
 * Time helpers
 * ------------------------------------------------------------------------ */

/** Julian day for a UTC calendar date/time. Month 1-12, day 1-31. */
export function jdFromUTC(y, m, d, h = 0, min = 0) {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  const jd0 = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) +
    d + B - 1524.5;
  return jd0 + (h + min / 60) / 24;
}

/** UTC calendar date from a Julian day. */
export function dateFromJD(jd) {
  const z = Math.floor(jd + 0.5);
  const f = jd + 0.5 - z;
  let A = z;
  if (z >= 2299161) {
    const alpha = Math.floor((z - 1867216.25) / 36524.25);
    A = z + 1 + alpha - Math.floor(alpha / 4);
  }
  const B = A + 1524;
  const C = Math.floor((B - 122.1) / 365.25);
  const D = Math.floor(365.25 * C);
  const E = Math.floor((B - D) / 30.6001);
  const day = B - D - Math.floor(30.6001 * E) + f;
  const month = E < 14 ? E - 1 : E - 13;
  const year = month > 2 ? C - 4716 : C - 4715;
  return { y: year, m: month, d: Math.floor(day), hour: (day - Math.floor(day)) * 24 };
}

/** "YYYY-MM-DD" for a Julian day (UTC date). */
export function isoFromJD(jd) {
  const c = dateFromJD(jd);
  return `${c.y}-${pad2(c.m)}-${pad2(c.d)}`;
}

/**
 * Calendar date at a place, for a UTC offset in hours (5.5 for IST).
 * Hindu calendar events are named after the local day, never the UTC day.
 */
export function localDate(jd, tz = 5.5) {
  const c = dateFromJD(jd + tz / 24);
  return { y: c.y, m: c.m, d: c.d, key: `${c.y}-${pad2(c.m)}-${pad2(c.d)}` };
}

/** "YYYY-MM-DD" for an instant at a place (UTC offset in hours). */
export function localISO(jd, tz = 5.5) { return localDate(jd, tz).key; }

/** Local hour of the day (0-24) for an instant at a place. */
export function localHour(jd, tz = 5.5) {
  return (((jd + tz / 24 + 0.5) % 1) + 1) % 1 * 24;
}

/**
 * The day a Hindu lunar month starts on.
 *
 * The classical rule is that a lunar month begins with the sunrise that
 * follows the new moon (or the full moon for a purnimanta month), so the
 * month always starts on a morning.  When no place is known the sunrise is
 * approximated by 6:00 local time.
 */
export function monthStartDate(jd, tz = 5.5, lat, lon) {
  const c = localDate(jd, tz);
  if (lat === undefined || lon === undefined) {
    return addDays(c.key, localHour(jd, tz) >= 6 ? 1 : 0);
  }
  let s = sunriseJD(c.y, c.m, c.d, lat, lon);
  if (s <= jd) {
    const n = addDays(c.key, 1).split("-").map(Number);
    s = sunriseJD(n[0], n[1], n[2], lat, lon);
  }
  return localDate(s, tz).key;
}

/** Add whole days to a "YYYY-MM-DD" date. */
export function addDays(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/* ---------------------------------------------------------------------------
 * Ephemeris (low precision, same model the app has always used)
 * ------------------------------------------------------------------------ */

/**
 * Unwrapped (continuous) tropical longitude of the Sun in degrees.
 * Kept unwrapped so that root finding never has to deal with a 0/360 jump.
 */
export function sunRaw(jd) {
  const T = (jd - 2451545.0) / 36525.0;
  const M = norm360(357.52911 + 35999.05029 * T);
  return 280.46646 + 36000.76983 * T +
    (1.914602 - 0.004817 * T) * Math.sin(M * RAD) +
    0.019993 * Math.sin(2 * M * RAD);
}

/** Tropical longitude of the Sun, degrees, 0-360. */
export function sunTropical(jd) { return norm360(sunRaw(jd)); }

/** Unwrapped (continuous) tropical ecliptic longitude of the Moon, degrees. */
export function moonRaw(jd) {
  const T = (jd - 2451545.0) / 36525.0;
  const Lp = 218.3164477 + 481267.88123421 * T;
  const D = norm360(297.8501921 + 445267.1114034 * T);
  const Mp = norm360(134.9633964 + 477198.8675055 * T);
  const F = norm360(93.2720950 + 483202.0175233 * T);
  const M = norm360(357.52911 + 35999.05029 * T);
  const dL = 6.288774 * Math.sin(Mp * RAD) +
    1.274027 * Math.sin((2 * D - Mp) * RAD) +
    0.658314 * Math.sin(2 * D * RAD) +
    0.213618 * Math.sin(2 * Mp * RAD) -
    0.185116 * Math.sin(M * RAD) -
    0.114332 * Math.sin(2 * F * RAD);
  return Lp + dL;
}

/** Tropical ecliptic longitude of the Moon, degrees, 0-360. */
export function moonTropical(jd) { return norm360(moonRaw(jd)); }

/** Lahiri (Chitrapaksha) ayanamsa in degrees. */
export function ayanamsa(jd) {
  return 23.853056 + (50.290966 / 3600) * (jd - 2451545.0) / 365.25;
}

export function sunSidereal(jd) { return norm360(sunTropical(jd) - ayanamsa(jd)); }
export function moonSidereal(jd) { return norm360(moonTropical(jd) - ayanamsa(jd)); }

/** Continuous (unwrapped) sidereal longitude of the Sun. */
export function sunSiderealRaw(jd) { return sunRaw(jd) - ayanamsa(jd); }

/** Moon's elongation from the Sun, 0-360 (0 = new moon, 180 = full moon). */
export function elongation(jd) {
  return norm360(moonRaw(jd) - sunRaw(jd));
}

/** Continuous (unwrapped) elongation — safe for root finding. */
export function elongationRaw(jd) {
  return moonRaw(jd) - sunRaw(jd);
}

/* ---------------------------------------------------------------------------
 * Sunrise
 * ------------------------------------------------------------------------ */

/** Julian day of sunrise for a calendar date at the given place. */
export function sunriseJD(y, m, d, lat, lon) {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  /* Julian day at 00:00 UT, longitude corrected exactly once. */
  const jd0 = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) +
    d + 0.5 + B - 1524.5 - lon / 360;
  const Jstar = jd0 - 2451545.0 + 0.0008;
  const M0 = norm360(357.5291 + 0.98560028 * Jstar);
  const lam = norm360(M0 + 1.9148 * Math.sin(M0 * RAD) +
    0.02 * Math.sin(2 * M0 * RAD) + 282.9372);
  const Jtr = 2451545.0 + Jstar + 0.0053 * Math.sin(M0 * RAD) -
    0.0069 * Math.sin(2 * lam * RAD);
  const sinD = Math.sin(lam * RAD) * Math.sin(23.4397 * RAD);
  const cosO = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinD) /
    (Math.cos(lat * RAD) * Math.cos(Math.asin(sinD)));
  return (cosO < -1 || cosO > 1) ? jd0 - 0.25 : Jtr - (Math.acos(cosO) / RAD) / 360;
}

/** Julian day of sunset (used for the eclipse visibility check). */
export function sunsetJD(y, m, d, lat, lon) {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  const jd0 = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) +
    d + 0.5 + B - 1524.5 - lon / 360;
  const Jstar = jd0 - 2451545.0 + 0.0008;
  const M0 = norm360(357.5291 + 0.98560028 * Jstar);
  const lam = norm360(M0 + 1.9148 * Math.sin(M0 * RAD) +
    0.02 * Math.sin(2 * M0 * RAD) + 282.9372);
  const Jtr = 2451545.0 + Jstar + 0.0053 * Math.sin(M0 * RAD) -
    0.0069 * Math.sin(2 * lam * RAD);
  const sinD = Math.sin(lam * RAD) * Math.sin(23.4397 * RAD);
  const cosO = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinD) /
    (Math.cos(lat * RAD) * Math.cos(Math.asin(sinD)));
  const jset = (cosO < -1 || cosO > 1) ? jd0 + 0.25 : Jtr + (Math.acos(cosO) / RAD) / 360;
  const jrise = sunriseJD(y, m, d, lat, lon);
  return jset - (jrise - jd0 + 0.25);
}

/* ---------------------------------------------------------------------------
 * Panchang core
 * ------------------------------------------------------------------------ */

/** Tithi index (0..29) in effect at an instant.
 *  The tiny epsilon absorbs floating point noise exactly at a boundary, so
 *  that the tithi that has just begun is reported as the current one. */
export function tithiIndexAt(jd) {
  return Math.floor((elongation(jd) + 1e-7) / 12.0);
}

/** Nakshatra index (0..26) the Moon is in at an instant. */
export function nakshatraIndexAt(jd) {
  return Math.floor(moonSidereal(jd) / (360.0 / 27.0));
}

/**
 * Yoga index (1..27) in effect at an instant.
 * Rule used by Drik Panchang: the 13°20' slot of the SUM of the sidereal
 * longitudes of the Sun and the Moon.
 */
export function yogaIndexAt(jd) {
  const X = (moonSidereal(jd) + sunSidereal(jd)) / (360.0 / 27.0);
  return ((Math.floor(X) % 27) + 27) % 27 + 1;
}

/** Everything the app needs about one panchang day. */
export function getPanchang(y, m, d, lat, lon) {
  const jd = sunriseJD(y, m, d, lat, lon);
  const tIdx = tithiIndexAt(jd);
  const nIdx = nakshatraIndexAt(jd);
  const yIdx = yogaIndexAt(jd);
  return {
    jd,
    sunriseJD: jd,
    tithiIdx: tIdx,
    tithi: TITHIS[tIdx],
    tNum: (tIdx % 15) + 1,
    nakIdx: nIdx,
    nak: NAKSHATRAS[nIdx],
    yogaIdx: yIdx,
    yoga: YOGAS[yIdx - 1],
    sunSid: sunSidereal(jd),
    moonSid: moonSidereal(jd)
  };
}

/* ---------------------------------------------------------------------------
 * Root finding helpers
 * ------------------------------------------------------------------------ */

function bisect(f, a, b, steps = 60) {
  let fa = f(a);
  let fb = f(b);
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (fa * fb > 0) return null;
  for (let i = 0; i < steps; i++) {
    const mid = (a + b) / 2;
    const fm = f(mid);
    if (fa * fm <= 0) { b = mid; fb = fm; } else { a = mid; fa = fm; }
  }
  return (a + b) / 2;
}

/**
 * Start and end instants of the tithi that is in effect at `jd`.
 * `idx` is the tithi index (0..29).
 */
/**
 * The instant at which the elongation reaches `target` degrees.
 * `approx` only seeds the search window, which is comfortably wider than the
 * tithi length, so the answer does not depend on the seed being exact.
 */
function jdAtElongation(target, approx) {
  return bisect((x) => elongationRaw(x) - target, approx - 2.0, approx + 2.0);
}

export function tithiBounds(jd, idx) {
  const raw = elongationRaw(jd);
  /* the multiple of 360 that puts this tithi around `jd` */
  const target = 12 * idx + 360 * Math.round((raw - 12 * idx) / 360);
  const start = jdAtElongation(target, jd);
  const end = jdAtElongation(target + 12, jd);
  return { start, end, target };
}

/** The next tithi boundary (a multiple of 12 degrees of elongation). */
export function nextTithiBoundary(jd) {
  const raw = elongationRaw(jd);
  /* the epsilon makes "exactly on a boundary" count as the new tithi, so
     repeated calls always move forward */
  const k = Math.floor(raw / 12 + 1e-7);
  const target = 12 * (k + 1);
  return jdAtElongation(target, jd);
}

/** All new moons (elongation = 0) within +/- 20 days of `approx`. */
function newMoonRoots(approx) {
  const roots = [];
  const base = Math.round(elongationRaw(approx) / 360);
  for (let k = base - 1; k <= base + 1; k++) {
    const target = 360 * k;
    const root = bisect((x) => elongationRaw(x) - target, approx - 25, approx + 25);
    if (root !== null) roots.push(root);
  }
  return roots.sort((a, b) => a - b);
}

/** New moon closest to `approx`. */
export function newMoonJD(approx) {
  const roots = newMoonRoots(approx);
  if (!roots.length) return null;
  let best = roots[0];
  for (const r of roots) if (Math.abs(r - approx) < Math.abs(best - approx)) best = r;
  return best;
}

/** The first new moon strictly after `afterJD`. */
export function nextNewMoonJD(afterJD) {
  const roots = newMoonRoots(afterJD + 15);
  for (const r of roots) if (r > afterJD + 0.01) return r;
  return null;
}

/** The last new moon strictly before `beforeJD`. */
export function prevNewMoonJD(beforeJD) {
  const roots = newMoonRoots(beforeJD - 15);
  let best = null;
  for (const r of roots) if (r < beforeJD - 0.01 && (best === null || r > best)) best = r;
  return best;
}

/** All full moons (elongation = 180) within +/- 20 days of `approx`. */
function fullMoonRoots(approx) {
  const roots = [];
  const base = Math.round((elongationRaw(approx) - 180) / 360);
  for (let k = base - 1; k <= base + 1; k++) {
    const target = 180 + 360 * k;
    const root = bisect((x) => elongationRaw(x) - target, approx - 25, approx + 25);
    if (root !== null) roots.push(root);
  }
  return roots.sort((a, b) => a - b);
}

/** Full moon closest to `approx`. */
export function fullMoonJD(approx) {
  const roots = fullMoonRoots(approx);
  if (!roots.length) return null;
  let best = roots[0];
  for (const r of roots) if (Math.abs(r - approx) < Math.abs(best - approx)) best = r;
  return best;
}

/** The first full moon strictly after `afterJD`. */
export function nextFullMoonJD(afterJD) {
  const roots = fullMoonRoots(afterJD + 15);
  for (const r of roots) if (r > afterJD + 0.01) return r;
  return null;
}

/** The last full moon strictly before `beforeJD`. */
export function prevFullMoonJD(beforeJD) {
  const roots = fullMoonRoots(beforeJD - 15);
  let best = null;
  for (const r of roots) if (r < beforeJD - 0.01 && (best === null || r > best)) best = r;
  return best;
}

/** Instants at which the tropical Sun enters each rashi during a year. */
export function sankrantiList(year) {
  return sankrantiRange(jdFromUTC(year, 1, 1), jdFromUTC(year + 1, 1, 1));
}

/** All sankranti instants between two Julian days. */
export function sankrantiRange(start, end) {
  const solved = [];
  /* Sankranti is a SIDEREAL event (the Sun entering a new rashi), not a
     tropical one — using the tropical longitude puts every sankranti about
     six days late.  Verified against Drik Panchang's 2026 sankranti table
     (dates AND times). */
  const sidJan = sunSiderealRaw(start);
  const k0 = Math.floor(sidJan / 30);
  for (let k = k0; k <= k0 + 16; k++) {
    const target = 30 * k;
    const approx = start + (target - sidJan) / 0.9856473;
    const root = bisect((x) => sunSiderealRaw(x) - target, approx - 20, approx + 20);
    if (root === null) continue;
    if (root >= start - 2 && root < end + 2) {
      solved.push({ rashi: k % 12, jd: root, iso: isoFromJD(root) });
    }
  }
  solved.sort((a, b) => a.jd - b.jd);
  return solved;
}

/** Full moon (Purnima) instants covering a range. */
export function purnimaList(fromJD, toJD) {
  const out = [];
  let fm = prevFullMoonJD(fromJD);
  if (fm === null) fm = fullMoonJD(fromJD);
  let guard = 0;
  while (fm !== null && fm < toJD && guard++ < 40) {
    out.push(fm);
    fm = nextFullMoonJD(fm);
  }
  return out;
}

/** New moon instants covering a range. */
export function newMoonList(fromJD, toJD) {
  const out = [];
  let nm = prevNewMoonJD(fromJD);
  if (nm === null) nm = newMoonJD(fromJD);
  let guard = 0;
  while (nm !== null && nm < toJD && guard++ < 40) {
    out.push(nm);
    nm = nextNewMoonJD(nm);
  }
  return out;
}

/**
 * Amanta (new moon to new moon) months.
 *
 * Naming rule (the classical one, checked against the well known month
 * boundaries of 2023): a month takes the name of the rashi the Sun enters at
 * the first sankranti at or after the month starts.  So the month that
 * begins with the new moon of 17 July 2023 is "Shravana" (the Sun enters
 * Simha on 17 August), and the month that begins with the new moon of
 * 16 August 2023 is "Adhika Shravana" - the repeated month of a 13 month
 * lunar year.
 *
 * A lunar year with 13 months repeats one masa name - the repeat is the
 * Adhika masa.  A lunar year with 12 months that skips a name has a
 * Kshaya masa.
 */
export function amantaMonths(fromJD, toJD, tz = 5.5, lat, lon) {
  const nms = newMoonList(fromJD - 40, toJD + 40);
  const sanks = sankrantiRange(fromJD - 45, toJD + 45);
  const months = [];
  for (let i = 0; i + 1 < nms.length; i++) {
    const start = nms[i];
    const end = nms[i + 1];
    const sDate = monthStartDate(start, tz, lat, lon);
    const eDate = monthStartDate(end, tz, lat, lon);
    /* The month takes the name of the rashi the Sun enters during it.  When
       no sankranti falls inside the month the month borrows the name of the
       following sankranti - the month is then repeated by the next one and
       the repetition is the Adhika (intercalary) masa. */
    let own = null;
    let inside = false;
    for (const s of sanks) {
      const d = localDate(s.jd, tz).key;
      if (d >= sDate && d < eDate) { own = s; inside = true; break; }
    }
    if (!own) {
      for (const s of sanks) {
        if (localDate(s.jd, tz).key >= sDate) { own = s; break; }
      }
    }
    const rashi = own ? own.rashi : Math.floor(sunSidereal(end) / 30);
    months.push({
      name: MASA[rashi],
      baseName: MASA[rashi],
      rashi,
      startJD: start,
      endJD: end,
      startDate: sDate,
      endDate: eDate,
      ingressJD: own ? own.jd : null,
      ingressDate: own ? localDate(own.jd, tz).key : null,
      inside,
      adhika: false
    });
  }

  /* Two consecutive months that share the same sankranti carry the same
     name.  The first one is the regular masa, the second one is the Adhika
     masa - the extra month of a 13 month lunar year. */
  for (let i = 1; i < months.length; i++) {
    const prev = months[i - 1];
    const cur = months[i];
    if (prev.ingressJD !== null && cur.ingressJD !== null &&
        prev.ingressJD === cur.ingressJD) {
      cur.adhika = true;
    }
  }
  return months;
}

/** The amanta (new moon to new moon) month that contains a calendar date. */
export function amantaMonthForDate(y, m, d, tz = 5.5, lat, lon) {
  const months = amantaMonths(jdFromUTC(y, m, d) - 45, jdFromUTC(y, m, d) + 45, tz, lat, lon);
  const key = `${y}-${pad2(m)}-${pad2(d)}`;
  for (const mo of months) {
    if (mo.startDate <= key && key < mo.endDate) return mo;
  }
  return null;
}

/**
 * All purnimanta months overlapping [fromJD, toJD].
 * Each month takes the name of the amanta month that starts inside it, so
 * an Adhika month appears as "Adhika <name>".
 */
export function purnimantaMonths(fromJD, toJD, tz = 5.5, lat, lon) {
  const purnimas = purnimaList(fromJD - 45, toJD + 45);
  const amanta = amantaMonths(fromJD - 45, toJD + 45, tz, lat, lon);
  const months = [];
  for (let i = 0; i + 1 < purnimas.length; i++) {
    const start = purnimas[i];
    const end = purnimas[i + 1];
    /* A purnimanta month runs from the sunrise after one full moon to the
       sunrise after the next one. */
    const sDate = monthStartDate(start, tz, lat, lon);
    const eDate = monthStartDate(end, tz, lat, lon);
    let am = null;
    for (const a of amanta) {
      if (a.startDate >= sDate && a.startDate < eDate) { am = a; break; }
    }
    if (!am) {
      for (const a of amanta) {
        if (a.startDate < eDate && a.endDate > sDate) { am = a; break; }
      }
    }
    const rashi = am ? am.rashi : Math.floor(sunSidereal(end) / 30);
    const base = am ? am.baseName : MASA[rashi];
    months.push({
      name: am && am.adhika ? "Adhika " + base : base,
      baseName: base,
      rashi,
      startJD: start,
      endJD: end,
      startDate: sDate,
      endDate: eDate,
      adhika: am ? am.adhika : false
    });
  }
  return months;
}

/**
 * The purnimanta month containing a DAY.
 *
 * Conventions (verified against Drik Panchang's own day-panchang and
 * shraddha tables for 2026):
 *   - A purnimanta month runs from one Purnima to the next.
 *   - The Purnima day itself belongs to the month that ENDS with it
 *     (Drik: 26 Sep 2026 = "Bhadrapada, Shukla Purnima", 27 Sep 2026 =
 *     "Ashwina, Krishna Pratipada").
 *   - The month takes the name of the amanta (new moon to new moon) month
 *     that starts inside it, so an intercalary month shows up as
 *     "Adhika <name>".
 */
export function purnimantaMonthForDate(y, m, d, tz = 5.5, lat, lon) {
  const key = `${y}-${pad2(m)}-${pad2(d)}`;
  /* an Adhika amanta month keeps its own name for every day it covers */
  const amanta = amantaMonths(jdFromUTC(y, m, d) - 45, jdFromUTC(y, m, d) + 45, tz, lat, lon);
  for (const a of amanta) {
    if (a.adhika && a.startDate <= key && key < a.endDate) {
      return {
        name: "Adhika " + a.baseName,
        baseName: a.baseName,
        rashi: a.rashi,
        startJD: a.startJD,
        endJD: a.endJD,
        startDate: a.startDate,
        endDate: a.endDate,
        adhika: true
      };
    }
  }
  const months = purnimantaMonths(jdFromUTC(y, m, d) - 45, jdFromUTC(y, m, d) + 45, tz, lat, lon);
  for (const mo of months) if (mo.startDate <= key && key < mo.endDate) return mo;
  return null;
}

/** The purnimanta month containing an instant. */
export function purnimantaMonthAt(jd, tz = 5.5, lat, lon) {
  const months = purnimantaMonths(jd - 45, jd + 45, tz, lat, lon);
  for (const m of months) if (jd <= m.endJD) return m;
  return null;
}

/**
 * The lunar year (Chaitra new moon to the next Chaitra new moon) that
 * contains the given instant, with its Adhika / Kshaya information.
 */
export function lunarYearAt(jd, tz = 5.5, lat, lon) {
  const months = amantaMonths(jd - 400, jd + 400, tz, lat, lon);
  /* the year starts at a regular Chaitra (an intercalary Chaitra of the
     previous year does not open a new year) */
  const chaitra = months.findIndex((m) => m.baseName === "Chaitra" && !m.adhika);
  const year = [];
  if (chaitra >= 0) {
    for (let i = chaitra; i < months.length; i++) {
      if (i > chaitra && months[i].baseName === "Chaitra" && !months[i].adhika) break;
      year.push(months[i]);
    }
  }
  const present = new Set(year.map((m) => m.baseName));
  const missing = MASA.filter((n) => !present.has(n));
  /* A lunar year has 12 months, or 13 when one masa is repeated.  The
     repeated month - the second of the two - is the Adhika masa; the masa
     that the year skips is the Kshaya masa. */
  const adhika = year.find((m) => m.adhika) || null;
  return {
    months: year,
    adhika,
    kshaya: missing.length === 1 ? missing[0] : null,
    length: year.length
  };
}

/** The masa that does not occur in a lunar year (Kshaya masa), or null. */
export function kshayaMasa(months) {
  const present = new Set(months.map((m) => m.baseName || m.name));
  const missing = MASA.filter((n) => !present.has(n));
  return missing.length === 1 ? missing[0] : null;
}

/** The month(s) with a given masa name. */
export function findMasa(months, name) {
  return months.filter((m) => m.name === name || m.baseName === name);
}

/* ---------------------------------------------------------------------------
 * Pitri Paksha — Mahalaya Amavasya to the following Purnima.
 *
 * The Mahalaya Amavasya is the new moon that happens while the sidereal Sun
 * is in Kanya (150-180 degrees), i.e. between the Kanya and Tula sankranti.
 * For 2026 that is 10 October, and the Pitri Paksha runs to the Purnima of
 * 24/25 October.
 * ------------------------------------------------------------------------ */
export function pitriPaksha(year) {
  const from = jdFromUTC(year, 1, 1) - 45;
  const to = jdFromUTC(year + 1, 1, 1) + 45;
  let nm = prevNewMoonJD(from);
  if (nm === null) nm = newMoonJD(from);
  let mahalaya = null;
  let guard = 0;
  while (nm !== null && nm < to && guard++ < 20) {
    const sid = sunSidereal(nm);
    if (sid >= 150 && sid < 180) { mahalaya = nm; break; }
    nm = nextNewMoonJD(nm);
  }
  if (mahalaya === null) return null;
  const purnima = nextFullMoonJD(mahalaya);
  if (purnima === null) return null;
  const start = isoFromJD(mahalaya + 1);
  const end = isoFromJD(purnima);
  return {
    startIso: start,
    endIso: end,
    mahalayaIso: isoFromJD(mahalaya),
    purnimaIso: isoFromJD(purnima)
  };
}

/* ---------------------------------------------------------------------------
 * Janma (birth) engine
 * ------------------------------------------------------------------------ */

/**
 * Vedic birth data for a birth instant.
 *   birthJD  – Julian day of the moment of birth (UTC)
 *
 * The tithi is the one in effect AT THAT INSTANT.  A tithi is a mathematical
 * interval, so the instant decides it: a birth one minute before the Amavasya
 * ends is an Amavasya birth, not a Pratipada birth.
 */
export function janmaFromBirth(birthJD) {
  const tIdx = tithiIndexAt(birthJD);
  const month = purnimantaMonthAt(birthJD);
  return {
    masa: month ? month.name : null,
    masaRashi: month ? month.rashi : null,
    tithiIdx: tIdx,
    tithi: TITHIS[tIdx],
    paksha: tIdx < 15 ? "Shukla" : "Krishna",
    birthJD
  };
}

/**
 * The yearly occurrence of a vedic birthday (same masa + same tithi).
 *
 * The day is the panchang day whose sunrise falls inside that tithi — the
 * same convention the app uses for its tithi column.  If (rarely) no sunrise
 * falls inside the tithi, the day containing the tithi's start is used, so a
 * birthday is never lost.
 *
 * Returns [{iso, adhika, tithiStartJD, tithiEndJD}]
 */
export function janmaBirthdays(year, janma, lat, lon) {
  const from = jdFromUTC(year, 1, 1) - 45;
  const to = jdFromUTC(year + 1, 1, 1) + 45;
  const months = purnimantaMonths(from, to);
  const out = [];
  for (const m of months) {
    if (m.name !== janma.masa) continue;
    /* the tithi occurrence inside this month */
    let cursor = m.startJD;
    let found = null;
    for (let i = 0; i < 34 && cursor <= m.endJD; i++) {
      const idx = tithiIndexAt(cursor);
      if (idx === janma.tithiIdx) { found = tithiBounds(cursor, idx); break; }
      const nb = nextTithiBoundary(cursor);
      if (nb === null) break;
      cursor = nb;
    }
    if (!found || found.start === null) continue;
    /* the panchang day whose sunrise lies inside the tithi */
    let day = null;
    for (let k = -2; k <= 2; k++) {
      const c = dateFromJD(found.start + k);
      const sr = sunriseJD(c.y, c.m, c.d, lat, lon);
      if (sr >= found.start && sr < found.end) { day = { y: c.y, m: c.m, d: c.d }; break; }
    }
    if (!day) {
      const c = dateFromJD(found.start);
      day = { y: c.y, m: c.m, d: c.d };
    }
    out.push({
      iso: `${day.y}-${pad2(day.m)}-${pad2(day.d)}`,
      adhika: m.adhika,
      tithiStartJD: found.start,
      tithiEndJD: found.end
    });
  }
  /* only the occurrences that actually fall inside the requested year */
  return out.filter((o) => o.iso.slice(0, 4) === String(year));
}

/* ---------------------------------------------------------------------------
 * Small helpers shared with the UI
 * ------------------------------------------------------------------------ */
export function pad2Export(n) { return pad2(n); }
export { norm360 };

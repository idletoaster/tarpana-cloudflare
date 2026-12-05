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

import { SOLAR_ECLIPSES, LUNAR_ECLIPSES } from "./eclipse-data.js";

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
  /* 0 = Sunday */
  const dow = ((z + 1) % 7 + 7) % 7;
  return { y: year, m: month, d: Math.floor(day), hour: (day - Math.floor(day)) * 24, dow };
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
export function pitriPaksha(year, tz = 5.5, lat, lon) {
  /* The Mahalaya Amavasya is the Amavasya of the Krishna paksha of the
     Ashwin (purnimanta) month - it is the new moon that opens the second
     half of that month.  For 2026 that is 10 October and the Pitri Paksha
     runs up to the Purnima of 24/25 October. */
  const from = jdFromUTC(year, 1, 1) - 220;
  const to = jdFromUTC(year + 1, 1, 1) + 220;
  const months = purnimantaMonths(from, to, tz, lat, lon);
  for (const mo of months) {
    if (mo.baseName !== "Ashwin") continue;
    /* the new moons inside this month - the last one opens the Krishna paksha */
    const nms = newMoonList(mo.startJD - 2, mo.endJD + 2);
    let mahalaya = null;
    for (const nm of nms) {
      if (nm > mo.startJD && nm < mo.endJD) mahalaya = nm;
    }
    if (mahalaya === null) continue;
    if (localDate(mahalaya, tz).y !== year) continue;
    const purnima = nextFullMoonJD(mahalaya);
    if (purnima === null) continue;
    return {
      startIso: localISO(mahalaya, tz),
      endIso: localISO(purnima, tz),
      mahalayaIso: localISO(mahalaya, tz),
      purnimaIso: localISO(purnima, tz),
      startJD: mahalaya,
      endJD: purnima
    };
  }
  return null;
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
export function janmaFromBirth(birthJD, tz = 5.5, lat, lon) {
  const tIdx = tithiIndexAt(birthJD);
  /* The tithi belongs to the exact instant of birth, but the lunar month is
     the one of the local calendar day of the birth (same convention as the
     "Masa" column of the app). */
  const local = localDate(birthJD, tz);
  const month = purnimantaMonthForDate(local.y, local.m, local.d, tz, lat, lon);
  return {
    masa: month ? month.baseName : null,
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
export function janmaBirthdays(year, janma, lat, lon, tz = 5.5) {
  const from = jdFromUTC(year, 1, 1) - 45;
  const to = jdFromUTC(year + 1, 1, 1) + 45;
  const months = purnimantaMonths(from, to, tz, lat, lon);
  const out = [];
  for (const m of months) {
    if (m.baseName !== janma.masa) continue;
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
 * Eclipses
 *
 * The catalogue (NASA / Fred Espenak) gives every solar and lunar eclipse of
 * 2001-2100 together with the point of greatest eclipse.  Visibility from a
 * place is decided from that geographic information:
 *
 *   - Solar: the penumbra covers a region roughly 3400 km wide around the
 *     central line.  A place sees a partial eclipse when it lies inside that
 *     region, and a central (total / annular) eclipse when it lies on the
 *     path itself.  The reach shrinks for grazing eclipses (large gamma).
 *   - Lunar: a lunar eclipse is visible wherever the Moon is above the
 *     horizon while the eclipse is in progress, so the Moon's altitude at the
 *     moment of greatest eclipse decides it.
 * ------------------------------------------------------------------------- */

/** Espenak's Delta-T polynomial (seconds) for the 2001-2100 catalogue. */
export function deltaTSeconds(year) {
  const t = year - 2000;
  return 62.92 + 0.32217 * t + 0.005589 * t * t;
}

/** Julian day of a catalogue entry (the catalogue times are TD). */
function catalogueJD(dateStr, timeStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm, ss] = timeStr.split(":").map(Number);
  return jdFromUTC(y, m, d, hh, mm, ss) - deltaTSeconds(y) / 86400;
}

/** Great-circle distance in km between two points. */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const p1 = lat1 * RAD, p2 = lat2 * RAD;
  const dp = (lat2 - lat1) * RAD;
  const dl = (lon2 - lon1) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The Sun's obliquity, in degrees. */
function obliquity(jd) {
  return 23.439291 - 0.0130042 * (jd - 2451545) / 36525;
}

/** Altitude of the Sun above the horizon, in degrees. */
export function sunAltitude(jd, lat, lon) {
  const lam = sunRaw(jd) * RAD;
  const eps = obliquity(jd) * RAD;
  const ra = Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam));
  const dec = Math.asin(Math.sin(lam) * Math.sin(eps));
  const gmst = 280.46061837 + 360.98564736629 * (jd - 2451545);
  const lst = (gmst + lon) * RAD;
  const phi = lat * RAD;
  const H = lst - ra;
  const sinAlt = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H);
  return Math.asin(Math.max(-1, Math.min(1, sinAlt))) / RAD;
}

/**
 * Altitude of the Moon above the horizon, in degrees.
 * The Moon's ecliptic latitude is ignored (it is at most +-5.1 degrees and
 * only matters close to the horizon), which is plenty for a visibility test.
 */
export function moonAltitude(jd, lat, lon) {
  const lam = moonRaw(jd) * RAD;
  const eps = obliquity(jd) * RAD;
  const ra = Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam));
  const dec = Math.asin(Math.sin(lam) * Math.sin(eps));
  /* Greenwich mean sidereal time in degrees */
  const gmst = 280.46061837 + 360.98564736629 * (jd - 2451545);
  const lst = (gmst + lon) * RAD;
  const phi = lat * RAD;
  const sinAlt = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(lst - ra);
  return Math.asin(Math.max(-1, Math.min(1, sinAlt))) / RAD;
}

/** All solar eclipses of a calendar year. */
export function solarEclipses(year) {
  return SOLAR_ECLIPSES
    .filter((e) => e[0].slice(0, 4) === String(year))
    .map((e) => ({
      jd: catalogueJD(e[0], e[1]),
      date: e[0],
      type: e[2],
      gamma: e[3],
      magnitude: e[4],
      lat: e[5],
      lon: e[6],
      width: e[7]
    }));
}

/** All lunar eclipses of a calendar year. */
export function lunarEclipses(year) {
  return LUNAR_ECLIPSES
    .filter((e) => e[0].slice(0, 4) === String(year))
    .map((e) => ({
      jd: catalogueJD(e[0], e[1]),
      date: e[0],
      type: e[2],
      gamma: e[3],
      magnitude: e[4],
      lat: e[5],
      lon: e[6]
    }));
}

const SOLAR_TYPE_LABEL = {
  T: "Total Solar Eclipse",
  A: "Annular Solar Eclipse",
  H: "Hybrid Solar Eclipse",
  P: "Partial Solar Eclipse"
};

const LUNAR_TYPE_LABEL = {
  T: "Total Lunar Eclipse",
  P: "Partial Lunar Eclipse",
  N: "Penumbral Lunar Eclipse"
};

/** Azimuth of the Sun at a place and time, in degrees from north. */
export function sunAzimuth(jd, lat, lon) {
  const lam = sunRaw(jd) * RAD;
  const eps = obliquity(jd) * RAD;
  const ra = Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam));
  const dec = Math.asin(Math.sin(lam) * Math.sin(eps));
  const gmst = 280.46061837 + 360.98564736629 * (jd - 2451545);
  const lst = (gmst + lon) * RAD;
  const phi = lat * RAD;
  const H = lst - ra;
  const y = -Math.sin(H);
  const x = Math.tan(phi) * Math.cos(dec) - Math.sin(dec) * Math.cos(H);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Initial great-circle bearing from one point to another, in degrees. */
function bearing(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD;
  const dl = (lon2 - lon1) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** The point of the earth where the sun is at the zenith. */
export function subSolarPoint(jd) {
  const lam = sunRaw(jd) * RAD;
  const eps = obliquity(jd) * RAD;
  const ra = Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam));
  const dec = Math.asin(Math.sin(lam) * Math.sin(eps));
  const gmst = 280.46061837 + 360.98564736629 * (jd - 2451545);
  let lon = (ra - gmst * RAD) / RAD;
  lon = (((lon + 180) % 360) + 360) % 360 - 180;
  return { lat: dec / RAD, lon };
}

/**
 * Distance of a place from the central line of a solar eclipse, in km.
 * The central line is taken as the great circle through the point of
 * greatest eclipse, running perpendicular to the line from the sub-solar
 * point to that point - which is the direction in which the shadow sweeps.
 */
export function crossTrackKm(lat, lon, eclLat, eclLon, jd) {
  const sub = subSolarPoint(jd);
  const pathBearing = (bearing(sub.lat, sub.lon, eclLat, eclLon) + 90) % 360;
  /* a helper point one degree along the path */
  const p = eclLat * RAD;
  const b = pathBearing * RAD;
  const delta = 1 * RAD;                       /* one degree, in radians */
  const helperLat = eclLat + (Math.cos(b) * delta) / RAD;
  const helperLon = eclLon + (Math.sin(b) * delta / Math.max(0.05, Math.cos(p))) / RAD;
  const R = 6371.0088;
  const d13 = distanceKm(eclLat, eclLon, lat, lon) / R;
  const th12 = bearing(eclLat, eclLon, helperLat, helperLon) * RAD;
  const th13 = bearing(eclLat, eclLon, lat, lon) * RAD;
  const s = Math.sin(d13) * Math.sin(th13 - th12);
  return Math.abs(Math.asin(Math.max(-1, Math.min(1, s)))) * R;
}

/**
 * The eclipses of one local calendar day that are visible from a place.
 *
 * Returns [{kind, label, type, jd, central, magnitude, distanceKm}]
 */
export function visibleEclipses(y, m, d, lat, lon, tz = 5.5) {
  const key = `${y}-${pad2(m)}-${pad2(d)}`;
  const out = [];
  for (const e of solarEclipses(y)) {
    if (localDate(e.jd, tz).key !== key) continue;
    /* the eclipse can only be seen where the sun is above the horizon;
       the solar eclipse itself lasts a few hours */
    let best = -90;
    for (let k = -3; k <= 3; k++) {
      const alt = sunAltitude(e.jd + k / 24, lat, lon);
      if (alt > best) best = alt;
    }
    if (best < 0) continue;
    const dist = distanceKm(lat, lon, e.lat, e.lon);
    const cross = crossTrackKm(lat, lon, e.lat, e.lon, e.jd);
    /* the penumbra shrinks as the shadow axis grazes the earth */
    const reach = 4200 * (Math.abs(e.gamma) < 0.9
      ? 1
      : Math.sqrt(Math.max(0, 1 - ((Math.abs(e.gamma) - 0.9) / 0.67) ** 2)));
    if (cross > reach) continue;
    const central = e.width !== null && e.type !== "P" && cross <= e.width / 2 + 150;
    out.push({
      kind: "solar",
      type: e.type,
      label: central
        ? SOLAR_TYPE_LABEL[e.type]
        : (e.type === "P" ? SOLAR_TYPE_LABEL[e.type] : "Partial " + SOLAR_TYPE_LABEL[e.type].replace(" Solar", "")),
      central,
      magnitude: e.magnitude,
      jd: e.jd,
      distanceKm: Math.round(dist),
      crossTrackKm: Math.round(cross),
      sunAltitude: Math.round(best)
    });
  }
  for (const e of lunarEclipses(y)) {
    if (localDate(e.jd, tz).key !== key) continue;
    /* the eclipse is visible wherever the Moon is above the horizon while
       the eclipse is in progress - the partial phase lasts a few hours */
    let best = -90;
    for (let k = -8; k <= 8; k++) {
      const alt = moonAltitude(e.jd + k / 24, lat, lon);
      if (alt > best) best = alt;
    }
    if (best < 0) continue;
    out.push({
      kind: "lunar",
      type: e.type,
      label: LUNAR_TYPE_LABEL[e.type],
      central: false,
      magnitude: e.magnitude,
      jd: e.jd,
      altitude: Math.round(best)
    });
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * Everything the UI and the feeds need for one panchang day
 * ------------------------------------------------------------------------- */

/**
 * All vedic facts of one calendar day in one place, so that the page and
 * the calendar feed always describe a day identically.
 *
 * opts.janma  - {masa, tithiIdx} of a stored janma; the day then carries the
 *               vedic birthday flag.
 */
export function dayFeatures(y, m, d, lat, lon, tz = 5.5, opts = {}) {
  const key = `${y}-${pad2(m)}-${pad2(d)}`;
  const pan = getPanchang(y, m, d, lat, lon);
  const yogaIdx = pan.yogaIdx;
  const purn = purnimantaMonthForDate(y, m, d, tz, lat, lon);
  const amant = amantaMonthForDate(y, m, d, tz, lat, lon);

  /* sankranti on this local date */
  let sankranti = null;
  for (const s of sankrantiRange(jdFromUTC(y, m, d) - 40, jdFromUTC(y, m, d) + 40)) {
    if (localDate(s.jd, tz).key === key) {
      sankranti = { rashi: s.rashi, name: MASA[s.rashi], jd: s.jd };
      break;
    }
  }

  /* Pitri Paksha - the Mahalaya Amavasya up to the following Purnima */
  let pitri = false;
  const pp = pitriPaksha(y, tz, lat, lon) || pitriPaksha(y - 1, tz, lat, lon);
  if (pp && key >= pp.startIso && key <= pp.endIso) pitri = true;

  const eclipses = visibleEclipses(y, m, d, lat, lon, tz);

  const tithiIdx = pan.tNum !== undefined ? pan.tNum : TITHIS.indexOf(pan.tithi);
  return {
    date: key,
    y, m, d,
    weekday: dateFromJD(jdFromUTC(y, m, d)).dow,
    tithi: pan.tithi,
    tithiIdx,
    nakshatra: pan.nak,
    nakshatraIdx: pan.nakIdx,
    yogaIdx,
    yoga: YOGAS[yogaIdx - 1],
    vyatipata: yogaIdx === YOGA_VYATIPATA,
    masa: purn ? purn.name : null,
    masaBase: purn ? purn.baseName : null,
    masaAdhika: purn ? !!purn.adhika : false,
    amantaMasa: amant ? amant.name : null,
    amavasya: pan.tithi === "Amavasya",
    purnima: pan.tithi === "Purnima",
    sankranti,
    pitriPaksha: pitri,
    eclipses
  };
}

/* ---------------------------------------------------------------------------
 * The two day classifications used by the app and by the calendar feeds
 * ------------------------------------------------------------------------- */

/**
 * The reasons a day is NOT suitable for sesame tarpana.
 *
 *   - Sunday with Saptami tithi
 *   - Friday with a Nanda tithi (1st, 6th or 11th)
 *   - Sunday with the Moon in Bharani, Krittika or Magha nakshatra
 *   - the person's Gregorian birthday
 *   - the vedic birthday (same masa + same tithi as the birth)
 *   - Vyatipata yoga
 */
export function restrictedReasons(f, opts = {}) {
  const r = [];
  const tithiNum = (f.tithiIdx % 15) + 1;
  if (f.weekday === 0 && tithiNum === 7) r.push("Sunday + Saptami Tithi");
  if (f.weekday === 5 && (tithiNum === 1 || tithiNum === 6 || tithiNum === 11)) {
    r.push("Friday + Nanda Tithi (" + f.tithi + ")");
  }
  if (f.weekday === 0 && ["Bharani", "Krittika", "Magha"].indexOf(f.nakshatra) >= 0) {
    r.push("Sunday + " + f.nakshatra + " Nakshatra");
  }
  if (opts.useBday && f.m === opts.month && f.d === opts.day) r.push("Gregorian Birthday");
  if (opts.janma && opts.janma.days && opts.janma.days[f.date]) {
    r.push("Janma Tithi — " + opts.janma.masa + " " + f.tithi);
  }
  if (f.vyatipata) r.push("Vyatipata Yoga");
  return r;
}

/**
 * The special days of the vedic calendar: Amavasya, Purnima, the day of a
 * Sankranti, the Pitri Paksha and any eclipse visible from the place.
 */
export function auspiciousReasons(f) {
  const r = [];
  if (f.amavasya) r.push("Amavasya");
  if (f.purnima) r.push("Purnima");
  if (f.sankranti) r.push(f.sankranti.name + " Sankranti");
  if (f.pitriPaksha) r.push("Pitri Paksha");
  for (const e of f.eclipses) {
    r.push(e.label + (e.kind === "solar" && e.central ? " (visible from here)" : ""));
  }
  return r;
}

/* ---------------------------------------------------------------------------
 * Small helpers shared with the UI
 * ------------------------------------------------------------------------ */
export function pad2Export(n) { return pad2(n); }
export { norm360 };

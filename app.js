/* =============================================================================
 * Tarpana Restriction Calendar — client logic
 *
 * The panchang calculation (tithi + nakshatra at sunrise, Lahiri ayanamsa) is
 * implemented locally so that:
 *   1. the app has no third-party runtime dependency (works offline, no CDN),
 *   2. the table shown here and the /calendar.ics feed produced by the
 *      Cloudflare Worker are computed with identical maths and therefore
 *      always agree.
 *
 * NOTE: the sunrise Julian Day must subtract the longitude correction
 * exactly once. Subtracting it twice (as the original code did) puts sunrise
 * ~5h early and shifts the tithi by one step on roughly a third of all days.
 * ========================================================================== */

(function () {
  "use strict";

  window.onerror = function (msg, url, line) {
    var st = document.getElementById("status");
    if (st) st.textContent = "JS Error (line " + line + "): " + msg;
  };

  var TITHIS = [
    "Shukla Pratipada", "Shukla Dwitiya", "Shukla Tritiya", "Shukla Chaturthi",
    "Shukla Panchami", "Shukla Shashthi", "Shukla Saptami", "Shukla Ashtami",
    "Shukla Navami", "Shukla Dashami", "Shukla Ekadashi", "Shukla Dwadashi",
    "Shukla Trayodashi", "Shukla Chaturdashi", "Purnima",
    "Krishna Pratipada", "Krishna Dwitiya", "Krishna Tritiya", "Krishna Chaturthi",
    "Krishna Panchami", "Krishna Shashthi", "Krishna Saptami", "Krishna Ashtami",
    "Krishna Navami", "Krishna Dashami", "Krishna Ekadashi", "Krishna Dwadashi",
    "Krishna Trayodashi", "Krishna Chaturdashi", "Amavasya"
  ];

  var NAKSHATRAS = [
    "Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra",
    "Punarvasu", "Pushya", "Ashlesha", "Magha", "Purva Phalguni", "Uttara Phalguni",
    "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha",
    "Mula", "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta",
    "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati"
  ];

  var RAD = Math.PI / 180;
  var GEOCODE_API = "https://geocoding-api.open-meteo.com/v1/search";
  var DRIP_PANCHANG = "https://www.drikpanchang.com/panchang/day-panchang.html?date=";

  /* Common abbreviations people type after a city name. */
  var REGION_ALIASES = {
    "uk": "united kingdom", "gb": "united kingdom", "great britain": "united kingdom",
    "usa": "united states", "us": "united states", "u.s.": "united states",
    "uae": "united emirates", "nz": "new zealand", "nl": "netherlands"
  };

  var currentRows = [];
  var currentAddress = "";

  /* ---------------------------------------------------------------------------
   * Theme — dark by default, remembered per browser.
   * The <html data-theme> attribute is already set by the small inline
   * script in <head> (before first paint); this code only keeps the button
   * label and the browser UI colour in sync and persists the choice.
   * ------------------------------------------------------------------------ */
  var THEME_KEY = "tarpana-theme";
  var THEME_UI = { dark: "#191310", light: "#fffbeb" };

  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  }

  function applyTheme(theme, persist) {
    document.documentElement.setAttribute("data-theme", theme);

    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_UI[theme]);

    var btn = document.getElementById("themeToggle");
    if (btn) {
      var toLight = theme === "dark";
      btn.textContent = toLight ? "☀️ Light" : "🌙 Dark";
      var label = toLight ? "Switch to light theme" : "Switch to dark theme";
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.setAttribute("aria-pressed", toLight ? "false" : "true");
    }

    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch (e) { /* storage blocked — theme still applies for this page */ }
    }
  }

  function toggleTheme() {
    applyTheme(currentTheme() === "dark" ? "light" : "dark", true);
  }

  function norm360(d) {
    return ((d % 360) + 360) % 360;
  }

  function setStatus(text) {
    var st = document.getElementById("status");
    if (st) st.textContent = text;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  /* ---------------------------------------------------------------------------
   * Geocoding — Open-Meteo geocoding API.
   * The API is queried with the CITY NAME ONLY (a query such as
   * "London, UK" returns no results), then the region typed by the user is
   * used to pick the right match from the returned list.
   * ------------------------------------------------------------------------ */
  function geocodeCity(query) {
    var clean = (query || "").trim();
    if (!clean) return Promise.reject(new Error("Please enter a city."));

    var parts = clean.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    var city = parts[0];
    var regionTokens = parts.slice(1).join(" ").toLowerCase().split(/\s+/).filter(Boolean);

    var url = GEOCODE_API + "?name=" + encodeURIComponent(city) +
      "&count=10&language=en&format=json";

    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("Location lookup failed (HTTP " + res.status + ")");
      return res.json();
    }).then(function (data) {
      if (!data.results || !data.results.length) {
        throw new Error("City not found. Try 'City, State, Country'.");
      }

      var best = data.results[0];
      var bestScore = -1;

      data.results.forEach(function (it) {
        var score = 0;
        var name = (it.name || "").toLowerCase();
        var admin = (it.admin1 || "").toLowerCase();
        var country = (it.country || "").toLowerCase();

        if (name === city.toLowerCase()) score += 5;

        regionTokens.forEach(function (tok) {
          var full = REGION_ALIASES[tok] || tok;
          if (admin && (admin === full || admin.indexOf(full) === 0)) score += 3;
          if (country && (country === full || country.indexOf(full) === 0)) score += 3;
        });

        if (score > bestScore) {
          bestScore = score;
          best = it;
        }
      });

      return {
        address: [best.name, best.admin1, best.country].filter(Boolean).join(", "),
        lat: best.latitude,
        lon: best.longitude,
        tz: best.timezone || "UTC",
        countryCode: best.country_code || ""
      };
    });
  }

  /* ---------------------------------------------------------------------------
   * Panchang — sidereal longitudes at sunrise (Lahiri ayanamsa).
   * ------------------------------------------------------------------------ */
  function getPanchang(y, m, d, lat, lon) {
    if (m <= 2) { y -= 1; m += 12; }

    var A = Math.floor(y / 100);
    var B = 2 - A + Math.floor(A / 4);

    /* Julian day at 00:00 UT, corrected once for longitude. */
    var jd0 = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) +
      d + 0.5 + B - 1524.5 - lon / 360;
    var Jstar = jd0 - 2451545.0 + 0.0008;

    /* Solar longitude -> sunrise Julian day. */
    var M0 = norm360(357.5291 + 0.98560028 * Jstar);
    var lam = norm360(M0 + 1.9148 * Math.sin(M0 * RAD) + 0.02 * Math.sin(2 * M0 * RAD) + 282.9372);
    var Jtr = 2451545.0 + Jstar + 0.0053 * Math.sin(M0 * RAD) - 0.0069 * Math.sin(2 * lam * RAD);
    var sinD = Math.sin(lam * RAD) * Math.sin(23.4397 * RAD);
    var cosO = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinD) /
      (Math.cos(lat * RAD) * Math.cos(Math.asin(sinD)));
    var jd = (cosO < -1 || cosO > 1) ? jd0 - 0.25 : Jtr - (Math.acos(cosO) / RAD) / 360;

    /* Sidereal longitudes at sunrise. */
    var T = (jd - 2451545.0) / 36525.0;
    var M = norm360(357.52911 + 35999.05029 * T);
    var sun = norm360(280.46646 + 36000.76983 * T +
      (1.914602 - 0.004817 * T) * Math.sin(M * RAD) + 0.019993 * Math.sin(2 * M * RAD));
    var Lp = norm360(218.3164477 + 481267.88123421 * T);
    var D = norm360(297.8501921 + 445267.1114034 * T);
    var Mp = norm360(134.9633964 + 477198.8675055 * T);
    var F = norm360(93.2720950 + 483202.0175233 * T);
    var dL = 6.288774 * Math.sin(Mp * RAD) +
      1.274027 * Math.sin((2 * D - Mp) * RAD) +
      0.658314 * Math.sin(2 * D * RAD) +
      0.213618 * Math.sin(2 * Mp * RAD) -
      0.185116 * Math.sin(M * RAD) -
      0.114332 * Math.sin(2 * F * RAD);
    var ayan = 23.853056 + (50.290966 / 3600) * (jd - 2451545.0) / 365.25;

    var sSid = norm360(sun - ayan);
    var mSid = norm360(Lp + dL - ayan);
    var tIdx = Math.floor(norm360(mSid - sSid) / 12.0);

    return {
      tithi: TITHIS[tIdx],
      tNum: (tIdx % 15) + 1,
      nak: NAKSHATRAS[Math.floor(mSid / (360.0 / 27.0))]
    };
  }

  function drikPanchangUrl(y, m, d) {
    /* Drik Panchang expects DD/MM/YYYY - verified: ?date=12/04/2026 opens
       12 April, ?date=04/12/2026 opens 4 December. */
    return DRIP_PANCHANG + pad2(d) + "/" + pad2(m) + "/" + y;
  }

  /* ---------------------------------------------------------------------------
   * Date display format per country.
   *
   * The date shown in the table follows the country of the selected city:
   * MM/DD/YYYY in the USA, DD/MM/YYYY in India/UK/most of the world and
   * YYYY/MM/DD in East Asia. Everything behind the display (the calculation
   * dates, the ICS feed) stays in ISO YYYY-MM-DD, which is what the calendar
   * standard expects.
   * ------------------------------------------------------------------------ */
  var COUNTRY_DATE_FORMAT = (function () {
    var map = {};

    /* Month / Day / Year — United States and its usual companions. */
    ["US", "LR", "MM", "FM", "PW", "PH", "AS", "GU", "MP", "PR", "VI", "UM"].forEach(function (c) {
      map[c] = "MDY";
    });

    /* Year / Month / Day — East Asia and a few others. */
    ["JP", "CN", "KR", "TW", "MN", "IR", "AF", "KZ", "KG"].forEach(function (c) {
      map[c] = "YMD";
    });

    /* ISO style — Sweden and anyone who prefers it. */
    map["SE"] = "ISO";

    return map;
  })();

  function dateFormatFor(countryCode) {
    return COUNTRY_DATE_FORMAT[(countryCode || "").toUpperCase()] || "DMY";
  }

  /* iso = "YYYY-MM-DD" */
  function formatDate(iso, format) {
    var p = String(iso).split("-");
    var y = p[0], m = p[1], d = p[2];
    if (format === "MDY") return m + "/" + d + "/" + y;
    if (format === "YMD") return y + "/" + m + "/" + d;
    if (format === "ISO") return y + "-" + m + "-" + d;
    return d + "/" + m + "/" + y;
  }

  /* ---------------------------------------------------------------------------
   * Main routine
   * ------------------------------------------------------------------------ */
  function loadDates() {
    setStatus("Calculating Drik Panchang dates...");

    var city = document.getElementById("city").value.trim();
    var days = Number(document.getElementById("days").value) || 90;
    var month = Number(document.getElementById("month").value);
    var day = Number(document.getElementById("day").value);
    var useBday = month !== 0;
    /* Janma Nakshatra / Janma Tithi are disabled (not part of the source
       rules) - their form fields are commented out in index.html. */
    /* var nak = document.getElementById("nak").value;
    var tithi = document.getElementById("tithi").value; */

    geocodeCity(city).then(function (loc) {
      var nowStr = new Date().toLocaleDateString("en-CA", { timeZone: loc.tz });
      var pts = nowStr.split("-").map(Number);
      var base = Date.UTC(pts[0], pts[1] - 1, pts[2]);
      var dateFormat = dateFormatFor(loc.countryCode);
      var rows = [];

      for (var i = 0; i <= days; i++) {
        var dt = new Date(base + i * 86400000);
        var y = dt.getUTCFullYear();
        var m = dt.getUTCMonth() + 1;
        var d = dt.getUTCDate();
        var wd = dt.getUTCDay();
        var p = getPanchang(y, m, d, loc.lat, loc.lon);
        var r = [];

        if (wd === 0 && p.tNum === 7) r.push("Sunday + Saptami Tithi");
        if (wd === 5 && (p.tNum === 1 || p.tNum === 6 || p.tNum === 11)) {
          r.push("Friday + Nanda Tithi (" + p.tithi + ")");
        }
        if (wd === 0 && (p.nak === "Bharani" || p.nak === "Krittika" || p.nak === "Magha")) {
          r.push("Sunday + " + p.nak + " Nakshatra");
        }
        if (useBday && m === month && d === day) r.push("Gregorian Birthday");

        /* Janma Nakshatra / Janma Tithi — DISABLED.
           The source (vedicastrologer.org/tarpana) lists only four restrictions
           (Sunday + Saptami, Friday + Nanda, Sunday + Bharani/Krittika/Magha,
           and one's birthday). It never mentions the Janma Nakshatra or the
           Janma Tithi, so these filters were our own extension. Uncomment the
           two lines below to bring them back. */
        /* if (nak !== "None" && p.nak === nak) r.push("Janma Nakshatra (" + nak + ")");
        if (tithi !== "None" && p.tithi === tithi) r.push("Janma Tithi (" + tithi + ")"); */

        if (r.length) {
          var isoDate = y + "-" + pad2(m) + "-" + pad2(d);
          rows.push({
            date: isoDate,
            display: formatDate(isoDate, dateFormat),
            day: dt.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
            tithi: p.tithi,
            nak: p.nak,
            reason: r.join(" & "),
            url: drikPanchangUrl(y, m, d)
          });
        }
      }

      currentRows = rows;
      currentAddress = loc.address;

      setStatus("📍 " + loc.address + " (" + loc.tz + ") — " + rows.length +
        " restricted dates from " + formatDate(nowStr, dateFormat));

      document.getElementById("resultsBody").innerHTML = rows.map(function (x) {
        return "<tr>" +
          "<td><strong>" + x.display + "</strong></td>" +
          "<td>" + x.day + "</td>" +
          "<td>" + x.tithi + "</td>" +
          "<td>" + x.nak + "</td>" +
          "<td><span class='badge'>" + x.reason + "</span></td>" +
          "<td><a class='drik-link' href='" + x.url + "' target='_blank' rel='noopener'>Drik Panchang ↗</a></td>" +
          "</tr>";
      }).join("");

      var qs = "city=" + encodeURIComponent(city) +
        "&days=365" +
        "&use_bday=" + useBday +
        "&month=" + month +
        "&day=" + day;
      /* nak= and tithi= (Janma Nakshatra / Janma Tithi) are no longer sent:
         the source does not define those rules. The Worker still accepts and
         ignores them, so existing calendar subscriptions keep working. */

      document.getElementById("feedUrl").textContent = window.location.origin + "/calendar.ics?" + qs;
      document.getElementById("syncCard").style.display = "block";
    }).catch(function (e) {
      setStatus("Error: " + e.message);
    });
  }

  function copyUrl() {
    var text = document.getElementById("feedUrl").textContent;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        alert("Subscription URL copied!");
      }, function () {
        alert("Copy failed — please select and copy manually:\n" + text);
      });
    } else {
      alert("Subscription URL:\n" + text);
    }
  }

  function downloadIcs() {
    if (!currentRows.length) {
      alert("No dates calculated yet — press \"Find Restricted Dates\" first.");
      return;
    }
    var lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Tarpana Calendar//EN",
      "CALSCALE:GREGORIAN",
      "X-WR-CALNAME:Tarpana Restricted Dates"
    ];
    for (var i = 0; i < currentRows.length; i++) {
      var r = currentRows[i];
      var s = r.date.replace(/-/g, "");
      var n = new Date(Date.parse(r.date + "T00:00:00Z") + 86400000)
        .toISOString().slice(0, 10).replace(/-/g, "");
      lines.push(
        "BEGIN:VEVENT",
        "UID:tarpana-" + s + "@tarpana-calendar",
        "DTSTART;VALUE=DATE:" + s,
        "DTEND;VALUE=DATE:" + n,
        "SUMMARY:Avoid Sesame Tarpana (" + r.reason + ")",
        "DESCRIPTION:Location: " + currentAddress + "\\nTithi: " + r.tithi +
          "\\nNakshatra: " + r.nak + "\\nUse plain water + akshatas instead." +
          "\\nVerify: " + r.url,
        "END:VEVENT"
      );
    }
    lines.push("END:VCALENDAR");

    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
    a.download = "tarpana_restricted.ics";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  /* ---------------------------------------------------------------------------
   * Bootstrap
   * ------------------------------------------------------------------------ */
  function init() {
    /* Guard against the page and the script being out of sync (a browser
       that paired a fresh index.html with a cached app.js). Say so politely
       instead of throwing a cryptic TypeError. */
    var required = ["city", "days", "month", "day", "runBtn", "status", "resultsBody", "themeToggle"];
    var missing = [];
    required.forEach(function (id) {
      if (!document.getElementById(id)) missing.push(id);
    });
    if (missing.length) {
      setStatus("App updated — please reload the page (F5) to get the latest version.");
      return;
    }

    document.getElementById("runBtn").addEventListener("click", loadDates);

    var themeBtn = document.getElementById("themeToggle");
    if (themeBtn) themeBtn.addEventListener("click", toggleTheme);
    applyTheme(currentTheme(), false);

    loadDates();

    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("/sw.js").catch(function () { /* offline support is optional */ });
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  /* Exposed for the inline onclick handlers in index.html. */
  window.loadDates = loadDates;
  window.copyUrl = copyUrl;
  window.downloadIcs = downloadIcs;
  window.toggleTheme = toggleTheme;
})();

window.onerror = function(msg, url, line) {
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
var currentRows = [];
var currentAddress = "";

function norm360(d) {
  return ((d % 360) + 360) % 360;
}

function geocodeCity(q) {
  var clean = q.trim();
  if (clean.toLowerCase() === "irvine, ca, usa" || clean.toLowerCase() === "irvine") {
    return Promise.resolve({
      address: "Irvine, California, United States",
      lat: 33.6846,
      lon: -117.8265,
      tz: "America/Los_Angeles"
    });
  }
  var name = clean.split(",")[0].trim();
  var apiHost = "https://open-meteo.com";
  var url = apiHost + "/v1/search?name=" + encodeURIComponent(name) + "&count=5&language=en&format=json";
  return fetch(url).then(function(r) { return r.json(); }).then(function(d) {
    if (!d.results || !d.results.length) {
      throw new Error("City not found. Try 'City, State, Country'.");
    }
    var m = d.results[0];
    var ql = clean.toLowerCase();
    for (var i = 0; i < d.results.length; i++) {
      var it = d.results[i];
      if ((it.admin1 && ql.indexOf(it.admin1.toLowerCase()) !== -1) ||
          (it.country && ql.indexOf(it.country.toLowerCase()) !== -1)) {
        m = it;
        break;
      }
    }
    return {
      address: [m.name, m.admin1, m.country].filter(Boolean).join(", "),
      lat: m.latitude,
      lon: m.longitude,
      tz: m.timezone || "UTC"
    };
  });
}

function getPanchangJPL(y, m, d, observer) {
  var utcMid = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  var noon = new Date(utcMid.getTime() + (12 - observer.longitude / 15.0) * 3600000);
  var rise = Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, +1, new Date(noon.getTime() - 12 * 3600000), 1);
  var t = rise ? rise : Astronomy.MakeTime(new Date(noon.getTime() - 6 * 3600000));
  var c = t.ut / 36525.0;
  var ayan = 23.853056 + (5029.0966 * c + 1.11113 * c * c) / 3600.0;
  var sSid = norm360(Astronomy.SunPosition(t).elon - ayan);
  var mSid = norm360(Astronomy.EclipticGeoMoon(t).lon - ayan);
  var tIdx = Math.floor(norm360(mSid - sSid) / 12.0);
  return {
    tithi: TITHIS[tIdx],
    tNum: (tIdx % 15) + 1,
    nak: NAKSHATRAS[Math.floor(mSid / (360.0 / 27.0))]
  };
}

function getPanchangFallback(y, m, d, lat, lon) {
  if (m <= 2) { y -= 1; m += 12; }
  var A = Math.floor(y / 100);
  var B = 2 - A + Math.floor(A / 4);
  var jd0 = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + 0.5 + B - 1524.5 - lon / 360;
  var Jstar = jd0 - 2451545.0 + 0.0008 - lon / 360;
  var M0 = norm360(357.5291 + 0.98560028 * Jstar);
  var lam = norm360(M0 + 1.9148 * Math.sin(M0 * RAD) + 0.02 * Math.sin(2 * M0 * RAD) + 282.9372);
  var Jtr = 2451545.0 + Jstar + 0.0053 * Math.sin(M0 * RAD) - 0.0069 * Math.sin(2 * lam * RAD);
  var sinD = Math.sin(lam * RAD) * Math.sin(23.4397 * RAD);
  var cosO = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinD) / (Math.cos(lat * RAD) * Math.cos(Math.asin(sinD)));
  var jd = (cosO < -1 || cosO > 1) ? jd0 - 0.25 : Jtr - (Math.acos(cosO) / RAD) / 360;
  var T = (jd - 2451545.0) / 36525.0;
  var M = norm360(357.52911 + 35999.05029 * T);
  var sun = norm360(280.46646 + 36000.76983 * T + (1.914602 - 0.004817 * T) * Math.sin(M * RAD) + 0.019993 * Math.sin(2 * M * RAD));
  var Lp = norm360(218.3164477 + 481267.88123421 * T);
  var D = norm360(297.8501921 + 445267.1114034 * T);
  var Mp = norm360(134.9633964 + 477198.8675055 * T);
  var F = norm360(93.2720950 + 483202.0175233 * T);
  var dL = 6.288774 * Math.sin(Mp * RAD) + 1.274027 * Math.sin((2 * D - Mp) * RAD) +
    0.658314 * Math.sin(2 * D * RAD) + 0.213618 * Math.sin(2 * Mp * RAD) -
    0.185116 * Math.sin(M * RAD) - 0.114332 * Math.sin(2 * F * RAD);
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

function loadDates() {
  var st = document.getElementById("status");
  st.textContent = "Calculating Drik Panchang dates...";
  var city = document.getElementById("city").value.trim();
  var days = Number(document.getElementById("days").value);
  var month = Number(document.getElementById("month").value);
  var day = Number(document.getElementById("day").value);
  var nak = document.getElementById("nak").value;
  var tithi = document.getElementById("tithi").value;
  var useBday = month !== 0;

  geocodeCity(city).then(function(loc) {
    var useJPL = typeof Astronomy !== "undefined";
    var observer = useJPL ? new Astronomy.Observer(loc.lat, loc.lon, 0) : null;
    var nowStr = new Date().toLocaleDateString("en-CA", { timeZone: loc.tz });
    var pts = nowStr.split("-").map(Number);
    var base = Date.UTC(pts[0], pts[1] - 1, pts[2]);
    var rows = [];

    for (var i = 0; i <= days; i++) {
      var dt = new Date(base + i * 86400000);
      var y = dt.getUTCFullYear();
      var m = dt.getUTCMonth() + 1;
      var d = dt.getUTCDate();
      var wd = dt.getUTCDay();
      var p = useJPL ? getPanchangJPL(y, m, d, observer) : getPanchangFallback(y, m, d, loc.lat, loc.lon);
      var r = [];

      if (wd === 0 && p.tNum === 7) r.push("Sunday + Saptami Tithi");
      if (wd === 5 && (p.tNum === 1 || p.tNum === 6 || p.tNum === 11)) r.push("Friday + Nanda Tithi (" + p.tithi + ")");
      if (wd === 0 && (p.nak === "Bharani" || p.nak === "Krittika" || p.nak === "Magha")) r.push("Sunday + " + p.nak + " Nakshatra");
      if (useBday && m === month && d === day) r.push("Gregorian Birthday");
      if (nak !== "None" && p.nak === nak) r.push("Janma Nakshatra (" + nak + ")");
      if (tithi !== "None" && p.tithi === tithi) r.push("Janma Tithi (" + tithi + ")");

      if (r.length) {
        var iso = y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
        var dd = String(d).padStart(2, "0") + "/" + String(m).padStart(2, "0") + "/" + y;
        var u = "https://drikpanchang.com" + dd;
        rows.push({
          date: iso,
          day: dt.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
          tithi: p.tithi,
          nak: p.nak,
          reason: r.join(" & "),
          url: u
        });
      }
    }

    currentRows = rows;
    currentAddress = loc.address;
    st.textContent = "📍 " + loc.address + " (" + loc.tz + ") — " + rows.length + " restricted dates from " + nowStr + (useJPL ? " [NASA JPL]" : "");

    document.getElementById("resultsBody").innerHTML = rows.map(function(x) {
      return "<tr><td><strong>" + x.date + "</strong></td><td>" + x.day + "</td><td>" + x.tithi + "</td><td>" + x.nak + "</td><td><span class='badge'>" + x.reason + "</span></td><td><a class='drik-link' href='" + x.url + "' target='_blank'>Drik Panchang ↗</a></td></tr>";
    }).join("");

    var qs = "city=" + encodeURIComponent(city) + "&days=365&use_bday=" + useBday + "&month=" + (useBday ? month : 1) + "&day=" + day + "&nak=" + encodeURIComponent(nak) + "&tithi=" + encodeURIComponent(tithi);
    document.getElementById("feedUrl").textContent = window.location.origin + "/calendar.ics?" + qs;
    document.getElementById("syncCard").style.display = "block";
  }).catch(function(e) {
    st.textContent = "Error: " + e.message;
  });
}

document.getElementById("runBtn").addEventListener("click", loadDates);
document.getElementById("copyBtn").addEventListener("click", function() {
  navigator.clipboard.writeText(document.getElementById("feedUrl").textContent);
  alert("Subscription URL copied!");
});
document.getElementById("dlBtn").addEventListener("click", function() {
  var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tarpana Calendar//EN", "CALSCALE:GREGORIAN"];
  for (var i = 0; i < currentRows.length; i++) {
    var r = currentRows[i];
    var s = r.date.replace(/-/g, "");
    var n = new Date(Date.parse(r.date + "T00:00:00Z") + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    lines.push("BEGIN:VEVENT", "UID:tarpana-" + s + "@pages.dev", "DTSTART;VALUE=DATE:" + s, "DTEND;VALUE=DATE:" + n, "SUMMARY:Avoid Sesame Tarpana (" + r.reason + ")", "DESCRIPTION:Location: " + currentAddress + "\\nTithi: " + r.tithi + "\\nNakshatra: " + r.nak, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  var a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
  a.download = "tarpana_restricted.ics";
  a.click();
});

loadDates();
var astroScript = document.createElement("script");
astroScript.src = "https://jsdelivr.net";
astroScript.async = true;
astroScript.onload = loadDates;
document.head.appendChild(astroScript);

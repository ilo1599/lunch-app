/* ============================================================
   Rotterdam Lunch Roulette — app logic
   Plain ES5+/DOM, no build step. Works from file:// or a server.
   Data persists in localStorage. Export/Import to share with the team.
   ============================================================ */
(function () {
  "use strict";

  var STORAGE_KEY = "rotterdam_lunch_spots_v1";
  var THEME_KEY = "rotterdam_lunch_theme";
  var ME_KEY = "rotterdam_lunch_me";
  var USER_KEY = "rotterdam_lunch_user"; // legacy (name only) — read once for migration
  var WEIGHT_KEY = "rotterdam_lunch_weight";
  var DISTANCE_KEY = "rotterdam_lunch_distance";

  // Names used to label legacy/anonymous numeric ratings when upgrading old data.
  var LEGACY_NAMES = ["Sanne", "Tom", "Lotte", "Daan", "Emma", "Noor", "Bram", "Eva"];

  /* ---------- Tiny helpers ---------- */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function uid() {
    return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }
  function memberId() {
    return "m_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function average(arr) {
    if (!arr || !arr.length) return 0;
    var sum = 0;
    for (var i = 0; i < arr.length; i++) sum += arr[i];
    return sum / arr.length;
  }

  function priceLabel(n) {
    n = Math.max(1, Math.min(3, n | 0));
    return "€€€".slice(0, n);
  }

  function numOrNull(v) {
    if (v === null || v === undefined || v === "") return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  /* ---------- Distance from the office ----------
     The office is Weena 664, Rotterdam. Spots with an address get geocoded once
     (see the geocoding section) and we show the straight-line distance from here. */
  var OFFICE = { lat: 51.9229320, lng: 4.4720772, label: "Weena 664" };

  function toRad(d) { return d * Math.PI / 180; }
  // Great-circle distance in km between two lat/lng points.
  function haversineKm(aLat, aLng, bLat, bLng) {
    var R = 6371;
    var dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function hasGeo(s) { return !!s && typeof s.lat === "number" && typeof s.lng === "number" && isFinite(s.lat) && isFinite(s.lng); }
  // Distance from the office in km, or null if the spot has no coordinates yet.
  function officeDistanceKm(s) { return hasGeo(s) ? haversineKm(OFFICE.lat, OFFICE.lng, s.lat, s.lng) : null; }
  function formatDistance(km) {
    if (km == null) return "";
    if (km < 1) return Math.round(km * 1000) + " m";
    var s = (km < 10) ? km.toFixed(1) : String(Math.round(km));
    return s.replace(/\.0$/, "") + " km";
  }
  // Rough walking time (~4.8 km/h) for a friendly estimate on the card.
  function walkMinutes(km) { return Math.max(1, Math.round(km / 4.8 * 60)); }
  function proximityClass(km) {
    if (km == null) return "";
    if (km <= 1) return "near";
    if (km <= 3) return "mid";
    return "far";
  }

  // Normalised key used to detect duplicate spots (case-insensitive, trimmed).
  function spotKey(name) {
    return String(name == null ? "" : name).trim().toLowerCase().replace(/\s+/g, " ");
  }
  // Deterministic Firestore doc id from the name, so the same spot can't exist twice.
  function spotDocId(name) {
    var id = spotKey(name).replace(/\//g, "-");
    if (id === "" || id === "." || id === "..") id = "spot";
    return id.slice(0, 400);
  }

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  function personHue(name) {
    var h = 0, str = String(name || "");
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }
  function personColor(name) { return "hsl(" + personHue(name) + ", 65%, 55%)"; }

  /* ---------- Rating helpers ----------
     Ratings are a map keyed by member id: { <memberId>: { n: <name>, v: 1..5 } }.
     One editable vote per member; the display name is denormalised into each vote. */
  function ratingList(s) {
    var r = s.ratings || {};
    return Object.keys(r).map(function (k) { return r[k]; });
  }
  function spotAvg(s) { return average(ratingList(s).map(function (r) { return r.v; })); }
  function voteCount(s) { return s.ratings ? Object.keys(s.ratings).length : 0; }
  function myRating(s) {
    var r = (state.me.id && s.ratings) ? s.ratings[state.me.id] : null;
    return r ? r.v : 0;
  }

  // Accepts legacy number[] / [{by,value}] / new map {id:{n,v}} and returns a clean map {id:{n,v}}.
  function normalizeRatings(raw) {
    var out = {};
    function put(id, n, v) {
      v = Math.max(1, Math.min(5, Math.round(Number(v) || 0)));
      if (!(v >= 1 && v <= 5)) return;
      n = String(n == null ? "" : n).trim().slice(0, 40) || "Someone";
      id = String(id || "").slice(0, 128) || ("seed:" + n.toLowerCase());
      out[id] = { n: n, v: v };
    }
    if (Array.isArray(raw)) {
      raw.forEach(function (item, i) {
        if (typeof item === "number") {
          var nm = LEGACY_NAMES[i % LEGACY_NAMES.length];
          put("seed:" + nm.toLowerCase(), nm, item);
        } else if (item && typeof item === "object") {
          var name = item.n != null ? item.n : item.by;
          var val = item.v != null ? item.v : item.value;
          put(item.id || ("seed:" + String(name || "").toLowerCase()), name, val);
        }
      });
    } else if (raw && typeof raw === "object") {
      Object.keys(raw).forEach(function (id) {
        var r = raw[id];
        if (typeof r === "number") put(id, id, r);
        else if (r && typeof r === "object") put(id, r.n != null ? r.n : r.by, r.v != null ? r.v : r.value);
      });
    }
    return out;
  }

  /* ---------- Seed data: real-ish Rotterdam lunch spots ---------- */
  function seedSpots() {
    var raw = [
      ["Bram Ladage", "Dutch · Fries", 1, "Hoogstraat, Centrum", "Rotterdam's legendary friet — get the patatje oorlog", [5, 4, 5, 4, 5], 7],
      ["Markthal", "International · Food hall", 2, "Dominee Jan Scharpstraat, Blaak", "Dozens of stalls under the iconic arch", [4, 4, 5, 3, 4], 4],
      ["Dudok", "Dutch · Brasserie", 2, "Meent 88, Centrum", "Famous for its apple pie — great for big groups", [5, 5, 4, 5], 5],
      ["Fenix Food Factory", "International · Food hall", 2, "Veerlaan, Katendrecht", "Craft beer, cheese, burgers by the water", [4, 5, 4, 4], 2],
      ["De Ballentent", "Dutch · Meatballs", 2, "Parkkade 1, Westerkade", "Iconic gehaktballen with a harbour view", [5, 4, 4, 5, 4], 3],
      ["Bazar", "Middle Eastern", 2, "Witte de Withstraat 16", "Colourful spot for mezze and shawarma", [5, 4, 4, 5], 1],
      ["Hopper Coffee", "Café · Sandwiches", 2, "Schiedamse Vest 146", "Excellent coffee and fresh sandwiches", [4, 3, 4, 4], 6],
      ["Lilith Coffee", "Café · Brunch", 2, "Oude Binnenweg 125", "Cosy brunch and banana bread", [4, 4, 5], 0]
    ];
    return raw.map(function (r) {
      return {
        id: uid(),
        name: r[0],
        cuisine: r[1],
        price: r[2],
        address: r[3],
        notes: r[4],
        ratings: r[5].slice(),
        visits: r[6],
        createdAt: Date.now() - Math.floor(Math.random() * 1e9)
      };
    });
  }

  /* ---------- State + persistence ---------- */
  var state = {
    spots: [],
    search: "",
    sort: "rating",
    cuisine: null,            // null = all
    me: { id: "", name: "" }, // current member (lightweight account)
    weightMode: "equal",      // equal | less | more  (randomiser weighting by visits)
    distanceMax: Infinity     // randomiser distance cap in metres (Infinity = any)
  };

  var store = null;         // active data backend (local or firebase)
  var pendingRating = null; // a rating to apply right after the user sets their name
  var namePrompted = false; // whether we've auto-shown the name prompt this page load

  function loadSpots() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      return parsed.map(normalizeSpot).filter(Boolean);
    } catch (e) {
      return null;
    }
  }
  function persistSpots(spots) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(spots)); }
    catch (e) { toast("Couldn't save — storage may be full or blocked"); }
  }
  function loadMe() {
    try {
      var raw = localStorage.getItem(ME_KEY);
      if (raw) { var m = JSON.parse(raw); if (m && typeof m === "object") return { id: String(m.id || ""), name: String(m.name || "") }; }
      var legacy = localStorage.getItem(USER_KEY); // migrate old name-only identity
      if (legacy) return { id: memberId(), name: String(legacy) };
    } catch (e) {}
    return { id: "", name: "" };
  }
  function persistMe(me) {
    try { localStorage.setItem(ME_KEY, JSON.stringify(me)); } catch (e) {}
  }

  // Validate + coerce an unknown object into a clean spot (guards imports too).
  function normalizeSpot(o) {
    if (!o || typeof o !== "object") return null;
    var name = String(o.name == null ? "" : o.name).trim();
    if (!name) return null;
    var ratings = normalizeRatings(o.ratings);
    return {
      id: typeof o.id === "string" && o.id ? o.id : uid(),
      name: name.slice(0, 60),
      cuisine: String(o.cuisine == null ? "" : o.cuisine).trim().slice(0, 30),
      price: Math.max(1, Math.min(3, parseInt(o.price, 10) || 2)),
      address: String(o.address == null ? "" : o.address).trim().slice(0, 80),
      notes: String(o.notes == null ? "" : o.notes).trim().slice(0, 120),
      ratings: ratings,
      visits: Math.max(0, parseInt(o.visits, 10) || 0),
      lat: numOrNull(o.lat),
      lng: numOrNull(o.lng),
      geoAddr: String(o.geoAddr == null ? "" : o.geoAddr).trim().slice(0, 80),
      createdAt: Number(o.createdAt) || Date.now()
    };
  }

  /* ---------- Derived data ---------- */
  function topRatedId() {
    var best = null, bestAvg = -1;
    state.spots.forEach(function (s) {
      if (!voteCount(s)) return;
      var a = spotAvg(s);
      if (a > bestAvg) { bestAvg = a; best = s.id; }
    });
    return best;
  }

  function uniqueCuisines() {
    var set = {};
    state.spots.forEach(function (s) { if (s.cuisine) set[s.cuisine] = true; });
    return Object.keys(set).sort();
  }

  function getFiltered() {
    var q = state.search.trim().toLowerCase();
    var list = state.spots.filter(function (s) {
      if (state.cuisine && s.cuisine !== state.cuisine) return false;
      if (!q) return true;
      return (s.name + " " + s.cuisine + " " + s.notes + " " + s.address).toLowerCase().indexOf(q) !== -1;
    });

    var sorters = {
      rating: function (a, b) { return spotAvg(b) - spotAvg(a) || voteCount(b) - voteCount(a); },
      votes: function (a, b) { return voteCount(b) - voteCount(a); },
      newest: function (a, b) { return b.createdAt - a.createdAt; },
      name: function (a, b) { return a.name.localeCompare(b.name); },
      price: function (a, b) { return a.price - b.price; },
      distance: function (a, b) {
        var da = officeDistanceKm(a), db = officeDistanceKm(b);
        if (da == null && db == null) return 0;
        if (da == null) return 1;   // spots without a known distance sort last
        if (db == null) return -1;
        return da - db;
      }
    };
    return list.sort(sorters[state.sort] || sorters.rating);
  }

  /* ---------- Rendering ---------- */
  var PIN_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  var NOTE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var TRASH_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
  var REPEAT_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';
  var NAV_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>';

  function render() {
    renderStats();
    renderChips();
    renderList();
  }

  function renderStats() {
    var bar = $("#statsBar");
    var total = state.spots.length;
    var votes = state.spots.reduce(function (n, s) { return n + voteCount(s); }, 0);
    var rated = state.spots.filter(function (s) { return voteCount(s); });
    var avg = rated.length
      ? (rated.reduce(function (n, s) { return n + spotAvg(s); }, 0) / rated.length)
      : 0;

    bar.innerHTML =
      stat(total, "Spots") +
      stat(votes, "Votes") +
      stat(rated.length ? avg.toFixed(1) + "★" : "—", "Avg rating");
  }

  function stat(value, label) {
    return '<div class="stat"><div class="stat__value">' + esc(value) + '</div><div class="stat__label">' + esc(label) + "</div></div>";
  }

  function renderChips() {
    var wrap = $("#cuisineChips");
    var cuisines = uniqueCuisines();
    if (!cuisines.length) { wrap.innerHTML = ""; return; }
    var html = chip("All", state.cuisine === null, "");
    cuisines.forEach(function (c) { html += chip(c, state.cuisine === c, c); });
    wrap.innerHTML = html;
  }

  function chip(label, active, value) {
    return '<button class="chip ' + (active ? "chip--active" : "") + '" data-cuisine="' + esc(value) + '" type="button">' + esc(label) + "</button>";
  }

  function renderList() {
    var list = getFiltered();
    var container = $("#spotList");
    var empty = $("#emptyState");
    var topId = topRatedId();

    if (!state.spots.length) {
      container.innerHTML = "";
      empty.hidden = false;
      empty.innerHTML =
        '<div class="empty-state__emoji">🍽️</div>' +
        '<div class="empty-state__title">No lunch spots yet</div>' +
        '<div class="empty-state__text">Click <strong>“Add a lunch spot”</strong> to start building your team list.</div>';
      return;
    }
    if (!list.length) {
      container.innerHTML = "";
      empty.hidden = false;
      empty.innerHTML =
        '<div class="empty-state__emoji">🔍</div>' +
        '<div class="empty-state__title">No matches</div>' +
        '<div class="empty-state__text">Try a different search or cuisine filter.</div>';
      return;
    }

    empty.hidden = true;
    container.innerHTML = list.map(function (s) { return cardHTML(s, s.id === topId); }).join("");
  }

  function cardHTML(s, isTop) {
    var avg = spotAvg(s);
    var count = voteCount(s);
    var mine = myRating(s);
    var stars = "";
    for (var n = 1; n <= 5; n++) {
      stars += '<button class="star ' + (n <= mine ? "is-on" : "") + '" data-value="' + n +
        '" type="button" aria-label="Rate ' + n + ' star' + (n > 1 ? "s" : "") + '">★</button>';
    }
    var meta = "";
    if (s.address) meta += "<div>" + PIN_SVG + "<span>" + esc(s.address) + "</span></div>";
    if (s.notes) meta += "<div>" + NOTE_SVG + "<span>" + esc(s.notes) + "</span></div>";
    var visits = Math.max(0, s.visits || 0);
    meta += '<div class="card__visits">' + REPEAT_SVG + "<span>" + (visits ? "Visited " + visits + "\u00d7" : "Not visited yet") + "</span></div>";

    // "Who rated" chips, highest score first, current member highlighted.
    var raterIds = Object.keys(s.ratings || {}).sort(function (a, b) { return s.ratings[b].v - s.ratings[a].v; });
    var raters = raterIds.map(function (id) {
      var r = s.ratings[id];
      var nm = r.n || "Someone";
      var isMe = state.me.id && id === state.me.id;
      return '<span class="rater' + (isMe ? " rater--me" : "") + '" title="' + esc(nm) + ' rated ' + r.v + ' out of 5">' +
        '<span class="rater__dot" style="background:' + personColor(nm) + '"></span>' +
        '<span class="rater__name">' + esc(nm) + (isMe ? " (you)" : "") + '</span>' +
        '<span class="rater__score">' + r.v + '★</span>' +
      '</span>';
    }).join("");

    var clearBtn = mine
      ? '<button class="rating-clear" data-action="clear" data-id="' + esc(s.id) + '" type="button" title="Remove my vote">Clear my vote</button>'
      : "";

    // Distance-from-office badge (only once the address has been geocoded).
    var distKm = officeDistanceKm(s);
    var distPill = "";
    if (distKm != null) {
      distPill = '<span class="badge badge--dist badge--' + proximityClass(distKm) + '" title="' +
        esc(formatDistance(distKm) + " from " + OFFICE.label + " \u00b7 ~" + walkMinutes(distKm) + " min walk") + '">' +
        NAV_SVG + esc(formatDistance(distKm)) + "</span>";
    }
    var badges = (s.cuisine || distPill)
      ? '<div class="card__badges">' + (s.cuisine ? '<span class="badge">' + esc(s.cuisine) + "</span>" : "") + distPill + "</div>"
      : "";

    return (
      '<article class="card ' + (isTop ? "card--rank-1" : "") + '" data-id="' + esc(s.id) + '">' +
        (isTop ? '<span class="card__medal">🏆 Top rated</span>' : "") +
        '<div class="card__actions">' +
          '<button class="card__btn" data-action="delete" data-id="' + esc(s.id) + '" type="button" title="Delete" aria-label="Delete ' + esc(s.name) + '">' + TRASH_SVG + "</button>" +
        "</div>" +
        '<div class="card__head">' +
          '<h3 class="card__name">' + esc(s.name) + "</h3>" +
          '<span class="card__price" title="Price">' + priceLabel(s.price) + "</span>" +
        "</div>" +
        badges +
        (meta ? '<div class="card__meta">' + meta + "</div>" : "") +
        '<div class="card__rating">' +
          '<div class="rating-row">' +
            '<div class="rating-mine">' +
              '<span class="rating-mine__label">Your rating</span>' +
              '<div class="stars" data-id="' + esc(s.id) + '" title="Click a star to rate as you">' + stars + "</div>" +
            "</div>" +
            '<div class="rating-team" title="Team average">' +
              '<span class="rating-team__avg">' + (count ? avg.toFixed(1) : "—") + '<i>★</i></span>' +
              '<span class="rating-team__count">' + count + " vote" + (count === 1 ? "" : "s") + "</span>" +
            "</div>" +
          "</div>" +
          (raters ? '<div class="raters">' + raters + "</div>" : '<div class="raters raters--empty">No ratings yet — be the first!</div>') +
          clearBtn +
        "</div>" +
      "</article>"
    );
  }

  /* ---------- Mutations (all go through the active store) ---------- */
  function addSpot(data) {
    var spot = normalizeSpot(data);
    if (!spot) return "empty";
    var key = spotKey(spot.name);
    for (var i = 0; i < state.spots.length; i++) {
      if (spotKey(state.spots[i].name) === key) return "duplicate";
    }
    store.addSpot(spot);
    return "ok";
  }

  function rateSpot(id, value) {
    value = Math.max(1, Math.min(5, value | 0));
    if (!state.me.name) { pendingRating = { id: id, value: value }; openNameModal(); return; }
    var s = findSpot(id);
    store.setRating(id, value);
    toast("You rated " + (s ? s.name : "this spot") + " " + value + "★");
  }

  function clearMyVote(id) {
    if (!state.me.id) return;
    var s = findSpot(id);
    store.clearRating(id);
    toast("Removed your vote" + (s ? " for " + s.name : ""));
  }

  function deleteSpot(id) {
    var s = findSpot(id);
    if (!s) return;
    if (!window.confirm("Remove “" + s.name + "” from the list?")) return;
    store.deleteSpot(id);
    toast("Removed " + s.name);
  }

  function findSpot(id) {
    for (var i = 0; i < state.spots.length; i++) if (state.spots[i].id === id) return state.spots[i];
    return null;
  }

  /* ---------- Toast ---------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    // force reflow so the transition runs
    void el.offsetWidth;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove("is-visible");
      setTimeout(function () { el.hidden = true; }, 320);
    }, 2400);
  }

  /* ---------- Geocoding (address -> coordinates -> distance) ----------
     Uses OpenStreetMap Nominatim (free, no API key). Each spot is geocoded once
     per address; the coordinates are saved back to the store so the whole team
     makes at most one lookup per address. Lookups are serialised and spaced out
     to respect Nominatim's usage policy (<= 1 request/second). */
  var geoInFlight = {}; // spot id -> true while its lookup is running
  var geoFailed = {};   // spot id -> true after a failed lookup (this page load only)
  var geoBusy = false;  // only one lookup at a time

  // A spot needs geocoding if it has an address but no coordinates yet. Failures
  // are remembered only for this page load, so a later visit can try again
  // (e.g. after a transient Nominatim hiccup or once the lookup is improved).
  function needsGeo(s) {
    return !!(s && s.address && !hasGeo(s) && !geoInFlight[s.id] && !geoFailed[s.id]);
  }
  // Build up to two query variants. A Dutch postcode embedded mid-address
  // (e.g. "Street 2A, 3014 AP Rotterdam") breaks Nominatim's free-form search,
  // so the fallback strips the postcode.
  function buildGeoQueries(address) {
    function decorate(q) {
      if (!/rotterdam/i.test(q)) q += ", Rotterdam";
      if (!/netherlands|nederland/i.test(q)) q += ", Netherlands";
      return q;
    }
    var queries = [decorate(address)];
    var stripped = address.replace(/\b\d{4}\s?[A-Za-z]{2}\b/g, " ")
      .replace(/\s*,\s*,/g, ", ").replace(/\s{2,}/g, " ").replace(/\s*,\s*$/, "").trim();
    if (stripped && stripped.toLowerCase() !== address.toLowerCase()) queries.push(decorate(stripped));
    return queries;
  }
  function geocodeOnce(q) {
    var url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=nl&q=" + encodeURIComponent(q);
    return fetch(url, { headers: { "Accept": "application/json" } })
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (list) {
        if (list && list.length) {
          var lat = parseFloat(list[0].lat), lng = parseFloat(list[0].lon);
          if (isFinite(lat) && isFinite(lng)) return { lat: lat, lng: lng };
        }
        return null;
      })
      .catch(function () { return null; });
  }
  function geocodeAddress(address) {
    return buildGeoQueries(address).reduce(function (p, q, idx) {
      return p.then(function (found) {
        if (found) return found;
        var wait = idx === 0 ? 0 : 700; // small gap before the fallback query
        return new Promise(function (res) { setTimeout(res, wait); }).then(function () { return geocodeOnce(q); });
      });
    }, Promise.resolve(null));
  }
  function processGeoQueue() {
    if (geoBusy || !store || !store.setGeo) return;
    var next = null;
    for (var i = 0; i < state.spots.length; i++) { if (needsGeo(state.spots[i])) { next = state.spots[i]; break; } }
    if (!next) return;
    geoBusy = true;
    geoInFlight[next.id] = true;
    var id = next.id, addr = next.address;
    geocodeAddress(addr).then(function (coords) {
      if (coords) return store.setGeo(id, { lat: coords.lat, lng: coords.lng, geoAddr: addr });
      geoFailed[id] = true; // give up for this page load; a later visit may succeed
    }).then(function () {
      delete geoInFlight[id]; geoBusy = false;
      setTimeout(processGeoQueue, 1200); // be polite to Nominatim
    }, function () {
      delete geoInFlight[id]; geoBusy = false;
      setTimeout(processGeoQueue, 1500);
    });
  }

  /* ---------- Randomiser (roulette) ---------- */
  var roulette = {
    pool: [],
    winner: null,
    spinning: false
  };

  // Weighting by visit count:
  //   "less"  -> weight = 1 / (visits + 1)  : visited often = picked less, but never 0%.
  //   "more"  -> weight = visits + 1        : visited often = picked more, but never 100%
  //                                           (every other spot keeps weight >= 1).
  //   "equal" -> weight = 1                 : every spot the same.
  function weightFor(s) {
    var v = Math.max(0, s.visits || 0);
    if (state.weightMode === "less") return 1 / (v + 1);
    if (state.weightMode === "more") return v + 1;
    return 1;
  }

  function weightedPick(pool) {
    if (!pool.length) return null;
    var weights = pool.map(weightFor);
    var total = 0;
    for (var i = 0; i < weights.length; i++) total += weights[i];
    if (!(total > 0)) return pool[Math.floor(Math.random() * pool.length)];
    var r = Math.random() * total;
    for (var j = 0; j < pool.length; j++) {
      r -= weights[j];
      if (r < 0) return pool[j];
    }
    return pool[pool.length - 1];
  }

  function loadWeight() {
    try { return localStorage.getItem(WEIGHT_KEY) || "equal"; } catch (e) { return "equal"; }
  }
  function setWeightMode(mode) {
    if (mode !== "less" && mode !== "more") mode = "equal";
    state.weightMode = mode;
    try { localStorage.setItem(WEIGHT_KEY, mode); } catch (e) {}
    var sel = $("#weightSelect");
    if (sel && sel.value !== mode) sel.value = mode;
    updateWeightHint();
  }
  function updateWeightHint() {
    var el = $("#weightHint");
    if (!el) return;
    var msgs = {
      equal: "Every spot in the pool has an equal chance.",
      less: "Spots you visit often get picked less — but never 0%.",
      more: "Spots you visit often get picked more — but never 100%."
    };
    el.textContent = msgs[state.weightMode] || msgs.equal;
  }

  function loadDistanceMax() {
    try {
      var v = localStorage.getItem(DISTANCE_KEY);
      if (v == null || v === "inf") return Infinity;
      var n = parseInt(v, 10);
      return n > 0 ? n : Infinity;
    } catch (e) { return Infinity; }
  }
  function setDistanceMax(v) {
    var meters = (v === "inf" || v === Infinity) ? Infinity : (parseInt(v, 10) || Infinity);
    state.distanceMax = meters;
    try { localStorage.setItem(DISTANCE_KEY, isFinite(meters) ? String(meters) : "inf"); } catch (e) {}
    var sel = $("#distanceSelect");
    var want = isFinite(meters) ? String(meters) : "inf";
    if (sel && sel.value !== want) sel.value = want;
    updateDistanceHint();
  }
  function updateDistanceHint() {
    var el = $("#distanceHint");
    if (!el) return;
    el.textContent = isFinite(state.distanceMax)
      ? "Randomiser limited to spots within " + formatDistance(state.distanceMax / 1000) + " of " + OFFICE.label + " (needs an address)."
      : "";
  }

  function getPool() {
    var mode = $("#poolSelect").value;
    var pool;
    if (mode === "filtered") pool = getFiltered();
    else if (mode === "top") pool = state.spots.filter(function (s) { return voteCount(s) && spotAvg(s) >= 4; });
    else pool = state.spots.slice();
    if (isFinite(state.distanceMax)) {
      var capKm = state.distanceMax / 1000;
      pool = pool.filter(function (s) {
        var d = officeDistanceKm(s);
        return d != null && d <= capKm;
      });
    }
    return pool;
  }

  function openRoulette() {
    var pool = getPool();
    if (!pool.length) {
      toast(state.spots.length ? "No spots match that pool — try “all spots”." : "Add a few spots first!");
      return;
    }
    roulette.pool = pool;
    $("#rouletteModal").hidden = false;
    document.body.style.overflow = "hidden";
    spin();
  }

  function closeRoulette() {
    $("#rouletteModal").hidden = true;
    document.body.style.overflow = "";
    roulette.spinning = false;
  }

  function spin() {
    if (roulette.spinning) return;
    var pool = roulette.pool;
    if (!pool.length) return;

    roulette.spinning = true;
    var display = $("#rouletteDisplay");
    var metaEl = $("#rouletteMeta");
    var actions = $("#rouletteActions");
    var title = $("#rouletteTitle");

    actions.hidden = true;
    title.textContent = "Spinning the wheel…";
    display.classList.add("is-spinning");
    display.classList.remove("is-winner");

    var winner = weightedPick(pool);
    var totalTicks = 16 + Math.floor(Math.random() * 8);
    var tick = 0;
    var delay = 55;

    function step() {
      if (!roulette.spinning) return; // closed mid-spin
      // On the final tick, show the chosen winner; otherwise a random teaser.
      var s = (tick >= totalTicks - 1) ? winner : pool[Math.floor(Math.random() * pool.length)];
      display.textContent = s.name;
      metaEl.textContent = [s.cuisine, priceLabel(s.price)].filter(Boolean).join("  ·  ");
      tick++;
      if (tick >= totalTicks) { land(winner); return; }
      delay = delay * 1.13;
      setTimeout(step, delay);
    }
    step();
  }

  function land(winner) {
    roulette.spinning = false;
    roulette.winner = winner;
    var display = $("#rouletteDisplay");
    var metaEl = $("#rouletteMeta");
    var actions = $("#rouletteActions");
    var title = $("#rouletteTitle");

    display.classList.remove("is-spinning");
    display.classList.add("is-winner");
    title.textContent = "Lunch is served! 🍴";

    var bits = [];
    if (winner.cuisine) bits.push(winner.cuisine);
    bits.push(priceLabel(winner.price));
    if (voteCount(winner)) bits.push(spotAvg(winner).toFixed(1) + "★ (" + voteCount(winner) + ")");
    if (winner.visits) bits.push("🍴 visited " + winner.visits + "×");
    if (winner.address) bits.push("📍 " + winner.address);
    metaEl.textContent = bits.join("  ·  ");

    actions.hidden = false;
    burstConfetti();
  }

  /* ---------- Confetti ---------- */
  function burstConfetti() {
    var canvas = $("#confetti");
    var ctx = canvas.getContext("2d");
    var w = canvas.width = window.innerWidth;
    var h = canvas.height = window.innerHeight;
    var colors = ["#ff6b4a", "#ff8e53", "#ffa94d", "#6366f1", "#8b5cf6", "#38bdf8", "#16a34a", "#ffb400"];
    var pieces = [];
    var count = 120;
    for (var i = 0; i < count; i++) {
      pieces.push({
        x: w / 2 + (Math.random() - 0.5) * 220,
        y: h * 0.38,
        vx: (Math.random() - 0.5) * 11,
        vy: Math.random() * -13 - 4,
        size: Math.random() * 8 + 4,
        color: colors[(Math.random() * colors.length) | 0],
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        life: 0
      });
    }
    var gravity = 0.32;
    var maxLife = 140;

    function frame() {
      ctx.clearRect(0, 0, w, h);
      var alive = false;
      for (var i = 0; i < pieces.length; i++) {
        var p = pieces[i];
        if (p.life > maxLife) continue;
        alive = true;
        p.life++;
        p.vy += gravity;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, 1 - p.life / maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      }
      if (alive) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, w, h);
    }
    frame();
  }

  /* ---------- Export / Import ---------- */
  function exportData() {
    if (!state.spots.length) { toast("Nothing to export yet"); return; }
    var blob = new Blob([JSON.stringify(state.spots, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "rotterdam-lunch-spots.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast("Exported " + state.spots.length + " spots");
  }

  function importData(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var imported;
      try {
        imported = JSON.parse(reader.result);
      } catch (e) {
        toast("That file isn't valid JSON");
        return;
      }
      if (!Array.isArray(imported)) { toast("Unexpected file format"); return; }
      var list = imported.map(normalizeSpot).filter(Boolean);
      if (!list.length) { toast("No spots found in that file"); return; }
      Promise.resolve(store.importSpots(list)).then(function (res) {
        res = res || {};
        toast("Imported: " + (res.added || 0) + " new, " + (res.merged || 0) + " merged");
      });
    };
    reader.onerror = function () { toast("Couldn't read that file"); };
    reader.readAsText(file);
  }

  /* ---------- Theme ---------- */
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
    var dark = saved
      ? saved === "dark"
      : (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }

  function toggleTheme() {
    var current = document.documentElement.getAttribute("data-theme");
    var next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  }

  /* ---------- Identity (lightweight account) ---------- */
  function renderUser() {
    var avatar = $("#userAvatar");
    var nameEl = $("#userName");
    if (state.me.name) {
      avatar.textContent = initials(state.me.name);
      avatar.style.background = personColor(state.me.name);
      avatar.style.color = "#fff";
      nameEl.textContent = state.me.name;
      $("#userPill").classList.add("user-pill--set");
    } else {
      avatar.textContent = "?";
      avatar.style.background = "";
      avatar.style.color = "";
      nameEl.textContent = "Set your name";
      $("#userPill").classList.remove("user-pill--set");
    }
  }
  function openNameModal() {
    var input = $("#nameInput");
    input.value = state.me.name || "";
    var title = $("#nameTitle");
    var help = $(".name-help");
    if (!state.me.name && !pendingRating) {
      // First-time / page-open greeting
      if (title) title.textContent = "Welcome! \uD83D\uDC4B";
      if (help) help.textContent = "Enter your name to join your team's lunch board \u2014 everyone will see who rated each spot. No password needed, and you'll be remembered on this device next time.";
    } else {
      if (title) title.textContent = "Who's rating? \uD83D\uDC4B";
      if (help) help.textContent = "Enter your full name so the team can see who rated each spot. No password needed \u2014 you'll be remembered on this device next time.";
    }
    $("#nameModal").hidden = false;
    setTimeout(function () { input.focus(); input.select(); }, 0);
  }
  function closeNameModal() {
    $("#nameModal").hidden = true;
    pendingRating = null;
  }
  function setMyName(name) {
    name = String(name || "").trim().slice(0, 40);
    if (!name) { toast("Please enter your name"); return; }
    $("#nameModal").hidden = true;
    Promise.resolve(store.setMyName(name)).then(function () {
      var pr = pendingRating;
      pendingRating = null;
      if (pr) { rateSpot(pr.id, pr.value); }
      else { toast("Hi " + name.split(/\s+/)[0] + "! Tap a spot's stars to rate it."); }
    });
  }

  /* ---------- Add form ---------- */
  function setAddOpen(open) {
    var form = $("#addForm");
    var toggle = $("#addToggle");
    form.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) { setTimeout(function () { $("#f-name").focus(); }, 0); }
  }

  /* ---------- Wire up events ---------- */
  function bindEvents() {
    // Add panel
    $("#addToggle").addEventListener("click", function () {
      setAddOpen($("#addForm").hidden);
    });
    $("#addCancel").addEventListener("click", function () {
      $("#addForm").reset();
      setAddOpen(false);
    });
    $("#addForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      var res = addSpot({
        name: fd.get("name"),
        cuisine: fd.get("cuisine"),
        price: fd.get("price"),
        address: fd.get("address"),
        notes: fd.get("notes"),
        ratings: []
      });
      if (res === "ok") {
        e.target.reset();
        setAddOpen(false);
        toast("Added! Give it a rating ⭐");
      } else if (res === "duplicate") {
        toast("“" + String(fd.get("name")).trim() + "” is already on the list");
      } else {
        toast("Please enter a name");
      }
    });

    // Controls
    $("#searchInput").addEventListener("input", function (e) {
      state.search = e.target.value;
      renderList();
    });
    $("#sortSelect").addEventListener("change", function (e) {
      state.sort = e.target.value;
      renderList();
    });
    $("#cuisineChips").addEventListener("click", function (e) {
      var chipEl = e.target.closest(".chip");
      if (!chipEl) return;
      var value = chipEl.getAttribute("data-cuisine");
      state.cuisine = value === "" ? null : value;
      render();
    });

    // Spot list: rate + delete (event delegation)
    var listEl = $("#spotList");
    listEl.addEventListener("click", function (e) {
      var star = e.target.closest(".star");
      if (star) {
        var starsEl = star.closest(".stars");
        rateSpot(starsEl.getAttribute("data-id"), parseInt(star.getAttribute("data-value"), 10));
        return;
      }
      var del = e.target.closest('[data-action="delete"]');
      if (del) { deleteSpot(del.getAttribute("data-id")); return; }
      var clear = e.target.closest('[data-action="clear"]');
      if (clear) { clearMyVote(clear.getAttribute("data-id")); }
    });
    // Star hover preview
    listEl.addEventListener("pointerover", function (e) {
      var star = e.target.closest(".star");
      if (star) {
        var stars = star.parentElement;
        var v = parseInt(star.getAttribute("data-value"), 10);
        $$(".star", stars).forEach(function (s) {
          s.classList.toggle("hover-on", parseInt(s.getAttribute("data-value"), 10) <= v);
        });
      } else {
        $$(".star.hover-on", listEl).forEach(function (s) { s.classList.remove("hover-on"); });
      }
    });

    // Randomiser
    $("#spinBtn").addEventListener("click", openRoulette);
    $("#spinAgain").addEventListener("click", spin);
    $("#weightSelect").addEventListener("change", function (e) {
      setWeightMode(e.target.value);
    });
    var distSel = $("#distanceSelect");
    if (distSel) distSel.addEventListener("change", function (e) { setDistanceMax(e.target.value); });
    $("#acceptPick").addEventListener("click", function () {
      var w = roulette.winner;
      if (w) store.incrementVisit(w.id);
      closeRoulette();
      if (w) toast("Enjoy lunch at " + w.name + "! 🍴");
    });
    $$("#rouletteModal [data-close]").forEach(function (el) {
      el.addEventListener("click", closeRoulette);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("#rouletteModal").hidden) closeRoulette();
      if (!$("#nameModal").hidden) closeNameModal();
    });

    // Export / import
    $("#exportBtn").addEventListener("click", exportData);
    $("#importBtn").addEventListener("click", function () { $("#importFile").click(); });
    $("#importFile").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (file) importData(file);
      e.target.value = "";
    });

    // Identity
    $("#userPill").addEventListener("click", openNameModal);
    $("#nameForm").addEventListener("submit", function (e) {
      e.preventDefault();
      setMyName($("#nameInput").value);
    });
    $$("#nameModal [data-close-name]").forEach(function (el) {
      el.addEventListener("click", closeNameModal);
    });

    // Theme
    $("#themeToggle").addEventListener("click", toggleTheme);

    // Keep confetti canvas matched to viewport
    window.addEventListener("resize", function () {
      var c = $("#confetti");
      c.width = window.innerWidth;
      c.height = window.innerHeight;
    });
  }

  /* ---------- Data backends (stores) ---------- */
  function onData(data) {
    state.spots = (data && data.spots) || [];
    state.me = (data && data.me) || { id: "", name: "" };
    renderUser();
    render();
    // On first load, prompt newcomers for their name. Logged-in users (remembered
    // name) are skipped, and we only ever auto-open once per page load.
    if (!namePrompted) {
      namePrompted = true;
      if (!state.me.name) openNameModal();
    }
    processGeoQueue();
  }

  function setFooter(shared) {
    var f = $(".site-footer p");
    if (!f) return;
    f.textContent = shared
      ? "🟢 Live-shared with your team — ratings and visits sync for everyone in real time."
      : "Saved on this device. Add your Firebase keys in config.js to share live with colleagues.";
  }

  // ----- Local (this-device) store -----
  function createLocalStore() {
    var spots = [];
    var me = { id: "", name: "" };
    var cb = null;
    function emit() { cb({ spots: spots.slice(), me: { id: me.id, name: me.name } }); }
    function persist() { persistSpots(spots); persistMe(me); }
    function find(id) { for (var i = 0; i < spots.length; i++) if (spots[i].id === id) return spots[i]; return null; }
    return {
      shared: false,
      start: function (onChange) {
        cb = onChange;
        var loaded = loadSpots();
        spots = (loaded && loaded.length) ? loaded : seedSpots().map(normalizeSpot).filter(Boolean);
        me = loadMe();
        // Re-key any legacy votes cast under my own name to my stable member id.
        if (me.id && me.name) {
          var legacyKey = "seed:" + me.name.toLowerCase();
          spots.forEach(function (s) {
            if (s.ratings[legacyKey]) { s.ratings[me.id] = { n: me.name, v: s.ratings[legacyKey].v }; delete s.ratings[legacyKey]; }
          });
        }
        persist();
        emit();
        return Promise.resolve();
      },
      setMyName: function (name) {
        if (!me.id) me.id = memberId();
        me.name = name;
        persist(); emit();
        return Promise.resolve();
      },
      addSpot: function (spot) {
        spot.id = uid(); spot.createdAt = Date.now();
        spot.visits = Math.max(0, spot.visits || 0);
        spot.ratings = spot.ratings || {};
        spots.push(spot); persist(); emit();
      },
      deleteSpot: function (id) { spots = spots.filter(function (s) { return s.id !== id; }); persist(); emit(); },
      setRating: function (id, value) { var s = find(id); if (!s) return; s.ratings[me.id] = { n: me.name, v: value }; persist(); emit(); },
      clearRating: function (id) { var s = find(id); if (s && s.ratings[me.id]) { delete s.ratings[me.id]; persist(); emit(); } },
      incrementVisit: function (id) { var s = find(id); if (s) { s.visits = Math.max(0, s.visits || 0) + 1; persist(); emit(); } },
      setGeo: function (id, geo) {
        var s = find(id);
        if (!s) return Promise.resolve();
        s.lat = (typeof geo.lat === "number" && isFinite(geo.lat)) ? geo.lat : null;
        s.lng = (typeof geo.lng === "number" && isFinite(geo.lng)) ? geo.lng : null;
        s.geoAddr = String(geo.geoAddr || "");
        persist(); emit();
        return Promise.resolve();
      },
      importSpots: function (list) {
        var added = 0, merged = 0;
        list.forEach(function (s) {
          var ex = null;
          for (var i = 0; i < spots.length; i++) if (spots[i].name.toLowerCase() === s.name.toLowerCase()) { ex = spots[i]; break; }
          if (ex) {
            Object.keys(s.ratings).forEach(function (k) { ex.ratings[k] = s.ratings[k]; });
            if (!ex.cuisine && s.cuisine) ex.cuisine = s.cuisine;
            if (!ex.address && s.address) ex.address = s.address;
            if (!ex.notes && s.notes) ex.notes = s.notes;
            if (!ex.visits && s.visits) ex.visits = s.visits;
            merged++;
          } else { s.id = uid(); spots.push(s); added++; }
        });
        persist(); emit();
        return { added: added, merged: merged };
      }
    };
  }

  // ----- Firebase (shared, realtime) store -----
  function firebaseConfig() {
    var c = window.LUNCH_CONFIG && window.LUNCH_CONFIG.firebase;
    if (c && c.apiKey && c.projectId && c.appId) return c;
    return null;
  }

  function createFirebaseStore(cfg) {
    var fs = null, db = null, me = { id: "", name: "" }, spotsCache = [], cb = null;
    function emit() { if (cb) cb({ spots: spotsCache.slice(), me: { id: me.id, name: me.name } }); }
    function spotRef(id) { return fs.doc(db, "spots", id); }
    return {
      shared: true,
      start: function (onChange) {
        cb = onChange;
        return (async function () {
          var V = "https://www.gstatic.com/firebasejs/10.12.2/";
          var appMod = await import(V + "firebase-app.js");
          fs = await import(V + "firebase-firestore.js");
          var authMod = await import(V + "firebase-auth.js");
          var app = appMod.initializeApp(cfg);
          db = fs.getFirestore(app);
          var auth = authMod.getAuth(app);
          await authMod.setPersistence(auth, authMod.browserLocalPersistence).catch(function () {});
          await authMod.signInAnonymously(auth);
          var user = await new Promise(function (res) {
            var off = authMod.onAuthStateChanged(auth, function (u) { if (u) { off(); res(u); } });
          });
          me.id = user.uid;
          try {
            var pdoc = await fs.getDoc(fs.doc(db, "people", me.id));
            if (pdoc.exists()) me.name = String(pdoc.data().name || "");
          } catch (e) {}
          fs.onSnapshot(fs.collection(db, "spots"), function (snap) {
            spotsCache = snap.docs.map(function (d) {
              var data = d.data() || {};
              if (data.createdAt && typeof data.createdAt.toMillis === "function") data.createdAt = data.createdAt.toMillis();
              return normalizeSpot({
                id: d.id, name: data.name, cuisine: data.cuisine, price: data.price,
                address: data.address, notes: data.notes, ratings: data.ratings || {},
                visits: data.visits, lat: data.lat, lng: data.lng, geoAddr: data.geoAddr,
                createdAt: data.createdAt
              });
            }).filter(Boolean);
            emit();
          }, function (err) { console.error("spots snapshot", err); toast("Sync error — check Firestore rules"); });
          emit();
        })();
      },
      setMyName: function (name) {
        me.name = name;
        emit();
        return fs.setDoc(fs.doc(db, "people", me.id), { name: name, updatedAt: fs.serverTimestamp() }, { merge: true })
          .catch(function (e) { console.error(e); toast("Couldn't save your name"); });
      },
      addSpot: function (spot) {
        return fs.setDoc(fs.doc(db, "spots", spotDocId(spot.name)), {
          name: spot.name, cuisine: spot.cuisine, price: spot.price,
          address: spot.address, notes: spot.notes, visits: 0, ratings: {},
          createdAt: fs.serverTimestamp()
        }).catch(function (e) { console.error(e); toast("Couldn't add spot"); });
      },
      deleteSpot: function (id) { return fs.deleteDoc(spotRef(id)).catch(function (e) { console.error(e); toast("Couldn't delete"); }); },
      setRating: function (id, value) {
        var u = {}; u["ratings." + me.id] = { n: me.name, v: value };
        return fs.updateDoc(spotRef(id), u).catch(function (e) { console.error(e); toast("Couldn't save rating"); });
      },
      clearRating: function (id) {
        var u = {}; u["ratings." + me.id] = fs.deleteField();
        return fs.updateDoc(spotRef(id), u).catch(function (e) { console.error(e); });
      },
      incrementVisit: function (id) {
        return fs.updateDoc(spotRef(id), { visits: fs.increment(1) }).catch(function (e) { console.error(e); });
      },
      setGeo: function (id, geo) {
        var u = {
          lat: (typeof geo.lat === "number" && isFinite(geo.lat)) ? geo.lat : null,
          lng: (typeof geo.lng === "number" && isFinite(geo.lng)) ? geo.lng : null,
          geoAddr: String(geo.geoAddr || "")
        };
        return fs.updateDoc(spotRef(id), u).catch(function (e) { console.error(e); });
      },
      importSpots: function (list) {
        var added = 0, merged = 0, ops = [];
        list.forEach(function (s) {
          var ex = null;
          for (var i = 0; i < spotsCache.length; i++) if (spotsCache[i].name.toLowerCase() === s.name.toLowerCase()) { ex = spotsCache[i]; break; }
          if (ex) {
            var u = {};
            Object.keys(s.ratings).forEach(function (k) { u["ratings." + k] = s.ratings[k]; });
            if (Object.keys(u).length) ops.push(fs.updateDoc(spotRef(ex.id), u));
            merged++;
          } else {
            ops.push(fs.setDoc(fs.doc(db, "spots", spotDocId(s.name)), {
              name: s.name, cuisine: s.cuisine, price: s.price, address: s.address,
              notes: s.notes, visits: s.visits || 0, ratings: s.ratings || {}, createdAt: fs.serverTimestamp()
            }));
            added++;
          }
        });
        return Promise.all(ops).then(function () { return { added: added, merged: merged }; })
          .catch(function (e) { console.error(e); toast("Some imports failed"); return { added: added, merged: merged }; });
      }
    };
  }

  /* ---------- Init ---------- */
  function init() {
    initTheme();
    bindEvents();
    setWeightMode(loadWeight());
    setDistanceMax(loadDistanceMax());
    var cfg = firebaseConfig();
    store = cfg ? createFirebaseStore(cfg) : createLocalStore();
    setFooter(!!cfg);
    renderUser();
    Promise.resolve(store.start(onData)).catch(function (e) {
      console.error("Shared data failed, using local mode", e);
      toast("Couldn't connect to shared data — using this device only");
      store = createLocalStore();
      setFooter(false);
      store.start(onData);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

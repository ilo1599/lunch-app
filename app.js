/* ============================================================
   Rotterdam Lunch Roulette — app logic
   Plain ES5+/DOM, no build step. Works from file:// or a server.
   Data persists in localStorage. Export/Import to share with the team.
   ============================================================ */
(function () {
  "use strict";

  var STORAGE_KEY = "rotterdam_lunch_spots_v1";
  var THEME_KEY = "rotterdam_lunch_theme";
  var USER_KEY = "rotterdam_lunch_user";
  var WEIGHT_KEY = "rotterdam_lunch_weight";

  // Names used to label legacy/anonymous numeric ratings when upgrading old data.
  var LEGACY_NAMES = ["Sanne", "Tom", "Lotte", "Daan", "Emma", "Noor", "Bram", "Eva"];

  /* ---------- Tiny helpers ---------- */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function uid() {
    return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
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

  /* ---------- Rating helpers ----------
     Ratings are stored as [{ by: <name>, value: 1..5 }] — one entry per person. */
  function ratingValues(ratings) {
    return (ratings || []).map(function (r) { return r.value; });
  }
  function spotAvg(s) { return average(ratingValues(s.ratings)); }
  function voteCount(s) { return s.ratings ? s.ratings.length : 0; }
  function myRating(s) {
    if (!state.user) return 0;
    for (var i = 0; i < s.ratings.length; i++) {
      if (s.ratings[i].by.toLowerCase() === state.user.toLowerCase()) return s.ratings[i].value;
    }
    return 0;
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

  // Accepts legacy number[] or new [{by,value}] and returns clean [{by,value}] (one per person).
  function normalizeRatings(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [], indexByPerson = {};
    raw.forEach(function (item, i) {
      var by, value;
      if (typeof item === "number") {
        by = LEGACY_NAMES[i % LEGACY_NAMES.length];
        value = item;
      } else if (item && typeof item === "object") {
        by = String(item.by == null ? "" : item.by).trim() || LEGACY_NAMES[i % LEGACY_NAMES.length];
        value = Number(item.value);
      } else {
        return;
      }
      value = Math.max(1, Math.min(5, Math.round(value || 0)));
      if (!(value >= 1 && value <= 5)) return;
      by = by.slice(0, 24);
      var key = by.toLowerCase();
      if (indexByPerson[key] != null) { out[indexByPerson[key]].value = value; }
      else { indexByPerson[key] = out.length; out.push({ by: by, value: value }); }
    });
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
    cuisine: null,      // null = all
    user: "",           // current rater's name
    weightMode: "equal" // equal | less | more  (randomiser weighting by visits)
  };

  var pendingRating = null; // a rating to apply right after the user sets their name

  function load() {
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

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.spots));
    } catch (e) {
      toast("Couldn't save — storage may be full or blocked");
    }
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
      createdAt: Number(o.createdAt) || Date.now()
    };
  }

  /* ---------- Derived data ---------- */
  function topRatedId() {
    var best = null, bestAvg = -1;
    state.spots.forEach(function (s) {
      if (!s.ratings.length) return;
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
      rating: function (a, b) { return spotAvg(b) - spotAvg(a) || b.ratings.length - a.ratings.length; },
      votes: function (a, b) { return b.ratings.length - a.ratings.length; },
      newest: function (a, b) { return b.createdAt - a.createdAt; },
      name: function (a, b) { return a.name.localeCompare(b.name); },
      price: function (a, b) { return a.price - b.price; }
    };
    return list.sort(sorters[state.sort] || sorters.rating);
  }

  /* ---------- Rendering ---------- */
  var PIN_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  var NOTE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var TRASH_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
  var REPEAT_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';

  function render() {
    renderStats();
    renderChips();
    renderList();
  }

  function renderStats() {
    var bar = $("#statsBar");
    var total = state.spots.length;
    var votes = state.spots.reduce(function (n, s) { return n + s.ratings.length; }, 0);
    var rated = state.spots.filter(function (s) { return s.ratings.length; });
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

    // "Who rated" chips, highest score first, current user highlighted.
    var raters = s.ratings.slice().sort(function (a, b) { return b.value - a.value; }).map(function (r) {
      var me = state.user && r.by.toLowerCase() === state.user.toLowerCase();
      return '<span class="rater' + (me ? " rater--me" : "") + '" title="' + esc(r.by) + ' rated ' + r.value + ' out of 5">' +
        '<span class="rater__dot" style="background:' + personColor(r.by) + '"></span>' +
        '<span class="rater__name">' + esc(r.by) + (me ? " (you)" : "") + '</span>' +
        '<span class="rater__score">' + r.value + '★</span>' +
      '</span>';
    }).join("");

    var clearBtn = mine
      ? '<button class="rating-clear" data-action="clear" data-id="' + esc(s.id) + '" type="button" title="Remove my vote">Clear my vote</button>'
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
        (s.cuisine ? '<div class="card__badges"><span class="badge">' + esc(s.cuisine) + "</span></div>" : "") +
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

  /* ---------- Mutations ---------- */
  function addSpot(data) {
    var spot = normalizeSpot(data);
    if (!spot) return false;
    spot.id = uid();
    spot.createdAt = Date.now();
    state.spots.push(spot);
    save();
    render();
    return true;
  }

  function rateSpot(id, value) {
    var s = findSpot(id);
    if (!s) return;
    value = Math.max(1, Math.min(5, value | 0));
    if (!state.user) { pendingRating = { id: id, value: value }; openNameModal(); return; }
    var existing = null;
    for (var i = 0; i < s.ratings.length; i++) {
      if (s.ratings[i].by.toLowerCase() === state.user.toLowerCase()) { existing = s.ratings[i]; break; }
    }
    if (existing) existing.value = value;
    else s.ratings.push({ by: state.user, value: value });
    save();
    render();
    toast("You rated " + s.name + " " + value + "★");
  }

  function clearMyVote(id) {
    var s = findSpot(id);
    if (!s || !state.user) return;
    s.ratings = s.ratings.filter(function (r) { return r.by.toLowerCase() !== state.user.toLowerCase(); });
    save();
    render();
    toast("Removed your vote for " + s.name);
  }

  function deleteSpot(id) {
    var s = findSpot(id);
    if (!s) return;
    if (!window.confirm("Remove “" + s.name + "” from the list?")) return;
    state.spots = state.spots.filter(function (x) { return x.id !== id; });
    save();
    render();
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

  function getPool() {
    var mode = $("#poolSelect").value;
    if (mode === "filtered") return getFiltered();
    if (mode === "top") {
      return state.spots.filter(function (s) { return s.ratings.length && spotAvg(s) >= 4; });
    }
    return state.spots.slice();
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
    if (winner.ratings.length) bits.push(spotAvg(winner).toFixed(1) + "★ (" + winner.ratings.length + ")");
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

      var added = 0, merged = 0;
      imported.forEach(function (raw) {
        var s = normalizeSpot(raw);
        if (!s) return;
        var existing = null;
        for (var i = 0; i < state.spots.length; i++) {
          if (state.spots[i].name.toLowerCase() === s.name.toLowerCase()) { existing = state.spots[i]; break; }
        }
        if (existing) {
          s.ratings.forEach(function (r) {
            var found = null;
            for (var j = 0; j < existing.ratings.length; j++) {
              if (existing.ratings[j].by.toLowerCase() === r.by.toLowerCase()) { found = existing.ratings[j]; break; }
            }
            if (found) found.value = r.value;
            else existing.ratings.push(r);
          });
          if (!existing.cuisine && s.cuisine) existing.cuisine = s.cuisine;
          if (!existing.address && s.address) existing.address = s.address;
          if (!existing.notes && s.notes) existing.notes = s.notes;
          merged++;
        } else {
          s.id = uid();
          state.spots.push(s);
          added++;
        }
      });
      save();
      render();
      toast("Imported: " + added + " new, " + merged + " merged");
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

  /* ---------- Identity ---------- */
  function loadUser() {
    try { return localStorage.getItem(USER_KEY) || ""; } catch (e) { return ""; }
  }
  function saveUser() {
    try { localStorage.setItem(USER_KEY, state.user); } catch (e) {}
  }
  function renderUser() {
    var avatar = $("#userAvatar");
    var nameEl = $("#userName");
    if (state.user) {
      avatar.textContent = initials(state.user);
      avatar.style.background = personColor(state.user);
      avatar.style.color = "#fff";
      nameEl.textContent = state.user;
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
    input.value = state.user || "";
    $("#nameModal").hidden = false;
    setTimeout(function () { input.focus(); input.select(); }, 0);
  }
  function closeNameModal() {
    $("#nameModal").hidden = true;
    pendingRating = null;
  }
  function setUser(name) {
    name = String(name || "").trim().slice(0, 24);
    if (!name) { toast("Please enter a name"); return; }
    state.user = name;
    saveUser();
    $("#nameModal").hidden = true;
    renderUser();
    render();
    var pr = pendingRating;
    pendingRating = null;
    if (pr) { rateSpot(pr.id, pr.value); }
    else { toast("Hi " + name + "! Click a spot's stars to rate it."); }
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
      var ok = addSpot({
        name: fd.get("name"),
        cuisine: fd.get("cuisine"),
        price: fd.get("price"),
        address: fd.get("address"),
        notes: fd.get("notes"),
        ratings: []
      });
      if (ok) {
        e.target.reset();
        setAddOpen(false);
        toast("Added! Give it a rating ⭐");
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
    $("#acceptPick").addEventListener("click", function () {
      var w = roulette.winner;
      if (w) {
        var s = findSpot(w.id);
        if (s) { s.visits = Math.max(0, s.visits || 0) + 1; save(); render(); }
      }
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
      setUser($("#nameInput").value);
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

  /* ---------- Init ---------- */
  function init() {
    initTheme();
    state.user = loadUser();
    var loaded = load();
    state.spots = loaded && loaded.length ? loaded : seedSpots();
    save(); // persist (also upgrades any legacy rating format in place)
    bindEvents();
    setWeightMode(loadWeight()); // restore weighting preference + hint
    renderUser();
    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

/* World Travel Map — static, no build step. Data is read from data/*.json at load. */
(function () {
  "use strict";

  var CAT_GROUP = {
    "sight/landmark": "Sights & culture", "temple/shrine": "Sights & culture", "museum": "Sights & culture",
    "food": "Food & cafes", "cafe/dessert": "Food & cafes",
    "nature/hike": "Nature & views", "beach": "Nature & views", "viewpoint": "Nature & views",
    "shopping": "Shopping", "nightlife": "Nightlife", "stay": "Stays",
    "activity/experience": "Activities", "transport": "Activities",
    "anime pilgrimage": "Anime", "urbex": "Urbex",
    "city": "Cities & areas", "neighborhood": "Cities & areas", "region/area": "Cities & areas"
  };
  // Muted, distinguishable data colours (marks only; text stays neutral).
  var GROUP_COLOR = {
    "Sights & culture": "#3b6fb6", "Food & cafes": "#c8553d", "Nature & views": "#3f8f4f",
    "Shopping": "#d89a2b", "Nightlife": "#6d4c9f", "Stays": "#2a8c8c", "Activities": "#c2477a",
    "Anime": "#e07a9a", "Urbex": "#7a5c48", "Cities & areas": "#8a8f98"
  };
  var VER_ORDER = { verified: 0, likely: 1, unverified: 2, disputed: 3 };
  var HOME = [34.0029, -84.1446]; // Duluth, GA

  var QUICK = {
    home: { label: "Near home", test: function (p) { return has(p.tags, "Atlanta metro"); } },
    ga: { label: "GA day trips", test: function (p) { return has(p.tags, "Atlanta day trip") || (p.region === "Georgia" && !has(p.tags, "Atlanta metro")); } },
    chicago: { label: "Chicago", test: function (p) { return has(p.tags, "Chicago"); } },
    free: { label: "Free", test: function (p) { return has(p.tags, "free"); } },
    urbex: { label: "Urbex", test: function (p) { return p.category === "urbex" || has(p.tags, "urbex"); } },
    anime: { label: "Anime", test: function (p) { return p.category === "anime pilgrimage" || has(p.tags, "anime"); } }
  };

  var ALL = [], TIPS = {}, state = { q: "", country: "", city: "", cat: "", tag: "", ver: "", quick: "" };
  var sort = { key: "country", dir: 1 }, limit = 100, map, cluster, markers = {}, filtered = [];

  function has(a, v) { return (a || []).indexOf(v) !== -1; }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : "#"; }
  function group(p) { return CAT_GROUP[p.category] || "Cities & areas"; }
  function color(p) { return GROUP_COLOR[group(p)]; }
  function markerOpts(p) {
    var base = { radius: 7, color: "#ffffff", weight: 1.5, dashArray: null, fillColor: color(p), fillOpacity: 0.92 };
    if (window.TravelSocial && window.TravelSocial.markerStyle) return window.TravelSocial.markerStyle(p, base) || base;
    return base;
  }
  function restyleMarkers() {
    ALL.forEach(function (p) {
      var m = markers[p._i];
      if (m) m.setStyle(markerOpts(p));
    });
  }
  function pinned(p) { return typeof p.lat === "number" && typeof p.lon === "number"; }
  function uniq(arr) { return Array.from(new Set(arr.filter(Boolean))); }
  function countBy(arr, fn) { var m = {}; arr.forEach(function (x) { [].concat(fn(x)).forEach(function (k) { if (k) m[k] = (m[k] || 0) + 1; }); }); return m; }
  function km(a, b) {
    var R = 6371, toR = Math.PI / 180, dLat = (b[0] - a[0]) * toR, dLon = (b[1] - a[1]) * toR;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function trunc(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n - 1).trim() + "…" : s; }
  function reelLinks(p) {
    return (p.sources || []).map(function (u, i, a) { return '<a href="' + esc(safeUrl(u)) + '" target="_blank" rel="noopener">' + (a.length > 1 ? "Reel " + (i + 1) : "Reel") + "</a>"; }).join("");
  }
  function mapsLink(p) { return '<a href="' + esc(safeUrl(p.maps_link)) + '" target="_blank" rel="noopener">Google Maps</a>'; }

  // ---------- load ----------
  Promise.all([
    fetch("data/world_places.json").then(function (r) { if (!r.ok) throw new Error("places " + r.status); return r.json(); }),
    fetch("data/world_tips.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    fetch("data/place_photos.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    fetch("data/reel_status.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    fetch("data/reel_frames.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
  ]).then(function (res) {
    if (window.PlaceDetail) { window.PlaceDetail.setPhotos(res[2] || {}); window.PlaceDetail.setReelStatus(res[3] || {}); window.PlaceDetail.setFrames(res[4] || {}); }
    ALL = res[0].map(function (p, i) {
      p._i = i;
      p._km = typeof p.km_from_home === "number" ? p.km_from_home : (pinned(p) ? Math.round(km(HOME, [p.lat, p.lon])) : null);
      p._text = [p.name, p.native_name, p.city, p.region, p.country, p.neighborhood, p.category, p.subcategory, p.what_to_do, p.tips, (p.tags || []).join(" ")].join(" ").toLowerCase();
      return p;
    });
    TIPS = res[1] || {};
    init();
  }).catch(function (e) {
    $("lede").textContent = "Could not load data/world_places.json (" + e.message + "). If you opened the file directly, serve the folder over http instead.";
  });

  function init() {
    var countries = uniq(ALL.map(function (p) { return p.country; }));
    var dates = ALL.map(function (p) { return p.added_date || ""; }).sort();
    $("lede").textContent = ALL.length + " places in " + countries.length + " countries from saved travel, nature, Chicago, urbex, Asia, cooking and Fun reels. " +
      ALL.filter(pinned).length + " have a map pin; the rest are in the table with a Google Maps search link.";
    $("foot").innerHTML = "Data updated " + esc(dates[dates.length - 1] || "—") + ". Map tiles and data © <a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\" rel=\"noopener\">OpenStreetMap</a> contributors.";

    fillSelect($("f-country"), "All countries", sortedKeys(countBy(ALL, function (p) { return p.country; })));
    fillSelect($("f-cat"), "All categories", sortedKeys(countBy(ALL, function (p) { return p.category; })));
    fillSelect($("f-tag"), "All tags", sortedKeys(countBy(ALL, function (p) { return p.tags; })));
    fillSelect($("f-ver"), "Any status", ["verified", "likely", "unverified", "disputed"].filter(function (v) { return ALL.some(function (p) { return p.verification === v; }); }));
    fillCities();

    // legend
    $("legend").innerHTML = Object.keys(GROUP_COLOR).map(function (g) { return '<span><i style="background:' + GROUP_COLOR[g] + '"></i>' + esc(g) + "</span>"; }).join("");

    // map
    map = L.map("map", { worldCopyJump: true, zoomControl: true, preferCanvas: false }).setView([25, 10], 2);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, subdomains: "abc", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 44, spiderfyOnMaxZoom: true });
    map.addLayer(cluster);
    ALL.filter(pinned).forEach(function (p) {
      var m = L.circleMarker([p.lat, p.lon], markerOpts(p));
      // click opens the detail panel; hover (mouse only) shows a small photo card
      m.on("click", function () { openDetail(p, { fromMarker: true }); });
      if (window.PlaceDetail) m.bindTooltip(function () { return window.PlaceDetail.tipHtml(p); }, { direction: "top", offset: [0, -8], opacity: 1, className: "tip" });
      markers[p._i] = m;
    });

    // events
    $("f-q").addEventListener("input", debounce(function (e) { state.q = e.target.value.trim().toLowerCase(); apply(); }, 150));
    $("f-country").addEventListener("change", function (e) { state.country = e.target.value; state.city = ""; fillCities(); syncTips(); apply(true); });
    $("f-city").addEventListener("change", function (e) { state.city = e.target.value; apply(true); });
    $("f-cat").addEventListener("change", function (e) { state.cat = e.target.value; apply(true); });
    $("f-tag").addEventListener("change", function (e) { state.tag = e.target.value; apply(true); });
    $("f-ver").addEventListener("change", function (e) { state.ver = e.target.value; apply(true); });
    $("reset").addEventListener("click", function () {
      resetFilters();
      if (window.TravelSocial && window.TravelSocial.onReset) window.TravelSocial.onReset();
      apply(true);
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-quick]"), function (b) {
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () {
        var k = b.getAttribute("data-quick"), on = state.quick !== k;
        resetFilters(); state.quick = on ? k : ""; apply(true);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("th[data-sort]"), function (th) {
      th.addEventListener("click", function () {
        var k = th.getAttribute("data-sort");
        sort = { key: k, dir: sort.key === k ? -sort.dir : 1 }; renderTable();
      });
    });
    $("more").addEventListener("click", function () { limit += 100; renderTable(); });

    initItinerary();
    initTips();
    var byId = {};
    ALL.forEach(function (p) { if (p.id) byId[p.id] = p; });
    window.TravelMap = {
      map: map,
      cluster: cluster,
      markers: markers,
      places: ALL,
      byId: byId,
      passes: function (p, skip) { return matches(p, skip); },
      focus: focusPlace,
      openDetail: function (id) { var p = byId[id]; if (p) openDetail(p, {}); },
      closeDetail: function () { if (window.PlaceDetail) window.PlaceDetail.close(); },
      refreshDetail: function () { if (window.PlaceDetail) window.PlaceDetail.refresh(); },
      restyle: restyleMarkers,
      renderTable: renderTable,
      rerender: function (fit) { apply(!!fit); }
    };
    if (window.PlaceDetail) window.PlaceDetail.init({
      byId: byId, color: color, pinned: pinned,
      showOnMap: function (p) { if (markers[p._i]) { window.PlaceDetail.close(); focusPlace(p._i, true); } },
      onOpen: onDetailOpen, onClose: onDetailClose
    });
    if (window.TravelSocial && window.TravelSocial.start) window.TravelSocial.start(window.TravelMap);
    apply(true);
  }

  function sortedKeys(m) { return Object.keys(m).sort(function (a, b) { return m[b] - m[a] || a.localeCompare(b); }); }
  function fillSelect(sel, allLabel, values, counts) {
    sel.innerHTML = '<option value="">' + esc(allLabel) + "</option>" + values.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + (counts ? " (" + counts[v] + ")" : "") + "</option>"; }).join("");
  }
  function fillCities() {
    var pool = state.country ? ALL.filter(function (p) { return p.country === state.country; }) : ALL;
    var c = countBy(pool, function (p) { return p.city; });
    fillSelect($("f-city"), "All cities", Object.keys(c).sort(function (a, b) { return a.localeCompare(b); }));
    $("f-city").value = state.city;
  }
  function resetFilters() {
    state = { q: "", country: "", city: "", cat: "", tag: "", ver: "", quick: "" };
    $("f-q").value = ""; $("f-country").value = ""; $("f-cat").value = ""; $("f-tag").value = ""; $("f-ver").value = "";
    fillCities();
  }
  function debounce(fn, ms) { var t; return function (e) { clearTimeout(t); t = setTimeout(function () { fn(e); }, ms); }; }

  function matches(p, skip) {
    if (state.q && p._text.indexOf(state.q) === -1) return false;
    if (state.country && skip !== "country" && p.country !== state.country) return false;
    if (state.city && p.city !== state.city) return false;
    if (state.cat && skip !== "cat" && p.category !== state.cat) return false;
    if (state.tag && !has(p.tags, state.tag)) return false;
    if (state.ver && p.verification !== state.ver) return false;
    if (state.quick && !QUICK[state.quick].test(p)) return false;
    if (skip !== "track" && window.TravelSocial && window.TravelSocial.pass && !window.TravelSocial.pass(p)) return false;
    return true;
  }

  function apply(fit) {
    filtered = ALL.filter(function (p) { return matches(p); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-quick]"), function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-quick") === state.quick)); });
    var pins = filtered.filter(pinned);
    cluster.clearLayers();
    cluster.addLayers(pins.map(function (p) { return markers[p._i]; }));
    $("count").textContent = filtered.length + " places · " + pins.length + " on the map";
    if (fit) {
      var tracked = window.TravelSocial && window.TravelSocial.trackActive && window.TravelSocial.trackActive();
      var any = state.q || state.country || state.city || state.cat || state.tag || state.ver || state.quick || tracked;
      if (any && pins.length) map.fitBounds(L.latLngBounds(pins.map(function (p) { return [p.lat, p.lon]; })).pad(0.15), { maxZoom: 13 });
      else if (!any) map.setView([25, 10], 2);
    }
    limit = 100;
    renderBars();
    renderTable();
    if (window.TravelSocial && window.TravelSocial.onApply) window.TravelSocial.onApply();
  }

  function renderBars() {
    // counts ignore their own dimension so you can switch between countries/categories.
    var byC = countBy(ALL.filter(function (p) { return matches(p, "country"); }), function (p) { return p.country; });
    var byK = countBy(ALL.filter(function (p) { return matches(p, "cat"); }), function (p) { return p.category; });
    bars($("by-country"), byC, state.country, function (k) { state.country = state.country === k ? "" : k; state.city = ""; $("f-country").value = state.country; fillCities(); apply(true); });
    bars($("by-cat"), byK, state.cat, function (k) { state.cat = state.cat === k ? "" : k; $("f-cat").value = state.cat; apply(true); }, true);
  }
  function bars(el, m, active, onPick, dots) {
    var keys = sortedKeys(m), max = keys.length ? m[keys[0]] : 1;
    el.innerHTML = keys.map(function (k) {
      var dot = dots ? '<i class="dot" style="background:' + (GROUP_COLOR[CAT_GROUP[k]] || "#8a8f98") + '"></i>' : "";
      return '<li><button type="button" data-k="' + esc(k) + '" aria-pressed="' + (active === k) + '"><span class="lab">' + dot + esc(k) + '</span><span class="track"><span class="fill" style="width:' + (100 * m[k] / max).toFixed(1) + '%"></span></span><span class="n">' + m[k] + "</span></button></li>";
    }).join("");
    Array.prototype.forEach.call(el.querySelectorAll("button"), function (b) { b.addEventListener("click", function () { onPick(b.getAttribute("data-k")); }); });
  }

  function sortVal(p, k) {
    if (k === "km") return p._km == null ? Infinity : p._km;
    if (k === "verification") return VER_ORDER[p.verification] != null ? VER_ORDER[p.verification] : 9;
    return String(p[k] || "~").toLowerCase();
  }
  function renderTable() {
    var k = sort.key, d = sort.dir;
    var rows = filtered.slice().sort(function (a, b) {
      var x = sortVal(a, k), y = sortVal(b, k);
      if (k === "country") { x = x + "|" + String(a.city || "~").toLowerCase() + "|" + a.name.toLowerCase(); y = y + "|" + String(b.city || "~").toLowerCase() + "|" + b.name.toLowerCase(); }
      return (x < y ? -1 : x > y ? 1 : 0) * d || a.name.localeCompare(b.name);
    });
    Array.prototype.forEach.call(document.querySelectorAll("th[data-sort]"), function (th) {
      if (th.getAttribute("data-sort") === k) th.setAttribute("aria-sort", d > 0 ? "ascending" : "descending"); else th.removeAttribute("aria-sort");
    });
    $("table-count").textContent = "(" + rows.length + ")";
    var showMine = window.TravelSocial && window.TravelSocial.tableOn && window.TravelSocial.tableOn();
    var thMine = document.querySelector("#tbl th[data-social]");
    if (thMine) thMine.hidden = !showMine;
    var tb = document.querySelector("#tbl tbody");
    tb.innerHTML = rows.slice(0, limit).map(function (p) {
      var name = '<button type="button" class="pname" data-i="' + p._i + '">' + esc(p.name) + "</button>" + (pinned(p) ? "" : ' <span class="nopin-tag" title="No reliable map pin">no pin</span>');
      var thumb = window.PlaceDetail ? window.PlaceDetail.thumb(p, "row-thumb") : "";
      return '<tr data-i="' + p._i + '"><td><div class="place-cell">' + thumb + '<div class="place-txt">' + name + '<span class="sub">' + esc(trunc(p.what_to_do, 110)) + "</span></div></div></td>" +
        "<td>" + esc(p.city || "—") + "</td><td>" + esc(p.country) + '</td><td class="col-hide">' + esc(p.category) + "</td>" +
        '<td><span class="status ' + esc(p.verification) + '">' + esc(p.verification) + "</span></td>" +
        '<td class="num col-hide">' + (p._km == null ? "—" : p._km.toLocaleString() + " km") + "</td>" +
        '<td class="links">' + mapsLink(p).replace("Google Maps", "Maps") + reelLinks(p) + "</td>" +
        (showMine ? '<td class="marks">' + window.TravelSocial.tableCell(p) + "</td>" : "") + "</tr>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("#tbl thead th"), function (th, i) { th.classList.toggle("col-hide", i === 3 || i === 5); });
    $("more").parentNode.hidden = rows.length <= limit;
    $("more").textContent = "Show more (" + (rows.length - limit) + " left)";
    Array.prototype.forEach.call(tb.querySelectorAll("button.pname"), function (b) {
      b.addEventListener("click", function () { openDetail(ALL[+b.getAttribute("data-i")], {}); });
    });
    Array.prototype.forEach.call(tb.querySelectorAll("tr[data-i]"), function (tr) {
      tr.addEventListener("click", function (e) {
        if (e.target.closest("a, button, input, select, textarea")) return;
        openDetail(ALL[+tr.getAttribute("data-i")], {});
      });
    });
  }

  // ---------- detail panel ----------
  var selRing = null;
  function openDetail(p, opts) {
    if (!p) return;
    if (window.PlaceDetail) window.PlaceDetail.open(p, opts || {});
    else if (markers[p._i]) markers[p._i].openPopup && markers[p._i].openPopup();
  }
  function onDetailOpen(p, opts) {
    if (!map || !pinned(p)) { clearRing(); return; }
    var ll = [p.lat, p.lon];
    if (!selRing) selRing = L.circleMarker(ll, { radius: 13, color: "#1f6b56", weight: 2, fillOpacity: 0, interactive: false }).addTo(map);
    else selRing.setLatLng(ll);
    if (opts && opts.fromMarker) { keepClear(ll); return; }
    if (opts && opts.fromHash) {
      var m = markers[p._i];
      if (m && !cluster.hasLayer(m)) cluster.addLayer(m);
      map.setView(ll, 12);
      keepClear(ll, 12);
    }
  }
  // nudge the map so the selected pin is not hidden under the panel
  function keepClear(ll, z) {
    setTimeout(function () {
      var panel = document.getElementById("detail"); if (!panel || panel.hidden) return;
      var pr = panel.getBoundingClientRect(), mr = map.getContainer().getBoundingClientRect();
      if (pr.width > window.innerWidth * 0.7) return; // phone bottom sheet: handled below
      var pt = map.latLngToContainerPoint(ll), px = mr.left + pt.x;
      if (px > pr.left - 24) map.panBy([px - (pr.left - 120), 0], { animate: true });
    }, 50);
  }
  function onDetailClose() { clearRing(); }
  function clearRing() { if (selRing && map) { map.removeLayer(selRing); selRing = null; } }

  function focusPlace(i, keepOpen) {
    var m = markers[i]; if (!m) return;
    document.getElementById("map-sec").scrollIntoView({ behavior: "smooth", block: "start" });
    if (!cluster.hasLayer(m)) cluster.addLayer(m);
    cluster.zoomToShowLayer(m, function () { if (!keepOpen) openDetail(ALL[i], { fromMarker: true }); });
  }

  // ---------- itinerary ----------
  function initItinerary() {
    var pins = ALL.filter(pinned);
    var cityCounts = countBy(pins, function (p) { return p.city ? p.city + "|" + p.country : ""; });
    var countryCounts = countBy(pins, function (p) { return p.country; });
    var regionCounts = countBy(pins, function (p) { return p.region ? p.region + "|" + p.country : ""; });
    var opts = ['<option value="filters">Current filters</option>'];
    opts.push('<optgroup label="Cities">' + sortedKeys(cityCounts).filter(function (k) { return cityCounts[k] >= 2; }).map(function (k) {
      var s = k.split("|"); return '<option value="city|' + esc(k) + '">' + esc(s[0] + ", " + s[1]) + " (" + cityCounts[k] + ")</option>"; }).join("") + "</optgroup>");
    opts.push('<optgroup label="Regions">' + sortedKeys(regionCounts).filter(function (k) { return regionCounts[k] >= 3; }).map(function (k) {
      var s = k.split("|"); return '<option value="region|' + esc(k) + '">' + esc(s[0] + ", " + s[1]) + " (" + regionCounts[k] + ")</option>"; }).join("") + "</optgroup>");
    opts.push('<optgroup label="Countries">' + sortedKeys(countryCounts).map(function (k) {
      return '<option value="country|' + esc(k) + '">' + esc(k) + " (" + countryCounts[k] + ")</option>"; }).join("") + "</optgroup>");
    $("i-area").innerHTML = opts.join("");
    var tokyo = Array.prototype.find.call($("i-area").options, function (o) { return /^city\|Tokyo\|/.test(o.value); });
    if (tokyo) $("i-area").value = tokyo.value;
    $("i-days").innerHTML = [1, 2, 3, 4, 5, 6, 7, 10, 14].map(function (d) { return '<option value="' + d + '"' + (d === 3 ? " selected" : "") + ">" + d + "</option>"; }).join("");
    $("i-max").innerHTML = [3, 4, 5, 6, 8, 12].map(function (d) { return '<option value="' + d + '"' + (d === 6 ? " selected" : "") + ">" + d + "</option>"; }).join("");
    $("i-go").addEventListener("click", buildItinerary);
  }

  function itinPool() {
    var v = $("i-area").value, s = v.split("|");
    if (v === "filters") return { label: "current filters", places: filtered };
    if (s[0] === "city") return { label: s[1] + ", " + s[2], places: ALL.filter(function (p) { return p.city === s[1] && p.country === s[2]; }) };
    if (s[0] === "region") return { label: s[1] + ", " + s[2], places: ALL.filter(function (p) { return p.region === s[1] && p.country === s[2]; }) };
    return { label: s[1], places: ALL.filter(function (p) { return p.country === s[1]; }) };
  }

  // k-means on lat/lon (lon scaled by cos lat), farthest-point seeding, deterministic.
  function clusterDays(pts, k) {
    var c0 = pts.reduce(function (a, p) { return a + p.lat; }, 0) / pts.length, sx = Math.cos(c0 * Math.PI / 180);
    var X = pts.map(function (p) { return [p.lat, p.lon * sx]; });
    function d2(a, b) { var x = a[0] - b[0], y = a[1] - b[1]; return x * x + y * y; }
    var cent = [X[0]];
    while (cent.length < k) {
      var bi = 0, bd = -1;
      X.forEach(function (x, i) { var m = Math.min.apply(null, cent.map(function (c) { return d2(x, c); })); if (m > bd) { bd = m; bi = i; } });
      cent.push(X[bi]);
    }
    var asg = new Array(X.length).fill(0);
    for (var it = 0; it < 30; it++) {
      var changed = false;
      X.forEach(function (x, i) { var b = 0, bd2 = Infinity; cent.forEach(function (c, j) { var dd = d2(x, c); if (dd < bd2) { bd2 = dd; b = j; } }); if (asg[i] !== b) { asg[i] = b; changed = true; } });
      cent = cent.map(function (c, j) {
        var mem = X.filter(function (_, i) { return asg[i] === j; });
        return mem.length ? [mem.reduce(function (a, m) { return a + m[0]; }, 0) / mem.length, mem.reduce(function (a, m) { return a + m[1]; }, 0) / mem.length] : c;
      });
      if (!changed) break;
    }
    var groups = cent.map(function (c, j) { return { c: [c[0], c[1] / sx], items: pts.filter(function (_, i) { return asg[i] === j; }) }; }).filter(function (g) { return g.items.length; });
    return groups;
  }
  function nnOrder(items, start) {
    var left = items.slice(), out = [], cur = start;
    if (!cur) { left.sort(function (a, b) { return b.lat - a.lat; }); cur = [left[0].lat, left[0].lon]; }
    while (left.length) {
      var bi = 0, bd = Infinity;
      left.forEach(function (p, i) { var dd = km(cur, [p.lat, p.lon]); if (dd < bd) { bd = dd; bi = i; } });
      var p = left.splice(bi, 1)[0]; out.push(p); cur = [p.lat, p.lon];
    }
    return out;
  }

  function buildItinerary() {
    var pool = itinPool(), days = +$("i-days").value, maxPer = +$("i-max").value;
    var pins = pool.places.filter(pinned).filter(function (p) { return p.category !== "city" && p.category !== "region/area"; });
    var nopin = pool.places.filter(function (p) { return !pinned(p) && p.category !== "city" && p.category !== "region/area"; });
    var out = $("itin-out");
    if (pins.length < 2) { out.innerHTML = '<p class="note">Fewer than two pinned places in ' + esc(pool.label) + ". Pick a larger area or loosen the filters.</p>"; return; }
    var k = Math.min(days, pins.length);
    var groups = clusterDays(pins, k);
    // order days as a chain of nearest centroids, starting from the northernmost
    var order = [], left = groups.slice();
    left.sort(function (a, b) { return b.c[0] - a.c[0]; });
    var cur = left[0].c;
    while (left.length) { var bi = 0, bd = Infinity; left.forEach(function (g, i) { var dd = km(cur, g.c); if (dd < bd) { bd = dd; bi = i; } }); var g = left.splice(bi, 1)[0]; order.push(g); cur = g.c; }
    var prevEnd = null, html = '<div class="days">';
    order.forEach(function (g, di) {
      var seq = nnOrder(g.items, prevEnd); prevEnd = [seq[seq.length - 1].lat, seq[seq.length - 1].lon];
      var main = seq.slice(0, maxPer), extra = seq.slice(maxPer), walk = 0;
      for (var i = 1; i < main.length; i++) walk += km([main[i - 1].lat, main[i - 1].lon], [main[i].lat, main[i].lon]);
      var area = mostCommon(seq.map(function (p) { return p.neighborhood || p.city; })) || "";
      html += '<div class="day"><h3><span>Day ' + (di + 1) + (area ? " · " + esc(trunc(area, 28)) : "") + '</span><span class="muted">' + main.length + " stops · " + (walk < 1 ? "<1" : Math.round(walk)) + " km</span></h3><ol>" +
        main.map(function (p) { return "<li>" + '<button type="button" class="pname" data-i="' + p._i + '">' + esc(p.name) + '</button><span class="sub">' + esc(p.category) + " · " + mapsLink(p).replace("Google Maps", "Maps") + "</span></li>"; }).join("") + "</ol>" +
        (extra.length ? '<p class="small muted" style="margin-top:8px">Also nearby (' + extra.length + "): " + extra.slice(0, 8).map(function (p) { return esc(p.name); }).join(", ") + (extra.length > 8 ? ", and " + (extra.length - 8) + " more" : "") + "</p>" : "") + "</div>";
    });
    html += "</div>";
    var notes = [];
    if (days > pins.length) notes.push("Only " + pins.length + " pinned places, so this is " + order.length + " day" + (order.length > 1 ? "s" : "") + " rather than " + days + ".");
    if (nopin.length) notes.push(nopin.length + " place" + (nopin.length > 1 ? "s have" : " has") + " no reliable pin and " + (nopin.length > 1 ? "are" : "is") + " left out: " + nopin.slice(0, 12).map(function (p) { return esc(p.name); }).join(", ") + (nopin.length > 12 ? "…" : "") + ".");
    notes.push("Distances are straight-line between stops. Opening hours, closures, tickets and transit are not checked.");
    out.innerHTML = html + '<p class="note">' + notes.join(" ") + "</p>";
    Array.prototype.forEach.call(out.querySelectorAll("button.pname"), function (b) { b.addEventListener("click", function () { focusPlace(+b.getAttribute("data-i")); }); });
  }
  function mostCommon(a) { var m = countBy(a, function (x) { return x; }), k = sortedKeys(m); return k[0]; }

  // ---------- tips ----------
  function initTips() {
    var countries = Object.keys(TIPS);
    if (!countries.length) { $("tips-sec").hidden = true; return; }
    var n = function (c) { return Object.keys(TIPS[c]).reduce(function (a, t) { return a + TIPS[c][t].length; }, 0); };
    countries.sort(function (a, b) { return n(b) - n(a); });
    $("t-country").innerHTML = countries.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + " (" + n(c) + ")</option>"; }).join("");
    $("t-country").addEventListener("change", renderTips);
    renderTips();
  }
  function syncTips() { if (state.country && TIPS[state.country]) { $("t-country").value = state.country; renderTips(); } }
  function renderTips() {
    var c = $("t-country").value, raw = TIPS[c] || {}, topics = {};
    // merge topic keys that differ only by case ("Shopping" / "shopping")
    Object.keys(raw).forEach(function (t) { var k = t.toLowerCase().trim(); topics[k] = (topics[k] || []).concat(raw[t]); });
    $("tips-out").innerHTML = '<div class="tip-group">' + Object.keys(topics).sort(function (a, b) { return topics[b].length - topics[a].length || a.localeCompare(b); }).map(function (t) {
      return '<div class="topic"><h4>' + esc(t.replace(/_/g, " ")) + "</h4><ul>" + topics[t].map(function (x) {
        return "<li>" + esc(x.tip) + (x.source ? ' <a href="' + esc(safeUrl(x.source)) + '" target="_blank" rel="noopener">source</a>' : "") + "</li>";
      }).join("") + "</ul></div>";
    }).join("") + "</div>";
  }
})();

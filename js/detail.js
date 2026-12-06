/* Place detail panel: hero photo, facts, embedded reels, save / visited / party buttons.
   Side panel on wide screens, bottom sheet on phones. Reel iframes are only created when the panel opens. */
(function () {
  "use strict";

  var galleryImgs = [], ctx = null, FRAMES = {}, PHOTOS = {}, REELS = { unavailable: [] }, el = {}, current = null, lastFocus = null, reelIdx = 0;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : "#"; }
  function $(id) { return document.getElementById(id); }

  function reelCode(url) {
    var m = /instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i.exec(url || "");
    return m ? m[1] : "";
  }
  function reelUrl(code) { return "https://www.instagram.com/reel/" + code + "/"; }
  function setPhotos(map) { PHOTOS = map || {}; }
  function setReelStatus(o) { REELS = o && o.unavailable ? o : { unavailable: [] }; }
  function setFrames(map) { FRAMES = map || {}; }
  function photoOf(p) { return p && PHOTOS[p.id] || null; }
  // All images for a place: the Wikimedia photo first, then frames from its reels.
  function imagesOf(p) {
    var out = [], ph = photoOf(p);
    if (ph) out.push({ kind: "wiki", src: ph.url, thumb: ph.thumb || ph.url, w: ph.w || 960, h: ph.h || 720,
      alt: "Photo of " + (ph.title || p.name),
      credit: 'Photo: ' + (ph.artist ? esc(ph.artist) + " · " : "") + '<a href="' + esc(safeUrl(ph.license_url || ph.page)) + '" target="_blank" rel="noopener">' + esc(ph.license) + '</a> · <a href="' + esc(safeUrl(ph.page)) + '" target="_blank" rel="noopener">Wikimedia Commons</a>' });
    (FRAMES[p.id] || []).forEach(function (f) {
      var who = /^[A-Za-z0-9._]+$/.test(f.handle || "") && !/^\d+$/.test(f.handle) ? "@" + f.handle + "\u2019s reel" : "an Instagram reel";
      out.push({ kind: "reel", src: f.img, thumb: f.thumb, w: f.w || 720, h: f.h || 540, alt: "Frame from a reel about " + p.name,
        credit: 'Frame from <a href="' + esc(safeUrl(f.reel)) + '" target="_blank" rel="noopener">' + esc(who) + "</a>" + (f.match === "reel" ? " · the reel covers several places" : "") });
    });
    return out;
  }
  function whereOf(p) {
    return [p.neighborhood, p.city, p.region, p.country].filter(Boolean).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(", ");
  }
  function statusLabel(v) {
    return { verified: "Verified", likely: "Likely", unverified: "Unverified", disputed: "Disputed" }[v] || v;
  }

  /* small square / wide thumbnails used by the table and map hover cards */
  function thumb(p, cls) {
    var im = imagesOf(p)[0];
    if (im) return '<img class="' + cls + '" src="' + esc(im.thumb) + '" alt="" loading="lazy" decoding="async" width="' + esc(im.w) + '" height="' + esc(im.h) + '">';
    return '<span class="' + cls + ' ph" style="--tint:' + ctx.color(p) + '" aria-hidden="true">' + esc((p.name || "?").charAt(0).toUpperCase()) + "</span>";
  }
  function tipHtml(p) {
    var im = imagesOf(p)[0];
    return '<div class="tip-card">' + (im ? '<img src="' + esc(im.thumb) + '" alt="" width="' + esc(im.w) + '" height="' + esc(im.h) + '">' : "") +
      '<div class="tip-text"><strong>' + esc(p.name) + '</strong><span>' + esc([p.city, p.country].filter(Boolean).join(", ")) + "</span></div></div>";
  }

  function build() {
    var back = document.createElement("div");
    back.className = "detail-back"; back.hidden = true;
    var d = document.createElement("aside");
    d.id = "detail"; d.className = "detail"; d.hidden = true;
    d.setAttribute("role", "dialog"); d.setAttribute("aria-labelledby", "detail-title");
    d.innerHTML = '<button type="button" class="detail-close" aria-label="Close details">Close</button><div class="detail-scroll" id="detail-scroll"></div>';
    document.body.appendChild(back); document.body.appendChild(d);
    el.back = back; el.root = d; el.scroll = d.querySelector("#detail-scroll"); el.close = d.querySelector(".detail-close");
    back.addEventListener("click", close);
    el.close.addEventListener("click", close);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && current && !document.body.classList.contains("sheet-open")) close(); });
    d.addEventListener("click", onClick);
    window.addEventListener("hashchange", fromHash);
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-reel-tab], [data-detail-copy], [data-detail-map], [data-gal]") : null;
    if (!t || !current) return;
    if (t.hasAttribute("data-reel-tab")) { reelIdx = +t.getAttribute("data-reel-tab"); renderReels(); return; }
    if (t.hasAttribute("data-gal")) {
      var g = galleryImgs[+t.getAttribute("data-gal")], hi = $("hero-img"), hc = $("hero-credit"), fig = hi && hi.closest("figure");
      if (g && hi) {
        if (fig) fig.hidden = false;
        hi.src = g.src; hi.width = g.w; hi.height = g.h; hi.alt = g.alt; if (hc) hc.innerHTML = g.credit;
        Array.prototype.forEach.call(el.scroll.querySelectorAll("[data-gal]"), function (b) { b.setAttribute("aria-pressed", String(b === t)); });
      }
      return;
    }
    if (t.hasAttribute("data-detail-copy")) { copyLink(t); return; }
    if (t.hasAttribute("data-detail-map")) { ctx.showOnMap(current); }
  }
  function shareUrl(p) { return location.href.split("#")[0] + "#place=" + encodeURIComponent(p.id); }
  function copyLink(btn) {
    var text = shareUrl(current), prev = btn.textContent;
    function ok() { btn.textContent = "Link copied"; setTimeout(function () { btn.textContent = prev; }, 1600); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, function () { window.prompt("Copy this link", text); });
    else window.prompt("Copy this link", text);
  }

  function facts(p) {
    var rows = [["Price", p.price], ["Hours", p.hours], ["Open status", p.open_status], ["Best time", p.best_time], ["How to get there", p.how_to_get_there], ["Address", p.address], ["Tips", p.tips]]
      .filter(function (r) { return r[1] && String(r[1]).trim(); });
    if (p.verification !== "verified" && p.verification_note) rows.push(["Note", p.verification_note]);
    if (!rows.length) return "";
    return '<dl class="facts">' + rows.map(function (r) { return "<dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd>"; }).join("") + "</dl>";
  }

  function render() {
    var p = current, imgs = imagesOf(p), sources = (p.sources || []).filter(function (u) { return reelCode(u); });
    var html = "";
    if (imgs.length) {
      var im = imgs[0];
      html += '<figure class="hero"><img id="hero-img" src="' + esc(im.src) + '" width="' + esc(im.w) + '" height="' + esc(im.h) + '" alt="' + esc(im.alt) + '"><figcaption id="hero-credit">' + im.credit + "</figcaption></figure>";
      if (imgs.length > 1) {
        html += '<div class="gallery" role="group" aria-label="Photos">' + imgs.map(function (g, i) {
          return '<button type="button" data-gal="' + i + '" aria-pressed="' + (i === 0) + '" aria-label="' + esc(g.kind === "wiki" ? "Photo" : "Reel frame " + i) + '"><img src="' + esc(g.thumb) + '" alt="" loading="lazy" width="80" height="60"></button>';
        }).join("") + "</div>";
      }
    } else {
      html += '<div class="hero none" style="--tint:' + ctx.color(p) + '"><span>' + esc(p.category) + "</span></div>";
    }
    html += '<div class="detail-body"><header><h2 id="detail-title">' + esc(p.name) + "</h2>" +
      (p.native_name && p.native_name !== p.name ? '<p class="native">' + esc(p.native_name) + "</p>" : "") +
      '<p class="where">' + esc(whereOf(p)) + "</p>" +
      '<p class="meta"><span class="cat"><i class="dot" style="background:' + ctx.color(p) + '"></i>' + esc(p.category) + '</span><span class="badge ' + esc(p.verification) + '">' + esc(statusLabel(p.verification)) + "</span>" +
      ((p.tags || []).slice(0, 4).map(function (t) { return '<span class="tag">' + esc(t) + "</span>"; }).join("")) + "</p></header>";
    if (p.what_to_do) html += '<p class="what">' + esc(p.what_to_do) + "</p>";
    html += facts(p);
    html += '<div class="detail-actions"><a class="btn primary" href="' + esc(safeUrl(p.maps_link)) + '" target="_blank" rel="noopener">Open in Google Maps</a>' +
      (ctx.pinned(p) ? '<button type="button" class="btn" data-detail-map>Show on map</button>' : "") +
      '<button type="button" class="btn" data-detail-copy>Copy link</button></div>';
    html += '<div id="detail-social">' + (window.TravelSocial && window.TravelSocial.detailExtra ? window.TravelSocial.detailExtra(p) : "") + "</div>";
    html += '<section class="reels" aria-label="Instagram reels"><h3>Reels' + (sources.length ? " (" + sources.length + ")" : "") + '</h3><div id="reel-box">' +
      (sources.length ? "" : '<p class="muted small">No reel linked to this place.</p>') + "</div></section></div>";
    el.scroll.innerHTML = html;
    var img = $("hero-img");
    if (img) img.addEventListener("error", function () { var f = img.closest("figure"); if (f) f.hidden = true; });
    galleryImgs = imgs;
    reelIdx = 0;
    if (sources.length) renderReels();
  }

  function renderReels() {
    var p = current, sources = (p.sources || []).filter(function (u) { return reelCode(u); }), box = $("reel-box");
    if (!box || !sources.length) return;
    if (reelIdx >= sources.length) reelIdx = 0;
    var code = reelCode(sources[reelIdx]);
    var tabs = "";
    if (sources.length > 1) {
      tabs = '<div class="reel-tabs" role="tablist">' + sources.map(function (u, i) {
        return '<button type="button" role="tab" data-reel-tab="' + i + '" aria-selected="' + (i === reelIdx) + '">Reel ' + (i + 1) + "</button>";
      }).join("") + "</div>";
    }
    // Official Instagram embed iframe. Created here, never at page load.
    var src = "https://www.instagram.com/reel/" + encodeURIComponent(code) + "/embed/";
    if (REELS.unavailable.indexOf(code) !== -1) {
      box.innerHTML = tabs + '<p class="reel-gone">Instagram reported this reel as unavailable when it was last checked' + (REELS.checked ? " (" + esc(REELS.checked) + ")" : "") + '. It may have been removed or made private.</p>' +
        '<p class="reel-foot small"><a href="' + esc(reelUrl(code)) + '" target="_blank" rel="noopener">Try it on Instagram</a></p>';
      return;
    }
    box.innerHTML = tabs + '<div class="reel-frame"><iframe title="Instagram reel ' + (reelIdx + 1) + ' for ' + esc(p.name) + '" src="' + src + '" loading="lazy" scrolling="no"' +
      'allow="encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" ' +
      'sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms"></iframe></div>' +
      '<p class="reel-foot small"><a href="' + esc(reelUrl(code)) + '" target="_blank" rel="noopener">Open on Instagram</a><span class="muted"> · If the reel does not load it may have been removed or made private.</span></p>';
  }

  function open(p, opts) {
    if (!ctx || !p) return;
    opts = opts || {};
    if (!current) lastFocus = document.activeElement;
    current = p;
    render();
    el.root.hidden = false; el.back.hidden = false;
    document.body.classList.add("detail-open");
    el.scroll.scrollTop = 0;
    if (ctx.onOpen) ctx.onOpen(p, opts);
    if (!opts.noHash) { try { history.replaceState(null, "", "#place=" + encodeURIComponent(p.id)); } catch (e) { /* file:// */ } }
    if (!opts.noFocus) el.close.focus({ preventScroll: true });
  }
  function close() {
    if (!current) return;
    current = null;
    el.root.hidden = true; el.back.hidden = true;
    var box = $("reel-box"); if (box) box.innerHTML = ""; // stop playback
    document.body.classList.remove("detail-open");
    if (ctx.onClose) ctx.onClose();
    if (/^#place=/.test(location.hash)) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* ignore */ } }
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
  }
  function refresh() {
    if (!current) return;
    var s = $("detail-social");
    if (s) s.innerHTML = window.TravelSocial && window.TravelSocial.detailExtra ? window.TravelSocial.detailExtra(current) : "";
  }
  function fromHash() {
    var m = /^#place=(.+)$/.exec(location.hash);
    if (!m || !ctx) return;
    var id = decodeURIComponent(m[1]), p = ctx.byId[id];
    if (p && (!current || current.id !== id)) open(p, { fromHash: true, noHash: true, noFocus: false });
  }

  window.PlaceDetail = {
    init: function (c) { ctx = c; build(); fromHash(); },
    setPhotos: setPhotos, setFrames: setFrames, setReelStatus: setReelStatus, photoOf: photoOf, thumb: thumb, tipHtml: tipHtml,
    open: open, close: close, refresh: refresh, current: function () { return current; },
    reelCode: reelCode
  };
})();

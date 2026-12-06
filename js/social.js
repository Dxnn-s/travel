/* Accounts, saved places, friends and travel parties.
   The map keeps working when Supabase is not configured: this file
   shows a short note and leaves the map, filters, itinerary and tips alone.
   supabase-js is loaded from a CDN only after js/config.js has a real project. */
(function () {
  "use strict";

  var SUPABASE_SRC = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js";
  var SUPABASE_SRI = "sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV";

  var client = null;
  var session = null;
  var authUser = null;
  var profile = null;
  var api = null;
  var recovery = false;
  var sheet = null;
  var back = null;
  var sheetOpen = false;
  var sheetTab = "you";
  var authMode = "signin";
  var lastFocus = null;
  var busy = false;
  var flash = { kind: "", text: "" };
  var marks = {};
  var friendMarks = {};
  var friendRows = [];
  var memberships = [];
  var current = null;
  var track = { saved: false, visited: false, friends: false };
  var friendLayer = null;
  var draft = { placeId: "", placeName: "" };
  var scriptPromise = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function one(rel) {
    if (!rel) return {};
    return Array.isArray(rel) ? (rel[0] || {}) : rel;
  }
  function configured() {
    var c = window.TRAVEL_CONFIG;
    if (!c || typeof c !== "object") return false;
    var url = String(c.supabaseUrl || "").replace(/\/$/, "");
    var key = String(c.supabaseAnonKey || "").trim();
    if (!url || !key) return false;
    if (url.indexOf("YOUR_PROJECT") !== -1 || key.indexOf("YOUR_ANON") !== -1) return false;
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(url)) return false;
    if (key.split(".").length < 3 || key.length < 40) return false;
    return true;
  }
  function projectUrl() { return String(window.TRAVEL_CONFIG.supabaseUrl).replace(/\/$/, ""); }
  function anonKey() { return String(window.TRAVEL_CONFIG.supabaseAnonKey).trim(); }
  function oauthProviders() {
    var list = (window.TRAVEL_CONFIG && window.TRAVEL_CONFIG.oauth) || [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var p = String(list[i] || "").toLowerCase();
      if ((p === "google" || p === "github") && out.indexOf(p) === -1) out.push(p);
    }
    return out;
  }
  function siteBase() {
    var path = window.location.pathname;
    if (/\/index\.html$/i.test(path)) path = path.replace(/index\.html$/i, "");
    if (!path || path.charAt(path.length - 1) !== "/") path += "/";
    return window.location.origin + path;
  }
  function cleanCode(s) {
    s = String(s || "").trim();
    if (!s) return "";
    var m = s.match(/[?&]party=([a-f0-9]{6,32})/i);
    if (m) return m[1].toLowerCase().slice(0, 12);
    return s.toLowerCase().replace(/[^a-f0-9]/g, "").slice(0, 12);
  }
  function codeFromUrl() {
    try { return cleanCode(new URLSearchParams(window.location.search).get("party")); }
    catch (e) { return ""; }
  }
  function setPartyQuery(code) {
    var u = new URL(window.location.href);
    if (code) u.searchParams.set("party", code); else u.searchParams.delete("party");
    var next = u.pathname + u.search + u.hash;
    var now = window.location.pathname + window.location.search + window.location.hash;
    if (next !== now) history.replaceState(null, "", next);
  }
  function partyLink(code) { return siteBase() + "?party=" + encodeURIComponent(code); }
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtDate(iso) {
    if (!iso) return "";
    var p = String(iso).split("-");
    if (p.length < 3) return String(iso);
    return MONTHS[(+p[1] || 1) - 1] + " " + (+p[2]) + ", " + p[0];
  }
  function fmtRange(a, b) {
    if (a && b) return fmtDate(a) + " – " + fmtDate(b);
    if (a) return "From " + fmtDate(a);
    if (b) return "Until " + fmtDate(b);
    return "";
  }
  function initial(name) {
    var s = String(name || "").trim();
    return s ? s.charAt(0).toUpperCase() : "?";
  }
  function formatNames(arr) {
    var shown = arr.slice(0, 4);
    var s = shown.join(", ");
    if (arr.length > shown.length) s += " and " + (arr.length - shown.length) + " more";
    return s;
  }
  function friendLine(list) {
    var saved = [], visited = [];
    list.forEach(function (f) {
      var n = f.display_name || f.username || "Friend";
      if (f.status === "visited") visited.push(n); else saved.push(n);
    });
    var bits = [];
    if (visited.length) bits.push("Visited by " + formatNames(visited));
    if (saved.length) bits.push("Saved by " + formatNames(saved));
    if (!bits.length) return "";
    return '<p class="friends-line">' + esc(bits.join(" · ")) + "</p>";
  }
  function errText(error) {
    if (!error) return "Something went wrong.";
    var msg = error.message || String(error);
    if (error.code === "23505" || /duplicate key/i.test(msg)) {
      if (/username/i.test(msg)) return "That username is taken.";
      return "That's already there.";
    }
    return msg;
  }
  function val(form, name) {
    var el = form.elements[name];
    return el ? String(el.value || "").trim() : "";
  }
  function field(label, control) {
    return '<label class="field"><span>' + esc(label) + "</span>" + control + "</label>";
  }
  function flashSlot() {
    var cls = flash.kind === "ok" ? "form-ok" : "form-error";
    return '<p data-flash class="' + cls + '" role="alert"' + (flash.text ? "" : " hidden") + ">" + esc(flash.text) + "</p>";
  }
  function showFlash(kind, text, root) {
    flash = { kind: kind, text: text || "" };
    var node = root && root.querySelector ? root.querySelector("[data-flash]") : null;
    if (!node) node = document.querySelector("[data-flash]");
    if (node) {
      node.className = kind === "ok" ? "form-ok" : "form-error";
      node.hidden = !flash.text;
      node.textContent = flash.text;
      return;
    }
    if (sheetOpen) renderSheet({ force: true });
  }
  function showNote(text) {
    var note = $("acct-note");
    if (!note) return;
    note.hidden = false;
    if (text) note.textContent = text;
  }

  function loadSupabase() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve();
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = SUPABASE_SRC;
      s.async = true;
      s.crossOrigin = "anonymous";
      s.integrity = SUPABASE_SRI;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("script")); };
      document.head.appendChild(s);
    });
    return scriptPromise;
  }

  function boot() {
    try {
      if (!configured()) { showNote("Accounts not configured"); return; }
      loadSupabase().then(function () {
        if (!window.supabase || !window.supabase.createClient) throw new Error("library");
        client = window.supabase.createClient(projectUrl(), anonKey(), {
          auth: {
            flowType: "implicit",
            detectSessionInUrl: true,
            persistSession: true,
            autoRefreshToken: true
          }
        });
        buildChrome();
        renderAccountButton();
        client.auth.onAuthStateChange(function (event, sess) {
          setTimeout(function () { applyAuth(event, sess); }, 0);
        });
        client.auth.getSession().then(function (res) {
          applyAuth("INITIAL", res && res.data && res.data.session);
        });
        if (codeFromUrl()) showPreview(codeFromUrl(), { scroll: false });
      }).catch(function () { showNote("Accounts could not be loaded"); });
    } catch (e) {
      showNote("Accounts could not be loaded");
    }
  }

  function applyAuth(event, sess) {
    var now = sess && sess.user && sess.user.id || null;
    session = sess || null;
    if (event === "PASSWORD_RECOVERY") recovery = true;
    if (now && now !== authUser) {
      authUser = now;
      enter();
    } else if (!now && authUser) {
      authUser = null;
      leave();
    } else if (recovery && now) {
      openSheet("you");
    } else {
      renderAccountButton();
    }
  }

  function enter() {
    renderAccountButton();
    showTrack(true);
    syncLegend();
    loadAll().then(function () {
      var code = codeFromUrl();
      if (code) openPartyCode(code, { scroll: false });
      if (recovery) openSheet("you");
      else if (sheetOpen) renderSheet({ force: true });
      if (api && api.refreshDetail) api.refreshDetail();
    });
  }
  function leave() {
    marks = {};
    friendMarks = {};
    friendRows = [];
    memberships = [];
    profile = null;
    recovery = false;
    current = null;
    track.saved = false;
    track.visited = false;
    track.friends = false;
    renderAccountButton();
    showTrack(false);
    syncTrackUI();
    syncLegend();
    if (api) { api.restyle(); api.rerender(false); if (api.refreshDetail) api.refreshDetail(); }
    syncFriendLayer();
    hideParty({ clearQuery: false });
    if (sheetOpen) renderSheet({ force: true });
    if (codeFromUrl()) showPreview(codeFromUrl(), { scroll: false });
  }

  function fetchAll(make) {
    var all = [];
    var from = 0;
    var page = 1000;
    function step() {
      return make().range(from, from + page - 1).then(function (res) {
        if (res.error) return res;
        var rows = res.data || [];
        all = all.concat(rows);
        if (rows.length < page || from > 20000) return { data: all, error: null };
        from += page;
        return step();
      });
    }
    return step();
  }
  function loadProfile() {
    return client.from("profiles").select("id, username, display_name").eq("id", session.user.id).maybeSingle().then(function (res) {
      if (res.error) throw res.error;
      profile = res.data || null;
      renderAccountButton();
    });
  }
  function loadMarks() {
    return fetchAll(function () {
      return client.from("place_marks").select("user_id, place_id, status, profiles!place_marks_user_id_fkey(username, display_name)").order("place_id", { ascending: true }).order("user_id", { ascending: true });
    }).then(function (res) {
      if (res.error) throw res.error;
      marks = {};
      friendMarks = {};
      (res.data || []).forEach(function (r) {
        if (r.user_id === session.user.id) marks[r.place_id] = r.status;
        else {
          var p = one(r.profiles);
          if (!friendMarks[r.place_id]) friendMarks[r.place_id] = [];
          friendMarks[r.place_id].push({
            username: p.username || "",
            display_name: p.display_name || p.username || "Friend",
            status: r.status
          });
        }
      });
    });
  }
  function loadFriends() {
    return client.from("friendships").select("id, requester_id, addressee_id, status, created_at, requester:profiles!friendships_requester_id_fkey(username, display_name), addressee:profiles!friendships_addressee_id_fkey(username, display_name)").order("created_at", { ascending: true }).then(function (res) {
      if (res.error) throw res.error;
      friendRows = res.data || [];
    });
  }
  function loadMemberships() {
    return client.from("party_members").select("party_id, role, status, parties!party_members_party_id_fkey(id, name, destination, start_date, end_date, invite_code, owner_id)").eq("user_id", session.user.id).in("status", ["joined", "invited"]).then(function (res) {
      if (res.error) throw res.error;
      memberships = res.data || [];
    });
  }
  function loadAll() {
    if (!client || !session) return Promise.resolve();
    return Promise.all([loadProfile(), loadMarks(), loadFriends(), loadMemberships()]).then(function () {
      if (api) {
        api.restyle();
        if (track.saved || track.visited) api.rerender(false);
        else api.renderTable();
        syncFriendLayer();
      }
      syncLegend();
    }).catch(function (err) {
      showFlash("error", errText(err));
    });
  }

  function buildChrome() {
    var slot = $("acct-slot");
    if (slot && !$("acct-btn")) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.id = "acct-btn";
      btn.textContent = "Sign in";
      slot.appendChild(btn);
      btn.addEventListener("click", function () { openSheet(session ? sheetTab : "you"); });
    }
    var foot = document.querySelector(".filters .filter-foot");
    if (foot && !$("track-row")) {
      var row = document.createElement("div");
      row.className = "track-row";
      row.id = "track-row";
      row.hidden = true;
      row.innerHTML = '<span class="lbl">Yours</span>' +
        '<button type="button" class="chip" id="track-saved" data-track="saved" aria-pressed="false">Saved</button>' +
        '<button type="button" class="chip" id="track-visited" data-track="visited" aria-pressed="false">Visited</button>' +
        '<button type="button" class="chip" id="track-friends" data-track="friends" aria-pressed="false">Friends</button>' +
        '<p class="hint" id="mark-error" hidden></p>';
      foot.parentNode.insertBefore(row, foot);
    }
    back = document.createElement("div");
    back.className = "sheet-back";
    back.hidden = true;
    sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.id = "account-sheet";
    sheet.hidden = true;
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "sheet-title");
    sheet.innerHTML = '<div class="sheet-head"><h2 id="sheet-title">Account</h2><button type="button" class="btn" id="sheet-close">Close</button></div><div id="sheet-body"></div>';
    document.body.appendChild(back);
    document.body.appendChild(sheet);
    back.addEventListener("click", closeSheet);
    $("sheet-close").addEventListener("click", closeSheet);
    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    document.addEventListener("input", onInput);
    document.addEventListener("keydown", onKey);
  }

  function renderAccountButton() {
    var note = $("acct-note");
    var btn = $("acct-btn");
    if (note) note.hidden = true;
    if (!btn) return;
    if (session && profile) {
      btn.textContent = profile.display_name || profile.username;
      btn.setAttribute("aria-label", "Account, " + btn.textContent);
    } else if (session) {
      btn.textContent = "Account";
      btn.setAttribute("aria-label", "Account");
    } else {
      btn.textContent = "Sign in";
      btn.setAttribute("aria-label", "Sign in");
    }
  }
  function showTrack(on) {
    var row = $("track-row");
    if (row) row.hidden = !on;
    syncTrackUI();
  }
  function syncTrackUI() {
    ["saved", "visited", "friends"].forEach(function (k) {
      var el = $("track-" + k);
      if (el) el.setAttribute("aria-pressed", track[k] ? "true" : "false");
    });
    var layer = $("friends-layer");
    if (layer) layer.setAttribute("aria-pressed", track.friends ? "true" : "false");
  }
  function syncLegend() {
    var legend = $("legend");
    if (!legend) return;
    var extra = $("legend-social");
    if (!(session && session.user)) {
      if (extra) extra.remove();
      return;
    }
    if (extra) return;
    extra = document.createElement("span");
    extra.id = "legend-social";
    extra.style.display = "contents";
    extra.innerHTML = '<span><i class="ring saved"></i>Saved</span><span><i class="ring visited"></i>Visited</span><span><i class="ring friends"></i>Friends</span>';
    legend.appendChild(extra);
  }
  function showMarkError(text) {
    var el = $("mark-error");
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || "";
    el.className = "hint form-error";
  }

  function openSheet(tab) {
    if (!sheet) return;
    if (tab) sheetTab = tab;
    lastFocus = document.activeElement;
    sheetOpen = true;
    sheet.hidden = false;
    back.hidden = false;
    document.body.classList.add("sheet-open");
    renderSheet({ force: true });
    var input = sheet.querySelector("input, button");
    if (input) input.focus();
  }
  function closeSheet() {
    if (!sheet) return;
    sheetOpen = false;
    sheet.hidden = true;
    back.hidden = true;
    document.body.classList.remove("sheet-open");
    var btn = $("acct-btn");
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus();
    else if (btn) btn.focus();
  }
  function focusables() {
    if (!sheet) return [];
    return Array.prototype.filter.call(sheet.querySelectorAll("a, button, input, select, textarea"), function (el) {
      if (el.disabled) return false;
      return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    });
  }
  function renderSheet(opts) {
    if (!sheetOpen || !sheet) return;
    var active = document.activeElement;
    var typing = active && sheet.contains(active) && (active.tagName === "INPUT" || active.tagName === "TEXTAREA");
    if (typing && !(opts && opts.force)) return;
    var title = $("sheet-title");
    var body = $("sheet-body");
    if (!session) {
      title.textContent = authMode === "signup" ? "Create account" : "Sign in";
      body.innerHTML = authHtml();
      return;
    }
    if (recovery) {
      title.textContent = "New password";
      body.innerHTML = recoveryHtml();
      return;
    }
    title.textContent = "Account";
    body.innerHTML = '<div class="tabs" role="tablist" aria-label="Account sections">' +
      tabBtn("you", "You") + tabBtn("friends", "Friends") + tabBtn("parties", "Parties") +
      "</div>" + (sheetTab === "friends" ? friendsHtml() : sheetTab === "parties" ? partiesHtml() : youHtml());
    syncTrackUI();
  }
  function tabBtn(id, label) {
    return '<button type="button" role="tab" data-sheet-tab="' + id + '" aria-selected="' + (sheetTab === id) + '">' + label + "</button>";
  }

  function authHtml() {
    var magic = authMode === "magic";
    var signup = authMode === "signup";
    var html = '<p class="muted">Save places, add friends by username, and plan a trip together.</p>' + flashSlot();
    html += '<div class="seg" role="tablist" aria-label="Sign-in method">';
    html += '<button type="button" class="chip" data-auth-mode="password" aria-pressed="' + (!magic) + '">Password</button>';
    html += '<button type="button" class="chip" data-auth-mode="magic" aria-pressed="' + magic + '">Email link</button>';
    html += "</div>";
    html += '<form id="auth-form" class="stack" novalidate>';
    html += field("Email", '<input id="auth-email" name="email" type="email" autocomplete="email" required maxlength="200">');
    if (!magic) {
      html += field("Password", '<input id="auth-password" name="password" type="password" autocomplete="' + (signup ? "new-password" : "current-password") + '" required minlength="8" maxlength="72">');
    }
    if (signup) {
      html += field("Display name", '<input name="display_name" type="text" autocomplete="nickname" required maxlength="40">');
      html += field("Username", '<input name="username" type="text" autocomplete="username" required minlength="3" maxlength="20" pattern="[a-z0-9_]{3,20}" spellcheck="false">');
      html += '<p class="hint">3–20 characters: lowercase letters, numbers and underscore. Friends use this to add you.</p>';
    }
    html += '<button class="btn primary" type="submit">' + (signup ? "Create account" : magic ? "Email me a link" : "Sign in") + "</button></form>";
    if (!magic) {
      html += '<button type="button" class="btn text" data-auth-toggle>' + (signup ? "Have an account? Sign in" : "Need an account? Create one") + "</button>";
      if (!signup) html += '<button type="button" class="btn text" data-forgot>Forgot password?</button>';
    }
    oauthProviders().forEach(function (p) {
      if (signup) return;
      html += '<button type="button" class="btn" data-oauth="' + p + '">Continue with ' + (p === "google" ? "Google" : "GitHub") + "</button>";
    });
    return html;
  }
  function recoveryHtml() {
    return flashSlot() + '<p class="muted">Choose a new password for this account.</p><form id="password-form" class="stack">' +
      field("New password", '<input name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="72">') +
      '<button class="btn primary" type="submit">Update password</button></form>';
  }
  function profileForm(name, username) {
    return '<form id="profile-form" class="stack">' +
      field("Display name", '<input name="display_name" type="text" required maxlength="40" value="' + esc(name || "") + '">') +
      field("Username", '<input name="username" type="text" required minlength="3" maxlength="20" pattern="[a-z0-9_]{3,20}" spellcheck="false" value="' + esc(username || "") + '">') +
      '<p class="hint">3–20 characters: lowercase letters, numbers and underscore.</p>' +
      '<button class="btn primary" type="submit">Save profile</button></form>';
  }
  function youHtml() {
    var saved = 0, visited = 0;
    Object.keys(marks).forEach(function (k) {
      if (marks[k] === "saved") saved++;
      else if (marks[k] === "visited") visited++;
    });
    var html = flashSlot();
    html += '<p class="muted small">' + esc(session.user.email || "") + "</p>";
    html += "<p>" + saved + " saved · " + visited + " visited</p>";
    html += '<p class="hint">Accepted friends can see places you save or mark visited.</p>';
    if (!profile) html += '<p class="muted">Choose a username so friends can add you.</p>';
    html += profileForm(profile && profile.display_name, profile && profile.username);
    html += '<button type="button" class="btn" data-sign-out>Sign out</button>';
    return html;
  }
  function personRow(name, username, extra) {
    return '<div class="person"><div class="who"><span class="avatar" aria-hidden="true">' + esc(initial(name)) + '</span><span class="nm"><span>' + esc(name || "Someone") + "</span>" +
      (username ? '<span class="sub">@' + esc(username) + "</span>" : "") + '</span></div><div class="row-actions">' + (extra || "") + "</div></div>";
  }
  function otherOf(row) {
    return one(row.requester_id === session.user.id ? row.addressee : row.requester);
  }
  function friendsHtml() {
    var incoming = [], outgoing = [], friends = [];
    (friendRows || []).forEach(function (r) {
      var mine = r.requester_id === session.user.id;
      if (r.status === "accepted") friends.push(r);
      else if (r.status === "pending" && !mine) incoming.push(r);
      else if (r.status === "pending" && mine) outgoing.push(r);
    });
    var html = flashSlot();
    html += '<form id="friend-form" class="inline-form">' +
      field("Username", '<input name="username" type="text" required minlength="3" maxlength="20" pattern="[a-z0-9_]{3,20}" spellcheck="false" autocomplete="off" placeholder="their username">') +
      '<button class="btn primary" type="submit">Add friend</button></form>';
    html += '<p class="hint">They accept the request. After that, each of you can see places the other has saved or visited.</p>';
    html += '<button type="button" class="chip" id="friends-layer" data-track="friends" aria-pressed="' + (track.friends ? "true" : "false") + '">Show friends on the map</button>';
    html += "<h3>Requests</h3>";
    if (!incoming.length) html += '<p class="hint">No requests waiting.</p>';
    else html += '<div class="people">' + incoming.map(function (r) {
      var p = one(r.requester);
      return personRow(p.display_name || p.username, p.username,
        '<button type="button" class="btn primary" data-friend-accept="' + esc(r.id) + '">Accept</button><button type="button" class="btn" data-friend-decline="' + esc(r.id) + '">Decline</button>');
    }).join("") + "</div>";
    html += "<h3>Friends</h3>";
    if (!friends.length) html += '<p class="hint">No friends yet.</p>';
    else html += '<div class="people">' + friends.map(function (r) {
      var p = otherOf(r);
      return personRow(p.display_name || p.username, p.username, '<button type="button" class="btn" data-friend-remove="' + esc(r.id) + '">Remove</button>');
    }).join("") + "</div>";
    if (outgoing.length) {
      html += "<h3>Waiting</h3><div class=\"people\">" + outgoing.map(function (r) {
        var p = one(r.addressee);
        return personRow(p.display_name || p.username, p.username, '<button type="button" class="btn" data-friend-cancel="' + esc(r.id) + '">Cancel</button>');
      }).join("") + "</div>";
    }
    var pinned = 0, loose = 0;
    Object.keys(friendMarks).forEach(function (id) {
      var p = api && api.byId && api.byId[id];
      if (p && typeof p.lat === "number" && typeof p.lon === "number") pinned++;
      else loose++;
    });
    if (pinned || loose) html += '<p class="hint">' + pinned + " on the map" + (loose ? " · " + loose + " without a pin" : "") + ".</p>";
    return html;
  }
  function partiesHtml() {
    var html = flashSlot();
    var rows = memberships || [];
    html += "<h3>Your parties</h3>";
    if (!rows.length) html += '<p class="hint">No parties yet. Create one, or join with a code.</p>';
    else {
      html += '<div class="people">';
      rows.forEach(function (m) {
        var p = one(m.parties);
        if (!p || !p.id) return;
        var meta = [p.destination, fmtRange(p.start_date, p.end_date)].filter(Boolean).join(" · ");
        var buttons = m.status === "invited"
          ? '<button type="button" class="btn primary" data-party-accept="' + esc(p.id) + '">Accept</button><button type="button" class="btn" data-party-decline="' + esc(p.id) + '">Decline</button>'
          : '<button type="button" class="btn" data-party-open="' + esc(p.id) + '">Open</button>';
        html += '<div class="person"><div class="who"><span class="avatar" aria-hidden="true">' + esc(initial(p.name)) + '</span><span class="nm"><span>' + esc(p.name) +
          (m.status === "invited" ? ' <span class="pill line">Invited</span>' : "") + "</span>" +
          (meta ? '<span class="sub">' + esc(meta) + "</span>" : "") + "</span></div><div class=\"row-actions\">" + buttons + "</div></div>";
      });
      html += "</div>";
    }
    html += "<h3>Join with a code</h3>";
    html += '<form id="join-form" class="inline-form">' +
      field("Code or link", '<input name="code" type="text" required autocomplete="off" spellcheck="false" placeholder="paste a code or link">') +
      '<button class="btn primary" type="submit">Join</button></form>';
    html += "<h3>New party</h3>";
    html += '<form id="create-form" class="stack">' +
      field("Name", '<input name="name" type="text" required maxlength="80" placeholder="Kyoto week">') +
      field("Destination, optional", '<input name="destination" type="text" maxlength="120">') +
      '<div class="inline-form">' + field("Start", '<input name="start" type="date">') + field("End", '<input name="end" type="date">') + "</div>" +
      '<button class="btn primary" type="submit">Create party</button></form>';
    return html;
  }

  function syncNav(on) {
    var nav = document.querySelector(".jump");
    if (!nav) return;
    var a = $("nav-party");
    if (on) {
      if (!a) {
        a = document.createElement("a");
        a.id = "nav-party";
        a.href = "#party-sec";
        a.textContent = "Party";
        nav.appendChild(a);
      }
    } else if (a) a.remove();
  }
  function hideParty(opts) {
    current = null;
    var sec = $("party-sec");
    if (sec) sec.hidden = true;
    syncNav(false);
    if (!opts || opts.clearQuery !== false) setPartyQuery("");
  }
  function setPartyShell(title, sub) {
    var sec = $("party-sec");
    if (!sec) return;
    sec.hidden = false;
    $("party-title").textContent = title || "Party";
    $("party-sub").textContent = sub || "";
    syncNav(true);
  }
  function showPreview(code, opts) {
    code = cleanCode(code);
    if (!code || !client) return;
    client.rpc("preview_party", { p_code: code }).then(function (res) {
      if (res.error) { setPartyShell("Party", ""); $("party-out").innerHTML = '<div class="panel">' + flashSlot() + "</div>"; showFlash("error", errText(res.error), $("party-sec")); return; }
      var row = res.data && res.data[0];
      if (!row) {
        setPartyShell("Party", "");
        $("party-out").innerHTML = '<div class="panel"><p class="form-error" role="alert">No party with that code.</p></div>';
        return;
      }
      if (session) {
        var mine = (memberships || []).filter(function (m) {
          return m.party_id === row.id && (m.status === "joined" || m.status === "invited");
        })[0];
        if (mine) { openParty(row.id, opts); return; }
      }
      var sub = [row.destination, fmtRange(row.start_date, row.end_date)].filter(Boolean).join(" · ");
      setPartyShell(row.name, sub);
      var n = row.member_count || 0;
      var action = session
        ? '<button type="button" class="btn primary" data-join-code="' + esc(code) + '">Join party</button>'
        : '<button type="button" class="btn primary" data-open-auth>Sign in to join</button>';
      $("party-out").innerHTML = '<div class="panel stack"><p class="muted">' + n + (n === 1 ? " person has joined." : " people have joined.") + "</p>" + action + "</div>";
      if (opts && opts.scroll) $("party-sec").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
  function openPartyCode(code, opts) {
    code = cleanCode(code);
    if (!code) return;
    if (!session) { showPreview(code, opts); return; }
    var found = (memberships || []).filter(function (m) {
      var p = one(m.parties);
      return p && p.invite_code === code && (m.status === "joined" || m.status === "invited");
    })[0];
    if (found) openParty(found.party_id, opts);
    else showPreview(code, opts);
  }
  function openParty(id, opts) {
    if (!client || !session) return;
    setPartyShell("Party", "");
    $("party-out").innerHTML = '<div class="panel"><p class="muted">Loading…</p></div>';
    Promise.all([
      client.from("parties").select("id, name, destination, start_date, end_date, invite_code, owner_id").eq("id", id).maybeSingle(),
      client.from("party_members").select("user_id, role, status, profiles!party_members_user_id_fkey(username, display_name)").eq("party_id", id),
      client.from("party_activities").select("id, title, notes, place_id, lat, lon, proposed_by, status, created_at, activity_rsvps(user_id, status, profiles!activity_rsvps_user_id_fkey(username, display_name))").eq("party_id", id).order("created_at", { ascending: true })
    ]).then(function (all) {
      for (var i = 0; i < all.length; i++) if (all[i].error) throw all[i].error;
      if (!all[0].data) throw new Error("That party is not available.");
      current = { party: all[0].data, members: all[1].data || [], activities: all[2].data || [] };
      renderParty(opts);
    }).catch(function (err) {
      setPartyShell("Party", "");
      $("party-out").innerHTML = '<div class="panel"><p class="form-error" role="alert">' + esc(errText(err)) + "</p></div>";
    });
  }
  function nameFor(userId) {
    if (!userId) return "Former member";
    var found = null;
    (current.members || []).forEach(function (m) { if (m.user_id === userId) found = m; });
    if (!found) return "Someone";
    var p = one(found.profiles);
    return p.display_name || p.username || "Someone";
  }
  function myMembership() {
    if (!current || !session) return null;
    var found = null;
    (current.members || []).forEach(function (m) { if (m.user_id === session.user.id) found = m; });
    return found;
  }
  function renderParty(opts) {
    if (!current || !current.party) return;
    var party = current.party;
    var mine = myMembership();
    var joined = mine && mine.status === "joined";
    var invited = mine && mine.status === "invited";
    var owner = mine && mine.role === "owner";
    var sub = [party.destination, fmtRange(party.start_date, party.end_date)].filter(Boolean).join(" · ");
    setPartyShell(party.name, sub);
    setPartyQuery(party.invite_code);
    var acts = current.activities || [];
    var done = acts.filter(function (a) { return a.status === "done"; }).length;
    var pct = acts.length ? Math.round(100 * done / acts.length) : 0;
    var html = '<div class="panel stack">';
    html += '<div class="split"><div><p class="small muted">' + (owner ? "You organize this party." : invited ? "You are invited." : "You are in this party.") + '</p></div><div class="row-actions">';
    html += '<button type="button" class="btn" data-party-back>All parties</button>';
    if (owner) html += '<button type="button" class="btn" data-party-delete="' + esc(party.id) + '">Delete party</button>';
    else if (joined) html += '<button type="button" class="btn" data-party-leave="' + esc(party.id) + '">Leave</button>';
    html += "</div></div>";
    if (invited) {
      html += '<div class="note">Accept the invite to propose activities and join them. <span class="row-actions"><button type="button" class="btn primary" data-party-accept="' + esc(party.id) + '">Accept</button><button type="button" class="btn" data-party-decline="' + esc(party.id) + '">Decline</button></span></div>';
    }
    html += '<div class="progress" role="progressbar" aria-valuenow="' + done + '" aria-valuemin="0" aria-valuemax="' + acts.length + '"><span style="width:' + pct + '%"></span></div>';
    html += '<p class="small muted">' + done + " of " + acts.length + (acts.length === 1 ? " activity" : " activities") + " done</p>";
    html += flashSlot();
    html += "</div>";
    html += '<div class="party-grid"><div class="panel stack"><h3>Members</h3><div class="people">';
    var members = (current.members || []).filter(function (m) { return m.status === "joined" || m.status === "invited"; });
    members.sort(function (a, b) {
      if (a.role === "owner") return -1;
      if (b.role === "owner") return 1;
      return nameFor(a.user_id).localeCompare(nameFor(b.user_id));
    });
    members.forEach(function (m) {
      var p = one(m.profiles);
      var name = p.display_name || p.username || "Someone";
      var pill = m.role === "owner" ? '<span class="pill soft">Owner</span>' : (m.status === "invited" ? '<span class="pill line">Invited</span>' : "");
      var remove = owner && m.user_id !== session.user.id ? '<button type="button" class="btn text" data-member-remove="' + esc(m.user_id) + '">Remove</button>' : "";
      html += personRow(name, p.username, pill + remove);
    });
    html += "</div>";
    if (joined) {
      html += '<form id="invite-form" class="inline-form">' +
        field("Invite by username", '<input name="username" type="text" required minlength="3" maxlength="20" pattern="[a-z0-9_]{3,20}" spellcheck="false" autocomplete="off">') +
        '<button class="btn" type="submit">Invite</button></form>';
      html += '<div class="share-box"><p class="lbl">Invite code</p><p class="code">' + esc(party.invite_code) + '</p><div class="row-actions">' +
        '<button type="button" class="btn" data-copy="link">Copy link</button><button type="button" class="btn" data-copy="code">Copy code</button></div>' +
        '<p class="hint">Anyone with the link can join after they sign in.</p></div>';
    }
    html += '</div><div class="panel stack"><h3>Activities</h3>';
    if (joined) html += activityForm();
    if (!acts.length) html += '<p class="hint">No activities yet. Propose a place from the map, or add your own.</p>';
    acts.forEach(function (act) { html += activityCard(act, joined); });
    html += "</div></div>";
    $("party-out").innerHTML = html;
    if (opts && opts.scroll) $("party-sec").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function activityForm() {
    var linked = draft.placeId ? '<p class="hint" id="act-linked">Linked to ' + esc(draft.placeName || "a place") + ' <button type="button" class="btn text" data-place-clear>Clear</button></p>' : '<p class="hint" id="act-linked" hidden></p>';
    return '<form id="activity-form" class="stack">' +
      field("Find a place", '<input id="act-search" type="search" placeholder="waterfall, Kyoto…" autocomplete="off">') +
      '<div class="results" id="place-results"></div>' + linked +
      field("Activity", '<input id="act-title" name="title" type="text" required maxlength="140" placeholder="Morning at the market" value="' + esc(draft.placeId ? draft.placeName : "") + '">') +
      field("Notes, optional", '<textarea name="notes" maxlength="2000"></textarea>') +
      '<div class="inline-form">' + field("Latitude", '<input id="act-lat" name="lat" type="text" inputmode="decimal" autocomplete="off">') + field("Longitude", '<input id="act-lon" name="lon" type="text" inputmode="decimal" autocomplete="off">') + "</div>" +
      '<div class="row-actions"><button type="button" class="btn" data-use-center>Use map center</button><button class="btn primary" type="submit">Add activity</button></div></form>';
  }
  function activityCard(act, joined) {
    var going = (act.activity_rsvps || []).map(function (r) {
      var p = one(r.profiles);
      return p.display_name || p.username || nameFor(r.user_id);
    });
    var mine = false;
    (act.activity_rsvps || []).forEach(function (r) { if (r.user_id === session.user.id) mine = true; });
    var where = "";
    if (act.place_id && api && api.byId && api.byId[act.place_id]) {
      var place = api.byId[act.place_id];
      where = [place.city, place.country].filter(Boolean).join(", ");
    } else if (act.lat != null && act.lon != null) where = Number(act.lat).toFixed(3) + ", " + Number(act.lon).toFixed(3);
    var html = '<article class="activity' + (act.status === "done" ? " done" : "") + '"><div class="split"><h3>' + esc(act.title) + "</h3>" +
      (act.status === "done" ? '<span class="pill">Done</span>' : "") + "</div>";
    html += '<p class="small muted">Proposed by ' + esc(nameFor(act.proposed_by)) + (where ? " · " + esc(where) : "") + "</p>";
    if (act.notes) html += "<p>" + esc(act.notes) + "</p>";
    html += '<p class="small muted">' + (going.length ? "Joined by " + esc(formatNames(going)) : "No one has joined yet") + "</p>";
    if (joined) {
      html += '<div class="row-actions">';
      html += mine
        ? '<button type="button" class="btn" data-act-leave="' + esc(act.id) + '">Leave</button>'
        : '<button type="button" class="btn" data-act-join="' + esc(act.id) + '">Join</button>';
      if (act.status === "done") html += '<button type="button" class="btn" data-act-reopen="' + esc(act.id) + '">Reopen</button>';
      else html += '<button type="button" class="btn" data-act-done="' + esc(act.id) + '">Mark done</button>';
      if (act.place_id || (act.lat != null && act.lon != null)) html += '<button type="button" class="btn" data-act-map="' + esc(act.id) + '">Show on map</button>';
      if (act.proposed_by === session.user.id || (myMembership() && myMembership().role === "owner")) {
        html += '<button type="button" class="btn text" data-act-delete="' + esc(act.id) + '">Delete</button>';
      }
      html += "</div>";
    }
    html += "</article>";
    return html;
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target : (e.target && e.target.parentElement);
    if (!t || !t.closest) return;
    var hit = t.closest("[data-open-auth], [data-mark], [data-track], [data-sheet-tab], [data-auth-mode], [data-auth-toggle], [data-forgot], [data-oauth], [data-sign-out], [data-friend-accept], [data-friend-decline], [data-friend-cancel], [data-friend-remove], [data-party-open], [data-party-accept], [data-party-decline], [data-party-back], [data-party-delete], [data-party-leave], [data-join-code], [data-member-remove], [data-copy], [data-place-pick], [data-place-clear], [data-use-center], [data-act-join], [data-act-leave], [data-act-done], [data-act-reopen], [data-act-delete], [data-act-map], [data-propose]");
    if (!hit) return;
    if (hit.hasAttribute("data-open-auth")) { e.preventDefault(); openSheet("you"); return; }
    if (hit.hasAttribute("data-mark")) { e.preventDefault(); e.stopPropagation(); toggleMark(hit.getAttribute("data-id"), hit.getAttribute("data-mark")); return; }
    if (hit.hasAttribute("data-track")) { e.preventDefault(); toggleTrack(hit.getAttribute("data-track")); return; }
    if (hit.hasAttribute("data-sheet-tab")) { sheetTab = hit.getAttribute("data-sheet-tab"); flash = { kind: "", text: "" }; renderSheet({ force: true }); return; }
    if (hit.hasAttribute("data-auth-mode")) {
      var mode = hit.getAttribute("data-auth-mode");
      authMode = mode === "magic" ? "magic" : (authMode === "signup" ? "signup" : "signin");
      flash = { kind: "", text: "" };
      renderSheet({ force: true });
      return;
    }
    if (hit.hasAttribute("data-auth-toggle")) { authMode = authMode === "signup" ? "signin" : "signup"; flash = { kind: "", text: "" }; renderSheet({ force: true }); return; }
    if (hit.hasAttribute("data-forgot")) { sendReset(hit); return; }
    if (hit.hasAttribute("data-oauth")) { startOAuth(hit.getAttribute("data-oauth"), hit); return; }
    if (hit.hasAttribute("data-sign-out")) { client.auth.signOut(); return; }
    if (hit.hasAttribute("data-friend-accept")) { respondFriend(hit.getAttribute("data-friend-accept"), true); return; }
    if (hit.hasAttribute("data-friend-decline")) { respondFriend(hit.getAttribute("data-friend-decline"), false); return; }
    if (hit.hasAttribute("data-friend-cancel") || hit.hasAttribute("data-friend-remove")) {
      removeFriend(hit.getAttribute("data-friend-cancel") || hit.getAttribute("data-friend-remove"));
      return;
    }
    if (hit.hasAttribute("data-party-open")) { closeSheet(); openParty(hit.getAttribute("data-party-open"), { scroll: true }); return; }
    if (hit.hasAttribute("data-party-accept")) { respondParty(hit.getAttribute("data-party-accept"), true); return; }
    if (hit.hasAttribute("data-party-decline")) { respondParty(hit.getAttribute("data-party-decline"), false); return; }
    if (hit.hasAttribute("data-party-back")) { hideParty(); openSheet("parties"); return; }
    if (hit.hasAttribute("data-party-delete")) { deleteParty(hit.getAttribute("data-party-delete")); return; }
    if (hit.hasAttribute("data-party-leave")) { leaveParty(hit.getAttribute("data-party-leave")); return; }
    if (hit.hasAttribute("data-join-code")) { joinCode(hit.getAttribute("data-join-code")); return; }
    if (hit.hasAttribute("data-member-remove")) { removeMember(hit.getAttribute("data-member-remove")); return; }
    if (hit.hasAttribute("data-copy")) { copyParty(hit.getAttribute("data-copy"), hit); return; }
    if (hit.hasAttribute("data-place-pick")) { pickPlace(+hit.getAttribute("data-place-pick")); return; }
    if (hit.hasAttribute("data-place-clear")) { clearDraft(); return; }
    if (hit.hasAttribute("data-use-center")) { useMapCenter(); return; }
    if (hit.hasAttribute("data-act-join")) { setRsvp(hit.getAttribute("data-act-join"), true); return; }
    if (hit.hasAttribute("data-act-leave")) { setRsvp(hit.getAttribute("data-act-leave"), false); return; }
    if (hit.hasAttribute("data-act-done")) { setActivityStatus(hit.getAttribute("data-act-done"), "done"); return; }
    if (hit.hasAttribute("data-act-reopen")) { setActivityStatus(hit.getAttribute("data-act-reopen"), "proposed"); return; }
    if (hit.hasAttribute("data-act-delete")) { deleteActivity(hit.getAttribute("data-act-delete")); return; }
    if (hit.hasAttribute("data-act-map")) { showActivity(hit.getAttribute("data-act-map")); return; }
    if (hit.hasAttribute("data-propose")) { e.preventDefault(); proposePlace(hit.getAttribute("data-propose")); return; }
  }
  function onInput(e) {
    if (e.target && e.target.id === "act-search") fillPlaceResults(e.target.value);
    if (e.target && e.target.name === "username") e.target.value = e.target.value.toLowerCase();
  }
  function onKey(e) {
    if (!sheetOpen) return;
    if (e.key === "Escape") { e.preventDefault(); closeSheet(); return; }
    if (e.key !== "Tab") return;
    var items = focusables();
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function onSubmit(e) {
    var form = e.target;
    if (!form || !form.id) return;
    var known = { "auth-form": 1, "profile-form": 1, "password-form": 1, "friend-form": 1, "join-form": 1, "create-form": 1, "invite-form": 1, "activity-form": 1 };
    if (!known[form.id]) return;
    e.preventDefault();
    if (busy) return;
    var btn = form.querySelector('button[type="submit"]');
    if (form.id === "auth-form") submitAuth(form, btn);
    else if (form.id === "profile-form") submitProfile(form, btn);
    else if (form.id === "password-form") submitPassword(form, btn);
    else if (form.id === "friend-form") submitFriend(form, btn);
    else if (form.id === "join-form") joinCode(val(form, "code"), btn);
    else if (form.id === "create-form") submitParty(form, btn);
    else if (form.id === "invite-form") submitInvite(form, btn);
    else if (form.id === "activity-form") submitActivity(form, btn);
  }

  function lock(btn) {
    busy = true;
    if (btn) { btn.disabled = true; btn.setAttribute("data-prev", btn.textContent); btn.textContent = "Working…"; }
  }
  function unlock(btn) {
    busy = false;
    if (btn && btn.getAttribute("data-prev")) { btn.disabled = false; btn.textContent = btn.getAttribute("data-prev"); }
  }
  function rootOf(node) {
    return (node && node.closest && node.closest(".sheet, #party-sec")) || document;
  }

  function submitAuth(form, btn) {
    var email = val(form, "email");
    if (!email) return showFlash("error", "Add an email address.", rootOf(form));
    if (authMode === "magic") {
      lock(btn);
      client.auth.signInWithOtp({ email: email, options: { emailRedirectTo: siteBase(), shouldCreateUser: true } }).then(function (res) {
        unlock(btn);
        if (res.error) showFlash("error", errText(res.error), rootOf(form));
        else showFlash("ok", "Check your email for a sign-in link.", rootOf(form));
      });
      return;
    }
    var password = val(form, "password");
    if (password.length < 8) return showFlash("error", "Use at least 8 characters.", rootOf(form));
    if (authMode === "signup") {
      var username = val(form, "username").toLowerCase();
      var display = val(form, "display_name");
      if (!/^[a-z0-9_]{3,20}$/.test(username)) return showFlash("error", "Username must be 3-20 characters: lowercase letters, numbers, underscore.", rootOf(form));
      if (!display || display.length > 40) return showFlash("error", "Display name must be 1-40 characters.", rootOf(form));
      lock(btn);
      client.rpc("lookup_user", { p_username: username }).then(function (res) {
        if (res.error) { unlock(btn); showFlash("error", errText(res.error), rootOf(form)); return; }
        if (res.data && res.data.length) { unlock(btn); showFlash("error", "That username is taken.", rootOf(form)); return; }
        return client.auth.signUp({
          email: email,
          password: password,
          options: { emailRedirectTo: siteBase(), data: { username: username, display_name: display } }
        }).then(function (out) {
          unlock(btn);
          if (out.error) showFlash("error", errText(out.error), rootOf(form));
          else if (out.data && out.data.session) showFlash("ok", "Signed in.", rootOf(form));
          else showFlash("ok", "Check your email to confirm your account, then sign in.", rootOf(form));
        });
      });
      return;
    }
    lock(btn);
    client.auth.signInWithPassword({ email: email, password: password }).then(function (res) {
      unlock(btn);
      if (res.error) showFlash("error", errText(res.error), rootOf(form));
      else closeSheet();
    });
  }
  function sendReset(btn) {
    var emailEl = $("auth-email");
    var email = emailEl ? emailEl.value.trim() : "";
    if (!email) return showFlash("error", "Add your email first.", sheet);
    lock(btn);
    client.auth.resetPasswordForEmail(email, { redirectTo: siteBase() }).then(function (res) {
      unlock(btn);
      if (res.error) showFlash("error", errText(res.error), sheet);
      else showFlash("ok", "Check your email for a link to reset your password.", sheet);
    });
  }
  function startOAuth(provider, btn) {
    lock(btn);
    client.auth.signInWithOAuth({ provider: provider, options: { redirectTo: siteBase() } }).then(function (res) {
      unlock(btn);
      if (res.error) showFlash("error", errText(res.error), sheet);
    });
  }
  function submitPassword(form, btn) {
    var password = val(form, "password");
    if (password.length < 8) return showFlash("error", "Use at least 8 characters.", rootOf(form));
    lock(btn);
    client.auth.updateUser({ password: password }).then(function (res) {
      unlock(btn);
      if (res.error) return showFlash("error", errText(res.error), rootOf(form));
      recovery = false;
      flash = { kind: "ok", text: "Password updated." };
      renderSheet({ force: true });
    });
  }
  function submitProfile(form, btn) {
    var username = val(form, "username").toLowerCase();
    var display = val(form, "display_name");
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return showFlash("error", "Username must be 3-20 characters: lowercase letters, numbers, underscore.", rootOf(form));
    if (!display || display.length > 40) return showFlash("error", "Display name must be 1-40 characters.", rootOf(form));
    lock(btn);
    var q = profile
      ? client.from("profiles").update({ username: username, display_name: display }).eq("id", session.user.id).select("id, username, display_name").single()
      : client.from("profiles").insert({ id: session.user.id, username: username, display_name: display }).select("id, username, display_name").single();
    q.then(function (res) {
      unlock(btn);
      if (res.error) return showFlash("error", errText(res.error), rootOf(form));
      profile = res.data;
      flash = { kind: "ok", text: "Profile saved." };
      renderAccountButton();
      renderSheet({ force: true });
    });
  }
  function submitFriend(form, btn) {
    var username = val(form, "username").toLowerCase();
    lock(btn);
    client.rpc("request_friend", { p_username: username }).then(function (res) {
      unlock(btn);
      if (res.error) return showFlash("error", errText(res.error), rootOf(form));
      flash = { kind: "ok", text: "Friend request sent." };
      return loadFriends().then(function () { renderSheet({ force: true }); loadMarks().then(function () { if (api) { api.restyle(); syncFriendLayer(); } }); });
    });
  }
  function respondFriend(id, accept) {
    client.rpc("respond_friend", { p_id: id, p_accept: accept }).then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), sheet);
      flash = { kind: "ok", text: accept ? "You are now friends." : "Request declined." };
      return Promise.all([loadFriends(), loadMarks()]).then(function () {
        if (api) { api.restyle(); syncFriendLayer(); api.renderTable(); }
        renderSheet({ force: true });
      });
    });
  }
  function removeFriend(id) {
    client.rpc("remove_friend", { p_id: id }).then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), sheet);
      flash = { kind: "", text: "" };
      return Promise.all([loadFriends(), loadMarks()]).then(function () {
        if (api) { api.restyle(); syncFriendLayer(); api.renderTable(); }
        renderSheet({ force: true });
      });
    });
  }
  function dateOrNull(v) { v = String(v || "").trim(); return v || null; }
  function submitParty(form, btn) {
    var name = val(form, "name");
    if (!name) return showFlash("error", "Name the party.", rootOf(form));
    lock(btn);
    client.rpc("create_party", {
      p_name: name,
      p_destination: val(form, "destination") || null,
      p_start: dateOrNull(val(form, "start")),
      p_end: dateOrNull(val(form, "end"))
    }).then(function (res) {
      unlock(btn);
      if (res.error) return showFlash("error", errText(res.error), rootOf(form));
      return loadMemberships().then(function () {
        closeSheet();
        openParty(res.data, { scroll: true });
      });
    });
  }
  function joinCode(code, btn) {
    code = cleanCode(code);
    if (!session) { openSheet("you"); return; }
    if (!code || code.length < 12) return showFlash("error", "That code doesn’t match a party.", sheetOpen ? sheet : $("party-sec"));
    if (btn) lock(btn);
    client.rpc("join_party_by_code", { p_code: code }).then(function (res) {
      if (btn) unlock(btn);
      if (res.error) return showFlash("error", errText(res.error), sheetOpen ? sheet : $("party-sec"));
      return loadMemberships().then(function () {
        closeSheet();
        openParty(res.data, { scroll: true });
      });
    });
  }
  function respondParty(id, accept) {
    var q = client.from("party_members").update({ status: accept ? "joined" : "declined" }).eq("party_id", id).eq("user_id", session.user.id);
    q.then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), sheetOpen ? sheet : $("party-sec"));
      return loadMemberships().then(function () {
        if (!accept) {
          if (current && current.party && current.party.id === id) hideParty();
          flash = { kind: "ok", text: "Invite declined." };
          if (sheetOpen) renderSheet({ force: true });
          return;
        }
        closeSheet();
        openParty(id, { scroll: true });
      });
    });
  }
  function deleteParty(id) {
    if (!window.confirm("Delete this party for everyone?")) return;
    client.from("parties").delete().eq("id", id).then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), $("party-sec"));
      hideParty();
      loadMemberships();
    });
  }
  function leaveParty(id) {
    if (!window.confirm("Leave this party?")) return;
    client.from("party_members").delete().eq("party_id", id).eq("user_id", session.user.id).then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), $("party-sec"));
      hideParty();
      loadMemberships();
    });
  }
  function removeMember(userId) {
    if (!current) return;
    client.from("party_members").delete().eq("party_id", current.party.id).eq("user_id", userId).then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), $("party-sec"));
      openParty(current.party.id, { scroll: false });
    });
  }
  function submitInvite(form, btn) {
    if (!current) return;
    var username = val(form, "username").toLowerCase();
    lock(btn);
    client.rpc("lookup_user", { p_username: username }).then(function (res) {
      if (res.error) { unlock(btn); return showFlash("error", errText(res.error), $("party-sec")); }
      var person = res.data && res.data[0];
      if (!person) { unlock(btn); return showFlash("error", "No one uses that username.", $("party-sec")); }
      if (person.id === session.user.id) { unlock(btn); return showFlash("error", "You are already in the party.", $("party-sec")); }
      return client.from("party_members").insert({ party_id: current.party.id, user_id: person.id, role: "member", status: "invited" }).then(function (ins) {
        if (ins.error && (ins.error.code === "23505" || /duplicate/i.test(ins.error.message || ""))) {
          return client.from("party_members").update({ status: "invited" }).eq("party_id", current.party.id).eq("user_id", person.id);
        }
        return ins;
      }).then(function (ins) {
        unlock(btn);
        if (ins && ins.error) return showFlash("error", errText(ins.error), $("party-sec"));
        flash = { kind: "ok", text: "Invite sent to @" + person.username + "." };
        openParty(current.party.id, { scroll: false });
      });
    });
  }
  function fillPlaceResults(q) {
    var box = $("place-results");
    if (!box || !api) return;
    q = String(q || "").trim().toLowerCase();
    if (q.length < 2) { box.innerHTML = ""; return; }
    var starts = [], has = [];
    for (var i = 0; i < api.places.length; i++) {
      var p = api.places[i];
      var name = String(p.name || "").toLowerCase();
      if (name.indexOf(q) === 0) starts.push(p);
      else if (String(p._text || "").indexOf(q) !== -1) has.push(p);
    }
    var rows = starts.concat(has).slice(0, 6);
    box.innerHTML = rows.map(function (p) {
      var where = [p.city, p.country].filter(Boolean).join(", ");
      return '<button type="button" data-place-pick="' + p._i + '"><span>' + esc(p.name) + '</span>' + (where ? '<span class="sub">' + esc(where) + "</span>" : "") + "</button>";
    }).join("");
  }
  function pickPlace(i) {
    if (!api || !api.places[i]) return;
    var p = api.places[i];
    draft.placeId = p.id;
    draft.placeName = p.name;
    var title = $("act-title");
    if (title && !title.value) title.value = p.name;
    if (typeof p.lat === "number" && typeof p.lon === "number") {
      var la = $("act-lat"), lo = $("act-lon");
      if (la && !la.value) la.value = String(p.lat);
      if (lo && !lo.value) lo.value = String(p.lon);
    }
    var linked = $("act-linked");
    if (linked) {
      linked.hidden = false;
      linked.innerHTML = "Linked to " + esc(p.name) + ' <button type="button" class="btn text" data-place-clear>Clear</button>';
    }
    var box = $("place-results");
    if (box) box.innerHTML = "";
    var search = $("act-search");
    if (search) search.value = "";
  }
  function clearDraft() {
    draft = { placeId: "", placeName: "" };
    var linked = $("act-linked");
    if (linked) { linked.hidden = true; linked.innerHTML = ""; }
  }
  function useMapCenter() {
    if (!api || !api.map) return;
    var c = api.map.getCenter();
    var la = $("act-lat"), lo = $("act-lon");
    if (la) la.value = c.lat.toFixed(5);
    if (lo) lo.value = c.lon.toFixed(5);
  }
  function readCoord(id) {
    var el = $(id);
    if (!el || !String(el.value).trim()) return null;
    var n = Number(el.value);
    return n === n ? n : NaN;
  }
  function submitActivity(form, btn) {
    if (!current) return;
    var title = val(form, "title");
    if (!title) return showFlash("error", "Name the activity.", $("party-sec"));
    var lat = readCoord("act-lat"), lon = readCoord("act-lon");
    if (lat !== lat || lon !== lon) return showFlash("error", "Latitude and longitude need to be numbers.", $("party-sec"));
    if ((lat == null) !== (lon == null)) return showFlash("error", "Add both latitude and longitude, or leave both empty.", $("party-sec"));
    if (lat == null && draft.placeId && api && api.byId[draft.placeId]) {
      var place = api.byId[draft.placeId];
      if (typeof place.lat === "number" && typeof place.lon === "number") { lat = place.lat; lon = place.lon; }
    }
    if (lat != null && (lat < -90 || lat > 90 || lon < -180 || lon > 180)) return showFlash("error", "Those coordinates are out of range.", $("party-sec"));
    var notes = val(form, "notes");
    lock(btn);
    client.from("party_activities").insert({
      party_id: current.party.id,
      title: title,
      notes: notes || null,
      place_id: draft.placeId || null,
      lat: lat,
      lon: lon,
      status: "proposed"
    }).then(function (res) {
      unlock(btn);
      if (res.error) return showFlash("error", errText(res.error), $("party-sec"));
      draft = { placeId: "", placeName: "" };
      flash = { kind: "ok", text: "Activity added." };
      openParty(current.party.id, { scroll: false });
    });
  }
  function setRsvp(id, going) {
    if (!current || !session) return;
    var q = going
      ? client.from("activity_rsvps").upsert({ activity_id: id, user_id: session.user.id, status: "going" })
      : client.from("activity_rsvps").delete().eq("activity_id", id).eq("user_id", session.user.id);
    q.then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), $("party-sec"));
      openParty(current.party.id, { scroll: false });
    });
  }
  function setActivityStatus(id, status) {
    if (!current) return;
    client.from("party_activities").update({ status: status }).eq("id", id).then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), $("party-sec"));
      openParty(current.party.id, { scroll: false });
    });
  }
  function deleteActivity(id) {
    if (!current) return;
    if (!window.confirm("Delete this activity?")) return;
    client.from("party_activities").delete().eq("id", id).then(function (res) {
      if (res.error) return showFlash("error", errText(res.error), $("party-sec"));
      openParty(current.party.id, { scroll: false });
    });
  }
  function showActivity(id) {
    if (!current || !api) return;
    var act = null;
    (current.activities || []).forEach(function (a) { if (a.id === id) act = a; });
    if (!act) return;
    if (act.place_id && api.byId[act.place_id] && api.markers[api.byId[act.place_id]._i]) {
      api.focus(api.byId[act.place_id]._i);
      return;
    }
    if (act.lat != null && act.lon != null && api.map) {
      api.map.setView([Number(act.lat), Number(act.lon)], 13);
      var sec = $("map-sec");
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
  function copyParty(kind, btn) {
    if (!current) return;
    var text = kind === "link" ? partyLink(current.party.invite_code) : current.party.invite_code;
    function ok() {
      var prev = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(function () { if (btn) btn.textContent = prev; }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-999px";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); ok(); } catch (err) {}
      ta.remove();
    }
  }

  function toggleMark(placeId, which) {
    if (!session || !placeId) { openSheet("you"); return; }
    var next = marks[placeId] === which ? null : which;
    showMarkError("");
    var q = next
      ? client.from("place_marks").upsert({ user_id: session.user.id, place_id: placeId, status: next })
      : client.from("place_marks").delete().eq("user_id", session.user.id).eq("place_id", placeId);
    q.then(function (res) {
      if (res.error) { showMarkError(errText(res.error)); return; }
      if (next) marks[placeId] = next; else delete marks[placeId];
      if (api) {
        api.restyle();
        if (track.saved || track.visited) api.rerender(false);
        else api.renderTable();
      }
      syncMarkButtons(placeId);
      if (sheetOpen && sheetTab === "you") renderSheet({ force: false });
    });
  }
  function syncMarkButtons(placeId) {
    var st = marks[placeId] || "";
    var safe = String(placeId).replace(/"/g, "");
    Array.prototype.forEach.call(document.querySelectorAll('[data-mark][data-id="' + safe + '"]'), function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-mark") === st ? "true" : "false");
    });
  }
  function toggleTrack(key) {
    if (!track.hasOwnProperty(key)) return;
    track[key] = !track[key];
    syncTrackUI();
    if (key === "friends") syncFriendLayer();
    else if (api) api.rerender(true);
  }
  function syncFriendLayer() {
    if (!api || !window.L || !api.map) return;
    if (!friendLayer) friendLayer = L.layerGroup().addTo(api.map);
    friendLayer.clearLayers();
    if (!track.friends || !session) return;
    Object.keys(friendMarks).forEach(function (pid) {
      var p = api.byId && api.byId[pid];
      if (!p || typeof p.lat !== "number" || typeof p.lon !== "number") return;
      if (api.passes && !api.passes(p, "track")) return;
      var list = friendMarks[pid];
      var ring = L.circleMarker([p.lat, p.lon], { radius: 13, color: "#9a5b00", weight: 2, fillOpacity: 0, opacity: 0.95, interactive: false });
      friendLayer.addLayer(ring);
      var marker = api.markers[p._i];
      var onMap = marker && api.cluster && api.cluster.hasLayer(marker);
      if (!onMap) {
        var where = [p.city, p.country].filter(Boolean).join(", ");
        var dot = L.circleMarker([p.lat, p.lon], { radius: 7, color: "#9a5b00", weight: 2, fillColor: "#fffefb", fillOpacity: 0.95 });
        dot.bindPopup('<div class="pop"><h3>' + esc(p.name) + '</h3><div class="where">' + esc(where) + "</div>" + friendLine(list) + "</div>");
        friendLayer.addLayer(dot);
      }
    });
  }

  function pass(p) {
    if (!track.saved && !track.visited) return true;
    if (!session) return true;
    var st = marks[p.id];
    if (track.saved && st === "saved") return true;
    if (track.visited && st === "visited") return true;
    return false;
  }
  function onReset() {
    track.saved = false;
    track.visited = false;
    track.friends = false;
    syncTrackUI();
    syncFriendLayer();
  }
  function markerStyle(p, base) {
    var st = session ? marks[p.id] : "";
    if (st === "visited") return { radius: 8, color: "#1b1a17", weight: 3, dashArray: null, fillColor: base.fillColor, fillOpacity: 1 };
    if (st === "saved") return { radius: 8, color: "#1f6b56", weight: 3, dashArray: "3 2", fillColor: base.fillColor, fillOpacity: 0.95 };
    return base;
  }
  function popupExtra(p) {
    if (!client) return "";
    var html = "";
    if (friendMarks[p.id] && friendMarks[p.id].length) html += friendLine(friendMarks[p.id]);
    html += '<div class="pop-actions">';
    if (!session) html += '<button type="button" class="mini" data-open-auth>Sign in to save</button>';
    else {
      var st = marks[p.id] || "";
      html += '<button type="button" class="mini" data-mark="saved" data-id="' + esc(p.id) + '" aria-pressed="' + (st === "saved") + '">Save</button>';
      html += '<button type="button" class="mini" data-mark="visited" data-id="' + esc(p.id) + '" aria-pressed="' + (st === "visited") + '">Visited</button>';
    }
    html += "</div>";
    return html;
  }
  function detailExtra(p) {
    if (!client) return "";
    var html = "";
    if (friendMarks[p.id] && friendMarks[p.id].length) html += friendLine(friendMarks[p.id]);
    html += '<div class="pop-actions">';
    if (!session) html += '<button type="button" class="mini" data-open-auth>Sign in to save</button>';
    else {
      var st = marks[p.id] || "";
      html += '<button type="button" class="mini" data-mark="saved" data-id="' + esc(p.id) + '" aria-pressed="' + (st === "saved") + '">Save</button>';
      html += '<button type="button" class="mini" data-mark="visited" data-id="' + esc(p.id) + '" aria-pressed="' + (st === "visited") + '">Visited</button>';
      html += '<button type="button" class="mini" data-propose="' + esc(p.id) + '">Add to party</button>';
    }
    return html + "</div>";
  }
  function proposePlace(id) {
    var p = api && api.byId && api.byId[id];
    if (!p) return;
    if (!session) { openSheet("you"); return; }
    var mem = myMembership();
    if (current && mem && mem.status === "joined" && $("act-title")) {
      draft = { placeId: "", placeName: "" };
      var t = $("act-title"), la = $("act-lat"), lo = $("act-lon");
      if (t) t.value = ""; if (la) la.value = ""; if (lo) lo.value = "";
      pickPlace(p._i);
      if (api.closeDetail) api.closeDetail();
      var sec = $("party-sec");
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      if (t) t.focus({ preventScroll: true });
      return;
    }
    draft = { placeId: p.id, placeName: p.name };
    flash = { kind: "ok", text: "Open a party and “" + p.name + "” will be linked to its new activity." };
    openSheet("parties");
  }
  function tableCell(p) {
    var st = marks[p.id] || "";
    return '<button type="button" class="mini" data-mark="saved" data-id="' + esc(p.id) + '" aria-pressed="' + (st === "saved") + '">Save</button>' +
      '<button type="button" class="mini" data-mark="visited" data-id="' + esc(p.id) + '" aria-pressed="' + (st === "visited") + '">Visited</button>';
  }
  function start(travelMap) {
    api = travelMap;
    if (session && session.user && api) {
      api.restyle();
      syncFriendLayer();
      syncLegend();
    }
  }

  window.TravelSocial = {
    start: start,
    pass: pass,
    trackActive: function () { return !!(track.saved || track.visited); },
    onReset: onReset,
    onApply: function () { syncFriendLayer(); },
    markerStyle: markerStyle,
    popupExtra: popupExtra,
    detailExtra: detailExtra,
    tableOn: function () { return !!(session && session.user); },
    tableCell: tableCell
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();

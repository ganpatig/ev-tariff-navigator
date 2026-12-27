/* What's new: the refresh button's result. How recent each official tariff is, what a refresh changed for the user's own
   parts and in the data, what a person still has to read, and the new US tariff notices. The same content is a page
   (Rules & updates) and the drawer that the button in the top bar opens. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, X = EVTN.updates, H = EVTN.hts;

  var STALE = 7;             // days after which a tariff should be read again
  var OFFICIAL = "https://hts.usitc.gov/reststop/exportList?from=0101&to=9999&format=JSON&styles=false";
  var GROUPS = [["duty", "Extra duties"], ["rate", "Normal rates"], ["list", "Lists of goods with an extra duty"], ["car", "Duty on finished vehicles"], ["agreement", "Trade agreements"],
    ["code", "Tariff codes"], ["warning", "New warnings"], ["date", "New dates"]];
  // What went wrong, and what to do about it.
  var TROUBLE = {
    offline: "The website with the daily reading did not answer. Check your internet connection. Some company networks block pages from going online" + (window.self === window.top ? "." : ", and so do previews inside another app."),
    missing: "The daily reading is not on the website yet. It appears once the website has been built with it.",
    server: "The website with the daily reading reported an error. Try again in a few minutes.",
    nofeed: "This copy does not know where the daily reading is.",
    broken: "The download was incomplete, so it was not used. Try again.",
    bad: "The daily reading could not be used, so nothing was changed.",
    newer: "The daily reading needs a newer version of this app."
  };
  var FILE = {
    wrong: "That is not the JSON file of the US tariff schedule. Use the download link above; the file is called htsdata.json.",
    empty: "None of the tariff codes used here are in that file. Export the whole schedule, 0101 to 9999."
  };

  function plural(n, one, many) { return n.toLocaleString("en-US") + " " + (n === 1 ? one : many || one + "s"); }
  function when(iso) {
    var d = new Date(iso);
    return isNaN(d) ? "" : U.fmtDate(d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2)) + ", " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }
  function ago(day, App) { var n = App.daysOld(day); return n < 1 ? "read today" : n === 1 ? "read yesterday" : "read " + U.fmtDate(day) + ", " + n + " days ago"; }
  /* "US, UK and EU as of 26 Dec 2026", or the newest first when they were read on different days. */
  function asOf(App) {
    var by = {};
    App.READ.forEach(function (x) { var d = X.readOn(App.eng.snapshot, x[0]) || ""; (by[d] || (by[d] = [])).push(x[2].toUpperCase()); });
    return Object.keys(by).sort().reverse().map(function (d) { return App.and(by[d]) + " as of " + U.fmtDate(d); }).join(", ");
  }
  /* The daily reading has gone on without this source: its site did not answer. One day apart is only the time of day. */
  function behind(App, id) {
    var L = App.lastCheck && App.lastCheck.latest, s = L && (L.sources || []).filter(function (x) { return x.id === id; })[0];
    return !!s && Date.parse(L.made_at) - Date.parse(s.read) > 2 * 864e5;
  }
  function pts(d) { return (d > 0 ? "+" : "−") + (Math.round(Math.abs(d) * 100) / 100).toLocaleString("en-US") + " pts"; }
  function trouble(last, what) { return ((last && !last.earlier && last.problems) || []).filter(function (p) { return p.what === what; })[0] || null; }

  /* The answer in one or two sentences. */
  function headline(App) {
    var last = App.lastCheck, L = App.later, m = App.eng.meta, bad = trouble(last, "data"), day = U.fmtDate(App.asOf());
    if (App.checking) return ["busy", "Reading the latest tariffs…", "This takes a few seconds."];
    if (bad && !last.got) return ["warn", "No newer tariffs could be fetched", (TROUBLE[bad.id] || TROUBLE.bad) + " The tariffs of " + day + " stay in use."];
    if (last && last.earlier) return ["", "Tariffs as of " + day, "Last checked " + when(last.checked_at) + ". Press the button to look again."];
    if (last && last.got) return ["good", "Tariffs updated", asOf(App) + "." + (last.kept ? "" : " This browser does not keep them, so they last until you close the page.")];
    if (last) return ["good", "You have the newest tariffs", asOf(App) + ". Last checked " + when(last.checked_at) + "."];
    if (L) return ["", "Tariffs as of " + day, m.file ? "The US figures come from the file you opened." : "From the daily reading of the official tariffs."];
    return ["", "Tariffs as of " + day, "Press the button to get the latest."];
  }

  /* When each official tariff was last read. */
  function readings(App) {
    var c = ((App.eng.meta.refresh || {}).connectors) || {}, S = App.eng.snapshot;
    return '<ul class="reads">' + App.READ.map(function (x) {
      var day = X.readOn(S, x[0]), src = App.eng.sources[x[0]], ed = (c[x[2]] || {}).edition, old = App.daysOld(day) > STALE;
      return "<li><b>" + U.esc(x[1]) + "</b><span" + (old ? ' class="warn-t"' : "") + ">" + U.esc(ago(day, App)) + "</span>" +
        '<span class="muted small">' + (x[2] === "us" && App.eng.meta.file ? "from the file you opened" : U.esc(ed || "official online tariff") + (src && src.url ? ', <a href="' + U.esc(src.url) + '" target="_blank" rel="noopener">see it</a>' : "") +
          (behind(App, x[2]) ? ". The daily reading has not got through to it since." : "")) + "</span></li>";
    }).join("") + "</ul>";
  }

  /* What the newer data does to the user's own parts and cars. */
  function yours(App) {
    if (!App.later) return "";
    var i = App.impact(), n = i.lines.length, few = i.lines.slice(0, 8), what = App.state.program.own_bom ? "your parts list" : "the typical parts list";
    var head = "<h3>Your parts</h3>";
    if (!n && !i.cars.length) return head + "<p>No tariff in " + what + " changed. The average stays at <b>" + U.pct(i.to) + "</b>.</p>";
    return head + "<p>The average tariff on " + what + (Math.abs(i.to - i.from) < 0.005 ? " stays at <b>" + U.pct(i.to, 2) + "</b>. " : " goes from " + U.pct(i.from, 2) + " to <b>" + U.pct(i.to, 2) + "</b>. ") + plural(n, "part") + (n === 1 ? " has" : " have") + " another tariff" + (i.cars.length ? ", and so " + (i.cars.length === 1 ? "has" : "have") + " finished cars sold in " + U.esc(App.and(i.cars.map(function (c) { return App.the(c.name) + " (" + U.pct(c.from) + " → " + U.pct(c.to) + ")"; }))) : "") + ".</p>" +
      (n ? '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Part</th><th>From</th><th class="num">Before</th><th class="num">Now</th></tr></thead><tbody>' + few.map(function (l) {
        return '<tr><td><button class="linkish" data-upart="' + U.esc(l.id) + '">' + U.esc(l.name) + '</button> <span class="mono muted">' + U.esc(l.code) + "</span></td><td>" + U.esc(l.origin) + '</td><td class="num">' + U.pct(l.from, 2) + '</td><td class="num">' + U.rateChip(l.to) + '<div class="muted tiny">' + pts(l.to - l.from) + "</div></td></tr>";
      }).join("") + "</tbody></table></div>" + (n > few.length ? '<p class="muted small">and ' + plural(n - few.length, "more part") + ".</p>" : "") : "");
  }

  function changes(App) {
    var L = App.later;
    if (!L) return "";
    var all = App.changes(), since = U.fmtDate(X.reviewedOn(App.eng.meta));
    return "<h3>What changed since the reviewed data of " + U.esc(since) + "</h3>" + (all.length ? GROUPS.map(function (g) {
      var list = all.filter(function (c) { return c.group === g[0]; });
      if (!list.length) return "";
      return App.more(g[1] + '&nbsp;<span class="muted small">' + list.length + "</span>", '<ul class="chg">' + list.map(function (c) {
        return "<li><b>" + U.esc(c.title) + "</b><span>" + U.esc(g[0] === "date" ? U.fmtDate(c.text) : c.text) + "</span></li>";
      }).join("") + "</ul>", list.length <= 6);
    }).join("") : "<p>Nothing: every official rate is the same as in the reviewed data.</p>") +
      '<p class="muted small">Plain figures of the official tariffs are taken over by themselves; no person has gone through this reading yet. <button class="link" id="up-back">Go back to the reviewed data</button></p>';
  }

  /* News in the US schedule that no program can turn into a rate. */
  function toRead(App) {
    var h = App.eng.meta.hts, list = h && h.review ? h.review.map(function (x) { var d = H.describe(x, App.eng.snapshot); d.minor = x.minor; return d; }) : [];
    if (!list.length) return "";
    var item = function (d) { return "<li><b>" + U.esc(d.title) + "</b>" + (d.text ? "<span>" + U.esc(U.cut(d.text, 420)) + "</span>" : "") + "</li>"; };
    var main = list.filter(function (d) { return !d.minor; }), rest = list.filter(function (d) { return d.minor; });
    return "<h3>Worth reading in the US schedule</h3><p class=\"muted small\">New or reworded entries. They are not in the figures, because it takes a person to say which parts they cover.</p>" +
      (main.length ? '<ul class="chg">' + main.map(item).join("") + "</ul>" : "<p>Nothing about cars or their parts.</p>") +
      (rest.length ? App.more('About other goods&nbsp;<span class="muted small">' + rest.length + "</span>", '<ul class="chg">' + rest.map(item).join("") + "</ul>") : "");
  }

  function noticeList(list) {
    return '<ul class="notices">' + list.map(function (n) {
      return '<li><span class="n-h"><span>' + U.esc(U.fmtDate(n.date)) + '</span><span class="tag">' + U.esc(n.kind) + "</span>" + (n.codes.length ? '<span class="tag on">names ' + plural(n.codes.length, "tariff code") + " used here</span>" : "") + (n.cited ? '<span class="tag">already in the data</span>' : "") + "</span>" +
        '<a href="' + U.esc(n.url) + '" target="_blank" rel="noopener">' + U.esc(n.title) + "</a>" +
        (n.more.length ? '<span class="muted small">and ' + plural(n.more.length, "similar notice") + ": " + n.more.map(function (x, i) { return '<a href="' + U.esc(x.url) + '" target="_blank" rel="noopener">' + (i + 2) + "</a>"; }).join(", ") + "</span>" : "") + "</li>";
    }).join("") + "</ul>";
  }
  function docsOf(App) { return (App.lastCheck && App.lastCheck.docs) || ((App.eng.meta.refresh || {}).federal_register) || []; }
  function news(App) {
    var docs = docsOf(App), bad = trouble(App.lastCheck, "notices"), all = X.notices(docs, App.eng.snapshot), fresh = all.filter(function (n) { return n.fresh; }), rest = all.filter(function (n) { return !n.fresh; });
    var since = U.fmtDate(X.reviewedOn(App.eng.meta));
    return "<h3>New US tariff notices</h3>" + (bad ? '<p class="note">The Federal Register did not answer' + (docs.length ? ", so this is the list from earlier" : "") + ".</p>" : "") +
      (!App.lastCheck && !docs.length ? '<p class="muted">Press Refresh tariffs to list the notices published since ' + U.esc(since) + ".</p>" :
        (fresh.length ? '<p class="muted small">Published in the Federal Register since ' + U.esc(since) + ", when the data was last reviewed. Not in the figures yet.</p>" + noticeList(fresh) : bad && !docs.length ? "" : "<p>None since " + U.esc(since) + ", when the data was last reviewed.</p>") +
        (rest.length ? App.more('Earlier notices&nbsp;<span class="muted small">' + rest.length + "</span>", noticeList(rest)) : ""));
  }

  function fileBox() {
    return '<p>The site of the US International Trade Commission does not let other pages read it, so the daily reading does that for you. If the US date above is too old, take the file yourself:</p>' +
      '<ol class="steps"><li><a href="' + U.esc(OFFICIAL) + '" target="_blank" rel="noopener">Download the US tariff schedule</a> (about 12 MB, from hts.usitc.gov). If it opens as a page of text, save that page with Ctrl+S.</li>' +
      '<li><label class="btn sm file">' + U.icon("upload", 15) + ' Open the file<input type="file" id="up-file" accept=".json,application/json"></label></li></ol>' +
      '<p class="muted small">It is read on this computer and sent nowhere. The normal rates and the percentages of the extra duties are taken over. The lists of goods behind an extra duty are not in the file.</p><p id="up-msg" role="alert"></p>';
  }

  function body(App) {
    var h = headline(App), busy = !!App.checking, us = X.readOn(App.eng.snapshot, "SRC-USITC-HTS"), bad = trouble(App.lastCheck, "data");
    var home = bad && bad.id === "newer" && App.home(), ask = !busy && (!App.lastCheck || App.lastCheck.earlier || !!bad);
    return '<div class="up-head ' + h[0] + '" role="status">' + (busy ? '<span class="spin" aria-hidden="true">' + U.icon("refresh", 22) + "</span>" : h[0] ? U.icon(h[0] === "good" ? "check" : "alert", 22) : U.icon("database", 22)) + "<div><b>" + U.esc(h[1]) + "</b><p>" + U.esc(h[2]) + "</p></div></div>" +
      (ask ? '<div class="row-actions"><button class="btn primary" id="up-go">' + U.icon("refresh", 16) + " Refresh tariffs</button>" + (home ? '<a class="btn" href="' + U.esc(home) + '" target="_blank" rel="noopener">Get the newest version</a>' : "") + "</div>" : "") +
      '<p class="muted small up-what">Reads the latest official US, UK and EU tariffs from this project\'s daily copy and new US tariff notices from the Federal Register. Nothing you entered is sent.</p>' +
      "<h3>Official tariffs in use</h3>" + readings(App) + yours(App) + changes(App) + toRead(App) + news(App) +
      App.more("Take the US tariff from the official file yourself", fileBox(), App.daysOld(us) > STALE && !!App.lastCheck && !busy);
  }

  function openFile(App, f, say) {
    var rd = new FileReader();
    say("Reading " + f.name + "…");
    rd.onerror = function () { say("The file could not be read.", true); };
    rd.onload = function () {
      var r, kept, at = new Date(f.lastModified || Date.now()).toISOString();
      try {
        r = X.open(String(rd.result || ""), App.eng.snapshot, at);
        kept = App.useData({ saved_at: new Date().toISOString(), from: "file", snapshot: r.snapshot, sched: r.sched });
      } catch (e) {
        say(e.id === "older" ? "That file was saved on " + U.fmtDate(e.file) + "; the US tariff in use was read later, on " + U.fmtDate(e.data) + "." : FILE[e.id] || "That file could not be used: " + e.message, true);
        return;
      }
      App.render();
      redraw(App);
      U.toast("US tariff of " + U.fmtDate(at.slice(0, 10)) + " in use: " + plural(r.changes.length, "figure") + " changed" + (kept ? "" : ". This browser does not keep it after you close the page"));
    };
    rd.readAsText(f);
  }

  function wire(root, App) {
    var again = U.$("#up-go", root);
    if (again) again.onclick = function () { go(App); };
    U.$all("[data-upart]", root).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-upart")); }; });
    var back = U.$("#up-back", root), file = U.$("#up-file", root), msg = U.$("#up-msg", root);
    if (back) back.onclick = function () { App.useData(null); App.lastCheck = null; U.store.del("evtn.check.v1"); App.render(); redraw(App); U.toast("Back to the reviewed data of " + U.fmtDate(App.eng.meta.pulled_at)); };
    file.onchange = function () { var f = file.files && file.files[0]; if (f) openFile(App, f, function (t, bad) { msg.textContent = t; msg.className = bad ? "warn-t" : "muted"; file.value = ""; }); };
  }
  /* The open drawer, and the page behind it, show the new state. */
  function redraw(App) {
    var box = U.$("#drawer-in #upd");
    if (!box) return;
    box.innerHTML = body(App);
    wire(box, App);
    App.stackTables(box);
  }
  function go(App) {
    var done = App.refresh();
    if (App.ui.route === "updates") App.render();
    redraw(App);
    done.then(function () { redraw(App); });
  }

  EVTN.views.updates = {
    render: function (el, App) {
      el.innerHTML = '<section class="card upd"><h2 class="sr-only">What\'s new</h2><div id="upd">' + body(App) + "</div></section>";
      wire(el, App);
    },
    /* The button in the top bar: opens the drawer and starts reading at once. */
    open: function (App) {
      if (App.ui.route === "updates") App.closeDrawer();
      else App.openDrawer('<h2 id="drawer-title">Refresh tariffs</h2><div class="upd"><div id="upd"></div></div>', function () { redraw(App); });
      go(App);
    },
    /* For the overview: how many notices came out since the data was reviewed. */
    fresh: function (App) { return X.notices(docsOf(App), App.eng.snapshot).filter(function (n) { return n.fresh; }); }
  };
})();

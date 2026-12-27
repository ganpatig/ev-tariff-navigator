/*
 * "Refresh tariffs": the newest tariff data and the newest US tariff notices, when the user presses the button.
 *
 * Two public addresses are read, and at no other time. Nothing the user entered is sent to either:
 *   - the project's website, for the daily reading of the official tariffs (pipeline: evtariff.feed). feed/latest.json says
 *     what there is; feed/snapshot.json is the data itself, checked against its SHA-256 before it is used;
 *   - the Federal Register, for tariff notices. The questions are the same for everyone (data/curated/notices.json).
 *
 *   EVTN.updates.check(o)            -> Promise of { checked_at, latest, snapshot, docs, problems }. o: { fetch, feed, data,
 *                                       now, digest, sched }. snapshot is null when there is nothing newer
 *   EVTN.updates.compare(a, b)       -> what differs between two data versions: [{ group, title, text, codes }]
 *   EVTN.updates.impact(a, b)        -> the same two versions for the user's own parts (two sourcing.analyse results)
 *   EVTN.updates.notices(docs, data) -> the notices, newest first, each { title, date, kind, url, codes, cited, fresh, more }
 *   EVTN.updates.open(text, data, at)-> { snapshot, sched, … }: the data with the US schedule of a file the user opened
 *   EVTN.updates.keep / kept / drop  -> the newer data in this browser's storage
 *
 * No DOM. fetch, the hash function and the storage are passed in, so the same code runs in the app and in Node (tests).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./hts.js"));
  else (root.EVTN = root.EVTN || {}).updates = factory(root.EVTN.hts);
})(typeof self !== "undefined" ? self : this, function (H) {
  "use strict";

  var FORMAT = 1;            // the format of latest.json this version reads
  var KEY = "evtn.data.v1";  // the newer data in localStorage
  var US = "SRC-USITC-HTS";
  var REGISTER = "https://www.federalregister.gov/api/v1/documents.json";

  /* An error the screen has words for: offline, missing, server, bad, newer, broken, nofeed, older, empty, wrong. */
  function fail(id, detail) { var e = new Error(detail || id); e.id = id; return e; }
  function day(iso) { return String(iso || "").slice(0, 10); }
  function daysBefore(date, n) { return new Date(Date.parse(day(date)) - n * 864e5).toISOString().slice(0, 10); }
  function by(list, key) { var o = {}; (list || []).forEach(function (x) { o[x[key]] = x; }); return o; }
  function readOn(data, id) { var s = by(data.sources, "id")[id]; return s ? day(s.retrieved) : ""; }
  /* The day a person last went through the data and the notices: a daily reading names it, reviewed data is it. */
  function reviewedOn(meta) { return (meta.feed && meta.feed.reviewed_on) || meta.pulled_at; }

  /* ---------------------------------------------------------------- requests */
  function ask(o, url, how) {
    var ctl = typeof AbortController === "function" ? new AbortController() : null, timer;
    var limit = new Promise(function (_, no) { timer = setTimeout(function () { no(fail("offline", "no answer")); if (ctl) ctl.abort(); }, o.wait || 45000); });
    var got = o.fetch(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: ctl ? ctl.signal : undefined }).then(function (r) {
      if (!r.ok) throw fail(r.status === 404 ? "missing" : "server", "HTTP " + r.status);
      return r[how]().catch(function (e) { throw fail(e && e.name === "SyntaxError" ? "bad" : "offline", e && e.message); });
    }, function (e) { throw fail("offline", e && e.message); });
    return Promise.race([got, limit]).finally(function () { clearTimeout(timer); });
  }

  /* The daily reading, if it was made after the data in use. The address carries the time and the checksum, because the
     website keeps copies of a file for some minutes and the two files must belong together. */
  function getData(o) {
    if (!o.feed) return Promise.reject(fail("nofeed"));
    var base = o.feed.replace(/\/*$/, "/");
    return ask(o, base + "latest.json?t=" + String(o.now).replace(/\D/g, "").slice(0, 12), "json").then(function (l) {
      var s = l && l.snapshot;
      if (!s || !s.sha256 || !l.made_at) throw fail("bad");
      if (l.format > FORMAT || s.schema_version > o.data.meta.schema_version) throw fail("newer");
      if (s.schema_version < o.data.meta.schema_version || !(l.made_at > o.data.meta.built_at)) return { latest: l, snapshot: null };
      return ask(o, base + "snapshot.json?v=" + s.sha256.slice(0, 12), "arrayBuffer").then(function (buf) {
        return Promise.resolve(o.digest ? o.digest(buf) : null).then(function (hex) {
          if (hex ? hex !== s.sha256 : buf.byteLength !== s.bytes) throw fail("broken");
          var data;
          try { data = JSON.parse(new TextDecoder("utf-8").decode(buf)); } catch (e) { throw fail("bad", e.message); }
          // The schedule of a file the user opened stays in use while it is newer than the website's reading.
          if (o.sched && day(o.sched.read_at) > ((l.hts && l.hts.read) || readOn(data, US))) data = withSchedule(data, o.sched).snapshot;
          return { latest: l, snapshot: data };
        });
      });
    });
  }

  function registerUrl(q, since) {
    var p = [["per_page", 200], ["order", "newest"], ["conditions[publication_date][gte]", since], ["conditions[term]", q.term]];
    q.agencies.forEach(function (a) { p.push(["conditions[agencies][]", a]); });
    ["RULE", "PRORULE", "NOTICE", "PRESDOCU"].forEach(function (t) { p.push(["conditions[type][]", t]); });
    ["document_number", "title", "type", "publication_date", "html_url"].forEach(function (f) { p.push(["fields[]", f]); });
    return REGISTER + "?" + p.map(function (x) { return encodeURIComponent(x[0]) + "=" + encodeURIComponent(x[1]); }).join("&");
  }
  /* Drop what is never about a duty on goods and, for a wide question, titles that name none of its products. */
  function sift(docs, rules) {
    var skip = new RegExp((rules.skip || []).join("|") || "^$", "i"), keep = {}, seen = {};
    rules.queries.forEach(function (q) { if (q.keep) keep[q.id] = new RegExp(q.keep, "i"); });
    return docs.filter(function (d) {
      if (!d.title || seen[d.document_number] || skip.test(d.title) || (keep[d.query] && !keep[d.query].test(d.title))) return false;
      return (seen[d.document_number] = true);
    });
  }
  function getNotices(o) {
    var rules = o.data.notices;
    if (!rules || !rules.queries) return Promise.resolve([]);
    // Back to the last review, and at least 45 days for the list of earlier ones; a very old copy asks for a year.
    var since = [daysBefore(o.now, 45), reviewedOn(o.data.meta)].sort()[0], oldest = daysBefore(o.now, 365);
    return Promise.all(rules.queries.map(function (q) {
      return ask(o, registerUrl(q, since > oldest ? since : oldest), "json").then(function (j) {
        return ((j && j.results) || []).map(function (r) {
          return { document_number: r.document_number, title: r.title, type: r.type, publication_date: r.publication_date, url: r.html_url, query: q.id };
        });
      });
    })).then(function (lists) { return sift([].concat.apply([], lists), rules); });
  }

  /* One press of the button: both at once, and one that fails does not stop the other. */
  function check(o) {
    var out = { checked_at: o.now, latest: null, snapshot: null, docs: null, problems: [] };
    function note(what) { return function (e) { out.problems.push({ what: what, id: e.id || "bad", detail: e.message || "" }); }; }
    return Promise.all([
      getData(o).then(function (r) { out.latest = r.latest; out.snapshot = r.snapshot; }).catch(note("data")),
      getNotices(o).then(function (d) { out.docs = d; }).catch(note("notices"))
    ]).then(function () { return out; });
  }

  /* ---------------------------------------------------------------- a schedule the user opened */
  /* hts.usitc.gov cannot be read by a web page, but its export can be saved and opened here. at: when the file was saved. */
  function open(text, data, at) {
    var sched;
    try { sched = H.read(text); } catch (e) { throw fail("wrong", e.message); }
    sched.read_at = sched.read_at || at;
    var e, have = readOn(data, US);
    if (day(sched.read_at) < have) { e = fail("older"); e.file = day(sched.read_at); e.data = have; throw e; }
    var r = withSchedule(data, sched);
    r.sched = H.trim(sched, data);
    return r;
  }
  function withSchedule(data, sched) {
    var r = H.check(data, sched), s = r.snapshot, m = s.meta, src = by(s.sources, "id")[US], c = m.refresh && m.refresh.connectors;
    if (!r.lines) throw fail("empty");
    if (src) { src.retrieved = day(sched.read_at); src.notes = "Read from the official export: " + r.lines + " lines."; }
    if (c && c.us) { c.us.lines = r.lines; if (sched.release) c.us.edition = sched.release; else delete c.us.edition; }
    m.feed = m.feed || { reviewed: data.meta.snapshot_id, reviewed_on: data.meta.pulled_at };
    m.file = day(sched.read_at);
    return r;
  }

  /* ---------------------------------------------------------------- what differs between two data versions */
  var LISTS = { us_232_auto: "Section 232 car-parts list", us_232_metal: "Section 232 metals lists", us_338_ca: "list of Canadian goods with the 50% duty",
    us_fl301_ex: "exemption list of the forced-labor duty", us_br301_ex: "exemption list of the Brazil duty", us_cert: "list of parts that can be certified for US car production" };
  var STATUS = { in_force: "in force", litigation: "in force, challenged in court", suspended: "suspended", terminated: "ended", proposed: "proposed", verify: "to be verified", expired: "ended" };
  var TERMS = { status: "status", in_force: "start date", expires: "end date", parts_pref: "tariffs on parts", vehicle_roo: "rule of origin for cars", parties: "member countries", cumulation: "countries whose content counts" };
  // Two files can hold the same fields in another order: that is no difference.
  function sorted(k, v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.keys(v).sort().reduce(function (o, q) { o[q] = v[q]; return o; }, {});
  }
  function json(x) { return JSON.stringify(x === undefined ? null : x, sorted); }
  function pct(x) { return x === null || x === undefined ? "no rate" : x + "%"; }
  function and(a) { return a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : a[0] || ""; }

  function compare(a, b) {
    var out = [], T = b.countries.territories, A = by(a.hs_catalog, "code"), B = by(b.hs_catalog, "code"), china = {};
    function name(t) { var n = (T[t] && T[t].name) || t; return /^United/.test(n) ? "the " + n : n; }
    function add(group, title, text, codes) { out.push({ group: group, title: title, text: text, codes: codes || [] }); }

    // ---- extra duties
    var was = by(H.figures(a), "id"), Ma = by(a.measures.measures, "id"), Mb = by(b.measures.measures, "id");
    H.figures(b).forEach(function (f) {
      if (was[f.id] && was[f.id].rate !== f.rate) add("duty", f.title, was[f.id].rate + " → " + f.rate + " (heading " + f.heading + ")");
    });
    b.measures.measures.forEach(function (m) {
      var o = Ma[m.id];
      if (!o) { add("duty", m.label, "New in the data" + (m.effective ? ", from " + m.effective : "") + "."); return; }
      if (o.status !== m.status) add("duty", m.label, "Now " + (STATUS[m.status] || m.status) + ", before " + (STATUS[o.status] || o.status) + ".");
      if (json(o.expires) !== json(m.expires)) add("duty", m.label, m.expires ? "Now runs until " + m.expires + "." : "No longer has an end date.");
      if (m.headings) return;
      if (typeof m.rate === "number" && typeof o.rate === "number" && m.rate !== o.rate) add("duty", m.label, pct(o.rate) + " → " + pct(m.rate));
      else if (["by_origin", "oem_rates", "year_rates", "rate"].some(function (k) { return json(o[k]) !== json(m[k]); })) add("duty", m.label, "Its rates changed.");
    });
    a.measures.measures.forEach(function (m) { if (!Mb[m.id]) add("duty", m.label, "No longer in the data."); });

    // ---- tariff codes
    var moved = {}, knew = {};
    (a.hs_code_changes || []).forEach(function (c) { knew[c.old + c.new] = 1; });
    (b.hs_code_changes || []).forEach(function (c) {
      if (knew[c.old + c.new] || !A[c.old] || !B[c.new]) return;
      moved[c.old] = moved[c.new] = 1;
      add("code", c.old + " → " + c.new, B[c.new].desc + (c.reason ? ". " + c.reason : ""), [c.old, c.new]);
    });
    b.hs_catalog.forEach(function (n) {
      var o = A[n.code], sets = {}, k;
      if (!o) { if (!moved[n.code]) add("code", n.code + " " + n.desc, "New in the data.", [n.code]); return; }
      Object.keys(Object.assign({}, o.rates, n.rates)).forEach(function (t) {
        var x = o.rates[t], y = n.rates[t];
        if (json(x) === json(y)) return;
        k = pct(x) + " → " + pct(y);
        (sets[k] = sets[k] || []).push(name(t));
      });
      for (k in sets) add("rate", n.code + " " + n.desc, "Normal rate in " + and(sets[k]) + ": " + k, [n.code]);
      if (json(o.us_301) !== json(n.us_301)) { k = pct(o.us_301) + " → " + pct(n.us_301); (china[k] = china[k] || []).push(n.code); }
      for (k in LISTS) if ((o[k] || "") !== (n[k] || "") && !(o[k] === "N" && !n[k]) && !(n[k] === "N" && !o[k]))
        add("list", n.code + " " + n.desc, (!n[k] || n[k] === "N" ? "No longer on the " : o[k] && o[k] !== "N" ? "Another class on the " : "Now on the ") + LISTS[k] + ".", [n.code]);
    });
    a.hs_catalog.forEach(function (o) { if (!B[o.code] && !moved[o.code]) add("code", o.code + " " + o.desc, "No longer in the data.", [o.code]); });
    Object.keys(china).forEach(function (k) { add("duty", "China Section 301 duty on " + china[k].length + (china[k].length > 1 ? " tariff codes" : " tariff code"), k + ": " + china[k].join(", "), china[k]); });

    // ---- cars, agreements, warnings and dates
    Object.keys(b.vehicle_rates.rates).forEach(function (t) {
      var o = a.vehicle_rates.rates[t], n = b.vehicle_rates.rates[t], moves = [];
      if (!o) return;
      [["passenger", "cars"], ["light_truck", "pickups"]].forEach(function (c) { if (o[c[0]] !== n[c[0]]) moves.push(c[1] + " " + pct(o[c[0]]) + " → " + pct(n[c[0]])); });
      if (moves.length) add("car", "Normal duty on finished vehicles in " + name(t), and(moves));
    });
    var Ga = by(a.agreements.agreements, "id"), Gb = by(b.agreements.agreements, "id");
    b.agreements.agreements.forEach(function (g) {
      if (!Ga[g.id]) { add("agreement", g.name, "New in the data."); return; }
      var ch = Object.keys(TERMS).filter(function (k) { return json(Ga[g.id][k]) !== json(g[k]); });
      if (ch.length) add("agreement", g.name, "Changed: " + and(ch.map(function (k) { return TERMS[k]; })) + ".");
    });
    a.agreements.agreements.forEach(function (g) { if (!Gb[g.id]) add("agreement", g.name, "No longer in the data."); });
    var Fa = by(a.programs_flags.flags, "id"), Da = {};
    b.programs_flags.flags.forEach(function (f) { if (!Fa[f.id]) add("warning", f.title, f.detail); });
    a.programs_flags.timeline.forEach(function (t) { Da[t.date + t.event] = 1; });
    b.programs_flags.timeline.forEach(function (t) { if (!Da[t.date + t.event]) add("date", t.event, t.date); });
    return out;
  }

  /* The user's own parts in both versions: a and b are what sourcing.analyse returns for the same program. */
  function impact(a, b) {
    var old = by(a.lines, "id"), cars = by(a.markets, "code");
    function moved(x, y) { return typeof x === "number" && typeof y === "number" && Math.abs(x - y) > 1e-6; }
    return {
      from: a.overall.rate, to: b.overall.rate,
      lines: b.lines.filter(function (l) { return old[l.id] && moved(old[l.id].rate, l.rate); }).map(function (l) {
        return { id: l.id, name: l.name, code: l.code.code, origin: l.originName, from: old[l.id].rate, to: l.rate };
      }).sort(function (x, y) { return Math.abs(y.to - y.from) - Math.abs(x.to - x.from); }),
      cars: (b.markets || []).filter(function (m) { return cars[m.code] && moved(cars[m.code].rate, m.rate); }).map(function (m) {
        return { code: m.code, name: m.name, from: cars[m.code].rate, to: m.rate };
      })
    };
  }

  /* ---------------------------------------------------------------- notices */
  function kind(d) {
    var t = d.title;
    if (/^presidential/i.test(d.type || "")) return "Order";
    if (/proposed/i.test(t) || d.type === "Proposed Rule") return "Proposal";
    if (/preliminary/i.test(t)) return "Preliminary";
    if (/request for (public )?comment|initiation|institution/i.test(t)) return /investigation/i.test(t) ? "Investigation" : "Proposal";
    if (d.type === "Rule" || /\b(final|order|orders|determination|amend\w*|implement\w*|modif\w*|corrections?|clarifications?)\b/i.test(t)) return "Decision";
    return "Notice";
  }
  /* Newest first. Notices of one day that differ only by the country are one entry (more: the others). codes: the tariff
     codes in use that the text names, known from the daily reading. cited: the data already rests on it. */
  function notices(docs, data) {
    var known = {}, cited = {}, groups = {}, out = [], since = reviewedOn(data.meta);
    (((data.meta.refresh || {}).federal_register) || []).forEach(function (d) { known[d.document_number] = d.catalog_hits || []; });
    data.sources.forEach(function (s) { var m = /federalregister\.gov\/documents\/\d{4}\/\d\d\/\d\d\/([\w-]+)/.exec(s.url || ""); if (m) cited[m[1]] = s.id; });
    docs.forEach(function (d) {
      var key = d.publication_date + d.title.slice(0, 90), g = groups[key], one = { title: d.title, url: d.url, number: d.document_number };
      if (!g || g.title.length < 90) {
        g = groups[key] = { title: d.title, url: d.url, number: d.document_number, date: d.publication_date, kind: kind(d), query: d.query, codes: [], cited: "", more: [] };
        out.push(g);
      } else g.more.push(one);
      (known[d.document_number] || []).forEach(function (c) { if (g.codes.indexOf(c) < 0) g.codes.push(c); });
      g.cited = g.cited || cited[d.document_number] || "";
    });
    out.forEach(function (g) { g.fresh = g.date > since && !g.cited; });
    return out.sort(function (x, y) { return y.date < x.date ? -1 : y.date > x.date ? 1 : (y.codes.length > 0) - (x.codes.length > 0) || (x.query === "duties" ? 0 : 1) - (y.query === "duties" ? 0 : 1); });
  }

  /* ---------------------------------------------------------------- storage */
  /* store: { get, set, del } as in util.js. Returns false when the browser does not keep it: then it lasts until the page closes. */
  function keep(store, rec) { return store.set(KEY, rec) !== false; }
  function drop(store) { store.del(KEY); }
  /* The stored data, unless the app itself now comes with data that was built later or is laid out differently. */
  function kept(store, own) {
    var k = store.get(KEY), m = k && k.snapshot && k.snapshot.meta;
    if (!m) return null;
    if (m.schema_version !== own.meta.schema_version || m.edition !== own.meta.edition || !(k.saved_at > own.meta.built_at)) { drop(store); return null; }
    return k;
  }

  return { check: check, compare: compare, impact: impact, notices: notices, sift: sift, open: open, withSchedule: withSchedule, keep: keep, kept: kept, drop: drop,
    reviewedOn: reviewedOn, readOn: readOn, registerUrl: registerUrl };
});

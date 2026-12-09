/* BuildLens report viewer. Runs offline from a single HTML file.
   All data values are inserted as text (never as HTML). */
(function () {
  'use strict';
  var DATA = JSON.parse(document.getElementById('buildlens-data').textContent);
  var C = DATA.comparison;
  var B = DATA.bisect;
  var app = document.getElementById('app');

  // ---------- helpers ----------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') el.setAttribute('style', v);
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  function ms(x) {
    if (x === null || x === undefined || isNaN(x)) return 'n/a';
    var a = Math.abs(x);
    return a >= 10000 ? (x / 1000).toFixed(2) + ' s' : a >= 100 ? Math.round(x) + ' ms' : (Math.round(x * 10) / 10) + ' ms';
  }
  function signed(x) {
    if (x === null || x === undefined || isNaN(x)) return 'n/a';
    return (x >= 0 ? '+' : '−') + ms(Math.abs(x));
  }
  function pct(x) { return x === null || x === undefined || isNaN(x) ? '' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1) + '%'; }
  function cls(v) { return v === 'regression' ? 'up' : v === 'improvement' ? 'down' : 'muted'; }
  function short(name) { var s = String(name).split('!').pop(); return s.length > 70 ? '…' + s.slice(-69) : s; }
  var VERDICT = { regression: 'Regression', improvement: 'Improvement', 'no-material-change': 'No material change', inconclusive: 'Inconclusive', 'insufficient-data': 'Insufficient data' };
  var css = getComputedStyle(document.documentElement);
  function col(n) { return css.getPropertyValue(n).trim(); }

  var total = C.metrics.filter(function (m) { return m.primary; })[0];

  // ---------- module status ----------
  var addedSet = new Set();
  (C.graph && C.graph.groups || []).forEach(function (g) { g.modules.forEach(function (m) { addedSet.add(m); }); });
  var changedMap = new Map();
  (C.modules.changed || []).forEach(function (m) { changedMap.set(m.name, m); });
  var removedSet = new Set(C.graph ? C.graph.removedNames || [] : []);
  function statusOf(name) {
    if (addedSet.has(name)) return 'new';
    if (removedSet.has(name)) return 'removed';
    var c = changedMap.get(name);
    if (c) return c.verdict === 'regression' ? 'slower' : 'faster';
    return '';
  }

  // ---------- header ----------
  function sideLine(side, which) {
    var r = side.rev || {};
    return [
      h('span', { class: 'k' }, h('span', { class: 'dot ' + which }), which),
      h('span', null, h('code', null, side.label), r.subject ? ' ' + r.subject : '', r.dirty ? ' (uncommitted changes)' : ''),
    ];
  }
  app.appendChild(h('div', { class: 'wrap' },
    h('header', { class: 'top' },
      h('div', null,
        h('div', { class: 'brand' }, 'BuildLens · ' + (C.adapter || 'webpack') + ' · ' + C.kind + ' builds'),
        h('h1', null, (C.findings[0] && C.findings[0].title) || 'Build comparison'),
        h('div', { class: 'sides' }, sideLine(C.base, 'base'), sideLine(C.head, 'head'))
      ),
      h('div', { class: 'verdict ' + total.verdict }, VERDICT[total.verdict] || total.verdict)
    ),
    kpis(),
    tabs()
  ));

  function kpis() {
    var b = C.base.counts || {}, hh = C.head.counts || {};
    var mem = C.metrics.filter(function (m) { return m.key === 'resource.maxRssMb'; })[0];
    var cpu = C.metrics.filter(function (m) { return m.key === 'resource.userCpuMs'; })[0];
    var items = [
      ['Median build (wall)', ms(total.head.median), total.base.n ? 'was ' + ms(total.base.median) + ' · ' + signed(total.delta) + ' ' + pct(total.relPct) : '', total.verdict],
      ['95% interval of change', total.ci ? signed(total.ci.low) + ' … ' + signed(total.ci.high) : 'n/a', total.p !== undefined ? 'p = ' + total.p.toFixed(3) + ' · ' + total.base.n + ' + ' + total.head.n + ' runs' : '', ''],
      ['Modules', String(hh.modules || 0), 'was ' + (b.modules || 0) + (C.graph ? ' · +' + C.graph.added + ' / −' + C.graph.removed : ''), ''],
      ['User CPU', cpu && cpu.head.n ? ms(cpu.head.median) : 'n/a', cpu && cpu.base.n ? 'was ' + ms(cpu.base.median) : '', cpu ? cpu.verdict : ''],
      ['Peak memory', mem && mem.head.n ? mem.head.median.toFixed(0) + ' MB' : 'n/a', mem && mem.base.n ? 'was ' + mem.base.median.toFixed(0) + ' MB' : '', mem ? mem.verdict : ''],
    ];
    return h('div', { class: 'kpis' }, items.map(function (it) {
      return h('div', { class: 'kpi' }, h('div', { class: 'label' }, it[0]), h('div', { class: 'val ' + cls(it[3]) }, it[1]), h('div', { class: 'sub' }, it[2]));
    }));
  }

  // ---------- tabs ----------
  function tabs() {
    var defs = [
      ['findings', 'Findings', viewFindings],
      ['timeline', 'Trace timeline', viewTimeline],
      ['metrics', 'Metrics & phases', viewMetrics],
      ['modules', 'Modules', viewModules],
      ['graph', 'Dependency changes', viewGraph],
      ['cache', 'Cache', viewCache],
      ['setup', 'Conditions', viewSetup],
    ];
    if (B) defs.splice(1, 0, ['bisect', 'Bisection', viewBisect]);
    var bar = h('div', { class: 'tabs', role: 'tablist' });
    var host = h('div');
    var built = {};
    function show(id) {
      Array.prototype.forEach.call(bar.children, function (b) { b.setAttribute('aria-selected', b.dataset.id === id ? 'true' : 'false'); });
      Object.keys(built).forEach(function (k) { built[k].hidden = k !== id; });
      if (!built[id]) {
        var d = defs.filter(function (x) { return x[0] === id; })[0];
        built[id] = h('section', { role: 'tabpanel' }, d[2]());
        host.appendChild(built[id]);
      }
      if (history.replaceState) history.replaceState(null, '', '#' + id);
      window.dispatchEvent(new Event('bl-show'));
    }
    defs.forEach(function (d) {
      var b = h('button', { role: 'tab', 'aria-selected': 'false', onclick: function () { show(d[0]); } }, d[1]);
      b.dataset.id = d[0];
      bar.appendChild(b);
    });
    var initial = (location.hash || '').slice(1);
    setTimeout(function () { show(defs.some(function (d) { return d[0] === initial; }) ? initial : 'findings'); }, 0);
    window.__blShow = show;
    return h('div', null, bar, host);
  }

  // ---------- findings ----------
  function findingEl(f) {
    var kind = f.kind === 'hypothesis' ? h('span', { class: 'badge hyp' }, 'hypothesis') : f.severity === 'suggestion' ? h('span', { class: 'badge' }, 'suggestion') : h('span', { class: 'badge meas' }, 'measured');
    return h('div', { class: 'finding ' + (f.severity || '') },
      h('div', { class: 't' }, f.title, kind, f.confidence ? h('span', { class: 'badge' }, f.confidence + ' confidence') : null),
      f.summary ? h('div', null, f.summary) : null,
      (f.evidence || []).length ? h('ul', null, f.evidence.map(function (e) { return h('li', null, e.text); })) : null,
      (f.files || []).length ? h('div', { class: 'files' }, 'Files: ', f.files.map(function (x, i) {
        return [i ? ', ' : '', h('code', null, x.path + (x.line ? ':' + x.line : '')), x.changed ? h('span', { class: 'muted' }, ' (' + x.changed + ' in diff)') : null];
      })) : null,
      f.modules && f.modules.length ? h('details', { class: 'small' }, h('summary', null, f.modules.length + ' module(s)'), h('div', { class: 'mono muted' }, f.modules.slice(0, 50).join('\n'))) : null,
      f.suggestion ? h('div', { class: 'sugg' }, h('strong', null, 'Suggestion: '), f.suggestion.text, f.suggestion.evidence ? h('div', { class: 'muted small' }, 'Evidence: ' + f.suggestion.evidence) : null) : null
    );
  }
  function viewFindings() {
    var main = C.findings.filter(function (f) { return f.id !== 'total'; });
    var head = C.findings[0];
    var notes = [].concat(C.base.notes || [], C.head.notes || [], C.envWarnings || []);
    var fails = [].concat((C.base.failures || []).map(function (f) { return C.base.label + ' run ' + f.index + ': ' + f.kind; }), (C.head.failures || []).map(function (f) { return C.head.label + ' run ' + f.index + ': ' + f.kind; }));
    return [
      h('div', { class: 'panel' },
        h('h2', null, head.title),
        h('div', null, head.summary),
        (head.evidence || []).map(function (e) { return h('div', { class: 'note' }, e.text); }),
        h('div', { class: 'small muted', style: 'margin-top:8px' }, '"Measured" findings use only numbers observed in these builds. "Hypothesis" findings link a measured change to a likely cause BuildLens did not isolate.')
      ),
      main.length ? main.map(findingEl) : h('div', { class: 'panel muted' }, 'No component of the build changed beyond its threshold.'),
      notes.length || fails.length ? h('div', { class: 'panel' }, h('h2', null, 'Measurement notes'), Array.from(new Set(notes)).concat(fails).map(function (n) { return h('div', { class: 'note' }, n); })) : null,
    ];
  }

  // ---------- timeline (trace viewer) ----------
  function viewTimeline() {
    var tl = { base: C.timelines.base, head: C.timelines.head };
    if (!tl.base && !tl.head) return h('div', { class: 'panel muted' }, 'No timeline data (imported stats have no timestamps).');
    var wrap = h('div', { class: 'panel' });
    var filter = h('select', null, h('option', { value: 'all' }, 'All modules'), h('option', { value: 'changed' }, 'Only new / slower'));
    var search = h('input', { type: 'search', placeholder: 'Highlight modules matching…', 'aria-label': 'Highlight modules' });
    var reset = h('button', null, 'Reset zoom');
    wrap.appendChild(h('h2', null, 'Trace timeline (representative run of each side)'));
    wrap.appendChild(h('div', { class: 'small muted', style: 'margin-bottom:8px' }, 'The run closest to each side\'s median. Bars are phases (compiler hooks) and module builds (buildModule → succeedModule), laid out in lanes because webpack builds modules concurrently. Scroll to zoom, drag to pan, click a module for details. Shared time axis from the start of the worker process.'));
    wrap.appendChild(h('div', { class: 'toolbar' }, search, filter, reset));
    var box = h('div', { class: 'timeline' });
    var canvas = h('canvas', { role: 'img', 'aria-label': 'Build timeline for base and head' });
    box.appendChild(canvas);
    wrap.appendChild(box);
    wrap.appendChild(h('div', { class: 'legend' },
      h('span', { style: '--c:' + col('--base') }, 'base phase'),
      h('span', { style: '--c:' + col('--head') }, 'head phase'),
      h('span', { style: '--c:' + col('--mod') }, 'module'),
      h('span', { style: '--c:' + col('--new') }, 'new module'),
      h('span', { style: '--c:' + col('--bad') }, 'slower module'),
      h('span', { style: '--c:' + col('--accent') }, 'search match')));
    var detail = h('div', { class: 'detail muted' }, 'Hover a bar for its name and duration.');
    wrap.appendChild(detail);
    var tip = h('div', { class: 'tip' });
    document.body.appendChild(tip);

    var PH = ['load webpack', 'load config', 'create compiler', 'compile', 'persist cache', 'make', 'finish-modules', 'seal', 'optimize-dependencies', 'optimize', 'ids', 'code-generation', 'hash', 'process-assets', 'emit'];
    function layout(t) {
      if (!t) return null;
      var extra = [];
      var ip = t.inProcess;
      if (ip) {
        var a = ip.startupMs, b2 = a + ip.configMs, c2 = b2 + ip.compilerCreateMs, d2 = c2 + ip.buildMs;
        extra = [{ name: 'load webpack', start: 0, end: a }, { name: 'load config', start: a, end: b2 }, { name: 'create compiler', start: b2, end: c2 }, { name: 'persist cache', start: d2, end: ip.totalMs }];
      }
      var spans = extra.concat(t.spans || []).filter(function (s) { return s.end > s.start; }).sort(function (a, b) { return PH.indexOf(a.name) - PH.indexOf(b.name); });
      var mods = (t.modules || []).slice().sort(function (a, b) { return a.start - b.start; });
      var lanes = [];
      mods.forEach(function (m) {
        var l = -1;
        for (var i = 0; i < lanes.length; i++) if (lanes[i] <= m.start) { l = i; break; }
        if (l === -1) { l = lanes.length; lanes.push(0); }
        lanes[l] = m.end;
        m.lane = l;
      });
      // phase rows: nested phases go on their own rows
      var rows = [];
      spans.forEach(function (s) {
        var r = -1;
        for (var i = 0; i < rows.length; i++) if (rows[i] <= s.start + 0.01) { r = i; break; }
        if (r === -1) { r = rows.length; rows.push(0); }
        rows[r] = s.end;
        s.row = r;
      });
      return { spans: spans, mods: mods, lanes: Math.max(1, lanes.length), rows: Math.max(1, rows.length), total: t.wallMs, inProcess: t.inProcess };
    }
    var L = { base: layout(tl.base), head: layout(tl.head) };
    var maxT = 0;
    ['base', 'head'].forEach(function (k) {
      if (!L[k]) return;
      L[k].spans.forEach(function (s) { maxT = Math.max(maxT, s.end); });
      L[k].mods.forEach(function (m) { maxT = Math.max(maxT, m.end); });
      if (L[k].inProcess) maxT = Math.max(maxT, L[k].inProcess.totalMs || 0);
    });
    maxT = maxT || 1;
    var view = { t0: 0, t1: maxT * 1.02 };
    var ROW = 16, LANE = 7, GAP = 26, AXIS = 22, LEFT = 0;
    var hits = [];
    var selected = null;
    function heightFor(l) { return l ? 18 + l.rows * ROW + 6 + Math.min(l.lanes, 60) * LANE + 8 : 0; }
    function draw() {
      var w = box.clientWidth || 900;
      var hgt = AXIS + heightFor(L.base) + GAP + heightFor(L.head) + 6;
      var dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(hgt * dpr);
      canvas.style.height = hgt + 'px';
      var g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hgt);
      hits = [];
      var sx = function (t) { return LEFT + ((t - view.t0) / (view.t1 - view.t0)) * (w - LEFT); };
      // axis
      g.fillStyle = col('--muted');
      g.font = '11px ' + col('--sans');
      g.strokeStyle = col('--line');
      var span = view.t1 - view.t0;
      var step = Math.pow(10, Math.floor(Math.log10(span / 6)));
      if (span / step > 12) step *= 5; else if (span / step > 6) step *= 2;
      for (var t = Math.ceil(view.t0 / step) * step; t <= view.t1; t += step) {
        var x = sx(t);
        g.beginPath(); g.moveTo(x, AXIS - 4); g.lineTo(x, hgt); g.stroke();
        g.fillText(ms(t), x + 3, 12);
      }
      var q = (search.value || '').toLowerCase();
      var y = AXIS;
      ['base', 'head'].forEach(function (k) {
        var l = L[k];
        if (!l) return;
        g.fillStyle = col('--ink');
        g.font = '600 12px ' + col('--sans');
        g.fillText(k + ' · ' + (k === 'base' ? C.base.label : C.head.label) + ' · ' + ms(l.total) + ' wall', 4, y + 12);
        y += 18;
        l.spans.forEach(function (s) {
          var x0 = sx(s.start), x1 = sx(s.end);
          if (x1 < 0 || x0 > w) return;
          var yy = y + s.row * ROW;
          g.fillStyle = col(k === 'base' ? '--base' : '--head');
          g.globalAlpha = 0.85;
          g.fillRect(x0, yy, Math.max(1, x1 - x0), ROW - 3);
          g.globalAlpha = 1;
          if (x1 - x0 > 40) {
            g.fillStyle = '#fff';
            g.font = '11px ' + col('--sans');
            g.save(); g.beginPath(); g.rect(x0, yy, x1 - x0, ROW); g.clip();
            g.fillText(s.name + ' ' + ms(s.end - s.start), x0 + 4, yy + 10);
            g.restore();
          }
          hits.push({ x0: x0, x1: x1, y0: yy, y1: yy + ROW - 3, kind: 'phase', side: k, item: s });
        });
        y += l.rows * ROW + 6;
        var only = filter.value === 'changed';
        l.mods.forEach(function (m) {
          if (m.lane >= 60) return;
          var st = statusOf(m.name);
          if (only && st !== 'new' && st !== 'slower') return;
          var x0 = sx(m.start), x1 = sx(m.end);
          if (x1 < 0 || x0 > w) return;
          var yy = y + m.lane * LANE;
          var match = q && m.name.toLowerCase().indexOf(q) !== -1;
          g.fillStyle = match ? col('--accent') : st === 'new' ? col('--new') : st === 'slower' ? col('--bad') : col('--mod');
          if (selected && selected.name === m.name) g.fillStyle = col('--ink');
          g.fillRect(x0, yy, Math.max(1, x1 - x0 - 0.5), LANE - 1.5);
          hits.push({ x0: x0, x1: Math.max(x0 + 2, x1), y0: yy, y1: yy + LANE - 1.5, kind: 'module', side: k, item: m });
        });
        y += Math.min(l.lanes, 60) * LANE + 8;
        if (l.lanes > 60) { g.fillStyle = col('--muted'); g.fillText('(' + (l.lanes - 60) + ' more concurrent lanes not drawn)', 4, y - 2); }
        y += GAP;
      });
    }
    function hit(ev) {
      var r = canvas.getBoundingClientRect();
      var x = ev.clientX - r.left, y = ev.clientY - r.top;
      for (var i = hits.length - 1; i >= 0; i--) {
        var o = hits[i];
        if (x >= o.x0 - 1 && x <= o.x1 + 1 && y >= o.y0 && y <= o.y1) return o;
      }
      return null;
    }
    canvas.addEventListener('mousemove', function (ev) {
      if (drag) return;
      var o = hit(ev);
      if (!o) { tip.style.display = 'none'; return; }
      tip.textContent = '';
      var it = o.item;
      tip.appendChild(h('div', { class: 'mono' }, it.name));
      tip.appendChild(h('div', null, o.side + ' · ' + ms(it.end - it.start) + ' (' + ms(it.start) + ' → ' + ms(it.end) + ')' + (o.kind === 'module' && statusOf(it.name) ? ' · ' + statusOf(it.name) : '')));
      tip.style.display = 'block';
      tip.style.left = Math.min(window.innerWidth - 470, ev.clientX + 14) + 'px';
      tip.style.top = ev.clientY + 14 + 'px';
    });
    canvas.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
    var drag = null;
    canvas.addEventListener('mousedown', function (ev) { drag = { x: ev.clientX, t0: view.t0, t1: view.t1, moved: false }; });
    window.addEventListener('mouseup', function (ev) {
      if (drag && !drag.moved) {
        var o = hit(ev);
        if (o && o.kind === 'module') { selected = o.item; showDetail(o.item.name); draw(); }
      }
      drag = null;
    });
    window.addEventListener('mousemove', function (ev) {
      if (!drag) return;
      var dx = ev.clientX - drag.x;
      if (Math.abs(dx) > 3) drag.moved = true;
      var dt = (dx / (box.clientWidth || 900)) * (drag.t1 - drag.t0);
      view.t0 = drag.t0 - dt; view.t1 = drag.t1 - dt;
      draw();
    });
    canvas.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var r = canvas.getBoundingClientRect();
      var f = (ev.clientX - r.left) / r.width;
      var at = view.t0 + f * (view.t1 - view.t0);
      var k = ev.deltaY > 0 ? 1.2 : 1 / 1.2;
      var span = Math.max(0.5, (view.t1 - view.t0) * k);
      view.t0 = at - f * span; view.t1 = view.t0 + span;
      draw();
    }, { passive: false });
    reset.addEventListener('click', function () { view.t0 = 0; view.t1 = maxT * 1.02; draw(); });
    search.addEventListener('input', draw);
    filter.addEventListener('change', draw);
    window.addEventListener('resize', draw);
    window.addEventListener('bl-show', function () { setTimeout(draw, 0); });
    function showDetail(name) {
      detail.textContent = '';
      detail.className = 'detail';
      detail.appendChild(moduleDetail(name));
    }
    setTimeout(draw, 0);
    return wrap;
  }

  // ---------- module detail (shared) ----------
  var baseMods = new Map((C.modules.base || []).map(function (m) { return [m.name, m]; }));
  var headMods = new Map((C.modules.head || []).map(function (m) { return [m.name, m]; }));
  function pathTo(graph, target) {
    if (!graph) return null;
    var adj = new Map();
    graph.edges.forEach(function (e) { if (!adj.has(e[0])) adj.set(e[0], []); adj.get(e[0]).push(e[1]); });
    var prev = new Map(), q = graph.entries.slice(), seen = new Set(q);
    while (q.length) {
      var cur = q.shift();
      if (cur === target) { var p = [cur]; while (prev.has(cur)) { cur = prev.get(cur); p.unshift(cur); } return p; }
      (adj.get(cur) || []).forEach(function (n) { if (!seen.has(n)) { seen.add(n); prev.set(n, cur); q.push(n); } });
    }
    return null;
  }
  function moduleDetail(name) {
    var b = baseMods.get(name), hd = headMods.get(name);
    var p = pathTo(C.graphs && C.graphs.head, name) || pathTo(C.graphs && C.graphs.base, name);
    var st = statusOf(name);
    return h('div', null,
      h('div', null, h('strong', { class: 'mono' }, name), st ? h('span', { class: 'tag ' + st, style: 'margin-left:6px' }, st) : null),
      h('div', null, 'Median build interval: base ', b ? ms(b.totalMedian) : '—', ' · head ', hd ? ms(hd.totalMedian) : '—',
        ' · concurrency-adjusted ', hd ? ms(hd.attributedMedian) : '—', ' · webpack profile building ', hd ? ms(hd.buildingMedian) : '—', ', resolving ', hd ? ms(hd.resolvingMedian) : '—'),
      hd ? h('div', { class: 'muted small' }, 'Built in ' + hd.builtRuns + '/' + hd.n + ' head runs; restored from persistent cache in ' + hd.cachedRuns + '.') : null,
      p ? h('div', { class: 'pathchain' }, p.map(function (x, i) { return [i ? h('i', null, '→') : null, h('span', null, short(x))]; })) : null
    );
  }

  // ---------- metrics ----------
  function strip(m) {
    var bv = (m.base && m.base.values) || [], hv = (m.head && m.head.values) || [];
    var all = bv.concat(hv);
    if (!all.length) return null;
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    var pad = (hi - lo) * 0.08 || 1;
    lo -= pad; hi += pad;
    var W = 220, H = 30;
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('class', 'strip');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'base samples ' + bv.map(Math.round).join(', ') + '; head samples ' + hv.map(Math.round).join(', '));
    function dot(v, y, c) {
      var e = document.createElementNS(ns, 'circle');
      e.setAttribute('cx', ((v - lo) / (hi - lo)) * (W - 8) + 4); e.setAttribute('cy', y); e.setAttribute('r', 3.2);
      e.setAttribute('fill', c); e.setAttribute('fill-opacity', '0.75');
      var t = document.createElementNS(ns, 'title'); t.textContent = ms(v); e.appendChild(t);
      svg.appendChild(e);
    }
    function med(v, y, c) {
      if (v === undefined || v === null) return;
      var e = document.createElementNS(ns, 'line');
      var x = ((v - lo) / (hi - lo)) * (W - 8) + 4;
      e.setAttribute('x1', x); e.setAttribute('x2', x); e.setAttribute('y1', y - 6); e.setAttribute('y2', y + 6);
      e.setAttribute('stroke', c); e.setAttribute('stroke-width', '2');
      svg.appendChild(e);
    }
    bv.forEach(function (v) { dot(v, 9, col('--base')); });
    hv.forEach(function (v) { dot(v, 22, col('--head')); });
    med(m.base && m.base.median, 9, col('--base'));
    med(m.head && m.head.median, 22, col('--head'));
    return svg;
  }
  function metricRow(m, unit) {
    var f = unit === 'MB' ? function (x) { return x === undefined ? 'n/a' : x.toFixed(0) + ' MB'; } : ms;
    var d = unit === 'MB' ? (m.delta >= 0 ? '+' : '−') + Math.abs(m.delta || 0).toFixed(0) + ' MB' : signed(m.delta);
    return h('tr', null,
      h('td', null, m.label || m.key),
      h('td', { class: 'num' }, f(m.base && m.base.median), h('div', { class: 'muted small' }, '±' + (((m.base && m.base.rcv) || 0) * 100).toFixed(1) + '%')),
      h('td', { class: 'num' }, f(m.head && m.head.median), h('div', { class: 'muted small' }, '±' + (((m.head && m.head.rcv) || 0) * 100).toFixed(1) + '%')),
      h('td', { class: 'num ' + cls(m.verdict) }, d, h('div', { class: 'small' }, pct(m.relPct))),
      h('td', { class: 'num muted' }, m.ci ? (unit === 'MB' ? m.ci.low.toFixed(0) + ' … ' + m.ci.high.toFixed(0) : signed(m.ci.low) + ' … ' + signed(m.ci.high)) : ''),
      h('td', { class: 'num muted' }, m.p !== undefined ? m.p.toFixed(3) : ''),
      h('td', null, h('span', { class: cls(m.verdict) }, VERDICT[m.verdict] || m.verdict)),
      h('td', null, strip(m))
    );
  }
  function metricTable(rows, unitOf) {
    return h('table', null,
      h('thead', null, h('tr', null, ['Metric', 'Base', 'Head', 'Change', '95% interval', 'p', 'Verdict', 'Samples'].map(function (x, i) { return h('th', { class: i >= 1 && i <= 5 ? 'num' : null }, x); }))),
      h('tbody', null, rows.map(function (m) { return metricRow(m, unitOf(m)); })));
  }
  function viewMetrics() {
    var stages = C.assetStages.filter(function (s) { return (s.base.median || 0) + (s.head.median || 0) >= 1; });
    return [
      h('div', { class: 'panel' }, h('h2', null, 'Build metrics'), h('div', { class: 'small muted', style: 'margin-bottom:8px' }, 'Median with robust spread (1.4826 × MAD / median). Interval: percentile bootstrap of the change in medians. p: Mann–Whitney U test (exact permutation for small samples). Dots are individual builds (base above, head below); bars mark medians.'),
        metricTable(C.metrics.filter(function (m) { return m.base && m.base.n; }), function (m) { return m.unit; })),
      h('div', { class: 'panel' }, h('h2', null, 'Compiler phases'), h('div', { class: 'small muted', style: 'margin-bottom:8px' }, 'Measured between webpack hook timestamps. "seal" contains optimize, ids, code-generation, hash and process-assets, so rows overlap.'),
        metricTable(C.phases.filter(function (p) { return (p.base.median || 0) + (p.head.median || 0) >= 0.5; }), function () { return 'ms'; })),
      stages.length ? h('div', { class: 'panel' }, h('h2', null, 'processAssets stages'), h('div', { class: 'small muted', style: 'margin-bottom:8px' }, 'Time between stage boundaries, i.e. work by plugins tapped at that stage (optimize-size = minifiers, dev-tooling = source maps).'),
        metricTable(stages, function () { return 'ms'; })) : null,
      pluginPanel(),
    ];
  }
  function pluginPanel() {
    var pb = C.pluginTimings && C.pluginTimings.base, ph = C.pluginTimings && C.pluginTimings.head;
    if (!pb && !ph) return h('div', { class: 'panel small muted' }, 'Per-plugin timings were not collected. Run with --plugin-trace to add an unmeasured ProfilingPlugin build per side.');
    var names = new Map();
    ((pb && pb.plugins) || []).forEach(function (p) { names.set(p.name, { b: p.ms }); });
    ((ph && ph.plugins) || []).forEach(function (p) { var x = names.get(p.name) || {}; x.h = p.ms; names.set(p.name, x); });
    var rows = Array.from(names.entries()).sort(function (a, b) { return ((b[1].h || 0) + (b[1].b || 0)) - ((a[1].h || 0) + (a[1].b || 0)); }).slice(0, 25);
    return h('div', { class: 'panel' }, h('h2', null, 'Plugin hook time (single ProfilingPlugin run per side)'),
      h('div', { class: 'small muted', style: 'margin-bottom:8px' }, 'Wall time during which each plugin had a hook call open (union of its intervals) in one profiled build. Plugins overlap each other and profiling adds overhead, so use these to rank plugins, not to add up.'),
      h('table', null, h('thead', null, h('tr', null, h('th', null, 'Plugin'), h('th', { class: 'num' }, 'Base'), h('th', { class: 'num' }, 'Head'), h('th', { class: 'num' }, 'Change'))),
        h('tbody', null, rows.map(function (r) {
          var d = (r[1].h || 0) - (r[1].b || 0);
          return h('tr', null, h('td', { class: 'mono' }, r[0]), h('td', { class: 'num' }, r[1].b !== undefined ? ms(r[1].b) : '—'), h('td', { class: 'num' }, r[1].h !== undefined ? ms(r[1].h) : '—'), h('td', { class: 'num' }, signed(d)));
        }))));
  }

  // ---------- modules table ----------
  function viewModules() {
    var names = new Set();
    baseMods.forEach(function (_, k) { names.add(k); });
    headMods.forEach(function (_, k) { names.add(k); });
    var rows = Array.from(names).map(function (n) {
      var b = baseMods.get(n), hd = headMods.get(n);
      var bt = b ? b.totalMedian : null, ht = hd ? hd.totalMedian : null;
      return { name: n, base: bt, head: ht, delta: (ht || 0) - (bt || 0), status: statusOf(n), building: hd ? hd.attributedMedian : null };
    });
    var sortKey = 'delta', dir = -1, q = '', only = 'all', limit = 300;
    var tbody = h('tbody');
    var count = h('span', { class: 'muted small' });
    var detail = h('div', { class: 'detail' });
    function render() {
      var list = rows.filter(function (r) {
        if (q && r.name.toLowerCase().indexOf(q) === -1) return false;
        if (only === 'changed') return r.status === 'new' || r.status === 'slower' || r.status === 'faster' || r.status === 'removed';
        if (only === 'new') return r.status === 'new';
        return true;
      });
      list.sort(function (a, b) {
        var x = a[sortKey], y = b[sortKey];
        if (sortKey === 'name') return dir * String(x).localeCompare(String(y));
        return dir * ((x === null ? -Infinity : x) - (y === null ? -Infinity : y));
      });
      count.textContent = list.length + ' of ' + rows.length + ' modules' + (list.length > limit ? ' (showing ' + limit + ')' : '');
      tbody.textContent = '';
      list.slice(0, limit).forEach(function (r) {
        var tr = h('tr', { onclick: function () { Array.prototype.forEach.call(tbody.children, function (x) { x.classList.remove('sel'); }); tr.classList.add('sel'); detail.textContent = ''; detail.appendChild(moduleDetail(r.name)); } },
          h('td', { class: 'mono' }, short(r.name), r.status ? h('span', { class: 'tag ' + r.status, style: 'margin-left:6px' }, r.status) : null),
          h('td', { class: 'num' }, r.base === null ? '—' : ms(r.base)),
          h('td', { class: 'num' }, r.head === null ? '—' : ms(r.head)),
          h('td', { class: 'num ' + (r.delta > 0.5 ? 'up' : r.delta < -0.5 ? 'down' : 'muted') }, signed(r.delta)),
          h('td', { class: 'num muted' }, r.building === null ? '—' : ms(r.building)));
        tbody.appendChild(tr);
      });
    }
    function th(label, key, num) {
      return h('th', { class: 'sortable' + (num ? ' num' : ''), onclick: function () { if (sortKey === key) dir = -dir; else { sortKey = key; dir = key === 'name' ? 1 : -1; } render(); } }, label);
    }
    var sel = h('select', { onchange: function (e) { only = e.target.value; render(); } }, h('option', { value: 'all' }, 'All'), h('option', { value: 'changed' }, 'Changed'), h('option', { value: 'new' }, 'New'));
    var search = h('input', { type: 'search', placeholder: 'Filter by path…', oninput: function (e) { q = e.target.value.toLowerCase(); render(); } });
    render();
    return h('div', { class: 'panel' },
      h('h2', null, 'Modules'),
      h('div', { class: 'small muted', style: 'margin-bottom:8px' }, 'Base/Head: median build interval per module (buildModule → succeedModule, includes async waits). Adjusted: the module\'s concurrency-adjusted share of wall time (each instant split among the modules building then). "slower"/"faster" means the change passed a per-module test (≥5 ms and ≥20%, p<α).'),
      h('div', { class: 'toolbar' }, search, sel, count),
      h('table', null, h('thead', null, h('tr', null, th('Module', 'name'), th('Base', 'base', true), th('Head', 'head', true), th('Change', 'delta', true), th('Adjusted (head)', 'building', true))), tbody),
      detail);
  }

  // ---------- dependency changes ----------
  function viewGraph() {
    if (!C.graph) return h('div', { class: 'panel muted' }, 'No dependency graph available.');
    var groups = C.graph.groups || [];
    var headM = headMods;
    return h('div', { class: 'panel' },
      h('h2', null, 'Dependency changes'),
      h('div', { class: 'muted small', style: 'margin-bottom:8px' }, '+' + C.graph.added + ' modules, −' + C.graph.removed + ' modules, +' + C.graph.addedEdges + ' / −' + C.graph.removedEdges + ' import edges. New modules are grouped by the import that first brought them in.'),
      groups.length ? groups.map(function (g) {
        var work = g.modules.reduce(function (a, n) { var m = headM.get(n); return a + (m && m.attributedMedian || 0); }, 0);
        return h('div', { class: 'group' },
          h('div', null, h('strong', null, g.modules.length + ' module(s)'), ' · ' + ms(work) + ' concurrency-adjusted build time · ' + (g.size / 1024).toFixed(1) + ' KiB'),
          g.from ? h('div', { class: 'small' }, 'introduced by ', h('code', null, short(g.from)), ' → ', h('code', null, short(g.to)), g.loc ? ' at line ' + g.loc : '', g.request ? h('span', { class: 'muted' }, ' (import "' + g.request + '")') : null) : h('div', { class: 'small muted' }, g.note || ''),
          g.path ? h('div', { class: 'pathchain' }, g.path.map(function (x, i) { return [i ? h('i', null, '→') : null, h('span', null, short(x))]; })) : null,
          h('details', { class: 'small' }, h('summary', null, 'modules'), h('div', { class: 'mono muted' }, g.modules.slice(0, 300).map(function (m) { return h('div', null, m); })))
        );
      }) : h('div', { class: 'muted' }, 'No modules were added.'),
      (C.graph.removedNames || []).length ? h('details', null, h('summary', null, C.graph.removed + ' removed module(s)'), h('div', { class: 'mono muted small' }, C.graph.removedNames.slice(0, 300).map(function (m) { return h('div', null, m); }))) : null
    );
  }

  // ---------- cache ----------
  function viewCache() {
    var cb = C.cache.base, ch = C.cache.head;
    function side(c, label) {
      if (!c) return h('div', { class: 'panel muted' }, label + ': no data');
      if (!c.available) return h('div', { class: 'panel' }, h('h2', null, label), h('div', { class: 'muted' }, 'Unavailable: no persistent-cache lookups were observed (cache type "' + c.cacheType + '"). BuildLens does not estimate hits or misses from timings.'));
      return h('div', { class: 'panel' }, h('h2', null, label + ' · ' + (c.hitRate * 100).toFixed(1) + '% hits'),
        h('div', { class: 'small muted' }, c.lookups + ' lookups observed on compiler.cache, ' + c.persistentHits + ' answered from the persistent cache. Modules built per run (median): ' + c.modulesBuilt.median + '; restored without rebuilding: ' + c.modulesNotRebuilt.median + '.'),
        h('table', null, h('thead', null, h('tr', null, h('th', null, 'Cache category'), h('th', { class: 'num' }, 'Lookups'), h('th', { class: 'num' }, 'Memory hits'), h('th', { class: 'num' }, 'Persistent hits'), h('th', { class: 'num' }, 'Misses'), h('th', null, 'Hit rate'))),
          h('tbody', null, c.categories.map(function (x) {
            var r = x.hitRate || 0;
            return h('tr', null, h('td', { class: 'mono' }, x.name), h('td', { class: 'num' }, x.lookups), h('td', { class: 'num' }, x.memoryHits), h('td', { class: 'num' }, x.persistentHits), h('td', { class: 'num' }, x.misses),
              h('td', null, h('div', { class: 'bar' }, h('div', { style: 'width:' + (r * 100).toFixed(1) + '%;background:' + col('--good') }))));
          }))));
    }
    return [
      h('div', { class: 'panel small muted' }, C.kind === 'cold' ? 'Cold builds start from an empty, isolated cache directory, so misses are expected here. Compare with --kind warm to see cache reuse.' : 'Warm builds reuse a cache primed by an unmeasured build of the same revision.'),
      h('div', { class: 'grid2' }, side(cb, 'Base'), side(ch, 'Head')),
    ];
  }

  // ---------- conditions ----------
  function kv(rows) {
    return h('table', null, h('tbody', null, rows.filter(function (r) { return r[1] !== undefined && r[1] !== null && r[1] !== ''; }).map(function (r) { return h('tr', null, h('th', null, r[0]), h('td', { class: 'mono' }, typeof r[1] === 'object' ? JSON.stringify(r[1]) : String(r[1]))); })));
  }
  function viewSetup() {
    var m = C.machine || {};
    var s = C.settings || {};
    return [
      h('div', { class: 'grid2' },
        h('div', { class: 'panel' }, h('h2', null, 'Benchmark settings'), kv([
          ['Build kind', C.kind], ['Measured runs per side', s.runs], ['Warm-up runs per side', s.warmup], ['Max runs (adaptive)', s.maxRuns], ['Interleaved', s.interleaved ? 'yes (ABAB / BABA)' : 'no'],
          ['Per-build timeout', s.timeoutMs ? Math.round(s.timeoutMs / 1000) + ' s' : ''], ['Mode override', s.mode || '(project default)'], ['Config', s.configPath], ['Cache policy', s.cachePolicy], ['Install', s.install], ['Lifecycle scripts', s.allowScripts ? 'allowed' : 'disabled'], ['How builds run', s.command],
          ['Thresholds', C.thresholds.minAbsMs + ' ms and ' + C.thresholds.minRelPct + '%, alpha ' + C.thresholds.alpha + ', min ' + C.thresholds.minSamples + ' samples'],
        ])),
        h('div', { class: 'panel' }, h('h2', null, 'Machine'), kv([
          ['CPU', m.cpuModel + ' × ' + m.cpuCount], ['Memory', m.totalMemMb + ' MB'], ['OS', m.platform + ' ' + m.osRelease + ' (' + m.arch + ')'], ['Node', m.node], ['CPU governor', m.cpuGovernor], ['cgroup CPU limit', m.cgroupCpuMax], ['CI', m.ci],
        ]))),
      h('div', { class: 'grid2' },
        ['base', 'head'].map(function (k) {
          var sd = C[k];
          return h('div', { class: 'panel' }, h('h2', null, (k === 'base' ? 'Base' : 'Head') + ' · ' + sd.label), kv([
            ['Commit', sd.rev && sd.rev.sha], ['Subject', sd.rev && sd.rev.subject], ['Uncommitted changes', sd.rev && sd.rev.workingTree ? (sd.rev.dirty ? 'yes (measured as-is)' : 'no') : null],
            ['webpack', sd.tool && sd.tool.version], ['Lockfiles (sha256 prefix)', sd.project && sd.project.lockfiles], ['Config hash', sd.project && sd.project.configHash],
            ['Install', sd.rev && sd.rev.install ? (sd.rev.install.skipped ? 'skipped: ' + sd.rev.install.reason : sd.rev.install.command + ' (' + ms(sd.rev.install.wallMs) + ')') : null],
            ['Successful runs', sd.okSamples + ' / ' + sd.samples], ['BuildLens overrides', sd.overrides],
          ]), h('h3', null, 'Resolved webpack options'), kv(Object.entries(sd.options || {}).map(function (e) { return [e[0], e[1]]; })));
        })),
      C.configDiff && C.configDiff.length ? h('div', { class: 'panel' }, h('h2', null, 'Resolved option differences'), h('table', null, h('thead', null, h('tr', null, h('th', null, 'Option'), h('th', null, 'Base'), h('th', null, 'Head'))), h('tbody', null, C.configDiff.map(function (d) { return h('tr', null, h('td', null, d.key), h('td', { class: 'mono' }, JSON.stringify(d.base)), h('td', { class: 'mono' }, JSON.stringify(d.head))); })))) : null,
      C.changedFiles ? h('div', { class: 'panel' }, h('h2', null, 'Changed files between the revisions (' + C.changedFiles.length + ')'), h('div', { class: 'mono small' }, C.changedFiles.slice(0, 400).map(function (f) { return h('div', null, f.status + '  ' + f.path); }))) : null,
    ];
  }

  // ---------- bisection ----------
  function viewBisect() {
    return h('div', { class: 'panel' },
      h('h2', null, B.status === 'found' ? 'First observed regression: ' + B.first.short + ' ' + B.first.subject : 'Bisection: ' + B.status),
      h('div', { class: 'small muted' }, 'Conditions: ' + B.conditions),
      B.reason ? h('div', { class: 'note' }, B.reason) : null,
      h('table', null, h('thead', null, h('tr', null, h('th', null, 'Commit'), h('th', null, 'Role'), h('th', { class: 'num' }, 'Median'), h('th', null, 'Verdict vs good'), h('th', null, 'Subject'))),
        h('tbody', null, B.probes.map(function (p) {
          return h('tr', null, h('td', { class: 'mono' }, p.short), h('td', null, p.role), h('td', { class: 'num' }, ms(p.medianMs)), h('td', { class: cls(p.verdict) }, p.verdict), h('td', null, p.subject));
        }))),
      B.status === 'found' ? h('div', { class: 'small muted', style: 'margin-top:8px' }, 'The other tabs compare ' + B.parent.short + ' (its parent) with ' + B.first.short + '.') : null);
  }

  document.querySelector('.wrap').appendChild(h('footer', null, 'Generated by BuildLens ' + (C.buildlens || '') + ' on ' + (C.createdAt || '').slice(0, 19).replace('T', ' ') + ' UTC. Self-contained report: no network requests. Raw data: comparison.json.'));
})();

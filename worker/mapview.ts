// The map window: a field book's map, drawn inside the assistant's chat.
//
// Apps that speak MCP Apps (the `io.modelcontextprotocol/ui` extension, spec
// 2026-01-26) show a small page of the server's beside a tool's answer. This
// is that page: one HTML document with nothing to load but map pictures. The
// tools that open a book or add an AI layer point at it, so the person sees
// the book on a map the moment their assistant touches it.
//
// The page is told which book by the host (the tool's arguments and answer),
// then asks for the book's points and AI layers with the `map_data` tool:
// through the host where it passes tool calls on, straight to this server
// where it doesn't. It draws field points and AI layers apart, AI work under
// the violet mark, as the map page does.
//
// Nothing here is built or bundled: the script below is sent as written, so
// it keeps to plain JavaScript, with no backticks.

export const MAP_URI = 'ui://openfieldview/field-book-map.html';
export const MAP_MIME = 'text/html;profile=mcp-app';
/** Aerial pictures under the map, the same ones the map page uses for Satellite. */
const IMAGERY = 'https://server.arcgisonline.com';

/** What the host is told about the page: where it may fetch from, and nothing else. */
export function mapResourceMeta(origin: string) {
  return {
    ui: {
      // Map pictures and the book's AI images; and this server, for the book's data where the host won't pass a tool call on.
      csp: { resourceDomains: [IMAGERY, origin], connectDomains: [origin] },
      prefersBorder: true,
    },
  };
}

export function mapResource(origin: string) {
  return {
    uri: MAP_URI,
    name: 'field-book-map',
    title: 'Field book map',
    description: "A field book's points and AI layers on a map, shown in the chat when a tool opens the book or adds to it.",
    mimeType: MAP_MIME,
    _meta: mapResourceMeta(origin),
  };
}

/** On each tool that should bring the map up: where its page is. The second key is the older spelling some apps still read. */
export const MAP_TOOL_META = { ui: { resourceUri: MAP_URI }, 'ui/resourceUri': MAP_URI };

const STYLE = String.raw`
:root { --bg:#fffbf0; --fg:#1e1b4b; --muted:#5b6a60; --border:#ddd5c0; --panel:#f5eedb; --ai:#7c3aed; --accent:#c2410c; --field:#1864ab; color-scheme: light; }
:root[data-theme=dark] { --bg:#1b211e; --fg:#ece6d6; --muted:#a3b3a8; --border:#3a453f; --panel:#252c28; --ai:#a78bfa; --accent:#f0915a; --field:#74c0fc; color-scheme: dark; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font: 14px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--fg); background: var(--bg); overflow: hidden; }
#app { display: flex; flex-direction: column; height: 480px; }
header { display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--panel); border-bottom: 1px solid var(--border); }
.title { flex: 1; min-width: 0; }
h1 { margin: 0; font: 600 16px/1.2 Georgia, "Times New Roman", serif; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#sub { margin: 1px 0 0; font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button { font: inherit; cursor: pointer; }
.btn { flex: none; min-height: 34px; padding: 5px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); font-weight: 600; font-size: 13px; white-space: nowrap; }
.btn.primary { border-color: var(--accent); background: var(--accent); color: #fff; }
.btn[aria-pressed=true] { border-color: var(--fg); }
#stage { position: relative; flex: 1; min-height: 0; background: #e9e4d4; touch-action: none; overflow: hidden; }
:root[data-theme=dark] #stage { background: #2a302c; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
#zoom { position: absolute; top: 8px; right: 8px; display: flex; flex-direction: column; gap: 4px; }
#zoom button { width: 36px; height: 36px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); font-size: 19px; line-height: 1; }
#credit { position: absolute; right: 6px; bottom: 4px; padding: 1px 5px; border-radius: 4px; background: rgba(255,255,255,.72); color: #333; font-size: 10.5px; pointer-events: none; }
#msg { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); max-width: 84%; padding: 10px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); text-align: center; font-size: 14px; }
#card { position: absolute; left: 8px; bottom: 8px; max-width: min(340px, calc(100% - 16px)); max-height: 62%; overflow: auto; padding: 9px 30px 9px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); box-shadow: 0 2px 10px rgba(0,0,0,.3); font-size: 13.5px; }
#card.ai { border-top: 3px solid var(--ai); }
#card .kind { margin: 0 0 3px; font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
#card.ai .kind { color: var(--ai); }
#card h2 { margin: 0 0 4px; font: 600 16px Georgia, serif; overflow-wrap: anywhere; }
#card p { margin: 3px 0; overflow-wrap: anywhere; white-space: pre-wrap; }
#card .foot { margin-top: 6px; font-size: 11.5px; color: var(--muted); }
#card .ask { margin-top: 7px; }
#card .x { position: absolute; top: 2px; right: 2px; width: 30px; height: 30px; border: 0; background: none; color: var(--muted); font-size: 20px; }
#layers { display: flex; gap: 6px; padding: 7px 10px; overflow-x: auto; background: var(--panel); border-top: 1px solid var(--border); scrollbar-width: thin; }
#layers:empty { display: none; }
.chip { flex: none; display: inline-flex; align-items: center; gap: 5px; max-width: 240px; min-height: 30px; padding: 3px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--bg); color: var(--fg); font-size: 12.5px; font-weight: 600; }
.chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip.ai { border-color: var(--ai); }
.chip[aria-pressed=false] { opacity: .5; text-decoration: line-through; }
.chip svg, .kind svg { flex: none; width: 13px; height: 13px; fill: var(--ai); }
.dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--field); border: 1.5px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.25); }
`;

const SCRIPT = String.raw`
(function () {
  'use strict';
  var ORIGIN = __ORIGIN__;
  var SPARK = 'M12 2C12.6 7.5 16.5 11.4 22 12 16.5 12.6 12.6 16.5 12 22 11.4 16.5 7.5 12.6 2 12 7.5 11.4 11.4 7.5 12 2Z';
  var AI = '#7c3aed', FIELD = '#1864ab';
  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('map'), ctx = canvas.getContext('2d'), stage = $('stage');
  var host = {}, args = {}, data = null, focus = null, seeOnMap = null;
  var view = { x: 0.5, y: 0.5, z: 2 };
  var imagery = true, hidden = {}, picked = null, tilesFailed = 0, tilesLoaded = 0;
  var tiles = {}, images = {};

  // ---- talking with the app the chat is in (JSON-RPC over postMessage)
  var nextId = 1, waiting = {};
  function post(m) { try { window.parent.postMessage(m, '*'); } catch (e) { /* no one to tell */ } }
  function request(method, params, wait) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      waiting[id] = { resolve: resolve, reject: reject };
      post({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
      setTimeout(function () { if (waiting[id]) { delete waiting[id]; reject(new Error('No answer')); } }, wait || 20000);
    });
  }
  function notify(method, params) { post({ jsonrpc: '2.0', method: method, params: params || {} }); }
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (e.source !== window.parent || !m || m.jsonrpc !== '2.0') return;
    if (m.id !== undefined && !m.method) {
      var w = waiting[m.id];
      if (!w) return;
      delete waiting[m.id];
      if (m.error) w.reject(new Error(m.error.message || 'Refused')); else w.resolve(m.result || {});
      return;
    }
    if (m.method === 'ui/notifications/tool-input') { args = (m.params && m.params.arguments) || {}; }
    else if (m.method === 'ui/notifications/tool-result') onResult(m.params || {});
    else if (m.method === 'ui/notifications/tool-cancelled') say('The assistant stopped before the field book was opened.');
    else if (m.method === 'ui/notifications/host-context-changed') onContext(m.params || {});
    else if (m.id !== undefined && (m.method === 'ui/resource-teardown' || m.method === 'ping')) post({ jsonrpc: '2.0', id: m.id, result: {} });
    else if (m.id !== undefined) post({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  });

  var height = 480;
  function onContext(c) {
    host.context = Object.assign(host.context || {}, c);
    if (c.theme) document.documentElement.setAttribute('data-theme', c.theme === 'dark' ? 'dark' : 'light');
    var d = host.context.containerDimensions || {};
    var full = host.context.displayMode === 'fullscreen';
    height = full ? window.innerHeight : typeof d.height === 'number' ? d.height : Math.min(480, typeof d.maxHeight === 'number' && d.maxHeight > 200 ? d.maxHeight : 480);
    $('app').style.height = height + 'px';
    var modes = host.context.availableDisplayModes || [];
    $('expand').hidden = modes.indexOf('fullscreen') < 0;
    $('expand').textContent = full ? 'Smaller' : 'Bigger';
    if (!full && typeof d.height !== 'number') notify('ui/notifications/size-changed', { height: height });
    resize();
  }

  // ---- the book's data
  function parse(result) {
    if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
    try { return JSON.parse(result.content[0].text); } catch (e) { return null; }
  }
  function onResult(result) {
    var s = parse(result);
    if (result.isError || !s) {
      var why = result.content && result.content[0] && result.content[0].text;
      // What the tool says is written for the assistant; the person is told what to do themselves.
      if (/view password/.test(String(why))) return say(/isn't/.test(String(why)) ? "That isn't this field book's view password. Give your assistant the right one and the map will show here." : 'This field book has a view password. Give your assistant the password and the map will show here.');
      return say(why ? String(why).slice(0, 300) : "The field book couldn't be opened.");
    }
    if (s.points && s.ai_layers && s.address) return show(s);
    if (typeof s.layer === 'string') focus = s.layer;
    if (typeof s.see_on_map === 'string') seeOnMap = s.see_on_map;
    var book = args.book || s.address || (s.see_on_map || '').split('?')[0];
    if (!book) return say('No field book to show.');
    if (s.name && !s.layer) title(s.name, '');
    load({ book: book, password: s.access || args.password, key: args.key });
  }
  function clean(o) { var out = {}; Object.keys(o).forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== '') out[k] = o[k]; }); return out; }
  function load(a) {
    say('Opening the map…');
    var call = { name: 'map_data', arguments: clean(a) };
    var viaHost = host.hostCapabilities && host.hostCapabilities.serverTools ? request('tools/call', call) : Promise.reject(new Error('The app passes no tool calls on'));
    viaHost
      .catch(function () {
        // Straight to the server, where the app lets this page reach it.
        return fetch(ORIGIN + '/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: call })
        }).then(function (r) { return r.json(); }).then(function (j) { if (!j.result) throw new Error('No answer'); return j.result; });
      })
      .then(function (result) {
        var s = parse(result);
        if (result.isError || !s) throw new Error((result.content && result.content[0] && result.content[0].text) || 'Refused');
        show(s);
      })
      .catch(function (e) { say("The map couldn't be drawn here (" + String(e.message || e).slice(0, 160) + '). Open the full map instead.'); });
  }

  function title(name, sub) { $('name').textContent = name; $('sub').textContent = sub; }
  function say(text) { $('msg').textContent = text; $('msg').hidden = !text; }
  function plural(n, one) { return n + ' ' + one + (n === 1 ? '' : 's'); }

  function show(s) {
    data = s;
    say('');
    var layers = s.ai_layers || [];
    title(s.book, plural(s.points_in_book, 'field point') + (layers.length ? ' · ' + plural(layers.length, 'AI layer') : '') + (s.day ? ' · as of ' + s.day : ''));
    $('open').hidden = false;
    layers.forEach(function (l) {
      if (l.image && !images[l.id]) {
        var img = new Image();
        img.onload = function () { images[l.id].ready = true; draw(); };
        images[l.id] = { img: img, ready: false };
        img.src = l.image.url;
      }
    });
    chips();
    var target = focus && layers.filter(function (l) { return l.id === focus; })[0];
    fit(target ? boundsOf([target], false) : boundsOf(layers, true));
    if (host.hostCapabilities && host.hostCapabilities.updateModelContext) {
      request('ui/update-model-context', { content: [{ type: 'text', text: 'The person is looking at a map window of the field book "' + s.book + '" (' + s.address + ') with ' + plural(s.points_in_book, 'field point') + ' and ' + plural(layers.length, 'AI layer') + '.' }] }).catch(function () {});
    }
  }

  function chips() {
    var el = $('layers');
    el.textContent = '';
    if (!data) return;
    function chip(id, label, ai) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (ai ? ' ai' : '');
      b.setAttribute('aria-pressed', String(!hidden[id]));
      b.title = (hidden[id] ? 'Show ' : 'Hide ') + label;
      if (ai) b.appendChild(spark()); else { var d = document.createElement('i'); d.className = 'dot'; b.appendChild(d); }
      var t = document.createElement('span');
      t.textContent = label;
      b.appendChild(t);
      b.addEventListener('click', function () { hidden[id] = !hidden[id]; chips(); draw(); });
      el.appendChild(b);
    }
    if (data.points.length) chip('field', 'Field points', false);
    (data.ai_layers || []).forEach(function (l) { chip(l.id, l.name, true); });
  }
  function spark() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', SPARK);
    svg.appendChild(p);
    return svg;
  }

  // ---- where things are: the whole world is 1 by 1, as web maps have it
  function wx(lon) { return (lon + 180) / 360; }
  function wy(lat) { var s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); }
  function scale() { return 256 * Math.pow(2, view.z); }
  function sx(lon) { return (wx(lon) - view.x) * scale() + W / 2; }
  function sy(lat) { return (wy(lat) - view.y) * scale() + H / 2; }
  var W = 300, H = 300, DPR = 1;

  function eachSpot(g, f) {
    if (!g) return;
    if (g.type === 'GeometryCollection') return (g.geometries || []).forEach(function (x) { eachSpot(x, f); });
    var walk = function (c) { if (typeof c[0] === 'number') f(c); else c.forEach(walk); };
    walk(g.coordinates || []);
  }
  function boundsOf(layers, withPoints) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    var add = function (c) { if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1]; if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1]; };
    if (withPoints && data) data.points.forEach(add);
    layers.forEach(function (l) {
      if (l.image) l.image.corners.forEach(add);
      if (l.geojson) l.geojson.features.forEach(function (ft) { eachSpot(ft.geometry, add); });
      (l.changes || []).forEach(function (c) { if (c.at) add(c.at); });
    });
    if (b[0] > b[2] && data && data.bounds) b = data.bounds.slice();
    return b[0] > b[2] ? null : b;
  }
  function fit(b) {
    if (!b) { draw(); return; }
    var x0 = wx(b[0]), x1 = wx(b[2]), y0 = wy(b[3]), y1 = wy(b[1]);
    view.x = (x0 + x1) / 2;
    view.y = (y0 + y1) / 2;
    var pad = 46, span = Math.max((x1 - x0) / Math.max(40, W - pad * 2), (y1 - y0) / Math.max(40, H - pad * 2));
    view.z = span > 0 ? Math.min(20, Math.log(1 / (span * 256)) / Math.LN2) : 17;
    draw();
  }

  // ---- drawing
  function resize() {
    var r = stage.getBoundingClientRect();
    W = Math.max(50, r.width); H = Math.max(50, r.height);
    DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    draw();
  }
  var queued = false;
  function draw() { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; paint(); }); }

  function tile(z, x, y) {
    var key = z + '/' + y + '/' + x;
    var t = tiles[key];
    if (t) return t;
    var img = new Image();
    t = tiles[key] = { img: img, ready: false };
    img.onload = function () { t.ready = true; tilesLoaded++; draw(); };
    img.onerror = function () { t.failed = true; tilesFailed++; if (tilesFailed >= 6 && !tilesLoaded && imagery) { imagery = false; buttons(); draw(); } };
    img.src = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + key;
    return t;
  }
  function paintTiles() {
    var z = Math.max(0, Math.min(19, Math.round(view.z)));
    var n = Math.pow(2, z), size = scale() / n;
    var x0 = Math.floor((view.x - W / 2 / scale()) * n), x1 = Math.floor((view.x + W / 2 / scale()) * n);
    var y0 = Math.max(0, Math.floor((view.y - H / 2 / scale()) * n)), y1 = Math.min(n - 1, Math.floor((view.y + H / 2 / scale()) * n));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 80) return;
    for (var x = x0; x <= x1; x++) for (var y = y0; y <= y1; y++) {
      var t = tile(z, ((x % n) + n) % n, y);
      if (t.ready) ctx.drawImage(t.img, Math.floor((x / n - view.x) * scale() + W / 2), Math.floor((y / n - view.y) * scale() + H / 2), Math.ceil(size) + 1, Math.ceil(size) + 1);
    }
  }
  function sparkAt(x, y, r, fill) {
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.fillStyle = fill; ctx.fill();
  }
  function color(v, fallback) { return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback; }
  // Names are written only where there is room: one never lies over another.
  var taken = [];
  function label(text, x, y, fill, align) {
    ctx.font = '600 12px system-ui, sans-serif';
    var w = ctx.measureText(text).width, left = align === 'left' ? x : x - w / 2;
    var box = [left - 3, y - 12, left + w + 3, y + 4];
    for (var i = 0; i < taken.length; i++) { var t = taken[i]; if (box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]) return; }
    taken.push(box);
    ctx.textAlign = align || 'center';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y);
  }
  function ring(c) { ctx.beginPath(); c.forEach(function (p, i) { if (i) ctx.lineTo(sx(p[0]), sy(p[1])); else ctx.moveTo(sx(p[0]), sy(p[1])); }); }
  function paintShape(ft) {
    var g = ft.geometry, p = ft.properties || {};
    if (!g) return;
    if (g.type === 'GeometryCollection') return (g.geometries || []).forEach(function (x) { paintShape({ geometry: x, properties: p }); });
    var stroke = color(p.stroke, color(p['marker-color'], color(p.fill, AI)));
    var width = p['stroke-width'] > 0 && p['stroke-width'] <= 20 ? p['stroke-width'] : 2.5;
    var text = typeof p.label === 'string' ? p.label.slice(0, 80) : '';
    var parts = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
    if (parts) {
      parts.forEach(function (poly) {
        ctx.beginPath();
        poly.forEach(function (r) { r.forEach(function (c, i) { if (i) ctx.lineTo(sx(c[0]), sy(c[1])); else ctx.moveTo(sx(c[0]), sy(c[1])); }); ctx.closePath(); });
        ctx.globalAlpha = p['fill-opacity'] >= 0 && p['fill-opacity'] <= 1 ? p['fill-opacity'] : 0.18;
        ctx.fillStyle = color(p.fill, stroke); ctx.fill('evenodd');
        ctx.globalAlpha = 1; ctx.lineWidth = width; ctx.strokeStyle = stroke; ctx.stroke();
      });
      if (text && parts[0] && parts[0][0]) { var m = middle(parts[0][0]); label(text, m[0], m[1] - 8, stroke); }
      return;
    }
    var lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
    if (lines) {
      lines.forEach(function (c) {
        ring(c); ctx.lineWidth = width + 2.5; ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
        ring(c); ctx.lineWidth = width; ctx.strokeStyle = stroke; ctx.stroke();
      });
      if (text && lines[0] && lines[0].length > 1) { var a = lines[0][0], b = lines[0][1]; label(text, (sx(a[0]) + sx(b[0])) / 2, (sy(a[1]) + sy(b[1])) / 2 - 8, stroke); }
      return;
    }
    var spots = g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : [];
    spots.forEach(function (c) {
      var x = sx(c[0]), y = sy(c[1]);
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fillStyle = color(p['marker-color'], stroke); ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      sparkAt(x, y, 5.5, '#fff');
      if (text) label(text, x, y + 23, stroke);
    });
  }
  function middle(r) { var x = 0, y = 0; r.forEach(function (c) { x += sx(c[0]); y += sy(c[1]); }); return [x / r.length, y / r.length]; }

  function paint() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    taken = [];
    if (imagery) paintTiles();
    $('credit').hidden = !imagery || !tilesLoaded;
    if (!data) return;
    var layers = (data.ai_layers || []).filter(function (l) { return !hidden[l.id]; });
    // Images lie on the ground, under everything else.
    layers.forEach(function (l) {
      var im = l.image && images[l.id];
      if (!im || !im.ready) return;
      var c = l.image.corners, w = im.img.naturalWidth, h = im.img.naturalHeight;
      var x0 = sx(c[0][0]), y0 = sy(c[0][1]);
      ctx.save();
      ctx.transform((sx(c[1][0]) - x0) / w, (sy(c[1][1]) - y0) / w, (sx(c[3][0]) - x0) / h, (sy(c[3][1]) - y0) / h, x0, y0);
      ctx.globalAlpha = 0.88;
      ctx.drawImage(im.img, 0, 0);
      ctx.restore();
      ring(c.concat([c[0]])); ctx.lineWidth = 1.5; ctx.strokeStyle = AI; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
    });
    layers.forEach(function (l) { if (l.geojson) l.geojson.features.forEach(paintShape); });
    if (!hidden.field) {
      var few = 0, i, p, x, y;
      for (i = 0; i < data.points.length; i++) { p = data.points[i]; x = sx(p[0]); y = sy(p[1]); if (x > -10 && y > -10 && x < W + 10 && y < H + 10) few++; }
      for (i = 0; i < data.points.length; i++) {
        p = data.points[i]; x = sx(p[0]); y = sy(p[1]);
        if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
        ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fillStyle = FIELD; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
        if (few <= 400) label(p[2], x + 7, y + 4, '#1e1b4b', 'left');
      }
    }
    // What an AI copy changed: a ring round the field point, the mark at its corner.
    layers.forEach(function (l) {
      (l.changes || []).forEach(function (c) {
        if (!c.at) return;
        var x = sx(c.at[0]), y = sy(c.at[1]);
        if (c.was) { ctx.beginPath(); ctx.moveTo(sx(c.was[0]), sy(c.was[1])); ctx.lineTo(x, y); ctx.setLineDash([4, 3]); ctx.lineWidth = 2; ctx.strokeStyle = AI; ctx.stroke(); ctx.setLineDash([]); }
        ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fillStyle = 'rgba(124,58,237,.14)'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = AI; ctx.stroke();
        ctx.beginPath(); ctx.arc(x + 10, y - 10, 7.5, 0, Math.PI * 2); ctx.fillStyle = AI; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
        sparkAt(x + 10, y - 10, 5, '#fff');
      });
    });
    if (picked && picked.at) { ctx.beginPath(); ctx.arc(sx(picked.at[0]), sy(picked.at[1]), 14, 0, Math.PI * 2); ctx.lineWidth = 3; ctx.strokeStyle = '#f59f00'; ctx.stroke(); }
  }

  // ---- a tap says what is there
  function near(ax, ay, bx, by, px, py) {
    var dx = bx - ax, dy = by - ay, t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  function inside(r, px, py) {
    var hit = false;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
      var xi = sx(r[i][0]), yi = sy(r[i][1]), xj = sx(r[j][0]), yj = sy(r[j][1]);
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  }
  function hitShape(g, px, py) {
    if (!g) return false;
    if (g.type === 'GeometryCollection') return (g.geometries || []).some(function (x) { return hitShape(x, px, py); });
    if (g.type === 'Point') return Math.hypot(sx(g.coordinates[0]) - px, sy(g.coordinates[1]) - py) <= 13;
    if (g.type === 'MultiPoint') return g.coordinates.some(function (c) { return Math.hypot(sx(c[0]) - px, sy(c[1]) - py) <= 13; });
    var lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
    if (lines) return lines.some(function (c) { for (var i = 1; i < c.length; i++) if (near(sx(c[i - 1][0]), sy(c[i - 1][1]), sx(c[i][0]), sy(c[i][1]), px, py) <= 8) return true; return false; });
    var polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    return polys.some(function (poly) { return poly[0] && inside(poly[0], px, py); });
  }
  function tap(px, py) {
    if (!data) return;
    var layers = (data.ai_layers || []).filter(function (l) { return !hidden[l.id]; });
    var i, j, l, c;
    for (i = layers.length - 1; i >= 0; i--) {
      l = layers[i];
      for (j = 0; j < (l.changes || []).length; j++) {
        c = l.changes[j];
        if (c.at && Math.hypot(sx(c.at[0]) + 10 - px, sy(c.at[1]) - 10 - py) <= 12) return card({ ai: l, title: 'Point ' + c.point, lines: [c.what, c.why], foot: 'An AI copy made by ' + l.made_by + '. ' + (l.copied_from || 'The survey file') + ' is unchanged.', at: c.at, ask: 'Tell me about the change to point ' + c.point + ' in "' + l.name + '".' });
      }
    }
    if (!hidden.field) {
      var best = -1, bd = 13;
      for (i = 0; i < data.points.length; i++) { var d = Math.hypot(sx(data.points[i][0]) - px, sy(data.points[i][1]) - py); if (d < bd) { bd = d; best = i; } }
      if (best >= 0) {
        var p = data.points[best];
        return card({ title: 'Point ' + p[2], lines: [p[3] ? 'Code ' + p[3] : '', data.files[p[4]] ? data.files[p[4]] : ''], foot: 'Field data.', at: [p[0], p[1]], ask: 'Tell me about point ' + p[2] + '.' });
      }
    }
    for (i = layers.length - 1; i >= 0; i--) {
      l = layers[i];
      var fts = l.geojson ? l.geojson.features : [];
      for (j = fts.length - 1; j >= 0; j--) {
        if (!hitShape(fts[j].geometry, px, py)) continue;
        var pr = fts[j].properties || {};
        return card({ ai: l, title: pr.name || pr.title || pr.label || l.name, lines: [pr.description, pr.label && pr.label !== (pr.name || pr.title) ? pr.label : ''], foot: 'Made by ' + l.made_by + '. Not field data.' });
      }
    }
    for (i = layers.length - 1; i >= 0; i--) {
      l = layers[i];
      if (l.image && inside(l.image.corners, px, py)) return card({ ai: l, title: l.name, lines: [l.notes], foot: 'An image placed by ' + l.made_by + '. Not field data.' });
    }
    card(null);
  }
  function card(c) {
    var el = $('card');
    picked = c;
    el.hidden = !c;
    draw();
    if (!c) return;
    el.className = c.ai ? 'ai' : '';
    el.textContent = '';
    var add = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; n.textContent = text; el.appendChild(n); return n; };
    var kind = add('p', 'kind', '');
    if (c.ai) { kind.appendChild(spark()); kind.appendChild(document.createTextNode(' AI layer · ' + c.ai.name)); } else kind.textContent = 'Field data';
    add('h2', '', String(c.title).slice(0, 120));
    (c.lines || []).forEach(function (t) { if (t) add('p', '', String(t).slice(0, 500)); });
    add('p', 'foot', c.foot);
    if (c.ask && host.hostCapabilities && host.hostCapabilities.message) {
      var b = add('button', 'btn ask', 'Ask about this');
      b.type = 'button';
      b.addEventListener('click', function () { request('ui/message', { role: 'user', content: [{ type: 'text', text: c.ask }] }).catch(function () {}); });
    }
    var x = add('button', 'x', '×');
    x.type = 'button'; x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', function () { card(null); });
  }

  // ---- moving the map
  var fingers = {}, moved = 0, pinch = 0;
  function zoomAt(px, py, dz) {
    var z = Math.max(1, Math.min(21, view.z + dz));
    var k = scale();
    var ax = view.x + (px - W / 2) / k, ay = view.y + (py - H / 2) / k;
    view.z = z;
    view.x = ax - (px - W / 2) / scale(); view.y = ay - (py - H / 2) / scale();
    draw();
  }
  function spot(e) { var r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  canvas.addEventListener('pointerdown', function (e) { canvas.setPointerCapture(e.pointerId); fingers[e.pointerId] = spot(e); moved = 0; pinch = 0; });
  canvas.addEventListener('pointermove', function (e) {
    var was = fingers[e.pointerId];
    if (!was) return;
    var now = spot(e), ids = Object.keys(fingers);
    if (ids.length === 1) {
      view.x -= (now[0] - was[0]) / scale(); view.y -= (now[1] - was[1]) / scale();
      view.y = Math.max(0, Math.min(1, view.y));
      moved += Math.abs(now[0] - was[0]) + Math.abs(now[1] - was[1]);
    } else if (ids.length === 2) {
      var other = fingers[ids[0] === String(e.pointerId) ? ids[1] : ids[0]];
      var d = Math.hypot(now[0] - other[0], now[1] - other[1]);
      if (pinch) zoomAt((now[0] + other[0]) / 2, (now[1] + other[1]) / 2, Math.log(d / pinch) / Math.LN2);
      pinch = d; moved += 10;
    }
    fingers[e.pointerId] = now;
    draw();
  });
  function up(e) { var at = fingers[e.pointerId]; delete fingers[e.pointerId]; pinch = 0; if (at && moved < 6 && e.type === 'pointerup') tap(at[0], at[1]); }
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', function (e) { e.preventDefault(); var at = spot(e); zoomAt(at[0], at[1], -e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)); }, { passive: false });
  canvas.addEventListener('dblclick', function (e) { var at = spot(e); zoomAt(at[0], at[1], 1); });
  $('in').addEventListener('click', function () { zoomAt(W / 2, H / 2, 1); });
  $('out').addEventListener('click', function () { zoomAt(W / 2, H / 2, -1); });
  $('fit').addEventListener('click', function () { if (data) fit(boundsOf(data.ai_layers || [], true)); });
  function buttons() { $('imagery').setAttribute('aria-pressed', String(imagery)); $('imagery').textContent = imagery ? 'Imagery on' : 'Imagery off'; }
  $('imagery').addEventListener('click', function () { imagery = !imagery; tilesFailed = 0; buttons(); draw(); });
  $('expand').addEventListener('click', function () {
    var full = host.context && host.context.displayMode === 'fullscreen';
    request('ui/request-display-mode', { mode: full ? 'inline' : 'fullscreen' }).then(function (r) { if (r && r.mode) onContext({ displayMode: r.mode }); }).catch(function () {});
  });
  $('open').addEventListener('click', function () {
    var url = seeOnMap || (data && data.address);
    if (!url) return;
    request('ui/open-link', { url: url }, 4000).catch(function () { try { window.open(url, '_blank', 'noopener'); } catch (e) { /* the address is in the assistant's answer */ } });
  });
  window.addEventListener('resize', function () { if (host.context && host.context.displayMode === 'fullscreen') onContext({}); else resize(); });

  buttons();
  resize();
  say('Waiting for the field book…');
  request('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'OpenFieldView map', version: '1.0.0' }, appCapabilities: {} })
    .then(function (r) { host = r || {}; onContext(host.hostContext || {}); notify('ui/notifications/initialized', {}); })
    .catch(function () { say('This map is made to open inside an AI app.'); });
})();
`;

/** The page itself. `origin` is this site, for the book's data and its AI images. */
export function mapView(origin: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Field book map · OpenFieldView</title>
<style>${STYLE}</style>
</head>
<body>
<div id="app">
  <header>
    <div class="title"><h1 id="name">OpenFieldView</h1><p id="sub">Field book map</p></div>
    <button id="imagery" class="btn" type="button" aria-pressed="true">Imagery on</button>
    <button id="expand" class="btn" type="button" hidden>Bigger</button>
    <button id="open" class="btn primary" type="button" hidden>Open full map</button>
  </header>
  <div id="stage">
    <canvas id="map" aria-label="Map of the field book"></canvas>
    <div id="zoom"><button id="in" type="button" aria-label="Zoom in">+</button><button id="out" type="button" aria-label="Zoom out">−</button><button id="fit" type="button" aria-label="Show everything" title="Show everything">⤢</button></div>
    <div id="credit" hidden>Imagery © Esri and its sources</div>
    <div id="msg" role="status"></div>
    <div id="card" hidden></div>
  </div>
  <div id="layers"></div>
</div>
<script>${SCRIPT.replace('__ORIGIN__', JSON.stringify(origin))}</script>
</body>
</html>
`;
}

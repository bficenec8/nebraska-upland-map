/* Hunt log: marks (flushes, harvests, truck, cover…) and recorded GPS tracks.
 * Everything is stored on this device (IndexedDB), so it works with no signal.
 * GPX export/import is for backup and moving data between devices.
 * Depends on globals from app.js: map, $, esc, toast, fmtDate, identify,
 * showSheet, clearHighlight, highlight, settings, save, startLocating, lastFix, watching.
 */
'use strict';

const Hunt = (() => {
  // Hand-drawn bird icons (side view, facing left), 48 x 48 grid.
  const BIRD_SVG = {
    // Ring-necked pheasant rooster: the user's own painting, cropped to a round medallion.
    rooster: `<svg viewBox="0 0 48 48" aria-hidden="true"><image href="img/icons/rooster.webp" width="48" height="48"/></svg>`,
    // Hen pheasant: the user's own painting, cropped to a round medallion.
    hen: `<svg viewBox="0 0 48 48" aria-hidden="true"><image href="img/icons/hen.webp" width="48" height="48"/></svg>`,
    // Northern bobwhite: the user's own painting, cropped to a round medallion.
    covey: `<svg viewBox="0 0 48 48" aria-hidden="true"><image href="img/icons/quail.webp" width="48" height="48"/></svg>`,
    // Greater prairie-chicken: the user's own painting, cropped to a round medallion.
    grouse: `<svg viewBox="0 0 48 48" aria-hidden="true"><image href="img/icons/chicken.webp" width="48" height="48"/></svg>`,
  };

  const TYPES = {
    rooster: { label: 'Rooster flush',    svg: BIRD_SVG.rooster, color: '#b5541c' },
    hen:     { label: 'Hen flush',        svg: BIRD_SVG.hen,     color: '#c9a227' },
    covey:   { label: 'Quail covey',      svg: BIRD_SVG.covey,   color: '#6b4f2a' },
    grouse:  { label: 'Grouse / chicken', svg: BIRD_SVG.grouse, color: '#7a6a3a' },
    harvest: { label: 'Bird harvested',   emoji: '🎯', color: '#2e8b3a' },
    truck:   { label: 'Truck / parking',  emoji: '🛻', color: '#1a73e8' },
    cover:   { label: 'Good cover',       emoji: '🌾', color: '#8a9a2a' },
    note:    { label: 'Note',             emoji: '📍', color: '#555555' },
  };
  const typeOf = (t) => TYPES[t] || TYPES.note;
  /** Icon markup for a mark type: the bird drawing if there is one, else the emoji. */
  const glyph = (t) => typeOf(t).svg || typeOf(t).emoji;
  // The four birds are painted medallions; they get drawn larger than the small symbol icons.
  const painted = (t) => /<image /.test(typeOf(t).svg || '');
  const pc = (t) => (painted(t) ? ' painted' : '');
  /** Emoji prefix for plain-text messages (bird drawings can't go in text). */
  const textIcon = (t) => (typeOf(t).emoji ? typeOf(t).emoji + ' ' : '');
  const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const miles = (m) => (m / 1609.344).toFixed(2) + ' mi';
  const duration = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  };
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  // <input type="datetime-local"> works in local time as "YYYY-MM-DDTHH:MM".
  const toLocalInput = (t) => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const fromLocalInput = (v) => { const t = v ? new Date(v).getTime() : NaN; return isFinite(t) ? Math.min(t, Date.now()) : null; };

  // ---------------- Storage ----------------
  let dbPromise;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('upland-hunt', 2);
        req.onupgradeneeded = () => {
          const d = req.result;
          for (const [name, keyPath] of [['markers', 'id'], ['tracks', 'id'], ['owners', 'key']]) {
            if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  }
  const getAll = (store) => tx(store, 'readonly', s => s.getAll());
  const put = (store, v) => tx(store, 'readwrite', s => s.put(v));
  const del = (store, id) => tx(store, 'readwrite', s => s.delete(id));

  // ---------------- Map layers ----------------
  map.createPane('hunt'); map.getPane('hunt').style.zIndex = 435;
  const layer = L.featureGroup();
  // Marks and saved tracks live in their own groups so each can be hidden from the Hunt log.
  const markGroup = L.featureGroup().addTo(layer);
  const trackGroup = L.featureGroup().addTo(layer);
  const markerLayers = new Map();
  const trackLines = new Map();
  let markers = [], tracks = [];

  if (settings.hunt === undefined) settings.hunt = true;
  function setVisible(on) {
    settings.hunt = on; save();
    $('hunt-on').checked = on;
    if (on) layer.addTo(map); else map.removeLayer(layer);
  }
  if (settings.showMarks === undefined) settings.showMarks = true;
  if (settings.showTracks === undefined) settings.showTracks = true;
  function showGroup(kind, on, wake = true) {
    const g = kind === 'marks' ? markGroup : trackGroup;
    settings[kind === 'marks' ? 'showMarks' : 'showTracks'] = on; save();
    const box = $(kind === 'marks' ? 'show-marks' : 'show-tracks'); if (box) box.checked = on;
    if (on) { g.addTo(layer); if (wake && !settings.hunt) setVisible(true); } else layer.removeLayer(g);
  }
  // Make sure what the user just added or asked to see is on the map.
  const ensureMarks = () => { if (!settings.hunt) setVisible(true); if (!settings.showMarks) showGroup('marks', true); };
  const ensureTracks = () => { if (!settings.hunt) setVisible(true); if (!settings.showTracks) showGroup('tracks', true); };

  function icon(type) {
    const t = typeOf(type);
    return L.divIcon({
      className: 'hunt-icon' + pc(type), html: `<span style="border-color:${t.color}">${glyph(type)}</span>`,
      iconSize: painted(type) ? [46, 46] : [34, 34], iconAnchor: painted(type) ? [23, 23] : [17, 17],
    });
  }

  function drawMarker(m) {
    const mk = L.marker([m.lat, m.lng], { icon: icon(m.type), keyboard: false, title: typeOf(m.type).label });
    mk.on('click', () => showMarker(m.id));
    mk.on('dragend', async () => {
      const ll = mk.getLatLng();
      m.lat = +ll.lat.toFixed(6); m.lng = +ll.lng.toFixed(6);
      mk.dragging.disable();
      await put('markers', m);
      toast('Mark moved');
    });
    mk.addTo(markGroup);
    markerLayers.set(m.id, mk);
  }

  const lineStyle = (live) => ({
    pane: 'hunt', color: live ? '#ff2d55' : '#d63af9', weight: live ? 5 : 4, opacity: 0.9, bubblingMouseEvents: false,
  });
  function drawTrack(t) {
    const line = L.polyline(t.points.map(p => [p[0], p[1]]), lineStyle(false));
    line.on('click', () => showTrack(t.id));
    line.addTo(trackGroup);
    trackLines.set(t.id, line);
  }

  // ---------------- Automatic details (place, habitat, crop, weather) ----------------
  const COUNTED = { rooster: 'Roosters', hen: 'Hens', covey: 'Birds in covey', grouse: 'Birds', harvest: 'Birds taken' };
  const WX = (c) => c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Overcast' : c <= 48 ? 'Fog'
    : c <= 57 ? 'Drizzle' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Rain showers' : c <= 86 ? 'Snow showers' : 'Thunderstorm';
  const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];

  /** Weather at a place and time (Open-Meteo, hourly, up to ~3 months back). Needs a signal. */
  async function weatherAt(latlng, time) {
    if (!navigator.onLine || time > Date.now() + 36e5) return null;
    const day = new Date(time).toISOString().slice(0, 10);
    // Recent days come from the forecast service; older dates (back-dated marks) from the historical archive.
    const old = Date.now() - time > 60 * 864e5;
    const q = new URLSearchParams({
      latitude: latlng.lat.toFixed(3), longitude: latlng.lng.toFixed(3),
      hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,weather_code',
      temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', timezone: 'GMT', start_date: day, end_date: day,
    });
    try {
      const base = old ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
      const j = await withTimeout(fetch(`${base}?${q}`).then(r => r.json()), 10000);
      const h = j.hourly;
      if (!h || !h.time) return null;
      let best = 0;
      h.time.forEach((t, i) => { if (Math.abs(Date.parse(t + 'Z') - time) < Math.abs(Date.parse(h.time[best] + 'Z') - time)) best = i; });
      return {
        tempF: Math.round(h.temperature_2m[best]), windMph: Math.round(h.wind_speed_10m[best]),
        windFrom: compass(h.wind_direction_10m[best]), sky: WX(h.weather_code[best]),
      };
    } catch (e) { return null; }
  }
  const weatherText = (w) => w ? `${w.tempF}°F · wind ${w.windFrom} ${w.windMph} mph · ${w.sky}` : '';

  /** Crop or cover at a point from the newest USDA Cropland Data Layer. Needs a signal. */
  async function cropAt(latlng) {
    if (!navigator.onLine) return null;
    try {
      const { classes, latestYear } = await cdlInfo();
      const params = new URLSearchParams({
        geometry: JSON.stringify({ x: latlng.lng, y: latlng.lat, spatialReference: { wkid: 4326 } }),
        geometryType: 'esriGeometryPoint', time: String(Date.UTC(latestYear, 0, 1)),
        returnGeometry: 'false', returnCatalogItems: 'false', f: 'json',
      });
      const r = await withTimeout(fetch(`${CDL_SVC}/identify?${params}`).then(x => x.json()), 10000);
      const c = classes[parseInt(r.value, 10)];
      return c ? `${c[0]} (${latestYear})` : null;
    } catch (e) { return null; }
  }

  /** Public area / walk-in / private parcel at a point. Works offline where data is saved. */
  async function placeAt(latlng) {
    const out = { areas: [], county: '', parcelId: '', owner: '' };
    try {
      const access = await accessAt(latlng);
      for (const { def, p } of access || []) {
        let name = p.AreaName;
        if (def.id === 'ofw') {
          const area = typeof berggrenAreaName === 'function' ? berggrenAreaName(p) : '';
          name = `Walk-in: ${String(p.ProgramBou || 'Open Fields & Waters').replace(/^OFW\s*/, '')}${area ? ` (Berggren ${area})` : ''}`;
        }
        if (name && !out.areas.includes(name)) out.areas.push(name);
        if (!out.county && p.County) out.county = p.County;
      }
    } catch (e) { /* no access data */ }
    try {
      const parcel = await parcelAt(latlng);
      if (parcel && typeof parcel === 'object') {
        const pp = parcel.properties;
        out.parcelId = pp.Parcel_ID || pp.State_PID || '';
        out.county = countyFromFips(pp.County_ID) || out.county;
        const o = owners.get(parcelKey(pp));
        if (o && o.name) out.owner = o.name;
      }
    } catch (e) { /* no parcel data */ }
    return out;
  }
  const placeText = (d) => d.areas && d.areas.length ? d.areas.join('; ')
    : d.parcelId ? `Private land, parcel ${d.parcelId}${d.owner ? ` (${d.owner})` : ''}` : '';

  /** Look up and save a mark's details. Safe to run again later (e.g. after recording offline). */
  async function enrichMark(m) {
    const ll = L.latLng(m.lat, m.lng);
    const [place, habitat, crop, weather] = await Promise.all([
      placeAt(ll),
      landuseAt(ll, HABITAT).then(h => h && h.name).catch(() => null),
      cropAt(ll),
      weatherAt(ll, m.time),
    ]);
    m.details = Object.assign({}, m.details, {
      place: placeText(place) || (m.details && m.details.place) || '',
      county: place.county || (m.details && m.details.county) || '',
      habitat: habitat || (m.details && m.details.habitat) || '',
      crop: crop || (m.details && m.details.crop) || '',
      weather: weather || (m.details && m.details.weather) || null,
      filled: Date.now(),
    });
    await put('markers', m);
    return m;
  }
  const needsDetails = (d) => !d || !d.weather || !d.crop;
  const enrichTried = new Set();

  // ---------------- Marks ----------------
  /** Where a new mark goes: your GPS spot if it's fresh, otherwise the map center. */
  function markPosition() {
    if (watching && lastFix && Date.now() - lastFix.time < 120000) return { latlng: lastFix.latlng, gps: true };
    return { latlng: map.getCenter(), gps: false };
  }

  // Mark options chosen in the Mark a spot section: where ("here" = GPS or map center, "pick" = tap the map)
  // and when (null = now). Both last until changed or the app is reopened.
  let placeMode = 'here', markWhen = null;
  const markTime = () => markWhen || Date.now();

  async function addMarker(type, latlng, time = Date.now()) {
    const m = { id: newId('m'), type, lat: +latlng.lat.toFixed(6), lng: +latlng.lng.toFixed(6), time, note: '' };
    if (COUNTED[type] && type !== 'covey') m.count = 1;
    if (rec && Math.abs(Date.now() - time) < 15 * 6e4) m.trackId = rec.id; // marked (now) while recording a hunt
    markers.push(m);
    await put('markers', m);
    ensureMarks();
    drawMarker(m);
    enrichMark(m).catch(() => {}); // fills in place, habitat, crop and weather in the background
    return m;
  }

  const dated = () => markWhen ? ` for ${when(markWhen)}` : '';
  async function markHere(type) {
    if (placeMode === 'pick') return startPick(type);
    const { latlng, gps } = markPosition();
    await addMarker(type, latlng, markTime());
    $('hunt-panel').hidden = true;
    toast(`${textIcon(type)}${typeOf(type).label} marked${gps ? '' : ' at the map center'}${dated()}`);
  }

  // "Tap the map": the next tap on the map places the mark (app.js hands it over via window.huntPickHandler).
  function startPick(type) {
    $('hunt-panel').hidden = true; $('sheet').hidden = true;
    let bar = $('pick-bar');
    if (!bar) { bar = document.createElement('div'); bar.id = 'pick-bar'; document.body.appendChild(bar); }
    bar.innerHTML = `<span class="emo-inline${pc(type)}">${glyph(type)}</span>
      <span>Tap the map where the <b>${esc(typeOf(type).label.toLowerCase())}</b> was${esc(dated())}</span>
      <button class="btn small secondary" id="pick-cancel">Cancel</button>`;
    bar.hidden = false;
    $('pick-cancel').onclick = stopPick;
    window.huntPickHandler = async (latlng) => {
      stopPick();
      await addMarker(type, latlng, markTime());
      toast(`${textIcon(type)}${typeOf(type).label} marked${dated()}`);
    };
  }
  function stopPick() {
    window.huntPickHandler = null;
    if ($('pick-bar')) $('pick-bar').hidden = true;
  }

  function typeGrid(prefix) {
    return `<div class="type-grid">${Object.entries(TYPES).map(([k, t]) =>
      `<button class="type-btn" data-${prefix}="${k}"><span class="emo${pc(k)}">${glyph(k)}</span>${esc(t.label)}</button>`).join('')}</div>`;
  }

  // Long-press (or right-click) the map to add a mark at that spot.
  function showAddSheet(latlng) {
    clearHighlight();
    L.circleMarker(latlng, { pane: 'highlight', radius: 6, color: '#fff', weight: 2, fillColor: '#ff2d55', fillOpacity: 1 }).addTo(highlight);
    showSheet(`<div class="headline">Add a mark here</div>${typeGrid('add')}`);
    $('sheet-body').querySelectorAll('[data-add]').forEach(b => {
      b.onclick = async () => {
        const type = b.dataset.add;
        await addMarker(type, latlng, markTime());
        clearHighlight();
        $('sheet').hidden = true;
        toast(`${textIcon(type)}${typeOf(type).label} marked${dated()}`);
      };
    });
  }
  map.on('contextmenu', (e) => showAddSheet(e.latlng));

  function showMarker(id) {
    const m = markers.find(x => x.id === id);
    if (!m) return;
    const t = typeOf(m.type);
    const d = m.details || {};
    const track = m.trackId && tracks.find(x => x.id === m.trackId);
    clearHighlight();
    showSheet(`<div class="card" style="--c:${t.color}">
      <div class="kind">Hunt log mark</div>
      <h4><span class="emo-inline${pc(m.type)}">${glyph(m.type)}</span> ${esc(t.label)}${m.count > 1 ? ` × ${m.count}` : ''}</h4>
      ${COUNTED[m.type] ? `<div class="count-row"><span>${COUNTED[m.type]}</span>
          <button class="btn small secondary" id="mk-minus" aria-label="Fewer">−</button>
          <b id="mk-count">${m.count || '—'}</b>
          <button class="btn small secondary" id="mk-plus" aria-label="More">+</button></div>` : ''}
      ${dl([
        ['When', `<span id="mk-when">${esc(when(m.time))} <button class="linkish" id="mk-when-edit">Change</button></span>`],
        ['Where', esc(d.place)],
        ['County', esc(d.county)],
        ['Habitat', d.habitat ? `${esc(d.habitat)} <small>(pheasant model)</small>` : ''],
        ['Crop / cover', esc(d.crop)],
        ['Weather', esc(weatherText(d.weather))],
        ['Hunt', track ? esc(track.name) : ''],
        ['GPS', `${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}`],
      ])}
      ${needsDetails(d) ? `<div class="fine" id="mk-fill-row">${navigator.onLine ? 'Looking up details…' : 'Some details need a signal. Open this mark again when you have one.'}</div>` : ''}
      <textarea id="mk-note" class="text area" placeholder="Add a note (dog work, cover type, wind…)">${esc(m.note)}</textarea>
      <div class="btn-row">
        <button class="btn small" id="mk-save">Save note</button>
        <button class="btn small secondary" id="mk-land">What land is this?</button>
        <button class="btn small secondary" id="mk-move">Move</button>
        <button class="btn small danger" id="mk-del">Delete</button>
      </div>${googleMapsButtons(L.latLng(m.lat, m.lng))}</div>`);
    // Fill in missing details (e.g. a mark made with no signal) and refresh the card.
    if (needsDetails(d) && navigator.onLine && !enrichTried.has(m.id)) {
      enrichTried.add(m.id); // one try per mark per app session, so a failed lookup can't loop
      enrichMark(m).then(() => { if (!$('sheet').hidden && $('mk-note')) showMarker(m.id); }).catch(() => {});
    } else if (needsDetails(d) && $('mk-fill-row')) {
      $('mk-fill-row').textContent = navigator.onLine ? 'Some details weren\'t available for this spot.' : 'Some details need a signal. Open this mark again when you have one.';
    }
    const setCount = async (n) => {
      m.count = Math.max(1, n);
      $('mk-count').textContent = m.count;
      await put('markers', m);
    };
    if ($('mk-minus')) $('mk-minus').onclick = () => setCount((m.count || 1) - 1);
    if ($('mk-plus')) $('mk-plus').onclick = () => setCount((m.count || 0) + 1);
    $('mk-save').onclick = async () => {
      m.note = $('mk-note').value.trim();
      await put('markers', m);
      toast('Note saved');
    };
    $('mk-when-edit').onclick = () => {
      $('mk-when').innerHTML = `<input type="datetime-local" id="mk-when-input" class="text" value="${toLocalInput(m.time)}" max="${toLocalInput(Date.now())}">
        <button class="btn small" id="mk-when-save">Save</button>`;
      $('mk-when-save').onclick = async () => {
        const t = fromLocalInput($('mk-when-input').value);
        if (!t) return toast('Pick a date and time');
        m.time = t;
        if (m.trackId) { const tr = tracks.find(x => x.id === m.trackId); if (!tr || t < tr.start - 9e5 || t > (tr.end || tr.start) + 9e5) delete m.trackId; }
        if (m.details) m.details.weather = null;   // weather was for the old time
        enrichTried.delete(m.id);
        await put('markers', m);
        toast('Date changed');
        render(); showMarker(m.id);
      };
    };
    $('mk-land').onclick = () => identify(L.latLng(m.lat, m.lng));
    $('mk-move').onclick = () => {
      $('sheet').hidden = true;
      markerLayers.get(m.id).dragging.enable();
      toast('Drag the mark to its new spot', 4000);
    };
    $('mk-del').onclick = async () => {
      if (!confirm(`Delete this ${t.label.toLowerCase()} mark?`)) return;
      await del('markers', m.id);
      markers = markers.filter(x => x.id !== m.id);
      markGroup.removeLayer(markerLayers.get(m.id));
      markerLayers.delete(m.id);
      $('sheet').hidden = true;
      toast('Mark deleted');
    };
  }

  // ---------------- Tracks ----------------
  let rec = null, recLine = null, recTimer = null, wakeLock = null, lastPersist = 0;
  const MIN_STEP_M = 8, MAX_ACCURACY_M = 50;

  async function requestWakeLock() {
    try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); }
    catch (e) { /* not supported or denied */ }
    if (wakeLock) wakeLock.addEventListener('release', () => { wakeLock = null; });
  }
  // Save the track in progress often, so little is lost if the phone closes the app.
  let dirty = false;
  function persistRec() {
    if (rec && dirty) { dirty = false; lastPersist = Date.now(); put('tracks', rec); }
  }
  document.addEventListener('visibilitychange', () => {
    if (!rec) return;
    if (document.visibilityState === 'visible') requestWakeLock();
    else persistRec();
  });
  window.addEventListener('pagehide', persistRec);

  function beginRecording() {
    recLine = L.polyline(rec.points.map(p => [p[0], p[1]]), lineStyle(true)).addTo(map);
    startLocating(true);
    requestWakeLock();
    clearInterval(recTimer);
    recTimer = setInterval(updateRecUI, 1000);
    updateRecUI();
  }

  async function startTrack() {
    if (rec) return;
    rec = { id: newId('t'), name: '', start: Date.now(), end: null, points: [], distance: 0, recording: true };
    await put('tracks', rec);
    beginRecording();
    $('hunt-panel').hidden = true;
    toast('Recording your track. Keep the app open.', 4000);
  }

  map.on('locationfound', (e) => {
    if (!rec || e.accuracy > MAX_ACCURACY_M) return;
    const pts = rec.points;
    const last = pts[pts.length - 1];
    if (last) {
      const d = map.distance([last[0], last[1]], e.latlng);
      if (d < MIN_STEP_M) return;
      rec.distance += d;
    }
    pts.push([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6), Date.now()]);
    recLine.addLatLng(e.latlng);
    dirty = true;
    if (Date.now() - lastPersist > 10000) persistRec();
  });

  async function stopTrack() {
    if (!rec) return;
    const t = rec;
    rec = null;
    clearInterval(recTimer);
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    if (recLine) { map.removeLayer(recLine); recLine = null; }
    t.recording = false;
    t.end = Date.now();
    t.name = t.name || `Hunt ${when(t.start)}`;
    if (t.points.length < 2) {
      await del('tracks', t.id);
      toast('Track too short to save');
    } else {
      await put('tracks', t);
      tracks.push(t);
      ensureTracks();
      drawTrack(t);
      toast(`Saved "${t.name}" · ${miles(t.distance)}`, 4000);
      enrichTrack(t).catch(() => {}); // areas walked + weather, in the background
    }
    updateRecUI();
    render();
  }

  function updateRecUI() {
    if (rec && Date.now() - lastPersist > 10000) persistRec();
    const on = !!rec;
    $('rec-pill').hidden = !on;
    $('rec-idle').hidden = on;
    $('rec-live').hidden = !on;
    if ($('hval-track')) $('hval-track').textContent = on ? `● REC ${miles(rec.distance)}` : 'Not recording';
    if (on) {
      const stats = `${miles(rec.distance)} · ${duration(Date.now() - rec.start)}`;
      $('rec-pill').textContent = `● REC  ${stats}`;
      $('rec-stats').textContent = stats;
      $('rec-points').textContent = rec.points.length
        ? `${rec.points.length} GPS points`
        : 'Waiting for a good GPS signal…';
    }
  }

  function trackStats(t) {
    return `${fmtDate(t.start)} · ${miles(t.distance)} · ${duration((t.end || Date.now()) - t.start)}`;
  }

  async function renameTrack(t) {
    const name = prompt('Track name', t.name);
    if (name == null || !name.trim()) return;
    t.name = name.trim().slice(0, 60);
    await put('tracks', t);
    render();
  }

  async function deleteTrack(t) {
    if (!confirm(`Delete track "${t.name}"?`)) return;
    await del('tracks', t.id);
    tracks = tracks.filter(x => x.id !== t.id);
    trackGroup.removeLayer(trackLines.get(t.id));
    trackLines.delete(t.id);
    $('sheet').hidden = true;
    render();
    toast('Track deleted');
  }

  function viewTrack(t) {
    ensureTracks();
    map.fitBounds(trackLines.get(t.id).getBounds(), { padding: [40, 40], maxZoom: 17 });
  }

  /** Areas and counties a track passed through, plus weather at the start. Safe to rerun. */
  async function enrichTrack(t) {
    const pts = t.points;
    // Sample about every 200 m (at most 40 lookups) along the track.
    const samples = [];
    let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) acc += map.distance([pts[i - 1][0], pts[i - 1][1]], [pts[i][0], pts[i][1]]);
      if (i === 0 || i === pts.length - 1 || acc >= 200) { samples.push(L.latLng(pts[i][0], pts[i][1])); acc = 0; }
    }
    const step = Math.max(1, Math.ceil(samples.length / 40));
    const areas = new Set(), counties = new Set(), parcels = new Set();
    for (let i = 0; i < samples.length; i += step) {
      const pl = await placeAt(samples[i]);
      (pl.areas.length ? pl.areas : pl.parcelId ? [`Private parcel ${pl.parcelId}${pl.owner ? ` (${pl.owner})` : ''}`] : [])
        .forEach(a => areas.add(a));
      if (pl.county) counties.add(pl.county);
      if (pl.parcelId) parcels.add(pl.parcelId);
    }
    const weather = await weatherAt(L.latLng(pts[0][0], pts[0][1]), t.start);
    t.details = {
      areas: [...areas].slice(0, 12), counties: [...counties], parcels: parcels.size,
      weather: weather || (t.details && t.details.weather) || null,
      filled: navigator.onLine ? Date.now() : null, // offline: try again (for weather) next time
    };
    await put('tracks', t);
    return t;
  }

  /** Marks made during a track (by link, or by time and place for older/imported tracks). */
  function marksDuring(t) {
    const line = trackLines.get(t.id);
    const b = line ? line.getBounds().pad(0.1) : null;
    return markers.filter(m => m.trackId === t.id ||
      (!m.trackId && m.time >= t.start && m.time <= (t.end || t.start) && (!b || b.contains([m.lat, m.lng]))));
  }
  /** "3 roosters · 2 hens · 1 harvested" style tally (uses bird counts). */
  function birdTally(list) {
    const n = (type) => list.filter(m => m.type === type).reduce((s, m) => s + (m.count || 1), 0);
    const parts = [];
    const add = (v, one, many) => { if (v) parts.push(`${v} ${v === 1 ? one : many}`); };
    add(n('rooster'), 'rooster', 'roosters'); add(n('hen'), 'hen', 'hens');
    add(list.filter(m => m.type === 'covey').length, 'covey', 'coveys');
    add(n('grouse'), 'grouse/chicken', 'grouse/chickens'); add(n('harvest'), 'bird taken', 'birds taken');
    return parts.join(' · ');
  }

  function showTrack(id) {
    const t = tracks.find(x => x.id === id);
    if (!t) return;
    const d = t.details || {};
    const ms = (t.end || t.start) - t.start;
    const mph = ms > 60000 ? (t.distance / 1609.344) / (ms / 3600000) : 0;
    const during = marksDuring(t);
    clearHighlight();
    showSheet(`<div class="card" style="--c:#d63af9">
      <div class="kind">Recorded hunt</div>
      <h4>${esc(t.name)}</h4>
      ${dl([
        ['Started', esc(when(t.start))],
        ['Ended', t.end ? esc(new Date(t.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) : ''],
        ['Distance', miles(t.distance)],
        ['Time', duration(ms)],
        ['Avg pace', mph ? `${mph.toFixed(1)} mph` : ''],
        ['Weather', esc(weatherText(d.weather))],
        ['Birds', esc(birdTally(during)) || (during.length ? '' : 'No birds marked')],
        ['Marks', during.length ? String(during.length) : ''],
        ['Counties', esc((d.counties || []).join(', '))],
      ])}
      ${d.areas && d.areas.length ? `<div class="crop-title small">Ground covered</div>
        <ul class="area-list">${d.areas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      ${!d.filled ? `<div class="fine" id="tr-fill-row">${navigator.onLine ? 'Looking up areas and weather…' : 'Areas and weather fill in when you have a signal.'}</div>` : ''}
      <div class="btn-row">
        <button class="btn small secondary" id="tr-view">Zoom to track</button>
        <button class="btn small secondary" id="tr-rename">Rename</button>
        <button class="btn small danger" id="tr-del">Delete</button>
      </div></div>`);
    if (!d.filled && navigator.onLine && !enrichTried.has(t.id)) {
      enrichTried.add(t.id);
      enrichTrack(t).then(() => { if (!$('sheet').hidden && $('tr-view')) showTrack(t.id); }).catch(() => {});
    }
    $('tr-view').onclick = () => viewTrack(t);
    $('tr-rename').onclick = async () => { await renameTrack(t); showTrack(t.id); };
    $('tr-del').onclick = () => deleteTrack(t);
  }

  // ---------------- Landowner notes (per parcel) ----------------
  const STATUS = {
    none:  { label: 'Not asked yet',      color: '#888888', dash: '6 4' },
    asked: { label: 'Asked, waiting',     color: '#e0a800', dash: '6 4' },
    yes:   { label: 'Permission granted', color: '#2e8b3a', dash: null },
    no:    { label: 'Permission denied',  color: '#d0021b', dash: null },
  };
  const owners = new Map();      // parcel key -> notes record
  const ownerLayers = new Map(); // parcel key -> outline on the map
  const parcelKey = (p) => p.State_PID || `${p.County_ID}-${p.Parcel_ID}`;

  function drawOwner(o) {
    if (ownerLayers.has(o.key)) { layer.removeLayer(ownerLayers.get(o.key)); ownerLayers.delete(o.key); }
    if (!o.geometry) return;
    const s = STATUS[o.status] || STATUS.none;
    const g = L.geoJSON({ type: 'Feature', geometry: o.geometry }, {
      pane: 'hunt', interactive: false,
      style: { color: s.color, weight: 3, dashArray: s.dash, fillColor: s.color, fillOpacity: 0.12 },
    });
    g.addTo(layer);
    ownerLayers.set(o.key, g);
  }

  function editOwner(feature, done) {
    const p = feature.properties;
    const key = parcelKey(p);
    const o = owners.get(key) || { key, status: 'none', name: '', phone: '', notes: '' };
    showSheet(`<div class="card" style="--c:#555">
      <div class="kind">Landowner notes · Parcel ${esc(p.Parcel_ID || p.State_PID)}</div>
      <label class="field">Owner name<input id="ow-name" class="text" value="${esc(o.name)}" maxlength="80"></label>
      <label class="field">Phone<input id="ow-phone" class="text" type="tel" value="${esc(o.phone)}" maxlength="30"></label>
      <label class="field">Permission<select id="ow-status" class="text">
        ${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${s.label}</option>`).join('')}
      </select></label>
      <label class="field">Notes<textarea id="ow-notes" class="text area" placeholder="Rules, gate, where to park, when you asked…">${esc(o.notes)}</textarea></label>
      <div class="btn-row">
        <button class="btn small" id="ow-save">Save</button>
        <button class="btn small secondary" id="ow-cancel">Cancel</button>
        ${owners.has(key) ? '<button class="btn small danger" id="ow-del">Delete notes</button>' : ''}
      </div></div>`);
    $('ow-save').onclick = async () => {
      const rec = Object.assign({}, o, {
        name: $('ow-name').value.trim(), phone: $('ow-phone').value.trim(),
        status: $('ow-status').value, notes: $('ow-notes').value.trim(),
        parcelId: p.Parcel_ID || p.State_PID, county: countyFromFips(p.County_ID),
        geometry: feature.geometry, updated: Date.now(),
      });
      await put('owners', rec);
      owners.set(key, rec);
      if (!settings.hunt) setVisible(true);
      drawOwner(rec);
      toast('Landowner notes saved');
      done();
    };
    $('ow-cancel').onclick = done;
    if ($('ow-del')) $('ow-del').onclick = async () => {
      if (!confirm('Delete your notes for this parcel?')) return;
      await del('owners', key);
      owners.delete(key);
      if (ownerLayers.has(key)) { layer.removeLayer(ownerLayers.get(key)); ownerLayers.delete(key); }
      toast('Notes deleted');
      done();
    };
  }

  // ---------------- Panel ----------------
  function render() {
    const { gps } = markPosition();
    const whereShort = placeMode === 'pick' ? 'Tap the map' : gps ? 'At your GPS spot' : 'At map center';
    if ($('hval-mark')) $('hval-mark').textContent = whereShort + (markWhen ? ' · ' + new Date(markWhen).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
    $('mark-where').textContent = (placeMode === 'pick'
      ? 'Choose the bird below, then tap the map where it happened. Handy for logging a spot after the hunt.'
      : gps ? 'Marks go at your GPS location.'
      : 'Marks go at the center of the map. Turn on location (◎) to mark where you stand, or choose "Tap the map".')
      + (markWhen ? ` Dated ${when(markWhen)}.` : '');
    document.querySelectorAll('#mark-place [data-place]').forEach(b => b.classList.toggle('on', b.dataset.place === placeMode));
    const wi = $('mark-when');
    if (wi && document.activeElement !== wi) { wi.value = toLocalInput(markTime()); wi.max = toLocalInput(Date.now()); }
    if ($('mark-now')) $('mark-now').disabled = !markWhen;

    const ul = $('track-list');
    const list = [...tracks].sort((a, b) => b.start - a.start);
    ul.innerHTML = list.length ? '' : '<li class="fine">No tracks yet.</li>';
    for (const t of list) {
      const li = document.createElement('li');
      const tally = birdTally(marksDuring(t));
      li.innerHTML = `<div><b>${esc(t.name)}</b><small>${esc(trackStats(t))}${tally ? `<br>${esc(tally)}` : ''}</small></div>
        <button class="btn small secondary" data-act="view">View</button>
        <button class="btn small secondary" data-act="ren" aria-label="Rename">✎</button>
        <button class="btn small danger" data-act="del" aria-label="Delete">✕</button>`;
      li.querySelector('[data-act=view]').onclick = () => { $('hunt-panel').hidden = true; viewTrack(t); };
      li.querySelector('[data-act=ren]').onclick = () => renameTrack(t);
      li.querySelector('[data-act=del]').onclick = () => deleteTrack(t);
      ul.appendChild(li);
    }

    const counts = {};
    for (const m of markers) counts[m.type] = (counts[m.type] || 0) + 1;
    $('marker-summary').innerHTML = markers.length
      ? Object.entries(counts).map(([k, n]) => `<span class="emo-inline${pc(k)}">${glyph(k)}</span> ${n}`).join(' &nbsp; ')
      : 'No marks yet.';

    // Season summary: Nebraska upland seasons run fall to winter, so a season starts Sept 1.
    const now = new Date();
    const seasonYear = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    const seasonStart = new Date(seasonYear, 8, 1).getTime();
    const sTracks = tracks.filter(t => t.start >= seasonStart);
    const sMarks = markers.filter(m => m.time >= seasonStart);
    const sum = (type) => sMarks.filter(m => m.type === type).reduce((s, m) => s + (m.count || 1), 0);
    const hours = sTracks.reduce((s, t) => s + ((t.end || t.start) - t.start), 0) / 3600000;
    const days = new Set(sTracks.map(t => new Date(t.start).toDateString())).size;
    const stat = (v, label) => `<div class="season-stat"><b>${v}</b><span>${label}</span></div>`;
    if ($('season-years')) $('season-years').textContent = `${seasonYear}–${String(seasonYear + 1).slice(2)} season (from Sept 1)`;
    $('season-summary').innerHTML =
      stat(days, days === 1 ? 'day out' : 'days out') +
      stat((sTracks.reduce((s, t) => s + t.distance, 0) / 1609.344).toFixed(1), 'miles walked') +
      stat(hours.toFixed(1), 'hours') +
      stat(sum('rooster'), 'roosters') +
      stat(sum('hen'), 'hens') +
      stat(sMarks.filter(m => m.type === 'covey').length, 'coveys') +
      stat(sum('grouse'), 'grouse / chickens') +
      stat(sum('harvest'), 'birds taken') +
      stat(hours >= 0.25 ? (sTracks.flatMap(marksDuring).filter(m => m.type === 'rooster')
        .reduce((s, m) => s + (m.count || 1), 0) / hours).toFixed(1) : '—', 'roosters / hour hunted');

    const hv = (k, t) => { if ($('hval-' + k)) $('hval-' + k).textContent = t; };
    hv('season', `${days} day${days === 1 ? '' : 's'} · ${sum('rooster')} rooster${sum('rooster') === 1 ? '' : 's'}`);
    hv('tracks', tracks.length ? `${tracks.length} hunt${tracks.length === 1 ? '' : 's'}` : 'None yet');
    hv('marks', markers.length ? `${markers.length} mark${markers.length === 1 ? '' : 's'}` : 'None yet');
    hv('backup', 'GPX');

    // Recent marks with their details; tap one to go to it.
    const recent = [...markers].sort((a, b) => b.time - a.time).slice(0, 12);
    const rl = $('recent-marks');
    rl.innerHTML = '';
    for (const m of recent) {
      const d = m.details || {};
      const li = document.createElement('li');
      li.className = 'recent-mark';
      li.innerHTML = `<span class="emo-inline${pc(m.type)}">${glyph(m.type)}</span>
        <div><b>${esc(typeOf(m.type).label)}${m.count > 1 ? ` × ${m.count}` : ''}</b>
          <small>${esc(when(m.time))}${d.place ? ` · ${esc(d.place)}` : d.county ? ` · ${esc(d.county)} Co.` : ''}</small></div>`;
      li.onclick = () => {
        $('hunt-panel').hidden = true;
        ensureMarks();
        map.setView([m.lat, m.lng], Math.max(map.getZoom(), 15));
        showMarker(m.id);
      };
      rl.appendChild(li);
    }
    const perm = [...owners.values()].filter(o => o.status === 'yes').length;
    $('owner-summary').textContent = owners.size
      ? `Landowner notes on ${owners.size} parcel${owners.size === 1 ? '' : 's'} (${perm} with permission).`
      : 'No landowner notes yet. Tap a parcel and choose "Owner notes".';
    $('marks-show').disabled = !markers.length && !tracks.length && !owners.size;
    updateRecUI();
  }

  // ---------------- GPX export / import ----------------
  function toGpx() {
    const iso = (t) => new Date(t).toISOString();
    let out = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="Nebraska Upland Hunter" xmlns="http://www.topografix.com/GPX/1/1">\n';
    const NS = 'xmlns:upland="https://bficenec8.github.io/nebraska-upland-map"';
    for (const m of markers) {
      const d = m.details || {};
      // Readable summary for other apps; full record in <extensions> for re-import here.
      const desc = [m.count > 1 ? `${COUNTED[m.type] || 'Count'}: ${m.count}` : '', m.note, d.place, weatherText(d.weather),
        d.habitat ? `Habitat: ${d.habitat}` : '', d.crop ? `Crop: ${d.crop}` : ''].filter(Boolean).join(' · ');
      out += `  <wpt lat="${m.lat.toFixed(6)}" lon="${m.lng.toFixed(6)}"><time>${iso(m.time)}</time><name>${esc(typeOf(m.type).label)}</name>` +
        `${desc ? `<desc>${esc(desc)}</desc>` : ''}<type>${esc(m.type)}</type>` +
        `<extensions><upland:mark ${NS}>${esc(JSON.stringify(m))}</upland:mark></extensions></wpt>\n`;
    }
    // Landowner notes: a waypoint at the parcel center, with the full record
    // (including the parcel outline) tucked in <extensions> for re-import.
    for (const o of owners.values()) {
      const c = o.geometry ? L.geoJSON(o.geometry).getBounds().getCenter() : null;
      if (!c) continue;
      const summary = [STATUS[o.status] ? STATUS[o.status].label : '', o.phone, o.notes, `Parcel ${o.parcelId || ''} (${o.county || ''} Co.)`]
        .filter(Boolean).join(' · ');
      out += `  <wpt lat="${c.lat.toFixed(6)}" lon="${c.lng.toFixed(6)}"><time>${iso(o.updated || Date.now())}</time>` +
        `<name>${esc(o.name || 'Landowner')}</name><desc>${esc(summary)}</desc><type>landowner</type>` +
        `<extensions><upland:owner xmlns:upland="https://bficenec8.github.io/nebraska-upland-map">${esc(JSON.stringify(o))}</upland:owner></extensions></wpt>\n`;
    }
    for (const t of tracks) {
      const info = { id: t.id, name: t.name, start: t.start, end: t.end, distance: t.distance, details: t.details || null };
      out += `  <trk><name>${esc(t.name)}</name><extensions><upland:track ${NS}>${esc(JSON.stringify(info))}</upland:track></extensions><trkseg>\n`;
      for (const p of t.points) out += `    <trkpt lat="${p[0]}" lon="${p[1]}"><time>${iso(p[2])}</time></trkpt>\n`;
      out += '  </trkseg></trk>\n';
    }
    return out + '</gpx>\n';
  }

  function exportGpx() {
    if (!markers.length && !tracks.length && !owners.size) { toast('Nothing to export yet'); return; }
    const blob = new Blob([toGpx()], { type: 'application/gpx+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `upland-hunt-log-${new Date().toISOString().slice(0, 10)}.gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  const childText = (el, tag) => {
    const c = el.getElementsByTagName(tag)[0];
    return c ? c.textContent.trim() : '';
  };

  async function importGpx(file) {
    const doc = new DOMParser().parseFromString(await file.text(), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length || !doc.getElementsByTagName('gpx').length) {
      toast('That file is not a GPX file'); return;
    }
    const seenMarks = new Set(markers.map(m => `${m.lat.toFixed(5)},${m.lng.toFixed(5)},${m.time}`));
    let nm = 0, nt = 0, no = 0;
    for (const w of doc.getElementsByTagName('wpt')) {
      const lat = parseFloat(w.getAttribute('lat')), lng = parseFloat(w.getAttribute('lon'));
      if (!isFinite(lat) || !isFinite(lng)) continue;
      if (childText(w, 'type') === 'landowner') {
        let o = null;
        try { o = JSON.parse(childText(w, 'upland:owner')); } catch (e) { /* not ours */ }
        if (o && o.key && STATUS[o.status] !== undefined) {
          const existing = owners.get(o.key);
          if (!existing || (o.updated || 0) > (existing.updated || 0)) {
            await put('owners', o);
            owners.set(o.key, o);
            drawOwner(o);
            no++;
          }
          continue;
        }
      }
      const time = Date.parse(childText(w, 'time')) || Date.now();
      if (seenMarks.has(`${lat.toFixed(5)},${lng.toFixed(5)},${time}`)) continue;
      const typeText = childText(w, 'type');
      const type = TYPES[typeText] ? typeText : 'note';
      const name = childText(w, 'name');
      let m;
      let saved = null;
      try { saved = JSON.parse(childText(w, 'upland:mark') || 'null'); } catch (e) { /* plain GPX */ }
      if (saved && saved.type) {
        // Our own export: restore the full record (count, details, notes, hunt link).
        m = Object.assign({}, saved, { id: newId('m'), lat, lng, time, type });
      } else {
        const note = childText(w, 'desc') || (type === 'note' ? name : '');
        m = { id: newId('m'), type, lat, lng, time, note };
      }
      await put('markers', m);
      markers.push(m);
      drawMarker(m);
      nm++;
    }
    for (const trk of doc.getElementsByTagName('trk')) {
      const pts = [...trk.getElementsByTagName('trkpt')]
        .map(p => [parseFloat(p.getAttribute('lat')), parseFloat(p.getAttribute('lon')), Date.parse(childText(p, 'time')) || 0])
        .filter(p => isFinite(p[0]) && isFinite(p[1]));
      if (pts.length < 2) continue;
      const name = (childText(trk, 'name') || 'Imported track').slice(0, 60);
      if (tracks.some(t => t.name === name && t.points.length === pts.length)) continue;
      let distance = 0;
      for (let i = 1; i < pts.length; i++) distance += map.distance([pts[i - 1][0], pts[i - 1][1]], [pts[i][0], pts[i][1]]);
      const start = pts[0][2] || Date.now();
      let info = null;
      try { info = JSON.parse(childText(trk, 'upland:track') || 'null'); } catch (e) { /* plain GPX */ }
      const t = { id: (info && info.id) || newId('t'), name, start, end: pts[pts.length - 1][2] || start, points: pts, distance, recording: false };
      if (info && info.details) t.details = info.details;
      if (info && info.end) t.end = info.end;
      await put('tracks', t);
      tracks.push(t);
      drawTrack(t);
      nt++;
    }
    ensureMarks(); ensureTracks();
    render();
    toast(`Imported ${nm} mark${nm === 1 ? '' : 's'}, ${nt} track${nt === 1 ? '' : 's'}` +
      ` and ${no} landowner note${no === 1 ? '' : 's'}`, 4000);
  }

  // ---------------- Wire up UI ----------------
  if (!settings.huntOpen) settings.huntOpen = { track: true, mark: true };
  document.querySelectorAll('details.hunt-group').forEach(d => {
    d.open = !!settings.huntOpen[d.dataset.hgroup];
    d.addEventListener('toggle', () => { settings.huntOpen[d.dataset.hgroup] = d.open; save(); });
  });
  const openGroup = (k) => { const d = document.querySelector(`details.hunt-group[data-hgroup="${k}"]`); if (d) d.open = true; };
  $('hunt-type-grid').innerHTML = typeGrid('mark');
  $('hunt-type-grid').querySelectorAll('[data-mark]').forEach(b => { b.onclick = () => markHere(b.dataset.mark); });
  document.querySelectorAll('#mark-place [data-place]').forEach(b => { b.onclick = () => { placeMode = b.dataset.place; render(); }; });
  $('mark-when').onchange = (e) => { const t = fromLocalInput(e.target.value); markWhen = t && Date.now() - t > 6e4 ? t : null; render(); };
  $('mark-now').onclick = () => { markWhen = null; render(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && window.huntPickHandler) stopPick(); });
  $('rec-start').onclick = startTrack;
  $('rec-stop').onclick = stopTrack;
  $('rec-pill').onclick = () => { $('hunt-panel').hidden = false; openGroup('track'); render(); };
  $('marks-show').onclick = () => {
    ensureMarks();
    if (layer.getLayers().length) map.fitBounds(layer.getBounds(), { padding: [40, 40], maxZoom: 16 });
    $('hunt-panel').hidden = true;
  };
  $('gpx-export').onclick = exportGpx;
  $('gpx-import').onclick = () => $('gpx-file').click();
  $('gpx-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) {
      try { await importGpx(file); } catch (err) { toast('Could not import: ' + (err.message || err)); }
    }
  };
  $('hunt-on').checked = settings.hunt;
  $('hunt-on').onchange = (e) => setVisible(e.target.checked);
  $('show-marks').onchange = (e) => showGroup('marks', e.target.checked);
  $('show-tracks').onchange = (e) => showGroup('tracks', e.target.checked);

  // ---------------- Startup ----------------
  (async function load() {
    try {
      markers = await getAll('markers');
      const all = await getAll('tracks');
      tracks = all.filter(t => !t.recording);
      markers.forEach(drawMarker);
      tracks.forEach(drawTrack);
      for (const o of await getAll('owners')) { owners.set(o.key, o); drawOwner(o); }
      // A track that was recording when the app closed: keep going.
      const unfinished = all.find(t => t.recording);
      if (unfinished) {
        rec = unfinished;
        beginRecording();
        toast('Still recording your track', 4000);
      }
    } catch (e) {
      console.warn('Hunt log unavailable', e);
    }
    setVisible(settings.hunt);
    showGroup('marks', settings.showMarks, false); showGroup('tracks', settings.showTracks, false);
    updateRecUI();
  })();

  return {
    render, isRecording: () => !!rec, TYPES, STATUS,
    parcelKey, ownerFor: (p) => owners.get(parcelKey(p)) || null, editOwner,
  };
})();

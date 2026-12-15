/* Nebraska Upland Hunter
 * Map of public hunting access (NGPC Public Access Atlas data) plus statewide
 * land parcels. Tap anywhere to identify the access area and parcel there.
 * Areas can be saved for offline use (see offline.js).
 */
'use strict';

// ------------------------------------------------------------------
// Small helpers
// ------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const blank = (v) => v == null || String(v).trim() === '';
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const acres = (v) => (blank(v) ? '' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' ac');
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
function runQuery(q) {
  return new Promise((resolve, reject) => q.run((err, fc) => (err ? reject(err) : resolve(fc))));
}
let toastTimer;
function toast(msg, ms = 3000) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ------------------------------------------------------------------
// Data sources
// ------------------------------------------------------------------
const NGPC = 'https://services5.arcgis.com/IOshH1zLrIieqrNk/arcgis/rest/services/';
const PARCELS_URL = 'https://giscat.ne.gov/enterprise/rest/services/StatewideParcelsExternal/MapServer/0';
const PARCEL_FIELDS = ['OBJECTID', 'State_PID', 'Parcel_ID', 'Situs_Address', 'Legal_Description', 'Twn', 'Sect',
  'Rng', 'Rng_Direction', 'Acres_Deeded', 'GIS_Acres', 'County_ID', 'Property_SubClass', 'Classification_Code', 'Parcel_URL'];

const UPLAND_WORDS = ['pheasant', 'quail', 'grouse', 'prairie chicken', 'partridge'];
// Keep areas that list an upland bird, plus areas with no species list at all
// (most WMAs leave the species field blank, and we don't want to hide them).
const uplandSql = (field) =>
  `(${field} IS NULL OR ${field} IN ('', ' ') OR ` +
  UPLAND_WORDS.map(w => `LOWER(${field}) LIKE '%${w}%'`).join(' OR ') + ')';
const hasUpland = (s) => blank(s) || UPLAND_WORDS.some(w => String(s).toLowerCase().includes(w));

// Public-access layers from Nebraska Game & Parks.
const ACCESS_LAYERS = [
  {
    id: 'ngpc', name: 'Game & Parks lands (WMAs, parks)', color: '#2e8b3a',
    url: NGPC + 'NPGCProperties2023_2024/FeatureServer/268',
    where: "Display2Public = 'Yes'",
    uplandWhere: uplandSql('SpeciesAvailable'), uplandTest: p => hasUpland(p.SpeciesAvailable),
    nameField: 'AreaName', searchable: true,
  },
  {
    id: 'ofw', name: 'Open Fields & Waters (walk-in)', color: '#e0a800',
    url: NGPC + 'OFW_2026_2027_QA_Web_Map_View/FeatureServer/0',
    where: "ProgramBou IS NULL OR ProgramBou NOT LIKE '%Fishing Only%'",
    uplandWhere: "ProgramBou IS NULL OR ProgramBou NOT LIKE '%Turkey Season Only%'",
    uplandTest: p => !/turkey season only/i.test(p.ProgramBou || ''),
  },
  {
    id: 'federal', name: 'Federal & other public lands', color: '#a0522d',
    url: NGPC + 'StateLands/FeatureServer/0',
    where: '1=1', uplandWhere: uplandSql('SpeciesLikelyPresent'), uplandTest: p => hasUpland(p.SpeciesLikelyPresent),
    nameField: 'AreaName', searchable: true,
  },
  {
    id: 'partner', name: 'Conservation partner lands', color: '#7b4fb5',
    url: NGPC + 'Conservation_Partner_Lands/FeatureServer/0',
    where: '1=1', uplandWhere: uplandSql('SpeciesLikelyPresent'), uplandTest: p => hasUpland(p.SpeciesLikelyPresent),
    nameField: 'AreaName', searchable: true,
  },
];

// Nebraska counties in alphabetical order; FIPS code = 2*index + 1.
const COUNTIES = ['Adams','Antelope','Arthur','Banner','Blaine','Boone','Box Butte','Boyd','Brown','Buffalo',
  'Burt','Butler','Cass','Cedar','Chase','Cherry','Cheyenne','Clay','Colfax','Cuming','Custer','Dakota','Dawes',
  'Dawson','Deuel','Dixon','Dodge','Douglas','Dundy','Fillmore','Franklin','Frontier','Furnas','Gage','Garden',
  'Garfield','Gosper','Grant','Greeley','Hall','Hamilton','Harlan','Hayes','Hitchcock','Holt','Hooker','Howard',
  'Jefferson','Johnson','Kearney','Keith','Keya Paha','Kimball','Knox','Lancaster','Lincoln','Logan','Loup',
  'McPherson','Madison','Merrick','Morrill','Nance','Nemaha','Nuckolls','Otoe','Pawnee','Perkins','Phelps',
  'Pierce','Platte','Polk','Red Willow','Richardson','Rock','Saline','Sarpy','Saunders','Scotts Bluff','Seward',
  'Sheridan','Sherman','Sioux','Stanton','Thayer','Thomas','Thurston','Valley','Washington','Wayne','Webster',
  'Wheeler','York'];
const countyFromFips = (code) => {
  const n = parseInt(code, 10);
  return (n % 2 === 1 && COUNTIES[(n - 1) / 2]) || code || '';
};

// Each county assessor's official online parcel search (owner names live there).
// Source: Nebraska Dept. of Revenue, County Assessors and Parcel Search.
const ASSESSOR_URLS = {
  'Adams': 'https://adams.nebraskaassessors.com/', 'Antelope': 'https://schneidergis.co/antelopecone',
  'Arthur': 'https://arthur.gworks.com/', 'Banner': 'https://banner.gworks.com/', 'Blaine': 'https://blaine.gworks.com/',
  'Boone': 'https://boone.gworks.com/', 'Box Butte': 'https://boxbutte.mipsgis.com/', 'Boyd': 'https://boyd.gworks.com/',
  'Brown': 'https://brown.gworks.com/',
  'Buffalo': 'https://beacon.schneidercorp.com/Application.aspx?App=BuffaloCountyNE&PageType=Map',
  'Burt': 'https://burt.gworks.com/', 'Butler': 'https://butler.gworks.com/', 'Cass': 'https://gis-cass.hub.arcgis.com/',
  'Cedar': 'https://cedar.gworks.com/', 'Chase': 'https://chase.gworks.com/',
  'Cherry': 'https://beacon.schneidercorp.com/Application.aspx?AppID=1216&LayerID=36932&PageTypeID=1&PageID=14138',
  'Cheyenne': 'https://cheyenne.gworks.com/', 'Clay': 'https://clay.gworks.com/',
  'Colfax': 'https://beacon.schneidercorp.com/Application.aspx?App=ColfaxCountyNE&PageType=Search',
  'Cuming': 'https://cuming.gworks.com/', 'Custer': 'https://custer.gworks.com/', 'Dakota': 'https://dakota.gworks.com/',
  'Dawes': 'https://dawes.gworks.com/', 'Dawson': 'https://dawson.gworks.com/', 'Deuel': 'https://deuel.gworks.com/',
  'Dixon': 'https://beacon.schneidercorp.com/Application.aspx?AppID=1305&LayerID=44588&PageTypeID=2&PageID=17000',
  'Dodge': 'https://dodge.gworks.com/',
  'Douglas': 'https://beacon.schneidercorp.com/Application.aspx?App=DouglasCountyNE&PageType=Search',
  'Dundy': 'https://dundy.gworks.com/',
  'Fillmore': 'https://beacon.schneidercorp.com/Application.aspx?AppID=1265&LayerID=42728&PageTypeID=2&PageID=15630',
  'Franklin': 'https://franklin.gworks.com/', 'Frontier': 'http://frontier.nebraskaassessors.com/',
  'Furnas': 'https://furnas.gworks.com/', 'Gage': 'https://gage.gworks.com/', 'Garden': 'https://garden.gworks.com/',
  'Garfield': 'https://garfield.gworks.com/', 'Gosper': 'https://schneidergis.co/gospercone',
  'Grant': 'https://grant.gworks.com/', 'Greeley': 'https://greeley.gworks.com/',
  'Hall': 'https://nebraskaassessorsonline.us/search.aspx?county=Hall', 'Hamilton': 'https://hamilton.gworks.com/',
  'Harlan': 'https://harlan.gworks.com/', 'Hayes': 'https://hayes.gworks.com/', 'Hitchcock': 'https://hitchcock.gworks.com/',
  'Holt': 'http://holt.nebraskaassessors.com/', 'Hooker': 'https://hooker.gworks.com/', 'Howard': 'https://howard.gworks.com/',
  'Jefferson': 'https://www.nebraskaassessorsonline.us/search.aspx?county=Jefferson',
  'Johnson': 'https://johnson.gworks.com/', 'Kearney': 'https://kearney.gworks.com/', 'Keith': 'https://keith.gworks.com/',
  'Keya Paha': 'https://keyapaha.gworks.com/', 'Kimball': 'https://kimball.gworks.com/', 'Knox': 'https://knox.gworks.com/',
  'Lancaster': 'http://orion.lancaster.ne.gov/', 'Lincoln': 'https://lincoln.gworks.com/', 'Logan': 'https://logan.gworks.com/',
  'Loup': 'https://loup.gworks.com/', 'Madison': 'https://madison.gworks.com/', 'McPherson': 'https://mcpherson.gworks.com/',
  'Merrick': 'https://merrick.gworks.com/',
  'Morrill': 'https://beacon.schneidercorp.com/Application.aspx?App=MorrillCountyNE&PageType=Search',
  'Nance': 'https://beacon.schneidercorp.com/Application.aspx?AppID=1229&LayerID=39090&PageTypeID=1&PageID=14515',
  'Nemaha': 'https://nemaha.nebraskaassessors.com/', 'Nuckolls': 'https://nuckolls.gworks.com/',
  'Otoe': 'https://otoe.gworks.com/', 'Pawnee': 'https://pawnee.gworks.com/', 'Perkins': 'https://perkins.gworks.com/',
  'Phelps': 'https://phelps.gworks.com/', 'Pierce': 'https://pierce.gworks.com/', 'Platte': 'https://platte.gworks.com/',
  'Polk': 'https://polk.gworks.com/', 'Red Willow': 'https://beacon.schneidercorp.com/',
  'Richardson': 'https://beacon.schneidercorp.com/Application.aspx?AppID=1312&LayerID=44856&PageTypeID=2&PageID=17241',
  'Rock': 'https://rock.gworks.com/', 'Saline': 'https://saline.gworks.com/',
  'Sarpy': 'https://apps.sarpy.gov/CaptureCZ/CAPortal/CAMA/CAPortal/CZ_MainPage.aspx',
  'Saunders': 'https://saunders.gworks.com/',
  'Scotts Bluff': 'https://scottsbluffcountyne.gov/gis-mapping/beacon-gis-map-online/',
  'Seward': 'https://seward.nebraskaassessors.com/', 'Sheridan': 'https://sheridan.gworks.com/',
  'Sherman': 'https://sherman.gworks.com/', 'Sioux': 'https://sioux.gworks.com/',
  'Stanton': 'https://beacon.schneidercorp.com/', 'Thayer': 'https://thayer.nebraskaassessors.com/',
  'Thomas': 'https://thomas.gworks.com/', 'Thurston': 'https://thurston.gworks.com/', 'Valley': 'https://valley.gworks.com/',
  'Washington': 'https://beacon.schneidercorp.com/Application.aspx?App=WashingtonCountyNE&PageType=Search',
  'Wayne': 'https://wayne.gworks.com/', 'Webster': 'https://webster.gworks.com/', 'Wheeler': 'https://wheeler.gworks.com/',
  'York': 'https://maps.camavision.com/yorkne',
};

// Beacon (Schneider) counties support links that open a parcel's record directly.
// App names in the first group come from the counties' official links (Washington
// was tested by hand); the second group follows Beacon's standard naming.
const BEACON_APPS = {
  'Buffalo': 'BuffaloCountyNE', 'Colfax': 'ColfaxCountyNE', 'Douglas': 'DouglasCountyNE',
  'Morrill': 'MorrillCountyNE', 'Washington': 'WashingtonCountyNE',
  'Burt': 'BurtCountyNE', // user says Burt uses Beacon
  // Also listed on Beacon's own home page (standard app names)
  'Antelope': 'AntelopeCountyNE', 'Chase': 'ChaseCountyNE', 'Gosper': 'GosperCountyNE',
  'Jefferson': 'JeffersonCountyNE', 'Madison': 'MadisonCountyNE',
  'Cherry': 'CherryCountyNE', 'Dixon': 'DixonCountyNE', 'Fillmore': 'FillmoreCountyNE', 'Nance': 'NanceCountyNE',
  'Red Willow': 'RedWillowCountyNE', 'Richardson': 'RichardsonCountyNE', 'Scotts Bluff': 'ScottsBluffCountyNE',
  'Seward': 'SewardCountyNE', 'Stanton': 'StantonCountyNE',
};
// Only counties known to be on Beacon get a direct record link (guessing app
// names for other counties led to Beacon error pages, e.g. Thurston).
function parcelRecordUrl(countyName, parcelId) {
  const app = BEACON_APPS[countyName];
  return app && parcelId
    ? `https://beacon.schneidercorp.com/Application.aspx?App=${app}&Layer=Parcels&PageType=Report&KeyValue=${encodeURIComponent(parcelId)}`
    : null;
}
function pasteTip(url) {
  if (/gworks\.com/.test(url)) return 'On the county site, paste it into the search bar at the top and press Enter.';
  if (/nebraskaassessorsonline/.test(url)) return 'On the county site, paste it into the "Parcel #" box and tap search.';
  return 'On the county site, paste it into the parcel search.';
}

const NGPC_AREA_TYPES = {
  WMA: 'Wildlife Management Area', SRA: 'State Recreation Area', SP: 'State Park',
  SHP: 'State Historical Park', TRA: 'Trail', FH: 'Fish Hatchery',
};

// ------------------------------------------------------------------
// Saved settings
// ------------------------------------------------------------------
const saved = JSON.parse(localStorage.getItem('upland-settings') || '{}');
const settings = Object.assign({
  basemap: 'satellite',
  overlays: { ngpc: true, ofw: true, federal: true, partner: true },
  parcels: true,
  uplandOnly: false,
  view: null,
}, saved);
const save = () => localStorage.setItem('upland-settings', JSON.stringify(settings));

// Offline data (loaded from IndexedDB at startup)
let offlineAccess = null;   // { savedAt, layers: { id: FeatureCollection } }
let savedAreas = [];        // [{ id, name, bounds, parcels, ... }]

// ------------------------------------------------------------------
// Map + base layers
// ------------------------------------------------------------------
const map = L.map('map', { zoomControl: false, attributionControl: true });
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ imperial: true, metric: false, position: 'bottomleft' }).addTo(map);

if (settings.view && settings.view.zoom >= 6) map.setView(settings.view.center, settings.view.zoom);
else map.setView([41.5, -99.8], 7); // Nebraska
map.setMinZoom(5);

map.on('moveend', () => {
  const c = map.getCenter();
  settings.view = { center: [c.lat, c.lng], zoom: map.getZoom() };
  save();
});

const esriTile = (svc) => `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
const BASEMAPS = {
  satellite: {
    label: 'Satellite',
    layer: L.layerGroup([
      L.tileLayer(esriTile('World_Imagery'), { maxZoom: 19, attribution: 'Imagery © Esri, Maxar, USDA' }),
      L.tileLayer(esriTile('Reference/World_Transportation'), { maxZoom: 19, opacity: 0.8 }),
      L.tileLayer(esriTile('Reference/World_Boundaries_and_Places'), { maxZoom: 19 }),
    ]),
    parcelColor: '#ffffff',
  },
  usgs: {
    label: 'USGS imagery ⤓', offline: true,
    layer: L.tileLayer(Offline.TILE_SOURCES.usgs, { maxZoom: 19, maxNativeZoom: 16, attribution: 'USGS The National Map' }),
    parcelColor: '#ffffff',
  },
  topo: {
    label: 'Topo ⤓', offline: true,
    layer: L.tileLayer(Offline.TILE_SOURCES.topo, { maxZoom: 19, maxNativeZoom: 16, attribution: 'USGS The National Map' }),
    parcelColor: '#333333',
  },
  streets: {
    label: 'Streets',
    layer: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19, attribution: '© OpenStreetMap contributors' }),
    parcelColor: '#333333',
  },
};

let currentBase = null;
function setBasemap(key) {
  if (currentBase) map.removeLayer(currentBase.layer);
  currentBase = BASEMAPS[key];
  currentBase.layer.addTo(map);
  settings.basemap = key; save();
  document.querySelectorAll('#basemap-list button').forEach(b => b.classList.toggle('on', b.dataset.key === key));
  for (const l of [onlineParcels, localParcels]) if (l) l.setStyle(parcelStyle());
  updateLayerSummaries();
}

// When there's no signal, switch to a base map that can be saved offline.
function ensureOfflineBasemap() {
  if (navigator.onLine || currentBase.offline) return;
  const src = savedAreas.length && savedAreas[0].sources.includes('topo') && !savedAreas[0].sources.includes('usgs') ? 'topo' : 'usgs';
  setBasemap(src);
  toast('No signal: switched to a saved base map');
}

// ------------------------------------------------------------------
// Panes and renderers
// ------------------------------------------------------------------
map.createPane('access');    map.getPane('access').style.zIndex = 410;
map.createPane('parcels');   map.getPane('parcels').style.zIndex = 420;
map.createPane('highlight'); map.getPane('highlight').style.zIndex = 430;
const accessCanvas = L.canvas({ pane: 'access', padding: 0.3 });
const parcelCanvas = L.canvas({ pane: 'parcels', padding: 0.3 });

// ------------------------------------------------------------------
// Public access overlays (live from Game & Parks, or saved copy)
// ------------------------------------------------------------------
function accessWhere(def) {
  return settings.uplandOnly && def.uplandWhere ? `(${def.where}) AND (${def.uplandWhere})` : def.where;
}
const passesFilter = (def, p) => !settings.uplandOnly || !def.uplandTest || def.uplandTest(p || {});

function accessStyle(def) {
  return (feature) => {
    const p = feature.properties || {};
    const turkeyOnly = def.id === 'ofw' && /turkey season only/i.test(p.ProgramBou || '');
    return {
      color: turkeyOnly ? '#888' : def.color, weight: 2, dashArray: turkeyOnly ? '4 4' : null,
      fillColor: turkeyOnly ? '#888' : def.color, fillOpacity: 0.3,
    };
  };
}

function buildAccessLayer(def) {
  const local = offlineAccess && offlineAccess.layers[def.id];
  if (local) {
    return L.geoJSON(local, {
      pane: 'access', renderer: accessCanvas, interactive: false,
      style: accessStyle(def), filter: f => passesFilter(def, f.properties),
    });
  }
  return L.esri.featureLayer({
    url: def.url, where: accessWhere(def), pane: 'access', interactive: false,
    style: accessStyle(def), simplifyFactor: 0.35, precision: 5,
    fields: def.id === 'ofw' ? ['OBJECTID', 'ProgramBou'] : ['OBJECTID'],
  });
}

function refreshAccessLayers() {
  for (const def of ACCESS_LAYERS) {
    if (def.layer) map.removeLayer(def.layer);
    def.layer = buildAccessLayer(def);
    if (settings.overlays[def.id]) def.layer.addTo(map);
  }
}

// ------------------------------------------------------------------
// Parcels: live layer, or saved parcels inside downloaded areas
// ------------------------------------------------------------------
const PARCEL_MIN_ZOOM = 14;
const parcelStyle = () => ({ color: currentBase ? currentBase.parcelColor : '#fff', weight: 1, opacity: 0.8, fill: false });
const onlineParcels = L.esri.featureLayer({
  url: PARCELS_URL, pane: 'parcels', fields: ['OBJECTID'], simplifyFactor: 0.5, precision: 5,
  style: parcelStyle, interactive: false,
});
let localParcels = null;

function rebuildLocalParcels() {
  if (localParcels) map.removeLayer(localParcels);
  const features = savedAreas.flatMap(a => (a.parcels ? a.parcels.features : []));
  localParcels = features.length
    ? L.geoJSON({ type: 'FeatureCollection', features },
      { pane: 'parcels', renderer: parcelCanvas, interactive: false, style: parcelStyle })
    : null;
  updateParcelLayer();
}

function setOnMap(layer, on) {
  if (!layer) return;
  if (on && !map.hasLayer(layer)) layer.addTo(map);
  if (!on && map.hasLayer(layer)) map.removeLayer(layer);
}

function updateParcelLayer() {
  const want = settings.parcels && map.getZoom() >= PARCEL_MIN_ZOOM;
  // Inside a saved area (or with no signal) use the saved parcels: instant, and no signal needed.
  const useLocal = want && !!localParcels && (!navigator.onLine || Offline.areaCovers(savedAreas, map.getBounds()));
  setOnMap(onlineParcels, want && !useLocal);
  setOnMap(localParcels, useLocal);
}
map.on('zoomend moveend', updateParcelLayer);

// ------------------------------------------------------------------
// Lidar elevation (USGS 3DEP, 1 m): contours and shaded relief.
// The server draws these on demand, so each view takes ~10–20 s to load.
// ------------------------------------------------------------------
const ELEV_URL = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';
map.createPane('relief'); map.getPane('relief').style.zIndex = 300; map.getPane('relief').style.pointerEvents = 'none';
map.getPane('relief').style.mixBlendMode = 'multiply'; // darken shadows without graying out the map
map.createPane('lidar');  map.getPane('lidar').style.zIndex = 415;  map.getPane('lidar').style.pointerEvents = 'none';
const LIDAR = {
  off:  { label: 'Off' },
  '2':  { label: '2 ft', fn: 'Preset 2ft Contour Interval', minZoom: 15 },
  '5':  { label: '5 ft', fn: 'Preset 5ft Contour Interval', minZoom: 14 },
  '10': { label: '10 ft', fn: 'Preset 10ft Contour Interval', minZoom: 13 },
};
const RELIEF_MIN_ZOOM = 12;
if (!LIDAR[settings.lidar]) settings.lidar = 'off';
let contourLayer = null, reliefLayer = null, lidarTimer = null;

function elevLayer(fn, pane, opacity) {
  const l = L.esri.imageMapLayer({
    url: ELEV_URL, renderingRule: { rasterFunction: fn }, format: 'png32',
    pane, opacity, attribution: 'USGS 3DEP lidar',
    // The server doesn't always send CORS headers; plain images don't need them.
    useCors: false,
  });
  l._retries = 0;
  l.on('loading', () => { l._busy = true; updateLidarIndicator(); });
  l.on('load', () => { l._busy = false; l._retries = 0; updateLidarIndicator(); });
  // The elevation server sometimes times out when busy: try again a couple of times.
  l.on('error', () => {
    l._busy = false;
    updateLidarIndicator();
    const waits = [3000, 8000, 15000];
    if (l._retries < waits.length && map.hasLayer(l)) {
      const wait = waits[l._retries++];
      l._busy = true; updateLidarIndicator(); // keep showing "Loading lidar…" while we wait to retry
      setTimeout(() => { if (map.hasLayer(l)) l._update(); }, wait);
    } else if (map.hasLayer(l)) {
      toast('USGS lidar server is busy. Move the map to try again.', 4000);
    }
  });
  map.on('moveend', () => { l._retries = 0; });
  return l;
}

function updateLidarIndicator() {
  const busy = [contourLayer, reliefLayer].some(l => l && map.hasLayer(l) && l._busy);
  $('lidar-loading').hidden = !busy;
  clearTimeout(lidarTimer);
  // Don't leave the indicator up forever if the server never answers.
  if (busy) lidarTimer = setTimeout(() => { $('lidar-loading').hidden = true; }, 120000);
}

function updateLidar() {
  const z = map.getZoom();
  const def = LIDAR[settings.lidar];
  const wantContours = !!def.fn && z >= def.minZoom;
  if (contourLayer && (!wantContours || contourLayer._fn !== def.fn)) { map.removeLayer(contourLayer); contourLayer = null; }
  if (wantContours && !contourLayer) {
    contourLayer = elevLayer(def.fn, 'lidar', 0.9);
    contourLayer._fn = def.fn;
    contourLayer.addTo(map);
  }
  const wantRelief = settings.relief && z >= RELIEF_MIN_ZOOM;
  if (wantRelief && !reliefLayer) reliefLayer = elevLayer('Hillshade Multidirectional', 'relief', 0.7);
  setOnMap(reliefLayer, wantRelief);
  updateLidarIndicator();
  updateLayerSummaries();
}
map.on('zoomend', updateLidar);

// ------------------------------------------------------------------
// Land use / land cover
//  - UNL (CALMIT / NE DNR) 2005 Nebraska Land Use: converted to tiles hosted
//    with the app (tiles/landuse2005, zoom 6–12, ~28 m), tap to identify.
//  - USDA NASS Cropland Data Layer (latest year): live WMS images.
// ------------------------------------------------------------------
map.createPane('landcover'); map.getPane('landcover').style.zIndex = 250; map.getPane('landcover').style.pointerEvents = 'none';

// Must match PALETTE in the tile-making script.
const LANDUSE_CLASSES = {
  1: ['Irrigated corn', 'e0a800', 'irr'], 2: ['Irrigated sugar beets', 'a0522d', 'irr'],
  3: ['Irrigated soybeans', '2e7d32', 'irr'], 4: ['Irrigated sorghum', 'c96a1f', 'irr'],
  5: ['Irrigated dry edible beans', '8a5a34', 'irr'], 6: ['Irrigated potatoes', '8d6e63', 'irr'],
  7: ['Irrigated alfalfa', '9b59b6', 'irr'], 8: ['Irrigated small grains', 'b8913e', 'irr'],
  15: ['Irrigated sunflower', 'e07a95', 'irr'],
  18: ['Dryland corn', 'f5d142', 'dry'], 19: ['Dryland soybeans', '5aa54a', 'dry'],
  20: ['Dryland sorghum', 'e8873a', 'dry'], 21: ['Dryland dry edible beans', 'b07d52', 'dry'],
  22: ['Dryland alfalfa', 'c58fd6', 'dry'], 23: ['Dryland small grains (wheat)', 'd9b56a', 'dry'],
  24: ['Dryland sunflower', 'f4a6b8', 'dry'], 16: ['Summer fallow', 'efe6d2', 'dry'],
  9: ['Range, pasture, grass', 'c9d68a', 'nat'], 12: ['Riparian forest & woodland', '1b5e20', 'nat'],
  13: ['Wetlands', '4dd0e1', 'nat'], 11: ['Open water', '3b82f6', 'nat'], 25: ['Barren', 'f5f5dc', 'nat'],
  14: ['Other agricultural land', 'd7ccc8', 'other'], 10: ['Urban', '9e9e9e', 'other'], 17: ['Roads', '6d6d6d', 'other'],
};
const LANDUSE_GROUPS = { irr: 'Irrigated crops', dry: 'Dryland crops', nat: 'Grass, trees, wetlands & water', other: 'Other' };
const LANDUSE_TILES = 'tiles/landuse2005/{z}/{x}/{y}.png';

// UNL/CALMIT Nebraska GAP land cover (1991–93 Landsat, 30 m). Must match PALETTE in tools/make_gap_tiles.py.
const GAP_CLASSES = {
  1: ['Ponderosa pine forest & woodland', '2f5d3a', 'wood'], 2: ['Deciduous forest & woodland', '3f8f3f', 'wood'],
  3: ['Juniper woodland', '4f6d4a', 'wood'], 18: ['Riparian woodland', '1b5e20', 'wood'],
  17: ['Riparian shrubland', '6f9e5a', 'wood'], 4: ['Sandsage shrubland', 'b7a77a', 'wood'],
  5: ['Sandhills upland prairie', 'd8cf8f', 'grass'], 6: ['Lowland tallgrass prairie', '8fbf6a', 'grass'],
  7: ['Upland tallgrass prairie', 'a9cf7a', 'grass'], 8: ['Little bluestem–grama mixedgrass prairie', 'c7c27c', 'grass'],
  9: ['Western wheatgrass mixedgrass prairie', 'b9b88a', 'grass'], 10: ['Western shortgrass prairie', 'e2d6a6', 'grass'],
  16: ['Emergent wetland', '7fdbe6', 'wet'], 15: ['Aquatic bed wetland', '2bb5c9', 'wet'], 13: ['Open water', '3b82f6', 'wet'],
  12: ['Agricultural field', 'e9b949', 'ag'], 14: ['Fallow agricultural field', 'efe1b8', 'ag'],
  11: ['Barren / sand / outcrop', 'f2eee0', 'other'], 19: ['Low-intensity residential', 'b0b0b0', 'other'],
  20: ['High-intensity developed', '707070', 'other'],
};
const GAP_GROUPS = { wood: 'Woodland & shrubland', grass: 'Prairie & grassland', wet: 'Wetlands & water', ag: 'Agriculture', other: 'Other' };
const GAP_TILES = 'tiles/gap/{z}/{x}/{y}.png';

// UNL CSD Native Vegetation of Nebraska (1993 map, 1:1,000,000): pre-settlement vegetation.
// Must match CODES in tools/make_native_veg.py.
const NATIVE_CLASSES = {
  1: ['Lowland tallgrass prairie', '8fbf6a', 'tall'], 2: ['Upland tallgrass prairie', 'a9cf7a', 'tall'],
  3: ['Loess mixed-grass prairie', 'c9c77a', 'mixed'], 4: ['Sandhills mixed-grass prairie', 'd8cf8f', 'mixed'],
  5: ['Sandhills borders mixed-grass prairie', 'cbbf7f', 'mixed'], 6: ['Gravelly mixed-grass prairie', 'b5a98a', 'mixed'],
  7: ['Shale mixed-grass prairie', 'a89f8a', 'mixed'], 8: ['Sandsage mixed-grass prairie', 'b7a77a', 'mixed'],
  9: ['Mixed-grass / shortgrass prairie mosaic', 'e2d6a6', 'mixed'],
  10: ['Upland deciduous forest', '3f8f3f', 'forest'], 11: ['Riparian deciduous forest', '1b5e20', 'forest'],
  12: ['Ponderosa pine forest & savanna', '2f5d3a', 'forest'], 13: ['Red cedar forest & savanna', '6b8e5a', 'forest'],
  14: ['Salt marsh & flats', '8ecfd6', 'wet'],
};
const NATIVE_GROUPS = { tall: 'Tallgrass prairie', mixed: 'Mixed-grass prairie', forest: 'Forest & savanna', wet: 'Wetland' };
const NE_BOUNDS = L.latLngBounds([39.9, -104.2], [43.1, -95.0]);
const NE_BOUNDS_GAP = L.latLngBounds([39.38, -105.0], [43.45, -94.85]);
const BLANK_TILE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
// USDA NASS Cropland Data Layer, served by USDA ARS (CroplandCROS). Time-enabled by year.
const CDL_SVC = 'https://pdi.scinet.usda.gov/image/rest/services/CDL_WM/ImageServer';
let CDL_YEAR = 2025; // newest year, updated from the service's time extent once it loads
const CDL_FIRST_YEAR = 2002; // first year with Nebraska coverage
const cdlTime = (y) => new Date(Date.UTC(y, 0, 1));
/** Year shown on the USDA map layer: the user's pick, or the newest year. */
const cdlMapYear = () => settings.cdlYear || CDL_YEAR;
// Classes worth listing for Nebraska (codes from the CDL attribute table).
const CDL_LEGEND_CODES = {
  'Crops': [1, 5, 4, 24, 6, 42, 41, 21, 28],
  'Hay & idle ground': [36, 37, 61],
  'Grass, trees & wetlands': [176, 152, 141, 142, 143, 190, 195, 111],
  'Other': [121, 122, 123, 124, 131],
};

const LANDCOVER = {
  off: { label: 'Off' },
  unl: {
    label: 'UNL 2005', tiles: LANDUSE_TILES, classes: LANDUSE_CLASSES, groups: LANDUSE_GROUPS,
    tapLabel: 'Land use (UNL 2005)', bounds: NE_BOUNDS,
    note: 'From 2005 Landsat imagery (28.5 m). Fields, CRP and grass have changed since then. Tap the map to see the class at a spot.',
    layer: L.tileLayer(LANDUSE_TILES, {
      pane: 'landcover', minZoom: 6, maxNativeZoom: 12, maxZoom: 19, bounds: NE_BOUNDS,
      attribution: 'Land use 2005: UNL CALMIT / NE DNR',
      errorTileUrl: BLANK_TILE, // tiles that would be empty (outside the state) were never made
    }),
  },
  gap: {
    label: 'GAP 1990s', tiles: GAP_TILES, classes: GAP_CLASSES, groups: GAP_GROUPS,
    tapLabel: 'Land cover (NE GAP)', bounds: NE_BOUNDS_GAP,
    note: 'Nebraska GAP land cover from 1991–93 Landsat (30 m), made for wildlife habitat modeling. Splits grassland into native prairie types, plus woodland and wetland types. Crop fields are one class, and it\'s old. Tap the map to see the class at a spot.',
    layer: L.tileLayer(GAP_TILES, {
      pane: 'landcover', minZoom: 6, maxNativeZoom: 12, maxZoom: 19, bounds: NE_BOUNDS_GAP,
      attribution: 'Land cover: Nebraska GAP, UNL CALMIT',
      errorTileUrl: BLANK_TILE,
    }),
  },
  native: {
    label: 'Native veg', vector: true, url: 'data/native_vegetation.geojson',
    classes: NATIVE_CLASSES, groups: NATIVE_GROUPS, tapLabel: 'Native vegetation', bounds: NE_BOUNDS_GAP,
    note: 'What grew here before settlement, from UNL\'s 1993 Native Vegetation of Nebraska map (1:1,000,000, so borders are broad). Useful for reading soils and where native grass and cover types belong. Dashed outlines mark regions with scattered red cedar or salt marshes. Tap the map to see the type at a spot.',
    layer: null, data: null,
  },
  cdl: {
    label: 'USDA crops', usda: true, bounds: NE_BOUNDS,
    layer: L.esri.imageMapLayer({
      url: CDL_SVC, format: 'png32', pane: 'landcover', useCors: false,
      from: cdlTime(CDL_YEAR), to: cdlTime(CDL_YEAR),
      attribution: 'USDA NASS Cropland Data Layer (via USDA ARS CroplandCROS)',
    }),
  },
};
// ------------------------------------------------------------------
// Pheasant habitat (model): Jorgensen et al. 2014 habitat suitability model,
// the basis of the Berggren Plan priority areas, re-computed statewide from the
// USDA Cropland Data Layer by tools/make_habitat_model.py. Statewide quintiles.
// ------------------------------------------------------------------
const HABITAT_CLASSES = {
  5: ['Great habitat', 'fde725', 'h'], 4: ['Good habitat', '8cc63f', 'h'], 3: ['Fair habitat', '2a9d8f', 'h'],
  2: ['Poor habitat', '3b6e8f', 'h'], 1: ['Very poor habitat', '3b2a63', 'h'],
};
const HABITAT = {
  tiles: 'tiles/habitat/{z}/{x}/{y}.png', classes: HABITAT_CLASSES, groups: { h: 'Predicted pheasant habitat' },
  tapLabel: 'Pheasant habitat (model)', bounds: NE_BOUNDS_GAP,
  layer: L.tileLayer('tiles/habitat/{z}/{x}/{y}.png', {
    pane: 'habitat', minZoom: 6, maxNativeZoom: 12, maxZoom: 19, bounds: NE_BOUNDS_GAP, errorTileUrl: BLANK_TILE,
    attribution: 'Pheasant habitat: estimate from Jorgensen et al. 2014 model (UNL / NGPC) with USDA CDL',
  }),
};
map.createPane('habitat'); map.getPane('habitat').style.zIndex = 260; map.getPane('habitat').style.pointerEvents = 'none';
if (settings.habitatOpacity == null) settings.habitatOpacity = 55;
let habitatMeta = null;
fetch('data/habitat_meta.json').then(r => r.json()).then(m => { habitatMeta = m; renderHabitatLegend(); }).catch(() => {});

function updateHabitat() {
  HABITAT.layer.setOpacity(settings.habitatOpacity / 100);
  setOnMap(HABITAT.layer, !!settings.habitat);
  if ($('habitat-extra')) $('habitat-extra').hidden = !settings.habitat;
  updateLayerSummaries();
}
function renderHabitatLegend() {
  const el = $('habitat-legend');
  if (!el) return;
  el.innerHTML = Object.values(HABITAT_CLASSES)
    .map(([name, hex]) => `<div class="legend-row"><span class="legend-sw" style="background:#${hex}"></span>${esc(name)}</div>`).join('') +
    `<p class="fine">Estimated with the Jorgensen et al. (2014) pheasant habitat model, the science behind the Berggren Plan priority areas, run on USDA ${habitatMeta ? habitatMeta.year : ''} crop data.
     It rates the surrounding landscape (grass, CRP and wetlands within ~½ mile; crops, wheat and trees within ~3 miles), not one field.
     CRP: walk-in CRP from the Public Access Atlas counts exactly; other CRP is estimated from USDA's county CRP totals
     (Grassland CRP left out), spread across each county's grass. The five ratings describe the habitat, not how many birds are there; each covers a fifth of the state. Not an official Game &amp; Parks map.</p>`;
}

if (!LANDCOVER[settings.landcover]) settings.landcover = 'off';
if (!settings.landcoverOpacity) settings.landcoverOpacity = 60;

// Vector land cover maps (small GeoJSON) are loaded the first time they're needed.
const landcoverCanvas = L.canvas({ pane: 'landcover', padding: 0.3 });
function vectorStyle(d) {
  const op = settings.landcoverOpacity / 100;
  return (f) => {
    const hex = (d.classes[f.properties.c] || [, '999999'])[1];
    // Overlay zones (o=1) mark regions with scattered patches, so draw them as a dashed outline.
    if (f.properties.o) return { fillColor: '#' + hex, fillOpacity: op * 0.25, color: '#' + hex, weight: 2, dashArray: '6 4', opacity: 1 };
    return { fillColor: '#' + hex, fillOpacity: op, color: '#' + hex, weight: 0.8, opacity: Math.min(1, op + 0.25) };
  };
}
async function ensureVectorLayer(d) {
  if (d.layer) return d.layer;
  if (!d.loading) {
    d.loading = fetch(d.url).then(r => r.json()).then(fc => {
      // overlay features (o=1) are drawn last so they sit on top
      fc.features.sort((a, b) => (a.properties.o || 0) - (b.properties.o || 0));
      d.data = fc;
      d.layer = L.geoJSON(fc, {
        pane: 'landcover', renderer: landcoverCanvas, interactive: false, style: vectorStyle(d),
        attribution: 'Native vegetation: UNL Conservation & Survey Division (1993)',
      });
      return d.layer;
    }).catch((e) => { d.loading = null; throw e; });
  }
  return d.loading;
}

async function updateLandcover() {
  renderLandcoverLegend();
  updateLayerSummaries();
  if ($('cdl-year-row')) $('cdl-year-row').hidden = settings.landcover !== 'cdl';
  for (const [key, d] of Object.entries(LANDCOVER)) {
    const want = key === settings.landcover;
    if (d.vector) {
      if (want) {
        try { await ensureVectorLayer(d); } catch (e) { toast('Could not load the native vegetation map'); continue; }
        if (settings.landcover !== key) continue; // user switched while loading
        d.layer.setStyle(vectorStyle(d));
      }
      setOnMap(d.layer, want);
      continue;
    }
    if (!d.layer) continue;
    d.layer.setOpacity(settings.landcoverOpacity / 100);
    setOnMap(d.layer, want);
  }
}

function renderLandcoverLegend() {
  const el = $('landcover-legend');
  if (!el) return;
  const d = LANDCOVER[settings.landcover];
  if (d && d.classes) {
    el.innerHTML = Object.entries(d.groups).map(([g, title]) =>
      `<div class="legend-group">${title}</div>` +
      Object.values(d.classes).filter(c => c[2] === g)
        .map(([name, hex]) => `<div class="legend-row"><span class="legend-sw" style="background:#${hex}"></span>${esc(name)}</div>`).join('')
    ).join('') + `<p class="fine">${esc(d.note)}</p>`;
  } else if (settings.landcover === 'cdl') {
    el.innerHTML = '<p class="fine">Loading legend…</p>';
    cdlInfo().then(({ classes }) => {
      if (settings.landcover !== 'cdl') return;
      const latestYear = cdlMapYear();
      const oldNote = latestYear < 2008
        ? ' Years before 2008 lump most grass, pasture and hay together, so expect less detail.' : '';
      el.innerHTML = Object.entries(CDL_LEGEND_CODES).map(([title, codes]) =>
        `<div class="legend-group">${title}</div>` + codes.filter(c => classes[c])
          .map(c => `<div class="legend-row"><span class="legend-sw" style="background:#${classes[c][1]}"></span>${esc(classes[c][0])}</div>`).join('')
      ).join('') + `<p class="fine">USDA's ${latestYear} crop and land cover map (30 m). Pick any year from ${CDL_FIRST_YEAR} to ${CDL_YEAR} above. "Grassland/Pasture" and "Fallow/Idle Cropland" are worth a look for birds. Tap the map to see the crop at a spot.${oldNote}</p>`;
    }).catch(() => { el.innerHTML = '<p class="fine">Legend unavailable (USDA server didn\'t answer).</p>'; });
  } else {
    el.innerHTML = '';
  }
}

// ------------------------------------------------------------------
// Crop cover of a parcel: USDA NASS Cropland Data Layer via USDA ARS's public
// image service (CroplandCROS). computeHistograms counts the 30 m pixels of
// each crop inside the parcel outline, for any year.
// ------------------------------------------------------------------
function fillCdlYearPicker() {
  const sel = $('cdl-year');
  if (!sel) return;
  sel.innerHTML = '';
  for (let y = CDL_YEAR; y >= CDL_FIRST_YEAR; y--) {
    const o = document.createElement('option');
    o.value = y; o.textContent = y === CDL_YEAR ? `${y} (newest)` : String(y);
    sel.appendChild(o);
  }
  sel.value = cdlMapYear();
}

/** Point the USDA map layer, its button and legend at the chosen year. */
function applyCdlYear() {
  const y = cdlMapYear();
  LANDCOVER.cdl.layer.setTimeRange(cdlTime(y), cdlTime(y));
  const btn = document.querySelector('#landcover-list button[data-key="cdl"]');
  if (btn) btn.textContent = `USDA ${y}`;
  if ($('cdl-year')) $('cdl-year').value = y;
  updateLayerSummaries();
  if (settings.landcover === 'cdl') renderLandcoverLegend();
}

let cdlInfoPromise = null;
function cdlInfo() {
  if (!cdlInfoPromise) {
    cdlInfoPromise = Promise.all([
      fetch(CDL_SVC + '?f=json').then(r => r.json()),
      fetch(CDL_SVC + '/rasterAttributeTable?f=json').then(r => r.json()),
    ]).then(([info, rat]) => {
      const hex2 = (n) => Number(n || 0).toString(16).padStart(2, '0');
      const classes = {};
      for (const f of rat.features || []) {
        const a = f.attributes;
        if (a.Value > 0 && a.Class_Names) classes[a.Value] = [a.Class_Names, hex2(a.Red) + hex2(a.Green) + hex2(a.Blue)];
      }
      const end = info.timeInfo && info.timeInfo.timeExtent ? info.timeInfo.timeExtent[1] : Date.UTC(2025, 0, 1);
      const latestYear = new Date(end).getUTCFullYear();
      CDL_YEAR = latestYear;
      if (settings.cdlYear && (settings.cdlYear > latestYear || settings.cdlYear < CDL_FIRST_YEAR)) settings.cdlYear = null;
      fillCdlYearPicker();
      applyCdlYear();
      return { latestYear, classes };
    }).catch((e) => { cdlInfoPromise = null; throw e; });
  }
  return cdlInfoPromise;
}

const cropCache = new Map();
/** [{ name, hex, pct }] sorted by share, for a parcel GeoJSON geometry and year. */
async function cropCover(geometry, year, key) {
  const ck = `${key}|${year}`;
  if (cropCache.has(ck)) return cropCache.get(ck);
  const { classes } = await cdlInfo();
  const geom = L.esri.Util.geojsonToArcGIS(geometry);
  geom.spatialReference = { wkid: 4326 };
  const body = new URLSearchParams({
    geometry: JSON.stringify(geom), geometryType: 'esriGeometryPolygon',
    time: String(Date.UTC(year, 0, 1)), f: 'json',
  });
  const res = await withTimeout(fetch(CDL_SVC + '/computeHistograms', { method: 'POST', body }).then(r => r.json()), 15000);
  const hist = res.histograms && res.histograms[0];
  if (!hist) throw new Error(res.error ? res.error.message : 'no data');
  const base = Math.round(hist.min + 0.5); // bins are 1 wide, starting at value `base`
  const rows = [];
  let total = 0;
  hist.counts.forEach((c, i) => { const v = base + i; if (c > 0 && v > 0) { total += c; rows.push([v, c]); } });
  const out = rows.sort((a, b) => b[1] - a[1])
    .map(([v, c]) => ({ name: (classes[v] || [`Class ${v}`])[0], hex: (classes[v] || [, '999999'])[1], pct: c / total }));
  cropCache.set(ck, out);
  return out;
}

async function fillCropCover(el, parcel) {
  if (!el) return;
  if (!navigator.onLine) { el.innerHTML = '<div class="fine">Crop cover needs a signal.</div>'; return; }
  const p = parcel.properties;
  const key = typeof Hunt !== 'undefined' ? Hunt.parcelKey(p) : (p.State_PID || p.Parcel_ID);
  const acresTotal = Number(p.GIS_Acres || p.Acres_Deeded) || 0;
  try {
    const { latestYear } = await cdlInfo();
    const years = [latestYear, latestYear - 1, latestYear - 2, latestYear - 3];
    const results = await Promise.all(years.map(y => cropCover(parcel.geometry, y, key).catch(() => null)));
    const now = results[0];
    if (!now || !now.length) { el.innerHTML = '<div class="fine">No crop data for this parcel.</div>'; return; }
    const shown = now.filter(r => r.pct >= 0.01).slice(0, 6);
    const bar = now.filter(r => r.pct >= 0.005)
      .map(r => `<span style="width:${(r.pct * 100).toFixed(1)}%;background:#${r.hex}" title="${esc(r.name)}"></span>`).join('');
    const rows = shown.map(r => `<div class="crop-row"><span class="legend-sw" style="background:#${r.hex}"></span>
        <span class="crop-name">${esc(r.name)}</span><span class="crop-pct">${Math.round(r.pct * 100)}%</span>
        ${acresTotal ? `<span class="crop-ac">${Math.round(r.pct * acresTotal)} ac</span>` : ''}</div>`).join('');
    const past = years.slice(1).map((y, i) => {
      const r = results[i + 1];
      if (!r || !r.length) return '';
      return `<div class="crop-past"><b>${y}</b> ${r.filter(x => x.pct >= 0.05).slice(0, 3)
        .map(x => `<span class="legend-sw" style="background:#${x.hex}"></span>${esc(x.name)} ${Math.round(x.pct * 100)}%`).join(' · ')}</div>`;
    }).join('');
    const headline = now.filter(r => r.pct >= 0.05).slice(0, 2)
      .map(r => `${esc(r.name)} ${Math.round(r.pct * 100)}%`).join(' · ') || esc(now[0].name);
    // A dropdown: one-line summary when closed, full breakdown + previous years when open.
    el.innerHTML = `<details class="crop-details" ${settings.cropOpen ? 'open' : ''}>
      <summary><span class="crop-sum-title">Crop cover ${latestYear}</span>
        <span class="crop-sum-text">${headline}</span>
        <span class="crop-bar">${bar}</span></summary>
      ${rows}
      ${past ? `<div class="crop-title small">Previous years</div>${past}` : ''}
      <div class="fine">USDA Cropland Data Layer, ${latestYear}</div>
    </details>`;
    el.querySelector('details').addEventListener('toggle', (e) => { settings.cropOpen = e.target.open; save(); });
  } catch (e) {
    el.innerHTML = '<div class="fine">Crop cover isn\'t available right now (USDA server didn\'t answer).</div>';
  }
}

// Class at a point from one of our hosted class maps (reads the zoom-12 tile
// pixel; same-origin, works offline when cached). Returns { name, hex, label } or null.
const landuseTileCache = new Map();
/** RGBA pixels of one of our hosted 256 px class tiles (cached), or null if the tile doesn't exist. */
async function tilePixels(url) {
  let data = landuseTileCache.get(url);
  if (!data) {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0);
    data = ctx.getImageData(0, 0, 256, 256).data;
    if (landuseTileCache.size > 30) landuseTileCache.delete(landuseTileCache.keys().next().value);
    landuseTileCache.set(url, data);
  }
  return data;
}

/**
 * Pheasant habitat for a whole parcel: reads every zoom-12 habitat pixel (~30 m)
 * whose centre falls inside the parcel. Returns { avg, label, hex, mix: [{name, hex, pct}] } or null.
 */
async function habitatForParcel(feature) {
  const fc = { type: 'FeatureCollection', features: [feature] };
  const b = L.geoJSON(feature).getBounds();
  if (!b.isValid() || !HABITAT.bounds.intersects(b)) return null;
  const z = 12, n = 2 ** z;
  const gx = (lng) => (lng + 180) / 360 * n * 256;
  const gy = (lat) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n * 256; };
  const toLng = (x) => x / (n * 256) * 360 - 180;
  const toLat = (y) => { const t = Math.PI - 2 * Math.PI * y / (n * 256); return 180 / Math.PI * Math.atan(Math.sinh(t)); };
  const x0 = Math.floor(gx(b.getWest())), x1 = Math.ceil(gx(b.getEast()));
  const y0 = Math.floor(gy(b.getNorth())), y1 = Math.ceil(gy(b.getSouth()));
  const byHex = Object.fromEntries(Object.entries(HABITAT_CLASSES).map(([k, c]) => [c[1], { score: +k, name: c[0], hex: c[1] }]));
  const counts = {};
  let total = 0, sum = 0;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const ll = L.latLng(toLat(py + 0.5), toLng(px + 0.5));
      if (!Offline.featuresAt(fc, ll).length) continue;
      const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
      const data = await tilePixels(HABITAT.tiles.replace('{z}', z).replace('{x}', tx).replace('{y}', ty));
      if (!data) continue;
      const i = ((py - ty * 256) * 256 + (px - tx * 256)) * 4;
      if (data[i + 3] === 0) continue;
      const hex = [data[i], data[i + 1], data[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('');
      const c = byHex[hex];
      if (!c) continue;
      counts[c.score] = (counts[c.score] || 0) + 1;
      total++; sum += c.score;
    }
  }
  if (!total) return null;
  const avg = sum / total;
  const overall = HABITAT_CLASSES[Math.min(5, Math.max(1, Math.round(avg)))];
  const mix = Object.entries(counts).sort((a, b) => b[0] - a[0])
    .map(([k, c]) => ({ name: HABITAT_CLASSES[k][0], hex: HABITAT_CLASSES[k][1], pct: c / total }));
  return { avg, label: overall[0], hex: overall[1], mix };
}

async function fillParcelHabitat(el, parcel) {
  if (!el) return;
  try {
    const h = await habitatForParcel(parcel);
    if (!h) { el.innerHTML = '<div class="fine">Pheasant habitat rating not available here (save this area for offline use to see it with no signal).</div>'; return; }
    const bar = h.mix.map(m => `<span style="width:${(m.pct * 100).toFixed(1)}%;background:#${m.hex}" title="${esc(m.name)}"></span>`).join('');
    const mix = h.mix.filter(m => m.pct >= 0.05).map(m => `${Math.round(m.pct * 100)}% ${esc(m.name)}`).join(' · ');
    el.innerHTML = `<div class="ph-row"><span class="ph-title">Pheasant habitat (model)</span>
        <span class="ph-badge" style="background:#${h.hex};color:${h.avg >= 3.5 ? '#2a241b' : '#fff'}">${esc(h.label)}</span></div>
      <div class="crop-bar">${bar}</div>
      <div class="fine">${mix}. Rates the landscape around this parcel (grass, CRP, wetlands within ~½ mile; crops, wheat, trees within ~3 miles).</div>`;
  } catch (e) {
    el.innerHTML = '';
  }
}
async function landuseAt(latlng, key = settings.landcover) {
  const d = typeof key === 'object' ? key : LANDCOVER[key];
  if (d && d.usda) {
    // USDA crop map: ask the image service for the pixel value at this point.
    if (!navigator.onLine) return null;
    try {
      const { classes } = await cdlInfo();
      const latestYear = cdlMapYear(); // the year shown on the map
      const params = new URLSearchParams({
        geometry: JSON.stringify({ x: latlng.lng, y: latlng.lat, spatialReference: { wkid: 4326 } }),
        geometryType: 'esriGeometryPoint', time: String(Date.UTC(latestYear, 0, 1)),
        returnGeometry: 'false', returnCatalogItems: 'false', f: 'json',
      });
      const res = await withTimeout(fetch(`${CDL_SVC}/identify?${params}`).then(r => r.json()), 10000);
      const cls = classes[parseInt(res.value, 10)];
      return cls ? { name: cls[0], hex: cls[1], label: `Crop (USDA ${latestYear})` } : null;
    } catch (e) { return null; }
  }
  if (!d || !d.classes || !d.bounds.contains(latlng)) return null;
  if (d.vector) {
    try { await ensureVectorLayer(d); } catch (e) { return null; }
    const hits = Offline.featuresAt(d.data, latlng);
    const base = hits.filter(f => !f.properties.o).pop();
    const zones = hits.filter(f => f.properties.o).map(f => d.classes[f.properties.c]).filter(Boolean);
    const cls = base && d.classes[base.properties.c];
    if (!cls && !zones.length) return null;
    const zoneText = zones.map(z => `area with scattered ${z[0].toLowerCase().replace(' & savanna', '').replace(' & flats', 'es')}`).join('; ');
    const main = cls || zones[0];
    return { name: cls ? cls[0] + (zoneText ? ` (${zoneText})` : '') : zoneText, hex: main[1], label: d.tapLabel };
  }
  const z = 12, n = 2 ** z;
  const x = (latlng.lng + 180) / 360 * n;
  const r = latlng.lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
  const tx = Math.floor(x), ty = Math.floor(y);
  const url = d.tiles.replace('{z}', z).replace('{x}', tx).replace('{y}', ty);
  try {
    const data = await tilePixels(url);
    if (!data) return null;
    const px = Math.min(255, Math.floor((x - tx) * 256)), py = Math.min(255, Math.floor((y - ty) * 256));
    const i = (py * 256 + px) * 4;
    if (data[i + 3] === 0) return null;
    const hex = [data[i], data[i + 1], data[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('');
    const hit = Object.values(d.classes).find(c => c[1] === hex);
    return hit ? { name: hit[0], hex, label: d.tapLabel } : null;
  } catch (e) {
    return null;
  }
}

setBasemap(BASEMAPS[settings.basemap] ? settings.basemap : 'satellite');

// ------------------------------------------------------------------
// Layers panel
// ------------------------------------------------------------------
for (const [key, b] of Object.entries(BASEMAPS)) {
  const btn = document.createElement('button');
  btn.textContent = b.label; btn.dataset.key = key;
  btn.classList.toggle('on', key === settings.basemap);
  btn.onclick = () => setBasemap(key);
  $('basemap-list').appendChild(btn);
}

for (const [key, d] of Object.entries(LIDAR)) {
  const btn = document.createElement('button');
  btn.textContent = d.label; btn.dataset.key = key;
  btn.classList.toggle('on', key === settings.lidar);
  btn.onclick = () => {
    settings.lidar = key; save();
    document.querySelectorAll('#lidar-list button').forEach(b => b.classList.toggle('on', b.dataset.key === key));
    updateLidar();
    if (d.fn && map.getZoom() < d.minZoom) toast(`Zoom in closer to see ${d.label} contours`);
    else if (d.fn) toast('Lidar contours can take 10–20 seconds to load', 4000);
  };
  $('lidar-list').appendChild(btn);
}
$('relief-on').checked = !!settings.relief;
$('relief-on').onchange = (e) => {
  settings.relief = e.target.checked; save();
  updateLidar();
  if (e.target.checked && map.getZoom() < RELIEF_MIN_ZOOM) toast('Zoom in closer to see shaded relief');
};
updateLidar();

for (const [key, d] of Object.entries(LANDCOVER)) {
  const btn = document.createElement('button');
  btn.textContent = d.label; btn.dataset.key = key;
  btn.classList.toggle('on', key === settings.landcover);
  btn.onclick = () => {
    settings.landcover = key; save();
    document.querySelectorAll('#landcover-list button').forEach(b => b.classList.toggle('on', b.dataset.key === key));
    updateLandcover();
  };
  $('landcover-list').appendChild(btn);
}
$('habitat-on').checked = !!settings.habitat;
$('habitat-on').onchange = (e) => { settings.habitat = e.target.checked; save(); updateHabitat(); };
$('habitat-opacity').value = settings.habitatOpacity;
$('habitat-opacity').oninput = (e) => { settings.habitatOpacity = +e.target.value; save(); updateHabitat(); };
renderHabitatLegend();
updateHabitat();

cdlInfo().catch(() => {}); // learn the newest USDA year (relabels the button, fills the year picker)
fillCdlYearPicker(); applyCdlYear(); // until the service answers, assume the default newest year
$('cdl-year').onchange = (e) => {
  const y = parseInt(e.target.value, 10);
  settings.cdlYear = y === CDL_YEAR ? null : y; // "newest" follows future releases automatically
  save();
  applyCdlYear();
};
$('landcover-opacity').value = settings.landcoverOpacity;
$('landcover-opacity').oninput = (e) => {
  settings.landcoverOpacity = +e.target.value; save();
  updateLandcover();
};
updateLandcover();

for (const def of ACCESS_LAYERS) {
  const row = document.createElement('label');
  row.className = 'row';
  row.innerHTML = `<input type="checkbox" ${settings.overlays[def.id] ? 'checked' : ''}>
    <span class="swatch" style="border-color:${def.color};background:${def.color}55"></span> ${def.name}`;
  row.querySelector('input').onchange = (e) => {
    settings.overlays[def.id] = e.target.checked; save();
    setOnMap(def.layer, e.target.checked);
    updateLayerSummaries();
  };
  $('overlay-list').appendChild(row);
}

$('upland-only').checked = settings.uplandOnly;
updateLayerSummaries();
$('upland-only').onchange = (e) => {
  settings.uplandOnly = e.target.checked; save();
  refreshAccessLayers();
  updateLayerSummaries();
  toast(settings.uplandOnly ? 'Upland focus on' : 'Showing all access areas');
};

$('parcels-on').checked = settings.parcels;
$('parcels-on').onchange = (e) => {
  settings.parcels = e.target.checked; save();
  updateParcelLayer();
  if (e.target.checked && map.getZoom() < PARCEL_MIN_ZOOM) toast('Zoom in closer to see parcel lines');
};

// ------------------------------------------------------------------
// Layers menu dropdowns: show the current setting on each header, remember open/closed.
// ------------------------------------------------------------------
function updateLayerSummaries() {
  try {
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('val-basemap', (BASEMAPS[settings.basemap] || {}).label ? BASEMAPS[settings.basemap].label.replace(' ⤓', '') : '');
    const li = LIDAR[settings.lidar] || LIDAR.off;
    set('val-lidar', settings.lidar === 'off' ? (settings.relief ? 'Relief only' : 'Off') : `${li.label}${settings.relief ? ' + relief' : ''}`);
    set('val-habitat', settings.habitat ? 'On' : 'Off');
    const lcBtn = document.querySelector(`#landcover-list button[data-key="${settings.landcover}"]`);
    set('val-landcover', settings.landcover === 'off' ? 'Off' : (lcBtn ? lcBtn.textContent : ''));
    const on = ACCESS_LAYERS.filter(d => settings.overlays[d.id]).length;
    set('val-access', (on === 0 ? 'Off' : on === ACCESS_LAYERS.length ? `All ${on} on` : `${on} of ${ACCESS_LAYERS.length} on`)
      + (settings.uplandOnly && on ? ' · upland' : ''));
  } catch (e) { /* called before everything is set up */ }
}
if (!settings.layerOpen) settings.layerOpen = {};
document.querySelectorAll('details.layer-group[data-group]').forEach(d => {
  d.open = !!settings.layerOpen[d.dataset.group];
  d.addEventListener('toggle', () => { settings.layerOpen[d.dataset.group] = d.open; save(); });
});

function openPanel(id) {
  for (const p of ['layers-panel', 'offline-panel', 'hunt-panel']) if (p !== id) $(p).hidden = true;
  $(id).hidden = !$(id).hidden;
  onOfflinePanelToggle();
  if (id === 'hunt-panel' && !$(id).hidden && typeof Hunt !== 'undefined') Hunt.render();
}
$('btn-layers').onclick = () => openPanel('layers-panel');
$('btn-offline').onclick = () => openPanel('offline-panel');
if ($('btn-hunt')) $('btn-hunt').onclick = () => openPanel('hunt-panel');
document.querySelectorAll('[data-close]').forEach(b => {
  b.onclick = () => {
    $(b.dataset.close).hidden = true;
    if (b.dataset.close === 'sheet') clearHighlight();
    if (b.dataset.close === 'offline-panel') onOfflinePanelToggle();
  };
});

// ------------------------------------------------------------------
// Info cards for each kind of land
// ------------------------------------------------------------------
function highlightSpecies(text) {
  if (blank(text)) return '';
  return esc(text).split(/,\s*/).map(s =>
    UPLAND_WORDS.some(w => s.toLowerCase().includes(w)) ? `<span class="upland">${s}</span>` : s
  ).join(', ');
}
function linkFrom(v) {
  if (blank(v)) return '';
  const m = String(v).match(/https?:\/\/[^\s"'<>]+/);
  return m ? m[0] : '';
}
function dl(rows) {
  const items = rows.filter(([, v]) => !blank(v)).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  return items ? `<dl>${items}</dl>` : '';
}

// Berggren Plan for Pheasants priority areas, as tagged on Game & Parks' walk-in tracts.
// FOP = "Focus on Pheasants" area, POA = "Pheasant Opportunity Area".
function berggrenAreaName(p) {
  if (p.BerggrenPlan !== 'Yes' || blank(p.FocusArea) || p.FocusArea === 'Not_Applicable') return '';
  return String(p.FocusArea)
    .replace(/_FOP$/, ' Focus on Pheasants').replace(/_POA$/, ' Pheasant Opportunity Area')
    .replace(/_/g, ' ');
}

const CARDS = {
  ngpc(p, def) {
    const type = NGPC_AREA_TYPES[(p.AreaType || '').trim()] || p.AreaType;
    const regs = linkFrom(p.Regulations);
    const site = linkFrom(p.siteurl);
    const parkNote = /^(SP|SRA|SHP)$/.test((p.AreaType || '').trim())
      ? '<div class="note">Hunting in state parks and recreation areas is limited to certain areas and seasons. Check the regulations.</div>' : '';
    return `<div class="card" style="--c:${def.color}">
      <div class="kind">Nebraska Game &amp; Parks · ${esc(type)}</div>
      <h4>${esc(p.AreaName)}</h4>
      ${dl([
        ['Species', highlightSpecies(p.SpeciesAvailable)],
        ['Acres', acres(p.Acres)],
        ['County', esc(p.County)],
        ['District', esc(p.District)],
        ['Regulations', regs ? `<a href="${esc(regs)}" target="_blank" rel="noopener">Atlas page</a>` : ''],
        ['More info', site ? `<a href="${esc(site)}" target="_blank" rel="noopener">Link</a>` : ''],
      ])}${parkNote}</div>`;
  },

  ofw(p, def) {
    const prog = p.ProgramBou || 'Open Fields & Waters';
    const turkey = /turkey season only/i.test(prog);
    const deer = /rifle deer/i.test(prog);
    const special = /special regulations/i.test(prog);
    let note = '<div class="note">Walk-in access. Follow the posted signs and the rules in the Public Access Atlas.</div>';
    if (turkey) note = '<div class="note warn">Open for the <b>spring turkey season only</b>. Not open for upland hunting.</div>';
    else if (deer) note = '<div class="note warn">Closed during the nine-day November rifle deer season.</div>' + note;
    else if (special) note = '<div class="note warn">Special regulations apply to this tract. Check the Atlas before you hunt.</div>';
    const berggren = berggrenAreaName(p);
    return `<div class="card" style="--c:${turkey ? '#888' : def.color}">
      <div class="kind">Open Fields &amp; Waters · walk-in</div>
      <h4>${esc(prog.replace(/^OFW\s*/, ''))}</h4>
      ${berggren ? `<div class="berggren-tag">🐓 Berggren Plan priority area: <b>${esc(berggren)}</b></div>` : ''}
      ${dl([
        ['Acres', acres(p.ContractLandAcres || p.ContractAcres)],
        ['County', esc(p.County)],
        ['District', esc(p.District)],
        ['Contract #', esc(p.ContractNumber2 || p.ContractNu)],
      ])}${note}</div>`;
  },

  federal(p, def) { return otherCard(p, def); },
  partner(p, def) { return otherCard(p, def); },
};

function otherCard(p, def) {
  const site = linkFrom(p.SiteURL);
  const flags = [];
  if (p.NontoxicShotOnly === 'Yes') flags.push('Nontoxic shot only');
  if (p.NoRiflesOrHandguns === 'Yes') flags.push('No rifles or handguns');
  if (p.NoCenterfireOrRimfireRiflesorPi === 'Yes') flags.push('No centerfire/rimfire rifles or pistols');
  if (p.NoTargetShooting === 'Yes') flags.push('No target shooting');
  const phone = blank(p.DistrictManagerPhone) ? '' :
    `<a href="tel:${esc(p.DistrictManagerPhone)}">${esc(p.DistrictManagerPhone)}</a> (${esc(p.DistrictManager)})`;
  return `<div class="card" style="--c:${def.color}">
    <div class="kind">${esc(p.AtlasRepresentation || def.name)}</div>
    <h4>${esc(p.AreaName)}</h4>
    ${dl([
      ['Owner', esc(p.OwnerAgency)],
      ['Species', highlightSpecies(p.SpeciesLikelyPresent)],
      ['Acres', acres(p.Acres)],
      ['County', esc(p.County)],
      ['Location', esc(p.LocationInfo)],
      ['Contact', phone],
      ['More info', site ? `<a href="${esc(site)}" target="_blank" rel="noopener">Website</a>` : ''],
    ])}
    ${flags.length ? `<div class="note warn">${flags.join(' · ')}</div>` : ''}
    ${blank(p.Regulations) ? '' : `<div class="note">${esc(p.Regulations)}</div>`}
  </div>`;
}

function ownerBox(owner) {
  if (!owner) return '';
  const s = Hunt.STATUS[owner.status] || Hunt.STATUS.none;
  return `<div class="owner-box" style="--c:${s.color}">
    <div class="owner-status">${esc(s.label)}</div>
    ${dl([
      ['Owner', esc(owner.name)],
      ['Phone', blank(owner.phone) ? '' : `<a href="tel:${esc(owner.phone)}">${esc(owner.phone)}</a>`],
      ['Notes', esc(owner.notes).replace(/\n/g, '<br>')],
    ])}</div>`;
}

/** "Google Maps" (pin at the spot) and "Directions" buttons. On phones these open the Google Maps app. */
function googleMapsButtons(latlng) {
  if (!latlng) return '';
  const ll = `${latlng.lat.toFixed(6)},${latlng.lng.toFixed(6)}`;
  const view = `https://www.google.com/maps/search/?api=1&query=${ll}`;
  const dir = `https://www.google.com/maps/dir/?api=1&destination=${ll}`;
  return `<div class="btn-row gmaps-row">
    <a class="btn small secondary" href="${view}" target="_blank" rel="noopener">📍 Google Maps</a>
    <a class="btn small secondary" href="${dir}" target="_blank" rel="noopener">🚗 Directions</a>
  </div>`;
}

function parcelCard(p, isPublic, owner, latlng) {
  const trs = [p.Sect && `Sec ${p.Sect}`, p.Twn && `T${p.Twn}N`, p.Rng && `R${p.Rng}${p.Rng_Direction || ''}`]
    .filter(Boolean).join(', ');
  const url = linkFrom(p.Parcel_URL);
  const cls = [p.Property_SubClass, p.Classification_Code].find(v => !blank(v) && !/^\d+$/.test(String(v).trim()));
  const countyName = countyFromFips(p.County_ID);
  const county = esc(countyName);
  const parcelId = p.Parcel_ID || p.State_PID;
  const assessor = url || ASSESSOR_URLS[countyName];
  const direct = parcelRecordUrl(countyName, parcelId);
  const notesBtn = typeof Hunt !== 'undefined'
    ? `<button class="btn small secondary" id="owner-edit">${owner ? 'Edit owner notes' : 'Owner notes'}</button>` : '';
  let buttons, note = '';
  if (direct) {
    // Opens this parcel's record (with owner) on the county site.
    buttons = `<div class="btn-row">
      <a class="btn small" href="${esc(direct)}" target="_blank" rel="noopener">Open owner record</a>
      ${notesBtn}</div>
      ${assessor ? (/beacon\.schneidercorp/.test(assessor)
        ? `<div class="fine">Record didn't open? <a href="${esc(assessor)}" target="_blank" rel="noopener">Search the ${county} County Beacon site</a> for parcel ${esc(parcelId)}.</div>`
        : `<div class="fine">Record didn't open on Beacon? The ${county} County assessor also uses
            <a id="owner-lookup" href="${esc(assessor)}" target="_blank" rel="noopener">${esc(new URL(assessor).hostname)}</a>.
            Tapping it copies parcel ID ${esc(parcelId)}. ${esc(pasteTip(assessor))}</div>`) : ''}`;
  } else {
    buttons = `${assessor && parcelId ? `<div class="pid-row"><span class="pid">${esc(parcelId)}</span>
        <button class="btn small secondary" id="pid-copy">Copy</button></div>` : ''}
      <div class="btn-row">
        ${assessor ? `<a class="btn small" id="owner-lookup" href="${esc(assessor)}" target="_blank" rel="noopener">Look up owner</a>` : ''}
        ${notesBtn}</div>
      ${assessor ? `<div class="fine">Look up owner copies the parcel ID and opens the ${county} County Assessor's site. ${esc(pasteTip(assessor))}</div>` : ''}`;
  }
  if (!isPublic && !owner) {
    note = '<div class="note">You need landowner permission on any land that is not public or walk-in access.</div>';
  }
  return `<div class="card" style="--c:#555">
    <div class="kind">Land parcel</div>
    <h4>Parcel ${esc(p.Parcel_ID || p.State_PID)}</h4>
    ${ownerBox(owner)}
    ${dl([
      ['County', county],
      ['Acres', acres(p.GIS_Acres || p.Acres_Deeded)],
      ['Legal', esc(p.Legal_Description)],
      ['Sec/Twp/Rng', esc(trs)],
      ['Address', esc(p.Situs_Address)],
      ['Class', esc(cls)],
    ])}<div class="parcel-habitat" id="parcel-habitat"><div class="fine">Rating pheasant habitat…</div></div>
    <div class="crop-cover" id="crop-cover"><div class="fine">Loading crop cover…</div></div>${buttons}${googleMapsButtons(latlng)}${note}
  </div>`;
}

// ------------------------------------------------------------------
// Tap to identify (works offline with saved data)
// ------------------------------------------------------------------
const highlight = L.featureGroup().addTo(map);
function clearHighlight() { highlight.clearLayers(); }

/** Returns [{def, p}] of access areas at the point, or null if it can't be checked. */
async function accessAt(latlng) {
  const active = ACCESS_LAYERS.filter(d => settings.overlays[d.id]);
  if (offlineAccess) {
    return active.flatMap(def =>
      Offline.featuresAt(offlineAccess.layers[def.id], latlng)
        .filter(f => passesFilter(def, f.properties))
        .map(f => ({ def, p: f.properties })));
  }
  if (!navigator.onLine) return null;
  let failures = 0;
  const results = await Promise.all(active.map(def =>
    withTimeout(runQuery(L.esri.query({ url: def.url }).intersects(latlng).where(accessWhere(def)).returnGeometry(false)), 10000)
      .then(fc => fc.features.map(f => ({ def, p: f.properties })))
      .catch(() => { failures++; return []; })));
  return failures === active.length && active.length ? null : results.flat();
}

/** Returns a parcel feature, null (none), 'offline' (no saved data), or 'error'. */
async function parcelAt(latlng) {
  const local = () => {
    for (const a of savedAreas) {
      const hit = a.parcels && Offline.featuresAt(a.parcels, latlng)[0];
      if (hit) return hit;
    }
    return null;
  };
  if (Offline.areaCovers(savedAreas, latlng)) {
    const hit = local();
    if (hit) return hit;
  }
  if (!navigator.onLine) return 'offline';
  try {
    const fc = await withTimeout(runQuery(L.esri.query({ url: PARCELS_URL }).intersects(latlng).precision(6)), 10000);
    return fc.features[0] || null;
  } catch (e) {
    return local() || 'error';
  }
}

let identifySeq = 0;
async function identify(latlng) {
  const seq = ++identifySeq;
  $('layers-panel').hidden = true;
  $('search-results').hidden = true;
  clearHighlight();
  L.circleMarker(latlng, { pane: 'highlight', radius: 6, color: '#fff', weight: 2, fillColor: '#b5541c', fillOpacity: 1 }).addTo(highlight);
  showSheet('<div class="status">Looking up this spot…</div>', 'parcel');

  // On phones the info sheet covers the bottom half, so slide the map up.
  if (window.innerWidth < 800) {
    const y = map.latLngToContainerPoint(latlng).y;
    const target = window.innerHeight * 0.25;
    if (y > window.innerHeight * 0.4) map.panBy([0, y - target]);
  }

  const [access, parcel, landuse, habitat] = await Promise.all([
    accessAt(latlng), parcelAt(latlng),
    landuseAt(latlng),
    landuseAt(latlng, HABITAT), // pheasant habitat model rating, shown on every tap
  ]);
  if (seq !== identifySeq) return; // a newer tap happened

  let head, accessHtml = '';
  if (access === null) {
    head = '<div class="headline">⚠️ Can\'t check public access: no connection, and the access data isn\'t saved. Save an area in Offline maps before you lose signal.</div>';
  } else {
    // Show each OFW contract only once (one tract can have several program lines).
    const seen = new Set();
    accessHtml = access.filter(({ def, p }) => {
      const key = def.id === 'ofw' ? `ofw-${p.ContractNumber2 || p.ContractNu}-${p.ProgramBou}` : `${def.id}-${p.OBJECTID}`;
      if (seen.has(key)) return false; seen.add(key); return true;
    }).map(({ def, p }) => CARDS[def.id](p, def)).join('');
    head = access.length
      ? '<div class="headline">✅ Public hunting access found here</div>'
      : '<div class="headline">⛔ No public access mapped here. Assume this is private land.</div>';
  }

  let parcelHtml = '';
  const isFeature = parcel && typeof parcel === 'object';
  const owner = isFeature && typeof Hunt !== 'undefined' ? Hunt.ownerFor(parcel.properties) : null;
  if (parcel === 'error') parcelHtml = '<div class="status">Parcel lookup failed. Check your connection.</div>';
  else if (parcel === 'offline') parcelHtml = '<div class="status">No signal, and parcels aren\'t saved for this spot.</div>';
  else if (isFeature) {
    parcelHtml = parcelCard(parcel.properties, !!(access && access.length), owner, latlng);
    L.geoJSON(parcel, { pane: 'highlight', style: { color: '#ff5a1f', weight: 3, fill: false } }).addTo(highlight);
  }

  // Private land you've noted permission for (or been turned down on).
  if (owner && access && !access.length) {
    if (owner.status === 'yes') head = '<div class="headline">🤝 Private land: you have permission (from your owner notes)</div>';
    else if (owner.status === 'no') head = '<div class="headline">⛔ Private land: permission denied (from your owner notes)</div>';
  }

  // With a parcel, the habitat rating goes on the parcel card (whole-parcel); otherwise show the spot rating here.
  const landuseHtml = [isFeature ? null : habitat, landuse].filter(Boolean).map(l =>
    `<div class="landuse-line"><span class="legend-sw" style="background:#${l.hex}"></span>
        ${esc(l.label)}: <b>${esc(l.name)}</b></div>`).join('');

  showSheet(head + landuseHtml + accessHtml + parcelHtml, 'parcel');

  if (isFeature) {
    const p = parcel.properties;
    const id = p.Parcel_ID || p.State_PID;
    const copyId = (quiet) => {
      if (!id) return;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(id).then(
          () => toast(`Parcel ID ${id} copied${quiet ? '' : '. Paste it into the county\'s search.'}`, 5000),
          () => toast(`Search the county site for parcel ID ${id}`, 6000));
      } else {
        toast(`Search the county site for parcel ID ${id}`, 6000);
      }
    };
    // The link itself opens the county site in a new tab; we just copy the ID first.
    if ($('owner-lookup')) $('owner-lookup').onclick = () => copyId(false);
    if ($('pid-copy')) $('pid-copy').onclick = () => copyId(true);
    const edit = $('owner-edit');
    if (edit) edit.onclick = () => Hunt.editOwner(parcel, () => identify(latlng));
    // Crop cover loads after the card is shown (needs a signal). If a newer tap
    // replaces the card first, this just fills the old, detached element.
    fillCropCover($('crop-cover'), parcel);
    fillParcelHabitat($('parcel-habitat'), parcel);
  }
}

function showSheet(html, kind) {
  // The map-tap land lookup gets the painted "Parcel Viewer" ribbon; other cards keep the plain header.
  $('sheet').classList.toggle('parcel-view', kind === 'parcel');
  $('sheet-body').innerHTML = html;
  $('sheet').hidden = false;
  $('sheet').scrollTop = 0;
}

map.on('click', (e) => {
  // While the hunt log is waiting for "tap the map where the bird was", that tap places the mark instead.
  if (window.huntPickHandler) { window.huntPickHandler(e.latlng); return; }
  identify(e.latlng);
});

// ------------------------------------------------------------------
// Search public areas by name
// ------------------------------------------------------------------
let searchTimer;
$('search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const text = e.target.value.trim();
  if (text.length < 2) { $('search-results').hidden = true; return; }
  searchTimer = setTimeout(() => doSearch(text), 350);
});

async function searchFeatures(text) {
  const searchable = ACCESS_LAYERS.filter(d => d.searchable);
  if (offlineAccess) {
    const t = text.toLowerCase();
    return searchable.flatMap(def => ((offlineAccess.layers[def.id] || {}).features || [])
      .filter(f => String(f.properties[def.nameField] || '').toLowerCase().includes(t))
      .slice(0, 15).map(f => ({ def, f })));
  }
  const safe = text.replace(/'/g, "''").toLowerCase();
  const jobs = searchable.map(def =>
    runQuery(L.esri.query({ url: def.url })
      .where(`(${def.where}) AND LOWER(${def.nameField}) LIKE '%${safe}%'`)
      .fields(['OBJECTID', def.nameField, 'County']).precision(4).limit(15))
      .then(fc => fc.features.map(f => ({ def, f })))
      .catch(() => []));
  return (await Promise.all(jobs)).flat();
}

async function doSearch(text) {
  const results = (await searchFeatures(text)).slice(0, 25);
  const ul = $('search-results');
  ul.innerHTML = '';
  if (!results.length) {
    ul.innerHTML = `<li><small>${navigator.onLine || offlineAccess ? 'No matching public areas' : 'No signal: save access data in Offline maps to search offline'}</small></li>`;
  }
  for (const { def, f } of results) {
    const li = document.createElement('li');
    li.tabIndex = 0;
    li.innerHTML = `${esc(f.properties[def.nameField])}<small>${esc(f.properties.County)} County · ${esc(def.name)}</small>`;
    li.onclick = () => {
      ul.hidden = true;
      $('search').blur();
      map.fitBounds(L.geoJSON(f).getBounds(), { maxZoom: 15, padding: [30, 30] });
      clearHighlight();
      L.geoJSON(f, { pane: 'highlight', style: { color: '#ff5a1f', weight: 3, fill: false } }).addTo(highlight);
    };
    li.onkeydown = (ev) => { if (ev.key === 'Enter') li.onclick(); };
    ul.appendChild(li);
  }
  ul.hidden = false;
}

// ------------------------------------------------------------------
// GPS location
// ------------------------------------------------------------------
let locMarker = null, locCircle = null, following = false, watching = false;
let lastFix = null; // { latlng, accuracy, time } of the most recent GPS fix

function startLocating(follow = true) {
  if (!watching) {
    watching = true;
    map.locate({ watch: true, enableHighAccuracy: true, setView: false });
    toast('Finding your location…');
  }
  if (follow) following = true;
  updateLocateButton();
}

$('btn-locate').onclick = () => {
  if (!watching) {
    startLocating(true);
  } else if (!following) {
    following = true;
    if (locMarker) map.setView(locMarker.getLatLng(), Math.max(map.getZoom(), 15));
  } else if (typeof Hunt !== 'undefined' && Hunt.isRecording()) {
    following = false;
    toast('Location stays on while a track is recording');
  } else {
    // Third tap: stop tracking.
    map.stopLocate(); watching = false; following = false; lastFix = null;
    if (locMarker) { map.removeLayer(locMarker); map.removeLayer(locCircle); locMarker = locCircle = null; }
    toast('Location off');
  }
  updateLocateButton();
};

function updateLocateButton() {
  $('btn-locate').classList.toggle('active', watching);
  $('btn-locate').classList.toggle('following', watching && following);
}

let firstFix = true;
map.on('locationfound', (e) => {
  lastFix = { latlng: e.latlng, accuracy: e.accuracy, time: Date.now() };
  if (!locMarker) {
    locCircle = L.circle(e.latlng, { radius: e.accuracy, color: '#1a73e8', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
    locMarker = L.circleMarker(e.latlng, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map);
    locMarker.on('click', (ev) => { L.DomEvent.stopPropagation(ev); identify(locMarker.getLatLng()); });
  } else {
    locMarker.setLatLng(e.latlng); locCircle.setLatLng(e.latlng).setRadius(e.accuracy);
  }
  if (following) map.setView(e.latlng, firstFix ? Math.max(map.getZoom(), 15) : map.getZoom());
  if (firstFix) { firstFix = false; toast('Tap the blue dot to see what land you are on'); }
});
map.on('locationerror', (e) => {
  toast('Could not get location: ' + e.message);
  watching = following = false; updateLocateButton();
});
map.on('dragstart', () => { if (following) { following = false; updateLocateButton(); } });

// ------------------------------------------------------------------
// Offline maps panel
// ------------------------------------------------------------------
const areaOutlines = L.featureGroup();
let downloadCtrl = null;

function selectedSources() {
  return [$('dl-usgs').checked && 'usgs', $('dl-topo').checked && 'topo',
    $('dl-landuse').checked && 'landuse', $('dl-gap').checked && 'gap', $('dl-habitat').checked && 'habitat'].filter(Boolean);
}
const selectedMaxZoom = () => ($('dl-low').checked ? 15 : 16);
function viewBounds() {
  const b = map.getBounds();
  return [[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]];
}

function updateEstimate() {
  if ($('offline-panel').hidden || downloadCtrl) return;
  const sources = selectedSources();
  const btn = $('dl-go');
  if (!sources.length) {
    $('dl-estimate').textContent = 'Pick at least one map type.';
    btn.disabled = true; return;
  }
  const est = Offline.estimate(viewBounds(), sources, selectedMaxZoom());
  if (est.tooBig) {
    $('dl-estimate').innerHTML = `The area on screen is too big (${est.tiles.toLocaleString()} map tiles). <b>Zoom in</b> to the area you'll hunt, or pick "Smaller download".`;
    btn.disabled = true;
  } else {
    $('dl-estimate').textContent = `Area on screen: about ${est.tiles.toLocaleString()} map tiles (~${Math.max(1, est.mb)} MB) plus parcels.`;
    btn.disabled = false;
  }
}
['dl-usgs', 'dl-topo', 'dl-landuse', 'dl-gap', 'dl-habitat', 'dl-low'].forEach(id => $(id).addEventListener('change', updateEstimate));
map.on('moveend', updateEstimate);

function onOfflinePanelToggle() {
  const open = !$('offline-panel').hidden;
  setOnMap(areaOutlines, open);
  if (open) { renderOfflinePanel(); updateEstimate(); }
}

function drawAreaOutlines() {
  areaOutlines.clearLayers();
  for (const a of savedAreas) {
    L.rectangle(a.bounds, { pane: 'highlight', color: '#1a73e8', weight: 2, dashArray: '6 6', fill: false, interactive: false })
      .addTo(areaOutlines);
  }
}

async function renderOfflinePanel() {
  drawAreaOutlines();
  const ul = $('area-list');
  ul.innerHTML = savedAreas.length ? '' : '<li class="fine">No saved areas yet.</li>';
  for (const a of savedAreas) {
    const li = document.createElement('li');
    const maps = a.sources.map(s => ({ usgs: 'imagery', topo: 'topo', landuse: 'land use', gap: 'GAP', habitat: 'habitat' }[s] || s)).join(' + ');
    const warn = [a.failedTiles ? `${a.failedTiles} tiles missing` : '', a.parcelError ? 'parcels not saved' : '']
      .filter(Boolean).join(', ');
    li.innerHTML = `<div><b>${esc(a.name)}</b><small>${fmtDate(a.savedAt)} · ${maps} · ${a.parcelCount.toLocaleString()} parcels
      ${warn ? `<br><span class="warn-text">${esc(warn)}. Download again to fill in.</span>` : ''}</small></div>
      <button class="btn small secondary" data-act="go">View</button>
      <button class="btn small danger" data-act="del">Delete</button>`;
    li.querySelector('[data-act=go]').onclick = () => map.fitBounds(a.bounds);
    li.querySelector('[data-act=del]').onclick = async () => {
      if (!confirm(`Delete saved area "${a.name}"? You can download it again later.`)) return;
      await Offline.deleteArea(a.id);
      await loadSavedAreas();
      renderOfflinePanel();
      toast('Area deleted');
    };
    ul.appendChild(li);
  }

  $('access-status').textContent = offlineAccess
    ? `Saved ${fmtDate(offlineAccess.savedAt)}. All Atlas layers for the whole state work offline.`
    : 'Not saved yet. It is saved automatically with your first area.';
  $('access-update').textContent = offlineAccess ? 'Update access data' : 'Save access data now';

  const info = await Offline.storageInfo();
  $('storage-status').textContent = info
    ? `Storage used on this device: ${info.usedMb} MB${info.persisted ? '' : ' (install the app to your home screen so your phone keeps the saved maps)'}`
    : '';
}

function setDownloading(on) {
  $('dl-go').hidden = on;
  $('dl-progress').hidden = !on;
  $('access-update').disabled = on;
}
function progress(text, frac) {
  $('dl-status').textContent = text;
  $('dl-bar').style.width = Math.round((frac || 0) * 100) + '%';
}

const accessDefs = () => ACCESS_LAYERS.map(d => ({ id: d.id, url: d.url, where: d.where }));

async function saveAccessData(signal) {
  offlineAccess = await Offline.downloadAccess(accessDefs(), signal,
    (i, n) => progress(`Saving public access data (${i + 1} of ${n})…`, i / n));
  refreshAccessLayers();
}

$('dl-go').onclick = async () => {
  const sources = selectedSources();
  if (!sources.length) return;
  const bounds = viewBounds();
  const name = $('dl-name').value.trim() || `Area saved ${fmtDate(Date.now())}`;
  downloadCtrl = new AbortController();
  const signal = downloadCtrl.signal;
  setDownloading(true);
  Offline.requestPersist();
  try {
    if (!offlineAccess) await saveAccessData(signal);
    progress('Saving parcels…', 0);
    const area = await Offline.downloadArea({
      name, bounds, sources, maxZoom: selectedMaxZoom(), parcelsUrl: PARCELS_URL, parcelFields: PARCEL_FIELDS, signal,
      onProgress: (s) => {
        if (s.stage === 'parcels') progress(`Saving parcels… ${s.done.toLocaleString()}`, 0.02);
        else progress(`Saving map tiles… ${s.done.toLocaleString()} of ${s.total.toLocaleString()}`, s.done / s.total);
      },
    });
    await loadSavedAreas();
    $('dl-name').value = '';
    toast(area.failedTiles || area.parcelError
      ? 'Saved, but some pieces failed. Download again to fill in.'
      : `Saved "${area.name}". Use USGS imagery or Topo when you have no signal.`, 5000);
  } catch (e) {
    toast(e.name === 'AbortError' ? 'Download cancelled' : 'Download failed: ' + (e.message || e), 5000);
  } finally {
    downloadCtrl = null;
    setDownloading(false);
    renderOfflinePanel();
    updateEstimate();
  }
};
$('dl-cancel').onclick = () => downloadCtrl && downloadCtrl.abort();

$('access-update').onclick = async () => {
  downloadCtrl = new AbortController();
  setDownloading(true);
  try {
    await saveAccessData(downloadCtrl.signal);
    toast('Public access data saved');
  } catch (e) {
    toast(e.name === 'AbortError' ? 'Cancelled' : 'Could not save access data: ' + (e.message || e), 5000);
  } finally {
    downloadCtrl = null;
    setDownloading(false);
    renderOfflinePanel();
    updateEstimate();
  }
};

async function loadSavedAreas() {
  savedAreas = (await Offline.listAreas()).sort((a, b) => b.savedAt - a.savedAt);
  rebuildLocalParcels();
  drawAreaOutlines();
}

// ------------------------------------------------------------------
// Connection changes
// ------------------------------------------------------------------
window.addEventListener('offline', () => {
  toast('No signal: using saved maps and data');
  ensureOfflineBasemap();
  updateParcelLayer();
});
window.addEventListener('online', () => { toast('Back online'); updateParcelLayer(); });

// ------------------------------------------------------------------
// Startup
// ------------------------------------------------------------------
(async function start() {
  try {
    offlineAccess = (await Offline.getAccess()) || null;
    await loadSavedAreas();
  } catch (e) {
    console.warn('Offline data unavailable', e);
  }
  refreshAccessLayers();
  ensureOfflineBasemap();
})();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

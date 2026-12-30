'use strict';

const $ = id => document.getElementById(id);
const MUNICH_CENTER = [48.1374, 11.5755];
const MODE_COLORS = {
  walking: '#6d28d9',
  'e-scooter': '#c92a2a',
  bicycle: '#0065bd'
};
const MODE_LABELS = {
  walking: 'Walking',
  'e-scooter': 'E-Scooter',
  bicycle: 'Bicycle'
};
const MODES = ['walking', 'bicycle', 'e-scooter'];
const TIMES = [5, 10, 15];
const CATEGORIES = Array.from($('category').options).map(o => o.value);

let points = [], polygons = [], rows = [];
let thesisSummary = null, districtsGeo = null;
let activeScenario = 'm30';
let map, pointLayer, polyLayer;
let eqMap, eqLayer, eqSelectedDistrict = null;

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
}

function fmt(n, decimals = 0) {
  if (n == null || !Number.isFinite(Number(n))) return 'N/A';
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

// Initialize Mobility Point Explorer map
if (window.L) {
  map = L.map('map', { scrollWheelZoom: false }).setView(MUNICH_CENTER, 11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  polyLayer = L.layerGroup().addTo(map);
  pointLayer = L.layerGroup().addTo(map);

  if ($('equity-map')) {
    eqMap = L.map('equity-map', { scrollWheelZoom: false }).setView(MUNICH_CENTER, 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(eqMap);
    eqLayer = L.layerGroup().addTo(eqMap);
  }
} else if ($('map')) {
  $('map').textContent = 'Map library could not load. Connect to the internet and reload this page.';
}

const selected = () => ({
  mode: $('mode').value,
  time: Number($('time').value),
  category: $('category').value,
  district: $('district-filter') ? $('district-filter').value : 'all',
  point: $('point').value
});

const message = t => { if ($('upload-message')) $('upload-message').textContent = t; };

function getPointDistrict(pointId) {
  const hit = points.find(f => String(f.properties.point_id) === String(pointId));
  return hit ? (hit.properties.district || '') : '';
}

function matchesFilter(p, s) {
  if (s.point !== 'all') return String(p.point_id) === s.point;
  if (s.district !== 'all') return getPointDistrict(p.point_id) === s.district;
  return true;
}

function drawChart(id, labels, values, barClasses, highlightIdx) {
  const el = $(id);
  el.replaceChildren();
  if (values.every(v => v === null)) {
    el.className = 'empty-chart';
    el.textContent = rows.length ? 'Select a single Mobility Point or All Mobility Points' : 'Awaiting comparison CSV';
    return;
  }
  el.className = '';
  const max = Math.max(1, ...values.filter(v => v !== null));
  labels.forEach((label, i) => {
    const row = document.createElement('div');
    row.className = 'barrow';
    const name = document.createElement('span');
    name.textContent = label;
    if (highlightIdx === i) name.style.fontWeight = '750';
    const track = document.createElement('div');
    track.className = 'bartrack';
    const fill = document.createElement('div');
    const cls = barClasses ? barClasses[i] : '';
    fill.className = `barfill ${cls}`.trim();
    fill.style.width = (values[i] === null ? 0 : values[i] / max * 100) + '%';
    track.append(fill);
    const val = document.createElement('span');
    val.className = 'bar-val';
    val.textContent = values[i] === null ? 'N/A' : fmt(values[i]);
    row.append(name, track, val);
    el.append(row);
  });
}

function lookup(s) {
  if (s.point === 'all' && s.district !== 'all') {
    const mpIds = new Set(points.filter(f => f.properties.district === s.district).map(f => String(f.properties.point_id)));
    if (!mpIds.size) return null;
    const hits = rows.filter(r => r.mode === s.mode && Number(r.minutes) === s.time && r.category === s.category && mpIds.has(String(r.point_id)));
    if (!hits.length) return null;
    return hits.reduce((acc, r) => acc + Number(r.amenity_count), 0);
  }
  const hit = rows.filter(r => r.mode === s.mode && Number(r.minutes) === s.time && r.category === s.category && String(r.point_id) === s.point);
  return hit.length === 1 ? Number(hit[0].amenity_count) : null;
}

function buildPopup(p) {
  const badges = [];
  if (p.bike_sharing === 'Ja') badges.push('Bike Sharing');
  if (p.scooter_sharing === 'Ja') badges.push('E-Scooter');
  if (p.cargo_bike === 'Ja') badges.push('Cargo Bike');
  if (p.moped_sharing === 'Ja') badges.push('Moped');
  if (p.mvg_rad === 'Ja') badges.push('MVG Rad');
  return `<div class="popup-box">
    <strong>${esc(p.name || 'MP ' + p.point_id)}</strong>
    <div class="p-meta">${esc(p.district || 'Munich')}${p.year ? ' · Est. ' + esc(p.year) : ''}<br>${esc(p.address || '')}</div>
    <div class="popup-badges">${badges.map(b => `<span>${esc(b)}</span>`).join('')}</div>
  </div>`;
}

function render(fitToSelection = false) {
  const s = selected();
  const visiblePolys = polygons.filter(f => {
    const p = f.properties;
    return p.mode === s.mode && Number(p.minutes) === s.time && matchesFilter(p, s);
  });
  const visiblePoints = points.filter(f => matchesFilter(f.properties, s));

  if (map) {
    pointLayer.clearLayers();
    polyLayer.clearLayers();
    const color = MODE_COLORS[s.mode] || '#147b7a';
    const geoPolys = L.geoJSON(visiblePolys, {
      style: {
        color,
        weight: s.point !== 'all' ? 2.5 : 1.3,
        opacity: s.point !== 'all' ? 0.95 : 0.72,
        fillColor: color,
        fillOpacity: s.point !== 'all' ? 0.24 : 0.13
      }
    }).addTo(polyLayer);

    const geoPts = L.geoJSON(visiblePoints, {
      pointToLayer: (f, latlng) => {
        const isSel = s.point === String(f.properties.point_id);
        return L.circleMarker(latlng, {
          radius: isSel ? 6 : 3.5,
          color: '#fff',
          weight: isSel ? 1.5 : 1,
          fillColor: isSel ? '#c92a2a' : '#1b2a3a',
          fillOpacity: 1
        });
      },
      onEachFeature: (f, l) => {
        l.bindPopup(buildPopup(f.properties));
        l.on('click', () => {
          $('point').value = String(f.properties.point_id);
          render(true);
        });
      }
    }).addTo(pointLayer);

    if (fitToSelection && (s.point !== 'all' || s.district !== 'all')) {
      const target = visiblePolys.length ? geoPolys : geoPts;
      if (target.getBounds && target.getBounds().isValid()) {
        map.fitBounds(target.getBounds(), { padding: [28, 28], maxZoom: 15 });
      }
    }
  }

  const hasData = points.length || polygons.length || rows.length;
  $('status').textContent = hasData ? `Loaded · ${points.length} Mobility Points · ${polygons.length} polygons` : 'Awaiting research data';
  $('status').className = hasData ? 'status loaded' : 'status';

  const scopeLabel = s.point !== 'all'
    ? (points.find(f => String(f.properties.point_id) === s.point)?.properties.name || `MP ${s.point}`)
    : (s.district !== 'all' ? `${s.district} (${visiblePoints.length} MPs)` : `All ${visiblePoints.length} Mobility Points`);
  $('map-note').textContent = `${MODE_LABELS[s.mode] || s.mode} · ${s.time} min | ${scopeLabel} | ${visiblePolys.length} matching isochrones. Amenity category filters the charts below.`;

  const catLabel = $('category').options[$('category').selectedIndex].text;
  if ($('mode-chart-sub')) $('mode-chart-sub').textContent = `${s.time} min · ${catLabel} · ${scopeLabel}`;
  if ($('time-chart-sub')) $('time-chart-sub').textContent = `${MODE_LABELS[s.mode]} · ${catLabel} · ${scopeLabel}`;

  drawChart(
    'mode-chart',
    ['Walking', 'Bicycle', 'E-Scooter'],
    MODES.map(mode => lookup({ ...s, mode })),
    ['walk', 'bike', 'scooter'],
    MODES.indexOf(s.mode)
  );
  const timeCls = s.mode === 'bicycle' ? 'bike' : (s.mode === 'e-scooter' ? 'scooter' : 'walk');
  drawChart(
    'time-chart',
    ['5 min', '10 min', '15 min'],
    TIMES.map(time => lookup({ ...s, time })),
    [timeCls, timeCls, timeCls],
    TIMES.indexOf(s.time)
  );
}

function updateDistricts() {
  const sel = $('district-filter');
  if (!sel) return;
  const old = sel.value;
  sel.replaceChildren(new Option('All 22 districts', 'all'));
  const dset = [...new Set(points.map(f => f.properties.district).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  dset.forEach(d => {
    const cnt = points.filter(f => f.properties.district === d).length;
    sel.add(new Option(`${d} (${cnt})`, d));
  });
  sel.value = dset.includes(old) ? old : 'all';
}

function updatePoints() {
  const sel = $('point');
  const dist = $('district-filter') ? $('district-filter').value : 'all';
  const old = sel.value;
  sel.replaceChildren(new Option(dist === 'all' ? 'All Mobility Points' : `All in ${dist}`, 'all'));
  const opts = [];
  const seen = new Set();
  points.forEach(f => {
    const p = f.properties;
    if (dist !== 'all' && p.district !== dist) return;
    const id = String(p.point_id);
    if (id !== 'all' && !seen.has(id)) {
      seen.add(id);
      opts.push({ id, label: p.district ? `${p.name} — ${p.district}` : p.name });
    }
  });
  if (!opts.length && dist === 'all') {
    [...polygons, ...rows].forEach(item => {
      const p = item.properties || item;
      const id = String(p.point_id);
      if (id && id !== 'all' && !seen.has(id)) {
        seen.add(id);
        opts.push({ id, label: p.name || id });
      }
    });
  }
  opts.sort((a, b) => a.label.localeCompare(b.label));
  opts.forEach(o => sel.add(new Option(o.label, o.id)));
  sel.value = seen.has(old) ? old : 'all';
}

// Scenario comparison (30-min PT vs 15-min Direct)
function renderScenario() {
  if (!thesisSummary || !$('scenario-kpis')) return;
  const ds = thesisSummary[activeScenario];
  const totals = { walking: 0, 'e-scooter': 0, bicycle: 0 };
  Object.keys(ds.walking).forEach(d => {
    totals.walking += ds.walking[d].total;
    totals['e-scooter'] += ds['e-scooter'][d].total;
    totals.bicycle += ds.bicycle[d].total;
  });
  const sPct = ((totals['e-scooter'] - totals.walking) / totals.walking * 100).toFixed(1);
  const bPct = ((totals.bicycle - totals.walking) / totals.walking * 100).toFixed(1);
  const is30 = activeScenario === 'm30';

  $('scenario-kpis').innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">${is30 ? 'Walk (Before MP)' : 'Walking (15 min)'}</span>
      <strong>${fmt(totals.walking)}</strong>
      <span class="kpi-sub">Total accessible services across 22 districts</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">${is30 ? 'E-Scooter (After MP)' : 'E-Scooter (15 min)'}</span>
      <strong>${fmt(totals['e-scooter'])}</strong>
      <span class="kpi-sub">+${sPct}% vs walking (+${fmt(totals['e-scooter'] - totals.walking)})</span>
    </div>
    <div class="kpi-card accent">
      <span class="kpi-label">${is30 ? 'Bicycle (After MP)' : 'Bicycle (15 min)'}</span>
      <strong>${fmt(totals.bicycle)}</strong>
      <span class="kpi-sub">+${bPct}% vs walking (+${fmt(totals.bicycle - totals.walking)})</span>
    </div>`;

  const catTotals = thesisSummary.categories.map(c => {
    const w = Object.values(ds.walking).reduce((a, v) => a + v[c.key], 0);
    const sc = Object.values(ds['e-scooter']).reduce((a, v) => a + v[c.key], 0);
    const bi = Object.values(ds.bicycle).reduce((a, v) => a + v[c.key], 0);
    return { ...c, w, sc, bi };
  });
  const maxVal = Math.max(1, ...catTotals.map(c => Math.max(c.w, c.sc, c.bi)));

  $('category-chart').innerHTML = `
    <div class="cat-legend">
      <span><i class="mode-dot" style="background:${MODE_COLORS.walking}"></i>${is30 ? 'Walk (Before)' : 'Walking'}</span>
      <span><i class="mode-dot" style="background:${MODE_COLORS['e-scooter']}"></i>${is30 ? 'E-Scooter (After)' : 'E-Scooter'}</span>
      <span><i class="mode-dot" style="background:${MODE_COLORS.bicycle}"></i>${is30 ? 'Bicycle (After)' : 'Bicycle'}</span>
    </div>
    ${catTotals.map(c => {
      const sp = c.w ? `+${((c.sc - c.w) / c.w * 100).toFixed(1)}%` : '';
      const bp = c.w ? `+${((c.bi - c.w) / c.w * 100).toFixed(1)}%` : '';
      return `<div class="cat-row">
        <div class="cat-name"><strong>${esc(c.label)}</strong><span>${is30 ? '30-min PT + active mode' : 'Direct 15-min from MP'}</span></div>
        <div class="cat-bars">
          <div class="mini-bar-row">
            <span class="mini-label">Walk</span>
            <div class="mini-track"><div class="mini-fill walk" style="width:${(c.w / maxVal * 100).toFixed(1)}%"></div></div>
            <span class="mini-val">${fmt(c.w)}</span>
          </div>
          <div class="mini-bar-row">
            <span class="mini-label">Scooter</span>
            <div class="mini-track"><div class="mini-fill scooter" style="width:${(c.sc / maxVal * 100).toFixed(1)}%"></div></div>
            <span class="mini-val">${fmt(c.sc)}<span class="pct-badge">${sp}</span></span>
          </div>
          <div class="mini-bar-row">
            <span class="mini-label">Bicycle</span>
            <div class="mini-track"><div class="mini-fill bike" style="width:${(c.bi / maxVal * 100).toFixed(1)}%"></div></div>
            <span class="mini-val">${fmt(c.bi)}<span class="pct-badge">${bp}</span></span>
          </div>
        </div>
      </div>`;
    }).join('')}`;

  $('scenario-note').textContent = is30
    ? '30-minute scenario (PT stops → centroid/MP → remaining time by active mode, median travel budget). Computed exact gain for E-Scooter is +131.6% (printed as 131.5% in the thesis PDF text). Table 10 in the PDF prints 346 for Walk Leisure; the verified source dataset and prose total 349, matching the 24,600 grand total.'
    : '15-minute direct active mobility scenario starting directly from all 102 Mobility Points (walking 5 km/h, e-scooter 12 km/h, bicycle 15 km/h). Counts match thesis Tables 11–19.';
}

// Exact thesis map color ramps extracted from Figures 58–83 (Görseller/Results/demography/)
const EQUITY_RAMPS = {
  migrant_total: ['#fee5d9', '#fabea2', '#fa7252', '#d22222', '#66020e'],
  tot_retail: ['#fde0e2', '#f6bec2', '#f28a8e', '#ea5252', '#e21a1e'],
  tot_food_beverage_services: ['#fefeea', '#fedeaa', '#febe76', '#fe9e3a', '#fe7e02'],
  tot_financial_services: ['#eaf4e2', '#cae2be', '#a2be8e', '#76a25e', '#4b812d'],
  tot_healthcare_facilities: ['#daeaf6', '#aedef2', '#82d2ea', '#5acae6', '#1e9ec4'],
  age_health_60plus: ['#daeaf6', '#aedef2', '#82d2ea', '#5acae6', '#1e9ec4'],
  tot_educational_facilities: ['#dce6f2', '#c6d6e6', '#92b6da', '#5a9ac6', '#1e7ab6'],
  age_edu_under19: ['#dce6f2', '#c6d6e6', '#92b6da', '#5a9ac6', '#1e7ab6'],
  tot_postal_services: ['#fefeea', '#f6f2ae', '#eee676', '#e6da3a', '#dece02'],
  tot_essential_mobility_infrastructure: ['#f2dff2', '#e6bee6', '#ca82d6', '#b24ec6', '#9612b6'],
  tot_entertainment_culture: ['#fde4fd', '#facefa', '#ee9eea', '#e66ee2', '#de3ad6'],
  age_leisure_under19: ['#fde4fd', '#facefa', '#ee9eea', '#e66ee2', '#de3ad6'],
  age_leisure_20_59: ['#fde4fd', '#facefa', '#ee9eea', '#e66ee2', '#de3ad6'],
  tot_total: ['#fff0db', '#fdbe78', '#ef6c2c', '#9e1c26', '#460a14']
};
const DEFAULT_RAMP = EQUITY_RAMPS.tot_total;

function getRampColor(val, min, max, ramp) {
  if (val == null) return '#e9edf0';
  if (max === min) return ramp[Math.floor(ramp.length / 2)];
  const t = Math.max(0, Math.min(1, (val - min) / (max - min)));
  return ramp[Math.min(ramp.length - 1, Math.floor(t * ramp.length))];
}

function getEquityValues(indicator, mode) {
  const out = {};
  if (indicator === 'migrant_total') {
    const src = thesisSummary.equity_migrant[mode];
    Object.keys(src).forEach(d => { out[d] = src[d].total; });
  } else if (indicator.startsWith('age_')) {
    const field = indicator.slice(4);
    const src = thesisSummary.equity_ages[mode];
    Object.keys(src).forEach(d => { out[d] = src[d][field]; });
  } else if (indicator.startsWith('tot_')) {
    const field = indicator.slice(4);
    const src = thesisSummary.equity_total_pop[mode];
    Object.keys(src).forEach(d => { out[d] = src[d][field]; });
  }
  return out;
}

function renderEquity() {
  if (!thesisSummary || !$('eq-indicator')) return;
  const indicator = $('eq-indicator').value;
  const mode = $('eq-mode').value;
  const ramp = EQUITY_RAMPS[indicator] || DEFAULT_RAMP;
  const vals = getEquityValues(indicator, mode);
  const entries = Object.entries(vals).sort((a, b) => b[1] - a[1]);
  const maxVal = entries[0]?.[1] ?? 0;
  const minVal = entries[entries.length - 1]?.[1] ?? 0;
  const decimals = indicator === 'migrant_total' ? 1 : (maxVal < 3 ? 3 : 2);
  const ratioText = minVal > 0 ? `${(maxVal / minVal).toFixed(1)}× disparity` : '∞ (0 in lowest district)';

  $('eq-summary').innerHTML = `
    <div class="equity-stat">
      <span>Highest gain district</span>
      <strong>${esc(entries[0][0])}</strong>
      <span>+${fmt(entries[0][1], decimals)} services / 10,000</span>
    </div>
    <div class="equity-stat">
      <span>Lowest gain district</span>
      <strong>${esc(entries[entries.length - 1][0])}</strong>
      <span>+${fmt(entries[entries.length - 1][1], decimals)} services / 10,000</span>
    </div>
    <div class="equity-stat">
      <span>Spatial disparity (Max / Min)</span>
      <strong>${ratioText}</strong>
      <span>${mode === 'bicycle' ? 'Bicycle − Walk' : 'E-Scooter − Walk'} · 22 districts</span>
    </div>`;

  // Ranking bars
  const rankEl = $('eq-rank');
  rankEl.innerHTML = entries.map(([d, v], idx) => {
    const mpCount = thesisSummary.mp_count_by_district[d] || 0;
    const col = getRampColor(v, minVal, maxVal, ramp);
    const active = eqSelectedDistrict === d ? 'active' : '';
    return `<div class="rank-row ${active}" data-district="${esc(d)}" title="${esc(d)}: ${mpCount} Mobility Points">
      <span class="rank-num">${idx + 1}</span>
      <span class="rank-name">${esc(d)}</span>
      <div class="rank-track"><div class="rank-fill" style="width:${(maxVal ? v / maxVal * 100 : 0).toFixed(1)}%;background:${col}"></div></div>
      <span class="rank-val">${fmt(v, decimals)}</span>
    </div>`;
  }).join('');

  rankEl.querySelectorAll('.rank-row').forEach(el => {
    el.addEventListener('click', () => {
      eqSelectedDistrict = el.dataset.district;
      renderEquity();
    });
  });

  // Choropleth map
  if (eqMap && districtsGeo) {
    eqLayer.clearLayers();
    L.geoJSON(districtsGeo, {
      style: f => {
        const d = f.properties.name;
        const v = Object.prototype.hasOwnProperty.call(vals, d) ? vals[d] : null;
        const isSel = eqSelectedDistrict === d;
        return {
          color: isSel ? '#142e45' : '#ffffff',
          weight: isSel ? 3 : 1.2,
          fillColor: getRampColor(v, minVal, maxVal, ramp),
          fillOpacity: v == null ? 0.55 : 0.84
        };
      },
      onEachFeature: (f, l) => {
        const d = f.properties.name;
        const v = Object.prototype.hasOwnProperty.call(vals, d) ? vals[d] : null;
        const mpCount = thesisSummary.mp_count_by_district[d] || 0;
        const tip = v == null
          ? `<strong>${esc(d)}</strong><br>No Mobility Points (May 2025)`
          : `<strong>${esc(d)}</strong><br>+${fmt(v, decimals)} services / 10,000<br>${mpCount} Mobility Points`;
        l.bindTooltip(tip, { sticky: true });
        l.on('click', () => {
          if (v != null) {
            eqSelectedDistrict = d;
            renderEquity();
          }
        });
      }
    }).addTo(eqLayer);
  }

  if ($('eq-legend')) {
    $('eq-legend').innerHTML = `
      <span>Low (${fmt(minVal, decimals)})</span>
      <span class="legend-scale">${ramp.map(c => `<span style="flex:1;background:${c}"></span>`).join('')}</span>
      <span>High (${fmt(maxVal, decimals)})</span>
      <span style="margin-left:auto"><span class="legend-swatch" style="background:#e9edf0"></span>No MP (3 districts)</span>`;
  }
}

// Validation helpers for manual upload preview
function coordinatesValid(a) {
  return Array.isArray(a) && a.length > 0 && (typeof a[0] === 'number'
    ? a.length >= 2 && Number.isFinite(a[0]) && Number.isFinite(a[1]) && Math.abs(a[0]) <= 180 && Math.abs(a[1]) <= 90
    : a.every(coordinatesValid));
}
function validateGeo(data, kind) {
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw Error('Expected a GeoJSON FeatureCollection.');
  for (const f of data.features) {
    const p = f.properties || {}, g = f.geometry;
    if (f.type !== 'Feature' || !g || !coordinatesValid(g.coordinates) || !p.point_id || String(p.point_id) === 'all')
      throw Error('Each feature needs a valid WGS84 geometry and point_id.');
    if (kind === 'points' && g.type !== 'Point') throw Error('Mobility Points must be Point geometries.');
    if (kind === 'polygons' && (!['Polygon', 'MultiPolygon'].includes(g.type) || !MODES.includes(p.mode) || !TIMES.includes(Number(p.minutes))))
      throw Error('Polygons need Polygon/MultiPolygon geometry, mode and minutes.');
  }
  return data.features;
}
function validateRows(data) {
  const seen = new Set();
  for (const r of data) {
    if (!r.point_id || !MODES.includes(r.mode) || !TIMES.includes(Number(r.minutes)) || !CATEGORIES.includes(r.category) ||
      r.amenity_count == null || String(r.amenity_count).trim() === '' || !Number.isFinite(Number(r.amenity_count)) || Number(r.amenity_count) < 0)
      throw Error('CSV columns or values do not match README schema.');
    const k = JSON.stringify([r.point_id, r.mode, Number(r.minutes), r.category]);
    if (seen.has(k)) throw Error('Duplicate filter combination in CSV.');
    seen.add(k);
  }
  return data;
}

async function loadFile(event, kind) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    if (kind === 'csv') {
      if (!window.Papa) throw Error('CSV parser unavailable. Connect to the internet and reload.');
      const result = Papa.parse(text, { header: true, skipEmptyLines: 'greedy', transformHeader: h => h.trim() });
      if (result.errors.length) throw Error(result.errors[0].message);
      rows = validateRows(result.data);
    } else {
      const data = validateGeo(JSON.parse(text), kind);
      if (kind === 'points') points = data;
      else polygons = data;
    }
    updateDistricts();
    updatePoints();
    render(true);
    message('Loaded ' + file.name + ' locally.');
  } catch (e) {
    message('Could not load ' + file.name + ': ' + e.message);
  }
}

[['points-file', 'points'], ['polygons-file', 'polygons'], ['csv-file', 'csv']].forEach(([id, kind]) => {
  if ($(id)) $(id).addEventListener('change', e => loadFile(e, kind));
});

if ($('district-filter')) {
  $('district-filter').addEventListener('change', () => {
    $('point').value = 'all';
    updatePoints();
    render(true);
  });
}
['mode', 'time', 'category'].forEach(id => $(id).addEventListener('change', () => render(false)));
$('point').addEventListener('change', () => render(true));

$('reset').addEventListener('click', () => {
  $('mode').value = 'walking';
  $('time').value = '15';
  $('category').value = 'all';
  if ($('district-filter')) $('district-filter').value = 'all';
  updatePoints();
  $('point').value = 'all';
  if (map) map.setView(MUNICH_CENTER, 11);
  render(false);
});

if ($('clear-data')) {
  $('clear-data').addEventListener('click', () => {
    points = []; polygons = []; rows = [];
    ['points-file', 'polygons-file', 'csv-file'].forEach(id => { if ($(id)) $(id).value = ''; });
    updateDistricts();
    updatePoints();
    render(false);
    message('Local data cleared.');
  });
}

document.querySelectorAll('.seg-tab[data-scenario]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-tab[data-scenario]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeScenario = btn.dataset.scenario;
    renderScenario();
  });
});

if ($('eq-indicator')) $('eq-indicator').addEventListener('change', renderEquity);
if ($('eq-mode')) $('eq-mode').addEventListener('change', renderEquity);

async function autoLoad() {
  if (location.protocol === 'file:') {
    $('map-note').textContent = 'Opened via file:// — run a local HTTP server (see README.txt) or use Local dataset preview below to auto-load the thesis data.';
    return;
  }
  const tasks = [
    ['mobility-points.geojson', 'points'],
    ['accessibility.geojson', 'polygons'],
    ['comparisons.csv', 'csv'],
    ['thesis-summary.json', 'summary'],
    ['districts.geojson', 'districts']
  ];
  await Promise.all(tasks.map(async ([name, kind]) => {
    try {
      const response = await fetch('data/' + name);
      if (!response.ok) return;
      const text = await response.text();
      if (kind === 'csv') {
        if (!window.Papa) return;
        const parsed = Papa.parse(text, { header: true, skipEmptyLines: 'greedy' });
        if (!parsed.errors.length) rows = validateRows(parsed.data);
      } else if (kind === 'summary') {
        thesisSummary = JSON.parse(text);
      } else if (kind === 'districts') {
        districtsGeo = JSON.parse(text);
      } else {
        const data = validateGeo(JSON.parse(text), kind);
        if (kind === 'points') points = data;
        else polygons = data;
      }
    } catch (e) {
      message('Dataset ' + name + ' could not be loaded: ' + e.message);
    }
  }));
  updateDistricts();
  updatePoints();
  render(false);
  renderScenario();
  renderEquity();
}

render(false);
autoLoad();

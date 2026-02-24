/**
 * MapMyRun – Running Route Builder
 * Vanilla JS + Leaflet.js
 */

'use strict';

const App = (() => {

  /* ── State ──────────────────────────────────────────────────────────────── */
  const state = {
    map: null,
    waypoints: [],   // { lat, lng, marker }
    segments: [],    // { layer, tempLayer, distance, cancelled }
    totalDistance: 0,
    unit: 'km',
    avgPace: 6.0,
  };

  /* ── Colour constants ───────────────────────────────────────────────────── */
  const C = {
    route:    '#f97316',
    tempLine: '#94a3b8',
    start:    '#22c55e',
    end:      '#ef4444',
    waypoint: '#f97316',
  };

  /* ── Init ───────────────────────────────────────────────────────────────── */
  function init() {
    initMap();
    initUI();
    renderRouteList();
    updateStats();
    syncButtons();
  }

  /* ── Map setup ──────────────────────────────────────────────────────────── */
  function initMap() {
    state.map = L.map('map', {
      center: [40.7128, -74.0060],
      zoom: 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(state.map);

    // Try geolocation
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        pos => state.map.setView([pos.coords.latitude, pos.coords.longitude], 14),
        () => {}
      );
    }

    state.map.on('click', e => addWaypoint(e.latlng.lat, e.latlng.lng));
  }

  /* ── UI wiring ──────────────────────────────────────────────────────────── */
  function initUI() {
    get('btn-undo').addEventListener('click', undoLast);
    get('btn-clear').addEventListener('click', clearAll);
    get('btn-save').addEventListener('click', saveRoute);
    get('btn-sidebar-toggle').addEventListener('click', toggleSidebar);

    get('pace-input').addEventListener('change', e => {
      state.avgPace = Math.max(1, parseFloat(e.target.value) || 6);
      updateStats();
    });

    get('unit-select').addEventListener('change', e => {
      state.unit = e.target.value;
      get('stat-unit').textContent = e.target.value;
      updateStats();
    });
  }

  /* ── Add waypoint ───────────────────────────────────────────────────────── */
  async function addWaypoint(lat, lng) {
    const idx = state.waypoints.length;

    const marker = L.marker([lat, lng], {
      icon: buildIcon(idx, true, false),
      draggable: true,
      zIndexOffset: 200,
    }).addTo(state.map);

    // Use marker identity to find index on drag (avoids stale closures)
    marker.on('dragend', () => {
      const i = state.waypoints.findIndex(wp => wp.marker === marker);
      if (i !== -1) {
        const ll = marker.getLatLng();
        state.waypoints[i].lat = ll.lat;
        state.waypoints[i].lng = ll.lng;
        redrawAllSegments();
      }
    });

    state.waypoints.push({ lat, lng, marker });
    refreshIcons();

    if (state.waypoints.length >= 2) {
      await addSegment(state.waypoints.length - 2, state.waypoints.length - 1);
    }

    updateStats();
    syncButtons();
  }

  /* ── Routing segment ────────────────────────────────────────────────────── */
  async function addSegment(fromIdx, toIdx) {
    const from = state.waypoints[fromIdx];
    const to   = state.waypoints[toIdx];

    // Placeholder dashed line for instant feedback
    const tempLayer = L.polyline(
      [[from.lat, from.lng], [to.lat, to.lng]],
      { color: C.tempLine, weight: 3, opacity: 0.55, dashArray: '7 6' }
    ).addTo(state.map);

    // Create the segment object – we hold a reference to it so async
    // responses can check the `cancelled` flag rather than using an index.
    const seg = { layer: null, tempLayer, distance: 0, cancelled: false };
    state.segments.push(seg);

    try {
      const result = await fetchRoute(from, to);
      if (seg.cancelled) return;

      removeSafe(seg.tempLayer);
      seg.tempLayer = null;

      seg.layer = L.geoJSON(result.geojson, {
        style: {
          color: C.route, weight: 4.5, opacity: 0.85,
          lineCap: 'round', lineJoin: 'round',
        },
      }).addTo(state.map);

      seg.distance = result.distance;

    } catch (_) {
      if (seg.cancelled) return;

      // Fallback: straight-line dashed polyline
      removeSafe(seg.tempLayer);
      seg.tempLayer = null;

      seg.layer = L.polyline(
        [[from.lat, from.lng], [to.lat, to.lng]],
        { color: C.route, weight: 4, opacity: 0.8, dashArray: '9 7' }
      ).addTo(state.map);

      seg.distance = haversine(from.lat, from.lng, to.lat, to.lng);
    }

    recalcDistance();
  }

  /* ── OSRM fetch ─────────────────────────────────────────────────────────── */
  async function fetchRoute(from, to) {
    const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
    const url    = `https://router.project-osrm.org/route/v1/foot/${coords}?overview=full&geometries=geojson`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);

    try {
      const res  = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      const data = await res.json();
      if (data.code !== 'Ok' || !data.routes?.length) throw new Error('No route');
      return { geojson: data.routes[0].geometry, distance: data.routes[0].distance };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  /* ── Redraw all segments (after marker drag) ────────────────────────────── */
  async function redrawAllSegments() {
    // Cancel & remove all existing segments
    state.segments.forEach(seg => {
      seg.cancelled = true;
      removeSafe(seg.layer);
      removeSafe(seg.tempLayer);
    });
    state.segments = [];
    state.totalDistance = 0;
    updateStats();

    for (let i = 0; i < state.waypoints.length - 1; i++) {
      await addSegment(i, i + 1);
    }
  }

  /* ── Undo last waypoint ─────────────────────────────────────────────────── */
  function undoLast() {
    if (!state.waypoints.length) return;

    const wp = state.waypoints.pop();
    removeSafe(wp.marker);

    if (state.segments.length) {
      const seg = state.segments.pop();
      seg.cancelled = true;
      removeSafe(seg.layer);
      removeSafe(seg.tempLayer);
    }

    refreshIcons();
    recalcDistance();
    syncButtons();
  }

  /* ── Clear all ──────────────────────────────────────────────────────────── */
  function clearAll() {
    state.waypoints.forEach(wp => removeSafe(wp.marker));
    state.segments.forEach(seg => {
      seg.cancelled = true;
      removeSafe(seg.layer);
      removeSafe(seg.tempLayer);
    });
    state.waypoints = [];
    state.segments  = [];
    state.totalDistance = 0;
    updateStats();
    syncButtons();
  }

  /* ── Save route ─────────────────────────────────────────────────────────── */
  function saveRoute() {
    if (state.waypoints.length < 2) {
      toast('Add at least 2 waypoints first.', 'warning');
      return;
    }

    const name = get('route-name').value.trim() || 'My Run';
    const route = {
      id:        Date.now(),
      name,
      date:      new Date().toLocaleDateString(),
      waypoints: state.waypoints.map(({ lat, lng }) => ({ lat, lng })),
      distance:  state.totalDistance,
    };

    const list = loadSaved();
    list.unshift(route);
    saveToDisk(list.slice(0, 30));

    renderRouteList();
    toast(`"${escape(name)}" saved!`, 'success');
  }

  /* ── Load a saved route ─────────────────────────────────────────────────── */
  async function loadRoute(route) {
    clearAll();
    get('route-name').value = route.name;

    for (const wp of route.waypoints) {
      await addWaypoint(wp.lat, wp.lng);
    }

    if (state.waypoints.length > 1) {
      const bounds = L.latLngBounds(state.waypoints.map(wp => [wp.lat, wp.lng]));
      state.map.fitBounds(bounds, { padding: [60, 60] });
    }
  }

  /* ── Delete saved route ─────────────────────────────────────────────────── */
  function deleteRoute(id) {
    const list = loadSaved().filter(r => r.id !== id);
    saveToDisk(list);
    renderRouteList();
  }

  /* ── Render saved routes panel ──────────────────────────────────────────── */
  function renderRouteList() {
    const container = get('route-list');
    const routes    = loadSaved();

    if (!routes.length) {
      container.innerHTML = '<p class="empty-msg">No saved routes yet. Build one!</p>';
      return;
    }

    container.innerHTML = '';

    routes.forEach(route => {
      const distKm = (route.distance / 1000).toFixed(2);
      const card   = document.createElement('div');
      card.className = 'route-card';
      card.innerHTML = `
        <div class="route-card-body">
          <div class="route-card-name">${escape(route.name)}</div>
          <div class="route-card-meta">${distKm} km &bull; ${route.waypoints.length} pts &bull; ${route.date}</div>
        </div>
        <button class="route-card-del" title="Delete route">&#x2715;</button>
      `;

      card.addEventListener('click', () => loadRoute(route));
      card.querySelector('.route-card-del').addEventListener('click', e => {
        e.stopPropagation();
        deleteRoute(route.id);
      });

      container.appendChild(card);
    });
  }

  /* ── Stats ──────────────────────────────────────────────────────────────── */
  function recalcDistance() {
    state.totalDistance = state.segments.reduce((sum, s) => sum + (s.distance || 0), 0);
    updateStats();
  }

  function updateStats() {
    const distM  = state.totalDistance;
    const distKm = distM / 1000;

    // Distance display
    let distStr;
    if (state.unit === 'km') {
      distStr = distKm.toFixed(2);
    } else {
      distStr = (distM / 1609.344).toFixed(2);
    }
    get('stat-distance').textContent = distStr;

    // Estimated time
    const totalMins = distKm * state.avgPace;
    const h = Math.floor(totalMins / 60);
    const m = Math.floor(totalMins % 60);
    const s = Math.floor((totalMins % 1) * 60);
    get('stat-time').textContent = h > 0
      ? `${h}:${pad(m)}`
      : `${m}:${pad(s)}`;

    // Waypoints
    get('stat-points').textContent = state.waypoints.length;
  }

  /* ── Icons ──────────────────────────────────────────────────────────────── */
  function refreshIcons() {
    const n = state.waypoints.length;
    state.waypoints.forEach((wp, i) => {
      wp.marker.setIcon(buildIcon(i, i === 0, i === n - 1 && n > 1));
    });
  }

  function buildIcon(idx, isStart, isEnd) {
    let bg    = C.waypoint;
    let label = String(idx + 1);
    if (isStart) { bg = C.start; label = 'S'; }
    if (isEnd)   { bg = C.end;   label = 'E'; }

    return L.divIcon({
      html: `<div style="
        width:26px;height:26px;
        background:${bg};
        border:2.5px solid #fff;
        border-radius:50%;
        display:flex;align-items:center;justify-content:center;
        color:#fff;font-weight:700;font-size:10px;
        box-shadow:0 2px 8px rgba(0,0,0,.35);
        font-family:-apple-system,sans-serif;
        user-select:none;
      ">${label}</div>`,
      className: '',
      iconSize:   [26, 26],
      iconAnchor: [13, 13],
    });
  }

  /* ── Sidebar toggle ─────────────────────────────────────────────────────── */
  function toggleSidebar() {
    get('sidebar').classList.toggle('collapsed');
    setTimeout(() => state.map.invalidateSize(), 280);
  }

  /* ── localStorage helpers ───────────────────────────────────────────────── */
  function loadSaved() {
    try { return JSON.parse(localStorage.getItem('mmr_routes')) || []; }
    catch { return []; }
  }
  function saveToDisk(list) {
    localStorage.setItem('mmr_routes', JSON.stringify(list));
  }

  /* ── Toast ──────────────────────────────────────────────────────────────── */
  function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    get('toast-container').appendChild(el);

    // Force reflow then show
    void el.offsetWidth;
    el.classList.add('show');

    setTimeout(() => {
      el.classList.remove('show');
      el.addEventListener('transitionend', () => el.remove(), { once: true });
    }, 3000);
  }

  /* ── Sync disabled state of buttons ────────────────────────────────────── */
  function syncButtons() {
    const has = state.waypoints.length > 0;
    get('btn-undo').disabled  = !has;
    get('btn-clear').disabled = !has;
  }

  /* ── Utilities ──────────────────────────────────────────────────────────── */
  function get(id) { return document.getElementById(id); }

  function removeSafe(layer) {
    if (layer && state.map.hasLayer(layer)) state.map.removeLayer(layer);
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function escape(str) {
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  /** Haversine great-circle distance in metres */
  function haversine(lat1, lon1, lat2, lon2) {
    const R    = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2)**2
            + Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLon/2)**2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  return { init };
})();

document.addEventListener('DOMContentLoaded', App.init);

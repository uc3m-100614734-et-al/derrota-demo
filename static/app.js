/* Web de la prueba de concepto: consume la API REST y dibuja V1 a V4 con D3.js.
   El color identifica siempre al corredor; en la línea temporal, a la región. */
"use strict";

// ------------------------------------------------------------------ formato y utilidades
const ES = d3.formatLocale({ decimal: ",", thousands: ".", grouping: [3], currency: ["", " $"] });
const TIME = d3.timeFormatLocale({
  dateTime: "%A, %e de %B de %Y, %X", date: "%d/%m/%Y", time: "%H:%M:%S", periods: ["AM", "PM"],
  days: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
  shortDays: ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"],
  months: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
  shortMonths: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
});
const fmt = {
  int: ES.format(",.0f"),
  d1: ES.format(",.1f"),
  d2: ES.format(",.2f"),
  musd: (v) => ES.format(",.2f")(v / 1e6) + " M$",
  usd: (v) => ES.format(",.0f")(v) + " $",
  signed: (v, f) => (v > 0 ? "+" : v < 0 ? "−" : "") + f(Math.abs(v)),
  day: TIME.utcFormat("%-d %b"),
  dayYear: TIME.utcFormat("%-d %b %Y"),
  month: TIME.utcFormat("%b %Y"),
  stamp: TIME.utcFormat("%-d %b %Y, %H:%M UTC"),
};
const $ = (id) => document.getElementById(id);

/** Crea un elemento. El texto entra siempre como textContent: los títulos de noticias no son de fiar. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "style") node.style.cssText = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const clear = (node) => { node.replaceChildren(); return node; };

// Copia estática: no hay API. Cada respuesta está guardada en data/, tal como la devolvió la API.
const slug = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function staticFile(path, p) {
  const pair = `${p.origin}_${p.dest}`;
  switch (path) {
    case "/ports": return "data/ports.json";
    case "/map/land": return "data/map_land.json";
    case "/sources": return "data/sources.json";
    case "/news": return `data/news/${p.area}.json`;
    case "/routes": return `data/routes/${pair}.json`;
    case "/routes/compare": return `data/compare/${pair}.json`;
    case "/routes/risk-zones": return `data/zones/${pair}_${p.corridor}.json`;
    case "/routes/incidents": return `data/incidents/${pair}_${p.corridor}.json`;
    case "/routes/weather": return `data/weather/${pair}_${p.corridor}_${p.speed_kn || "opt"}.json`;
    case "/timeline": {
      const a = new Date(p.from), b = new Date(p.to);
      const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
      return `data/timeline/${months}_${p.region ? slug(p.region) : "todas"}.json`;
    }
    default: throw new Error(`${path}: no está en la copia estática`);
  }
}
async function api(path, params = {}) {
  const r = await fetch(staticFile(path, params));
  if (!r.ok) throw new Error(`${path}: no está en la copia estática`);
  return r.json();
}

function showError(e) {
  console.error(e);
  const box = $("error");
  box.hidden = false;
  box.textContent = (box.textContent ? box.textContent + "\n" : "") + (e && e.message ? e.message : String(e));
}
window.addEventListener("error", (e) => showError(e.error || e.message));
window.addEventListener("unhandledrejection", (e) => showError(e.reason));

// ------------------------------------------------------------------ tooltip
const tip = $("tip");
function showTip(event, title, rows = [], footer = null) {
  clear(tip);
  if (title) tip.append(el("div", { class: "t" }, title));
  for (const r of rows) {
    const key = r.color ? el("span", { class: r.box ? "box" : "key", style: r.box ? `background:${r.color}` : `border-color:${r.color}` }) : el("span");
    tip.append(el("div", { class: "row" }, key, el("b", {}, r.value), el("span", {}, r.label || "")));
  }
  if (footer) tip.append(el("div", { class: "t", style: "margin:4px 0 0" }, footer));
  tip.hidden = false;
  const pad = 14, box = tip.getBoundingClientRect();
  let x = event.clientX + pad, y = event.clientY + pad;
  if (x + box.width > innerWidth - 8) x = event.clientX - box.width - pad;
  if (y + box.height > innerHeight - 8) y = event.clientY - box.height - pad;
  tip.style.left = Math.max(8, x) + "px";
  tip.style.top = Math.max(8, y) + "px";
}
const hideTip = () => { tip.hidden = true; };

// ------------------------------------------------------------------ vocabulario
const CORRIDOR_NAME = { directo: "Directo", sin_suez: "Sin Suez", sin_panama: "Sin Panamá", sin_ambos: "Sin Suez ni Panamá" };
const CORRIDOR_ORDER = ["directo", "sin_suez", "sin_panama", "sin_ambos"];
const ROUTE_SLOTS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)"];
const COST_PARTS = [
  ["fuel", "Combustible"], ["charter", "Fletamento"], ["cargo_capital", "Capital de la carga"],
  ["carbon_ets", "Carbono (EU ETS)"], ["war_premium", "Prima de guerra"], ["canal_fees", "Tasas de canal"],
  ["expected_loss", "Pérdida esperada"],
];
const RISK = {   // color de estado, siempre con icono y texto
  bajo: ["●", "var(--good)"], medio: ["▲", "var(--warning)"], alto: ["◆", "var(--serious)"], severo: ["■", "var(--critical)"],
};
const EVENT_NAME = { attack: "Ataque", piracy: "Piratería", robbery: "Robo", closure: "Cierre o desvío", other: "Otros" };
const AREAS = {
  red_sea: "Mar Rojo y Bab el-Mandeb", hormuz: "Estrecho de Ormuz", suez: "Canal de Suez", panama: "Canal de Panamá",
  malacca: "Malaca y Singapur", guinea: "Golfo de Guinea", black_sea: "Mar Negro",
};
const PASSAGE_AREA = { suez: "suez", panama: "panama", bab: "red_sea", hormuz: "hormuz", malacca: "malacca", singapore: "malacca" };
const REGION_SLOTS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];
const OTHER_REGION = "Otras zonas";

const riskPill = (level) => el("span", { class: "pill" }, el("i", { style: `color:${RISK[level][1]}` }, RISK[level][0]), `Riesgo ${level}`);
const lineKey = (color) => el("span", { class: "key", style: `border-color:${color}` });

// ------------------------------------------------------------------ estado
const state = {
  ports: [], land: null, origin: "ESALG", dest: "CNSHA", speed: null, corridor: null,
  options: [], compare: [], distinct: [], zones: {}, incidents: {}, weather: {}, alerts: [],
  request: 0, newsByArea: {}, area: null, regionColor: {}, color: {},
};
/** Opción de un corredor a la velocidad elegida; sin velocidad fijada, la de menor coste. */
const optionOf = (corridor) => state.options.find((o) => o.corridor === corridor &&
  (state.speed ? o.speed_kn === state.speed : o.best));
const portName = (id) => (state.ports.find((p) => p.port_id === id) || { name: id }).name;

// ------------------------------------------------------------------ carga
async function init() {
  const [ports, land, sources] = await Promise.all([api("/ports"), api("/map/land"), api("/sources")]);
  state.ports = ports;
  state.land = { type: "FeatureCollection", features: land.features.map((f) => ({ ...f, geometry: rewind(f.geometry) })) };
  const query = new URLSearchParams(location.search);
  // ?only=v1 (o resumen, v2, v3, v4, noticias, fuentes) deja una sola sección: sirve para las capturas.
  const only = query.get("only");
  if (only) {
    for (const section of document.querySelectorAll("section[data-view]")) section.hidden = section.dataset.view !== only;
    $("pair-filters").hidden = ["v4", "noticias", "fuentes"].includes(only);
  }
  for (const key of ["origin", "dest"]) {
    const wanted = (query.get(key) || "").toUpperCase();
    if (ports.some((p) => p.port_id === wanted)) state[key] = wanted;
    const select = $(key);
    for (const p of ports) select.append(el("option", { value: p.port_id }, `${p.name} (${p.country})`));
    select.value = state[key];
    select.addEventListener("change", () => {
      const other = key === "origin" ? "dest" : "origin";
      if (select.value === state[other]) { state[other] = state[key]; $(other).value = state[other]; }   // se intercambian
      state[key] = select.value;
      loadPair();
    });
  }
  $("swap").addEventListener("click", () => {
    [state.origin, state.dest] = [state.dest, state.origin];
    $("origin").value = state.origin; $("dest").value = state.dest;
    loadPair();
  });
  const speed = $("speed");
  speed.append(el("option", { value: "" }, "La óptima de cada corredor"));
  for (let s = 12; s <= 19; s++) speed.append(el("option", { value: s }, `${s} nudos`));
  speed.addEventListener("change", () => setSpeed(speed.value ? +speed.value : null));
  renderSources(sources);
  await Promise.all([loadPair(), initTimeline(), initNews()]);
  let timer = null;
  window.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(() => { renderPair(); renderTimeline(); }, 150); });
}

async function loadPair() {
  const request = ++state.request;
  document.body.classList.add("loading");
  const { origin, dest } = state;
  try {
    const [options, compare] = await Promise.all([api("/routes", { origin, dest }), api("/routes/compare", { origin, dest })]);
    const distinct = compare.filter((c) => !c.same_as).sort((a, b) => a.rank - b.rank);
    const keys = distinct.map((c) => c.corridor);
    const [zones, incidents, weather] = await Promise.all([
      Promise.all(keys.map((corridor) => api("/routes/risk-zones", { origin, dest, corridor }))),
      Promise.all(keys.map((corridor) => api("/routes/incidents", { origin, dest, corridor }))),
      Promise.all(keys.map((corridor) => api("/routes/weather", { origin, dest, corridor, speed_kn: state.speed }))),
    ]);
    if (request !== state.request) return;   // el usuario ya ha elegido otro par
    Object.assign(state, {
      options, compare, distinct,
      zones: Object.fromEntries(keys.map((k, i) => [k, zones[i]])),
      incidents: Object.fromEntries(keys.map((k, i) => [k, incidents[i]])),
      weather: Object.fromEntries(keys.map((k, i) => [k, weather[i]])),
    });
    if (!keys.includes(state.corridor)) state.corridor = keys[0];
    // Un color por ruta distinta, en orden fijo de corredor: nunca hay más de tres, y esos tres
    // colores se distinguen entre sí con cualquier tipo de daltonismo.
    state.color = Object.fromEntries(CORRIDOR_ORDER.filter((k) => keys.includes(k)).map((k, i) => [k, ROUTE_SLOTS[i]]));
    const url = new URL(location.href);
    url.searchParams.set("origin", origin);
    url.searchParams.set("dest", dest);
    history.replaceState(null, "", url);
    renderPair();
    loadAlerts(request);
  } finally {
    if (request === state.request) document.body.classList.remove("loading");
  }
}

async function setSpeed(speed) {
  state.speed = speed;
  $("speed").value = speed || "";
  const { origin, dest } = state, request = state.request;
  const keys = state.distinct.map((c) => c.corridor);
  const weather = await Promise.all(keys.map((corridor) => api("/routes/weather", { origin, dest, corridor, speed_kn: speed })));
  if (request !== state.request) return;
  state.weather = Object.fromEntries(keys.map((k, i) => [k, weather[i]]));
  renderPair();
}

/** Noticias de cierre o desvío en los pasos por los que va alguna ruta. */
async function loadAlerts(request) {
  const areas = new Map();
  for (const c of state.distinct) for (const p of c.passages) if (PASSAGE_AREA[p]) areas.set(PASSAGE_AREA[p], c);
  const found = await Promise.all([...areas.keys()].map((area) => api("/news", { area, days: 7 }).catch(() => null)));
  if (request !== state.request) return;
  state.alerts = found.filter((n) => n && (n.by_type.closure || 0) > 0);
  renderAlerts();
}

function renderPair() {
  if (!state.distinct.length) return;
  renderSummary(); renderAlerts(); renderMap(); renderRouteTables(); renderCost(); renderWeather();
}

// ------------------------------------------------------------------ resumen
function renderSummary() {
  const first = state.distinct[0];
  $("meta").textContent = `Previsión ECMWF ${first.weather_run} · salida ${fmt.stamp(new Date(first.departure_utc))} · portacontenedores de 8.000 TEU`;
  const same = state.compare.filter((c) => c.same_as).map((c) => `${CORRIDOR_NAME[c.corridor].toLowerCase()} = ${CORRIDOR_NAME[c.same_as].toLowerCase()}`);
  $("summary-sub").textContent = `De ${portName(state.origin)} a ${portName(state.dest)}: mejor velocidad de cada corredor y diferencia frente al directo.` +
    (same.length ? ` Bloquear el paso no cambia la ruta en: ${same.join("; ")}.` : "");

  const alts = clear($("alts"));
  for (const c of state.distinct) {
    const delta = c.corridor === "directo" ? "referencia" :
      `${fmt.signed(c.delta_days, fmt.d1)} días · ${fmt.signed(c.delta_usd / 1e6, fmt.d2)} M$`;
    alts.append(el("button", {
      class: "alt", "aria-pressed": String(c.corridor === state.corridor),
      onclick: () => { state.corridor = c.corridor; renderPair(); },
    },
      el("span", { class: "name" }, lineKey(state.color[c.corridor]), c.label),
      el("span", { class: "total" }, fmt.musd(c.total_usd)),
      el("span", { class: "small" }, `${CORRIDOR_NAME[c.corridor]} · ${c.speed_kn} nudos · ${fmt.d1(c.eta_days)} días`),
      el("span", { class: "small right" }, delta),
      el("span", { class: "small" }, riskPill(c.risk_level)),
      el("span", { class: "small right" }, c.feasible ? "" : "▲ supera el límite de ola"),
    ));
  }

  const o = optionOf(state.corridor);
  const tiles = clear($("tiles"));
  const tile = (label, value, extra) => tiles.append(el("div", { class: "tile" },
    el("span", { class: "label" }, label), el("span", { class: "value" }, value), el("span", { class: "extra" }, extra || "")));
  tile("Coste esperado", fmt.musd(o.total_usd), `${o.label}, a ${o.speed_kn} nudos`);
  tile("Duración", `${fmt.d1(o.eta_days)} días`, `llegada el ${fmt.dayYear(new Date(o.arrival_utc))}`);
  tile("Distancia", `${fmt.int(o.distance_nm)} nm`, o.passages.length ? `pasos: ${o.passages.join(", ")}` : "sin pasos estratégicos");
  tile("Combustible", `${fmt.int(o.fuel_t)} t`, `${fmt.int(o.co2_t)} t de CO₂, ${fmt.int(o.ets_share * 100)} % en el EU ETS`);
  tile("Probabilidad de incidente", `${fmt.d2(o.p_incident * 100)} %`, riskPill(o.risk_level));
  tile("Ola máxima en ruta", `${fmt.d1(o.hs_max_m)} m`, `media de ${fmt.d1(o.hs_mean_m)} m` + (o.hours_over_hs_limit ? ` · ${fmt.int(o.hours_over_hs_limit)} h sobre el límite` : ""));
}

function renderAlerts() {
  const box = clear($("alerts"));
  for (const n of state.alerts) {
    const passage = n.area === "suez" ? "suez" : n.area === "panama" ? "panama" : null;
    const alt = passage && state.distinct.find((c) => !c.passages.includes(passage) && c.corridor !== "directo");
    let text = `▲ ${n.by_type.closure} noticias de cierre o desvío en ${n.name} en los últimos ${n.days} días.`;
    if (alt) text += ` La alternativa «${alt.label}» supone ${fmt.signed(alt.delta_days, fmt.d1)} días y ${fmt.signed(alt.delta_usd / 1e6, fmt.d2)} M$.`;
    box.append(el("p", { class: "alert" }, text));
  }
}

// ------------------------------------------------------------------ V1 · mapa
/** D3 trata los polígonos en la esfera: un anillo exterior en sentido contrario cubriría el resto del globo. */
function rewind(geometry) {
  const fix = (rings) => rings.map((ring, i) => {
    const big = d3.geoArea({ type: "Polygon", coordinates: [ring] }) > 2 * Math.PI;
    return (i === 0) === big ? ring.slice().reverse() : ring;
  });
  if (geometry.type === "Polygon") return { type: "Polygon", coordinates: fix(geometry.coordinates) };
  if (geometry.type === "MultiPolygon") return { type: "MultiPolygon", coordinates: geometry.coordinates.map(fix) };
  return geometry;
}

function renderMap() {
  const host = $("map");
  const w = Math.max(320, host.clientWidth), h = Math.max(300, Math.round(w * 0.47));
  const svg = d3.select(clear(host)).append("svg").attr("viewBox", `0 0 ${w} ${h}`).attr("role", "img")
    .attr("aria-label", `Mapa de las rutas de ${portName(state.origin)} a ${portName(state.dest)}`);
  const routes = state.distinct;
  const points = routes.flatMap((r) => r.geometry.coordinates);

  // Proyección centrada en las rutas, para que las del Pacífico no se partan en el borde.
  const rad = Math.PI / 180;
  const lon0 = Math.atan2(d3.sum(points, (p) => Math.sin(p[0] * rad)), d3.sum(points, (p) => Math.cos(p[0] * rad))) / rad;
  const lat0 = Math.max(-60, Math.min(60, d3.mean(points, (p) => p[1])));
  const projection = d3.geoNaturalEarth1().rotate([-lon0, 0]);
  const focus = { type: "MultiPoint", coordinates: points.concat([[lon0 - 16, lat0 - 10], [lon0 + 16, lat0 + 10]]) };
  projection.fitExtent([[36, 30], [w - 36, h - 30]], focus).clipExtent([[0, 0], [w, h]]);
  const path = d3.geoPath(projection);

  svg.append("rect").attr("width", w).attr("height", h).style("fill", "var(--sea)");
  svg.append("path").datum(d3.geoGraticule10()).attr("d", path).style("fill", "none").style("stroke", "var(--grid)").style("stroke-width", 0.6);

  // Zonas JWC que cruza alguna de las rutas: un solo tono, más intenso cuanto mayor es la prima.
  const zones = new Map();
  for (const r of routes) for (const z of state.zones[r.corridor]) if (!zones.has(z.zone_id)) zones.set(z.zone_id, z);
  const intensity = d3.scaleLog().domain([0.1, 5]).range([0.14, 0.58]).clamp(true);
  const gZones = svg.append("g");
  for (const z of [...zones.values()].sort((a, b) => a.rate_pct - b.rate_pct)) {
    const shape = rewind(z.geometry);
    gZones.append("path").datum(shape).attr("d", path)
      .style("fill", "var(--zone)").style("fill-opacity", intensity(z.rate_pct)).style("stroke", "var(--zone)").style("stroke-width", 1)
      .on("pointermove", (e) => showTip(e, `Zona JWC · circular ${z.circular}`, [
        { value: `${fmt.d2(z.rate_pct)} %`, label: z.name },
        { value: fmt.usd(z.rate_pct / 100 * 90e6), label: "prima por entrada (supuesto)" },
      ], z.boundary === "aproximado" ? "Límite aproximado: la circular no da coordenadas." : null))
      .on("pointerleave", hideTip);
  }
  // La tierra va encima: la circular delimita aguas, así que cada zona solo se ve sobre el mar.
  svg.append("path").datum(state.land).attr("d", path).style("fill", "var(--land)").style("stroke", "var(--land-edge)").style("stroke-width", 0.6);

  // Rutas: la elegida, encima y más gruesa. Un borde del color del fondo separa las que se solapan.
  const ordered = routes.filter((r) => r.corridor !== state.corridor).concat(routes.filter((r) => r.corridor === state.corridor));
  const gRoutes = svg.append("g").style("fill", "none").style("stroke-linecap", "round").style("stroke-linejoin", "round");
  for (const r of ordered) {
    const selected = r.corridor === state.corridor;
    gRoutes.append("path").datum(r.geometry).attr("d", path).style("stroke", "var(--sea)").style("stroke-width", selected ? 7 : 5);
    gRoutes.append("path").datum(r.geometry).attr("d", path).style("stroke", state.color[r.corridor])
      .style("stroke-width", selected ? 3.5 : 2).style("opacity", selected ? 1 : 0.85);
  }

  // Incidentes cercanos a cualquiera de las rutas.
  const incidents = new Map();
  for (const r of routes) for (const i of state.incidents[r.corridor]) if (!incidents.has(i.ref)) incidents.set(i.ref, i);
  const gInc = svg.append("g");
  for (const i of incidents.values()) {
    const xy = projection(i.location.coordinates);
    if (!xy) continue;
    gInc.append("circle").attr("cx", xy[0]).attr("cy", xy[1]).attr("r", 4).style("fill", "var(--ink)").style("stroke", "var(--surface)").style("stroke-width", 1.5);
  }

  // Puertos: todos en pequeño; origen y destino, con nombre.
  const gPorts = svg.append("g");
  for (const p of state.ports) {
    const xy = projection(p.location.coordinates);
    if (!xy || xy[0] < 0 || xy[0] > w || xy[1] < 0 || xy[1] > h) continue;
    const end = p.port_id === state.origin || p.port_id === state.dest;
    gPorts.append("circle").attr("cx", xy[0]).attr("cy", xy[1]).attr("r", end ? 5 : 2.5)
      .style("fill", end ? "var(--ink)" : "var(--surface)").style("stroke", end ? "var(--surface)" : "var(--ink-2)").style("stroke-width", end ? 2 : 1);
    if (end) {
      const left = xy[0] > w - 110;
      gPorts.append("text").attr("class", "label halo").attr("x", xy[0] + (left ? -9 : 9)).attr("y", xy[1] - 8)
        .attr("text-anchor", left ? "end" : "start").style("font-weight", 600).text(p.name);
    }
  }

  // Etiqueta de cada ruta donde más se separa de las demás, de los incidentes y de los puertos.
  const projected = routes.map((r) => r.geometry.coordinates.map((c) => projection(c)));
  const marks = [...incidents.values()].map((i) => projection(i.location.coordinates))
    .concat([state.origin, state.dest].map((id) => projection(state.ports.find((p) => p.port_id === id).location.coordinates))).filter(Boolean);
  const gLabels = svg.append("g");
  routes.forEach((r, k) => {
    const mine = projected[k], others = projected.filter((_, j) => j !== k).flat().filter((_, j) => j % 3 === 0).concat(marks);
    let best = Math.floor(mine.length / 2), score = -1;
    for (let j = Math.floor(mine.length * 0.15); j < mine.length * 0.85; j++) {
      const [x, y] = mine[j];
      if (x < 60 || x > w - 60 || y < 24 || y > h - 16) continue;
      const d = others.length ? d3.min(others, (o) => Math.hypot(o[0] - x, o[1] - y)) : -Math.abs(j - mine.length / 2);
      if (d > score || score === -1) { score = d; best = j; }
    }
    const [x, y] = mine[best], left = x > w - 200;
    gLabels.append("circle").attr("cx", x).attr("cy", y).attr("r", 4.5).style("fill", state.color[r.corridor]).style("stroke", "var(--surface)").style("stroke-width", 2);
    gLabels.append("text").attr("class", "label halo").attr("x", x + (left ? -9 : 9)).attr("y", y - 7).attr("text-anchor", left ? "end" : "start").text(r.label);
  });

  // Zonas de contacto: más anchas que la marca, para que no haya que acertar en el píxel.
  const gHit = svg.append("g").style("fill", "none");
  for (const r of ordered) {
    gHit.append("path").datum(r.geometry).attr("d", path).style("stroke", "transparent").style("stroke-width", 16).style("pointer-events", "stroke").style("cursor", "pointer")
      .on("pointermove", (e) => showTip(e, `${CORRIDOR_NAME[r.corridor]} · ${r.speed_kn} nudos`, [
        { color: state.color[r.corridor], value: fmt.musd(r.total_usd), label: r.label },
        { value: `${fmt.d1(r.eta_days)} días`, label: `${fmt.int(r.distance_nm)} nm` },
      ], "Pulsa para ver su detalle"))
      .on("pointerleave", hideTip)
      .on("click", () => { state.corridor = r.corridor; renderPair(); });
  }
  for (const i of incidents.values()) {
    const xy = projection(i.location.coordinates);
    if (!xy) continue;
    gHit.append("circle").attr("cx", xy[0]).attr("cy", xy[1]).attr("r", 12).style("fill", "transparent").style("pointer-events", "all")
      .on("pointermove", (e) => showTip(e, `${fmt.dayYear(new Date(i.reported_utc))} · ${i.region}`, [
        { value: EVENT_NAME[i.type] || i.type, label: `a ${fmt.int(i.distance_km)} km de la ruta` },
      ], i.description.length > 160 ? i.description.slice(0, 160) + "…" : i.description))
      .on("pointerleave", hideTip);
  }

  const legend = clear($("map-legend"));
  for (const r of routes) legend.append(el("span", {}, lineKey(state.color[r.corridor]), `${r.label} · ${fmt.d1(r.eta_days)} días · ${fmt.musd(r.total_usd)}`));
  if (zones.size) {
    legend.append(el("span", {}, "Prima JWC:",
      ...[0.1, 1, 5].map((rate) => el("span", {}, el("span", { class: "box", style: `background:var(--zone);opacity:${intensity(rate)}` }), `${fmt.d1(rate)} %`))));
  }
  legend.append(el("span", {}, el("span", { class: "dot", style: "background:var(--ink)" }),
    `Incidente${[...incidents.values()].some((i) => i.mode === "simulada") ? " (réplica simulada)" : ""}`));
}

function table(host, columns, rows, empty) {
  clear(host);
  if (!rows.length) { host.append(el("p", { class: "empty" }, empty || "Sin datos.")); return; }
  host.append(el("table", {},
    el("thead", {}, el("tr", {}, columns.map((c) => el("th", { class: c.num ? "n" : "" }, c.title)))),
    el("tbody", {}, rows.map((row) => el("tr", {}, columns.map((c) => el("td", { class: c.num ? "n" : "" }, c.value(row))))))));
}

function renderRouteTables() {
  const c = state.distinct.find((d) => d.corridor === state.corridor);
  $("zones-title").textContent = `Zonas de riesgo que cruza «${c.label}»`;
  table($("zones-table"), [
    { title: "Zona", value: (z) => z.name },
    { title: "Tasa", num: true, value: (z) => `${fmt.d2(z.rate_pct)} %` },
    { title: "Horas dentro", num: true, value: (z) => fmt.int(z.hours) },
    { title: "Prima", num: true, value: (z) => fmt.usd(z.premium_usd) },
    { title: "Circular", value: (z) => z.circular + (z.boundary === "aproximado" ? " (límite aproximado)" : "") },
  ], state.zones[state.corridor], "La ruta no cruza ninguna zona de riesgo de guerra.");
  $("incidents-title").textContent = `Incidentes a menos de 100 km de «${c.label}» (30 días)`;
  table($("incidents-table"), [
    { title: "Fecha", value: (i) => fmt.day(new Date(i.reported_utc)) },
    { title: "Tipo", value: (i) => EVENT_NAME[i.type] || i.type },
    { title: "Región", value: (i) => i.region },
    { title: "Distancia", num: true, value: (i) => `${fmt.int(i.distance_km)} km` },
    { title: "Fuente", value: (i) => `${i.source} (${i.mode})` },
  ], state.incidents[state.corridor].slice(0, 12), "No hay incidentes recientes cerca de la ruta.");
}

// ------------------------------------------------------------------ piezas comunes de las gráficas
function chartSvg(host, height, label) {
  const w = Math.max(300, host.clientWidth);
  const svg = d3.select(clear(host)).append("svg").attr("viewBox", `0 0 ${w} ${height}`).attr("role", "img").attr("aria-label", label);
  return { svg, w };
}
function yAxis(svg, y, x0, x1, format, ticks = 5) {
  svg.append("g").attr("transform", `translate(${x0},0)`)
    .call(d3.axisLeft(y).ticks(ticks).tickSize(-(x1 - x0)).tickPadding(8).tickFormat(format))
    .selectAll("text").attr("class", "num");
}
function xAxis(svg, x, y0, format, ticks) {
  svg.append("line").attr("class", "baseline").attr("x1", x.range()[0]).attr("x2", x.range()[1]).attr("y1", y0).attr("y2", y0);
  const axis = d3.axisBottom(x).tickSize(4).tickPadding(6).tickFormat(format);
  if (Array.isArray(ticks)) axis.tickValues(ticks); else axis.ticks(ticks);
  svg.append("g").attr("transform", `translate(0,${y0})`).call(axis).selectAll(".tick line").style("stroke", "var(--axis)");
}
/** Etiquetas al final de cada línea; si chocan, se separan y se unen a su línea con una guía. */
function endLabels(svg, items, x, top, bottom) {
  const gap = 14, sorted = items.slice().sort((a, b) => a.y - b.y);
  sorted.forEach((d) => { d.ly = d.y; });
  for (let pass = 0; pass < 6; pass++) {
    for (let k = 1; k < sorted.length; k++) {
      const overlap = sorted[k - 1].ly + gap - sorted[k].ly;
      if (overlap > 0) { sorted[k - 1].ly -= overlap / 2; sorted[k].ly += overlap / 2; }
    }
    sorted.forEach((d) => { d.ly = Math.max(top + 4, Math.min(bottom - 2, d.ly)); });
  }
  for (const d of sorted) {
    if (Math.abs(d.ly - d.y) > 1) svg.append("line").attr("x1", x + 2).attr("x2", x + 9).attr("y1", d.y).attr("y2", d.ly).style("stroke", "var(--axis)");
    svg.append("text").attr("class", "label").attr("x", x + 12).attr("y", d.ly).attr("dy", "0.32em").text(d.text);
  }
}
function seriesLegend(host, extra = []) {
  clear(host);
  for (const c of state.distinct) host.append(el("span", {}, lineKey(state.color[c.corridor]), c.label));
  for (const node of extra) if (node) host.append(node);
}

// ------------------------------------------------------------------ V2 · coste según velocidad
function renderCost() {
  const series = state.distinct.map((c) => ({
    key: c.corridor, label: c.label, color: state.color[c.corridor],
    points: state.options.filter((o) => o.corridor === c.corridor).sort((a, b) => a.speed_kn - b.speed_kn),
  }));
  const anyInfeasible = series.some((s) => s.points.some((p) => !p.feasible));
  seriesLegend($("cost-legend"), [
    el("span", {}, el("span", { class: "dot", style: "background:var(--ink-2);outline:2px solid var(--surface)" }), "velocidad de menor coste"),
    anyInfeasible ? el("span", {}, el("span", { class: "dot", style: "border:1.5px solid var(--ink-2)" }), "supera el límite de ola") : null,
  ]);
  renderCurve(series);
  renderBreakdown();
  renderCostTable(series);
}

function renderCurve(series) {
  const host = $("curve"), height = 320;
  const { svg, w } = chartSvg(host, height, "Coste total esperado según la velocidad, por corredor");
  const wide = w > 460;
  const m = { top: 14, right: wide ? 168 : 16, bottom: 44, left: 48 };
  const speeds = series[0].points.map((p) => p.speed_kn);
  const x = d3.scaleLinear().domain(d3.extent(speeds)).range([m.left, w - m.right]);
  const totals = series.flatMap((s) => s.points.map((p) => p.total_usd));
  const span = Math.max(d3.max(totals) - d3.min(totals), d3.max(totals) * 0.02);
  const y = d3.scaleLinear().domain([d3.min(totals) - span * 0.08, d3.max(totals) + span * 0.08]).nice(5).range([height - m.bottom, m.top]);
  const step = Math.abs(y.ticks(5)[1] - y.ticks(5)[0]);
  const millions = step >= 1e6 ? fmt.int : step >= 1e5 ? fmt.d1 : fmt.d2;
  yAxis(svg, y, m.left, w - m.right, (v) => millions(v / 1e6));
  xAxis(svg, x, height - m.bottom, (v) => `${v}`, speeds);
  svg.append("text").attr("x", (m.left + w - m.right) / 2).attr("y", height - 6).attr("text-anchor", "middle").text("Velocidad (nudos)");
  if (state.speed) svg.append("line").attr("x1", x(state.speed)).attr("x2", x(state.speed)).attr("y1", m.top).attr("y2", height - m.bottom).style("stroke", "var(--axis)");

  const line = d3.line().x((p) => x(p.speed_kn)).y((p) => y(p.total_usd));
  for (const s of series) {
    svg.append("path").attr("d", line(s.points)).style("fill", "none").style("stroke", s.color).style("stroke-width", 2).style("stroke-linejoin", "round").style("stroke-linecap", "round");
    for (const p of s.points.filter((q) => !q.feasible)) {
      svg.append("circle").attr("cx", x(p.speed_kn)).attr("cy", y(p.total_usd)).attr("r", 3.5).style("fill", "var(--surface)").style("stroke", s.color).style("stroke-width", 1.5);
    }
    const best = s.points.find((p) => p.best), by = y(best.total_usd);
    svg.append("circle").attr("cx", x(best.speed_kn)).attr("cy", by).attr("r", 5.5).style("fill", s.color).style("stroke", "var(--surface)").style("stroke-width", 2);
    // La etiqueta del óptimo va encima; si otra línea pasa justo por ahí, debajo; si tampoco cabe, se omite.
    const gaps = series.filter((o) => o !== s).map((o) => y(o.points.find((p) => p.speed_kn === best.speed_kn).total_usd) - by);
    const above = !gaps.some((d) => d < 0 && d > -26), below = !gaps.some((d) => d > 0 && d < 26);
    if (above || below) {
      svg.append("text").attr("class", "label halo num").attr("x", x(best.speed_kn)).attr("y", above ? by - 11 : by + 19).attr("text-anchor", "middle")
        .text(`${best.speed_kn} kn · ${fmt.d2(best.total_usd / 1e6)}`);
    }
  }
  if (wide) endLabels(svg, series.map((s) => ({ y: y(s.points[s.points.length - 1].total_usd), text: s.label })), w - m.right, m.top, height - m.bottom);

  // Cursor: se engancha a la velocidad más cercana y lee todos los corredores a la vez.
  const cursor = svg.append("g").style("display", "none");
  cursor.append("line").attr("y1", m.top).attr("y2", height - m.bottom).style("stroke", "var(--ink-2)").style("stroke-width", 1);
  const dots = series.map((s) => cursor.append("circle").attr("r", 4).style("fill", s.color).style("stroke", "var(--surface)").style("stroke-width", 2));
  const nearest = (e) => Math.max(speeds[0], Math.min(speeds[speeds.length - 1], Math.round(x.invert(d3.pointer(e, svg.node())[0]))));
  svg.append("rect").attr("x", m.left).attr("y", m.top).attr("width", w - m.right - m.left).attr("height", height - m.bottom - m.top)
    .style("fill", "transparent").style("cursor", "pointer")
    .on("pointermove", (e) => {
      const speed = nearest(e);
      cursor.style("display", null).select("line").attr("x1", x(speed)).attr("x2", x(speed));
      const rows = series.map((s, k) => {
        const p = s.points.find((q) => q.speed_kn === speed);
        dots[k].attr("cx", x(speed)).attr("cy", y(p.total_usd));
        return { color: s.color, value: fmt.musd(p.total_usd), label: `${s.label} · ${fmt.d1(p.eta_days)} días${p.feasible ? "" : " · supera el límite de ola"}` };
      });
      showTip(e, `${speed} nudos`, rows, "Pulsa para fijar esta velocidad");
    })
    .on("pointerleave", () => { cursor.style("display", "none"); hideTip(); })
    .on("click", (e) => setSpeed(nearest(e)));
}

function renderBreakdown() {
  const host = $("breakdown");
  const series = state.distinct.map((c) => ({ key: c.corridor, color: state.color[c.corridor], option: optionOf(c.corridor) }));
  $("breakdown-title").textContent = `Desglose por partidas (M$), ${state.speed ? `a ${state.speed} nudos` : "a la velocidad óptima de cada corredor"}`;
  const n = series.length, thick = n === 1 ? 14 : n === 2 ? 12 : 10, gap = 2;
  const rowHeight = n * thick + (n - 1) * gap + 16, top = 8;
  const height = top + COST_PARTS.length * rowHeight + 30;
  const { svg, w } = chartSvg(host, height, "Desglose del coste por partidas y corredor");
  const stacked = w < 430, gutter = stacked ? 0 : 150, right = 62;
  const x = d3.scaleLinear().domain([0, d3.max(series, (s) => d3.max(COST_PARTS, ([k]) => s.option.costs[k]))]).nice(4).range([gutter, w - right]);
  svg.append("g").attr("transform", `translate(0,${top + COST_PARTS.length * rowHeight})`)
    .call(d3.axisBottom(x).ticks(4).tickSize(-(COST_PARTS.length * rowHeight)).tickPadding(8).tickFormat((v) => fmt.d1(v / 1e6)))
    .selectAll("text").attr("class", "num");
  COST_PARTS.forEach(([key, name], row) => {
    const y0 = top + row * rowHeight + 8;
    svg.append("text").attr("class", "label").attr("x", stacked ? gutter : gutter - 10).attr("y", stacked ? y0 - 3 : y0 + (n * thick + (n - 1) * gap) / 2)
      .attr("dy", stacked ? 0 : "0.32em").attr("text-anchor", stacked ? "start" : "end").text(name);
    series.forEach((s, k) => {
      const value = s.option.costs[key], y = y0 + k * (thick + gap), x1 = x(value), r = Math.min(4, thick / 2, Math.max(0, x1 - gutter));
      if (value > 0) {   // extremo redondeado en el dato y recto en la base
        svg.append("path").attr("d", `M${gutter},${y}H${x1 - r}a${r},${r} 0 0 1 ${r},${r}V${y + thick - r}a${r},${r} 0 0 1 ${-r},${r}H${gutter}Z`).style("fill", s.color);
      }
      svg.append("text").attr("class", "num").attr("x", x1 + 6).attr("y", y + thick / 2).attr("dy", "0.32em").text(value > 0 ? fmt.d2(value / 1e6) : "—");
      svg.append("rect").attr("x", gutter).attr("y", y - gap / 2).attr("width", w - gutter).attr("height", thick + gap).style("fill", "transparent")
        .on("pointermove", (e) => showTip(e, `${name} · ${s.option.speed_kn} nudos`, [
          { color: s.color, box: true, value: fmt.usd(value), label: s.option.label },
          { value: `${fmt.d1(100 * value / s.option.total_usd)} %`, label: `del total (${fmt.musd(s.option.total_usd)})` },
        ]))
        .on("pointerleave", hideTip);
    });
  });
  svg.append("line").attr("class", "baseline").attr("x1", gutter).attr("x2", gutter).attr("y1", top).attr("y2", top + COST_PARTS.length * rowHeight);
}

function renderCostTable(series) {
  const rows = series.flatMap((s) => s.points.map((p) => ({ ...p, label: s.label })));
  table($("cost-table"), [
    { title: "Corredor", value: (p) => p.label },
    { title: "Nudos", num: true, value: (p) => p.speed_kn + (p.best ? " (óptima)" : "") },
    { title: "Días", num: true, value: (p) => fmt.d1(p.eta_days) },
    ...COST_PARTS.map(([key, name]) => ({ title: name, num: true, value: (p) => fmt.int(p.costs[key]) })),
    { title: "Total ($)", num: true, value: (p) => fmt.int(p.total_usd) },
    { title: "Viable", value: (p) => (p.feasible ? "sí" : "no") },
  ], rows);
}

// ------------------------------------------------------------------ V3 · oleaje en la travesía
function renderWeather() {
  const host = $("wave"), height = 300;
  const series = state.distinct.map((c) => ({ key: c.corridor, label: c.label, color: state.color[c.corridor], w: state.weather[c.corridor] }));
  const first = series[0].w, horizon = first.forecast_horizon_h / 24, departure = new Date(first.departure_utc);
  $("wave-sub").textContent = `Altura significativa de ola prevista en cada punto de la ruta el día en que pasa el buque, ` +
    `${state.speed ? `a ${state.speed} nudos` : "a la velocidad óptima de cada corredor"}. La previsión llega a ${fmt.int(horizon)} días: ` +
    `a partir de ahí se usa la media de la pasada (línea discontinua).`;
  seriesLegend($("wave-legend"));
  const { svg, w } = chartSvg(host, height, "Altura de ola prevista a lo largo de cada ruta frente al día de paso");
  const wide = w > 520;
  const m = { top: 20, right: wide ? 176 : 16, bottom: 44, left: 40 };
  const maxDay = d3.max(series, (s) => d3.max(s.w.points, (p) => p.day));
  const maxHs = d3.max(series, (s) => d3.max(s.w.points, (p) => p.hs_m));
  const limit = first.hs_limit_m, showLimit = maxHs > limit * 0.6;
  const x = d3.scaleLinear().domain([0, maxDay]).range([m.left, w - m.right]);
  const y = d3.scaleLinear().domain([0, Math.max(maxHs * 1.15, showLimit ? limit * 1.08 : 0, 1)]).nice(5).range([height - m.bottom, m.top]);
  yAxis(svg, y, m.left, w - m.right, (v) => fmt.d1(v));
  const dateOf = (day) => new Date(departure.getTime() + day * 864e5);
  xAxis(svg, x, height - m.bottom, (d) => fmt.day(dateOf(d)), Math.max(3, Math.floor((w - m.right - m.left) / 80)));
  svg.append("text").attr("x", m.left).attr("y", 10).text("Altura de ola (m)");
  svg.append("text").attr("x", (m.left + w - m.right) / 2).attr("y", height - 6).attr("text-anchor", "middle").text(`Día de paso (salida el ${fmt.dayYear(departure)})`);

  if (horizon < maxDay) {
    svg.append("line").attr("x1", x(horizon)).attr("x2", x(horizon)).attr("y1", m.top).attr("y2", height - m.bottom).style("stroke", "var(--axis)");
    svg.append("text").attr("class", "halo").attr("x", x(horizon) + 6).attr("y", m.top + 10).text("fin de la previsión");
  }
  if (showLimit) {
    svg.append("line").attr("x1", m.left).attr("x2", w - m.right).attr("y1", y(limit)).attr("y2", y(limit)).style("stroke", "var(--ink-2)");
    svg.append("text").attr("class", "halo").attr("x", m.left + 6).attr("y", y(limit) - 5).text(`límite operativo del buque: ${fmt.d1(limit)} m`);
  }
  const line = d3.line().x((p) => x(p.day)).y((p) => y(p.hs_m)).curve(d3.curveMonotoneX);
  for (const s of series) {
    const cut = s.w.points.findIndex((p) => !p.forecast);
    const inside = cut < 0 ? s.w.points : s.w.points.slice(0, cut), beyond = cut < 0 ? [] : s.w.points.slice(Math.max(0, cut - 1));
    const draw = (pts) => svg.append("path").attr("d", line(pts)).style("fill", "none").style("stroke", s.color).style("stroke-width", 2).style("stroke-linejoin", "round").style("stroke-linecap", "round");
    if (inside.length > 1) draw(inside);
    if (beyond.length > 1) draw(beyond).style("stroke-dasharray", "2 5").style("opacity", 0.75);
    const last = s.w.points[s.w.points.length - 1];
    svg.append("circle").attr("cx", x(last.day)).attr("cy", y(last.hs_m)).attr("r", 4).style("fill", s.color).style("stroke", "var(--surface)").style("stroke-width", 2);
  }
  // Las líneas acaban en días distintos: cada etiqueta va junto al final de la suya.
  const ends = series.map((s) => { const p = s.w.points[s.w.points.length - 1]; return { x: x(p.day), y: y(p.hs_m), text: s.label }; })
    .sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) {
    if (Math.abs(ends[k].x - ends[k - 1].x) < 150 && ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
  }
  if (wide) for (const d of ends) svg.append("text").attr("class", "label halo").attr("x", d.x + 9).attr("y", d.y).attr("dy", "0.32em").text(d.text);

  const cursor = svg.append("g").style("display", "none");
  cursor.append("line").attr("y1", m.top).attr("y2", height - m.bottom).style("stroke", "var(--ink-2)");
  const dots = series.map((s) => cursor.append("circle").attr("r", 4).style("fill", s.color).style("stroke", "var(--surface)").style("stroke-width", 2));
  svg.append("rect").attr("x", m.left).attr("y", m.top).attr("width", w - m.right - m.left).attr("height", height - m.bottom - m.top).style("fill", "transparent")
    .on("pointermove", (e) => {
      const day = Math.max(0, Math.min(maxDay, x.invert(d3.pointer(e, svg.node())[0])));
      cursor.style("display", null).select("line").attr("x1", x(day)).attr("x2", x(day));
      const rows = [];
      series.forEach((s, k) => {
        const p = s.w.points[d3.bisectCenter(s.w.points.map((q) => q.day), day)];
        const reached = day <= s.w.points[s.w.points.length - 1].day + 0.3;
        dots[k].style("display", reached ? null : "none").attr("cx", x(p.day)).attr("cy", y(p.hs_m));
        rows.push(reached
          ? { color: s.color, value: `${fmt.d1(p.hs_m)} m`, label: `${s.label} · ${fmt.d1(Math.abs(p.lat))}° ${p.lat >= 0 ? "N" : "S"}, ${fmt.d1(Math.abs(p.lon))}° ${p.lon >= 0 ? "E" : "O"}${p.forecast ? "" : " · media"}` }
          : { color: s.color, value: "—", label: `${s.label} · ya ha llegado` });
      });
      showTip(e, `Día ${fmt.d1(day)} · ${fmt.dayYear(dateOf(day))}`, rows);
    })
    .on("pointerleave", () => { cursor.style("display", "none"); hideTip(); });

  const c = series.find((s) => s.key === state.corridor) || series[0];
  table($("wave-table"), [
    { title: `Día (${c.label}, ${c.w.speed_kn} nudos)`, num: true, value: (p) => fmt.d1(p.day) },
    { title: "Fecha (UTC)", value: (p) => fmt.stamp(new Date(p.time_utc)) },
    { title: "Latitud", num: true, value: (p) => fmt.d2(p.lat) },
    { title: "Longitud", num: true, value: (p) => fmt.d2(p.lon) },
    { title: "Ola (m)", num: true, value: (p) => fmt.d2(p.hs_m) },
    { title: "Origen del dato", value: (p) => (p.forecast ? "previsión" : "media de la pasada") },
  ], c.w.points.filter((_, k) => k % 4 === 0));
}

// ------------------------------------------------------------------ V4 · línea temporal
const timeline = { data: null };
const iso = (d) => d.toISOString().slice(0, 10);

async function initTimeline() {
  // La primera consulta, sin filtro, fija el color de cada región: no cambia al filtrar.
  const today = new Date();
  const all = await api("/timeline", { from: iso(d3.utcMonth.offset(d3.utcMonth.floor(today), -23)), to: iso(today) });
  const regions = [...new Set(all.incidents.map((i) => i.region))].sort((a, b) => (a === OTHER_REGION) - (b === OTHER_REGION) || a.localeCompare(b, "es"));
  let slot = 0;
  for (const r of regions) state.regionColor[r] = r === OTHER_REGION || slot >= REGION_SLOTS.length ? "var(--muted)" : REGION_SLOTS[slot++];
  for (const r of regions) $("t-region").append(el("option", { value: r }, r));
  $("t-months").addEventListener("change", loadTimeline);
  $("t-region").addEventListener("change", loadTimeline);
  await loadTimeline();
}

async function loadTimeline() {
  const today = new Date(), months = +$("t-months").value, region = $("t-region").value;
  $("timeline").style.opacity = 0.55;
  try {
    const from = d3.utcMonth.offset(d3.utcMonth.floor(today), -(months - 1));
    timeline.data = await api("/timeline", { from: iso(from), to: iso(today), region });
    timeline.from = from;
    timeline.to = d3.utcMonth.offset(d3.utcMonth.floor(today), 1);
    renderTimeline();
  } finally {
    $("timeline").style.opacity = 1;
  }
}

function renderTimeline() {
  const data = timeline.data;
  if (!data) return;
  const host = $("timeline");
  const panelH = 118, gapH = 34, m = { top: 22, right: 64, bottom: 30, left: 44 };
  const height = m.top + 4 * panelH + 3 * gapH + m.bottom;
  const { svg, w } = chartSvg(host, height, "Incidentes por mes y región, precio del Brent y volumen y tono de las noticias");
  const x = d3.scaleUtc().domain([timeline.from, timeline.to]).range([m.left, w - m.right]);
  const top = (k) => m.top + k * (panelH + gapH);
  const months = d3.utcMonth.range(timeline.from, timeline.to);

  // Series
  const regions = Object.keys(state.regionColor).filter((r) => data.incidents.some((i) => i.region === r));
  const byMonth = new Map(months.map((d) => [d.toISOString().slice(0, 7), {}]));
  for (const i of data.incidents) if (byMonth.has(i.month)) byMonth.get(i.month)[i.region] = i.count;
  const totals = [...byMonth.values()].map((v) => d3.sum(Object.values(v)));
  const brent = data.brent_daily.map((p) => ({ date: new Date(p.date), value: p.value }));
  const days = d3.rollups(data.news, (v) => {
    const volume = v.some((p) => p.volume !== null) ? d3.sum(v, (p) => p.volume || 0) : null;
    const weight = d3.sum(v, (p) => (p.tone === null ? 0 : (p.volume || 1)));
    return { volume, tone: weight ? d3.sum(v, (p) => (p.tone === null ? 0 : p.tone * (p.volume || 1))) / weight : null };
  }, (p) => p.date).map(([date, v]) => ({ date: new Date(date), ...v })).sort((a, b) => a.date - b.date);

  const legend = clear($("time-legend"));
  for (const r of regions) legend.append(el("span", {}, el("span", { class: "box", style: `background:${state.regionColor[r]}` }), r));
  if (data.incidents.some((i) => i.count)) legend.append(el("span", {}, "· incidentes: réplica simulada mientras la API de ASAM no responda"));

  const panel = (k, title, y, format, ticks = 3) => {
    svg.append("text").attr("class", "label").attr("x", m.left).attr("y", top(k) - 8).style("font-weight", 600).text(title);
    yAxis(svg, y, m.left, w - m.right, format, ticks);
    svg.append("line").attr("class", "baseline").attr("x1", m.left).attr("x2", w - m.right).attr("y1", top(k) + panelH).attr("y2", top(k) + panelH);
  };
  const emptyPanel = (k, text) => svg.append("text").attr("x", (m.left + w - m.right) / 2).attr("y", top(k) + panelH / 2 - 14).attr("text-anchor", "middle").text(text);
  // Etiqueta del último valor; `k` es el panel, para que no pise su línea de base.
  const endValue = (k, p, yPos, text) => {
    svg.append("circle").attr("cx", x(p.date)).attr("cy", yPos).attr("r", 4).style("fill", "var(--s1)").style("stroke", "var(--surface)").style("stroke-width", 2);
    svg.append("text").attr("class", "label num").attr("x", x(p.date) + 8).attr("y", Math.min(yPos, top(k) + panelH - 9)).attr("dy", "0.32em").text(text);
  };

  // 1. Incidentes por mes, apilados por región, con 2 px de separación entre tramos.
  const y1 = d3.scaleLinear().domain([0, Math.max(4, d3.max(totals) || 0)]).nice(3).range([top(0) + panelH, top(0)]);
  panel(0, "Incidentes por mes", y1, (v) => fmt.int(v));
  const monthW = x(months.length > 1 ? months[1] : timeline.to) - x(months[0]);
  const barW = Math.max(4, Math.min(24, monthW - 6));
  months.forEach((month) => {
    const counts = byMonth.get(month.toISOString().slice(0, 7));
    const present = regions.filter((r) => counts[r]);
    let acc = 0;
    present.forEach((r, k) => {
      const y0 = y1(acc), yTop = y1(acc += counts[r]), last = k === present.length - 1;
      const hgt = Math.max(1, y0 - yTop - (last ? 0 : 2)), x0 = x(month) + (monthW - barW) / 2, r4 = last ? Math.min(4, hgt, barW / 2) : 0;
      svg.append("path").style("fill", state.regionColor[r])
        .attr("d", `M${x0},${y0}V${y0 - hgt + r4}a${r4},${r4} 0 0 1 ${r4},${-r4}H${x0 + barW - r4}a${r4},${r4} 0 0 1 ${r4},${r4}V${y0}Z`);
    });
  });
  if (!data.incidents.length) emptyPanel(0, "Sin incidentes en este periodo");

  // 2. Brent diario.
  if (brent.length) {
    const y2 = d3.scaleLinear().domain(d3.extent(brent, (p) => p.value)).nice(3).range([top(1) + panelH, top(1)]);
    panel(1, "Brent (USD por barril)", y2, (v) => fmt.int(v));
    svg.append("path").attr("d", d3.line().x((p) => x(p.date)).y((p) => y2(p.value))(brent)).style("fill", "none").style("stroke", "var(--s1)").style("stroke-width", 2).style("stroke-linejoin", "round");
    const last = brent[brent.length - 1];
    endValue(1, last, y2(last.value), fmt.d1(last.value));
    timeline.y2 = y2;
  } else {
    panel(1, "Brent (USD por barril)", d3.scaleLinear().domain([0, 1]).range([top(1) + panelH, top(1)]), () => "");
    emptyPanel(1, "Sin precios en este periodo");
  }

  // 3 y 4. Volumen y tono de las noticias de GDELT.
  // Las dos series se descargan por separado: puede haber una sin la otra.
  const volumes = days.filter((p) => p.volume !== null);
  const y3 = d3.scaleLinear().domain([0, d3.max(volumes, (p) => p.volume) || 1]).nice(3).range([top(2) + panelH, top(2)]);
  panel(2, "Noticias por día (GDELT)", y3, (v) => (volumes.length ? fmt.int(v) : ""));
  const tones = days.filter((p) => p.tone !== null);
  const toneExtent = d3.extent(tones, (p) => p.tone);
  const y4 = d3.scaleLinear().domain([Math.min(-1, toneExtent[0] ?? -1), Math.max(1, toneExtent[1] ?? 1)]).nice(3).range([top(3) + panelH, top(3)]);
  const toneStep = Math.abs(y4.ticks(3)[1] - y4.ticks(3)[0]);
  panel(3, "Tono medio de las noticias (negativo: alarma)", y4, (v) => (tones.length ? fmt.signed(v, toneStep < 1 ? fmt.d1 : fmt.int) : ""));
  svg.append("line").attr("x1", m.left).attr("x2", w - m.right).attr("y1", y4(0)).attr("y2", y4(0)).style("stroke", "var(--axis)");
  if (volumes.length) {
    svg.append("path").attr("d", d3.area().x((p) => x(p.date)).y0(y3(0)).y1((p) => y3(p.volume))(volumes)).style("fill", "var(--s1)").style("opacity", 0.1);
    svg.append("path").attr("d", d3.line().x((p) => x(p.date)).y((p) => y3(p.volume))(volumes)).style("fill", "none").style("stroke", "var(--s1)").style("stroke-width", 2).style("stroke-linejoin", "round");
    const last = volumes[volumes.length - 1];
    endValue(2, last, y3(last.volume), fmt.int(last.volume));
  } else {
    emptyPanel(2, "Sin serie de volumen de GDELT para esta zona en el almacén");
  }
  if (tones.length) {
    svg.append("path").attr("d", d3.line().x((p) => x(p.date)).y((p) => y4(p.tone))(tones)).style("fill", "none").style("stroke", "var(--s1)").style("stroke-width", 2).style("stroke-linejoin", "round");
    const last = tones[tones.length - 1];
    endValue(3, last, y4(last.tone), fmt.signed(last.tone, fmt.d1));
  } else {
    emptyPanel(3, "Sin serie de tono de GDELT para esta zona en el almacén");
  }

  // Eje de tiempo común, bajo el último panel.
  const tickEvery = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor((w - m.left - m.right) / 80))));
  svg.append("g").attr("transform", `translate(0,${top(3) + panelH})`)
    .call(d3.axisBottom(x).tickValues(months.filter((_, k) => k % tickEvery === 0)).tickSize(4).tickPadding(6).tickFormat(fmt.month))
    .selectAll(".tick line").style("stroke", "var(--axis)");

  // Cursor común a los cuatro paneles.
  const cursor = svg.append("line").attr("y1", top(0)).attr("y2", top(3) + panelH).style("stroke", "var(--ink-2)").style("display", "none");
  svg.append("rect").attr("x", m.left).attr("y", top(0)).attr("width", w - m.right - m.left).attr("height", top(3) + panelH - top(0)).style("fill", "transparent")
    .on("pointermove", (e) => {
      const date = x.invert(d3.pointer(e, svg.node())[0]);
      cursor.style("display", null).attr("x1", x(date)).attr("x2", x(date));
      const counts = byMonth.get(d3.utcMonth.floor(date).toISOString().slice(0, 7)) || {};
      const rows = regions.filter((r) => counts[r]).map((r) => ({ color: state.regionColor[r], box: true, value: fmt.int(counts[r]), label: `incidentes · ${r}` }));
      if (!rows.length) rows.push({ value: "0", label: `incidentes en ${fmt.month(date)}` });
      if (brent.length) { const p = brent[d3.bisectCenter(brent.map((q) => q.date), date)]; rows.push({ color: "var(--s1)", value: `${fmt.d1(p.value)} $`, label: `Brent · ${fmt.day(p.date)}` }); }
      if (days.length) {
        const p = days[d3.bisectCenter(days.map((q) => q.date), date)];
        if (p.volume !== null) rows.push({ color: "var(--s1)", value: fmt.int(p.volume), label: `noticias · ${fmt.day(p.date)}` });
        if (p.tone !== null) rows.push({ color: "var(--s1)", value: fmt.signed(p.tone, fmt.d1), label: `tono medio · ${fmt.day(p.date)}` });
      }
      showTip(e, fmt.dayYear(date), rows);
    })
    .on("pointerleave", () => { cursor.style("display", "none"); hideTip(); });

  const monthly = new Map(data.brent_monthly.map((b) => [b.month, b]));
  table($("time-table"), [
    { title: "Mes", value: (r) => r.month },
    { title: "Incidentes", num: true, value: (r) => fmt.int(d3.sum(Object.values(r.counts))) },
    { title: "Por región", value: (r) => Object.entries(r.counts).map(([k, v]) => `${k}: ${v}`).join("; ") || "—" },
    { title: "Brent medio ($/bbl)", num: true, value: (r) => (monthly.has(r.month) ? fmt.d1(monthly.get(r.month).mean) : "—") },
    { title: "Noticias (suma)", num: true, value: (r) => { const v = volumes.filter((p) => p.date.toISOString().startsWith(r.month)); return v.length ? fmt.int(d3.sum(v, (p) => p.volume)) : "—"; } },
    { title: "Tono medio", num: true, value: (r) => { const v = tones.filter((p) => p.date.toISOString().startsWith(r.month)); return v.length ? fmt.signed(d3.mean(v, (p) => p.tone), fmt.d1) : "—"; } },
  ], [...byMonth.entries()].map(([month, counts]) => ({ month, counts })));
}

// ------------------------------------------------------------------ noticias
async function initNews() {
  const found = await Promise.all(Object.keys(AREAS).map((area) => api("/news", { area, days: 7 }).catch(() => null)));
  Object.keys(AREAS).forEach((area, k) => { state.newsByArea[area] = found[k]; });
  const withData = Object.keys(AREAS).filter((a) => state.newsByArea[a] && state.newsByArea[a].count);
  state.area = withData.sort((a, b) => (state.newsByArea[b].risk_index?.index || 0) - (state.newsByArea[a].risk_index?.index || 0))[0] || "red_sea";
  renderNews();
}

function renderNews() {
  const meters = clear($("news-meters"));
  for (const [area, name] of Object.entries(AREAS)) {
    const n = state.newsByArea[area], index = n && n.risk_index ? n.risk_index.index : null;
    meters.append(el("button", { class: "meter", "aria-pressed": String(area === state.area), onclick: () => { state.area = area; renderNews(); } },
      el("span", {}, name),
      el("span", { class: "track" }, el("span", { class: "fill", style: `display:block;width:${index === null ? 0 : Math.max(1.5, index * 100)}%` })),
      el("span", { class: "figure" }, index === null ? "—" : fmt.d2(index))));
  }
  const n = state.newsByArea[state.area];
  $("news-title").textContent = `${AREAS[state.area]}: últimos 7 días`;
  const tiles = clear($("news-tiles")), list = clear($("news-list")), scrapedList = clear($("scraped-list"));
  $("scraped-block").hidden = true;
  if (!n || !n.count) {
    list.append(el("li", { class: "empty" }, "No hay noticias de esta zona en el almacén: GDELT no respondió en la última descarga."));
    return;
  }
  const tile = (label, value, extra) => tiles.append(el("div", { class: "tile" },
    el("span", { class: "label" }, label), el("span", { class: "value" }, value), el("span", { class: "extra" }, extra || "")));
  const threat = n.count - (n.by_type.other || 0);
  tile("Noticias", fmt.int(n.count), n.risk_index ? `${fmt.int(n.risk_index.scraped)} con el artículo descargado` : "");
  tile("De amenaza", fmt.int(threat), ["attack", "closure", "piracy", "robbery"].filter((t) => n.by_type[t]).map((t) => `${n.by_type[t]} ${EVENT_NAME[t].toLowerCase()}`).join(" · ") || "ninguna");
  tile("Tono medio", n.tone_mean === null ? "—" : fmt.signed(n.tone_mean, fmt.d1), "de −10 a +10");
  if (n.risk_index && n.risk_index.volume_ratio !== null) tile("Volumen", `×${fmt.d2(n.risk_index.volume_ratio)}`, "frente a su media anterior");
  else if (n.risk_index) tile("Volumen", "—", "sin serie de volumen de GDELT");

  const seen = new Set();
  const picked = n.news.filter((a) => a.relevant && a.event_type !== "other")
    .filter((a) => { const k = (a.title || "").toLowerCase().replace(/\W+/g, " ").trim(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 8);
  const headline = (a) => {
    const safe = /^https?:\/\//i.test(a.url) ? a.url : null;   // nunca un enlace javascript:
    return safe ? el("a", { class: "title", href: safe, target: "_blank", rel: "noopener noreferrer" }, a.title || a.url) : el("span", { class: "title" }, a.title || "");
  };
  const details = (a, extra) => el("span", { class: "small note" }, el("span", { class: "tag" }, EVENT_NAME[a.event_type] || a.event_type),
    `${a.domain || ""} · ${fmt.day(new Date(a.seen_utc))}${extra}`);
  for (const a of picked) {
    list.append(el("li", {}, headline(a),
      details(a, ` · tono ${fmt.signed(a.tone, fmt.d1)}` + (a.places.length ? ` · ${a.places.join(", ")}` : "") + (a.scraped ? " · artículo descargado" : ""))));
  }
  if (!picked.length) list.append(el("li", { class: "empty" }, "Ninguna noticia de amenaza en esta zona."));

  // Scraping: principio del texto descargado de la web de cada medio, sin más tratamiento.
  const scraped = n.news.filter((a) => a.excerpt);
  const shown = scraped.slice(0, 5);
  $("scraped-block").hidden = !shown.length;
  $("scraped-title").textContent = `Texto descargado de los medios (scraping): ${shown.length} de ${scraped.length} artículos`;
  for (const a of shown) scrapedList.append(el("li", {}, headline(a), details(a, ""), el("span", { class: "excerpt" }, a.excerpt)));
}

// ------------------------------------------------------------------ fuentes
function renderSources(sources) {
  table($("sources"), [
    { title: "Fuente", value: (s) => s.source },
    { title: "Modo", value: (s) => el("span", { class: "pill" }, el("i", { style: `color:var(--${s.mode === "real" ? "good" : "warning"})` }, s.mode === "real" ? "●" : "▲"), s.mode) },
    { title: "Última descarga", value: (s) => fmt.stamp(new Date(s.fetched_at)) },
    { title: "Formato", value: (s) => s.format || "" },
    { title: "Cadencia", value: (s) => s.cadence || "" },
    { title: "Papel en el sistema", value: (s) => s.role || "" },
    { title: "SHA-256", value: (s) => el("code", { title: s.sha256 }, s.sha256.slice(0, 12) + "…") },
    { title: "Nota", value: (s) => s.note || "" },
  ], sources);
}

init();

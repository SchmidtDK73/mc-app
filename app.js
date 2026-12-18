"use strict";

/* ===================== Hjælpere ===================== */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtKm = (n) => (n == null || n === "" || isNaN(n) ? "–" : Number(n).toLocaleString("da-DK") + " km");
const fmtDate = (iso) => (iso ? new Date(iso + "T12:00:00").toLocaleDateString("da-DK", { day: "numeric", month: "short", year: "numeric" }) : "–");
const today = () => new Date().toISOString().slice(0, 10);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

function lsGet(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function lsSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { toast("Kunne ikke gemme på telefonen"); return false; }
}

/* ===================== Bundark ===================== */
const sheet = $("#sheet"), backdrop = $("#sheetBackdrop");
function openSheet(html, onMount) {
  sheet.innerHTML = html;
  sheet.classList.remove("hidden");
  backdrop.classList.remove("hidden");
  sheet.scrollTop = 0;
  onMount && onMount(sheet);
}
function closeSheet() {
  sheet.classList.add("hidden");
  backdrop.classList.add("hidden");
  sheet.innerHTML = "";
}
backdrop.addEventListener("click", closeSheet);

/* ---------- Appens egen "Er du sikker?" ----------
   Telefonens confirm()-boks kan blive blokeret på iPhone (især som webapp på hjemmeskærmen),
   og så skete der ingenting. Denne virker altid og ligger oven på alt andet, også ark og fuld skærm. */
function bekraeft(tekst, ja = "Ja", farlig = true) {
  return new Promise((svar) => {
    const boks = document.createElement("div");
    boks.className = "bekraeft";
    boks.innerHTML = `<div class="bekraeft-boks" role="alertdialog" aria-modal="true">
      <p>${esc(tekst)}</p>
      <div class="bekraeft-knapper"><button class="btn secondary" data-svar="nej">Annullér</button><button class="btn ${farlig ? "danger" : ""}" data-svar="ja">${esc(ja)}</button></div>
    </div>`;
    const luk = (v) => { boks.remove(); svar(v); };
    boks.addEventListener("click", (e) => { const b = e.target.closest("[data-svar]"); if (b) luk(b.dataset.svar === "ja"); else if (e.target === boks) luk(false); });
    document.body.appendChild(boks);
    boks.querySelector('[data-svar="ja"]').focus();
  });
}

/* ===================== Ruter ===================== */
const VEJTYPER = { kyst: "Kystvej", bakket: "Bakket/snoet", landevej: "Landevej" };
const LAENGDER = { kort: "Under 50 km", mellem: "50–80 km", lang: "Over 80 km" };
const COLORS = ["#e8590c", "#1971c2", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#f08c00", "#5f3dc4"];
let GEO = null;

async function loadGeometry() {
  if (GEO) return GEO;
  const res = await fetch("data/geometry.json");
  GEO = await res.json();
  ROUTES.forEach((r) => { r.km = GEO[r.id]?.km; r.min = GEO[r.id]?.min; r.line = GEO[r.id]?.line || []; });
  return GEO;
}

const filters = Object.assign({ hjem: "", region: "", laengde: "", vejtype: "" }, lsGet("mcapp.filters", {}));

function laengdeKlasse(km) { return km < 50 ? "kort" : km <= 80 ? "mellem" : "lang"; }
function filtered() {
  return ROUTES.filter((r) =>
    (!filters.hjem || r.hjem === filters.hjem) &&
    (!filters.region || r.region === filters.region) &&
    (!filters.laengde || laengdeKlasse(r.km) === filters.laengde) &&
    (!filters.vejtype || r.vejtype.includes(filters.vejtype))
  );
}
function fmtTid(min) { const h = Math.floor(min / 60), m = min % 60; return h ? `${h} t ${m} min` : `${m} min`; }

let map = null;
function lukFuldskaerm() {
  // Kort og infoboks, der lå i <body>, fjernes (siden tegnes forfra alligevel)
  fuldPladser.forEach(([node, plads]) => { node.remove(); if (plads.parentNode) plads.remove(); });
  fuldPladser = [];
  document.body.classList.remove("kort-fuld");
}
function destroyMap() { if (typeof lukFuldskaerm === "function") lukFuldskaerm(); if (typeof stopPosition === "function") stopPosition(); if (map) { try { map.remove(); } catch {} map = null; } }

/* ---------- Værn mod Mapbox-regning ----------
   Mapbox har intet udgiftsloft, så appen holder selv sit forbrug (pr. telefon, pr. måned) langt under
   Mapbox' gratis grænse (ca. 200.000 kortbilleder og 100.000 ruteberegninger). Over loftet bruges gratis
   kort (OpenStreetMap) og gratis ruteberegning (Valhalla/OSRM). Tælleren deles med sw.js. */
const MAPBOX_LOFT = { fliser: 20000, ruter: 3000 };
async function mapboxForbrug(felt) {
  let d = { maaned: new Date().toISOString().slice(0, 7), fliser: 0, ruter: 0 };
  try {
    const c = await caches.open("mcapp-forbrug");
    const r = await c.match("/__mapbox-forbrug");
    if (r) { const x = await r.json(); if (x.maaned === d.maaned) d = Object.assign(d, x); }
    if (felt) { d[felt]++; await c.put("/__mapbox-forbrug", new Response(JSON.stringify(d), { headers: { "Content-Type": "application/json" } })); }
  } catch { /* fx privat browsing: så tælles der ikke */ }
  lsSet("mcapp.mbforbrug", d);
  return d;
}
const mapboxOverLoft = (felt) => { const d = lsGet("mcapp.mbforbrug", {}); return d.maaned === new Date().toISOString().slice(0, 7) && d[felt] >= MAPBOX_LOFT[felt]; };

// Kortbilleder fra Mapbox' gadekort med tydelige bynavne og vejnumre. Det er en kopi af "Streets" i appens
// Mapbox-konto ("MC-app dansk"), hvor stednavne står på det lokale sprog: Danmark, København, Göteborg.
// Uden nøgle: OpenStreetMap. Nøglen er låst til appens adresse, så hele adressen sendes som referer.
function kortLag() {
  const osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  if (!window.MAPBOX_TOKEN || mapboxOverLoft("fliser")) return L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: osm });
  return L.tileLayer(`https://api.mapbox.com/styles/v1/schmidtdk73/cmwutdx9c00n701s6e91zg4ck/tiles/256/{z}/{x}/{y}@2x?access_token=${window.MAPBOX_TOKEN}`, {
    maxZoom: 19,
    referrerPolicy: "no-referrer-when-downgrade",
    attribution: '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> ' + osm
  });
}

function makeMap(el) {
  const m = L.map(el, { zoomControl: false, attributionControl: true });
  const lag = kortLag().addTo(m);
  // Afviser Mapbox fliserne (fx nøgle/adresse), skiftes der til OpenStreetMap, så kortet aldrig er tomt.
  if (window.MAPBOX_TOKEN) {
    let ok = 0, fejl = 0;
    lag.on("tileload", () => ok++);
    lag.on("tileerror", () => {
      if (++fejl >= 4 && ok === 0 && m.hasLayer(lag)) {
        m.removeLayer(lag);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        }).addTo(m);
      }
    });
  }
  L.control.zoom({ position: "topright" }).addTo(m);
  tilfoejFuldskaerm(m, el);
  if (typeof tilfoejPositionsknap === "function") tilfoejPositionsknap(m);
  return m;
}

/* ---------- Kortet i fuld skærm ----------
   Knappen lægger kortet over hele skærmen (også over fanerne). På "Kør ruten" lægges
   infokortet (km, beskeder) oven på kortet forneden. Tilbage-knappen eller ny side lukker igen. */
const FULD_IKON = '<svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M4 4h6v2H6v4H4V4Zm10 0h6v6h-2V6h-4V4ZM4 14h2v4h4v2H4v-6Zm14 0h2v6h-6v-2h4v-4Z"/></svg>';
const LUK_IKON = '<svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M8 4h2v6H4V8h4V4Zm6 0h2v4h4v2h-6V4ZM4 14h6v6H8v-4H4v-2Zm10 0h6v2h-4v4h-2v-6Z"/></svg>';
// På iPhone kan et kort inde i sidens rulleområde (main) ikke lægge sig over hele skærmen,
// så kortet (og på "Kør ruten" infoboksen) flyttes midlertidigt direkte ind i <body> og tilbage igen.
let fuldPladser = [];
function flytTilBody(node) {
  if (!node || node.parentNode === document.body) return;
  const plads = document.createComment("fuld-plads");
  node.parentNode.insertBefore(plads, node);
  fuldPladser.push([node, plads]);
  document.body.appendChild(node);
}
function flytTilbage() {
  fuldPladser.forEach(([node, plads]) => { if (plads.parentNode) plads.parentNode.replaceChild(node, plads); else node.remove(); });
  fuldPladser = [];
}
function saetFuldskaerm(m, el, til) {
  if (til) { flytTilBody(el); flytTilBody(document.querySelector(".ride-info")); } else flytTilbage();
  el.classList.toggle("fuld", til);
  document.body.classList.toggle("kort-fuld", til);
  const b = el.querySelector(".fuld-knap");
  if (b) { b.innerHTML = til ? LUK_IKON : FULD_IKON; b.setAttribute("aria-label", til ? "Luk fuld skærm" : "Vis kortet i fuld skærm"); }
  const info = document.querySelector(".ride-info");
  if (til && info) setTimeout(() => el.style.setProperty("--ride-h", info.offsetHeight + 16 + "px"), 30);
  [0, 60, 300].forEach((t) => setTimeout(() => m.invalidateSize(), t));
}
function tilfoejFuldskaerm(m, el) {
  const Knap = L.Control.extend({
    options: { position: "topright" },
    onAdd() {
      const b = L.DomUtil.create("button", "pos-knap fuld-knap");
      b.type = "button"; b.innerHTML = FULD_IKON; b.setAttribute("aria-label", "Vis kortet i fuld skærm");
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, "click", () => saetFuldskaerm(m, el, !el.classList.contains("fuld")));
      return b;
    }
  });
  new Knap().addTo(m);
  m.on("unload", () => document.body.classList.remove("kort-fuld"));
}

function chipRow(name, options, allLabel) {
  const cur = filters[name];
  return `<div class="chips" data-filter="${name}">
    <button class="chip ${!cur ? "on" : ""}" data-val="">${allLabel}</button>
    ${Object.entries(options).map(([v, l]) => `<button class="chip ${cur === v ? "on" : ""}" data-val="${esc(v)}">${esc(l)}</button>`).join("")}
  </div>`;
}

/* ---------- Filtre: én knap og et ark i stedet for fire rækker ---------- */
const FILTER_NAVNE = { hjem: "Rundtur fra", region: "Region", laengde: "Længde", vejtype: "Vejtype" };
function filterTekst(navn, v) { return navn === "hjem" ? "Fra " + v : navn === "laengde" ? LAENGDER[v] : navn === "vejtype" ? VEJTYPER[v] : v; }
function filterBar() {
  const aktive = Object.keys(FILTER_NAVNE).filter((n) => filters[n]);
  return `<div class="chips filterbar">
    <button class="chip naerknap ${filters.naer ? "on" : ""}" id="naerKnap">📍 Nær mig</button>
    <button class="chip filterknap ${aktive.length ? "on" : ""}" id="filterKnap">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v2H3V6Zm3 5h12v2H6v-2Zm3 5h6v2H9v-2Z"/></svg>Filtre${aktive.length ? ` · ${aktive.length}` : ""}
    </button>
    ${aktive.map((n) => `<button class="chip ryd" data-ryd="${n}" aria-label="Fjern filter ${esc(filterTekst(n, filters[n]))}">${esc(filterTekst(n, filters[n]))} <span>✕</span></button>`).join("")}
  </div>`;
}
function opdaterFiltre() {
  lsSet("mcapp.filters", filters);
  const y = view.scrollTop;
  return renderRuter().then(() => { view.scrollTop = y; });
}
function aabnFiltre() {
  const regions = Object.fromEntries([...new Set(ROUTES.map((r) => r.region))].sort().map((r) => [r, r]));
  const tegn = () => {
    const n = filtered().length;
    sheet.innerHTML = `
      <h2>Filtre</h2>
      <div class="filter-label">Rundtur fra</div>${chipRow("hjem", { Aars: "Aars", Hobro: "Hobro", Randers: "Randers" }, "Alle")}
      <div class="filter-label">Region</div>${chipRow("region", regions, "Hele landet")}
      <div class="filter-label">Længde</div>${chipRow("laengde", LAENGDER, "Alle")}
      <div class="filter-label">Vejtype</div>${chipRow("vejtype", VEJTYPER, "Alle")}
      <div class="btn-row" style="margin:18px 0 0">
        <button class="btn secondary" id="nulstil">Nulstil</button>
        <button class="btn" id="visRuter">Vis ${n} ${n === 1 ? "rute" : "ruter"}</button>
      </div>`;
    sheet.querySelectorAll(".chips").forEach((row) => row.addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      const navn = row.dataset.filter;
      filters[navn] = b.dataset.val;
      // "Rundtur fra" og "Region" kan modsige hinanden (fx Aars + Midtjylland). Så nulstilles den anden.
      const anden = navn === "hjem" ? "region" : navn === "region" ? "hjem" : "";
      if (anden && filters[anden] && !filtered().length) {
        filters[anden] = "";
        toast(anden === "region" ? "Region nulstillet, så ruterne fra " + filters.hjem + " vises" : "\"Rundtur fra\" nulstillet");
      }
      const x = sheet.scrollTop; opdaterFiltre(); tegn(); sheet.scrollTop = x;
    }));
    $("#nulstil", sheet).onclick = () => { Object.keys(FILTER_NAVNE).forEach((k) => (filters[k] = "")); opdaterFiltre(); tegn(); };
    $("#visRuter", sheet).onclick = closeSheet;
  };
  openSheet("", tegn);
}

// Lille tegning af rutens forløb til listen (ingen kortfliser, virker offline)
function ruteMini(line, farve) {
  if (!line || line.length < 2) return `<span class="rute-mini"></span>`;
  const step = Math.max(1, Math.floor(line.length / 120));
  const pts = line.filter((_, i) => i % step === 0).concat([line[line.length - 1]]);
  const k = Math.cos((pts[0][0] * Math.PI) / 180);
  const xs = pts.map((p) => p[1] * k), ys = pts.map((p) => -p[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 || 1e-6, h = Math.max(...ys) - y0 || 1e-6;
  const S = 44, sk = S / Math.max(w, h), ox = (S - w * sk) / 2 + 6, oy = (S - h * sk) / 2 + 6;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${((xs[i] - x0) * sk + ox).toFixed(1)} ${((ys[i] - y0) * sk + oy).toFixed(1)}`).join("");
  return `<span class="rute-mini" style="--c:${farve}"><svg viewBox="0 0 56 56" aria-hidden="true"><path d="${d}"/></svg></span>`;
}

/* ---------- Nær mig: ruterne sorteret efter afstand fra hvor man står ----------
   Positionen bruges kun på telefonen og gemmes ikke (kun valget "Nær mig" huskes). */
let minPos = null, posHenter = false;
function afstandTilRute(r, pos) {
  let min = Infinity;
  const step = Math.max(1, Math.floor(r.line.length / 150));
  for (let i = 0; i < r.line.length; i += step) min = Math.min(min, hav(pos, r.line[i]));
  return min;
}
function hentMinPos(stille) {
  if (!navigator.geolocation) { if (!stille) toast("Din telefon understøtter ikke placering"); filters.naer = false; return; }
  if (posHenter) return;
  posHenter = true;
  if (!stille) toast("Finder din position…");
  navigator.geolocation.getCurrentPosition(
    (p) => { posHenter = false; minPos = [p.coords.latitude, p.coords.longitude]; filters.naer = true; if (location.hash === "" || location.hash === "#ruter") opdaterFiltre(); },
    (e) => { posHenter = false; filters.naer = false; lsSet("mcapp.filters", filters); toast(e && e.code === 1 ? "Placering er ikke tilladt for appen" : "Kunne ikke finde din position"); if (location.hash === "" || location.hash === "#ruter") renderRuter(); },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
  );
}
const fmtAfstand = (km) => (km < 1 ? "du er ved ruten" : `${Math.round(km)} km herfra`);

let listeAaben = (() => { try { return JSON.parse(localStorage.getItem("mcapp.listeAaben")) === true; } catch { return false; } })();
async function renderRuter() {
  setHeader("Ruter");
  await loadGeometry();
  let list = filtered();
  if (filters.naer && !minPos) hentMinPos(true); // husket valg: find positionen igen i baggrunden
  const naer = filters.naer && minPos;
  if (naer) { list.forEach((r) => (r.afstand = afstandTilRute(r, minPos))); list = [...list].sort((a, b) => a.afstand - b.afstand); }
  const mine = DB.mineRuter || [];
  view.innerHTML = `
    <div id="map" class="map"></div>
    <div class="btn-row"><a class="btn block" href="#ny-rute">＋ Lav min egen rute</a></div>
    <div class="btn-row" style="padding-top:0"><button class="btn secondary block" id="importGpxBtn">📂 Importér GPX-fil</button></div>
    ${typeof kommendeArrangementer === "function" && kommendeArrangementer().length ? (() => { const a = kommendeArrangementer()[0]; return `<a class="card linkcard arr-teaser" href="#arrangementer">
      <div class="row"><span style="font-size:26px">📅</span><div class="grow"><b>Træf og messer</b><div class="muted">Næste: ${esc(a.navn)}, ${esc(datoTekst(a))}</div></div><span class="muted" style="font-size:22px">›</span></div></a>`; })() : ""}
    ${mine.length ? `<div class="section-title">Mine ruter</div>
    ${mine.map((r) => `
      <a class="card linkcard" href="#rute/${r.id}">
        <div class="row">${ruteMini(r.line, "#f26322")}<div class="grow"><b>${esc(r.navn)}</b><div class="muted">${r.km} km · ca. ${fmtTid(r.min)} · gemt ${fmtDate(r.oprettet)}</div></div>
        <span class="muted" style="font-size:22px">›</span></div>
      </a>`).join("")}` : ""}
    ${filterBar()}
    <button class="section-title fold-knap" id="listeFold" aria-expanded="${listeAaben}">${list.length} ${list.length === 1 ? "rute" : "ruter"}${naer ? " – nærmeste først" : ""}<span class="fold-pil">${listeAaben ? "▾" : "▸"}</span></button>
    <div id="ruteListe"${listeAaben ? "" : " hidden"}>
    ${list.length ? list.map((r) => `
      <button class="card" data-route="${r.id}">
        <div class="row">
          ${ruteMini(r.line, COLORS[ROUTES.indexOf(r) % COLORS.length])}
          <div class="grow">
            <h3>${esc(r.navn)}</h3>
            <div class="muted">${esc(r.region)} · ${r.km} km · ca. ${fmtTid(r.min)}</div>
            ${naer ? `<div class="afstand">📍 ${fmtAfstand(r.afstand)}</div>` : ""}
            ${r.hjem ? `<span class="tag home">Rundtur fra ${esc(r.hjem)}</span>` : ""}${r.vejtype.map((v) => `<span class="tag">${VEJTYPER[v]}</span>`).join("")}
          </div>
          <span class="muted" style="font-size:22px">›</span>
        </div>
      </button>`).join("") : `<div class="empty">Ingen ruter matcher filtrene.</div>`}
    </div>
    <p class="muted pad">Ruteforløb er beregnet på OpenStreetMap-veje. Tjek altid skiltning og lokale forhold – veje kan være lukkede eller ændrede.</p>
  `;

  $("#listeFold").onclick = () => {
    listeAaben = !listeAaben; lsSet("mcapp.listeAaben", listeAaben);
    $("#ruteListe").hidden = !listeAaben;
    $("#listeFold").setAttribute("aria-expanded", listeAaben);
    $("#listeFold .fold-pil").textContent = listeAaben ? "▾" : "▸";
  };
  $("#filterKnap").onclick = aabnFiltre;
  $("#importGpxBtn").onclick = importerGpx;
  $("#naerKnap").onclick = () => { if (filters.naer) { filters.naer = false; opdaterFiltre(); } else hentMinPos(false); };
  view.querySelectorAll("[data-ryd]").forEach((b) => (b.onclick = () => { filters[b.dataset.ryd] = ""; opdaterFiltre(); }));
  view.querySelectorAll("[data-route]").forEach((b) => b.addEventListener("click", () => { location.hash = "#rute/" + b.dataset.route; }));

  destroyMap();
  map = makeMap($("#map"));
  // Kortet viser kun de ruter, der matcher filtrene (ingen match = tomt Danmarkskort)
  const group = L.featureGroup();
  list.forEach((r) => {
    const pl = L.polyline(r.line, { color: COLORS[ROUTES.indexOf(r) % COLORS.length], weight: 5, opacity: 0.9 });
    pl.bindTooltip(r.navn);
    pl.on("click", () => { location.hash = "#rute/" + r.id; });
    group.addLayer(pl);
  });
  // Udsnittet sættes, før lagene lægges på kortet
  if (naer) {
    // Vis positionen og de nærmeste ruter
    const b = L.latLngBounds([minPos, minPos]);
    list.slice(0, 3).forEach((r) => r.line.forEach((p) => b.extend(p)));
    map.fitBounds(b, { padding: [20, 20] });
  } else if (list.length) map.fitBounds(group.getBounds(), { padding: [20, 20] });
  else map.fitBounds([[54.55, 8.07], [57.75, 12.69]]);
  group.addTo(map);
  if (naer) L.circleMarker(minPos, { radius: 8, color: "#fff", weight: 3, fillColor: "#1971c2", fillOpacity: 1 }).bindTooltip("Du er her").addTo(map);
}

async function renderRute(id) {
  await loadGeometry();
  const r = findRoute(id);
  if (!r) { location.hash = "#ruter"; return; }
  setHeader(r.egen ? (r.delt ? "Delt rute" : r.importeret ? "Importeret rute" : "Min rute") : r.navn, true);
  const gemt = r.egen && (DB.mineRuter || []).some((x) => x.id === r.id);
  view.innerHTML = `
    <div id="map" class="map small"></div>
    ${r.egen ? `<div class="pad" style="padding-bottom:4px"><b>${esc(r.navn)}</b>${r.importeret ? `<div class="muted">Importeret GPX · ligger kun på din telefon</div>` : ""}${r.delt && !gemt ? `<div class="muted">Delt med dig. Tryk "Gem rute" for at beholde den.</div>` : ""}</div>` : ""}
    <button class="optag-stor" id="optagBtn">
      <span class="optag-prik"></span>
      <span class="grow"><b>${optag && !optag.slut && optag.rute === r.id ? "Fortsæt turen" : "Start ruten"}</b><span>Kør i appen med kort, din position og km tilbage</span></span>
      <span class="pil">›</span>
    </button>
    <div class="card">
      <div class="kv">
        <div>Længde</div><div>${r.km} km</div>
        <div>Køretid (uden stop)</div><div>ca. ${fmtTid(r.min)}</div>
        <div>Start</div><div>${esc(r.start)}</div>
        <div>Slut</div><div>${esc(r.slut)}</div>
        ${r.region ? `<div>Region</div><div>${esc(r.region)}</div>` : ""}
        ${r.stats ? `
          <div>Sving</div><div>${r.stats.sving} °/km ${niveau(r.stats.sving, 40, 80)}</div>
          ${r.stats.stigning != null ? `<div>Stigning</div><div>${String(r.stats.stigning).replace(".", ",")} m/km ${niveau(r.stats.stigning, 5, 9)}</div>` : ""}
          <div>Små veje</div><div>${r.stats.smaa} % ${niveau(r.stats.smaa, 40, 65)}</div>
          ${r.stats.grus != null ? `<div>Grusvej</div><div>ca. ${r.stats.grus} km</div>` : ""}` : ""}
      </div>
      <div style="margin-top:6px">${r.vejtype.map((v) => `<span class="tag">${VEJTYPER[v]}</span>`).join("")}</div>
    </div>
    <div class="section-title">Vejret på turen</div>
    <div class="card" id="rutevejr"></div>
    <div class="section-title">Vejarbejde</div>
    <div class="card" id="vejarbejde"><div class="muted">Henter vejarbejder…</div></div>
    <div class="section-title">Benzin</div>
    <div class="card" id="benzin"></div>
    <div class="btn-row">
      <button class="btn" id="gpxBtn">Send til Beeline</button>
      <a class="btn secondary" target="_blank" rel="noopener" href="${mapsLink(r)}">Åbn i Kort</a>
    </div>
    ${r.egen ? `<div class="btn-row">
      ${gemt ? `<button class="btn danger" id="delRouteBtn">Slet rute</button>` : `<button class="btn" id="saveRouteBtn">Gem rute</button>`}
      ${r.importeret ? "" : `<a class="btn secondary" href="#ny-rute">Lav en ny</a>`}
    </div>` : ""}
    <div class="btn-row">
      ${r.importeret ? "" : `<button class="btn secondary" id="delLinkBtn">🔗 Del ruten</button>`}
      <button class="btn secondary" id="gpxEksportBtn">⬇︎ GPX-fil</button>
    </div>
    ${window.mcNative ? "" : `<div class="center-link"><a href="#" id="beelineHelp">Hvorfor står Beeline ikke i delingsarket?</a></div>`}
    <div class="btn-row">
      <button class="btn secondary block" id="logTripBtn">Log tur i dagbogen (uden GPS)</button>
    </div>
    <div id="undervejs"></div>
    <div class="section-title">Om ruten</div>
    <div class="card"><p style="margin:0">${esc(r.beskrivelse)}</p></div>
    ${r.stop.length ? `<div class="section-title">Gode stop</div>
    <div class="card"><ul class="stops">${r.stop.map((s) => `<li><b>${esc(s.navn)}</b><span class="muted">${esc(s.tekst)}</span></li>`).join("")}</ul></div>` : ""}
    ${r.kilder.length ? `<div class="section-title">Kilder</div>
    <div class="card sources"><ul class="stops">${r.kilder.map((k) => `<li><a href="${esc(k.url)}" target="_blank" rel="noopener">${esc(k.navn)}</a></li>`).join("")}</ul></div>` : ""}
  `;
  if ($("#saveRouteBtn")) $("#saveRouteBtn").onclick = () => { gemEgenRute(r); toast("Ruten er gemt under Mine ruter"); renderRute(id); };
  if ($("#delRouteBtn")) $("#delRouteBtn").onclick = async () => { if (await bekraeft("Slet denne rute?", "Slet")) { sletEgenRute(r.id); location.hash = "#ruter"; } };
  // I iPhone-appen står Beeline direkte i delingsmenuen; i Safari skal man via Filer (se guiden)
  $("#gpxBtn").addEventListener("click", () => (window.mcNative ? downloadGpx(r) : beelineHjaelp(r)));
  // Samme fil – på iPhone åbner delingsarket, hvor "Gem i Filer" eller en anden GPS-app kan vælges
  $("#gpxEksportBtn").addEventListener("click", () => downloadGpx(r));
  if ($("#delLinkBtn")) $("#delLinkBtn").addEventListener("click", () => delRute(r));
  if ($("#beelineHelp")) $("#beelineHelp").addEventListener("click", (e) => { e.preventDefault(); beelineHjaelp(r); });
  $("#logTripBtn").addEventListener("click", () => editTrip(null, r.id));
  $("#optagBtn").addEventListener("click", () => {
    if (optag && !optag.slut) { location.hash = "#optag"; return; }
    if (r.egen && !(DB.mineRuter || []).some((x) => x.id === r.id)) gemEgenRute(r); // så turen kan pege på ruten bagefter
    startOptagelse(r.id);
  });
  initBenzin(r.km);
  initRuteVejr(r);

  destroyMap();
  map = makeMap($("#map"));
  const pl = L.polyline(r.line, { color: "#e8590c", weight: 5 }).addTo(map);
  L.circleMarker(r.line[0], { radius: 8, color: "#fff", weight: 3, fillColor: "#2f9e44", fillOpacity: 1 }).bindTooltip("Start: " + r.start).addTo(map);
  L.circleMarker(r.line[r.line.length - 1], { radius: 8, color: "#fff", weight: 3, fillColor: "#c92a2a", fillOpacity: 1 }).bindTooltip("Slut: " + r.slut).addTo(map);
  map.fitBounds(pl.getBounds(), { padding: [20, 20] });
  initUndervejs(r);
  initVejarbejde(r);
}

/* ---------- Benzinøkonomi ----------
   Forbrug ud fra hvor mange km MC'en kører på literen, og OK's listepris (data/benzinpris.json,
   opdateres hver nat af .github/workflows/benzinpris.yml). Valgene gemmes på telefonen. */
const BENZIN_KEY = "mcapp.benzin";
let benzinPris = null;
async function hentBenzinPris() {
  if (benzinPris) return benzinPris;
  try {
    benzinPris = await (await fetch("data/benzinpris.json", { cache: "no-cache" })).json();
    lsSet("mcapp.benzinpris", benzinPris);
  } catch { benzinPris = lsGet("mcapp.benzinpris", null); } // offline: sidst kendte pris
  return benzinPris;
}

const kr = (v, d = 2) => v.toLocaleString("da-DK", { minimumFractionDigits: d, maximumFractionDigits: d });

async function initBenzin(km) {
  const boks = $("#benzin"); if (!boks) return;
  const v = Object.assign({ kml: "", oktan: "95" }, lsGet(BENZIN_KEY, {}));
  boks.innerHTML = `
    <label class="field" style="margin-bottom:10px">Km pr. liter
      <input id="kml" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="fx 20 eller 22,5" value="${esc(String(v.kml))}" style="font-size:16px">
    </label>
    <div class="chips" id="oktanChips" style="padding:0 0 10px">
      ${["95", "100"].map((o) => `<button class="chip ${v.oktan === o ? "on" : ""}" data-oktan="${o}">${o} oktan</button>`).join("")}
    </div>
    <div class="kv" id="benzinTal"></div>
    <div class="muted" id="benzinKilde" style="font-size:12px;margin-top:8px"></div>`;
  const pris = await hentBenzinPris();
  const vis = () => {
    const kml = parseFloat(String(v.kml).replace(",", "."));
    const tal = $("#benzinTal");
    if (!(kml > 0)) { tal.innerHTML = `<div>Forbrug</div><div class="muted">Tast km/l</div>`; }
    else {
      const liter = km / kml;
      // Begge oktantal vises, så forskellen altid kan ses; det valgte er markeret
      tal.innerHTML = `<div>Forbrug på ${km} km</div><div>${kr(liter, 1)} l</div>` +
        (pris && pris.priser ? ["95", "100"].map((o) => {
          const valgt = o === v.oktan, lp = pris.priser[o];
          return lp ? `<div${valgt ? "" : ' style="opacity:.6"'}>${valgt ? "✓ " : ""}${o} oktan (${kr(lp)} kr/l)</div><div${valgt ? "" : ' style="opacity:.6;font-weight:400"'}>ca. ${kr(Math.round(liter * lp), 0)} kr</div>` : "";
        }).join("") : `<div>Pris</div><div class="muted">ingen benzinpris</div>`);
    }
    $("#benzinKilde").textContent = pris && pris.priser ? `Listepriser fra OK, senest ændret ${new Date(pris.dato).toLocaleDateString("da-DK", { day: "numeric", month: "long" })}. Prisen ved standeren kan være lavere.` : "Benzinprisen kunne ikke hentes.";
  };
  // Tekstfelt (ikke type=number): iPhonens danske tastatur giver komma, som et talfelt afviser
  $("#kml").oninput = (e) => { v.kml = e.target.value.replace(/[^0-9.,]/g, ""); if (e.target.value !== v.kml) e.target.value = v.kml; lsSet(BENZIN_KEY, v); vis(); };
  $("#kml").onkeydown = (e) => { if (e.key === "Enter") e.target.blur(); };
  boks.querySelectorAll("#oktanChips .chip").forEach((b) => (b.onclick = () => {
    v.oktan = b.dataset.oktan; lsSet(BENZIN_KEY, v);
    boks.querySelectorAll("#oktanChips .chip").forEach((c) => c.classList.toggle("on", c === b));
    vis();
  }));
  vis();
}

// Lille vurdering ved rutens tal: lav / middel / høj (grænser sat ud fra danske landeveje)
function niveau(v, middel, hoej) {
  const [t, c] = v >= hoej ? ["høj", "ok"] : v >= middel ? ["middel", "soon"] : ["lav", "none"];
  return `<span class="niveau ${c}">${t}</span>`;
}

function mapsLink(r) {
  // Apple Kort med start → slut via et punkt midt på ruten
  const a = r.line[0], mid = r.line[Math.floor(r.line.length / 2)], b = r.line[r.line.length - 1];
  const end = (a[0] === b[0] && a[1] === b[1]) || Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01 ? mid : b;
  return `https://maps.apple.com/?saddr=${a[0]},${a[1]}&daddr=${end[0]},${end[1]}&dirflg=d`;
}

function gpxString(r) {
  const xe = (s) => esc(s);
  const pts = r.line.map(([lat, lon]) => `      <trkpt lat="${lat}" lon="${lon}"/>`).join("\n");
  const first = r.line[0], last = r.line[r.line.length - 1];
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="MC-app" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${xe(r.navn)}</name>
    <desc>${xe(r.beskrivelse)}</desc>
    <copyright author="OpenStreetMap-bidragydere"><license>https://opendatacommons.org/licenses/odbl/</license></copyright>
  </metadata>
  <wpt lat="${first[0]}" lon="${first[1]}"><name>Start: ${xe(r.start)}</name></wpt>
${r.stop.filter((s) => s.pos).map((s) => `  <wpt lat="${s.pos[0]}" lon="${s.pos[1]}"><name>${xe(s.navn)}</name><desc>${xe(s.tekst)}</desc></wpt>\n`).join("")}  <wpt lat="${last[0]}" lon="${last[1]}"><name>Slut: ${xe(r.slut)}</name></wpt>
  <trk>
    <name>${xe(r.navn)}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}

function gpxFilnavn(r) {
  const ren = r.navn.toLowerCase().replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return (ren || r.id).slice(0, 60) + ".gpx";
}

// iPhonens delingsark viser ikke Beeline (eller Garmin/Komoot) for GPX-filer fra en webside – en fejl i iOS siden
// version 17 (WebKit bug 261498). Derfor: gem filen i Filer først, og importér den derfra i Beeline.
function beelineHjaelp(r) {
  openSheet(`
    <h2>Send ruten til Beeline</h2>
    <p class="muted" style="margin-top:0">iPhonen viser desværre ikke Beeline, når en webapp deler en GPX-fil (en fejl i iOS). Det klares i to trin:</p>
    <ol class="steps">
      <li><b>Gem filen:</b> tryk på knappen herunder og vælg <b>Gem i Filer</b> › <b>På min iPhone</b> › <b>Gem</b>.</li>
      <li><b>Åbn Beeline</b> › <b>Plan ride</b> › tandhjulet › vælg <b>motorcykel</b> › <b>Import GPX route</b>. Vælg filen under Gennemse › På min iPhone, og vælg <b>Turn-by-turn</b>.</li>
    </ol>
    <p class="muted">Du kan også prøve fra appen <b>Filer</b>: hold fingeren på filen › <b>Del</b> › <b>Beeline</b>. Det afhænger af Beeline-appen, om den står der.</p>
    <p class="muted">Filen hedder <b>${esc(gpxFilnavn(r))}</b>. Beeline tilpasser ruten til sit eget kort, så der kan være små forskelle.</p>
    <button class="btn block" id="sendNu">1. Gem GPX-fil</button>
    <button class="btn secondary block" id="lukHjaelp" style="margin-top:8px">Luk</button>`, (s) => {
    $("#sendNu", s).onclick = () => downloadGpx(r);
    $("#lukHjaelp", s).onclick = closeSheet;
  });
}

async function downloadGpx(r) {
  const name = gpxFilnavn(r);
  // I iPhone-appen: telefonens egen delingsmenu (her står Beeline, Garmin, Komoot osv.)
  if (window.mcNative) { window.mcNative.del(name, gpxString(r)); return; }
  const blob = new Blob([gpxString(r)], { type: "application/gpx+xml" });
  // På iPhone giver delingsarket mulighed for at gemme i Filer eller åbne i en GPS-app
  try {
    const file = new File([blob], name, { type: "application/gpx+xml" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: r.navn });
      return;
    }
  } catch (e) {
    if (e && e.name === "AbortError") return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ===================== Data =====================
   Ture, pakkelister og egne ruter gemmes lokalt på telefonen.
   (Ældre data fra den fjernede "Min MC"-fane bliver liggende urørt.) */
const KEY = "mcapp.v1";

function defaultData() {
  return {
    ture: [],
    mineRuter: [],
    pakkelister: null // oprettes med standardlister første gang (se ture.js)
  };
}
let DB = Object.assign(defaultData(), lsGet(KEY, {}));
function save() { lsSet(KEY, DB); }

function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
const numOrEmpty = (v) => (v === "" || v == null ? "" : Number(String(v).replace(",", ".")));

async function exportData() {
  const name = `mc-app-backup-${today()}.json`;
  if (window.mcNative) { window.mcNative.del(name, JSON.stringify(DB, null, 2)); return; }
  const blob = new Blob([JSON.stringify(DB, null, 2)], { type: "application/json" });
  try {
    const file = new File([blob], name, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: "MC-app backup" }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function importData(ev, efter) {
  const file = ev.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const d = JSON.parse(reader.result);
      if (!d || typeof d !== "object" || !(Array.isArray(d.ture) || Array.isArray(d.mineRuter) || Array.isArray(d.log))) throw new Error("format");
      if (!(await bekraeft("Erstat de nuværende data med backuppen?", "Erstat"))) return;
      DB = Object.assign(defaultData(), d);
      save(); toast("Backup gendannet"); efter && efter();
    } catch { toast("Filen kunne ikke læses som backup"); }
  };
  reader.readAsText(file);
  ev.target.value = "";
}

/* ===================== Navigation ===================== */
const view = $("#view");
const backBtn = $("#backBtn");
backBtn.onclick = () => (history.length > 1 ? history.back() : (location.hash = "#ruter"));

function setHeader(title, back = false) {
  $("#title").textContent = title;
  backBtn.classList.toggle("hidden", !back);
}

document.querySelectorAll(".tabbar button").forEach((b) => (b.onclick = () => { location.hash = "#" + b.dataset.tab; }));

function route() {
  closeSheet();
  const h = location.hash.slice(1) || "ruter";
  if (h === "mc" || h.startsWith("mc/")) { location.replace("#ruter"); return; }
  const tab = h === "optag" ? "ture" : ["vejr", "ture"].find((t) => h === t || h.startsWith(t + "/")) || "ruter";
  document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  view.scrollTop = 0;
  if (h === "ny-rute") renderPlanner();
  else if (h === "optag") renderOptag();
  else if (h.startsWith("rute/")) renderRute(h.slice(5));
  else if (h.startsWith("delt/")) visDeltRute(h.slice(5));
  else if (h === "arrangementer") { destroyMap(); renderArrangementer(); }
  else if (tab === "vejr") { destroyMap(); renderVejr(); }
  else if (tab === "ture") { destroyMap(); renderTure(h.split("/").slice(1)); }
  else renderRuter();
}
window.addEventListener("hashchange", route);

function updateOnline() { $("#offlineBadge").classList.toggle("hidden", navigator.onLine); }
window.addEventListener("online", updateOnline);
window.addEventListener("offline", updateOnline);

// Start når alle scripts (vejr.js, ture.js) er indlæst
window.addEventListener("DOMContentLoaded", () => {
  updateOnline();
  if (window.MAPBOX_TOKEN) mapboxForbrug(); // opdater loft-status til kortene
  // Fjern et evt. tal på app-ikonet fra den tidligere servicepåmindelse
  if ("clearAppBadge" in navigator) navigator.clearAppBadge().catch(() => {});
  route();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

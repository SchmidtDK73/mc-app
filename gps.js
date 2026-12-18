"use strict";
/* ===================== GPS =====================
   1) Min position på kortet: knap på alle kort, viser en blå prik (og følger med, når den er slået til).
   2) Optag tur: måler km, tid og spor mens appen er åben. Gemmes i dagbogen med benzinforbrug.
   En webapp på iPhone får kun GPS, mens skærmen er tændt og appen er åben. Skærmen holdes tændt
   (Wake Lock), og huller (fx skærmen slukket) lukkes med en lige linje, som turen gøres opmærksom på. */

const OPTAG_KEY = "mcapp.optagelse";
const kmMellem = ([a, b], [c, d]) => {
  const R = 6371, r = Math.PI / 180, dLat = (c - a) * r, dLon = (d - b) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
const fmtVarighed = (ms) => { const m = Math.floor(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} t ${m % 60} min` : `${m} min`; };

const placeringIkkeTilladt = () => "Placering er ikke tilladt – slå det til under Indstillinger › " + (window.mcNative ? "Apps › MC-app › Placering" : "Safari › Placering");

/* ---------- 1) Min position på kortet ---------- */
let posWatch = null, posLag = null, posFoelg = false;

function stopPosition() {
  if (posWatch != null) navigator.geolocation.clearWatch(posWatch);
  posWatch = null; posLag = null; posFoelg = false;
}

function tilfoejPositionsknap(m) {
  if (!navigator.geolocation) return;
  const Knap = L.Control.extend({
    options: { position: "topright" },
    onAdd() {
      const b = L.DomUtil.create("button", "pos-knap");
      b.type = "button"; b.title = "Min position"; b.setAttribute("aria-label", "Vis min position");
      b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm9 3h-2.07A7 7 0 0 0 13 5.07V3h-2v2.07A7 7 0 0 0 5.07 11H3v2h2.07A7 7 0 0 0 11 18.93V21h2v-2.07A7 7 0 0 0 18.93 13H21v-2Zm-9 6a5 5 0 1 1 0-10 5 5 0 0 1 0 10Z"/></svg>';
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, "click", () => {
        if (posWatch == null) { startPosition(m, b); return; }
        posFoelg = !posFoelg; b.classList.toggle("foelg", posFoelg);
        if (posFoelg && posLag) m.setView(posLag.prik.getLatLng(), Math.max(m.getZoom(), 14));
      });
      return b;
    }
  });
  new Knap().addTo(m);
  // Stop med at følge, når man selv flytter kortet
  m.on("dragstart", () => { posFoelg = false; document.querySelectorAll(".pos-knap").forEach((x) => x.classList.remove("foelg")); });
}

function startPosition(m, knap) {
  knap.classList.add("aktiv", "foelg"); posFoelg = true;
  let foerste = true;
  posWatch = navigator.geolocation.watchPosition((p) => {
    const ll = [p.coords.latitude, p.coords.longitude];
    if (!posLag) {
      posLag = {
        ring: L.circle(ll, { radius: p.coords.accuracy, color: "#1c7ed6", weight: 1, fillOpacity: 0.12, interactive: false }).addTo(m),
        prik: L.circleMarker(ll, { radius: 7, color: "#fff", weight: 3, fillColor: "#1c7ed6", fillOpacity: 1 }).bindTooltip("Du er her").addTo(m)
      };
    } else { posLag.prik.setLatLng(ll); posLag.ring.setLatLng(ll).setRadius(p.coords.accuracy); }
    if (posFoelg) foerste ? m.setView(ll, Math.max(m.getZoom(), 14)) : m.panTo(ll);
    foerste = false;
  }, (e) => {
    stopPosition(); knap.classList.remove("aktiv", "foelg");
    toast(e.code === 1 ? placeringIkkeTilladt() : "Kunne ikke finde din position");
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}

/* ---------- 2) Optag tur ---------- */
// Tilstanden gemmes løbende, så en optagelse overlever at appen genindlæses
let optag = lsGet(OPTAG_KEY, null); // { start, rute, pkt: [[lat,lon,tid]], km, gabKm, pauseMs, pauseFra, kører }
let optagWatch = null, wakeLock = null, optagTimer = null, sidsteFix = null, afvist = 0;

const gemOptag = () => lsSet(OPTAG_KEY, optag);
const koertMs = () => optag ? (optag.slut || Date.now()) - optag.start - optag.pauseMs - (optag.pauseFra ? Date.now() - optag.pauseFra : 0) : 0;

async function holdSkaermTaendt() {
  try { if ("wakeLock" in navigator && !wakeLock && document.visibilityState === "visible") { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => (wakeLock = null)); } } catch { /* ikke understøttet */ }
}

// I iPhone-appen kommer punkter fra tiden med slukket skærm samlet (iBatch): gem og tegn kun én gang til sidst
const iBatch = () => !!(window.mcNative && window.mcNative.iBatch);
const opdaterOptag = (gem) => { if (iBatch()) return; if (gem) gemOptag(); visOptag(); };
window.addEventListener("mcgps-batch", () => { if (optag) { gemOptag(); visOptag(); } });

function nytPunkt(p) {
  if (!optag || optag.pauseFra) return;
  const { latitude: lat, longitude: lon, accuracy } = p.coords;
  const forrigeFix = sidsteFix;
  sidsteFix = { acc: accuracy, t: Date.now(), ts: p.timestamp || Date.now(), pos: accuracy <= 150 ? [lat, lon] : sidsteFix && sidsteFix.pos };
  // Fart (km/t) og retning til navigationsvisningen – fra GPS'en, ellers regnet fra de to seneste positioner
  const { speed, heading } = p.coords;
  let fart = speed != null && speed >= 0 ? speed * 3.6 : null, kurs = heading != null && isFinite(heading) && heading >= 0 ? heading : null;
  if (forrigeFix && forrigeFix.pos && sidsteFix.pos && accuracy <= 50) {
    const d = kmMellem(forrigeFix.pos, sidsteFix.pos), h = (sidsteFix.ts - (forrigeFix.ts || forrigeFix.t)) / 3600000;
    if (fart == null && h > 0.0003 && d / h < 300) fart = d / h; // mindst ca. 1 sek. mellem målingerne
    if (kurs == null && d > 0.008) kurs = retning(forrigeFix.pos, sidsteFix.pos);
  }
  sidsteFix.fart = fart != null && fart < 2 ? 0 : fart;
  sidsteFix.kurs = kurs != null && (sidsteFix.fart == null || sidsteFix.fart >= 4) ? kurs : forrigeFix && forrigeFix.kurs;
  if (accuracy > 50) { opdaterOptag(); return; } // for upræcist (fx lige efter start)
  const ny = [Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, p.timestamp || Date.now()];
  const forrige = optag.pkt[optag.pkt.length - 1];
  if (forrige) {
    const d = kmMellem(forrige, ny), timer = (ny[2] - forrige[2]) / 3600000;
    if (d < 0.01) { opdaterOptag(); return; }              // under 10 m: GPS-støj, stå stille
    if (timer > 0 && d / timer > 250) {                     // urealistisk spring: afvis …
      if (++afvist < 3) { opdaterOptag(); return; }
      optag.pkt.push(ny); afvist = 0; opdaterOptag(true); return; // … men 3 i træk = det forrige punkt var forkert; start forfra herfra uden km
    }
    afvist = 0;
    if (ny[2] - forrige[2] > 60000 && d > 0.3) optag.gabKm += d; // hul (skærm slukket): lige linje
    optag.km += d;
  }
  optag.pkt.push(ny); opdaterOptag(true);
}

// Kompasretning (0 = nord) fra a til b
function retning(a, b) {
  const r = Math.PI / 180, y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r);
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

function startGps() {
  if (optagWatch != null || !optag) return;
  optagWatch = navigator.geolocation.watchPosition(nytPunkt, (e) => {
    if (e.code === 1) { toast(placeringIkkeTilladt()); stopGps(); }
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000, baggrund: true }); // baggrund: kun iPhone-appen (fortsætter med slukket skærm)
  holdSkaermTaendt();
  clearInterval(optagTimer); optagTimer = setInterval(visOptag, 1000);
  visOptagMaerke();
}

function stopGps() {
  if (optagWatch != null) navigator.geolocation.clearWatch(optagWatch);
  optagWatch = null; clearInterval(optagTimer);
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null; visOptagMaerke();
}

// I iPhone-appen: fortsæt en igangværende optagelse med det samme, når appen (gen)starter
if (window.mcNative && optag && !optag.slut && !optag.pauseFra) setTimeout(startGps, 0);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && optag && !optag.pauseFra) holdSkaermTaendt();
});

function startOptagelse(ruteId) {
  if (!navigator.geolocation) { toast("Denne telefon har ikke GPS i browseren"); return; }
  optag = { start: Date.now(), rute: ruteId || "", pkt: [], km: 0, gabKm: 0, pauseMs: 0, pauseFra: null };
  if (typeof nulstilRideTil === "function") nulstilRideTil();
  gemOptag(); startGps();
  if (location.hash === "#optag") renderOptag(); else location.hash = "#optag";
}

function pauseOptagelse() {
  if (!optag) return;
  if (optag.pauseFra) { optag.pauseMs += Date.now() - optag.pauseFra; optag.pauseFra = null; startGps(); }
  else { optag.pauseFra = Date.now(); stopGps(); }
  gemOptag(); renderOptag();
}

function afslutOptagelse() {
  if (!optag) return;
  if (optag.pauseFra) { optag.pauseMs += Date.now() - optag.pauseFra; optag.pauseFra = null; }
  if (!optag.slut) optag.slut = Date.now();
  stopGps(); gemOptag();
  const ms = koertMs(), km = Math.round(optag.km * 10) / 10;
  const b = Object.assign({ kml: "", oktan: "95" }, lsGet("mcapp.benzin", {}));
  const kml = parseFloat(String(b.kml).replace(",", "."));
  const pris = lsGet("mcapp.benzinpris", null);
  const lpris = pris && pris.priser ? pris.priser[b.oktan] : null;
  const benzin = kml > 0 ? { liter: Math.round((km / kml) * 10) / 10, oktan: b.oktan, kr: lpris ? Math.round((km / kml) * lpris) : null } : null;
  const noter = [
    `Optaget med GPS: ${fmtVarighed(ms)} i bevægelse${ms > 60000 ? `, gns. ${Math.round(km / (ms / 3600000))} km/t` : ""}.`,
    optag.gabKm > 1 ? `Heraf ca. ${Math.round(optag.gabKm)} km målt i lige linje, mens GPS'en var afbrudt.` : "",
    benzin ? `Benzin: ca. ${kr(benzin.liter, 1)} l ${benzin.oktan} oktan${benzin.kr != null ? ` ≈ ${benzin.kr} kr` : ""}.` : ""
  ].filter(Boolean).join(" ");
  const spor = optag.pkt.length > 1 ? forenkl(optag.pkt.map(([la, lo]) => [la, lo]), 0.00005) : [];
  editTrip(null, optag.rute || null, { dato: new Date(optag.start).toLocaleDateString("sv-SE"), km, noter, ekstra: { gps: true, spor, minutter: Math.round(ms / 60000), benzin } },
    () => { optag = null; localStorage.removeItem(OPTAG_KEY); visOptagMaerke(); });
}

async function kasserOptagelse() {
  if (!(await bekraeft("Kassér optagelsen? Den kan ikke findes igen.", "Kassér"))) return;
  stopGps(); optag = null; localStorage.removeItem(OPTAG_KEY); visOptagMaerke(); location.hash = "#ture";
}

// Lille "● Optager"-mærke i toppen, når man er på en anden side
function visOptagMaerke() {
  let m = $("#optagMaerke");
  if (!m) {
    m = document.createElement("button"); m.id = "optagMaerke"; m.className = "optag-maerke";
    m.onclick = () => (location.hash = "#optag");
    document.querySelector(".topbar").appendChild(m);
  }
  const vis = optag && !optag.slut && location.hash !== "#optag";
  m.classList.toggle("hidden", !vis);
  if (vis) m.textContent = optag.pauseFra ? "❚❚ Pause" : "● Optager";
}
window.addEventListener("hashchange", visOptagMaerke);

let optagKort = null, optagLinje = null;
function renderOptag() {
  setHeader("Optag tur", true);
  if (optag && optag.slut) {
    // Stoppet, men turen er ikke gemt endnu (fx hvis gem-arket blev lukket)
    if (typeof navLuk === "function") navLuk();
    destroyMap();
    view.innerHTML = `
      <div class="card"><b>Optagelsen er stoppet</b><div class="muted">${kr(optag.km, 1)} km · ${fmtVarighed(koertMs())}. Turen er ikke gemt endnu.</div></div>
      <div class="btn-row"><button class="btn" id="gemOpt">Gem i dagbogen</button><button class="btn danger" id="kasserOpt">Kassér</button></div>`;
    $("#gemOpt").onclick = afslutOptagelse;
    $("#kasserOpt").onclick = kasserOptagelse;
    return;
  }
  if (!optag) {
    destroyMap();
    view.innerHTML = `
      <div class="card">
        <p style="margin-top:0">Appen måler, hvor langt du kører, hvor længe, og hvilken vej. Turen gemmes i dagbogen med benzinforbrug.</p>
        <p class="muted">${window.mcNative
          ? "GPS'en bliver ved, også når skærmen er slukket eller du bruger andre apps, til du selv stopper optagelsen. En blå markering øverst på skærmen viser, at den kører."
          : "Vigtigt på iPhone: GPS virker kun, mens appen er åben og skærmen er tændt. Sæt telefonen i en holder, gerne med strøm. Appen forsøger selv at holde skærmen tændt."}</p>
      </div>
      <div class="btn-row"><button class="btn block" id="startOpt">▶︎ Start optagelse</button></div>`;
    $("#startOpt").onclick = () => startOptagelse("");
    return;
  }
  const r = optag.rute ? findRoute(optag.rute) : null;
  setHeader(r ? "Kør ruten" : "Optag tur", true);
  view.innerHTML = `
    <div id="map" class="map ride${r ? "" : " nav"}"></div>
    ${r ? `<div class="card ride-info${rideLille ? " lille" : ""}" id="rideInfo">
      <button class="ride-skjul" id="rideSkjul" type="button" aria-label="Skjul boksen">${rideLille ? "▴" : "▾"}</button>
      <div class="ride-navn">${esc(r.navn)}</div>
      <div class="ride-frem"><div id="rideBar"></div></div>
      <div class="ride-tal"><b id="rideKm">–</b><span id="rideRest"></span></div>
      <div id="rideBesked" class="ride-besked">Venter på GPS…</div>
    </div>` : ""}
    <div class="card nav-dash${r ? "" : " ride-info"}">
      <div class="nav-fart"><b id="optNu">–</b><span>km/t</span></div>
      <div class="nav-tal">
        <div><b id="optKm">0,0</b><span>km</span></div>
        <div><b id="optTid">0 min</b><span>i bevægelse</span></div>
        <div><b id="optFart">–</b><span>gns. km/t</span></div>
      </div>
      <div class="muted nav-status" id="optStatus"></div>
    </div>
    <div class="btn-row">
      <button class="btn secondary" id="pauseOpt">${optag.pauseFra ? "▶︎ Fortsæt" : "❚❚ Pause"}</button>
      <button class="btn" id="stopOpt">■ Stop og gem</button>
    </div>
    <div class="btn-row" style="padding-top:0"><button class="btn secondary" id="navOpt">▲ Navigationsvisning</button><button class="btn danger" id="kasserOpt">Kassér</button></div>`;
  if ($("#rideInfo")) {
    // I fuld skærm kan boksen klappes sammen til én linje (km) – tryk igen for at se den hele
    $("#rideInfo").onclick = (e) => {
      if (!document.body.classList.contains("kort-fuld")) return;
      if (e.target.closest("a")) return;
      if (!rideLille && !e.target.closest("#rideSkjul")) return;
      rideLille = !rideLille;
      $("#rideInfo").classList.toggle("lille", rideLille);
      $("#rideSkjul").textContent = rideLille ? "▴" : "▾";
      $("#rideSkjul").setAttribute("aria-label", rideLille ? "Vis hele boksen" : "Skjul boksen");
      const kort = $("#map"); if (kort) kort.style.setProperty("--ride-h", $("#rideInfo").offsetHeight + 16 + "px");
    };
  }
  $("#pauseOpt").onclick = pauseOptagelse;
  $("#stopOpt").onclick = afslutOptagelse;
  $("#kasserOpt").onclick = kasserOptagelse;
  $("#navOpt").onclick = () => { optag.nav = true; gemOptag(); navStart(); };
  destroyMap();
  map = optagKort = makeMap($("#map"));
  const nyRute = r && r.line ? r : null;
  if (!nyRute || !rideRute || nyRute.id !== rideRute.id) { rideTil = null; ridePaaRuten = false; rideTilSidst = 0; }
  rideRute = nyRute; rideFoelg = true; rideVejarbejde = []; rideTilLag = null;
  if (optag.pkt.length) map.setView(optag.pkt[optag.pkt.length - 1], 16);
  else if (r && r.line) map.fitBounds(L.polyline(r.line).getBounds(), { padding: [20, 20] });
  else if (sidsteFix && sidsteFix.pos) map.setView(sidsteFix.pos, 16);
  else map.setView([56.6, 9.8], 7);
  if (r && r.line) {
    L.polyline(r.line, { color: "#e8590c", weight: 7, opacity: 0.85 }).addTo(map);
    L.circleMarker(r.line[0], { radius: 7, color: "#fff", weight: 3, fillColor: "#2f9e44", fillOpacity: 1 }).bindTooltip("Start").addTo(map);
  }
  optagLinje = L.polyline(optag.pkt.map(([a, b]) => [a, b]), { color: r ? "#1971c2" : "#e8590c", weight: r ? 4 : 6, opacity: r ? 0.8 : 0.9 }).addTo(map);
  if (rideTil && nyRute) rideTilLag = L.polyline(rideTil.line, { color: "#7048e8", weight: 6, opacity: 0.9, dashArray: "1 10", lineCap: "round" }).addTo(map);
  // Navigationspil: peger i køreretningen (blå prik, når retningen ikke kendes endnu)
  ridePrik = L.marker([0, 0], { interactive: false, keyboard: false, zIndexOffset: 1000,
    icon: L.divIcon({ className: "nav-pil", iconSize: [40, 40], iconAnchor: [20, 20],
      html: '<div class="nav-pil-i"><svg viewBox="0 0 40 40" width="40" height="40"><circle cx="20" cy="20" r="17" fill="#fff" opacity=".95"/><path d="M20 6 L30 31 L20 25 L10 31 Z" fill="#1971c2" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg><span class="nav-prik"></span></div>' }) });
  // Flytter man selv kortet, holder det op med at følge; "Følg mig"-knappen tænder det igen
  map.on("dragstart", () => { rideFoelg = false; const k = $("#rideFoelgBtn"); if (k) k.hidden = false; });
  const knap = L.control({ position: "bottomright" });
  knap.onAdd = () => { const b = L.DomUtil.create("button", "ride-foelg"); b.id = "rideFoelgBtn"; b.hidden = true; b.textContent = "◎ Følg mig";
    L.DomEvent.on(b, "click", (e) => { L.DomEvent.stop(e); rideFoelg = true; b.hidden = true; visOptag(); }); return b; };
  knap.addTo(map);
  if (r) {
    if (typeof hentVejarbejde === "function") hentVejarbejde().then((d) => {
      rideVejarbejde = d.meldinger.map((x) => ({ x, p: paaRuten([x[0], x[1]], r.line, r.km) })).filter((o) => o.p.m <= 150).map((o) => ({ km: o.p.km, titel: o.x[3], spaerret: o.x[2] === "spaerret" }));
      visOptag();
    }).catch(() => {});
  }
  if (!optag.pauseFra) startGps();
  visOptag();
  if (optag.nav !== false) navStart(); // åbner som navigation; "Oversigt" går tilbage hertil
}

function visOptag() {
  if (!optag || location.hash !== "#optag" || !$("#optKm")) return;
  const ms = koertMs();
  $("#optKm").textContent = kr(optag.km, 1);
  $("#optTid").textContent = fmtVarighed(ms);
  $("#optFart").textContent = ms > 60000 ? Math.round(optag.km / (ms / 3600000)) : "–";
  const frisk = sidsteFix && Date.now() - sidsteFix.t < 15000 && !optag.pauseFra;
  $("#optNu").textContent = frisk && sidsteFix.fart != null ? Math.round(sidsteFix.fart) : "–";
  const st = optag.pauseFra ? "På pause – GPS er slukket."
    : !sidsteFix ? "Venter på GPS…"
    : sidsteFix.acc > 50 ? `Svagt GPS-signal (±${Math.round(sidsteFix.acc)} m)…`
    : `GPS ok (±${Math.round(sidsteFix.acc)} m)${wakeLock ? " · skærmen holdes tændt" : ""}.`;
  $("#optStatus").textContent = st;
  if (optagLinje && map === optagKort) {
    const n = optagLinje.getLatLngs().length;
    for (let i = n; i < optag.pkt.length; i++) optagLinje.addLatLng(optag.pkt[i].slice(0, 2));
    const pos = sidsteFix && sidsteFix.pos;
    if (pos) {
      ridePrik.setLatLng(pos); if (!map.hasLayer(ridePrik)) ridePrik.addTo(map);
      const el = ridePrik.getElement(), kurs = sidsteFix.kurs;
      if (el) { el.classList.toggle("uden-kurs", kurs == null); if (kurs != null) el.querySelector(".nav-pil-i").style.transform = `rotate(${Math.round(kurs)}deg)`; }
      if (rideFoelg) map.setView(pos, Math.max(map.getZoom(), rideRute ? 15 : 16), { animate: true });
    }
  }
  visRideFremskridt();
  if (typeof navOpdater === "function") navOpdater();
}

/* ---------- Kør ruten: fremskridt langs ruten ----------
   Ingen sving-for-sving-stemme (det kan en webapp ikke gøre pålideligt) – men kortet følger dig,
   og appen siger til, hvis du er kommet væk fra ruten, og hvis der er vejarbejde forude. */
let rideRute = null, rideFoelg = true, ridePrik = null, rideVejarbejde = [];
let rideLille = false; // infoboksen klappet sammen i fuld skærm
// Vejen ud til ruten (fra hvor man står til start – eller tilbage til ruten, hvis man er kommet væk)
let rideTil = null, rideTilLag = null, rideTilHenter = false, rideTilSidst = 0, ridePaaRuten = false;

function nulstilRideTil() {
  rideTil = null; ridePaaRuten = false; rideTilHenter = false; rideTilSidst = 0;
  if (rideTilLag && map && map.hasLayer(rideTilLag)) map.removeLayer(rideTilLag);
  rideTilLag = null;
}

async function hentVejTilRuten(pos, p) {
  const r = rideRute;
  if (!r || rideTilHenter || Date.now() - rideTilSidst < 45000) return;
  // Før man har været på ruten: kør til start. Bagefter: tilbage til nærmeste punkt på ruten.
  const maal = ridePaaRuten ? r.line[Math.min(r.line.length - 1, p.i)] : r.line[0];
  if (rideTil && rideTil.maal === maal && afstandTilLinje(pos, rideTil.line) < 0.25) return; // stadig på den beregnede vej
  rideTilHenter = true; rideTilSidst = Date.now();
  try {
    const res = await osrmRute([pos, maal]);
    if (rideRute !== r) return;
    rideTil = { maal, line: res.line, km: res.km, min: res.min, tilStart: !ridePaaRuten };
    if (rideTilLag && map.hasLayer(rideTilLag)) map.removeLayer(rideTilLag);
    rideTilLag = L.polyline(res.line, { color: "#7048e8", weight: 6, opacity: 0.9, dashArray: "1 10", lineCap: "round" }).addTo(map);
  } catch { rideTil = null; }
  finally { rideTilHenter = false; visRideFremskridt(); }
}

// Mindste afstand (km) fra et punkt til en linje (groft, punkt-til-punkt er nok her)
function afstandTilLinje(pos, line) {
  let min = Infinity;
  for (let i = 0; i < line.length; i += Math.max(1, Math.floor(line.length / 300))) min = Math.min(min, hav(pos, line[i]));
  return min;
}

// Restafstand ad den beregnede vej, målt fra nærmeste punkt på den
function tilbageAfVej(pos) {
  if (!rideTil) return null;
  const p = paaRuten(pos, rideTil.line, rideTil.km);
  return { km: Math.max(0, rideTil.km - p.km), min: Math.max(1, Math.round(rideTil.min * (1 - p.km / (rideTil.km || 1)))) };
}
function visRideFremskridt() {
  const r = rideRute, pos = sidsteFix && sidsteFix.pos;
  if (!r || !$("#rideKm") || !optag) return;
  if (!pos) return;
  const p = paaRuten(pos, r.line, r.km);
  let besked = "", type = "";
  // Før start regnes man først "på ruten" tæt ved starten (ellers kunne man hoppe ind midt på en rundtur)
  const vedRuten = p.m <= 150 && (ridePaaRuten || p.km < 2 || hav(pos, r.line[0]) < 0.3);
  if (vedRuten && !ridePaaRuten) { ridePaaRuten = true; }
  const koert = ridePaaRuten ? p.km : 0, tilbage = Math.max(0, r.km - koert);
  $("#rideBar").style.width = Math.min(100, (koert / r.km) * 100).toFixed(1) + "%";
  $("#rideKm").textContent = `Km ${Math.round(koert)} af ${r.km}`;
  $("#rideRest").textContent = !ridePaaRuten ? "Ikke startet" : tilbage < 0.5 ? "Du er ved målet 🏁" : `${kr(tilbage, tilbage < 10 ? 1 : 0)} km tilbage`;
  if (vedRuten && rideTil) { rideTil = null; if (rideTilLag && map.hasLayer(rideTilLag)) map.removeLayer(rideTilLag); rideTilLag = null; rideTilSidst = 0; }
  if (!vedRuten) {
    if (!ridePaaRuten || p.m > 250) hentVejTilRuten(pos, p); // undervejs: først en ny vej, når man er et stykke væk (GPS-udsving)
    const afst = ridePaaRuten ? p.m / 1000 : hav(pos, r.line[0]);
    const tekstAfst = afst >= 1 ? kr(afst, 1) + " km" : Math.round(afst * 100) * 10 + " m";
    const vej = tilbageAfVej(pos);
    const maal = ridePaaRuten ? r.line[Math.min(r.line.length - 1, p.i)] : r.line[0];
    const kort = `<a class="ride-kortlink" target="_blank" rel="noopener" href="https://maps.apple.com/?daddr=${maal[0]},${maal[1]}&dirflg=d">Vej med stemme i Kort ›</a>`;
    if (!ridePaaRuten) {
      besked = vej ? `🟣 Kør ud til ruten: ${kr(vej.km, vej.km < 10 ? 1 : 0)} km (ca. ${fmtTid(vej.min)}). Følg den lilla prikkede streg til den grønne prik.`
        : rideTilHenter ? `Ruten starter ${tekstAfst} herfra. Finder vejen derud…` : `Ruten starter ${tekstAfst} herfra – kør hen til den grønne prik.`;
      type = "info";
    } else {
      besked = vej ? `⚠️ Du er kommet væk fra ruten. Følg den lilla prikkede streg tilbage: ${kr(vej.km, vej.km < 10 ? 1 : 0)} km.`
        : `⚠️ Du er ${tekstAfst} fra ruten. ${rideTilHenter ? "Finder vejen tilbage…" : "Kør tilbage mod den orange streg."}`;
      type = "advar";
    }
    besked += `<div>${kort}</div>`;
  } else {
    const naeste = rideVejarbejde.filter((v) => v.km > p.km - 0.2 && v.km - p.km < 25).sort((a, b) => a.km - b.km)[0];
    if (naeste) { besked = `${naeste.spaerret ? "⛔" : "🚧"} ${esc(naeste.titel)} om ${kr(Math.max(0, naeste.km - p.km), 1)} km`; type = "info"; }
    else besked = "Du er på ruten 👍";
  }
  const el = $("#rideBesked");
  el.innerHTML = besked; el.className = "ride-besked " + type;
}

// En optagelse i gang ved genstart fortsætter af sig selv
window.addEventListener("DOMContentLoaded", () => { if (optag && !optag.slut && !optag.pauseFra) startGps(); visOptagMaerke(); });

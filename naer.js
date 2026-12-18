/* ===================== Rundture fra hvor du står =====================
   Ruter-fanen viser ikke udvalgte ruter, men tre rundture, som appen selv lægger fra din GPS-position
   (ca. 50, 100 og 150 km ad snoede veje) med samme rutemotor som "Lav min egen rute".
   Forslagene gemmes på telefonen og laves først igen, når du er flyttet over 10 km, de er over 12 timer gamle,
   eller du selv beder om nye – så sparer vi Mapbox-kald og batteri. */
const NAER_KEY = "mcapp.naerRundture";
const NAER_LAENGDER = [50, 100, 150];
let naerForslag = lsGet(NAER_KEY, null); // { pos: [lat, lon], tid, ture: [rute, …] }
let naerArbejder = false, naerStatus = "", naerFejl = "";

function naerFind(id) {
  return (naerForslag && Array.isArray(naerForslag.ture) && naerForslag.ture.find((r) => r.id === id)) || null;
}

function naerKort(r) {
  return `<a class="card linkcard" href="#rute/${r.id}">
    <div class="row">${ruteMini(r.line, "#f26322")}
      <div class="grow"><b>${esc(r.navn)}</b>
        <div class="muted">${r.km} km · ca. ${fmtTid(r.min)}${r.stats ? ` · ${r.stats.sving} °/km sving` : ""}</div>
      </div>
      <span class="muted" style="font-size:22px">›</span></div>
  </a>`;
}

function naerHTML() {
  const ture = (naerForslag && naerForslag.ture) || [];
  const mangler = naerArbejder ? NAER_LAENGDER.slice(ture.length) : [];
  const hvornaar = naerForslag && naerForslag.tid ? new Date(naerForslag.tid).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }) : "";
  return `<div class="section-title">Rundture fra hvor du står</div>
    <div id="naerListe">
      ${ture.map(naerKort).join("")}
      ${mangler.map((km) => `<div class="card naer-vent"><div class="row"><span class="rute-mini naer-spin"></span><div class="grow"><b>Ca. ${km} km</b><div class="muted">${esc(naerStatus || "Beregner…")}</div></div></div></div>`).join("")}
      ${!ture.length && !naerArbejder ? `<div class="card"><p style="margin-top:0">Appen lægger tre rundture ad snoede veje fra der, hvor du står: ca. 50, 100 og 150 km.</p>
        <button class="btn block" id="naerStart">📍 Find rundture fra hvor jeg står</button></div>` : ""}
      ${naerFejl ? `<div class="card naer-fejl">${esc(naerFejl)}</div>` : ""}
      ${ture.length && !naerArbejder ? `<div class="btn-row" style="padding-top:0"><button class="btn secondary block" id="naerNy">🔄 Nye forslag fra hvor jeg står</button></div>
        <p class="muted pad" style="margin-top:0;font-size:13px">Lavet kl. ${hvornaar}. Ruterne er beregnet automatisk på OpenStreetMap-veje og kender ikke vejarbejde eller lukkede veje – tjek ruten før du kører.</p>` : ""}
    </div>`;
}

function naerBind() {
  const s = $("#naerStart"); if (s) s.onclick = () => naerLav(true);
  const n = $("#naerNy"); if (n) n.onclick = () => naerLav(true);
}

function naerTegn() {
  if (location.hash !== "" && location.hash !== "#ruter") return;
  const el = $("#naerListe"); if (!el) return;
  const ny = document.createElement("div"); ny.innerHTML = naerHTML();
  el.replaceWith(ny.querySelector("#naerListe"));
  naerBind();
  naerPaaKort();
}

// Din position som blå prik på oversigtskortet
function naerPaaKort() {
  if (!map || !$("#map") || !naerForslag || !naerForslag.pos) return;
  if (map._naerPrik) return;
  map._naerPrik = L.circleMarker(naerForslag.pos, { radius: 8, color: "#fff", weight: 3, fillColor: "#1971c2", fillOpacity: 1 }).bindTooltip("Her blev rundturene lavet fra").addTo(map);
  map.setView(naerForslag.pos, 9);
}

// Kaldes, når Ruter-fanen vises: laver nye forslag af sig selv, hvis du har brugt funktionen før og er flyttet / de er gamle
async function naerAuto() {
  naerBind(); naerPaaKort();
  if (naerArbejder || !naerForslag || !navigator.onLine) return;
  const gammel = Date.now() - (naerForslag.tid || 0) > 12 * 3600000;
  let pos;
  try { pos = (await hentStart("pos")).punkt; } catch { return; }
  if (gammel || afstandKm(pos, naerForslag.pos) > 10) naerLav(false, pos);
}

async function naerLav(spurgt, kendtPos) {
  if (naerArbejder) return;
  if (!navigator.onLine) { naerFejl = "Du er offline – rundture kan kun laves med internet."; naerTegn(); return; }
  naerArbejder = true; naerFejl = ""; naerStatus = "Finder din position…";
  const gamle = naerForslag;
  naerForslag = { pos: null, tid: Date.now(), ture: [] };
  naerTegn();
  try {
    const pos = kendtPos || (await hentStart("pos")).punkt;
    naerForslag.pos = [Math.round(pos[0] * 1e4) / 1e4, Math.round(pos[1] * 1e4) / 1e4];
    const retninger = ["N", "O", "S", "V"].sort(() => Math.random() - 0.5); // hver tur i sin retning
    for (const [i, km] of NAER_LAENGDER.entries()) {
      naerStatus = `Lægger en rundtur på ca. ${km} km…`; naerTegn();
      const r = await lavRute({ start: pos, km, retning: retninger[i], stil: "snoet", maksForslag: 3 }, (t) => { naerStatus = `Ca. ${km} km: ${t}`; const m = document.querySelector(".naer-vent .muted"); if (m) m.textContent = naerStatus; });
      naerForslag.ture.push(naerRute(r));
      lsSet(NAER_KEY, naerForslag);
      naerTegn();
    }
  } catch (e) {
    naerFejl = e && e.code === 1 ? "Placering er ikke tilladt for appen. Slå den til under Indstillinger → Anonymitet & sikkerhed → Lokalitetstjenester."
      : "Kunne ikke lave rundture lige nu. Prøv igen om lidt.";
    if (!naerForslag.ture.length) naerForslag = gamle && gamle.ture && gamle.ture.length ? gamle : null; // behold de gamle forslag
  } finally {
    naerArbejder = false; naerStatus = "";
    if (naerForslag && naerForslag.ture.length) lsSet(NAER_KEY, naerForslag);
    naerTegn();
  }
}

function naerRute(r) {
  const km = Math.round(r.km), retning = retningsNavn(r.grader);
  return {
    id: "naer-" + uid(), egen: true, naer: true,
    navn: `Snoet rundtur, ${km} km mod ${retning}`,
    region: "", vejtype: [], start: "Min position", slut: "Samme sted (rundtur)",
    beskrivelse: `Automatisk lagt rundtur fra der, hvor du stod, på ca. ${km} km mod ${retning}${r.eKm > 1 ? `. Ca. ${Math.round(r.eKm)} km på E-vej/motorvej.` : "."} Appen har valgt det af flere forslag, der havde flest sving. Tjek ruten på kortet før du kører – den er beregnet automatisk og kender ikke vejarbejde eller lukkede veje.`,
    stop: [], kilder: [], km, min: Math.round(r.min), line: forenkl(r.line, 0.00008), oprettet: today(), stil: "snoet",
    stats: { sving: Math.round(r.sving), stigning: r.stigning != null ? Math.round(r.stigning * 10) / 10 : null, smaa: Math.round(r.smaa * 100), grus: null }
  };
}

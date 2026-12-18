"use strict";
/* ===================== MC-værksteder i nærheden =====================
   Under Service: vælg mærke på din motorcykel, og appen finder MC-forhandlere og -værksteder
   tæt på dig (OpenStreetMap via Geoapify). Kortdata siger sjældent, hvilke mærker et værksted tager,
   så steder, hvis navn eller mærke nævner dit mærke, vises øverst – og der er en søgning i Apple Kort
   og Google Maps med mærket, som kender langt flere forretninger. */
const MC_MAERKER = ["Aprilia", "Benelli", "BMW", "CFMoto", "Ducati", "Harley-Davidson", "Honda", "Husqvarna", "Indian", "Kawasaki",
  "KTM", "Moto Guzzi", "MV Agusta", "Piaggio", "Royal Enfield", "Suzuki", "Triumph", "Vespa", "Yamaha"];
let vaerkSteder = null, vaerkHenter = false, vaerkFejl = "", vaerkPos = null;

function vaerkstedHTML() {
  const m = DB.bike.maerke || "";
  return `<div class="section-title">Værksteder i nærheden</div>
    <div id="vaerkBoks">${vaerkIndhold(m)}</div>`;
}

function vaerkIndhold(m) {
  if (!m) return `<div class="card"><p style="margin-top:0">Vælg mærket på din motorcykel, så finder appen MC-værksteder og forhandlere tæt på dig.</p>
    <button class="btn secondary block" id="vaerkMaerke">Vælg mærke</button></div>`;
  const kortLinks = vaerkPos ? `<div class="btn-row" style="padding:0;margin-top:10px">
      <a class="btn secondary" target="_blank" rel="noopener" href="https://maps.apple.com/?q=${encodeURIComponent(m + " motorcykel værksted")}&sll=${vaerkPos[0]},${vaerkPos[1]}">Søg i Apple Kort</a>
      <a class="btn secondary" target="_blank" rel="noopener" href="https://www.google.com/maps/search/${encodeURIComponent(m + " motorcykel værksted")}/@${vaerkPos[0]},${vaerkPos[1]},11z">Søg i Google Maps</a></div>` : "";
  if (vaerkHenter) return `<div class="card"><div class="muted">Finder MC-værksteder omkring dig…</div></div>`;
  if (!vaerkSteder) return `<div class="card"><div class="row"><span style="font-size:26px">🔧</span><div class="grow"><b>${esc(m)}</b><div class="muted">${esc(DB.bike.model || "Model ikke angivet")}</div></div>
      <button class="btn secondary" id="vaerkMaerke" style="margin:0">Skift</button></div>
      <button class="btn block" id="vaerkFind" style="margin-top:10px">📍 Find ${esc(m)}-værksteder nær mig</button>
      ${vaerkFejl ? `<div class="naer-fejl" style="margin-top:8px">${esc(vaerkFejl)}</div>` : ""}</div>`;
  const match = vaerkSteder.filter((s) => s.match), andre = vaerkSteder.filter((s) => !s.match);
  const kort = (s) => `<div class="card vaerk">
      <div class="row"><div class="grow"><b>${esc(s.navn || "MC-forretning")}</b>${s.match ? ` <span class="tag home">Nævner ${esc(m)}</span>` : ""}
        <div class="muted">${kr(s.km, s.km < 10 ? 1 : 0)} km herfra${s.adr ? " · " + esc(s.adr) : ""}</div></div></div>
      <div class="vaerk-knapper">
        ${s.tlf ? `<a class="btn secondary" href="tel:${esc(s.tlf.replace(/[^0-9+]/g, ""))}">📞 Ring</a>` : ""}
        ${s.web ? `<a class="btn secondary" target="_blank" rel="noopener" href="${esc(/^https?:\/\//.test(s.web) ? s.web : "https://" + s.web)}">🌐 Hjemmeside</a>` : ""}
        <a class="btn secondary" target="_blank" rel="noopener" href="https://maps.apple.com/?daddr=${s.pos[0]},${s.pos[1]}&q=${encodeURIComponent(s.navn || "MC-forretning")}">🧭 Kør hertil</a>
      </div></div>`;
  return `<div class="card"><div class="row"><span style="font-size:26px">🔧</span><div class="grow"><b>${esc(m)}</b><div class="muted">${esc(DB.bike.model || "Model ikke angivet")}</div></div>
      <button class="btn secondary" id="vaerkMaerke" style="margin:0">Skift</button></div>
      <p class="muted" style="margin:10px 0 0;font-size:13px">Kortdata siger sjældent, hvilke mærker et værksted tager. Steder, der nævner ${esc(m)}, står øverst – ring og spørg, eller søg i Apple Kort / Google Maps, som kender flere forhandlere.</p>
      ${kortLinks}</div>
    ${vaerkSteder.length ? match.concat(andre).slice(0, 12).map(kort).join("") : `<div class="empty">Kortdata har ingen MC-værksteder inden for 60 km. Prøv søgningen i Apple Kort eller Google Maps.</div>`}
    <div class="btn-row" style="padding-top:0"><button class="btn secondary block" id="vaerkFind">🔄 Søg igen fra hvor jeg står</button></div>`;
}

function vaerkTegn() {
  const b = $("#vaerkBoks"); if (!b || location.hash !== "#service") return;
  b.innerHTML = vaerkIndhold(DB.bike.maerke || "");
  vaerkBind();
}

function vaerkBind() {
  const mk = $("#vaerkMaerke"); if (mk) mk.onclick = vaelgMaerke;
  const f = $("#vaerkFind"); if (f) f.onclick = findVaerksteder;
}

function vaelgMaerke() {
  openSheet(`
    <h2>Din motorcykel</h2>
    <form id="mf">
      <label class="field">Mærke<select name="maerke"><option value="">– Vælg –</option>${MC_MAERKER.map((x) => `<option ${x === DB.bike.maerke ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <label class="field">Model (valgfri)<input name="model" placeholder="Fx Africa Twin" value="${esc(DB.bike.model || "")}" autocomplete="off"></label>
      <button class="btn block">Gem</button>
    </form>`, (s) => {
    $("#mf", s).onsubmit = (ev) => {
      ev.preventDefault();
      const d = formData(ev.target);
      const foer = DB.bike.maerke;
      DB.bike.maerke = d.maerke; DB.bike.model = d.model.trim().slice(0, 60);
      if (!DB.bike.navn && d.maerke) DB.bike.navn = (d.maerke + " " + DB.bike.model).trim();
      save(); closeSheet();
      if (foer !== d.maerke) vaerkSteder = null; // nyt mærke: søg igen
      renderService();
    };
  });
}

async function findVaerksteder() {
  const m = DB.bike.maerke; if (!m || vaerkHenter) return;
  if (!navigator.onLine) { vaerkFejl = "Du er offline – værksteder kan kun findes med internet."; vaerkTegn(); return; }
  if (!window.GEOAPIFY_KEY) { vaerkFejl = "Stedsøgning er ikke sat op endnu."; vaerkTegn(); return; }
  vaerkHenter = true; vaerkFejl = ""; vaerkTegn();
  try {
    const pos = (await hentStart("pos")).punkt;
    vaerkPos = [Math.round(pos[0] * 1e4) / 1e4, Math.round(pos[1] * 1e4) / 1e4];
    const fund = new Map();
    for (const kat of ["commercial.vehicle", "service.vehicle.repair"]) {
      const url = `https://api.geoapify.com/v2/places?categories=${kat}&filter=circle:${pos[1]},${pos[0]},60000&bias=proximity:${pos[1]},${pos[0]}&limit=500&lang=da&apiKey=${encodeURIComponent(window.GEOAPIFY_KEY)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const d = await res.json();
      (d.features || []).forEach((f) => {
        const p = f.properties || {}, raw = p.datasource?.raw || {};
        const navn = p.name || "", tekst = [navn, raw.brand, raw.operator, raw.website, raw["contact:website"], raw.description].filter(Boolean).join(" ");
        const erMc = raw.shop === "motorcycle" || raw.shop === "motorcycle_repair" || raw["service:vehicle:motorcycle"] === "yes" || raw.motorcycle === "yes"
          || /motorcykel|motorcykler|\bmc\b|\bmoto|scooter|harley|yamaha|kawasaki|ducati|ktm|triumph|husqvarna|royal enfield|moto guzzi|aprilia/i.test(navn);
        if (!erMc || p.lat == null) return;
        const id = raw.osm_id || p.place_id;
        const info = stedInfo(p);
        fund.set(id, { navn, pos: [p.lat, p.lon], km: afstandKm(pos, [p.lat, p.lon]), adr: info.adr || "", tlf: info.tlf || "", web: info.web || "",
          match: new RegExp(m.replace(/[-\s]/g, "[-\\s]?"), "i").test(tekst) });
      });
    }
    vaerkSteder = [...fund.values()].sort((a, b) => a.km - b.km);
  } catch (e) {
    vaerkFejl = e && e.code === 1 ? "Placering er ikke tilladt for appen. Slå den til under Indstillinger → Anonymitet & sikkerhed → Lokalitetstjenester."
      : e && /HTTP (401|403)/.test(e.message) ? "Stedsøgningen afviste appen. Prøv igen senere." : "Kunne ikke finde værksteder lige nu. Prøv igen om lidt.";
    vaerkSteder = null;
  } finally {
    vaerkHenter = false; vaerkTegn();
  }
}

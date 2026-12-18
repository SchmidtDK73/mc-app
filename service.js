"use strict";
/* ===================== Service: servicelog og påmindelser =====================
   Har sin egen fane (#service). Kilometertælleren holdes ajour af kørselsdagbogen:
   sidst aflæste km + km fra de ture, der er kørt siden. Køretimer tælles fra GPS-turene.
   Data: DB.bike, DB.log og DB.intervaller (samme format som den tidligere "Min MC", så gamle backups virker). */

const SERVICE_TYPER = {
  olie: { navn: "Olieskift", km: 6000, mdr: 12, timer: 0 },
  kaede: { navn: "Kæde (rens/smør/stram)", km: 800, mdr: 0, timer: 0 },
  daek: { navn: "Dækskift", km: 10000, mdr: 60, timer: 0 },
  bremse: { navn: "Bremsevæske", km: 0, mdr: 24, timer: 0 },
  luftfilter: { navn: "Luftfilter", km: 12000, mdr: 24, timer: 0 },
  ventil: { navn: "Ventiljustering", km: 24000, mdr: 0, timer: 0 },
  forsikring: { navn: "Forsikring", km: 0, mdr: 12, timer: 0 },
  andet: { navn: "Andet", km: 0, mdr: 0, timer: 0 }
};

function serviceData() {
  if (!DB.bike || typeof DB.bike !== "object") DB.bike = { navn: "", km: 0, kmDato: "" };
  if (!Array.isArray(DB.log)) DB.log = [];
  if (!DB.intervaller || typeof DB.intervaller !== "object") DB.intervaller = {};
}

// Km-tæller nu: sidst aflæst + ture kørt efter aflæsningsdatoen
function kmFraTure() {
  const fra = DB.bike.kmDato || "";
  return (DB.ture || []).filter((t) => t.dato > fra).reduce((s, t) => s + (Number(t.km) || 0), 0);
}
function kmNu() { serviceData(); return Math.round((Number(DB.bike.km) || 0) + kmFraTure()); }
// Køretimer i alt fra turene (GPS-ture har minutter)
function timerNu() { return Math.round(((DB.ture || []).reduce((s, t) => s + (Number(t.minutter) || 0), 0) / 60) * 10) / 10; }

function serviceInterval(type) {
  const d = SERVICE_TYPER[type] || SERVICE_TYPER.andet, o = DB.intervaller[type] || {};
  return { km: o.km ?? d.km, mdr: o.mdr ?? d.mdr, timer: o.timer ?? d.timer };
}
function plusMdr(iso, m) {
  const d = new Date(iso + "T12:00:00"), dag = d.getDate();
  d.setMonth(d.getMonth() + m);
  if (d.getDate() < dag) d.setDate(0);
  return d.toISOString().slice(0, 10);
}
const dageMellem = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);

function paamindelse(type) {
  const iv = serviceInterval(type);
  if (!iv.km && !iv.mdr && !iv.timer) return null;
  const sidste = DB.log.filter((e) => e.type === type).sort((a, b) => (b.dato + String(b.km).padStart(9, "0")).localeCompare(a.dato + String(a.km).padStart(9, "0")))[0];
  if (!sidste) return { type, iv, status: "none", tekst: "Ikke registreret endnu" };
  const dele = [], rang = { ok: 0, soon: 1, due: 2 };
  let status = "ok";
  const haev = (s) => { if (rang[s] > rang[status]) status = s; };
  if (iv.km && sidste.km !== "" && sidste.km != null) {
    const naeste = Number(sidste.km) + iv.km, tilbage = naeste - kmNu();
    if (tilbage <= 0) { haev("due"); dele.push(`${fmtKm(-tilbage)} over`); }
    else { if (tilbage <= Math.max(300, iv.km * 0.1)) haev("soon"); dele.push(`om ca. ${fmtKm(tilbage)}`); }
  }
  if (iv.timer && sidste.timer != null && sidste.timer !== "") {
    const tilbage = Math.round((Number(sidste.timer) + iv.timer - timerNu()) * 10) / 10;
    if (tilbage <= 0) { haev("due"); dele.push(`${String(-tilbage).replace(".", ",")} køretimer over`); }
    else { if (tilbage <= Math.max(2, iv.timer * 0.1)) haev("soon"); dele.push(`om ${String(tilbage).replace(".", ",")} køretimer`); }
  }
  if (iv.mdr) {
    const dato = plusMdr(sidste.dato, iv.mdr), dage = dageMellem(today(), dato);
    if (dage <= 0) { haev("due"); dele.push(`forfaldt ${fmtDate(dato)}`); }
    else { if (dage <= 30) haev("soon"); dele.push(`senest ${fmtDate(dato)}`); }
  }
  return { type, iv, sidste, status, tekst: dele.join(" · ") || "Intet interval" };
}
function allePaamindelser() { serviceData(); return Object.keys(SERVICE_TYPER).map(paamindelse).filter(Boolean); }

// Kort besked efter en ny tur, hvis noget snart skal ordnes
function serviceTjekEfterTur() {
  const p = allePaamindelser().filter((r) => r.status === "due" || r.status === "soon");
  if (p.length) setTimeout(() => toast(`${SERVICE_TYPER[p[0].type].navn}: ${p[0].tekst}`), 2300);
}

function renderService() {
  serviceData();
  setHeader("Service");
  const p = allePaamindelser();
  const log = [...DB.log].sort((a, b) => b.dato.localeCompare(a.dato));
  const fraTure = kmFraTure(), t = timerNu();
  const kl = { due: "due", soon: "soon", ok: "ok", none: "none" };
  view.innerHTML = `
    <div class="card">
      <div class="row">
        <div class="grow">
          <div class="muted">${esc(DB.bike.navn || "Min motorcykel")}</div>
          <div class="stat">ca. ${kmNu().toLocaleString("da-DK")} km</div>
          <div class="muted" style="font-size:13px">${DB.bike.kmDato ? `Aflæst ${fmtKm(DB.bike.km)} den ${fmtDate(DB.bike.kmDato)}${fraTure ? ` + ${fmtKm(fraTure)} fra dagbogen` : ""}` : "Tast km-tælleren, så holder dagbogen den ajour."}${t ? ` · ${String(t).replace(".", ",")} køretimer med GPS` : ""}</div>
        </div>
      </div>
      <button class="btn secondary block" id="kmBtn" style="margin-top:10px">Vælg mærke, model og km</button>
      ${DB.bike.maerke && window.MC_SIDER && MC_SIDER[DB.bike.maerke] ? `<a class="btn secondary block maerke-link" target="_blank" rel="noopener" href="${MC_SIDER[DB.bike.maerke].url}">🌐 ${esc(MC_SIDER[DB.bike.maerke].tekst)} ›</a>` : ""}
    </div>
    <div class="section-title">Påmindelser</div>
    <div class="card">
      <ul class="stops">${p.map((r) => `
        <li class="row" data-ny="${r.type}"><span class="status ${kl[r.status]}"></span>
          <span class="grow"><b>${esc(SERVICE_TYPER[r.type].navn)}</b><span class="muted">${esc(r.tekst)}</span></span>
          <span class="muted" style="font-size:20px">＋</span></li>`).join("")}</ul>
    </div>
    <div class="btn-row">
      <button class="btn" id="nyService">＋ Registrér service</button>
      <button class="btn secondary" id="intervalBtn">Ret intervaller</button>
    </div>
    <div class="section-title">Servicelog</div>
    ${log.length ? log.map((e) => `
      <button class="card" data-entry="${e.id}">
        <div class="row"><div class="grow">
          <b>${esc((SERVICE_TYPER[e.type] || { navn: e.type }).navn)}</b>
          <div class="muted">${fmtDate(e.dato)}${e.km !== "" && e.km != null ? " · " + fmtKm(e.km) : ""}${e.pris ? " · " + esc(e.pris) + " kr" : ""}</div>
          ${e.note ? `<div class="muted clamp">${esc(e.note)}</div>` : ""}
        </div><span class="muted" style="font-size:22px">›</span></div>
      </button>`).join("") : `<div class="empty">Ingen service registreret endnu. Du kan også skrive ældre service ind med den dato og km, de blev lavet.</div>`}
    <p class="muted pad">Intervallerne er typiske værdier. Følg altid instruktionsbogen til din motorcykel – ret intervallerne, så de passer.</p>
    ${typeof vaerkstedHTML === "function" ? vaerkstedHTML() : ""}`;
  if (typeof vaerkBind === "function") vaerkBind();
  $("#kmBtn").onclick = retKm;
  $("#nyService").onclick = () => retService(null);
  $("#intervalBtn").onclick = retIntervaller;
  view.querySelectorAll("[data-ny]").forEach((li) => (li.onclick = () => retService(null, li.dataset.ny)));
  view.querySelectorAll("[data-entry]").forEach((b) => (b.onclick = () => retService(DB.log.find((e) => e.id === b.dataset.entry))));
}

// Mærke og model: vælg fra listen (data/mcmodeller.js) eller skriv selv. Gamle data med kun et navn
// (fx "Honda CBR 1100") deles op i mærke og model første gang, arket åbnes.
function mcMaerkeOgModel() {
  const b = DB.bike, maerker = Object.keys(window.MC_MODELLER || {});
  if (b.maerke) return { maerke: b.maerke, model: b.model || "" };
  const navn = (b.navn || "").trim(), m = maerker.find((x) => navn.toLowerCase().startsWith(x.toLowerCase()));
  return m ? { maerke: m, model: navn.slice(m.length).trim() } : { maerke: navn ? "__andet" : "", model: navn };
}

function retKm() {
  const maerker = Object.keys(window.MC_MODELLER || {});
  const nu = mcMaerkeOgModel();
  const andet = nu.maerke && !maerker.includes(nu.maerke);
  openSheet(`
    <h2>Din motorcykel</h2>
    <form id="f">
      <label class="field">Mærke<select name="maerke">
        <option value="">– Vælg mærke –</option>
        ${maerker.map((x) => `<option ${x === nu.maerke ? "selected" : ""}>${esc(x)}</option>`).join("")}
        <option value="__andet" ${andet ? "selected" : ""}>Andet mærke…</option>
      </select></label>
      <label class="field" id="andetFelt"${andet ? "" : " hidden"}>Hvilket mærke?<input name="andet" value="${andet && nu.maerke !== "__andet" ? esc(nu.maerke) : ""}" autocomplete="off" placeholder="Fx Buell"></label>
      <label class="field">Model<input name="model" list="modelListe" value="${esc(nu.model)}" autocomplete="off" placeholder="Vælg eller skriv modellen"></label>
      <datalist id="modelListe"></datalist>
      <label class="field">Km-tæller i dag<input name="km" type="text" inputmode="numeric" pattern="[0-9 .]*" autocomplete="off" value="${kmNu() || ""}"></label>
      <p class="muted" style="margin-top:0">Fremover lægges km fra dine ture i dagbogen oven i, så tælleren holder sig selv ajour.</p>
      <button class="btn block">Gem</button>
    </form>`, (s) => {
    const f = $("#f", s);
    const visModeller = () => {
      const liste = (window.MC_MODELLER || {})[f.maerke.value] || [];
      $("#modelListe", s).innerHTML = liste.map((x) => `<option value="${esc(x)}">`).join("");
      $("#andetFelt", s).hidden = f.maerke.value !== "__andet";
    };
    f.maerke.onchange = () => { f.model.value = ""; visModeller(); };
    visModeller();
    f.onsubmit = (ev) => {
      ev.preventDefault();
      const d = formData(f);
      const maerke = d.maerke === "__andet" ? d.andet.trim().slice(0, 40) : d.maerke;
      const model = d.model.trim().slice(0, 60);
      const skift = maerke !== DB.bike.maerke;
      DB.bike.maerke = maerke; DB.bike.model = model;
      DB.bike.navn = [maerke, model].filter(Boolean).join(" ");
      const km = Number(String(d.km).replace(/[ .]/g, ""));
      if (d.km.trim() && km !== kmNu()) { DB.bike.km = km || 0; DB.bike.kmDato = today(); }
      if (skift && typeof vaerkSteder !== "undefined") vaerkSteder = null; // nyt mærke: søg værksteder igen
      save(); closeSheet(); renderService(); toast("Motorcyklen er gemt");
    };
  });
}

function retService(entry, type) {
  const e = entry || { type: type || "olie", dato: today(), km: kmNu() || "", pris: "", note: "", timer: timerNu() };
  openSheet(`
    <h2>${entry ? "Ret service" : "Registrér service"}</h2>
    <form id="f">
      <label class="field">Type
        <select name="type">${Object.entries(SERVICE_TYPER).map(([k, v]) => `<option value="${k}" ${k === e.type ? "selected" : ""}>${v.navn}</option>`).join("")}</select>
      </label>
      <div class="grid2">
        <label class="field">Dato<input name="dato" type="date" value="${esc(e.dato)}" required></label>
        <label class="field">Km<input name="km" type="text" inputmode="numeric" pattern="[0-9 .]*" autocomplete="off" value="${esc(String(e.km ?? ""))}"></label>
      </div>
      <label class="field">Pris (kr.)<input name="pris" type="text" inputmode="decimal" autocomplete="off" value="${esc(e.pris || "")}"></label>
      <label class="field">Note<textarea name="note" placeholder="Fx olietype, dækmodel, værksted, policenr.">${esc(e.note || "")}</textarea></label>
      <button class="btn block">Gem</button>
      ${entry ? `<button type="button" class="btn danger block" id="del">Slet</button>` : ""}
    </form>`, (s) => {
    const f = $("#f", s);
    f.onsubmit = (ev) => {
      ev.preventDefault();
      const d = formData(f);
      const km = d.km === "" ? "" : Number(String(d.km).replace(/[ .]/g, ""));
      // Køretimer gemmes kun for service lavet i dag (ældre service kender vi ikke timerne for)
      const timer = entry ? entry.timer : d.dato === today() ? timerNu() : null;
      const rec = { id: entry ? entry.id : uid(), type: d.type, dato: d.dato, km, pris: d.pris.trim(), note: d.note.trim(), timer };
      if (entry) Object.assign(entry, rec); else DB.log.push(rec);
      // Nyere aflæsning end tælleren? Så bruges den som ny aflæsning
      if (km !== "" && d.dato >= (DB.bike.kmDato || "") && km > kmNu()) { DB.bike.km = km; DB.bike.kmDato = d.dato; }
      save(); closeSheet(); renderService(); toast("Gemt");
    };
    const del = $("#del", s);
    if (del) del.onclick = async () => {
      if (!(await bekraeft("Slet denne registrering?", "Slet"))) return;
      DB.log = DB.log.filter((x) => x.id !== entry.id);
      save(); closeSheet(); renderService();
    };
  });
}

function retIntervaller() {
  openSheet(`
    <h2>Intervaller</h2>
    <p class="muted" style="margin-top:0">Tomt felt = ingen påmindelse. Køretimer tælles fra ture optaget med GPS.</p>
    <form id="f">
      ${Object.entries(SERVICE_TYPER).filter(([k]) => k !== "andet").map(([k, v]) => {
        const iv = serviceInterval(k);
        return `<div class="filter-label" style="margin:12px 0 4px">${esc(v.navn)}</div>
        <div class="grid3">
          <label class="field">Km<input name="${k}_km" type="text" inputmode="numeric" value="${iv.km || ""}"></label>
          <label class="field">Måneder<input name="${k}_mdr" type="text" inputmode="numeric" value="${iv.mdr || ""}"></label>
          <label class="field">Timer<input name="${k}_timer" type="text" inputmode="numeric" value="${iv.timer || ""}"></label>
        </div>`;
      }).join("")}
      <button class="btn block" style="margin-top:12px">Gem</button>
      <button type="button" class="btn secondary block" id="std">Brug standardværdier</button>
    </form>`, (s) => {
    const n = (v) => Number(String(v).replace(/[ .]/g, "")) || 0;
    $("#f", s).onsubmit = (ev) => {
      ev.preventDefault();
      const d = formData(ev.target);
      Object.keys(SERVICE_TYPER).filter((k) => k !== "andet").forEach((k) => { DB.intervaller[k] = { km: n(d[k + "_km"]), mdr: n(d[k + "_mdr"]), timer: n(d[k + "_timer"]) }; });
      save(); closeSheet(); renderService(); toast("Intervaller gemt");
    };
    $("#std", s).onclick = () => { DB.intervaller = {}; save(); closeSheet(); renderService(); };
  });
}

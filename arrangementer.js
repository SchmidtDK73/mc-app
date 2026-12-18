"use strict";
/* ===================== Træf og messer =====================
   Kalender over MC-arrangementer (data/arrangementer.js). Kun kommende arrangementer vises.
   Hvert arrangement kan lægges i telefonens kalender (.ics) eller åbnes i Kort. */
const MDR = ["jan.", "feb.", "mar.", "apr.", "maj", "jun.", "jul.", "aug.", "sep.", "okt.", "nov.", "dec."];

const ARR_TYPER = { traef: { navn: "Træf", ikon: "🏍️", tom: "Ingen kommende træf i kalenderen lige nu." }, messe: { navn: "Messer", ikon: "🎪", tom: "Ingen kommende messer i kalenderen lige nu." } };

function kommendeArrangementer(type) {
  const idag = today();
  return (window.ARRANGEMENTER || []).filter((a) => a.til >= idag && (!type || (a.type || "traef") === type)).sort((a, b) => a.fra.localeCompare(b.fra));
}

function datoTekst(a) {
  const f = new Date(a.fra + "T12:00:00"), t = new Date(a.til + "T12:00:00");
  if (a.fra === a.til) return f.toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return `${f.getDate()}.${f.getMonth() === t.getMonth() ? "" : " " + MDR[f.getMonth()]}–${t.getDate()}. ${MDR[t.getMonth()]} ${t.getFullYear()}`;
}

function renderArrangementer(type) {
  if (!ARR_TYPER[type]) type = "";
  setHeader(type ? ARR_TYPER[type].navn : "Træf og messer", true);
  const liste = kommendeArrangementer(type);
  view.innerHTML = `
    ${liste.length ? liste.map((a) => {
      const f = new Date(a.fra + "T12:00:00");
      return `<div class="card arr">
        <div class="row" style="align-items:flex-start">
          <div class="arr-dato"><b>${f.getDate()}</b><span>${MDR[f.getMonth()]}</span></div>
          <div class="grow">
            <h3 style="margin:0">${esc(a.navn)}</h3>
            <div class="muted">${esc(datoTekst(a))} · ${esc(a.sted)}</div>
            <p style="margin:6px 0 0">${esc(a.tekst)}</p>
          </div>
        </div>
        <div class="btn-row" style="margin:12px 0 0;padding:0">
          <button class="btn secondary" data-ics="${a.id}">📅 Kalender</button>
          <a class="btn secondary" target="_blank" rel="noopener" href="https://maps.apple.com/?q=${encodeURIComponent(a.adresse)}">Kør derhen</a>
        </div>
        <div class="muted" style="font-size:12px;margin-top:8px">Kilde: <a href="${esc(a.url)}" target="_blank" rel="noopener" style="color:var(--accent)">${esc(a.kilde)}</a> – tjek altid arrangørens side før du kører.</div>
      </div>`;
    }).join("") : `<div class="empty">${type ? ARR_TYPER[type].tom : "Ingen kommende arrangementer i kalenderen lige nu."}</div>`}
    <p class="muted pad">Kalenderen viser kun arrangementer, hvor datoen er bekræftet af arrangøren. Kender du ${type === "messe" ? "en messe" : "et træf"}, der mangler, så sig til.</p>`;
  view.querySelectorAll("[data-ics]").forEach((b) => (b.onclick = () => arrangementIcs(liste.find((a) => a.id === b.dataset.ics))));
}

async function arrangementIcs(a) {
  const d = (iso, plus = 0) => { const x = new Date(iso + "T12:00:00"); x.setDate(x.getDate() + plus); return x.toISOString().slice(0, 10).replace(/-/g, ""); };
  const e = (s) => String(s).replace(/[\\,;]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MC-app//DA", "BEGIN:VEVENT",
    `UID:${a.id}@mcappen.dk`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;VALUE=DATE:${d(a.fra)}`, `DTEND;VALUE=DATE:${d(a.til, 1)}`,
    `SUMMARY:${e(a.navn)}`, `LOCATION:${e(a.adresse.includes(a.sted) ? a.adresse : a.sted + ", " + a.adresse)}`, `DESCRIPTION:${e(a.tekst + " " + a.url)}`, `URL:${a.url}`,
    "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const navn = a.id + ".ics";
  if (window.mcNative) { window.mcNative.del(navn, ics); return; }
  const blob = new Blob([ics], { type: "text/calendar" });
  const url = URL.createObjectURL(blob);
  // På iPhone åbner Safari en .ics-fil direkte med "Føj til kalender"
  const link = document.createElement("a"); link.href = url; link.download = navn;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

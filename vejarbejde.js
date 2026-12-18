"use strict";
/* ===================== Vejarbejde på ruten =====================
   data/vejarbejde.json hentes fra Vejdirektoratet (Trafikinfo.dk) af en GitHub-workflow fire gange om dagen
   (tools/hent_vejarbejde.py). Her vises de meldinger, der ligger tæt på ruten, i listen og på kortet.
   Kommunale vejarbejder er kun med, hvis kommunen selv indberetter dem til Vejdirektoratet. */
let vejarbejdeData = null;
async function hentVejarbejde() {
  if (vejarbejdeData) return vejarbejdeData;
  const res = await fetch("data/vejarbejde.json", { cache: "no-cache" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  vejarbejdeData = await res.json();
  return vejarbejdeData;
}

async function initVejarbejde(r) {
  const boks = $("#vejarbejde"); if (!boks || !r.line || r.line.length < 2) return;
  let d;
  try { d = await hentVejarbejde(); } catch { boks.innerHTML = `<div class="muted">Vejarbejder kunne ikke hentes.</div>`; return; }
  if (!$("#vejarbejde")) return; // brugeren har forladt siden
  const la = r.line.map((p) => p[0]), lo = r.line.map((p) => p[1]), m = 0.01;
  const [s, n, w, e] = [Math.min(...la) - m, Math.max(...la) + m, Math.min(...lo) - m * 1.8, Math.max(...lo) + m * 1.8];
  const rKm = r.km || linjeKm(r.line);
  const naer = d.meldinger
    .filter(([lat, lon]) => lat > s && lat < n && lon > w && lon < e)
    .map((x) => ({ x, p: paaRuten([x[0], x[1]], r.line, rKm) }))
    .filter((o) => o.p.m <= 150)
    .sort((a, b) => a.p.km - b.p.km);
  // Samme melding flere steder tæt på hinanden (fx et vejarbejde i flere etaper) vises én gang
  const liste = [];
  naer.forEach((o) => {
    const prev = liste.find((l) => l.x.slice(2).join("|") === o.x.slice(2).join("|") && o.p.km - l.til <= 3);
    if (prev) { prev.antal++; prev.til = o.p.km; } else liste.push({ x: o.x, p: o.p, til: o.p.km, antal: 1 });
  });
  const hentet = new Date(d.hentet).toLocaleString("da-DK", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  boks.innerHTML = naer.length ? `
    <ul class="stops">${liste.map(({ x, p, til, antal }) => `<li class="row" style="align-items:flex-start">
      <span style="font-size:20px">${x[2] === "spaerret" ? "⛔" : "🚧"}</span>
      <span class="grow"><b>${esc(x[3])}</b> <span class="muted">· km ${Math.round(p.km)}${Math.round(til) > Math.round(p.km) ? "–" + Math.round(til) : ""}${antal > 1 ? ` (${antal} steder)` : ""}</span>
        ${x[4] ? `<span class="muted">${esc(x[4])}</span>` : ""}
        ${x[5] ? `<span class="muted" style="font-size:12px">Til ${esc(x[5].slice(0, 10).replace(/-/g, "."))}</span>` : ""}</span></li>`).join("")}</ul>
    <div class="muted" style="font-size:12px;margin-top:6px">Kilde: Vejdirektoratet (Trafikinfo.dk), hentet ${hentet}. Kommunale vejarbejder er ikke altid med.</div>`
    : `<div>Ingen kendte vejarbejder eller spærringer på ruten.</div>
       <div class="muted" style="font-size:12px;margin-top:4px">Kilde: Vejdirektoratet (Trafikinfo.dk), hentet ${hentet}. Kommunale vejarbejder er ikke altid med – kig også efter skilte.</div>`;
  if (naer.length && map) {
    naer.forEach(({ x }) => L.marker([x[0], x[1]], {
      icon: L.divIcon({ className: "vejarbejde-ikon", html: x[2] === "spaerret" ? "⛔" : "🚧", iconSize: [26, 26] })
    }).bindTooltip(x[3]).addTo(map));
  }
}

"use strict";
/* ===================== Importér GPX =====================
   Brugeren åbner sin egen GPX-fil (fx TET Danmark fra transeurotrail.org, eller en fil fra klubben/Kurviger).
   Filen læses kun på telefonen og gemmes under "Mine ruter" – den sendes ingen steder hen.
   Importerede ruter kan ikke deles med link (TET og andre tillader ikke, at deres spor deles videre). */

// Douglas–Peucker uden rekursion (store filer som TET har titusindvis af punkter)
function forenklStor(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const behold = new Uint8Array(pts.length); behold[0] = behold[pts.length - 1] = 1;
  const stak = [[0, pts.length - 1]];
  while (stak.length) {
    const [i0, i1] = stak.pop();
    const [x1, y1] = pts[i0], [x2, y2] = pts[i1], dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    let idx = -1, max = 0;
    for (let i = i0 + 1; i < i1; i++) {
      const [x0, y0] = pts[i];
      const t = l2 ? Math.max(0, Math.min(1, ((x0 - x1) * dx + (y0 - y1) * dy) / l2)) : 0;
      const d = Math.hypot(x0 - x1 - t * dx, y0 - y1 - t * dy);
      if (d > max) { max = d; idx = i; }
    }
    if (max > eps) { behold[idx] = 1; stak.push([i0, idx], [idx, i1]); }
  }
  return pts.filter((_, i) => behold[i]);
}

function laesGpx(tekst, filnavn) {
  const doc = new DOMParser().parseFromString(tekst, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Filen er ikke en gyldig GPX-fil");
  const tal = (el) => [parseFloat(el.getAttribute("lat")), parseFloat(el.getAttribute("lon"))];
  const ok = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
  const navnPaa = (el) => { const n = [...el.children].find((c) => c.localName === "name"); return n ? n.textContent.trim() : ""; };
  const spor = [];
  for (const t of doc.getElementsByTagName("trk")) spor.push({ navn: navnPaa(t), pts: [...t.getElementsByTagName("trkpt")].map(tal).filter(ok) });
  for (const r of doc.getElementsByTagName("rte")) spor.push({ navn: navnPaa(r), pts: [...r.getElementsByTagName("rtept")].map(tal).filter(ok) });
  const brugbare = spor.filter((s) => s.pts.length >= 2);
  if (!brugbare.length) throw new Error(doc.getElementsByTagName("wpt").length ? "Filen har kun enkelte punkter (waypoints), ingen rute eller spor" : "Der er ingen rute eller spor i filen");
  const filNavn = filnavn.replace(/\.gpx$/i, "");
  return brugbare.map((s, i) => {
    const km = Math.round(linjeKm(s.pts));
    const rund = hav(s.pts[0], s.pts[s.pts.length - 1]) < 1;
    return {
      id: "import-" + uid(), egen: true, importeret: true,
      navn: (s.navn || (brugbare.length > 1 ? `${filNavn} – spor ${i + 1}` : filNavn) || "Importeret rute").slice(0, 120),
      km, min: Math.round(km / 50 * 60), // groft skøn: 50 km/t i snit (mange spor har grus og småveje)
      start: "Sporets start", slut: rund ? "Samme sted (rundtur)" : "Sporets slut", region: "", vejtype: [], stop: [], kilder: [], stats: null,
      beskrivelse: `Importeret fra GPX-filen "${filnavn}". Ruten ligger kun på din telefon og kan ikke deles med link. Køretiden er et groft skøn (50 km/t). Hold øje med skilte om privat vej og lukkede spor, og hent en ny fil fra kilden før turen, hvis sporet kan være ændret.`,
      line: forenklStor(s.pts, 0.00006), oprettet: today()
    };
  });
}

function importerGpx() {
  const input = document.createElement("input");
  input.type = "file";
  // iPhone gråner .gpx ud med en streng "accept"-liste, så alle filer tillades og indholdet tjekkes i stedet
  input.style.display = "none";
  document.body.appendChild(input);
  input.onchange = async () => {
    const fil = input.files && input.files[0];
    input.remove();
    if (!fil) return;
    if (fil.size > 30 * 1024 * 1024) { toast("Filen er for stor (over 30 MB)"); return; }
    try {
      const ruter = laesGpx(await fil.text(), fil.name);
      ruter.reverse().forEach((r) => gemEgenRute(r));
      if (ruter.length === 1) { toast("Ruten er importeret og gemt under Mine ruter"); location.hash = "#rute/" + ruter[0].id; }
      else { toast(`${ruter.length} spor er importeret og gemt under Mine ruter`); location.hash = "#ruter"; renderRuter(); }
    } catch (e) {
      toast(e.message && !/^[A-Z][a-z]+Error/.test(e.message) ? e.message : "Filen kunne ikke læses");
    }
  };
  input.click();
}

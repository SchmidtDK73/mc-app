/* ===================== Navigationsvisning =====================
   Som en almindelig navigationsapp, mens man optager eller kører en rute:
   kortet fylder hele skærmen, drejer med køreretningen og er vippet, så man ser vejen forude.
   Pilen står fast i den nederste del af skærmen; farten og knapperne ligger i bunden.
   Leaflet kan ikke selv dreje kortet, så kortet ligger i en større kasse, der drejes og vippes med CSS. */
let navKort = null, navEl = null, navVinkel = 0, navSpor = null, navRute = null, navTil = null, navTilKilde = null, navZoom = 17;
const NAV_TILT = 45, NAV_PIVOT = 0.68; // vipning i grader; pilens plads (andel af skærmhøjden)

function navStart() {
  if (!optag || optag.slut || navEl) return;
  navEl = document.createElement("div");
  navEl.className = "nav-skaerm";
  navEl.innerHTML = `
    <div class="nav-ramme"><div class="nav-kort" id="navKort"></div></div>
    <div class="nav-pil-fast uden-kurs" id="navPil"><svg viewBox="0 0 48 48" width="48" height="48"><path d="M24 4 L40 42 L24 33 L8 42 Z" fill="#1971c2" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg><span></span></div>
    <div class="nav-top" id="navTop" hidden></div>
    <div class="nav-zoom"><button type="button" id="navPlus" aria-label="Zoom ind">+</button><button type="button" id="navMinus" aria-label="Zoom ud">−</button></div>
    <div class="nav-bund">
      <div class="nav-bund-tal">
        <div class="nav-fart"><b id="navNu">–</b><span>km/t</span></div>
        <div><b id="navKm">0,0</b><span>km</span></div>
        <div><b id="navTid">0 min</b><span>i bevægelse</span></div>
      </div>
      <div class="nav-bund-knapper">
        <button type="button" class="btn secondary" id="navLuk">Oversigt</button>
        <button type="button" class="btn secondary" id="navPause">❚❚ Pause</button>
        <button type="button" class="btn" id="navStop">■ Stop</button>
      </div>
      <div class="nav-kilde">© Mapbox © OpenStreetMap</div>
    </div>`;
  document.body.appendChild(navEl);
  document.body.classList.add("nav-aaben");
  navStoerrelse();
  navKort = makeMap($("#navKort"));
  ["dragging", "touchZoom", "doubleClickZoom", "scrollWheelZoom", "boxZoom", "keyboard"].forEach((h) => navKort[h] && navKort[h].disable());
  if (navKort.tap) navKort.tap.disable();
  const r = rideRute;
  navRute = r && r.line ? L.polyline(r.line, { color: "#e8590c", weight: 10, opacity: 0.9 }).addTo(navKort) : null;
  navSpor = L.polyline(optag.pkt.map(([a, b]) => [a, b]), { color: r ? "#1971c2" : "#e8590c", weight: r ? 6 : 8, opacity: 0.9 }).addTo(navKort);
  navTil = null; navTilKilde = null;
  const sidste = optag.pkt.length ? optag.pkt[optag.pkt.length - 1].slice(0, 2) : null;
  navKort.setView((sidsteFix && sidsteFix.pos) || sidste || (r && r.line && r.line[0]) || [56.2, 10.2], navZoom, { animate: false });

  $("#navPlus").onclick = () => { navZoom = Math.min(18, navZoom + 1); navKort.setZoom(navZoom); };
  $("#navMinus").onclick = () => { navZoom = Math.max(11, navZoom - 1); navKort.setZoom(navZoom); };
  $("#navLuk").onclick = () => { if (optag) { optag.nav = false; gemOptag(); } navLuk(); };
  $("#navPause").onclick = () => pauseOptagelse();
  $("#navStop").onclick = () => { navLuk(); afslutOptagelse(); };
  window.addEventListener("resize", navStoerrelse);
  navOpdater();
}

function navLuk() {
  if (!navEl) return;
  window.removeEventListener("resize", navStoerrelse);
  try { navKort.remove(); } catch {}
  navKort = null; navEl.remove(); navEl = null;
  document.body.classList.remove("nav-aaben");
  setTimeout(() => { if (typeof optagKort !== "undefined" && optagKort && map === optagKort) try { optagKort.invalidateSize(); } catch {} }, 50);
}

// Kortkassen skal være så stor, at den dækker hele skærmen, uanset hvordan den er drejet og vippet
function navStoerrelse() {
  const k = $("#navKort"); if (!k) return;
  const W = innerWidth, H = innerHeight, py = H * NAV_PIVOT;
  const R = Math.hypot(W / 2, Math.max(py, H - py));
  const side = Math.ceil(R * 2.6);
  Object.assign(k.style, { width: side + "px", height: side + "px", left: W / 2 - side / 2 + "px", top: py - side / 2 + "px" });
  const pil = $("#navPil"); if (pil) pil.style.top = py + "px";
  if (navKort) navKort.invalidateSize({ pan: false });
  navDrej();
}

function navDrej() {
  const k = $("#navKort"); if (!k) return;
  k.style.transform = `perspective(1100px) rotateX(${NAV_TILT}deg) rotate(${-navVinkel}deg)`;
}

// Kaldes fra visOptag hvert sekund og ved hver ny GPS-position
function navOpdater() {
  if (!navEl || !navKort || !optag) return;
  // Spor
  const n = navSpor.getLatLngs().length;
  for (let i = n; i < optag.pkt.length; i++) navSpor.addLatLng(optag.pkt[i].slice(0, 2));
  // Position og retning: kortet drejer, så køreretningen altid er opad
  const pos = sidsteFix && sidsteFix.pos, kurs = sidsteFix && sidsteFix.kurs;
  if (pos) navKort.setView(pos, navZoom, { animate: true, duration: 0.8 });
  if (kurs != null) {
    const d = ((kurs - navVinkel + 540) % 360) - 180; // korteste vej rundt (359° → 1° er 2°, ikke 358°)
    navVinkel += d; navDrej();
  }
  $("#navPil").classList.toggle("uden-kurs", kurs == null);
  // Tal
  const tal = (id) => ($("#" + id) ? $("#" + id).textContent : "–");
  $("#navNu").textContent = tal("optNu");
  $("#navKm").textContent = tal("optKm");
  $("#navTid").textContent = tal("optTid");
  $("#navPause").textContent = optag.pauseFra ? "▶︎ Fortsæt" : "❚❚ Pause";
  // Kør ruten: km og beskeder øverst
  const top = $("#navTop");
  if (rideRute && $("#rideKm")) {
    const b = $("#rideBesked");
    top.hidden = false;
    top.className = "nav-top" + (b && b.classList.contains("advar") ? " advar" : "");
    top.innerHTML = `<div class="nav-top-km">${esc($("#rideKm").textContent)}<span>${esc($("#rideRest").textContent)}</span></div>${b && b.innerHTML ? `<div class="nav-top-besked">${b.innerHTML}</div>` : ""}`;
  } else if (optag.pauseFra) {
    top.hidden = false; top.className = "nav-top pause"; top.innerHTML = `<div class="nav-top-km">På pause</div>`;
  } else top.hidden = true;
  // Vejen ud til ruten / tilbage til ruten (lilla prikker)
  const til = typeof rideTil !== "undefined" ? rideTil : null;
  if (til !== navTilKilde) {
    if (navTil) navKort.removeLayer(navTil);
    navTil = til ? L.polyline(til.line, { color: "#7048e8", weight: 8, opacity: 0.9, dashArray: "1 14", lineCap: "round" }).addTo(navKort) : null;
    navTilKilde = til;
  }
}

// Forlader man optagesiden, lukkes navigationen (optagelsen fortsætter)
window.addEventListener("hashchange", () => { if (location.hash !== "#optag") navLuk(); });

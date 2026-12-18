"""Henter aktuelle vejarbejder og spærringer fra Vejdirektoratets trafikkort (Trafikinfo.dk) og gemmer
dem kompakt i data/vejarbejde.json, så appen kan vise dem langs ruterne.
Vejdirektoratets data må genbruges frit (Trafikinfo.dk: "Kilde: Vejdirektoratet").
Koordinaterne kommer i UTM zone 32 (EPSG:25832) og regnes om til bredde/længde.
Kør: python3 tools/hent_vejarbejde.py data/vejarbejde.json
"""
import datetime, html, json, math, re, sys, urllib.request

BASE = "https://storage.googleapis.com/trafikkort-data/geojson/25832/"
LAG = {
    "current-blocking-roadwork.point.json": "spaerret",  # vejarbejde der spærrer vejen
    "current-roadblocks.point.json": "spaerret",         # spærringer
    "current-roadwork.point.json": "vejarbejde",
}


def utm32_til_latlon(e, n):
    # Invers transversal Mercator (GRS80), zone 32 (central meridian 9° Ø)
    a, f, k0 = 6378137.0, 1 / 298.257222101, 0.9996
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    x, y = e - 500000.0, n
    m = y / k0
    mu = m / (a * (1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    p1 = (mu + (3 * e1 / 2 - 27 * e1**3 / 32) * math.sin(2 * mu) + (21 * e1**2 / 16 - 55 * e1**4 / 32) * math.sin(4 * mu)
          + (151 * e1**3 / 96) * math.sin(6 * mu) + (1097 * e1**4 / 512) * math.sin(8 * mu))
    c1 = ep2 * math.cos(p1) ** 2
    t1 = math.tan(p1) ** 2
    n1 = a / math.sqrt(1 - e2 * math.sin(p1) ** 2)
    r1 = a * (1 - e2) / (1 - e2 * math.sin(p1) ** 2) ** 1.5
    d = x / (n1 * k0)
    lat = p1 - (n1 * math.tan(p1) / r1) * (d**2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1**2 - 9 * ep2) * d**4 / 24
                                           + (61 + 90 * t1 + 298 * c1 + 45 * t1**2 - 252 * ep2 - 3 * c1**2) * d**6 / 720)
    lon = (d - (1 + 2 * t1 + c1) * d**3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1**2 + 8 * ep2 + 24 * t1**2) * d**5 / 120) / math.cos(p1)
    return round(math.degrees(lat), 5), round(9 + math.degrees(lon), 5)


def ren_tekst(s):
    s = re.sub(r"<periodDescription>.*?</periodDescription>", " ", s or "", flags=re.S)
    s = re.sub(r"<br\s*/?>|</p>", ". ", s)
    s = html.unescape(re.sub(r"<[^>]+>", " ", s))
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"(\s*[.,]\s*)+\.", ".", s).strip(" .,")
    return (s[:277] + "…") if len(s) > 280 else s


def hent(navn):
    req = urllib.request.Request(BASE + navn, headers={"User-Agent": "mc-app/1.0 (+https://github.com/SchmidtDK73/mc-app)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r).get("features", [])


set_ids, ud = set(), []
for navn, type_ in LAG.items():
    for f in hent(navn):
        p, g = f.get("properties", {}), f.get("geometry") or {}
        if g.get("type") != "Point" or not p.get("visible", True) or p.get("suspended"):
            continue
        fid = (p.get("featureId") or "").split("_")[0]
        if fid and fid in set_ids:
            continue  # samme melding i flere lag: behold den første (spærringer kommer først)
        set_ids.add(fid)
        lat, lon = utm32_til_latlon(*g["coordinates"][:2])
        if not (54.4 < lat < 57.9 and 7.9 < lon < 15.3):
            continue
        slut = (p.get("endPeriod") or "").replace(" kl. ", " ")
        ud.append([lat, lon, type_, p.get("title") or p.get("header") or "Vejarbejde", ren_tekst(p.get("description")), slut])

if len(ud) < 20:
    raise SystemExit(f"Kun {len(ud)} meldinger – beholder den gamle fil")
ud.sort()
try:
    gammel = json.load(open(sys.argv[1]))
    if gammel.get("meldinger") == ud:
        print("Uændret:", len(ud)); sys.exit(0)
except (FileNotFoundError, ValueError):
    pass
json.dump({"kilde": "Vejdirektoratet (Trafikinfo.dk)", "hentet": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="minutes"),
           "felter": ["lat", "lon", "type", "titel", "tekst", "slut"], "meldinger": ud},
          open(sys.argv[1], "w"), ensure_ascii=False, separators=(",", ":"))
print("Gemt:", len(ud), "meldinger")

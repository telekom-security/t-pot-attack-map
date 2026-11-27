import json, math, sys
W = 1000.0
def x(lon): return (lon + 180.0) / 360.0 * W
def y(lat):
    lat = max(min(lat, 84.0), -84.0)
    return (1 - math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / math.pi) / 2 * W
def ring(coords):
    pts, last = [], None
    for lon, lat in coords:
        p = (round(x(lon), 1), round(y(lat), 1))
        if last is None or abs(p[0] - last[0]) + abs(p[1] - last[1]) >= 0.7:
            pts.append(p); last = p
    if len(pts) < 3: return ""
    return "M" + "L".join(f"{a:g},{b:g}" for a, b in pts) + "Z"
g = json.load(open(sys.argv[1]))
out = []
for f in g["features"]:
    iso = f["properties"].get("ISO_A2_EH") or "XX"
    geom = f["geometry"]
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    d = "".join(ring(p[0]) + "".join(ring(h) for h in p[1:]) for p in polys)
    if iso == "AQ" or not d: continue
    out.append({"iso": iso, "d": d})
print("window.WORLD=" + json.dumps(out, separators=(",", ":")) + ";")
print(f"window.WORLD_Y=[{y(80):.1f},{y(-58):.1f}];")

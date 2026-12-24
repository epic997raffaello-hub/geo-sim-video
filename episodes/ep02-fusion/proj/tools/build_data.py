# -*- coding: utf-8 -*-
"""把原始地理数据处理成推演引擎使用的紧凑 JSON。

输入（tools/fetch_raw.py 下载到临时目录）:
  ne_50m_admin_0_countries.geojson   Natural Earth 1:50m 国家
  ne_50m_rivers.geojson              Natural Earth 1:50m 河流
  china_100000.json                  DataV 中国国界（符合中国标准地图）
  china_full.json                    DataV 中国省级
输出（engine/data）:
  world.json + 阵营陆块 json + china_prov.json + rivers.json（同时生成 .js 版本）

换题材只改下面的「题材配置」。
"""
import json
import os
import sys

from shapely.geometry import shape, box, Polygon
from shapely.ops import unary_union

RAW = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
    os.environ.get("TEMP", "."), "he_raw")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "engine", "data")
os.makedirs(OUT, exist_ok=True)

# ================================================================ 题材配置
# 阵营陆块：输出文件名 -> 由哪些 Natural Earth ADM0_A3 合并而成
# （历史政权要把当代国界合并起来，例如苏联 = 15 个加盟共和国）
FACTIONS = {
    "usa": ["USA"],
    "eu": ["AUT", "BEL", "BGR", "HRV", "CYP", "CZE", "DNK", "EST", "FIN", "FRA", "DEU",
           "GRC", "HUN", "IRL", "ITA", "LVA", "LTU", "LUX", "MLT", "NLD", "POL", "PRT",
           "ROU", "SVK", "SVN", "ESP", "SWE"],
    "jp": ["JPN"],
    "kr": ["KOR"],
    "gs": ["IND", "VNM", "MYS", "SAU", "ARE", "IDN", "THA", "PHL", "SGP", "QAT", "OMN",
           "KWT", "BHR", "EGY", "ZAF", "NGA", "KEN", "ETH", "BGD", "PAK", "LKA"],
}
# 中国国界用 DataV（合规要求）：本片内容不涉及中国，但世界底图里会出现中国领土
CHINA_DATAV = True
# 省级数据（本片不需要行政区划层）
WRITE_PROVINCES = False
PROVINCE_TAG = []
PROVINCE_TAG_FIELD = "tag"
# 世界底图的裁剪范围（北极方位等距投影下只需要 -180..180）
ROI = (-180, -60, 180, 88)
# 河流裁剪范围（None 表示不处理河流）
RIVER_BBOX = None
# 极地投影下，跨反子午线的环会拉出横穿全图的弦：任何环经度跨度超过该值直接报错
MAX_RING_LON_SPAN = 180.0
# 世界底图的简化精度与碎岛阈值
WORLD_SIMPLIFY = 0.12
MIN_ISLAND_AREA = 0.05
# ================================================================


def round_coords(coords, nd=3):
    return [[round(x, nd), round(y, nd)] for x, y in coords]


def geom_to_polys(geom, nd=3):
    """shapely geometry -> list of polygons, each polygon = list of rings (outer first)."""
    polys = []
    if geom.is_empty:
        return polys
    if geom.geom_type == "Polygon":
        geoms = [geom]
    elif geom.geom_type == "MultiPolygon":
        geoms = list(geom.geoms)
    elif geom.geom_type == "GeometryCollection":
        geoms = [g for g in geom.geoms if g.geom_type in ("Polygon", "MultiPolygon")]
        flat = []
        for g in geoms:
            if g.geom_type == "MultiPolygon":
                flat.extend(list(g.geoms))
            else:
                flat.append(g)
        geoms = flat
    else:
        return polys
    for p in geoms:
        if p.is_empty:
            continue
        rings = [round_coords(list(p.exterior.coords), nd)]
        for r in p.interiors:
            rings.append(round_coords(list(r.coords), nd))
        polys.append(rings)
    return polys


def write(name, obj):
    path = os.path.join(OUT, name)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    # 同时输出 .js 版本，便于 file:// 直接打开（浏览器禁止 file:// 下 fetch JSON）
    js_name = name.replace(".json", ".js")
    key = name.replace(".json", "")
    with open(os.path.join(OUT, js_name), "w", encoding="utf-8") as f:
        f.write("window.GEO=window.GEO||{};window.GEO[%s]=%s;\n" % (
            json.dumps(key, ensure_ascii=False),
            json.dumps(obj, ensure_ascii=False, separators=(",", ":"))))
    print(f"  {name}: {os.path.getsize(path)/1024:.0f} KB")


def count_pts(polys):
    return sum(len(r) for p in polys for r in p)


def check_ring_span(name, polys):
    """极地投影下，跨反子午线的环会拉出横穿全图的弦，必须在数据阶段拦下。"""
    worst = 0.0
    for rings in polys:
        for ring in rings:
            lons = [pt[0] for pt in ring]
            span = max(lons) - min(lons)
            if span > worst:
                worst = span
    if worst > MAX_RING_LON_SPAN:
        raise SystemExit("!! %s 存在经度跨度 %.1f° 的环（> %.0f°），极地投影会拉出横穿全图的弦"
                         % (name, worst, MAX_RING_LON_SPAN))
    return worst


# ---------------------------------------------------------------- 载入
ne = json.load(open(os.path.join(RAW, "ne_50m_admin_0_countries.geojson"), encoding="utf-8"))
by_a3 = {}
for f in ne["features"]:
    by_a3[f["properties"]["ADM0_A3"]] = f

cn_geom = None
if CHINA_DATAV:
    cn = json.load(open(os.path.join(RAW, "china_100000.json"), encoding="utf-8"))
    cn_geom = shape(cn["features"][0]["geometry"]).buffer(0)

# ---------------------------------------------------------------- 阵营陆块
focus = set()
for name, codes in FACTIONS.items():
    parts = [shape(by_a3[a]["geometry"]).buffer(0) for a in codes if a in by_a3]
    if not parts:
        print("  !! 阵营", name, "没有匹配到任何 ADM0_A3，跳过")
        continue
    g = unary_union(parts).buffer(0).simplify(0.03, preserve_topology=True)
    polys = geom_to_polys(g)
    print("   %s ring lon span: %.1f°" % (name, check_ring_span(name, polys)))
    write(name + ".json", {"polys": polys})
    print("   %s pts: %d" % (name, count_pts(polys)))
    focus |= set(codes)

# ---------------------------------------------------------------- 中国（DataV 国界）
if cn_geom is not None:
    china = cn_geom.simplify(0.02, preserve_topology=True)
    polys = geom_to_polys(china)
    print("   china ring lon span: %.1f°" % check_ring_span("china", polys))
    write("china.json", {"polys": polys})
    print("   china pts:", count_pts(polys))
    focus |= {"CHN", "TWN"}

# ---------------------------------------------------------------- 中国省级
cnf_path = os.path.join(RAW, "china_full.json")
if WRITE_PROVINCES and os.path.exists(cnf_path):
    cnf = json.load(open(cnf_path, encoding="utf-8"))
    provs = []
    for f in cnf["features"]:
        p = f["properties"]
        name = p.get("name") or ""
        if not name:
            continue
        g = shape(f["geometry"]).buffer(0).simplify(0.05, preserve_topology=True)
        provs.append({
            "name": name,
            "adcode": p.get("adcode"),
            "center": p.get("center"),
            PROVINCE_TAG_FIELD: name in PROVINCE_TAG,
            "polys": geom_to_polys(g),
        })
    write("china_prov.json", {"provinces": provs})
    print("   provinces:", len(provs), "tagged:", sum(1 for p in provs if p[PROVINCE_TAG_FIELD]))

# ---------------------------------------------------------------- 世界底图
roi = box(*ROI)
world = []
for f in ne["features"]:
    p = f["properties"]
    a3 = p["ADM0_A3"]
    if a3 in focus:
        continue
    g = shape(f["geometry"]).buffer(0)
    if not g.intersects(roi):
        continue
    g = g.intersection(roi)
    if g.is_empty:
        continue
    g = g.simplify(WORLD_SIMPLIFY, preserve_topology=True)
    keep = []
    for rings in geom_to_polys(g):
        if Polygon(rings[0]).area < MIN_ISLAND_AREA:      # 丢掉碎岛
            continue
        keep.append(rings)
    if not keep:
        continue
    world.append({"a3": a3, "name": p.get("NAME_ZH") or p.get("NAME"), "polys": keep})
    check_ring_span("world:" + a3, keep)
write("world.json", {"countries": world})
print("   world countries:", len(world), "pts:", sum(count_pts(c["polys"]) for c in world))

# ---------------------------------------------------------------- 主要河流
riv_path = os.path.join(RAW, "ne_50m_rivers.geojson")
if RIVER_BBOX and os.path.exists(riv_path):
    riv = json.load(open(riv_path, encoding="utf-8"))
    rbox = box(*RIVER_BBOX)
    rivers = []
    for f in riv["features"]:
        p = f["properties"]
        if (p.get("scalerank") or 9) > 5:
            continue
        g = shape(f["geometry"])
        if not g.intersects(rbox):
            continue
        g = g.intersection(rbox)
        if g.is_empty:
            continue
        g = g.simplify(0.05, preserve_topology=True)
        lines = []
        if g.geom_type == "LineString":
            lines.append(round_coords(list(g.coords)))
        elif g.geom_type == "MultiLineString":
            for ln in g.geoms:
                lines.append(round_coords(list(ln.coords)))
        elif g.geom_type == "GeometryCollection":
            for ln in g.geoms:
                if ln.geom_type == "LineString":
                    lines.append(round_coords(list(ln.coords)))
        if lines:
            rivers.append({"name": p.get("name"), "rank": p.get("scalerank"), "lines": lines})
    write("rivers.json", {"rivers": rivers})
    print("   rivers:", len(rivers))

print("done ->", os.path.abspath(OUT))

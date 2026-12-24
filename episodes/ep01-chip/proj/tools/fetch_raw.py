# -*- coding: utf-8 -*-
"""下载 build_data.py 需要的原始地理数据。

用法:
  python tools/fetch_raw.py [输出目录，默认系统临时目录下的 he_raw]
"""
import os
import subprocess
import sys

RAW = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
    os.environ.get("TEMP", "."), "he_raw")
os.makedirs(RAW, exist_ok=True)

# Natural Earth 1:50m（公有领域）
NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
FILES = {
    "ne_50m_admin_0_countries.geojson": NE_BASE + "ne_50m_admin_0_countries.geojson",
    "ne_50m_rivers.geojson": NE_BASE + "ne_50m_rivers_lake_centerlines.geojson",
    # 中国国界必须用 DataV（Natural Earth 的中国边界不符合国内平台要求）
    "china_100000.json": "https://geo.datav.aliyun.com/areas_v3/bound/100000.json",
    "china_full.json": "https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json",
}

for name, url in FILES.items():
    dst = os.path.join(RAW, name)
    if os.path.exists(dst) and os.path.getsize(dst) > 10000:
        print("已存在", name)
        continue
    r = subprocess.run(["curl.exe", "-s", "-L", "-A", "Mozilla/5.0", "-o", dst, url],
                       capture_output=True, timeout=300)
    size = os.path.getsize(dst) if os.path.exists(dst) else 0
    print("%-40s %8.1f KB  %s" % (name, size / 1024, "OK" if size > 10000 else "失败"))
    if size <= 10000:
        print("   下载失败，请手动访问：", url)

print("原始数据目录:", os.path.abspath(RAW))

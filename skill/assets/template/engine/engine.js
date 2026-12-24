/* 历史事件推演渲染引擎
 * 所有画面都是时间 t 的纯函数，逐帧可复现。
 * 渲染入口：window.renderFrame(frameIndex) / window.renderAt(t)
 * 内容全部由 window.TL（timeline.js）与 window.PLACES（places.js）驱动。
 */
(function () {
  'use strict';

  const TL = window.TL;
  const PL = window.PLACES;
  const W = TL.W, H = TL.H, FPS = TL.fps, DUR = TL.duration;

  // ================================================================ 基础工具
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const easeInOut = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const easeOut = k => 1 - Math.pow(1 - k, 3);
  const easeIn = k => k * k * k;
  const smooth = k => k * k * (3 - 2 * k);
  function hash(n) { // 0..1 伪随机
    let x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }
  function rnd(seed) { return hash(seed); }

  function keyframe(arr, t, key) { // 线性关键帧插值，arr: [{t, [key]: v}]
    if (t <= arr[0].t) return arr[0][key];
    for (let i = 1; i < arr.length; i++) {
      if (t <= arr[i].t) {
        const a = arr[i - 1], b = arr[i];
        const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
        return lerp(a[key], b[key], k);
      }
    }
    return arr[arr.length - 1][key];
  }
  function keyframeEased(arr, t, key) {
    if (t <= arr[0].t) return arr[0][key];
    for (let i = 1; i < arr.length; i++) {
      if (t <= arr[i].t) {
        const a = arr[i - 1], b = arr[i];
        const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
        return lerp(a[key], b[key], easeInOut(k));
      }
    }
    return arr[arr.length - 1][key];
  }
  function keyframePair(arr, t) { // [[t, v], ...] 线性
    if (t <= arr[0][0]) return arr[0][1];
    for (let i = 1; i < arr.length; i++) {
      if (t <= arr[i][0]) {
        const a = arr[i - 1], b = arr[i];
        return lerp(a[1], b[1], (t - a[0]) / Math.max(1e-6, b[0] - a[0]));
      }
    }
    return arr[arr.length - 1][1];
  }
  function inWindow(t, t0, t1, fin, fout) {
    if (t < t0 || t > t1) return 0;
    const a = fin ? clamp((t - t0) / fin, 0, 1) : 1;
    const b = fout ? clamp((t1 - t) / fout, 0, 1) : 1;
    return Math.min(a, b);
  }

  // ================================================================ 投影
  // TL.proj.type === 'polar'：北极方位等距（北极在原点，lon=0 朝上、90E 朝右、90W 朝左）
  //   世界坐标单位 = 从北极出发的弧长（度），因此 span 就是"屏幕宽度对应的世界弧度"
  // 否则：兰勃特等角圆锥，TL.proj 给出中心经纬度 + 两条标准纬线
  const RAD = Math.PI / 180;
  const P = Object.assign({ lon0: 100, lat0: 40, lat1: 25, lat2: 47 }, TL.proj || {});
  const POLAR = P.type === 'polar';
  const EQUI = P.type === 'equirect';   // 等距圆柱（北朝上，全球视图；x=经度、y=-纬度）
  const LON0 = P.lon0, LAT0 = P.lat0, LAT1 = P.lat1, LAT2 = P.lat2;
  const n_ = Math.log(Math.cos(LAT1 * RAD) / Math.cos(LAT2 * RAD)) /
             Math.log(Math.tan(Math.PI / 4 + LAT2 * RAD / 2) / Math.tan(Math.PI / 4 + LAT1 * RAD / 2));
  const F_ = Math.cos(LAT1 * RAD) * Math.pow(Math.tan(Math.PI / 4 + LAT1 * RAD / 2), n_) / n_;
  const RHO0 = F_ / Math.pow(Math.tan(Math.PI / 4 + LAT0 * RAD / 2), n_);
  function proj(lon, lat) {
    if (EQUI) {
      const k = Math.cos(LAT0 * RAD) || 1;
      return [(lon - LON0) * k, -(lat - LAT0)];
    }
    if (POLAR) {
      const rho = 90 - lat;                       // 度；北极 = 0，南极 = 180
      const th = lon * RAD;
      return [rho * Math.sin(th), -rho * Math.cos(th)];
    }
    const rho = F_ / Math.pow(Math.tan(Math.PI / 4 + lat * RAD / 2), n_);
    const th = n_ * (lon - LON0) * RAD;
    // y 轴向下为南（屏幕坐标）
    return [rho * Math.sin(th), rho * Math.cos(th) - RHO0];
  }

  // ================================================================ 数据装载
  const GEO = window.GEO || {};
  function buildPath(polys) {
    const p = new Path2D();
    for (const rings of polys) {
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const w = proj(ring[i][0], ring[i][1]);
          if (i === 0) p.moveTo(w[0], w[1]); else p.lineTo(w[0], w[1]);
        }
        p.closePath();
      }
    }
    return p;
  }
  const paths = { faction: {} };
  function initPaths() {
    paths.world = ((GEO.world || {}).countries || []).map(c => ({ name: c.name, a3: c.a3, polys: c.polys, path: buildPath(c.polys) }));
    // 阵营陆块：由 TL.factions 驱动（换题材只改 timeline.js）
    for (const f of (TL.factions || [])) {
      paths.faction[f.key] = buildPath(((GEO[f.data] || {}).polys) || []);
    }
    // 行政区划（可选）：TL.provinces = { data: 'china_prov', tagField: 'sanxian' }
    if (TL.provinces) {
      paths.prov = (((GEO[TL.provinces.data] || {}).provinces) || []).map(p => ({
        name: p.name, tag: p[TL.provinces.tagField || 'sanxian'], path: buildPath(p.polys)
      }));
    }
    // 河流：线要素，单独建路径（可选）
    paths.rivers = null;
    const rv = (GEO.rivers || {}).rivers;
    if (rv) {
      paths.rivers = new Path2D();
      for (const r of rv) {
        for (const ln of r.lines) {
          for (let i = 0; i < ln.length; i++) {
            const w = proj(ln[i][0], ln[i][1]);
            if (i === 0) paths.rivers.moveTo(w[0], w[1]); else paths.rivers.lineTo(w[0], w[1]);
          }
        }
      }
    }
    // 地点世界坐标
    for (const k in PL) { const w = proj(PL[k].x, PL[k].y); PL[k].wx = w[0]; PL[k].wy = w[1]; }
  }

  // ================================================================ 配色
  const C = {
    ocean0: '#04060c', ocean1: '#080c16',
    land: '#10151f', landEdge: '#252e45',
    su: '#4a7dff', suFill: 'rgba(58,108,236,0.44)', suEdge: '#7da4ff',
    cn: '#ff5a5a', cnFill: 'rgba(226,66,66,0.38)', cnEdge: '#ff8686',
    mn: '#8fa3c8', mnFill: 'rgba(120,140,175,0.18)', mnEdge: '#9db0d4',
    us: '#5fb4c9',
    text: '#f2f5fa', sub: '#c3cbd9', gray: '#8b95a8', dim: '#5d6779',
    red: '#e5484d', amber: '#f5a524', panel: 'rgba(9,13,22,0.90)'
  };
  const LEVEL_COL = { 5: '#3b82f6', 4: '#22c55e', 3: '#eab308', 2: '#f97316', 1: '#ef4444' };

  // ================================================================ 字体
  const ZH = '"Noto Sans SC","Source Han Sans CN","Microsoft YaHei",sans-serif';
  const MONO = '"Consolas","Source Code Pro","Courier New",monospace';
  function zh(size, weight) { return `${weight || 400} ${size}px ${ZH}`; }
  function mono(size, weight) { return `${weight || 400} ${size}px ${MONO}`; }

  let cv, ctx, mapCv, mctx, wCv, wctx;
  function setup() {
    cv = document.getElementById('stage');
    cv.width = W; cv.height = H;
    ctx = cv.getContext('2d');
    mapCv = document.createElement('canvas');
    mapCv.width = W; mapCv.height = H;
    mctx = mapCv.getContext('2d');
    wCv = document.createElement('canvas');
    wCv.width = W; wCv.height = H;
    wctx = wCv.getContext('2d');
    initPaths();
    initWorldPaths();
    buildNoise();
    buildHatch();
  }

  // ================================================================ 预生成纹理
  const noiseTiles = [];
  function buildNoise() {
    for (let k = 0; k < 6; k++) {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 256;
      const g = c.getContext('2d');
      const img = g.createImageData(256, 256);
      for (let i = 0; i < 256 * 256; i++) {
        const v = Math.floor(rnd(k * 977 + i) * 255);
        img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v;
        img.data[i * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      noiseTiles.push(c);
    }
  }
  let hatchPat = null;
  function buildHatch() {
    const c = document.createElement('canvas');
    c.width = 12; c.height = 12;
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(120,160,255,0.55)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(-2, 12); g.lineTo(12, -2);
    g.moveTo(4, 14); g.lineTo(14, 4);
    g.stroke();
    hatchPat = ctx.createPattern(c, 'repeat');
  }

  // 军标（NATO 风格）
  function drawUnit(x, y, f, label, kind) {
    const col = f === 'cn' ? '#ff7a7a' : '#7da4ff';
    const w = 46, h = 30;
    ctx.save();
    ctx.fillStyle = 'rgba(9,13,22,0.92)';
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    ctx.strokeRect(x - w / 2, y - h / 2, w, h);
    ctx.beginPath();
    if (kind === 'armor') {
      ctx.ellipse(x, y, w * 0.32, h * 0.26, 0, 0, Math.PI * 2);
    } else {
      ctx.moveTo(x - w / 2, y - h / 2); ctx.lineTo(x + w / 2, y + h / 2);
      ctx.moveTo(x + w / 2, y - h / 2); ctx.lineTo(x - w / 2, y + h / 2);
    }
    ctx.stroke();
    ctx.font = zh(14, 700); ctx.fillStyle = col;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + h / 2 + 12);
    ctx.restore();
  }

  // ================================================================ 镜头
  let CAM = { scale: 1, tx: 0, ty: 0, span: 100 };
  let CAM_PREV = { scale: 1, tx: 0, ty: 0 };

  // 抖动事件 [t, 幅度px, 时长] + 紧张段微抖
  function shakeAt(t) {
    let dx = 0, dy = 0;
    const sh = TL.fx.shakes || [];
    for (let i = 0; i < sh.length; i++) {
      const t0 = sh[i][0], amp = sh[i][1], dur = sh[i][2];
      if (t < t0 || t > t0 + dur) continue;
      const k = 1 - (t - t0) / dur;
      const a = amp * k * k;
      const f = Math.floor(t * 60);
      dx += (rnd(f * 1.31 + i) - 0.5) * 2 * a;
      dy += (rnd(f * 2.73 + i * 5 + 11) - 0.5) * 2 * a;
    }
    const micro = TL.fx.microShake ? keyframePair(TL.fx.microShake, t) : 0;
    if (micro > 0) {
      const f = Math.floor(t * 30);
      dx += (rnd(f * 3.17) - 0.5) * 2 * micro;
      dy += (rnd(f * 4.31 + 7) - 0.5) * 2 * micro;
    }
    return [dx, dy];
  }

  // 冲击变焦 [t, 幅度, 时长]：瞬间放大后回落
  function punchAt(t) {
    let z = 0;
    const ps = TL.fx.punches || [];
    for (let i = 0; i < ps.length; i++) {
      const t0 = ps[i][0], amp = ps[i][1], dur = ps[i][2];
      if (t < t0 || t > t0 + dur) continue;
      const k = 1 - (t - t0) / dur;
      z += amp * k * k;
    }
    return z;
  }

  // 细微漂移，让画面保持"活着"；主图与世界视图共用，保证交叉淡化时两层完全重合
  function driftAt(t, span) {
    return {
      lon: Math.sin(t * 0.21) * span * 0.006,
      lat: Math.cos(t * 0.17) * span * 0.004,
      spanK: 1 + Math.sin(t * 0.13 + 1.3) * 0.012
    };
  }
  // span -> 缩放：极地投影下 span 就是屏幕宽度对应的世界弧度
  function camScale(lon, lat, span) {
    if (POLAR) return W / span;
    const a = proj(lon - span / 2, lat), b = proj(lon + span / 2, lat);
    return W / (b[0] - a[0]);
  }
  // 世界视图窗口内镜头中心下移，给底部大字留位置；主图同一时刻用同一偏移
  function centerYAt(t) {
    let k = 0;
    for (const w of (TL.worldView || [])) k = Math.max(k, inWindow(t, w[0] - 0.6, w[1] + 0.6, 0.6, 0.6));
    return H / 2 - H * 0.10 * k;
  }
  function camState(t) {
    const lon = keyframeEased(TL.cam, t, 'lon');
    const lat = keyframeEased(TL.cam, t, 'lat');
    const span = keyframeEased(TL.cam, t, 'span');
    const d = driftAt(t, span);
    const cl = lon + d.lon, ct = lat + d.lat, sp = span * d.spanK;
    return { c: proj(cl, ct), scale: camScale(cl, ct, sp), span, lon: cl, lat: ct };
  }
  // 示意层激活期间把地图整体右移，避免左侧面板挡住镜头锚点（合肥）
  const DEMO_PAN = 200;
  function demoPanK(t) {
    const ds = (TL.demos || []).slice().sort((a, b) => a.t0 - b.t0);
    if (!ds.length) return 0;
    // 间隙 ≤ 5s 的演示合并成一个连续窗口，避免地图在段间来回横跳
    const cl = [];
    for (const d of ds) {
      const last = cl[cl.length - 1];
      if (last && d.t0 - last.t1 <= 5) last.t1 = Math.max(last.t1, d.t1);
      else cl.push({ t0: d.t0, t1: d.t1 });
    }
    let k = 0;
    for (const c of cl) {
      const v = inWindow(t, c.t0 - 0.05, c.t1 + 0.12, 0.62, 0.5);
      if (v > k) k = v;
    }
    return k * k * (3 - 2 * k);
  }
  function camAt(t) {
    const s = camState(t);
    const [sx, sy] = shakeAt(t);
    const z = punchAt(t);
    const scale = s.scale * (1 + z);
    CAM_PREV = { scale: CAM.scale, tx: CAM.tx, ty: CAM.ty };
    CAM = {
      scale,
      tx: W / 2 - scale * s.c[0] + sx + DEMO_PAN * demoPanK(t),
      ty: centerYAt(t) - scale * s.c[1] + sy,
      span: s.span,
      lon: s.lon, lat: s.lat,
      shakeX: sx, shakeY: sy
    };
    return CAM;
  }
  function camVelocity(t) { // 上一帧画面中心点在当前帧的屏幕位移（像素/帧）+ 缩放速度
    const dt = 1 / FPS;
    const a = camState(t - dt), b = camState(t);
    return [b.scale * (a.c[0] - b.c[0]), b.scale * (a.c[1] - b.c[1]), (b.scale - a.scale) / a.scale];
  }
  function toScreen(wx, wy) { return [CAM.scale * wx + CAM.tx, CAM.scale * wy + CAM.ty]; }
  function px(v) { return v / CAM.scale; } // 像素 -> 世界单位

  // 当前镜头锚定的地点（局部镜头才算；世界视图返回 null）
  function nearestPlace(lon, lat) {
    let best = null, bd = 1e9;
    for (const k in PL) {
      const p = PL[k];
      const d = (p.x - lon) * (p.x - lon) + (p.y - lat) * (p.y - lat);
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  function sceneAnchor() {
    if (CAM.span > 150 || CAM.lon == null) return null;
    const k = nearestPlace(CAM.lon, CAM.lat);
    const p = PL[k];
    if (!p) return null;
    return Math.hypot(p.x - CAM.lon, p.y - CAM.lat) <= CAM.span * 0.35 ? { key: k, p } : null;
  }

  // 场景锚点脉冲雷达环：让局部镜头即使没有连线也在"呼吸"
  function drawScenePulse(t) {
    const sc = sceneAnchor();
    if (!sc) return;
    const p = sc.p;
    const [sx, sy] = toScreen(p.wx, p.wy);
    const col = factionDotColor(p.f);
    const fade = keyframePair(TL.fx.faction, t);
    if (fade <= 0) return;
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const ph = ((t * 0.42) + i / 3) % 1;
      const r = 16 + ph * 76;
      ctx.globalAlpha = (1 - ph) * 0.34 * fade;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 0.5 * fade;
    ctx.strokeStyle = col; ctx.lineWidth = 1.2;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.beginPath();
      ctx.moveTo(sx + dx * 15, sy + dy * 15);
      ctx.lineTo(sx + dx * 23, sy + dy * 23);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ================================================================ 地图图层
  function drawBase(t) {
    // 海洋
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, C.ocean1); g.addColorStop(1, C.ocean0);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.setTransform(CAM.scale, 0, 0, CAM.scale, CAM.tx, CAM.ty);

    // 经纬网（极地投影下纬线是同心圆、经线是从极点发散的射线，纬度要画到 90 才不留洞）
    const LAT_HI = POLAR ? 90 : 85;
    ctx.lineWidth = px(1);
    ctx.strokeStyle = 'rgba(120,150,210,0.07)';
    ctx.beginPath();
    for (let lon = -180; lon <= 180; lon += 10) {
      for (let lat = -60; lat <= LAT_HI; lat += 5) {
        const p = proj(lon, lat);
        if (lat === -60) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
    }
    for (let lat = -60; lat <= LAT_HI; lat += 10) {
      for (let lon = -180; lon <= 180; lon += 5) {
        const p = proj(lon, lat);
        if (lon === -180) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
    }
    ctx.stroke();

    // 世界陆地
    ctx.fillStyle = C.land;
    ctx.strokeStyle = C.landEdge;
    ctx.lineWidth = px(1);
    for (const c of paths.world) { ctx.fill(c.path); }
    ctx.lineWidth = px(0.8);
    for (const c of paths.world) { ctx.stroke(c.path); }
    ctx.restore();
  }

  // ================================================================ 阵营底色 + 国旗纹理
  // 全部由 TL.factions 驱动：数组顺序即绘制顺序（先画的在下层）
  function drawFaction(t) {
    const k = keyframePair(TL.fx.faction, t);
    if (k <= 0) return;
    ctx.save();
    ctx.setTransform(CAM.scale, 0, 0, CAM.scale, CAM.tx, CAM.ty);
    const facs = TL.factions || [];
    for (const f of facs) {
      const p = paths.faction[f.key];
      if (!p) continue;
      // 被占领/被渗透状态（可选）
      const occ = f.occupiedAt ? clamp((t - f.occupiedAt) / 1.2, 0, 1) : 0;
      ctx.globalAlpha = k;
      ctx.fillStyle = occ > 0 && f.occupiedRGB
        ? `rgba(${f.occupiedRGB},${(0.18 + 0.12 * occ).toFixed(3)})` : f.fill;
      ctx.fill(p);
      if (occ > 0 && f.hatch) {
        ctx.save();
        ctx.globalAlpha = 0.55 * occ * k;
        ctx.fillStyle = hatchPat;
        ctx.fill(p);
        ctx.restore();
      }
      ctx.strokeStyle = f.edge; ctx.lineWidth = px(f.edgeW || 1.2);
      ctx.stroke(p);
      if (f.glow) { ctx.strokeStyle = f.glow; ctx.lineWidth = px(5); ctx.stroke(p); }
    }
    // 国旗纹理：镜头推近时淡出，避免徽记被放大成巨物
    const fz = clamp((CAM.span - (TL.flagFadeFrom || 34)) / (TL.flagFadeSpan || 60), 0, 1);
    if (fz > 0) {
      for (const f of facs) {
        if (!f.flag) continue;                       // 不叠加国旗的阵营不写 flag
        const polys = ((GEO[f.data] || {}).polys) || [];
        if (!polys.length) continue;
        const cfg = f.flagCfg || FLAG_CFG[f.flag] || {};
        let anchor = null;
        if (cfg.geoAnchor) {                          // 徽记锚点（经纬度）
          const q = proj(cfg.geoAnchor[0], cfg.geoAnchor[1]);
          anchor = [CAM.scale * q[0] + CAM.tx, CAM.scale * q[1] + CAM.ty];
        }
        flagOnPath(paths.faction[f.key], f.flag, (f.flagAlpha || 0.2) * k * fz, {
          bbox: screenBBox(bboxOfMain(polys, proj), CAM.scale, CAM.scale, CAM.tx, CAM.ty),
          anchor, scale: CAM.scale, tx: CAM.tx, ty: CAM.ty,
          sizeDeg: cfg.sizeDeg, geoCenter: cfg.geoCenter, rot: cfg.rot
        });
      }
    }
    // 主要河流（界河语境，可选）
    if (paths.rivers) {
      ctx.strokeStyle = 'rgba(150,200,255,0.34)';
      ctx.lineWidth = px(1.3);
      ctx.stroke(paths.rivers);
    }
    ctx.restore();
  }

  function drawProvinces(t) {
    if (!paths.prov) return;
    const sx = keyframePair(TL.fx.provinceTag || TL.fx.sanxian, t);
    ctx.save();
    ctx.setTransform(CAM.scale, 0, 0, CAM.scale, CAM.tx, CAM.ty);
    // 省界（很淡）
    ctx.strokeStyle = 'rgba(255,150,150,0.13)';
    ctx.lineWidth = px(0.8);
    for (const p of paths.prov) ctx.stroke(p.path);
    if (sx > 0) {
      ctx.fillStyle = 'rgba(245,165,36,' + (0.11 * sx) + ')';
      for (const p of paths.prov) if (p.tag) ctx.fill(p.path);
      ctx.strokeStyle = 'rgba(245,165,36,' + (0.34 * sx) + ')';
      ctx.lineWidth = px(1.2);
      for (const p of paths.prov) if (p.tag) ctx.stroke(p.path);
    }
    ctx.restore();
  }

  // ================================================================ 标签
  function labelGroups(t) {
    const out = [];
    const add = (keys, style) => { for (const k of (keys || [])) if (PL[k]) out.push({ p: PL[k], style }); };
    // 冲突点：只在各自的冲突窗口内出现
    for (const [key, a, b] of (TL.fx.sparks || [])) {
      if (t >= a && t <= b && PL[key]) out.push({ p: PL[key], style: 'flash' });
    }
    // 标签分组（数据驱动）：{ keys, style, from?, to?, maxSpan? }
    for (const g of (TL.labels || [])) {
      if (g.from != null && t < g.from) continue;
      if (g.to != null && t > g.to) continue;
      if (g.maxSpan != null && CAM.span > g.maxSpan) continue;
      add(g.keys, g.style);
    }
    return out;
  }
  function factionDotColor(f) {
    return (TL.factionColors || {})[f] || '#c8d0dc';
  }

  function drawLabels(t) {
    const list = labelGroups(t);
    const placed = [];
    ctx.save();
    ctx.textBaseline = 'middle';
    for (const item of list) {
      const p = item.p, st = item.style;
      const [sx, sy] = toScreen(p.wx, p.wy);
      if (sx < -40 || sx > W + 40 || sy < -20 || sy > H + 20) continue;
      const fade = keyframePair(TL.fx.faction, t);
      if (fade <= 0) continue;

      let size = 15, weight = 400, color = C.sub, dx = 9, dot = 3;
      if (st === 'cityMinor') { size = 13; color = C.gray; dot = 2.2; }
      if (st === 'city' && p.k === 'cap') { size = 17; weight = 700; color = C.text; dot = 4; }
      if (st === 'flash') { size = 17; weight = 700; color = '#ffd0d0'; dot = 0; }
      if (st === 'nuclear') { size = 14; weight = 500; color = '#ffcf7a'; dot = 0; }
      if (st === 'missile') { size = 14; weight = 500; color = '#a9c4ff'; dot = 0; }

      ctx.font = zh(size, weight);
      const tw = ctx.measureText(p.n).width;
      const rect = { x: sx + dx, y: sy - size * 0.62, w: tw, h: size * 1.24 };
      let ok = true;
      for (const r of placed) {
        if (rect.x < r.x + r.w + 4 && rect.x + rect.w + 4 > r.x && rect.y < r.y + r.h && rect.y + rect.h > r.y) { ok = false; break; }
      }
      if (ok) placed.push(rect);

      // 图标
      if (st === 'flash') {
        const pulse = 0.5 + 0.5 * Math.sin(t * 7);
        ctx.strokeStyle = 'rgba(255,90,90,' + (0.75 * fade) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(sx, sy, 7 + pulse * 3, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#ff5a5a';
        ctx.beginPath(); ctx.arc(sx, sy, 3.4, 0, Math.PI * 2); ctx.fill();
      } else if (st === 'nuclear' || st === 'missile') {
        const col = st === 'nuclear' ? '#f5a524' : '#6f9bff';
        ctx.save();
        ctx.translate(sx, sy); ctx.rotate(Math.PI / 4);
        ctx.fillStyle = 'rgba(10,14,24,0.85)'; ctx.fillRect(-5, -5, 10, 10);
        ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.strokeRect(-5, -5, 10, 10);
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(8,12,20,0.9)';
        ctx.beginPath(); ctx.arc(sx, sy, dot + 1.4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = factionDotColor(p.f);
        ctx.beginPath(); ctx.arc(sx, sy, dot, 0, Math.PI * 2); ctx.fill();
      }

      if (ok) {
        ctx.fillStyle = 'rgba(6,9,16,0.75)';
        ctx.fillText(p.n, sx + dx + 1, sy + 1);
        ctx.globalAlpha = fade;
        ctx.fillStyle = color;
        ctx.fillText(p.n, sx + dx, sy);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  // ================================================================ 轨迹 / 爆炸 / 箭头
  // 大圆航线（球面 slerp）→ 投影到屏幕的折线。极地投影下导弹才会真实飞越北极，
  // 固定 bend 的贝塞尔曲线做不到这一点。
  function gcPolyline(a, b, n) {
    const la1 = a.y * RAD, lo1 = a.x * RAD, la2 = b.y * RAD, lo2 = b.x * RAD;
    const v1 = [Math.cos(la1) * Math.cos(lo1), Math.cos(la1) * Math.sin(lo1), Math.sin(la1)];
    const v2 = [Math.cos(la2) * Math.cos(lo2), Math.cos(la2) * Math.sin(lo2), Math.sin(la2)];
    const om = Math.acos(clamp(v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2], -1, 1));
    const so = Math.sin(om);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      let x = v1[0], y = v1[1], z = v1[2];
      if (om > 1e-6 && so > 1e-6) {
        const s1 = Math.sin((1 - u) * om) / so, s2 = Math.sin(u * om) / so;
        x = s1 * v1[0] + s2 * v2[0]; y = s1 * v1[1] + s2 * v2[1]; z = s1 * v1[2] + s2 * v2[2];
      }
      const lat = Math.asin(clamp(z, -1, 1)) / RAD;
      const lon = Math.atan2(y, x) / RAD;
      const w = proj(lon, lat);
      pts.push([CAM.scale * w[0] + CAM.tx, CAM.scale * w[1] + CAM.ty]);
    }
    return pts;
  }
  function polyAt(pts, u) {            // 折线上 u 处的点与切线
    const n = pts.length - 1;
    const f = clamp(u, 0, 1) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const k = f - i;
    const p0 = pts[i], p1 = pts[i + 1];
    const tx = p1[0] - p0[0], ty = p1[1] - p0[1];
    const l = Math.hypot(tx, ty) || 1;
    return { x: p0[0] + tx * k, y: p0[1] + ty * k, tx: tx / l, ty: ty / l };
  }
  function polyPath(pts, u) {          // 沿折线画到 u 为止
    const n = pts.length - 1;
    const f = clamp(u, 0, 1) * n;
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i <= n; i++) {
      if (i <= f) { ctx.lineTo(pts[i][0], pts[i][1]); continue; }
      const k = f - (i - 1);
      if (k > 0) {
        ctx.lineTo(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k,
                    pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k);
      }
      break;
    }
  }

  // ================================================================ 武器图标（矢量绘制）
  // 导弹：头朝 +x，尺寸 s 为半长
  function iconMissile(s) {
    ctx.beginPath();                       // 弹体
    ctx.moveTo(s * 1.00, 0);
    ctx.lineTo(s * 0.62, s * 0.17);
    ctx.lineTo(-s * 0.55, s * 0.17);
    ctx.lineTo(-s * 0.55, -s * 0.17);
    ctx.lineTo(s * 0.62, -s * 0.17);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();                       // 尾翼
    ctx.moveTo(-s * 0.28, s * 0.17); ctx.lineTo(-s * 0.62, s * 0.46); ctx.lineTo(-s * 0.74, s * 0.46); ctx.lineTo(-s * 0.55, s * 0.17);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-s * 0.28, -s * 0.17); ctx.lineTo(-s * 0.62, -s * 0.46); ctx.lineTo(-s * 0.74, -s * 0.46); ctx.lineTo(-s * 0.55, -s * 0.17);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();                       // 中翼
    ctx.moveTo(s * 0.12, s * 0.17); ctx.lineTo(-s * 0.10, s * 0.36); ctx.lineTo(-s * 0.22, s * 0.36); ctx.lineTo(-s * 0.10, s * 0.17);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(s * 0.12, -s * 0.17); ctx.lineTo(-s * 0.10, -s * 0.36); ctx.lineTo(-s * 0.22, -s * 0.36); ctx.lineTo(-s * 0.10, -s * 0.17);
    ctx.closePath(); ctx.fill();
  }
  // 飞机（俯视）：机头朝 +x
  function iconPlane(s) {
    ctx.beginPath();                       // 机身
    ctx.moveTo(s * 1.00, 0);
    ctx.quadraticCurveTo(s * 0.55, s * 0.14, s * 0.18, s * 0.12);
    ctx.lineTo(-s * 0.78, s * 0.06);
    ctx.lineTo(-s * 0.96, 0);
    ctx.lineTo(-s * 0.78, -s * 0.06);
    ctx.lineTo(s * 0.18, -s * 0.12);
    ctx.quadraticCurveTo(s * 0.55, -s * 0.14, s * 1.00, 0);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();                       // 后掠主翼
    ctx.moveTo(s * 0.30, s * 0.10); ctx.lineTo(-s * 0.20, s * 0.94); ctx.lineTo(-s * 0.44, s * 0.94); ctx.lineTo(-s * 0.16, s * 0.08);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(s * 0.30, -s * 0.10); ctx.lineTo(-s * 0.20, -s * 0.94); ctx.lineTo(-s * 0.44, -s * 0.94); ctx.lineTo(-s * 0.16, -s * 0.08);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();                       // 平尾
    ctx.moveTo(-s * 0.60, s * 0.05); ctx.lineTo(-s * 0.92, s * 0.40); ctx.lineTo(-s * 1.04, s * 0.40); ctx.lineTo(-s * 0.82, s * 0.04);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-s * 0.60, -s * 0.05); ctx.lineTo(-s * 0.92, -s * 0.40); ctx.lineTo(-s * 1.04, -s * 0.40); ctx.lineTo(-s * 0.82, -s * 0.04);
    ctx.closePath(); ctx.fill();
  }

  function drawArcs(t) {
    if (TL.fx.warEnd != null && t > TL.fx.warEnd) return; // 真实历史段不显示推演战事
    for (const a of TL.arcs) {
      if (a.t1 != null && t > a.t1) continue;
      if (t < a.t0) continue;
      const src = PL[a.from], dst = PL[a.to];
      if (!src || !dst) continue;
      const u = clamp((t - a.t0) / a.dur, 0, 1);
      const fade = t > a.t0 + a.dur ? clamp(1 - (t - a.t0 - a.dur) / 14, 0.25, 1) : 1;
      const col = (TL.arcColors || {})[a.f] || [255, 196, 72];
      const steps = 56;
      const pts = gcPolyline(src, dst, steps);

      ctx.save();
      ctx.lineCap = 'round';
      if (a.kind === 'cable') {
        // 外交试探：虚线 + 文字
        ctx.strokeStyle = `rgba(245,165,36,${0.75 * fade})`;
        ctx.lineWidth = 1.8;
        ctx.setLineDash([9, 8]);
        ctx.lineDashOffset = -t * 40;
        ctx.beginPath(); polyPath(pts, u);
        ctx.stroke();
        ctx.setLineDash([]);
        const h = polyAt(pts, u);
        ctx.fillStyle = `rgba(245,165,36,${0.95 * fade})`;
        ctx.beginPath(); ctx.arc(h.x, h.y, 5, 0, Math.PI * 2); ctx.fill();
        if (a.label) {
          ctx.font = zh(15, 700);
          ctx.fillStyle = `rgba(255,214,150,${fade})`;
          ctx.fillText(a.label, pts[0][0] + 14, pts[0][1] - 16);
        }
        ctx.restore();
        continue;
      }
      // 全程淡线
      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.16 * fade})`;
      ctx.lineWidth = 1.2;
      ctx.setLineDash(a.kind === 'bomber' ? [7, 7] : []);
      ctx.beginPath(); polyPath(pts, 1);
      ctx.stroke();
      ctx.setLineDash([]);

      // 已飞行部分
      if (u > 0) {
        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.28 * fade})`;
        ctx.lineWidth = 7;
        ctx.beginPath(); polyPath(pts, u);
        ctx.stroke();

        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.95 * fade})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); polyPath(pts, u);
        ctx.stroke();

        // 头部
        if (u < 1) {
          const h = polyAt(pts, u);
          const gr = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, 16);
          gr.addColorStop(0, `rgba(255,255,255,0.95)`);
          gr.addColorStop(0.35, `rgba(${col[0]},${col[1]},${col[2]},0.7)`);
          gr.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
          ctx.fillStyle = gr;
          ctx.beginPath(); ctx.arc(h.x, h.y, 16, 0, Math.PI * 2); ctx.fill();
          // 运载工具图标：导弹 / 飞机，沿轨迹切线方向
          ctx.save();
          ctx.translate(h.x - h.tx * 11, h.y - h.ty * 11);
          ctx.rotate(Math.atan2(h.ty, h.tx));
          ctx.shadowColor = `rgba(${col[0]},${col[1]},${col[2]},0.95)`;
          ctx.shadowBlur = 12;
          const sz = 17;
          ctx.fillStyle = 'rgba(8,12,20,0.88)';              // 深色描边，保证在亮背景上可辨
          if (a.kind === 'bomber') iconPlane(sz * 1.28); else iconMissile(sz * 1.28);
          ctx.fillStyle = 'rgba(255,255,255,0.97)';
          if (a.kind === 'bomber') iconPlane(sz); else iconMissile(sz);
          ctx.restore();
        } else {
          // 终点箭头
          const e = polyAt(pts, 1);
          const ax = e.x, ay = e.y;
          ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.9 * fade})`;
          ctx.beginPath();
          ctx.moveTo(ax + e.tx * 9, ay + e.ty * 9);
          ctx.lineTo(ax - e.tx * 5 - e.ty * 6, ay - e.ty * 5 + e.tx * 6);
          ctx.lineTo(ax - e.tx * 5 + e.ty * 6, ay - e.ty * 5 - e.tx * 6);
          ctx.closePath(); ctx.fill();
        }
      }
      // 起点标记
      ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.8 * fade})`;
      ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  function drawBlasts(t) {
    if (TL.fx.warEnd != null && t > TL.fx.warEnd) return;
    for (const b of TL.blasts) {
      if (t < b.t) continue;
      const p = PL[b.at]; if (!p) continue;
      const [sx, sy] = toScreen(p.wx, p.wy);
      const dt = t - b.t;
      const R = 64 * b.r;
      // 冲击波环（双环）
      for (let ring = 0; ring < 2; ring++) {
        const d2 = dt - ring * 0.18;
        if (d2 < 0 || d2 > 1.5) continue;
        const k = d2 / 1.5;
        ctx.strokeStyle = `rgba(255,220,160,${0.9 * (1 - k)})`;
        ctx.lineWidth = 3.2 * (1 - k) + 0.8;
        ctx.beginPath(); ctx.arc(sx, sy, R * (0.35 + easeOut(k) * (ring ? 1.5 : 1.0)), 0, Math.PI * 2); ctx.stroke();
      }
      // 核心闪光
      if (dt < 3.0) {
        const k = dt / 3.0;
        const r = R * (0.55 + 1.0 * easeOut(k));
        const gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        gr.addColorStop(0, `rgba(255,255,245,${0.98 * (1 - k)})`);
        gr.addColorStop(0.28, `rgba(255,200,100,${0.75 * (1 - k)})`);
        gr.addColorStop(1, 'rgba(255,90,40,0)');
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
      }
      // 局部大闪光（照亮周边区域，替代全屏频闪）
      if (dt < 0.5) {
        const k = 1 - dt / 0.5;
        const r2 = R * 5.5;
        const g2 = ctx.createRadialGradient(sx, sy, 0, sx, sy, r2);
        g2.addColorStop(0, `rgba(255,236,200,${0.55 * k * k})`);
        g2.addColorStop(0.4, `rgba(255,170,90,${0.26 * k * k})`);
        g2.addColorStop(1, 'rgba(255,120,60,0)');
        ctx.fillStyle = g2;
        ctx.beginPath(); ctx.arc(sx, sy, r2, 0, Math.PI * 2); ctx.fill();
      }
      // 持续灼痕
      const pers = clamp(dt / 1.2, 0, 1);
      const gr2 = ctx.createRadialGradient(sx, sy, 0, sx, sy, R * 0.6);
      gr2.addColorStop(0, `rgba(255,150,70,${0.6 * pers})`);
      gr2.addColorStop(1, 'rgba(255,80,30,0)');
      ctx.fillStyle = gr2;
      ctx.beginPath(); ctx.arc(sx, sy, R * 0.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(255,180,100,${0.45 * pers})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(sx, sy, R * 0.36, 0, Math.PI * 2); ctx.stroke();
      // 大字（数据驱动，默认"核爆"）
      if (b.r >= 1.0 && dt < 0.9) {
        const k = dt / 0.9;
        ctx.save();
        ctx.globalAlpha = (1 - k) * (0.6 + 0.4 * Math.sin(dt * 60));
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = zh(34 + 30 * b.r, 700);
        ctx.fillStyle = '#fff3d6';
        ctx.fillText(b.label || '核爆', sx, sy - R * 0.5 - 22);
        ctx.restore();
      }
    }
  }

  function drawRadars(t) {
    if (!TL.fx.radars) return;
    for (const [t0, t1, key] of TL.fx.radars) {
      if (t < t0 || t > t1) continue;
      const p = PL[key]; if (!p) continue;
      const [sx, sy] = toScreen(p.wx, p.wy);
      const a = inWindow(t, t0, t1, 0.3, 0.4);
      ctx.save();
      for (let i = 0; i < 3; i++) {
        const ph = ((t - t0) * 0.55 + i / 3) % 1;
        ctx.strokeStyle = `rgba(110,220,255,${0.55 * (1 - ph) * a})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(sx, sy, 12 + ph * 120, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = `rgba(110,220,255,${0.9 * a})`;
      ctx.beginPath(); ctx.arc(sx, sy, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  function drawClashes(t) {
    if (!TL.fx.clashes) return;
    for (const [t0, t1, key] of TL.fx.clashes) {
      if (t < t0 || t > t1) continue;
      const p = PL[key]; if (!p) continue;
      const [sx, sy] = toScreen(p.wx, p.wy);
      const a = inWindow(t, t0, t1, 0.25, 0.35);
      const lt = t - t0;
      ctx.save();

      // ---- 烟柱（先画，在最底层）
      for (let i = 0; i < 10; i++) {
        const ph = (lt * 0.45 + i / 10) % 1;
        const px = sx + Math.sin(i * 1.7 + lt * 0.9) * 18 * ph;
        const py = sy - 8 - ph * 130;
        const r = 14 + ph * 38;
        ctx.fillStyle = `rgba(205,196,186,${0.30 * (1 - ph) * a})`;
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
      }

      // ---- 冲击环
      for (let i = 0; i < 3; i++) {
        const ph = (lt * 1.5 + i / 3) % 1;
        ctx.strokeStyle = `rgba(255,205,150,${0.6 * (1 - ph) * a})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(sx, sy, 18 + ph * 90, 0, Math.PI * 2); ctx.stroke();
      }

      // ---- 曳光弹：双方交替射击（带辉光）
      for (let i = 0; i < 18; i++) {
        const ph = (lt * 8.5 + i * 0.29) % 1;
        const dir = i % 2 === 0 ? 1 : -1;
        const x0 = sx - dir * 118, y0 = sy + dir * 76;
        const x1 = sx - dir * 14, y1 = sy + dir * 9;
        const hx = lerp(x0, x1, ph), hy = lerp(y0, y1, ph);
        const tp = Math.max(0, ph - 0.22);
        const tx = lerp(x0, x1, tp), ty = lerp(y0, y1, tp);
        const col = dir > 0 ? '255,140,125' : '140,190,255';
        ctx.strokeStyle = `rgba(${col},${0.30 * a})`;
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
        ctx.strokeStyle = `rgba(${col},${0.98 * a})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
        ctx.fillStyle = dir > 0 ? `rgba(255,235,220,${a})` : `rgba(230,240,255,${a})`;
        ctx.beginPath(); ctx.arc(hx, hy, 2.8, 0, Math.PI * 2); ctx.fill();
      }

      // ---- 枪口焰
      for (let i = 0; i < 2; i++) {
        const dir = i === 0 ? 1 : -1;
        const mx = sx - dir * 118, my = sy + dir * 76;
        const mf = 0.5 + 0.5 * Math.sin(lt * 34 + i * 2);
        const g2 = ctx.createRadialGradient(mx, my, 0, mx, my, 22);
        g2.addColorStop(0, `rgba(255,240,200,${0.85 * mf * a})`);
        g2.addColorStop(1, 'rgba(255,160,80,0)');
        ctx.fillStyle = g2;
        ctx.beginPath(); ctx.arc(mx, my, 22, 0, Math.PI * 2); ctx.fill();
      }

      // ---- 命中火花
      for (let i = 0; i < 12; i++) {
        const ph = (lt * 6.5 + i * 0.37) % 1;
        const ang = rnd(i * 3.3 + Math.floor(lt * 6.5) * 7.7) * Math.PI * 2;
        const r = ph * 64;
        ctx.fillStyle = `rgba(255,228,175,${(1 - ph) * 0.98 * a})`;
        ctx.beginPath();
        ctx.arc(sx + Math.cos(ang) * r, sy + Math.sin(ang) * r * 0.72, 3.2 * (1 - ph) + 1.0, 0, Math.PI * 2);
        ctx.fill();
      }

      // ---- 交火核心
      const fl = 0.55 + 0.45 * Math.sin(t * 23);
      const gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, 44);
      gr.addColorStop(0, `rgba(255,255,235,${0.98 * a * fl})`);
      gr.addColorStop(0.35, `rgba(255,175,85,${0.68 * a * fl})`);
      gr.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(sx, sy, 44, 0, Math.PI * 2); ctx.fill();

      // ---- 双方军标
      ctx.globalAlpha = a;
      drawUnit(sx - 150, sy + 98, 'cn', '中国边防军', 'inf');
      drawUnit(sx + 150, sy - 98, 'su', '苏军装甲', 'armor');
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  function drawCallouts(t) {
    if (!TL.callouts) return;
    for (const c of TL.callouts) {
      const a = inWindow(t, c.t0, c.t1, 0.35, 0.35);
      if (a <= 0) continue;
      const p = PL[c.at]; if (!p) continue;
      const [sx, sy] = toScreen(p.wx, p.wy);
      const dx = c.dx === undefined ? 46 : c.dx, dy = c.dy === undefined ? -74 : c.dy;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = zh(19, 700);
      const w1 = ctx.measureText(c.zh).width;
      ctx.font = mono(11, 400);
      const w2 = ctx.measureText(c.en.split('').join(' ')).width;
      const bw = Math.max(w1, w2) + 30, bh = 58;
      const x = sx + dx, y = sy + dy;
      // 引线
      ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(sx + (dx > 0 ? 8 : -8), sy + (dy > 0 ? 8 : -8)); ctx.lineTo(x, y + bh / 2); ctx.stroke();
      ctx.fillStyle = 'rgba(9,13,22,0.92)'; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = C.red; ctx.fillRect(x, y, 4, bh);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = zh(19, 700); ctx.fillStyle = C.text;
      ctx.fillText(c.zh, x + 16, y + 20);
      ctx.font = mono(11, 400); ctx.fillStyle = C.gray;
      ctx.fillText(c.en.split('').join(' '), x + 16, y + 42);
      ctx.restore();
    }
  }

  // ================================================================ 行军箭头（弧形飘带：头窄尾宽 + 燕尾 + 双色立体）
  // 行军箭头配色（数据驱动）：TL.arrowColors = { su: {light:[..], dark:[..]}, us: {...} }
  const ARROW_COL = Object.assign({
    su: { light: [128, 168, 252], dark: [44, 90, 212] },
    us: { light: [140, 200, 255], dark: [40, 110, 200] }
  }, TL.arrowColors || {});
  function catmull(pts, n) {                    // Catmull-Rom 样条加密，得到平滑弧线
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let j = 0; j < n; j++) {
        const k = j / n, k2 = k * k, k3 = k2 * k;
        out.push([
          0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * k + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * k2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * k3),
          0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * k + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * k2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * k3)
        ]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function ribbonArrow(pts, u, wTail, col, alpha) {
    // 1) 按进度截取折线
    const total = pts.length - 1;
    const prog = clamp(u, 0, 1) * total;
    const line = [pts[0]];
    for (let i = 1; i <= total; i++) {
      const k = clamp(prog - (i - 1), 0, 1);
      if (k <= 0) break;
      line.push([lerp(pts[i - 1][0], pts[i][0], k), lerp(pts[i - 1][1], pts[i][1], k)]);
    }
    if (line.length < 2) return;
    const dense = catmull(line, 14);
    const L = [0];
    for (let i = 1; i < dense.length; i++) {
      L.push(L[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
    }
    const Ltot = L[L.length - 1];
    if (Ltot < 10) return;
    // 2) 按弧长取点（含切线与法线）
    const at = s => {
      s = clamp(s, 0, Ltot);
      let i = 1;
      while (i < dense.length - 1 && L[i] < s) i++;
      const k = (s - L[i - 1]) / Math.max(1e-6, L[i] - L[i - 1]);
      const p = [lerp(dense[i - 1][0], dense[i][0], k), lerp(dense[i - 1][1], dense[i][1], k)];
      const a = dense[Math.max(0, i - 2)], b = dense[Math.min(dense.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      return { p, t: [dx / l, dy / l], n: [-dy / l, dx / l] };
    };
    // 3) 头窄尾宽：尾部最宽，到箭头根部收窄
    const headLen = Math.min(Ltot * 0.42, wTail * 3.6);
    const bodyLen = Math.max(Ltot - headLen, Ltot * 0.18);
    const wNeck = wTail * 0.34, wHead = wNeck * 2.4;
    const nb = Math.max(3, Math.ceil(bodyLen / 5));
    const Lp = [], Rp = [], Cs = [], Ss = [];
    for (let i = 0; i <= nb; i++) {
      const s = bodyLen * i / nb, q = at(s);
      const w = lerp(wTail, wNeck, i / nb);
      Lp.push([q.p[0] + q.n[0] * w, q.p[1] + q.n[1] * w]);
      Rp.push([q.p[0] - q.n[0] * w, q.p[1] - q.n[1] * w]);
      Cs.push(q.p); Ss.push(s);
    }
    const q0 = at(0), qn = at(bodyLen), qt = at(Ltot);
    const notchS = Math.min(wTail * 0.85, bodyLen * 0.45);       // 燕尾缺口深度
    const notch = at(notchS).p;
    const hL = [qn.p[0] + qn.n[0] * wHead, qn.p[1] + qn.n[1] * wHead];
    const hR = [qn.p[0] - qn.n[0] * wHead, qn.p[1] - qn.n[1] * wHead];
    const fill = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
    // 4) 亮面：整条飘带
    ctx.beginPath();
    ctx.moveTo(Lp[0][0], Lp[0][1]);
    for (let i = 1; i <= nb; i++) ctx.lineTo(Lp[i][0], Lp[i][1]);
    ctx.lineTo(hL[0], hL[1]); ctx.lineTo(qt.p[0], qt.p[1]); ctx.lineTo(hR[0], hR[1]);
    for (let i = nb; i >= 0; i--) ctx.lineTo(Rp[i][0], Rp[i][1]);
    ctx.lineTo(notch[0], notch[1]);
    ctx.closePath();
    ctx.fillStyle = fill(col.light, alpha);
    ctx.fill();
    // 5) 暗面：中心线以下的半条（立体感）
    ctx.beginPath();
    ctx.moveTo(notch[0], notch[1]);
    for (let i = 0; i <= nb; i++) if (Ss[i] >= notchS) ctx.lineTo(Cs[i][0], Cs[i][1]);
    ctx.lineTo(qt.p[0], qt.p[1]); ctx.lineTo(hR[0], hR[1]);
    for (let i = nb; i >= 0; i--) ctx.lineTo(Rp[i][0], Rp[i][1]);
    ctx.closePath();
    ctx.fillStyle = fill(col.dark, alpha);
    ctx.fill();
    // 6) 描边，保证在地图上可辨
    ctx.beginPath();
    ctx.moveTo(Lp[0][0], Lp[0][1]);
    for (let i = 1; i <= nb; i++) ctx.lineTo(Lp[i][0], Lp[i][1]);
    ctx.lineTo(hL[0], hL[1]); ctx.lineTo(qt.p[0], qt.p[1]); ctx.lineTo(hR[0], hR[1]);
    for (let i = nb; i >= 0; i--) ctx.lineTo(Rp[i][0], Rp[i][1]);
    ctx.lineTo(notch[0], notch[1]);
    ctx.closePath();
    ctx.strokeStyle = `rgba(6,10,18,${0.55 * alpha})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  function drawArrows(t) {
    if (TL.fx.warEnd != null && t > TL.fx.warEnd) return;
    for (const a of TL.arrows) {
      if (t < a.t0) continue;
      const u = clamp((t - a.t0) / a.dur, 0, 1);
      const pts = a.path.map(([lo, la]) => { const w = proj(lo, la); return toScreen(w[0], w[1]); });
      const col = ARROW_COL[a.f] || ARROW_COL.su;
      // 落位后保留一段时间再淡出
      const fade = u >= 1 ? clamp(1 - (t - a.t0 - a.dur) / (a.hold || 6), 0, 1) : 1;
      if (fade <= 0) continue;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.shadowColor = `rgba(${col.dark[0]},${col.dark[1]},${col.dark[2]},0.55)`;
      ctx.shadowBlur = 16;
      ribbonArrow(pts, u, a.w || 17, col, 0.95 * fade);
      ctx.shadowBlur = 0;
      // 标签
      if (u > 0.12) {
        ctx.font = zh(17, 700);
        ctx.fillStyle = 'rgba(8,12,20,0.78)';
        ctx.fillText(a.label, pts[0][0] + 15, pts[0][1] - 15);
        ctx.fillStyle = `rgba(${col.light[0]},${col.light[1]},${col.light[2]},${clamp((u - 0.12) * 4, 0, 1) * fade})`;
        ctx.fillText(a.label, pts[0][0] + 14, pts[0][1] - 16);
      }
      ctx.restore();
    }
  }

  // ================================================================ 烟尘
  function drawAsh(t) {
    const a = keyframePair(TL.fx.ash, t);
    if (a <= 0) return;
    ctx.save();
    // 去饱和
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = 'hsl(0,0%,50%)';
    ctx.globalAlpha = a * 0.85;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // 烟尘层
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgba(38,34,32,${0.55 * a})`);
    g.addColorStop(0.55, `rgba(26,24,24,${0.42 * a})`);
    g.addColorStop(1, `rgba(14,13,14,${0.62 * a})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // 飘动的灰烬
    for (let i = 0; i < 150; i++) {
      const sx = (rnd(i * 13.7) * W + t * (8 + rnd(i) * 22)) % W;
      const sy = (rnd(i * 7.3 + 5) * H + t * (5 + rnd(i + 3) * 14)) % H;
      const r = 0.8 + rnd(i * 3.1) * 1.8;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * (0.8 + rnd(i) * 2) + i));
      ctx.fillStyle = `rgba(255,${150 + Math.floor(rnd(i) * 70)},90,${0.5 * a * tw})`;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // ================================================================ 画面质感
  function drawGrainVignette(t, frame) {
    // 颗粒
    const tile = noiseTiles[frame % noiseTiles.length];
    const ox = Math.floor(rnd(frame * 3.7) * 256), oy = Math.floor(rnd(frame * 5.3) * 256);
    ctx.save();
    ctx.globalAlpha = 0.034;
    ctx.globalCompositeOperation = 'overlay';
    for (let y = -oy; y < H; y += 256) for (let x = -ox; x < W; x += 256) ctx.drawImage(tile, x, y);
    ctx.restore();
    // 暗角
    const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.30, W / 2, H / 2, H * 0.92);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.80)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  function drawBrackets() {
    ctx.save();
    ctx.strokeStyle = 'rgba(210,220,240,0.55)';
    ctx.lineWidth = 1.6;
    const m = 26, L = 22;
    const corners = [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]];
    for (const [x, y, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(x + sx * L, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * L);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ================================================================ HUD
  function hudAt(t) {
    let cur = TL.hud[0];
    for (const h of TL.hud) if (t >= h.t) cur = h;
    return cur;
  }

  // 架空推演 · 对话体 HUD：
  // 左上 = 红色小条（英文地名）+ 地点大字 + EARTH / EP01 / NN 编号
  // 右上 = 场景标签大字 + 空心小字「架空推演 · 纯属虚构」
  function drawHudTopLeft(t) {
    const h = hudAt(t);
    const a = clamp((t - 16.0) / 0.6, 0, 1);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'left';
    const X = 44;
    if (h.tag) {
      ctx.font = mono(11, 700);
      const tw = ctx.measureText(h.tag).width + 14;
      ctx.fillStyle = 'rgba(229,72,77,0.92)';
      ctx.fillRect(X, 24, tw, 20);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(h.tag, X + 7, 34.5);
    }
    ctx.textBaseline = 'alphabetic';
    ctx.font = zh(34, 700);
    ctx.fillStyle = C.text;
    ctx.fillText(h.place || '', X, 92);
    if (h.date) {
      const da = 1 - clamp(demoPanK(t) * 2.2, 0, 1);
      if (da > 0.01) {
        ctx.save();
        ctx.globalAlpha = a * da;
        ctx.font = mono(12, 400);
        ctx.fillStyle = C.gray;
        ctx.fillText(h.date, X + 1, 116);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function drawHudTopRight(t) {
    const h = hudAt(t);
    const a = clamp((t - 16.0) / 0.6, 0, 1);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = zh(24, 700); ctx.fillStyle = C.text;
    ctx.fillText(h.status || '', W - 44, 58);
    const s = '架空推演 · 纯属虚构';
    ctx.font = zh(12, 400); ctx.fillStyle = C.gray;
    ctx.fillText(s, W - 44, 82);
    const sw = ctx.measureText(s).width;
    ctx.fillStyle = C.amber;
    ctx.beginPath(); ctx.arc(W - 44 - sw - 10, 78, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // HUD 在 TL.fx.hudHide 之后淡出（1.5s）；未设置则全程显示
  function hudFade(t) {
    const h = TL.fx.hudHide;
    return h == null ? 1 : clamp((h + 1.5 - t) / 1.5, 0, 1);
  }
  function drawLog(t) {
    const a = clamp((t - (TL.fx.logFrom != null ? TL.fx.logFrom : 5.0)) / 0.7, 0, 1) * hudFade(t);
    if (a <= 0) return;
    const items = TL.log.filter(e => t >= e.t).slice(-7);
    ctx.save();
    ctx.textBaseline = 'middle';
    let y = H - 58;
    for (let i = items.length - 1; i >= 0; i--) {
      const e = items[i];
      const age = t - e.t;
      const fresh = clamp(age / 0.5, 0, 1);
      const idx = items.length - 1 - i;
      const al = a * (1 - idx * 0.11) * fresh;
      if (al <= 0.02) { y -= 26; continue; }
      const col = e.tone === 'red' ? '#ff8a8a' : e.tone === 'blue' ? '#8fb0ff' : e.tone === 'amber' ? '#ffcf7a' : '#9aa3b4';
      ctx.globalAlpha = al;
      ctx.font = mono(15, 400);
      ctx.fillStyle = C.dim;
      ctx.fillText('>', 56, y);
      ctx.fillStyle = C.gray;
      ctx.fillText(e.time, 74, y);
      ctx.font = zh(16, 400);
      ctx.fillStyle = col;
      ctx.fillText(e.text, 140, y);
      y -= 26;
    }
    ctx.restore();
  }

  function fmtWarheads(v) { return v <= 0.5 ? '—' : Math.round(v).toLocaleString('en-US'); }
  function fmtDead(v) {
    if (v < 1) return '—';
    if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿';
    if (v >= 1e4) return Math.round(v / 1e4).toLocaleString('en-US') + '万';
    return String(Math.round(v));
  }
  // 面板行首色块（数据驱动）：TL.chips = { su: { col, txt }, us: { col, txt }, ... }
  const CHIPS = Object.assign({
    su: { col: '#e5484d', txt: '苏' },
    us: { col: '#3f6fe0', txt: '美' },
    gb: { col: '#3f8fa3', txt: '英' },
    fr: { col: '#3f8fa3', txt: '法' },
    jp: { col: '#b04a6e', txt: '日' },
    fi: { col: '#6c7a94', txt: '芬' },
    in: { col: '#c0762e', txt: '印' }
  }, TL.chips || {});
  function chip(flag, x, y, w, h) {
    const c = CHIPS[flag] || { col: '#6c7a94', txt: '' };
    ctx.fillStyle = c.col; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.font = zh(13, 700);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(c.txt, x + w / 2, y + h / 2 + 0.5);
    ctx.textAlign = 'left';
  }

  function drawPanel(t) {
    const P = TL.panel;
    if (!P) return;
    let vis = 0;
    for (const [a, b] of P.visible) vis = Math.max(vis, inWindow(t, a, b, 0.6, 0.6));
    if (vis <= 0) return;
    const w = 372, rowH = 34, headH = 38;
    const h = headH + P.rows.length * rowH + 14;
    const x = W - 56 - w, y = H - 56 - h;
    ctx.save();
    ctx.globalAlpha = vis;
    ctx.fillStyle = C.panel; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.fillStyle = 'rgba(229,72,77,0.9)'; ctx.fillRect(x, y, w, 3);
    ctx.textBaseline = 'middle';
    ctx.font = zh(17, 700); ctx.fillStyle = C.text;
    ctx.fillText(P.title, x + 16, y + 22);
    ctx.font = zh(13, 400); ctx.fillStyle = C.gray;
    ctx.textAlign = 'right';
    ctx.fillText(P.cols[0], x + w - 128, y + 22);
    ctx.fillText(P.cols[1], x + w - 16, y + 22);
    ctx.textAlign = 'left';
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath(); ctx.moveTo(x + 12, y + headH); ctx.lineTo(x + w - 12, y + headH); ctx.stroke();
    P.rows.forEach((r, i) => {
      const ry = y + headH + 8 + i * rowH + rowH / 2;
      chip(r.flag, x + 16, ry - 11, 30, 22);
      ctx.font = zh(16, 500); ctx.fillStyle = C.text;
      ctx.fillText(r.name, x + 56, ry);
      ctx.textAlign = 'right';
      ctx.font = mono(17, 700); ctx.fillStyle = '#dfe6f2';
      ctx.fillText(fmtWarheads(keyframePair(r.warheads, t)), x + w - 128, ry);
      ctx.font = zh(17, 700); ctx.fillStyle = '#ff6b6b';
      ctx.fillText(fmtDead(keyframePair(r.dead, t)), x + w - 16, ry);
      ctx.textAlign = 'left';
    });
    ctx.restore();
  }

  function drawSource(t) {
    const src = TL.source;
    if (!src) return;
    const win = TL.fx.sourceWindow || [16.2, null];
    let a = clamp((t - win[0]) / 0.8, 0, 1) * hudFade(t);
    if (win[1] != null && t > win[1]) a = 0;
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = zh(13, 400);
    ctx.fillStyle = C.dim;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(src, W / 2, H - 26);
    ctx.restore();
  }

  // ================================================================ 卡片
  // 卡片入场：瞬间放大后回落（punch）
  function cardPunch(t, c) {
    const k = clamp((t - c.t0) / 0.24, 0, 1);
    return 1 + 0.075 * (1 - easeOut(k));
  }

  function drawTitleCard(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.12, 0.25);
    if (a <= 0) return;
    const slide = (1 - easeOut(clamp((t - c.t0) / 0.28, 0, 1))) * 26;
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(cardPunch(t, c), cardPunch(t, c));
    ctx.translate(-W / 2, -H / 2);
    ctx.globalAlpha = a;
    ctx.font = zh(42, 700);
    const w1 = ctx.measureText(c.zh).width;
    ctx.font = mono(14, 400);
    const w2 = ctx.measureText(c.en.split('').join(' ')).width;
    const extra = c.flag ? 54 : 0;
    const bw = Math.max(w1, w2) + 72 + extra, bh = 112;
    const cx = W / 2, cy = (c.pos === 'bottom' ? H - 200 : 190) + slide;
    const x = cx - bw / 2, y = cy - bh / 2;
    const tcx = cx - extra / 2;
    ctx.fillStyle = 'rgba(9,13,22,0.92)'; ctx.fillRect(x, y, bw, bh);
    ctx.fillStyle = C.red; ctx.fillRect(x, y, 7, bh);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(42, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.zh, tcx + 4, cy - 16);
    ctx.font = mono(14, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.en.split('').join(' '), tcx + 4, cy + 30);
    if (c.flag) {
      const fk = easeOut(clamp((t - c.t0 - 0.08) / 0.32, 0, 1));
      ctx.globalAlpha = a * fk;
      drawFlagRect(ctx, c.flag, x + bw - 50, cy - 12 + (1 - fk) * 10, 36, 24, 4, 'rgba(255,255,255,0.45)');
    }
    ctx.restore();
  }

  function drawChapter(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.12, 0.3);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.988)'; ctx.fillRect(0, 0, W, H);
    const k = easeOut(clamp((t - c.t0) / 0.45, 0, 1));
    const p = cardPunch(t, c);
    ctx.translate(W / 2, H / 2); ctx.scale(p, p); ctx.translate(-W / 2, -H / 2);
    pulseGlow(t, W / 2, H / 2 - 20, 520, 'rgba(229,72,77,ALPHA)');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = mono(22, 700); ctx.fillStyle = C.red;
    ctx.fillText(c.date, W / 2, H / 2 - 118);
    ctx.font = zh(124, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.zh, W / 2, H / 2 - 20 + (1 - k) * 14);
    ctx.fillStyle = C.red;
    ctx.fillRect(W / 2 - 120 * k, H / 2 + 68, 240 * k, 3);
    ctx.font = zh(20, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.note, W / 2, H / 2 + 112);
    ctx.restore();
  }

  function drawQuote(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.5, 0.5);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,' + (0.88 * a) + ')';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const k = easeOut(clamp((t - c.t0) / 0.8, 0, 1));
    const lines = c.lines || [c.zh];
    const fs = c.size || (W < 1600 ? 40 : 66);
    ctx.font = zh(fs, 700); ctx.fillStyle = C.text;
    const lh = fs * 1.55;
    const y0 = H / 2 - (lines.length - 1) * lh / 2 - (c.sub ? 26 : 0);
    lines.forEach((ln, i) => {
      ctx.fillText(ln, W / 2, y0 + i * lh + (1 - k) * 12);
    });
    if (c.sub) {
      ctx.font = zh(20, 400); ctx.fillStyle = C.gray;
      ctx.fillText(c.sub, W / 2, y0 + lines.length * lh + 12);
    }
    ctx.restore();
  }

  function drawNumberCard(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.12, 0.3);
    if (a <= 0) return;
    const k = easeOut(clamp((t - c.t0) / 2.0, 0, 1));
    const v = c.value * k;
    const txt = fmtDead(v);
    ctx.save();
    const p = cardPunch(t, c);
    ctx.translate(W / 2, H / 2); ctx.scale(p, p); ctx.translate(-W / 2, -H / 2);
    ctx.globalAlpha = a;
    const bw = 660, bh = 268, cx = W / 2, cy = H / 2;
    ctx.fillStyle = 'rgba(9,13,22,0.92)'; ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh);
    ctx.strokeStyle = C.red; ctx.lineWidth = 2;
    ctx.strokeRect(cx - bw / 2 + 1, cy - bh / 2 + 1, bw - 2, bh - 2);
    ctx.fillStyle = C.red; ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, 4);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(22, 500); ctx.fillStyle = C.sub;
    ctx.fillText(c.label, cx, cy - 86);
    ctx.font = zh(118, 700); ctx.fillStyle = '#ff4d4f';
    ctx.fillText(txt, cx, cy + 2);
    ctx.font = zh(18, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.sub, cx, cy + 92);
    ctx.restore();
  }

  function drawCompare(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.4, 0.4);
    if (a <= 0) return;
    const k = easeOut(clamp((t - c.t0) / 2.2, 0, 1));
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textBaseline = 'middle';
    const cw = 420, ch = 150, cy = 470;
    const drawSide = (side, x) => {
      ctx.fillStyle = 'rgba(9,13,22,0.90)'; ctx.fillRect(x, cy - ch / 2, cw, ch);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, cy - ch / 2 + 0.5, cw - 1, ch - 1);
      chip(side.flag, x + 22, cy - 52, 34, 24);
      ctx.font = zh(20, 500); ctx.fillStyle = C.sub;
      ctx.fillText(side.label, x + 68, cy - 40);
      const val = Math.round(side.value * k);
      const txt = (side.approx ? '≈' : '') + val.toLocaleString('en-US');
      ctx.font = zh(62, 700); ctx.fillStyle = C.text;
      ctx.fillText(txt, x + 22, cy + 22);
      const w = ctx.measureText(txt).width;
      ctx.font = zh(24, 500); ctx.fillStyle = C.gray;
      ctx.fillText(side.unit, x + 30 + w, cy + 34);
    };
    drawSide(c.left, 150);
    drawSide(c.right, W - 150 - cw);
    // 中间比例
    ctx.fillStyle = 'rgba(9,13,22,0.78)';
    ctx.fillRect(W / 2 - 190, cy - 88, 380, 132);
    ctx.textAlign = 'center';
    ctx.font = zh(18, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.center, W / 2, cy - 58);
    const kk = easeOut(clamp((t - c.t0 - 0.9) / 1.2, 0, 1));
    ctx.globalAlpha = a * kk;
    ctx.font = zh(76, 700); ctx.fillStyle = '#ffd9a0';
    ctx.fillText(c.ratio[0] + ' : ' + c.ratio[1], W / 2, cy + 4);
    ctx.globalAlpha = a;
    ctx.font = zh(17, 400);
    const nw = ctx.measureText(c.note).width;
    ctx.fillStyle = 'rgba(9,13,22,0.80)';
    ctx.fillRect(W / 2 - nw / 2 - 22, cy + 102, nw + 44, 40);
    ctx.fillStyle = C.sub;
    ctx.fillText(c.note, W / 2, cy + 122);
    ctx.font = zh(13, 400); ctx.fillStyle = C.dim;
    ctx.fillText(c.source, W / 2, H - 26);
    ctx.restore();
  }

  function drawNote(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.3, 0.35);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    const lines = c.lines || [];
    const nL = lines.length;
    const bw = 900, lh = 54, bh = 122 + nL * lh + 20, cx = W / 2, cy = H / 2 - 12;
    const top = cy - bh / 2;
    ctx.fillStyle = 'rgba(9,13,22,0.94)'; ctx.fillRect(cx - bw / 2, top, bw, bh);
    ctx.fillStyle = C.amber; ctx.fillRect(cx - bw / 2, top, 7, bh);
    ctx.strokeStyle = 'rgba(245,165,36,0.38)'; ctx.lineWidth = 1;
    ctx.strokeRect(cx - bw / 2 + 0.5, top + 0.5, bw - 1, bh - 1);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = zh(29, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.title, cx - bw / 2 + 46, top + 52);
    const tw0 = ctx.measureText(c.title).width;
    ctx.font = mono(13, 400); ctx.fillStyle = C.dim;
    ctx.fillText(c.en.split('').join(' '), cx - bw / 2 + 78 + tw0, top + 54);
    lines.forEach((ln, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.28 - i * 0.30) / 0.42, 0, 1));
      ctx.globalAlpha = a * k;
      ctx.font = zh(28, 500); ctx.fillStyle = C.text;
      ctx.fillText(ln, cx - bw / 2 + 46 - (1 - k) * 16, top + 124 + i * lh);
    });
    ctx.restore();
  }

  // 左右对撞卡：左（中国 · 红）× 右（海外 · 钢蓝），中缝 VS
  function drawVersus(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.16, 0.30);
    if (a <= 0) return;
    const pw = 488, ph = 238, cy = H / 2 - 8;
    const lx = 102, rx = W - 102 - pw;
    const kL = easeOut(clamp((t - c.t0) / 0.30, 0, 1));
    const kR = easeOut(clamp((t - c.t0 - 0.20) / 0.30, 0, 1));
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.70)'; ctx.fillRect(0, 0, W, H);
    const panel = (side, x, k, accent, dir) => {
      const dx = (1 - k) * 120 * dir;
      ctx.save();
      ctx.globalAlpha = a * clamp(k * 1.5, 0, 1);
      const px0 = x + dx, py0 = cy - ph / 2;
      ctx.fillStyle = 'rgba(10,14,24,0.95)'; ctx.fillRect(px0, py0, pw, ph);
      if (side.flag) {
        const fimg = FLAG_IMG[side.flag];
        if (fimg) {
          ctx.save();
          ctx.globalAlpha = a * clamp(k * 1.5, 0, 1) * 0.10;
          ctx.beginPath(); ctx.rect(px0, py0, pw, ph); ctx.clip();
          const far = (fimg.naturalWidth || 1.5) / (fimg.naturalHeight || 1);
          const fw = pw * 0.9, fh = fw / far;
          ctx.drawImage(fimg, px0 + pw - fw + 54, py0 + ph - fh + 30, fw, fh);
          ctx.restore();
        }
        ctx.globalAlpha = a * clamp(k * 1.5, 0, 1);
      }
      ctx.fillStyle = accent; ctx.fillRect(px0, py0, pw, 6);
      ctx.strokeStyle = accent; ctx.globalAlpha = a * k * 0.55; ctx.lineWidth = 1.4;
      ctx.strokeRect(px0 + 0.5, py0 + 0.5, pw - 1, ph - 1);
      ctx.globalAlpha = a * clamp(k * 1.5, 0, 1);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = mono(13, 700);
      const tw = ctx.measureText(side.tag).width + 20;
      ctx.fillStyle = accent; ctx.fillRect(px0 + 30, py0 + 28, tw, 24);
      ctx.fillStyle = '#0b0f18';
      ctx.fillText(side.tag, px0 + 40, py0 + 40.5);
      if (side.flag) drawFlagRect(ctx, side.flag, px0 + pw - 76, py0 + 20, 42, 28, 4, 'rgba(255,255,255,0.35)');
      ctx.font = zh(54, 700); ctx.fillStyle = C.text;
      ctx.fillText(side.big, px0 + 30, py0 + 110);
      ctx.fillStyle = accent; ctx.fillRect(px0 + 30, py0 + 148, 64, 3);
      ctx.font = zh(22, 500); ctx.fillStyle = C.sub;
      ctx.fillText(side.sub, px0 + 30, py0 + 188);
      ctx.restore();
    };
    panel(c.left, lx, kL, C.red, -1);
    panel(c.right, rx, kR, '#7f9fd6', 1);
    const kv = easeOut(clamp((t - c.t0 - 0.40) / 0.26, 0, 1));
    if (kv > 0) {
      ctx.save();
      ctx.globalAlpha = a * kv;
      const mx = W / 2;
      ctx.fillStyle = 'rgba(242,245,250,0.8)';
      ctx.fillRect(mx - 1, cy - (ph / 2 + 14), 2, (ph + 28) * kv);
      ctx.beginPath(); ctx.arc(mx, cy, 33, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0f18'; ctx.fill();
      ctx.strokeStyle = C.amber; ctx.lineWidth = 2; ctx.stroke();
      ctx.font = mono(26, 700); ctx.fillStyle = C.amber;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('VS', mx, cy + 1);
      ctx.restore();
    }
    ctx.restore();
  }

  // 横向大数字卡：100 → 62 → 33 逐项弹出
  function drawNumbers(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.18, 0.30);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.74)'; ctx.fillRect(0, 0, W, H);
    const p = cardPunch(t, c);
    ctx.translate(W / 2, H / 2); ctx.scale(p, p); ctx.translate(-W / 2, -H / 2);
    const items = c.items || [];
    const n = items.length;
    const colW = 236, gap = 84;
    const total = n * colW + (n - 1) * gap;
    const x0 = W / 2 - total / 2;
    const cy = H / 2;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(30, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.title, W / 2, cy - 142);
    ctx.font = mono(14, 400); ctx.fillStyle = C.gray;
    ctx.fillText((c.en || '').split('').join(' '), W / 2, cy - 108);
    items.forEach((it, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.26 - i * 0.55) / 0.32, 0, 1));
      if (k <= 0) return;
      const cx = x0 + i * (colW + gap) + colW / 2;
      ctx.save();
      ctx.globalAlpha = a * k;
      ctx.translate(cx, cy + 14); ctx.scale(0.82 + 0.18 * k, 0.82 + 0.18 * k);
      ctx.font = zh(108, 700); ctx.fillStyle = it.c || C.text;
      ctx.fillText(it.v, 0, 0);
      ctx.font = mono(18, 700); ctx.fillStyle = C.gray;
      ctx.fillText(it.l, 0, 86);
      ctx.restore();
      if (i < n - 1) {
        const ax = cx + colW / 2 + gap / 2;
        const ka = clamp((k - 0.55) / 0.45, 0, 1);
        ctx.save(); ctx.globalAlpha = a * ka;
        ctx.font = zh(36, 400); ctx.fillStyle = 'rgba(245,165,36,0.9)';
        ctx.fillText('→', ax, cy + 8);
        ctx.restore();
      }
    });
    if (c.note) {
      ctx.globalAlpha = a * clamp((t - c.t0 - 0.5) / 0.4, 0, 1);
      ctx.textAlign = 'center';
      ctx.font = zh(20, 400); ctx.fillStyle = C.gray;
      ctx.fillText(c.note, W / 2, cy + 176);
    }
    ctx.restore();
  }

  // 账本对照卡：三列（阵营·筹码 / 2026 / 2036），逐行弹入
  function drawLedger(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.3, 0.35);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.80)'; ctx.fillRect(0, 0, W, H);
    const p = cardPunch(t, c);
    ctx.translate(W / 2, H / 2); ctx.scale(p, p); ctx.translate(-W / 2, -H / 2);
    const bw = 980, x0 = W / 2 - bw / 2, top = 150;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = zh(34, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.title, x0 + 4, top);
    const tw = ctx.measureText(c.title).width;
    ctx.font = mono(13, 400); ctx.fillStyle = C.dim;
    ctx.fillText((c.en || '').split('').join(' '), x0 + 26 + tw, top + 2);
    const hy = top + 58;
    const colA = x0 + 4, colB = x0 + 600, colC = x0 + 800;
    ctx.font = zh(15, 700); ctx.fillStyle = C.gray;
    ctx.fillText(c.headA || '阵营 · 筹码', colA, hy);
    ctx.fillText(c.headB || '2026', colB, hy);
    ctx.fillStyle = C.amber;
    ctx.fillText(c.headC || '2036', colC, hy);
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(x0, hy + 18, bw, 1);
    const rows = c.rows || [];
    rows.forEach((r, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.35 - i * 0.45) / 0.4, 0, 1));
      if (k <= 0) return;
      const ry = hy + 62 + i * 74;
      ctx.save();
      ctx.globalAlpha = a * k;
      ctx.translate((1 - k) * 26, 0);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = zh(25, 700); ctx.fillStyle = C.text;
      ctx.fillText(r[0], colA, ry);
      ctx.font = zh(25, 500); ctx.fillStyle = C.sub;
      ctx.fillText(r[1], colB, ry);
      ctx.font = zh(27, 700); ctx.fillStyle = r[3] || C.amber;
      ctx.fillText(r[2], colC, ry);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, ry + 37); ctx.lineTo(x0 + bw, ry + 37); ctx.stroke();
      ctx.restore();
    });
    if (c.note) {
      ctx.globalAlpha = a * clamp((t - c.t0 - 0.6) / 0.4, 0, 1);
      ctx.textAlign = 'left';
      ctx.font = zh(18, 400); ctx.fillStyle = C.gray;
      ctx.fillText(c.note, x0 + 4, hy + 62 + rows.length * 74 + 22);
    }
    ctx.restore();
  }

  function drawHook(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.15, 0.35);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = '#04060a'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const jit = (t < c.t0 + 0.9) ? (rnd(Math.floor(t * 30)) - 0.5) * 10 : 0;
    ctx.font = zh(150, 700);
    ctx.fillStyle = 'rgba(229,72,77,0.85)';
    ctx.fillText(c.zh, W / 2 + jit + 5, H / 2 - 20);
    ctx.fillStyle = C.text;
    ctx.fillText(c.zh, W / 2 + jit, H / 2 - 20);
    ctx.fillStyle = C.red; ctx.fillRect(W / 2 - 150, H / 2 + 84, 300, 3);
    ctx.font = mono(20, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.en.split('').join(' '), W / 2, H / 2 + 118);
    ctx.restore();
  }

  function drawDisclaimer(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.35, 0.4);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    const cy = H / 2 - 28;
    ctx.fillStyle = 'rgba(4,6,10,0.92)'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, cy - 60, 0, W / 2, cy - 60, 900);
    g.addColorStop(0, 'rgba(245,165,36,0.14)');
    g.addColorStop(1, 'rgba(245,165,36,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = mono(18, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.en.split('').join(' '), W / 2, cy - 178);
    ctx.font = zh(64, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.title, W / 2, cy - 108);
    ctx.fillStyle = C.red; ctx.fillRect(W / 2 - 210, cy - 56, 420, 3);
    ctx.font = zh(27, 400); ctx.fillStyle = C.sub;
    c.lines.forEach((ln, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.25 - i * 0.22) / 0.4, 0, 1));
      ctx.globalAlpha = a * k;
      ctx.fillText(ln, W / 2, cy + 14 + i * 50 + (1 - k) * 14);
    });
    ctx.globalAlpha = a;
    ctx.font = zh(18, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.foot, W / 2, cy + 14 + c.lines.length * 50 + 40);
    ctx.restore();
  }

  function drawReal(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.4, 0.5);
    if (a <= 0) return;
    const n = c.items.length;
    const seg = (c.t1 - c.t0) / n;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.92)'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, 420, 0, W / 2, 420, 980);
    g.addColorStop(0, 'rgba(229,72,77,0.12)');
    g.addColorStop(1, 'rgba(229,72,77,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.font = mono(18, 700); ctx.fillStyle = C.amber;
    ctx.fillText('真 实 历 史 · W H A T   A C T U A L L Y   H A P P E N E D', W / 2, 232);
    c.items.forEach((it, i) => {
      const s = c.t0 + i * seg, e = s + seg;
      const ia = inWindow(t, s, e, 0.35, 0.35);
      if (ia <= 0) return;
      ctx.globalAlpha = ia;
      const k = easeOut(clamp((t - s) / 0.55, 0, 1));
      ctx.font = mono(32, 700); ctx.fillStyle = C.red;
      ctx.fillText(it.date, W / 2, 362);
      ctx.font = zh(54, 700); ctx.fillStyle = C.text;
      ctx.fillText(it.zh, W / 2, 444 + (1 - k) * 14);
      ctx.font = mono(15, 400); ctx.fillStyle = C.gray;
      ctx.fillText(it.en.split('').join(' '), W / 2, 506);
      ctx.fillStyle = C.red; ctx.fillRect(W / 2 - 210 * k, 552, 420 * k, 3);
      // 意义与作用
      const mk = easeOut(clamp((t - s - 0.25) / 0.5, 0, 1));
      ctx.globalAlpha = ia * mk;
      ctx.font = zh(22, 700); ctx.fillStyle = C.amber;
      ctx.fillText('意 义 与 作 用', W / 2, 612);
      ctx.font = zh(28, 400); ctx.fillStyle = C.sub;
      (it.meaning || []).forEach((ln, j) => {
        const lk = easeOut(clamp((t - s - 0.35 - j * 0.16) / 0.45, 0, 1));
        ctx.globalAlpha = ia * lk;
        ctx.fillText('·  ' + ln + '  ·', W / 2, 682 + j * 58 + (1 - lk) * 12);
      });
    });
    ctx.restore();
  }

  function drawEnd(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.5, 0.6);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.90)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(26, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.lines[0], W / 2, H / 2 - 46);
    ctx.font = zh(18, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.lines[1], W / 2, H / 2 + 6);
    ctx.fillText(c.lines[2], W / 2, H / 2 + 40);
    ctx.restore();
  }

  // ================================================================ 致敬 / 文献
  function tributeBackdrop(a, glowY) {
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(4,6,10,0.93)'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, glowY, 0, W / 2, glowY, 980);
    g.addColorStop(0, 'rgba(245,165,36,0.17)');
    g.addColorStop(1, 'rgba(245,165,36,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  function drawTribute(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.45, 0.45);
    if (a <= 0) return;
    tributeBackdrop(a, 190);
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.globalAlpha = a;
    ctx.font = mono(20, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.kicker.split('').join(' '), W / 2, 128);
    ctx.font = zh(66, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.title, W / 2, 212);
    ctx.fillStyle = C.amber; ctx.fillRect(W / 2 - 230, 266, 460, 3);
    const y0 = 400, rowH = 168;
    c.rows.forEach((r, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.4 - i * 0.4) / 0.5, 0, 1));
      if (k <= 0) return;
      ctx.globalAlpha = a * k;
      const y = y0 + i * rowH + (1 - k) * 26;
      ctx.textAlign = 'left';
      ctx.fillStyle = C.red; ctx.fillRect(430, y - 38, 6, 104);
      ctx.font = zh(56, 700); ctx.fillStyle = C.text;
      const nw = ctx.measureText(r.name).width;
      ctx.fillText(r.name, 464, y);
      ctx.font = zh(20, 700); ctx.fillStyle = C.amber;
      ctx.fillText(r.tag, 464 + nw + 22, y + 14);
      ctx.font = zh(25, 400); ctx.fillStyle = C.sub;
      ctx.fillText(r.line, 464, y + 56);
    });
    ctx.restore();
  }
  function drawTribute2(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.45, 0.45);
    if (a <= 0) return;
    tributeBackdrop(a, 190);
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.globalAlpha = a;
    ctx.font = mono(20, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.kicker.split('').join(' '), W / 2, 118);
    ctx.font = zh(66, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.title, W / 2, 198);
    ctx.font = zh(22, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.sub, W / 2, 266);
    ctx.fillStyle = C.amber; ctx.fillRect(W / 2 - 230, 300, 460, 3);
    // 逐条：日期 · 国家 + 一句解释（左对齐，避免长文字互相叠压）
    const items = c.items || [];
    const y0 = 392, rowH = 150;
    items.forEach((it, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.45 - i * 0.35) / 0.5, 0, 1));
      if (k <= 0) return;
      ctx.globalAlpha = a * k;
      const y = y0 + i * rowH + (1 - k) * 22;
      ctx.textAlign = 'left';
      ctx.fillStyle = C.red; ctx.fillRect(400, y - 26, 6, 82);
      ctx.font = zh(40, 700); ctx.fillStyle = C.text;
      ctx.fillText(it.head, 430, y);
      ctx.font = zh(24, 400); ctx.fillStyle = C.sub;
      ctx.fillText(it.line, 430, y + 46);
    });
    ctx.restore();
  }
  function drawRefs(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.45, 0.45);
    if (a <= 0) return;
    tributeBackdrop(a, 120);
    ctx.save();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.globalAlpha = a;
    ctx.font = mono(18, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.en.split('').join(' '), 330, 108);
    ctx.font = zh(52, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.title, 330, 168);
    ctx.fillStyle = C.amber; ctx.fillRect(330, 212, 300, 3);
    const totalItems = c.groups.reduce((s, g) => s + g.items.length, 0);
    const compact = totalItems > 3;
    const fs = compact ? 18 : 21, lh = compact ? 26 : 38, gap = compact ? 16 : 30;
    let y = 284;
    c.groups.forEach((g, gi) => {
      const k = easeOut(clamp((t - c.t0 - 0.4 - gi * 0.32) / 0.45, 0, 1));
      if (k > 0) {
        ctx.globalAlpha = a * k;
        ctx.font = zh(compact ? 20 : 24, 700); ctx.fillStyle = C.amber;
        ctx.fillText(g.head, 330, y);
        ctx.font = zh(fs, 400); ctx.fillStyle = C.sub;
        g.items.forEach((it, ii) => ctx.fillText('·  ' + it, 352, y + 40 + ii * lh));
      }
      y += 40 + g.items.length * lh + gap;
    });
    ctx.globalAlpha = a;
    ctx.font = zh(18, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.note, 330, H - 84);
    ctx.restore();
  }

  // ================================================================ 国旗（真实图片，非手绘）
  // 图片来源：flagcdn.com（各国现行国旗 PNG）+ Wikimedia（苏联 1955-1991 国旗 SVG）
  // 国旗配置由 TL.flags 驱动（换题材只改 timeline.js）
  //   file   : engine/flags/ 下的文件名（build_flags.py 会把它打包成 data URL）
  //   mode   : cover = 等比放大到完全覆盖国土并裁掉超出部分（无灰区、无变形）
  //            tile  = 完整国旗重复铺满（狭长/横跨大陆的国家用，保证每面国旗完整可辨）
  //   anchor : cover 模式下的对齐（center / left / right）
  //   cols/zoom/emblem/geoAnchor : tile 模式的网格列数、单面放大倍数、
  //            徽记中心在单面国旗里的相对位置、徽记要落在的经纬度
  const FLAG_SRC = {}, FLAG_CFG = {};
  for (const k in (TL.flags || {})) {
    FLAG_CFG[k] = TL.flags[k];
    FLAG_SRC[k] = 'flags/' + TL.flags[k].file;
  }
  const FLAG_IMG = {};
  function loadFlags() {
    return Promise.all(Object.keys(FLAG_SRC).map(k => new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => { FLAG_IMG[k] = im; res(); };
      im.onerror = () => rej(new Error('国旗加载失败: ' + k));
      im.src = (window.FLAG_DATA && window.FLAG_DATA[k]) || FLAG_SRC[k];
    })));
  }
  function screenBBox(bb, sx, sy, tx, ty) {
    return { x: sx * bb.x0 + tx, y: sy * bb.y0 + ty, w: sx * (bb.x1 - bb.x0), h: sy * (bb.y1 - bb.y0) };
  }
  // bbox 必须是屏幕坐标；裁剪在设备坐标，切换变换不影响裁剪区域
  // opt:
  //   bbox      屏幕坐标矩形（cover / tile 的默认依据）
  //   fixed     true 时 rect 就是国旗的最终矩形（用于"国旗中心"覆盖）
  //   anchor    tile 模式下徽记锚点的屏幕坐标
  //   sizeDeg   按世界度数定尺（tile 单面宽度 / 固定矩形高度），极地投影下包围盒会过大
  //   geoCenter [经度, 纬度]，配合 sizeDeg：国旗中心落在这个地理点上
  //   rot       绕矩形中心旋转（弧度）；'auto' = 让国旗的"上"指向北极
  //   scale/tx/ty 当前镜头的世界→屏幕变换（geoCenter / sizeDeg 需要）
  function flagOnPath(path, key, alpha, opt) {
    const img = FLAG_IMG[key];
    if (!img) return;
    const o = opt || {};
    const cfg = FLAG_CFG[key] || { mode: 'cover', anchor: 'center' };
    const ar = (img.naturalWidth || img.width) / (img.naturalHeight || img.height);
    let rect = o.bbox;
    if (o.geoCenter && o.sizeDeg && o.scale != null) {
      const p = proj(o.geoCenter[0], o.geoCenter[1]);
      const h = o.sizeDeg * o.scale, w = h * ar;
      rect = { x: o.scale * p[0] + o.tx - w / 2, y: o.scale * p[1] + o.ty - h / 2, w, h };
    }
    if (!rect) return;
    let rot = o.rot;
    if (rot === 'auto') rot = o.geoCenter ? o.geoCenter[0] * RAD + Math.PI : 0;
    ctx.save();
    ctx.clip(path);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    if (rot) {
      ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
      ctx.rotate(rot);
      ctx.translate(-(rect.x + rect.w / 2), -(rect.y + rect.h / 2));
    }
    if (o.fixed) {
      ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h);
    } else if (cfg.mode === 'tile') {
      const tw = (o.sizeDeg && o.scale != null)
        ? o.sizeDeg * o.scale
        : rect.w / (cfg.cols || 1) * (cfg.zoom || 1);
      const th = tw / ar;
      // 徽记中心在单面国旗里的相对位置；geoAnchor 让它落在指定经纬度上
      const ex = (cfg.emblem ? cfg.emblem[0] : 0) * tw;
      const ey = (cfg.emblem ? cfg.emblem[1] : 0) * th;
      let ox = rect.x, oy = rect.y;
      if (cfg.geoAnchor && o.anchor) {
        ox = o.anchor[0] - ex;
        oy = o.anchor[1] - ey;
        ox -= Math.ceil((ox - rect.x) / tw) * tw;   // 向左上扩展，保证铺满整个包围盒
        oy -= Math.ceil((oy - rect.y) / th) * th;
      }
      const nc = Math.min(80, Math.ceil((rect.x + rect.w - ox) / tw));
      const nr = Math.min(80, Math.ceil((rect.y + rect.h - oy) / th));
      for (let r = 0; r < nr; r++) {
        for (let c = 0; c < nc; c++) {
          ctx.drawImage(img, ox + c * tw, oy + r * th, tw + 0.6, th + 0.6);
        }
      }
    } else {
      const dw = Math.max(rect.w, rect.h * ar);
      const dh = dw / ar;
      let dx = rect.x + (rect.w - dw) / 2;
      if (cfg.anchor === 'left') dx = rect.x;
      if (cfg.anchor === 'right') dx = rect.x + rect.w - dw;
      const dy = rect.y + (rect.h - dh) / 2;
      ctx.drawImage(img, dx, dy, dw, dh);
    }
    ctx.restore();
  }
  function flagAspect(key) {
    const img = FLAG_IMG[key];
    if (!img) return 1.5;
    return (img.naturalWidth || img.width) / (img.naturalHeight || img.height);
  }

  function bboxOf(polys, projFn) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const rings of polys) {
      for (const ring of rings) {
        for (const pt of ring) {
          const w = projFn(pt[0], pt[1]);
          if (w[0] < x0) x0 = w[0];
          if (w[0] > x1) x1 = w[0];
          if (w[1] < y0) y0 = w[1];
          if (w[1] > y1) y1 = w[1];
        }
      }
    }
    return { x0, y0, x1, y1 };
  }
  // 只取最大陆块的包围盒（避免阿拉斯加、冲绳等外岛把国旗拉大错位）
  function bboxOfMain(polys, projFn) {
    let best = null, bestArea = -1;
    for (const rings of polys) {
      const b = bboxOf([rings], projFn);
      const area = (b.x1 - b.x0) * (b.y1 - b.y0);
      if (area > bestArea) { bestArea = area; best = b; }
    }
    return best;
  }

  // ================================================================ 世界视图（与主图同一投影）
  // 与主图共用 proj / camScale / driftAt / centerYAt，因此交叉淡化可以发生在"同区域同比例"的时刻
  const wpaths = {};
  function initWorldPaths() {
    const add = (a3, polys) => { wpaths[a3] = { path: buildPath(polys), polys }; };
    for (const c of paths.world) add(c.a3, c.polys);
    // 阵营陆块也进入世界视图（a3 写在 TL.factions[i].a3）
    for (const f of (TL.factions || [])) {
      if (f.a3) add(f.a3, ((GEO[f.data] || {}).polys) || []);
    }
  }
  let WCAM = { scale: 1, tx: 0, ty: 0, lon: 0, lat: 0, span: 200 };
  function wcamState(t) {
    const arr = TL.wcam || [{ t: 0, lon: 0, lat: 90, span: 360 }];
    const lon = keyframeEased(arr, t, 'lon');
    const lat = keyframeEased(arr, t, 'lat');
    const span = keyframeEased(arr, t, 'span');
    const d = driftAt(t, span);
    const cl = lon + d.lon, ct = lat + d.lat, sp = span * d.spanK;
    return { lon, lat, span, c: proj(cl, ct), scale: camScale(cl, ct, sp) };
  }
  function wcamAt(t) {
    const s = wcamState(t);
    WCAM = { scale: s.scale, tx: W / 2 - s.scale * s.c[0], ty: centerYAt(t) - s.scale * s.c[1], lon: s.lon, lat: s.lat, span: s.span };
    return WCAM;
  }
  function wScreen(lon, lat) {
    const w = proj(lon, lat);
    return [WCAM.scale * w[0] + WCAM.tx, WCAM.scale * w[1] + WCAM.ty];
  }
  function wSetTransform() { ctx.setTransform(WCAM.scale, 0, 0, WCAM.scale, WCAM.tx, WCAM.ty); }
  function wcamVelocity(t) { // 上一帧画面中心点在当前帧的屏幕位移（像素/帧）+ 缩放速度
    const dt = 1 / FPS;
    const a = wcamState(t - dt), b = wcamState(t);
    return [b.scale * (a.c[0] - b.c[0]), b.scale * (a.c[1] - b.c[1]), (b.scale - a.scale) / a.scale];
  }

  function drawWorld(t) {
    wcamAt(t);
    // 海洋（世界视图比主图亮一档：远景时不能糊成一片黑）
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0c1428'); g.addColorStop(1, '#070c1a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.save();
    wSetTransform();
    // 经纬网
    const LAT_HI = POLAR ? 90 : 85;
    ctx.lineWidth = 1 / WCAM.scale;
    ctx.strokeStyle = 'rgba(130,165,230,0.06)';
    ctx.beginPath();
    for (let lon = -180; lon <= 180; lon += 15) {
      for (let lat = -75; lat <= LAT_HI; lat += 5) {
        const p = proj(lon, lat);
        if (lat === -75) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
    }
    for (let lat = -75; lat <= LAT_HI; lat += 15) {
      for (let lon = -180; lon <= 180; lon += 5) {
        const p = proj(lon, lat);
        if (lon === -180) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
    }
    ctx.stroke();
    // 陆地
    ctx.fillStyle = '#2a3854';
    for (const k in wpaths) ctx.fill(wpaths[k].path);
    ctx.strokeStyle = '#5f78a8'; ctx.lineWidth = 1.2 / WCAM.scale;
    for (const k in wpaths) ctx.stroke(wpaths[k].path);
    // 当前国家：阵营底色 + 国旗
    // 高亮比镜头晚 0.3s 切换，避免上一个国家的国旗在平移途中突然消失
    let cur = null;
    for (let i = 0; i < (TL.actors || []).length; i++) {
      const a = TL.actors[i];
      if (t >= a.t0 + 0.3 && t < a.t1 + 0.3) cur = a;
    }
    // 第三方视角段（TL.worldFocus）：镜头推近到位后再高亮
    const wf = TL.worldFocus;
    const focusOn = wf && t >= wf.t0 && t < wf.t1;
    const hi = cur || (focusOn ? wf : null);
    if (hi && hi.a3 && wpaths[hi.a3]) {
      const wp = wpaths[hi.a3];
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill(wp.path);
      // 国旗叠加：fc = [经度, 纬度, 高度(世界度数)]，rot 缺省让国旗的"上"指向北极
      const fc = hi.fc;
      flagOnPath(wp.path, hi.key, 0.66, {
        bbox: screenBBox(bboxOfMain(wp.polys, proj), WCAM.scale, WCAM.scale, WCAM.tx, WCAM.ty),
        scale: WCAM.scale, tx: WCAM.tx, ty: WCAM.ty,
        geoCenter: fc ? [fc[0], fc[1]] : null,
        sizeDeg: fc ? fc[2] : null,
        rot: hi.rot || (fc ? 'auto' : 0),
        fixed: !!fc
      });
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.4 / WCAM.scale;
      ctx.stroke(wp.path);
      ctx.strokeStyle = 'rgba(255,255,255,0.30)'; ctx.lineWidth = 6 / WCAM.scale;
      ctx.stroke(wp.path);
    }
    ctx.restore();
    // 城市标注（数据驱动：actor.cities / worldFocus.cities）
    const show = (hi && hi.cities) || [];
    ctx.save();
    ctx.textBaseline = 'middle';
    for (const k of show) {
      const p = PL[k]; if (!p) continue;
      const [sx, sy] = wScreen(p.x, p.y);
      if (sx < 0 || sx > W || sy < 0 || sy > H) continue;
      const isCap = p.k === 'cap';
      ctx.fillStyle = 'rgba(8,12,20,0.9)';
      ctx.beginPath(); ctx.arc(sx, sy, isCap ? 6 : 4.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = isCap ? '#ffd9a0' : '#ffffff';
      ctx.beginPath(); ctx.arc(sx, sy, isCap ? 4.6 : 3, 0, Math.PI * 2); ctx.fill();
      ctx.font = zh(isCap ? 19 : 16, isCap ? 700 : 400);
      ctx.fillStyle = 'rgba(6,9,16,0.8)';
      ctx.fillText(p.n, sx + 12, sy + 1);
      ctx.fillStyle = isCap ? '#ffe6bd' : C.text;
      ctx.fillText(p.n, sx + 11, sy);
    }
    // 电报线（可选）：TL.worldCable = { from, to, t0, t1, label }
    const cb = TL.worldCable;
    if (cb && t >= cb.t0 && t < cb.t1 && PL[cb.from] && PL[cb.to]) {
      const [mx, my] = wScreen(PL[cb.from].x, PL[cb.from].y);
      const [wx, wy] = wScreen(PL[cb.to].x, PL[cb.to].y);
      const u = clamp((t - cb.t0 - 0.6) / 1.4, 0, 1);
      ctx.strokeStyle = 'rgba(245,165,36,0.9)'; ctx.lineWidth = 2.2;
      ctx.setLineDash([10, 8]); ctx.lineDashOffset = -t * 50;
      ctx.beginPath(); ctx.moveTo(mx, my);
      ctx.lineTo(lerp(mx, wx, u), lerp(my, wy, u)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffd9a0';
      ctx.beginPath(); ctx.arc(lerp(mx, wx, u), lerp(my, wy, u), 6, 0, Math.PI * 2); ctx.fill();
      if (u >= 1) {
        ctx.strokeStyle = 'rgba(255,214,150,0.9)'; ctx.lineWidth = 2;
        const pulse = 0.5 + 0.5 * Math.sin(t * 7);
        ctx.beginPath(); ctx.arc(wx, wy, 10 + pulse * 8, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.font = zh(17, 700); ctx.fillStyle = '#ffcf7a';
      ctx.fillText(cb.label || PL[cb.from].n, mx + 12, my - 16);
    }
    ctx.restore();
  }

  // ================================================================ 各国立场大字（世界视图上）
  function drawActorText(t) {
    for (const a of TL.actors) {
      const s0 = a.t0 + 0.5;                       // 镜头落位（第 2 拍）后再出字
      const al = inWindow(t, s0, a.t1, 0.10, 0.22);
      if (al <= 0) continue;
      ctx.save();
      const k = easeOut(clamp((t - s0) / 0.3, 0, 1));
      const p = 1 + 0.12 * (1 - k);
      ctx.translate(W / 2, H / 2); ctx.scale(p, p); ctx.translate(-W / 2, -H / 2);
      ctx.globalAlpha = al;
      // 底部压暗带
      const g = ctx.createLinearGradient(0, H - 420, 0, H);
      g.addColorStop(0, 'rgba(4,6,10,0)');
      g.addColorStop(0.45, 'rgba(4,6,10,0.82)');
      g.addColorStop(1, 'rgba(4,6,10,0.92)');
      ctx.fillStyle = g; ctx.fillRect(0, H - 420, W, 420);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const cy = H - 210;
      // 国家名
      ctx.font = mono(22, 700); ctx.fillStyle = C.amber;
      ctx.fillText((a.name + ' · ' + a.en).split('').join(' '), W / 2, cy - 96);
      // 大字
      ctx.font = zh(112, 700);
      ctx.fillStyle = 'rgba(229,72,77,0.55)';
      ctx.fillText(a.big, W / 2 + 5, cy + 4 + 5);
      ctx.fillStyle = C.text;
      ctx.fillText(a.big, W / 2, cy + 4);
      // 下划线
      ctx.fillStyle = C.red;
      ctx.fillRect(W / 2 - 240 * k, cy + 78, 480 * k, 4);
      // 副标题
      ctx.globalAlpha = al * clamp((t - s0 - 0.25) / 0.25, 0, 1);
      ctx.font = zh(28, 400); ctx.fillStyle = C.sub;
      ctx.fillText(a.sub, W / 2, cy + 122);
      ctx.restore();
    }
  }

  // ================================================================ 第三方视角：逐条动态
  // 文案来自 TL.worldLines 与 TL.worldTitle / TL.worldTitleEn
  //   worldLines 每条为 [时间, 标签, 文本]（时间为绝对秒）；缺时间时按 w[0] + 2.0 + i*1.2 排
  function drawUsLines(t) {
    const w = TL.worldView[0];
    if (!w || !TL.worldLines) return;
    if (t < w[0] || t > w[1]) return;
    const tEnd = TL.worldLinesEnd != null ? TL.worldLinesEnd : w[1] - 0.9;   // 镜头开始拉走前先把字收掉
    const lines = TL.worldLines;
    ctx.save();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const x = 96, y0 = H - 260;
    lines.forEach((ln, i) => {
      const hasT = typeof ln[0] === 'number';
      const s = hasT ? ln[0] : w[0] + 2.0 + i * 1.2;   // 镜头推近到位后再逐条出
      const lab = hasT ? ln[1] : ln[0];
      const txt = hasT ? ln[2] : ln[1];
      const a = inWindow(t, s, tEnd, 0.2, 0.3);
      if (a <= 0) return;
      const k = easeOut(clamp((t - s) / 0.3, 0, 1));
      ctx.globalAlpha = a;
      const y = y0 + i * 62;
      ctx.fillStyle = C.red; ctx.fillRect(x, y - 14, 5, 28);
      ctx.font = mono(20, 700); ctx.fillStyle = C.amber;
      ctx.fillText(lab, x + 18, y);
      ctx.font = zh(30, 700); ctx.fillStyle = C.text;
      ctx.fillText(txt, x + 96 - (1 - k) * 18, y);
    });
    // 标题
    const a0 = inWindow(t, w[0] + 1.4, tEnd, 0.15, 0.3);
    ctx.globalAlpha = a0;
    ctx.font = zh(44, 700); ctx.fillStyle = C.text;
    ctx.fillText(TL.worldTitle || '', x, y0 - 78);
    ctx.font = mono(14, 400); ctx.fillStyle = C.gray;
    ctx.fillText(TL.worldTitleEn || '', x, y0 - 40);
    ctx.restore();
  }

  // ================================================================ 片头主标题
  function drawMainTitle(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.10, 0.45);
    if (a <= 0) return;
    ctx.save();
    // 压暗地图，突出标题
    ctx.globalAlpha = a * 0.62;
    ctx.fillStyle = '#04060a';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    const k = easeOut(clamp((t - c.t0) / 0.5, 0, 1));
    const p = 1 + 0.10 * (1 - k);
    ctx.translate(W / 2, H / 2); ctx.scale(p, p); ctx.translate(-W / 2, -H / 2);
    pulseGlow(t, W / 2, H / 2 - 10, 760, 'rgba(229,72,77,ALPHA)');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const fs = c.size || (W < 1600 ? 76 : 128);
    const titleY = H / 2 - 10;
    const lineY = titleY + fs * 0.62 + 16;
    // 小字 kicker
    ctx.font = mono(W < 1600 ? 14 : 20, 700); ctx.fillStyle = C.red;
    ctx.fillText(c.kicker.split('').join(' '), W / 2, titleY - fs * 0.86);
    // 主标题
    ctx.font = zh(fs, 700);
    ctx.fillStyle = 'rgba(229,72,77,0.55)';
    ctx.fillText(c.zh, W / 2 + 6, titleY + 6);
    ctx.fillStyle = C.text;
    ctx.fillText(c.zh, W / 2, titleY);
    // 下划线
    ctx.fillStyle = C.red;
    ctx.fillRect(W / 2 - 280 * k, lineY, 560 * k, 4);
    // 副标题
    ctx.globalAlpha = a * clamp((t - c.t0 - 0.5) / 0.5, 0, 1);
    ctx.font = zh(W < 1600 ? 30 : 28, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.sub, W / 2, lineY + 48);
    ctx.restore();
  }

  // ================================================================ 推演校验（当量对比条）
  function drawVerify(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.25, 0.3);
    if (a <= 0) return;
    ctx.save();
    const bw = 1020, bh = 380, cx = W / 2, cy = H / 2 - 10;
    const p = cardPunch(t, c);
    ctx.translate(cx, cy); ctx.scale(p, p); ctx.translate(-cx, -cy);
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(9,13,22,0.94)'; ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh);
    ctx.fillStyle = C.amber; ctx.fillRect(cx - bw / 2, cy - bh / 2, 6, bh);
    ctx.strokeStyle = 'rgba(245,165,36,0.30)'; ctx.lineWidth = 1;
    ctx.strokeRect(cx - bw / 2 + 0.5, cy - bh / 2 + 0.5, bw - 1, bh - 1);
    ctx.textBaseline = 'middle';
    ctx.font = zh(28, 700); ctx.fillStyle = C.amber;
    ctx.fillText(c.title, cx - bw / 2 + 40, cy - bh / 2 + 44);
    ctx.font = mono(13, 400); ctx.fillStyle = C.dim;
    ctx.fillText(c.en.split('').join(' '), cx - bw / 2 + 330, cy - bh / 2 + 46);
    const maxV = Math.max.apply(null, c.bars.map(b => b.value));
    const barX = cx - bw / 2 + 40, barW = bw - 80;
    c.bars.forEach((b, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.4 - i * 0.4) / 0.7, 0, 1));
      const by = cy - bh / 2 + 112 + i * 96;
      ctx.font = zh(20, 500); ctx.fillStyle = C.sub;
      ctx.fillText(b.label, barX, by);
      // 轨道
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fillRect(barX, by + 22, barW, 26);
      // 条
      const w = Math.max(6, barW * (b.value / maxV) * k);
      ctx.fillStyle = b.color;
      ctx.fillRect(barX, by + 22, w, 26);
      ctx.font = zh(22, 700); ctx.fillStyle = C.text;
      ctx.textAlign = 'right';
      const vtxt = b.value >= 10000
        ? (b.value / 10000).toFixed(0) + ' 亿吨'
        : b.value.toLocaleString('en-US') + b.unit;
      ctx.fillText(vtxt, barX + barW, by);
      ctx.textAlign = 'left';
    });
    ctx.globalAlpha = a * clamp((t - c.t0 - 1.2) / 0.4, 0, 1);
    ctx.font = zh(22, 500); ctx.fillStyle = '#ffd9a0';
    ctx.fillText(c.note, barX, cy + bh / 2 - 42);
    ctx.restore();
  }

  // ================================================================ 战略评估
  function drawAssess(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.25, 0.3);
    if (a <= 0) return;
    ctx.save();
    const bw = 1180, bh = 400, cx = W / 2, cy = H / 2 - 10;
    const p = cardPunch(t, c);
    ctx.translate(cx, cy); ctx.scale(p, p); ctx.translate(-cx, -cy);
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(9,13,22,0.94)'; ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh);
    ctx.fillStyle = C.red; ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, 4);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.font = zh(26, 700); ctx.fillStyle = C.sub;
    ctx.fillText(c.title + '　·　' + c.en, cx, cy - bh / 2 + 40);
    const colW = bw / 2 - 30;
    c.cols.forEach((col, i) => {
      const k = easeOut(clamp((t - c.t0 - 0.3 - i * 0.35) / 0.45, 0, 1));
      ctx.globalAlpha = a * k;
      const x0 = cx - bw / 2 + 30 + i * (colW + 30);
      const toneCol = col.tone === 'blue' ? '#6f9bff' : '#ff7a7a';
      ctx.fillStyle = toneCol; ctx.fillRect(x0, cy - bh / 2 + 76, 4, bh - 110);
      ctx.textAlign = 'left';
      ctx.font = zh(34, 700); ctx.fillStyle = C.text;
      ctx.fillText(col.head, x0 + 22, cy - bh / 2 + 104);
      ctx.font = zh(26, 700); ctx.fillStyle = toneCol;
      ctx.fillText(col.verdict, x0 + 110, cy - bh / 2 + 106);
      col.lines.forEach((ln, j) => {
        const kk = easeOut(clamp((t - c.t0 - 0.6 - i * 0.35 - j * 0.18) / 0.35, 0, 1));
        ctx.globalAlpha = a * kk;
        ctx.font = zh(21, 400); ctx.fillStyle = C.sub;
        ctx.fillText('· ' + ln, x0 + 22 - (1 - kk) * 14, cy - bh / 2 + 168 + j * 46);
      });
    });
    ctx.restore();
  }

  // ================================================================ 平行分支（如果……）
  function drawBranches(t, c) {
    const a = inWindow(t, c.t0, c.t1, 0.25, 0.3);
    if (a <= 0) return;
    const n = c.items.length;
    const seg = (c.t1 - c.t0) / n;
    ctx.save();
    // 底带
    const g = ctx.createLinearGradient(0, H / 2 - 200, 0, H / 2 + 190);
    g.addColorStop(0, 'rgba(4,6,10,0)');
    g.addColorStop(0.22, 'rgba(4,6,10,0.86)');
    g.addColorStop(0.78, 'rgba(4,6,10,0.86)');
    g.addColorStop(1, 'rgba(4,6,10,0)');
    ctx.globalAlpha = a;
    ctx.fillStyle = g;
    ctx.fillRect(0, H / 2 - 200, W, 390);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    c.items.forEach((it, i) => {
      const s = c.t0 + i * seg, e = s + seg;
      const ia = inWindow(t, s, e, 0.2, 0.25);
      if (ia <= 0) return;
      ctx.globalAlpha = ia;
      const k = easeOut(clamp((t - s) / 0.35, 0, 1));
      const cy = H / 2;
      ctx.font = mono(22, 700); ctx.fillStyle = C.amber;
      ctx.fillText('如果', W / 2, cy - 92);
      ctx.font = zh(46, 700); ctx.fillStyle = C.text;
      ctx.fillText(it.if.replace(/^如果\s*/, ''), W / 2, cy - 34 + (1 - k) * 12);
      ctx.fillStyle = C.red; ctx.fillRect(W / 2 - 110 * k, cy + 12, 220 * k, 3);
      ctx.font = zh(30, 500); ctx.fillStyle = '#ffd9a0';
      ctx.fillText('→ ' + it.then, W / 2, cy + 56);
    });
    ctx.restore();
  }

  // ================================================================ 倒计时
  // TL.fx.countdown = [[t0, t1, 模拟起点秒数?, 标题?], ...]
  //   起点秒数 >= 60 时按 mm:ss 显示模拟倒计时（把 30 分钟压进几秒的预警段）
  function drawCountdown(t) {
    const cd = TL.fx.countdown || [];
    for (let i = 0; i < cd.length; i++) {
      const t0 = cd[i][0], t1 = cd[i][1];
      if (t < t0 || t > t1) continue;
      const startSec = cd[i][2] != null ? cd[i][2] : 0;
      const label = cd[i][3] || '距第一波核打击';
      const a = inWindow(t, t0, t1, 0.2, 0.25);
      const k = (t1 - t) / Math.max(1e-6, t1 - t0);
      const remain = Math.max(0, startSec > 0 ? startSec * k : (t1 - t));
      let txt;
      if (startSec >= 60) {
        const s = Math.ceil(remain);
        txt = 'T-' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      } else {
        txt = 'T-00:00:0' + remain.toFixed(1);
      }
      ctx.save();
      ctx.globalAlpha = a;
      const pulse = 0.5 + 0.5 * Math.sin(t * 18);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = zh(18, 500); ctx.fillStyle = C.sub;
      ctx.fillText(label, W / 2, 62);
      ctx.font = mono(46, 700);
      ctx.fillStyle = `rgba(255,${90 + 60 * pulse},${90 + 40 * pulse},1)`;
      ctx.fillText(txt, W / 2, 104);
      ctx.restore();
    }
  }

  // ================================================================ 对话气泡 / 波形 / 进度条（架空推演对话体）
  const DIALOG_BADGES = {
    cn: ['#c8102e', '中'], us: ['#22409a', '美'], nl: ['#d96b1f', '荷'], eu: ['#26418f', '欧'],
    jp: ['#b81c2c', '日'], kr: ['#1c3f8f', '韩'], tw: ['#d9822b', '台'], in: ['#dd7a1f', '印'],
    vn: ['#c8102e', '越'], sa: ['#0f6b4a', '沙'], gs: ['#b98a2e', '南'], gb: ['#26336b', '英']
  };
  const SPEAKER_PLACE = { cn: 'hefei', us: 'washington', eu: 'brussels', jp: 'tokyo' };

  // 说话人所在地：优先 d.at，其次按角色名里的城市名（"布鲁塞尔能源专员" → brussels），最后按阵营默认城市
  function speakerPlaceKey(d) {
    if (d.at && PL[d.at]) return d.at;
    if (d.name) {
      for (const k in PL) if (d.name.indexOf(PL[k].n) >= 0) return k;
    }
    return SPEAKER_PLACE[d.who] || null;
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) { c.roundRect(x, y, w, h, r); return; }
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function drawDialogs(t) {
    const rem = activeRemote(t);
    for (const d of (TL.dialogs || [])) {
      if (windowHosted(rem, d)) continue; // 该句由窗格承载（本地 / 全球镜头都走窗格下方台词条）
      const a = inWindow(t, d.t0, d.t1, 0.22, 0.28);
      if (a <= 0) continue;
      const b = DIALOG_BADGES[d.who] || ['#4a5568', '·'];
      ctx.save();
      ctx.globalAlpha = a;
      const up = (1 - easeOut(clamp((t - d.t0) / 0.28, 0, 1))) * 10;
      const padL = 88, padR = 30;
      const maxW = W - 196 - padL - padR;
      // 不再硬限制字数：先放大字号，放不下自动缩字号，再放不下折两行
      let fs = 28;
      ctx.font = zh(fs, 700);
      let tw = ctx.measureText(d.text).width;
      if (tw > maxW) {
        fs = Math.max(22, Math.floor(fs * maxW / tw * 10) / 10);
        ctx.font = zh(fs, 700);
        tw = ctx.measureText(d.text).width;
      }
      let lines = [d.text];
      if (tw > maxW) {
        const mid = d.text.length / 2;
        let cut = -1;
        for (let i = 0; i < d.text.length - 1; i++) {
          if ('，。？！；：、…—'.indexOf(d.text[i]) >= 0 && Math.abs(i + 1 - mid) <= 8) { cut = i + 1; break; }
        }
        if (cut < 0) cut = Math.ceil(mid);
        lines = [d.text.slice(0, cut), d.text.slice(cut)];
        ctx.font = zh(fs, 700);
        tw = Math.max(ctx.measureText(lines[0]).width, ctx.measureText(lines[1]).width);
      }
      ctx.font = zh(13, 500);
      const nw = ctx.measureText(d.name || '').width;
      const bw = Math.min(Math.max(tw + padL + padR, nw + padL + padR + 34, 300), W - 150);
      const lh = Math.round(fs * 1.3);
      const bh = lines.length > 1 ? 86 + lh : 86;
      const cx = W / 2, by = H - 116 + up;
      const x = cx - bw / 2, y = by - bh;
      ctx.fillStyle = 'rgba(7,10,17,0.88)';
      rr(ctx, x, y, bw, bh, 12); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
      rr(ctx, x + 0.5, y + 0.5, bw - 1, bh - 1, 12); ctx.stroke();
      // 左缘阵营色条：说话人归属一眼可见
      ctx.save();
      rr(ctx, x + 0.5, y + 0.5, bw - 1, bh - 1, 12); ctx.clip();
      ctx.fillStyle = b[0];
      ctx.globalAlpha = a * 0.9;
      ctx.fillRect(x, y + 12, 3, bh - 24);
      ctx.restore();
      // 国别/地区徽章
      const bx = x + 38, byc = y + bh / 2;
      ctx.fillStyle = b[0];
      ctx.beginPath(); ctx.arc(bx, byc, 20, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(bx, byc, 20, 0, Math.PI * 2); ctx.stroke();
      ctx.font = zh(19, 700); ctx.fillStyle = '#fff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b[1], bx, byc + 1);
      // 小国旗：挂在头像右下角（文字徽章保留为主，旗做国别标识）
      const dIso = (function () { const dk = speakerPlaceKey(d); return dk && PL[dk] && PL[dk].iso; })();
      if (dIso) {
        ctx.fillStyle = 'rgba(6,10,18,0.92)';
        rr(ctx, bx + 4, byc + 2.5, 32, 22.5, 4); ctx.fill();
        drawFlagRect(ctx, dIso, bx + 6, byc + 4.5, 28, 19, 2.5, 'rgba(255,255,255,0.38)');
      }
      // 角色名 + 台词
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(13, 500); ctx.fillStyle = C.gray;
      ctx.fillText(d.name || '', x + padL, y + 23);
      ctx.font = zh(fs, 700); ctx.fillStyle = C.text;
      lines.forEach((ln, li) => ctx.fillText(ln, x + padL, y + 57 + li * lh));
      ctx.restore();
    }
  }

  // 异地说话人：取当前有效的"远程会话"（连续若干句异地台词合并显示，窗口不闪）
  function activeRemote(t) {
    const ds = TL.dialogs || [];
    if (!ds.length) return null;
    const scene = sceneAnchor();
    const isRemote = (d) => {
      const k = speakerPlaceKey(d);
      if (!k) return false;
      if (!scene) return CAM.span > 150;
      return k !== scene.key;
    };
    let idx = -1;
    for (let i = 0; i < ds.length; i++) {
      if (ds[i].t0 <= t + 0.12) idx = i; else break;
    }
    if (idx < 0) return null;
    let cur = idx;
    if (!isRemote(ds[cur])) {
      // 本句是同地说话人：若上一条异地台词刚结束，保留窗口淡出
      if (cur > 0 && isRemote(ds[cur - 1]) && t <= ds[cur - 1].t1 + 0.6) cur = cur - 1;
      else return null;
    }
    if (t > ds[cur].t1 + 0.6) return null;
    const kCur = speakerPlaceKey(ds[cur]);
    let a = cur, b = cur;
    while (a - 1 >= 0 && ds[a].t0 - ds[a - 1].t1 <= 0.85 && isRemote(ds[a - 1]) && speakerPlaceKey(ds[a - 1]) === kCur) a--;
    while (b + 1 < ds.length && ds[b + 1].t0 - ds[b].t1 <= 0.85 && isRemote(ds[b + 1]) && speakerPlaceKey(ds[b + 1]) === kCur) b++;
    const t0 = ds[a].t0, t1 = ds[b].t1;
    const alpha = inWindow(t, t0, t1, 0.3, 0.34);
    if (alpha <= 0) return null;
    const d = ds[cur];
    const k = speakerPlaceKey(d);
    if (!k || !PL[k]) return null;
    return { d, k, alpha, t0, t1, local: !!scene };
  }

  // ================================================================ 矩形国旗（窗格 / 气泡 / 对比卡）
  function drawFlagRect(c, key, x, y, w, h, r, ring) {
    const img = FLAG_IMG[key];
    if (!img) return false;
    const rad = r == null ? 3 : r;
    c.save();
    rr(c, x, y, w, h, rad); c.clip();
    const ar = (img.naturalWidth || img.width || 1.5) / (img.naturalHeight || img.height || 1);
    const ih = w / ar;
    c.drawImage(img, x, y + (h - ih) / 2, w, ih);
    c.restore();
    if (ring) {
      c.save();
      c.strokeStyle = ring; c.lineWidth = 1;
      rr(c, x + 0.5, y + 0.5, w - 1, h - 1, rad); c.stroke();
      c.restore();
    }
    return true;
  }

  // ================================================================ 异地说话人窗格
  // 槽位：右上 / 右中 / 右下 / 左上 / 左下。按国家设偏好顺序，再按当时画面空位动态挑
  // （避开 HUD、示意面板、底部对白气泡、进度条）；同一组台词内位置锁定，不横跳。
  const WIN_W = 368, WIN_H = 236, WIN_CAP = 96;
  const WIN_SLOTS = {
    RT: { x: 888, yLocal: 104, yGlobal: 104 },
    RM: { x: 888, yLocal: 200, yGlobal: 236 },
    RB: { x: 888, yLocal: 280, yGlobal: 330 },
    LT: { x: 24,  yLocal: 140, yGlobal: 140 },
    LB: { x: 24,  yLocal: 300, yGlobal: 330 }
  };
  // 本地镜头：避开示意面板（左侧）与底部气泡；全球镜头：四国轮换（中→右下 / 沙特→左上 / 欧盟→右中 / 美国→右上）
  const WIN_PREFS = {
    cn: ['RT', 'RM', 'LB'], eu: ['RM', 'LT', 'RT', 'LB'], us: ['RB', 'RM', 'RT'],
    jp: ['LT', 'RT', 'RM'], in: ['LT', 'LB', 'RM', 'RT'], sa: ['LT', 'RM', 'LB', 'RT'],
    ae: ['LB', 'LT', 'RM', 'RT'], ke: ['RB', 'LB', 'RM', 'RT']
  };
  const WIN_PREFS_G = {
    cn: ['LB', 'RB', 'RM', 'RT'], eu: ['RM', 'RT', 'LB'], us: ['RT', 'RB', 'RM'],
    jp: ['LT', 'RT', 'RM'], in: ['LB', 'LT', 'RM', 'RT'], sa: ['LT', 'RM', 'LB', 'RT'],
    ae: ['LB', 'LT', 'RM', 'RT'], ke: ['RB', 'LB', 'RM', 'RT']
  };
  const WIN_CACHE = {};

  // 该条对白是否由窗格承载（本地 / 全球镜头都跳过底部气泡，改走窗格下方台词条）
  function windowHosted(rem, d) {
    if (!rem) return false;
    const kd = speakerPlaceKey(d);
    if (!kd || !PL[kd]) return false;
    const sc = sceneAnchor();
    return !sc || kd !== sc.key;      // 本地镜头：异地说话人；全球镜头：所有说话人
  }
  function bubbleVisible(t) {
    const rem = activeRemote(t);
    for (const d of (TL.dialogs || [])) {
      if (t < d.t0 - 0.25 || t > d.t1 + 0.3) continue;
      if (inWindow(t, d.t0, d.t1, 0.22, 0.28) <= 0) continue;
      if (windowHosted(rem, d)) continue;
      return true;
    }
    return false;
  }
  function winBlocked(rect, t) {
    if (rect.y + rect.h > 642) return true;                        // 波形 / 进度条
    if (t > 16.2 && rect.x < 452 && rect.y < 134) return true;     // 左上 HUD
    for (const d of (TL.demos || [])) {
      if (inWindow(t, d.t0, d.t1, 0.28, 0.26) <= 0) continue;
      const b = demoBoxOf(d);
      if (rect.x < b.x + b.w + 12 && rect.x + rect.w > b.x - 12 &&
          rect.y < b.y + b.h + 12 && rect.y + rect.h > b.y - 12) return true;
      break;
    }
    if (bubbleVisible(t) && rect.y + rect.h > 468) return true;    // 底部对白气泡
    return false;
  }
  function winSlotFor(s) {
    const p = PL[s.k] || {};
    const prefs = (s.local ? WIN_PREFS : WIN_PREFS_G)[p.iso] || ['RM', 'RT', 'LT', 'RB'];
    const mode = s.local ? 'yLocal' : 'yGlobal';
    const key = s.k + '|' + s.t0.toFixed(2) + '|' + s.t1.toFixed(2) + '|' + mode;
    if (WIN_CACHE[key]) return WIN_CACHE[key];
    const reserve = s.local ? WIN_CAP : 58;
    let pick = null;
    for (const nm of prefs) {
      const sl = WIN_SLOTS[nm];
      const rect = { x: sl.x, y: sl[mode], w: WIN_W, h: WIN_H + reserve };
      let ok = true;
      for (let tt = s.t0 + 0.04; tt <= s.t1 + 0.32; tt += 0.24) {
        if (winBlocked(rect, tt)) { ok = false; break; }
      }
      if (ok) { pick = { name: nm, x: sl.x, y: sl[mode] }; break; }
    }
    if (!pick) pick = { name: 'RT', x: WIN_SLOTS.RT.x, y: WIN_SLOTS.RT[mode] };
    WIN_CACHE[key] = pick;
    return pick;
  }

  function drawSpeakerWindow(t) {
    const s = activeRemote(t);
    if (!s) return;
    const p = PL[s.k];
    const d = s.d;
    const bc = DIALOG_BADGES[d.who] || ['#4a5568', '·'];
    const fac = (TL.factions || []).find(f => f.key === p.f) || {};
    const accent = factionDotColor(p.f);
    const a = s.alpha;
    const ease = easeOut(clamp((t - s.t0) / 0.36, 0, 1));
    if (ease <= 0) return;
    const w = WIN_W, h = WIN_H;
    const sl = winSlotFor(s);
    const dirX = (sl.name === 'LT' || sl.name === 'LB') ? -1 : 1;
    const x = sl.x + (1 - ease) * 44 * dirX;
    const y = sl.y + (sl.name === 'RB' ? (1 - ease) * 26 : 0);

    // 引线：全球镜头下从地图上的国家点位连到窗格（窗格"属于谁"一眼可见）
    if (!s.local) {
      const sp = toScreen(p.wx, p.wy);
      const px = sp[0], py = sp[1];
      if (px > 10 && px < W - 10 && py > 46 && py < H - 96) {
        const rightSide = sl.x > W / 2;
        const tx = rightSide ? x + 4 : x + w - 4;
        const ty = clamp(py, y + 24, y + h - 24);
        const mx = (px + tx) / 2 + (rightSide ? 26 : -26);
        ctx.save();
        ctx.globalAlpha = a * ease * 0.5;
        ctx.strokeStyle = accent; ctx.lineWidth = 1.3;
        ctx.setLineDash([5, 5]); ctx.lineDashOffset = -t * 26;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.quadraticCurveTo(mx, py - 18, tx, ty); ctx.stroke();
        ctx.setLineDash([]); ctx.lineDashOffset = 0;
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(px, py, 3.4, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(px, py, 3.4, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }

    ctx.save();
    ctx.globalAlpha = a * ease;
    // 外框 + 阵营色发光
    ctx.save();
    ctx.shadowColor = accent; ctx.shadowBlur = 16;
    ctx.fillStyle = 'rgba(6,10,18,0.94)';
    rr(ctx, x, y, w, h, 12); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = accent; ctx.lineWidth = 1.5;
    rr(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 12); ctx.stroke();

    // 顶栏淡色底
    ctx.save();
    rr(ctx, x + 1, y + 1, w - 2, 46, 11); ctx.clip();
    ctx.globalAlpha = a * ease * 0.13;
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, w, 48);
    ctx.restore();

    // 左缘阵营色条（整高）
    ctx.save();
    ctx.globalAlpha = a * ease * 0.9;
    ctx.fillStyle = accent;
    rr(ctx, x + 1, y + 8, 3, h - 16, 1.5); ctx.fill();
    ctx.restore();

    // 小国旗 + 阵营字徽章（文字为主，旗做国别标识）
    if (p.iso) drawFlagRect(ctx, p.iso, x + 13, y + 11, 34, 23, 3, 'rgba(255,255,255,0.42)');
    const bx = x + 60, by = y + 22.5;
    ctx.fillStyle = bc[0];
    ctx.beginPath(); ctx.arc(bx, by, 11, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.arc(bx, by, 11, 0, Math.PI * 2); ctx.stroke();
    ctx.font = zh(11, 700); ctx.fillStyle = '#fff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(bc[1], bx, by + 1);

    // 地名 + 阵营
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(19, 700); ctx.fillStyle = C.text;
    ctx.fillText(p.n, x + 78, y + 29);
    const cw = ctx.measureText(p.n).width;
    if (fac.name) {
      ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
      ctx.fillText('· ' + fac.name, x + 78 + cw + 5, y + 29);
    }
    // 右上：闪烁红点 + REMOTE
    const blink = 0.45 + 0.55 * Math.abs(Math.sin(t * 3.4));
    ctx.fillStyle = 'rgba(255,90,90,' + (0.35 + 0.65 * blink).toFixed(3) + ')';
    ctx.beginPath(); ctx.arc(x + w - 64, y + 23, 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.font = mono(10, 700); ctx.fillStyle = 'rgba(226,234,246,0.72)';
    ctx.textAlign = 'left';
    ctx.fillText('REMOTE', x + w - 56, y + 27);

    // ---- 小地图窗口
    const mx = x + 10, my = y + 50, mw = w - 20, mh = 120;
    ctx.save();
    rr(ctx, mx, my, mw, mh, 7); ctx.clip();
    const og = ctx.createLinearGradient(0, my, 0, my + mh);
    og.addColorStop(0, '#081324'); og.addColorStop(1, '#040811');
    ctx.fillStyle = og; ctx.fillRect(mx, my, mw, mh);

    const mcx = mx + mw / 2, mcy = my + mh / 2;
    const sc = mw / 46;                       // 横约 46°、纵约 16°
    const breathe = 1 + 0.025 * Math.sin(t * 0.6);
    ctx.save();
    ctx.translate(mcx, mcy);
    ctx.scale(sc * breathe, sc * breathe);
    ctx.translate(-p.wx, -p.wy);
    // 经纬网
    ctx.strokeStyle = 'rgba(110,140,200,0.10)';
    ctx.lineWidth = 0.5 / sc;
    ctx.beginPath();
    for (let lon = -180; lon <= 180; lon += 5) {
      const xw = proj(lon, 0)[0];
      ctx.moveTo(xw, p.wy - 12); ctx.lineTo(xw, p.wy + 12);
    }
    for (let lat = -80; lat <= 80; lat += 5) {
      ctx.moveTo(p.wx - 30, -lat); ctx.lineTo(p.wx + 30, -lat);
    }
    ctx.stroke();
    // 陆地
    ctx.fillStyle = C.land;
    for (const c of paths.world) ctx.fill(c.path);
    ctx.strokeStyle = 'rgba(96,118,160,0.55)';
    ctx.lineWidth = 0.45 / sc;
    for (const c of paths.world) ctx.stroke(c.path);
    // 说话人所在阵营的高亮
    const fp = paths.faction[p.f];
    if (fp) {
      ctx.fillStyle = fac.fill || 'rgba(255,255,255,0.22)';
      ctx.fill(fp);
      ctx.strokeStyle = fac.edge || accent;
      ctx.lineWidth = Math.max(1.1, (fac.edgeW || 1.4) * 0.9) / sc;
      ctx.stroke(fp);
    }
    ctx.restore();

    // 中心脉冲环 + 标记点
    for (let i = 0; i < 2; i++) {
      const ph = ((t * 0.62) + i / 2) % 1;
      ctx.globalAlpha = a * ease * (1 - ph) * 0.85;
      ctx.strokeStyle = accent; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(mcx, mcy, 5 + ph * 24, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = a * ease;
    ctx.fillStyle = bc[0];
    ctx.beginPath(); ctx.arc(mcx, mcy, 4.2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(mcx, mcy, 4.2, 0, Math.PI * 2); ctx.stroke();

    // 扫描光带
    const sy = my + ((t * 0.42 + 0.3) % 1) * mh;
    const sg = ctx.createLinearGradient(0, sy - 18, 0, sy + 18);
    sg.addColorStop(0, 'rgba(140,190,255,0)');
    sg.addColorStop(0.5, 'rgba(140,190,255,0.10)');
    sg.addColorStop(1, 'rgba(140,190,255,0)');
    ctx.fillStyle = sg; ctx.fillRect(mx, sy - 18, mw, 36);

    // 城市名 + 经纬度
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(14, 700);
    ctx.fillStyle = 'rgba(0,0,0,0.8)';
    ctx.fillText(p.n, mx + 10, my + mh - 7);
    ctx.fillStyle = 'rgba(240,245,255,0.94)';
    ctx.fillText(p.n, mx + 9, my + mh - 8);
    const coord = Math.abs(p.y).toFixed(2) + '°' + (p.y >= 0 ? 'N ' : 'S ') + Math.abs(p.x).toFixed(2) + '°' + (p.x >= 0 ? 'E' : 'W');
    ctx.font = mono(9, 400); ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(190,204,226,0.78)';
    ctx.fillText(coord, mx + mw - 7, my + mh - 8);
    ctx.restore(); // clip

    // 底部：角色名 + 动态音量条
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(14, 500); ctx.fillStyle = C.sub;
    ctx.fillText(d.name || '', x + 15, y + h - 18);
    const nBars = 5, bx0 = x + w - 66, byc = y + h - 25;
    for (let i = 0; i < nBars; i++) {
      const hh = 4 + 11 * Math.abs(Math.sin(t * (7.5 + i * 0.9) + i * 1.7)) * (0.55 + 0.45 * Math.abs(Math.sin(t * 2.2 + i)));
      ctx.fillStyle = accent;
      ctx.globalAlpha = a * ease * (0.55 + 0.45 * Math.abs(Math.sin(t * 5 + i * 0.8)));
      ctx.fillRect(bx0 + i * 9, byc - hh / 2, 4.5, hh);
    }
    ctx.restore();

    // ---- 台词条：贴在窗格正下方（本地 / 全球镜头都走这里，字号放大到 23 起，最小 19）
    const capA = inWindow(t, d.t0 - 0.02, d.t1 + 0.26, 0.16, 0.22);
    if (capA > 0) {
      const maxW = w - 36;
      let fs = 23, lines = [d.text];
      ctx.font = zh(fs, 700);
      let tw = ctx.measureText(d.text).width;
      if (tw > maxW) {
        fs = Math.max(19, Math.floor(fs * maxW / tw * 10) / 10);
        ctx.font = zh(fs, 700);
        tw = ctx.measureText(d.text).width;
      }
      if (tw > maxW) {
        const mid = d.text.length / 2;
        let cut = -1;
        for (let i = 0; i < d.text.length - 1; i++) {
          if ('，。？！；：、…—'.indexOf(d.text[i]) >= 0 && Math.abs(i + 1 - mid) <= 8) { cut = i + 1; break; }
        }
        if (cut < 0) cut = Math.ceil(mid);
        lines = [d.text.slice(0, cut), d.text.slice(cut)];
        ctx.font = zh(fs, 700);
        tw = Math.max(ctx.measureText(lines[0]).width, ctx.measureText(lines[1]).width);
      }
      const cw = Math.min(w, Math.max(tw + 42, 190));
      const lh = Math.round(fs * 1.34);
      const ch = lines.length > 1 ? 22 + lh * 2 : 48;
      const cx0 = x, cy0 = y + h + 8;
      const up = (1 - easeOut(clamp((t - d.t0) / 0.2, 0, 1))) * 6;
      ctx.save();
      ctx.globalAlpha = a * capA * ease;
      // 连接窗格的小三角
      ctx.fillStyle = 'rgba(6,10,18,0.94)';
      ctx.beginPath();
      ctx.moveTo(cx0 + 22, cy0 - 2 + up); ctx.lineTo(cx0 + 34, cy0 - 2 + up); ctx.lineTo(cx0 + 28, cy0 + 6 + up);
      ctx.closePath(); ctx.fill();
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
      ctx.fillStyle = 'rgba(6,10,18,0.94)';
      rr(ctx, cx0, cy0 + up, cw, ch, 10); ctx.fill();
      ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
      rr(ctx, cx0 + 0.5, cy0 + up + 0.5, cw - 1, ch - 1, 10); ctx.stroke();
      // 左缘阵营色条
      ctx.save();
      rr(ctx, cx0 + 0.5, cy0 + up + 0.5, cw - 1, ch - 1, 10); ctx.clip();
      ctx.fillStyle = accent;
      ctx.fillRect(cx0, cy0 + up + 9, 3, ch - 18);
      ctx.restore();
      // 台词
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = zh(fs, 700); ctx.fillStyle = C.text;
      const ty0 = cy0 + up + (lines.length > 1 ? 11 + lh / 2 : ch / 2 + 1);
      for (let li = 0; li < lines.length; li++) ctx.fillText(lines[li], cx0 + 21, ty0 + li * lh);
      ctx.restore();
    }
  }

  function drawWave(t) {
    const a = clamp((t - 0.8) / 0.8, 0, 1) * 0.55;
    if (a <= 0) return;
    const X0 = 44, X1 = W - 44, n = Math.floor((X1 - X0) / 5);
    const base = H - 62;
    ctx.save();
    for (let i = 0; i < n; i++) {
      const k = i / n;
      const played = t / DUR >= k;
      const x = X0 + (i + 0.5) * (X1 - X0) / n;
      const s1 = hash(i * 2.37 + 5.1);
      const s2 = hash(i * 4.13 + Math.floor(t * 5) * 0.71);
      const amp = 1.5 + 9 * (0.45 * s1 + 0.55 * s2) * (0.55 + 0.45 * Math.abs(Math.sin(t * 1.7 + i * 0.21)));
      ctx.globalAlpha = a * (played ? 0.95 : 0.4);
      ctx.fillStyle = played ? 'rgba(255,214,150,0.95)' : 'rgba(200,210,230,0.65)';
      ctx.fillRect(x - 1, base - amp, 2, amp * 2);
    }
    ctx.restore();
  }

  function drawProgress(t) {
    const pg = TL.progress;
    if (!pg || !pg.segments) return;
    const a = clamp((t - 0.6) / 0.8, 0, 1);
    if (a <= 0) return;
    const X0 = 44, X1 = W - 44, y = H - 26;
    const u = clamp(t / DUR, 0, 1);
    const xp = X0 + (X1 - X0) * u;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X0, y + 0.5); ctx.lineTo(X1, y + 0.5); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,214,150,0.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X0, y + 0.5); ctx.lineTo(xp, y + 0.5); ctx.stroke();
    for (const s of pg.segments) {
      const sx = X0 + (X1 - X0) * clamp(s.t0 / DUR, 0, 1);
      const on = t >= s.t0, cur = t >= s.t0 && t < s.t1;
      ctx.beginPath(); ctx.arc(sx, y + 0.5, cur ? 3.6 : 2.2, 0, Math.PI * 2);
      ctx.fillStyle = on ? (cur ? '#fff' : '#ffd9a0') : 'rgba(255,255,255,0.32)';
      ctx.fill();
      if (s.label) {
        ctx.font = zh(11, cur ? 700 : 400);
        ctx.fillStyle = cur ? 'rgba(255,232,196,0.95)' : (on ? 'rgba(255,220,170,0.55)' : 'rgba(255,255,255,0.30)');
        ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText(s.label, sx + 7, y - 5);
      }
    }
    ctx.restore();
  }

  // ================================================================ 示意层 L1：装置 / 机理演示（demos）
  // 台词点到「物件」时把东西演出来：磁体 / 钨瓦 / 破裂 / 烧穿 / 换壁（tokamak）、氚罐（tritium）、Q 曲线并网（qcurve）
  // 与地图 / 对白 / 卡片 / 音轨共用同一条时间轴；面板固定在屏幕左侧，右下留出对白与进度条。
  const DEMO_BOX = { x: 56, y: 110, w: 600, h: 400 };

  function demoBoxOf(d) {
    return {
      x: d.x != null ? d.x : DEMO_BOX.x,
      y: d.y != null ? d.y : DEMO_BOX.y,
      w: d.w != null ? d.w : DEMO_BOX.w,
      h: d.h != null ? d.h : DEMO_BOX.h
    };
  }

  // 面板外框 + 表头。调用方需自行 ctx.save() / globalAlpha=a / translate（入场滑动与震动）
  function demoFrame(t, b, a, header, right, accent) {
    const x = b.x, y = b.y, w = b.w, h = b.h;
    const acc = accent || '#f5a524';
    // 背板
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = 'rgba(6,10,18,0.935)';
    rr(ctx, x, y, w, h, 14); ctx.fill();
    ctx.restore();
    // 顶光 + 细网格
    ctx.save();
    rr(ctx, x + 1, y + 1, w - 2, h - 2, 13); ctx.clip();
    const hg = ctx.createLinearGradient(0, y, 0, y + 180);
    hg.addColorStop(0, 'rgba(44,68,108,0.36)'); hg.addColorStop(1, 'rgba(44,68,108,0)');
    ctx.fillStyle = hg; ctx.fillRect(x, y, w, 180);
    ctx.strokeStyle = 'rgba(150,180,225,0.05)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = x + 26; gx < x + w; gx += 26) { ctx.moveTo(gx, y + 46); ctx.lineTo(gx, y + h); }
    for (let gy = y + 46; gy < y + h; gy += 26) { ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); }
    ctx.stroke();
    ctx.restore();
    // 边框
    ctx.strokeStyle = 'rgba(170,192,224,0.22)'; ctx.lineWidth = 1;
    rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 14); ctx.stroke();
    // 四角括号
    ctx.strokeStyle = acc; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    const BL = 15;
    const corners = [[x + 5, y + 5, 1, 1], [x + w - 5, y + 5, -1, 1], [x + 5, y + h - 5, 1, -1], [x + w - 5, y + h - 5, -1, -1]];
    for (let i = 0; i < corners.length; i++) {
      const px = corners[i][0], py = corners[i][1], dx = corners[i][2], dy = corners[i][3];
      ctx.beginPath();
      ctx.moveTo(px + dx * BL, py);
      ctx.lineTo(px + dx * 9, py);
      ctx.quadraticCurveTo(px, py, px, py + dy * 9);
      ctx.lineTo(px, py + dy * BL);
      ctx.stroke();
    }
    // 表头
    const pulse = 0.4 + 0.6 * Math.abs(Math.sin(t * 3.2));
    ctx.save();
    ctx.globalAlpha = a * (0.35 + 0.55 * pulse);
    ctx.fillStyle = acc;
    ctx.beginPath(); ctx.arc(x + 26, y + 24, 4, 0, 6.284); ctx.fill();
    ctx.restore();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = zh(14, 700); ctx.fillStyle = C.text;
    ctx.fillText(header, x + 40, y + 25);
    ctx.textAlign = 'right';
    ctx.font = mono(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText(right || '', x + w - 22, y + 26);
    ctx.strokeStyle = 'rgba(170,192,224,0.13)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 14, y + 45); ctx.lineTo(x + w - 14, y + 45); ctx.stroke();
    return { x: x, y: y + 45, w: w, h: h - 45 };
  }

  // ---------------------------------------------------------------- 托卡马克：D 形剖面几何
  function dShapePath(cx, cy, flat, a, hh) {
    ctx.beginPath();
    ctx.ellipse(cx + flat, cy, a, hh, 0, -Math.PI / 2, Math.PI / 2, false);
    ctx.lineTo(cx + flat, cy - hh);
    ctx.closePath();
  }

  let TOK_TILES = null;
  function tokTileList() {
    if (TOK_TILES) return TOK_TILES;
    const list = [];
    const flat = -54, a = 130, hh = 90;
    const nArc = 30;
    for (let i = 0; i < nArc; i++) {
      const th = -Math.PI / 2 + Math.PI * (i + 0.5) / nArc;
      const px = flat + a * Math.cos(th);
      const py = hh * Math.sin(th);
      let nx = -(Math.cos(th) / a), ny = -(Math.sin(th) / hh);
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl; ny /= nl;
      list.push({ px: px, py: py, nx: nx, ny: ny, hw: 2.7, heat: 0.35 + 0.65 * clamp((py + hh) / (2 * hh), 0, 1) });
    }
    const nFlat = 12;
    for (let i = 0; i < nFlat; i++) {
      const py = -hh + 2 * hh * (i + 0.5) / nFlat;
      list.push({ px: flat, py: py, nx: 1, ny: 0, hw: 5.6, heat: 0.35 + 0.65 * clamp((py + hh) / (2 * hh), 0, 1) });
    }
    TOK_TILES = list;
    return list;
  }

  function drawTokPlasma(cx, cy, t, ga, scaleX, scaleY, offY) {
    const ccx = cx + 3, ccy = cy + (offY || 0);
    const ap = 54 * (scaleX || 1), bp = 64 * (scaleY || 1);
    ctx.save();
    ctx.globalAlpha = ga;
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(ccx, ccy, 2, ccx, ccy, 84);
    g.addColorStop(0, 'rgba(255,244,214,0.98)');
    g.addColorStop(0.26, 'rgba(255,196,104,0.90)');
    g.addColorStop(0.58, 'rgba(255,104,74,0.55)');
    g.addColorStop(1, 'rgba(150,30,96,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(ccx, ccy, ap * 1.5, bp * 1.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // 旋涡粒子
    ctx.save();
    for (let i = 0; i < 46; i++) {
      const s1 = Math.sin(i * 12.9898) * 43758.5453; const r1 = s1 - Math.floor(s1);
      const s2 = Math.sin(i * 78.233 + 3.1) * 12543.21; const r2 = s2 - Math.floor(s2);
      const ang = i * 2.399 + t * (0.5 + 0.4 * r1);
      const rr0 = 0.22 + 0.66 * r1;
      const px = ccx + Math.cos(ang) * rr0 * ap * 0.82;
      const py = ccy + Math.sin(ang) * rr0 * bp * 0.82;
      const blink = 0.35 + 0.65 * Math.abs(Math.sin(t * 3 + i));
      ctx.globalAlpha = ga * blink * 0.9;
      ctx.fillStyle = i % 5 === 0 ? 'rgba(190,230,255,0.95)' : 'rgba(255,238,190,0.9)';
      ctx.beginPath(); ctx.arc(px, py, 1.1 + r2 * 1.2, 0, 6.283); ctx.fill();
    }
    ctx.restore();
  }

  function drawHeatFlux(cx, cy, t, ga, n) {
    const ccx = cx + 3, ccy = cy;
    for (let i = 0; i < n; i++) {
      const ang = 2 * Math.PI * (i + 0.5) / n;
      const ph = ((t * 1.15) + i * 0.137) % 1;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const x0 = ccx + ca * 54 * 0.92, y0 = ccy + sa * 64 * 0.92;
      const x1 = ccx + ca * 54 * 1.72, y1 = ccy + sa * 64 * 1.52;
      const px = lerp(x0, x1, ph), py = lerp(y0, y1, ph);
      ctx.globalAlpha = ga * Math.sin(ph * Math.PI) * 0.85;
      ctx.fillStyle = 'rgba(255,176,96,0.95)';
      ctx.beginPath(); ctx.arc(px, py, 1.9, 0, 6.283); ctx.fill();
    }
  }

  // ---------------------------------------------------------------- 面板行（仪表读数）
  function demoRow(x, y, w, label, val, color, ga, k, font) {
    if (k <= 0) return y;
    ctx.save();
    ctx.globalAlpha = ga * k;
    const sx = (1 - easeOut(k)) * 10;
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText(label, x + sx, y + 14);
    ctx.font = font || mono(17, 700); ctx.fillStyle = color || C.text;
    ctx.fillText(val, x + sx, y + 40);
    ctx.strokeStyle = 'rgba(160,180,210,0.14)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, y + 52); ctx.lineTo(x + w, y + 52); ctx.stroke();
    ctx.restore();
    return y + 66;
  }

  // ================================================================ tokamak
  function drawTokamak(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    const det = m.burn != null ? clamp((t - m.burn) / 0.2, 0, 1) : 0;
    // 破裂瞬间面板震动
    let shx = 0, shy = 0;
    const kq = t - m.quench;
    if (kq >= 0 && kq < 1.1) {
      const f = 1 - kq / 1.1;
      shx = Math.sin(t * 86) * 2.6 * f;
      shy = Math.sin(t * 71 + 1) * 2.0 * f;
    }
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const header = det > 0.5 ? '第一壁 · 烧穿位置 剖面' : '真空室 · 极向剖面';
    const right = det > 0.5 ? '2028 · 合肥 · 局部放大' : '2027—2030 · 合肥';
    const cb = demoFrame(t, box, a, header, right, '#f5a524');
    ctx.save();
    ctx.translate(shx, shy);
    ctx.beginPath(); ctx.rect(cb.x + 6, cb.y + 2, cb.w - 12, cb.h - 8); ctx.clip();
    if (det < 1) { ctx.save(); ctx.globalAlpha = a * (1 - det); drawTokamakMain(t, d, cb, a * (1 - det)); ctx.restore(); }
    if (det > 0) { ctx.save(); ctx.globalAlpha = a * det; drawWallDetail(t, d, cb, a * det); ctx.restore(); }
    ctx.restore();
    ctx.restore();
  }

  function drawTokamakMain(t, d, cb, ga) {
    const m = d.marks;
    const cx = cb.x + 170, cy = cb.y + 180;

    const coilsK = clamp((t - m.coils) / 0.95, 0, 1);
    const vesselK = clamp((t - m.coils - 0.35) / 0.6, 0, 1);
    const hotK = clamp((t - m.plasma) / 0.5, 0, 1);
    const kq = t - m.quench;
    const burning = kq >= 0 && kq < 1.1;
    const qOff = kq >= 0;
    const repK = m.replace != null ? clamp((t - m.replace) / 0.85, 0, 1) : 0;
    const reignite = m.replace != null ? clamp((t - m.replace - 0.7) / 0.55, 0, 1) : 0;

    // 主视图整体放大：以剖面中心为轴的等比缩放
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1.24, 1.24);
    ctx.translate(-cx, -cy);

    // ---- 真空室
    if (vesselK > 0) {
      ctx.save();
      ctx.globalAlpha = ga * vesselK;
      ctx.fillStyle = 'rgba(14,20,32,0.9)';
      dShapePath(cx, cy, -54, 130, 90); ctx.fill();
      ctx.strokeStyle = 'rgba(180,198,222,0.6)'; ctx.lineWidth = 2.2;
      dShapePath(cx, cy, -54, 130, 90); ctx.stroke();
      ctx.restore();
    }

    // ---- 中心螺线管
    if (coilsK > 0) {
      const kSec = clamp((t - m.coils + 0.15) / 0.5, 0, 1);
      ctx.save();
      ctx.globalAlpha = ga * kSec;
      for (let i = 0; i < 13; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(232,160,44,0.55)' : 'rgba(245,192,92,0.75)';
        rr(ctx, cx - 116, cy - 66 + i * 10.5, 15, 7, 2); ctx.fill();
      }
      ctx.restore();
    }

    // ---- 环向场线圈：自上方吊入
    if (coilsK > 0) {
      const dy = -(1 - easeOut(coilsK)) * 240;
      ctx.save();
      ctx.translate(0, dy);
      ctx.globalAlpha = ga * clamp(coilsK * 3, 0, 1);
      if (coilsK < 0.985) {
        ctx.strokeStyle = 'rgba(200,215,235,0.5)'; ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx - 78, cb.y + 4); ctx.lineTo(cx - 78, cy - 110 + 2);
        ctx.stroke();
      }
      ctx.save();
      ctx.shadowColor = 'rgba(245,165,36,0.55)'; ctx.shadowBlur = 14;
      ctx.strokeStyle = 'rgba(245,170,48,0.96)'; ctx.lineWidth = 9.5; ctx.lineJoin = 'round';
      dShapePath(cx, cy, -78, 168, 110); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,232,178,0.85)'; ctx.lineWidth = 1.8;
      dShapePath(cx, cy, -78, 168, 110); ctx.stroke();
      ctx.restore();
    }

    // ---- 第一壁钨瓦（逐片铺装 → 受热 → 烧损 → 换壁）
    const tiles = tokTileList();
    const burnTile = 27; // 下半部偏外侧的一片
    if (t >= m.wall - 0.02) {
      for (let i = 0; i < tiles.length; i++) {
        const tl = tiles[i];
        const tk = clamp((t - m.wall - i * 0.022) / 0.3, 0, 1);
        if (tk <= 0) continue;
        let hot = 0;
        if (hotK > 0) hot = hotK * (0.42 + 0.58 * tl.heat);
        if (qOff) hot *= clamp(1 - kq / 0.5, 0, 1);
        if (reignite > 0) hot = Math.max(hot, reignite * (0.42 + 0.58 * tl.heat));
        const px = cx + tl.px + tl.nx * 6.4, py = cy + tl.py + tl.ny * 6.4;
        const ang = Math.atan2(tl.ny, tl.nx) - Math.PI / 2;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.globalAlpha = ga * tk;
        ctx.fillStyle = 'rgba(132,146,166,0.80)';
        rr(ctx, -tl.hw, -5.5, tl.hw * 2, 11, 1.4); ctx.fill();
        if (hot > 0.01) {
          ctx.save();
          ctx.globalAlpha = ga * tk * Math.min(1, hot) * 0.92;
          ctx.fillStyle = burning ? 'rgba(255,92,64,0.95)' : 'rgba(255,176,84,0.95)';
          ctx.shadowColor = burning ? 'rgba(255,90,60,0.95)' : 'rgba(255,150,60,0.9)';
          ctx.shadowBlur = 8;
          rr(ctx, -tl.hw, -5.5, tl.hw * 2, 11, 1.4); ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
      // 烧穿位置红点（主视图阶段）
      if (qOff) {
        const tl = tiles[burnTile];
        const jx = cx + tl.px + tl.nx * 6.4, jy = cy + tl.py + tl.ny * 6.4;
        const bl = 0.4 + 0.6 * Math.abs(Math.sin(t * 5));
        ctx.save();
        ctx.globalAlpha = ga * bl;
        ctx.fillStyle = 'rgba(255,80,60,0.95)';
        ctx.beginPath(); ctx.arc(jx, jy, 3.2, 0, 6.283); ctx.fill();
        ctx.restore();
      }
    }

    // ---- 等离子体
    let pa = 0;
    if (t >= m.plasma) pa = clamp((t - m.plasma + 0.1) / 0.55, 0, 1);
    if (qOff) pa *= clamp(1 - kq / 0.42, 0, 1);
    if (reignite > 0) pa = Math.max(pa, reignite);
    if (pa > 0.01) {
      let scx = 1, scy = 1, oy = 0;
      if (kq >= 0 && kq < 0.95) {
        const k = kq / 0.95;
        scy = 1 + 0.9 * Math.sin(k * Math.PI);
        scx = 1 - 0.45 * k;
        oy = -16 * Math.sin(k * Math.PI) + 30 * k;
      }
      drawTokPlasma(cx, cy, t, ga * pa, scx, scy, oy);
      if (hotK > 0 && pa > 0.5 && !burning) drawHeatFlux(cx, cy, t, ga * pa * hotK, 18);
    }

    // ---- 破裂冲击波
    if (kq >= 0 && kq < 1.0) {
      const k = kq / 1.0;
      ctx.save();
      ctx.globalAlpha = ga * (1 - k) * 0.75;
      ctx.strokeStyle = 'rgba(255,132,96,0.95)'; ctx.lineWidth = 3 - 2 * k;
      ctx.beginPath(); ctx.arc(cx + 3, cy, 24 + k * 180, 0, 6.283); ctx.stroke();
      ctx.restore();
    }
    ctx.restore(); // 结束主视图缩放

    // ---- 破裂白闪
    if (kq >= 0 && kq < 0.14) {
      ctx.save();
      ctx.globalAlpha = ga * (1 - kq / 0.14) * 0.55;
      ctx.fillStyle = '#ffe2c4';
      ctx.fillRect(cb.x, cb.y, cb.w, cb.h);
      ctx.restore();
    }

    // ---- 右侧仪表列
    const rx = cb.x + 344, rw = cb.w - 344 - 26;
    let ry = cb.y + 30;
    ry = demoRow(rx, ry, rw, '环向场线圈 TF', '18 组 · 已吊装', C.text, ga, clamp((t - m.coils - 0.75) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '第一壁 PFC', '全钨瓦 · 56 块', C.text, ga, clamp((t - m.wall - 1.35) / 0.3, 0, 1));
    {
      let pv = '离线', pc = C.gray;
      if (t >= m.plasma && kq < 0.1) { pv = '1 × 10⁸ °C'; pc = '#ffb46a'; }
      if (burning) { pv = '破裂'; pc = C.red; }
      if (reignite > 0.3) { pv = '1 × 10⁸ °C'; pc = '#ffb46a'; }
      ry = demoRow(rx, ry, rw, '等离子体', pv, pc, ga, clamp((t - m.plasma) / 0.3, 0, 1));
    }
    {
      let sv = '运行', sc = C.text, sk = clamp((t - m.plasma) / 0.3, 0, 1);
      if (kq >= 0 && kq < 1.0) { sv = '破裂 · 第 41 次'; sc = C.red; }
      else if (kq >= 1.0 && repK < 0.5) { sv = '壁烧穿 3 mm'; sc = C.red; sk = clamp((kq - 1.0) / 0.25, 0, 1); }
      else if (repK >= 0.5) { sv = '换壁完成'; sc = C.amber; sk = clamp((repK - 0.5) / 0.3, 0, 1); }
      demoRow(rx, ry, rw, '状态', sv, sc, ga, sk);
    }

    // ---- 右下角：年份刻度
    {
      const yx0 = rx, yx1 = rx + rw, yy = cb.y + cb.h - 26;
      ctx.save();
      ctx.globalAlpha = ga * 0.9;
      ctx.strokeStyle = 'rgba(160,180,210,0.22)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(yx0, yy); ctx.lineTo(yx1, yy); ctx.stroke();
      const yrs = [2027, 2028, 2029, 2030];
      ctx.font = mono(10, 500); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      for (let i = 0; i < yrs.length; i++) {
        const xx = yx0 + (yx1 - yx0) * i / (yrs.length - 1);
        ctx.fillStyle = 'rgba(160,180,210,0.4)';
        ctx.fillRect(xx - 0.5, yy - 4, 1, 8);
        ctx.fillStyle = C.gray;
        ctx.fillText(String(yrs[i]), xx, yy + 18);
      }
      const prog = clamp((t - d.t0) / (d.t1 - d.t0), 0, 1);
      const mx = yx0 + (yx1 - yx0) * prog;
      ctx.fillStyle = '#f5a524';
      ctx.beginPath(); ctx.arc(mx, yy, 3.4, 0, 6.283); ctx.fill();
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------- 第一壁烧穿剖面
  function drawWallDetail(t, d, cb, ga) {
    const m = d.marks;
    const burnK = clamp((t - m.burn) / 0.75, 0, 1);
    const repK = m.replace != null ? clamp((t - m.replace) / 0.8, 0, 1) : 0;
    const outK = m.replace != null ? clamp((t - m.replace) / 0.42, 0, 1) : 0;
    const inK = m.replace != null ? clamp((t - m.replace - 0.28) / 0.46, 0, 1) : 0;

    const bx = cb.x + 30, bw = 272;
    const topY = cb.y + 96;
    const W_T = 62, CU_T = 26, ST_T = 56;
    const botY = topY + W_T + CU_T + ST_T;
    const MM = 13;                       // 1mm = 13px
    const craterD = 39;                  // 3 mm
    const tileW = 89, tileGap = 2.5;     // 3 块瓦，中块被烧穿

    // 层底
    ctx.save();
    ctx.globalAlpha = ga;
    // 钢基体
    ctx.fillStyle = 'rgba(52,64,82,0.95)';
    ctx.fillRect(bx, topY + W_T + CU_T, bw, ST_T);
    // 铜合金
    ctx.fillStyle = 'rgba(168,104,62,0.92)';
    ctx.fillRect(bx, topY + W_T, bw, CU_T);
    // 钨
    ctx.fillStyle = 'rgba(120,134,152,0.95)';
    ctx.fillRect(bx, topY, bw, W_T);
    // 分层线
    ctx.strokeStyle = 'rgba(228,238,250,0.28)'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx, topY + W_T); ctx.lineTo(bx + bw, topY + W_T);
    ctx.moveTo(bx, topY + W_T + CU_T); ctx.lineTo(bx + bw, topY + W_T + CU_T);
    ctx.moveTo(bx, topY); ctx.lineTo(bx + bw, topY);
    ctx.stroke();
    // 层名
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = zh(10, 500); ctx.fillStyle = 'rgba(255,236,214,0.8)';
    ctx.fillText('铜合金 CuCrZr', bx + 8, topY + W_T + CU_T / 2);
    ctx.fillText('钢 316L', bx + 8, topY + W_T + CU_T + ST_T / 2);
    ctx.restore();

    // 热流箭头（打向表面）
    if (burnK < 1) {
      ctx.save();
      for (let i = 0; i < 6; i++) {
        const ax = bx + 78 + i * 30;
        const ph = ((t * 1.3) + i * 0.16) % 1;
        const yy = topY - 34 + ph * 26;
        ctx.globalAlpha = ga * (0.25 + 0.6 * Math.sin(ph * Math.PI));
        ctx.strokeStyle = 'rgba(255,170,96,0.9)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(ax, yy); ctx.lineTo(ax, yy + 12); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax - 4, yy + 7); ctx.lineTo(ax, yy + 13); ctx.lineTo(ax + 4, yy + 7); ctx.stroke();
      }
      ctx.restore();
    }

    // 瓦块（3 块 + 缝）
    ctx.save();
    ctx.globalAlpha = ga;
    for (let i = 0; i < 3; i++) {
      const tx = bx + i * (tileW + tileGap);
      // 钨瓦面（带一点金属高光）
      if (i !== 1) {
        const gg = ctx.createLinearGradient(0, topY, 0, topY + W_T);
        gg.addColorStop(0, 'rgba(164,178,196,0.95)'); gg.addColorStop(1, 'rgba(104,118,136,0.95)');
        ctx.fillStyle = gg;
        ctx.fillRect(tx, topY, tileW, W_T);
      } else {
        // 中间这块：可被换掉
        if (outK <= 0) {
          const gg = ctx.createLinearGradient(0, topY, 0, topY + W_T);
          gg.addColorStop(0, 'rgba(164,178,196,0.95)'); gg.addColorStop(1, 'rgba(104,118,136,0.95)');
          ctx.fillStyle = gg;
          ctx.fillRect(tx, topY, tileW, W_T);
        } else {
          // 旧瓦移出
          if (outK < 1) {
            ctx.save();
            ctx.globalAlpha = ga * (1 - outK);
            ctx.translate(outK * 90, -outK * 120);
            ctx.rotate(outK * 0.45);
            ctx.fillStyle = 'rgba(150,162,178,0.95)';
            ctx.fillRect(tx, topY, tileW, W_T);
            ctx.restore();
          }
          // 新瓦滑入
          if (inK > 0) {
            ctx.save();
            ctx.globalAlpha = ga * inK;
            ctx.translate((1 - inK) * -160, (1 - inK) * -110);
            ctx.rotate((1 - inK) * -0.35);
            const gg2 = ctx.createLinearGradient(0, topY, 0, topY + W_T);
            gg2.addColorStop(0, 'rgba(190,204,222,0.98)'); gg2.addColorStop(1, 'rgba(120,134,152,0.98)');
            ctx.fillStyle = gg2;
            ctx.fillRect(tx, topY, tileW, W_T);
            ctx.strokeStyle = 'rgba(255,214,140,0.85)'; ctx.lineWidth = 1.6;
            ctx.strokeRect(tx + 0.8, topY + 0.8, tileW - 1.6, W_T - 1.6);
            ctx.restore();
          }
        }
      }
    }
    // 缝隙
    ctx.fillStyle = 'rgba(6,10,18,0.9)';
    for (let i = 1; i < 3; i++) {
      ctx.fillRect(bx + i * (tileW + tileGap) - tileGap, topY, tileGap, W_T + CU_T + ST_T);
    }
    // 钨层标签（压在瓦面之上）
    ctx.font = zh(10, 700); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(16,22,32,0.88)';
    ctx.fillText('钨 W · 装甲', bx + 8, topY + 20);
    ctx.restore();

    // 熔坑
    const depthNow = craterD * burnK * (m.replace != null ? 1 - inK : 1);
    if (depthNow > 0.5) {
      const ccx = bx + tileW + tileGap + tileW / 2;
      const hw = 16, d = Math.min(depthNow, craterD);
      ctx.save();
      ctx.globalAlpha = ga;
      ctx.beginPath();
      ctx.moveTo(ccx - hw, topY - 0.5);
      ctx.quadraticCurveTo(ccx - hw * 0.55, topY + d * 0.75, ccx - hw * 0.34, topY + d);
      ctx.quadraticCurveTo(ccx, topY + d + 7, ccx + hw * 0.34, topY + d);
      ctx.quadraticCurveTo(ccx + hw * 0.55, topY + d * 0.75, ccx + hw, topY - 0.5);
      ctx.closePath();
      ctx.fillStyle = 'rgba(12,8,10,0.96)'; ctx.fill();
      ctx.shadowColor = 'rgba(255,120,60,0.9)'; ctx.shadowBlur = 12;
      ctx.strokeStyle = 'rgba(255,150,84,0.92)'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.shadowBlur = 0;
      // 坑底余热
      const hg = ctx.createRadialGradient(ccx, topY + d + 2, 1, ccx, topY + d + 2, 18);
      hg.addColorStop(0, 'rgba(255,180,110,0.75)'); hg.addColorStop(1, 'rgba(255,120,60,0)');
      ctx.fillStyle = hg;
      ctx.beginPath(); ctx.arc(ccx, topY + d + 2, 18, 0, 6.283); ctx.fill();
      // 飞溅火星
      for (let i = 0; i < 8; i++) {
        const ph = ((t * 1.6) + i * 0.24) % 1;
        const a2 = -Math.PI / 2 + (i - 3.5) * 0.22;
        const r0 = 8 + ph * 34;
        ctx.globalAlpha = ga * (1 - ph) * 0.9;
        ctx.fillStyle = 'rgba(255,190,120,0.95)';
        ctx.beginPath(); ctx.arc(ccx + Math.cos(a2) * r0, topY + d * 0.4 + Math.sin(a2) * r0, 1.4, 0, 6.283); ctx.fill();
      }
      ctx.restore();

      // 尺寸标注
      if (burnK > 0.55 && (m.replace == null || inK < 0.2)) {
        ctx.save();
        ctx.globalAlpha = ga * clamp((burnK - 0.55) / 0.3, 0, 1);
        const dx = bx + bw + 26;
        const y0 = topY, y1 = topY + d;
        ctx.strokeStyle = 'rgba(255,196,120,0.9)'; ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(bx + bw, y0); ctx.lineTo(dx + 8, y0);
        ctx.moveTo(bx + bw, y1); ctx.lineTo(dx + 8, y1);
        ctx.moveTo(dx, y0); ctx.lineTo(dx, y1);
        ctx.stroke();
        ctx.beginPath(); ctx.moveTo(dx - 4, y0 + 6); ctx.lineTo(dx, y0); ctx.lineTo(dx + 4, y0 + 6); ctx.moveTo(dx - 4, y1 - 6); ctx.lineTo(dx, y1); ctx.lineTo(dx + 4, y1 - 6); ctx.stroke();
        ctx.font = mono(13, 700); ctx.fillStyle = '#ffc478'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText((3 * burnK).toFixed(1) + ' mm', dx + 8, (y0 + y1) / 2);
        ctx.restore();
      }
    }

    // 块名
    ctx.save();
    ctx.globalAlpha = ga;
    ctx.font = mono(10, 500); ctx.fillStyle = C.gray; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('TUNGSTEN ARMOR / 3 TILES', bx, topY - 52);
    ctx.restore();

    // 右侧：判定 + 处理
    const rx = cb.x + 398, rw = cb.w - 398 - 26;
    let ry = cb.y + 34;
    ry = demoRow(rx, ry, rw, '损伤深度', (3 * burnK).toFixed(1) + ' mm', '#ff8a6a', ga, clamp((t - m.burn - 0.1) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '判定', '第一壁烧穿', C.red, ga, clamp((t - m.burn - 0.6) / 0.3, 0, 1));
    {
      let gv = '—', gc = C.gray, gk = clamp(repK / 0.4, 0, 1);
      if (repK > 0.5) { gv = '换壁 · 第 42 次'; gc = C.amber; }
      ry = demoRow(rx, ry, rw, '处理', gv, gc, ga, gk);
    }
    {
      let nv = '已停堆', nc = C.red;
      if (repK > 0.6) { nv = '待重启'; nc = C.amber; }
      demoRow(rx, ry, rw, '堆态', nv, nc, ga, clamp((t - m.burn - 0.2) / 0.3, 0, 1));
    }
  }

  // ================================================================ tritium
  function drawTritium(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, d.header || '氚燃料 · 库存', d.right || '2029 · 合肥 · 许可 110 g', '#45b6cc');

    const tx = cb.x + 78, ty = cb.y + 60, tw = 108, th = 216;
    const kd = clamp((t - m.drain) / 1.5, 0, 1);
    const frac = 0.6 - 0.555 * easeInOut(kd);
    const grams = 110 * frac / 0.6;
    const low = grams < 16;

    // 玻璃罐
    ctx.save();
    ctx.globalAlpha = a;
    rr(ctx, tx, ty, tw, th, 16);
    ctx.fillStyle = 'rgba(8,20,30,0.85)'; ctx.fill();
    ctx.strokeStyle = low ? 'rgba(255,120,90,0.75)' : 'rgba(170,210,230,0.5)';
    ctx.lineWidth = 1.8; ctx.stroke();
    ctx.restore();

    // 液面
    const surf = ty + th * (1 - frac);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.rect(tx + 4, ty + 4, tw - 8, th - 8);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(tx + 2, surf);
    for (let i = 0; i <= 24; i++) {
      const xx = tx + 2 + (tw - 4) * i / 24;
      const yy = surf + Math.sin(i * 0.7 + t * 3.4) * 2.2;
      ctx.lineTo(xx, yy);
    }
    ctx.lineTo(tx + tw - 2, ty + th);
    ctx.lineTo(tx + 2, ty + th);
    ctx.closePath();
    const lg = ctx.createLinearGradient(0, surf, 0, ty + th);
    lg.addColorStop(0, 'rgba(120,226,244,0.88)'); lg.addColorStop(1, 'rgba(26,104,140,0.88)');
    ctx.fillStyle = lg; ctx.fill();
    ctx.restore();

    // 刻度
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const tick = [0.6, 0.3, 0.02];
    const tl = ['110', '55', '0'];
    for (let i = 0; i < tick.length; i++) {
      const yy = ty + th * (1 - tick[i]);
      ctx.strokeStyle = 'rgba(190,214,232,0.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(tx + tw, yy); ctx.lineTo(tx + tw + 7, yy); ctx.stroke();
      ctx.font = mono(10, 500); ctx.fillStyle = C.gray;
      ctx.fillText(tl[i], tx + tw + 11, yy);
    }
    ctx.font = mono(10, 500); ctx.fillStyle = C.gray;
    ctx.fillText('g', tx + tw + 11, ty + 14);
    ctx.restore();

    // 罐内符号
    ctx.save();
    ctx.globalAlpha = a * 0.55;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = mono(34, 700); ctx.fillStyle = 'rgba(160,226,238,0.6)';
    ctx.fillText('³H', tx + tw / 2, ty + 44);
    ctx.font = zh(13, 500); ctx.fillStyle = 'rgba(200,240,248,0.75)';
    ctx.fillText('氚', tx + tw / 2, ty + 74);
    ctx.restore();

    // 读数
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('剩余库存', tx, ty + th + 24);
    ctx.font = mono(30, 700);
    ctx.fillStyle = low ? '#ff8a6a' : '#8fe3f2';
    ctx.fillText(grams.toFixed(0) + ' g', tx, ty + th + 60);
    if (low) {
      const bl = 0.35 + 0.65 * Math.abs(Math.sin(t * 4.5));
      ctx.globalAlpha = a * bl;
      ctx.fillStyle = '#ff5a4a';
      rr(ctx, tx + 96, ty + th + 38, 50, 22, 5); ctx.fill();
      ctx.globalAlpha = a;
      ctx.font = mono(11, 700); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('LOW', tx + 121, ty + th + 50);
    }
    ctx.restore();

    // 右列：世界对比
    const rx = cb.x + 274, rw = cb.w - 274 - 26;
    // 状态行
    ctx.save();
    ctx.globalAlpha = a * clamp((t - m.drain) / 0.35, 0, 1);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('堆态', rx, cb.y + 44);
    ctx.font = zh(17, 700); ctx.fillStyle = low ? C.red : C.amber;
    const stTxt = kd <= 0.001 ? '满载 · 待点火' : (low ? '燃料告急 · 待停堆' : (d.budget ? '只够烧 3 个月' : '液位下降中'));
    ctx.fillText(stTxt, rx, cb.y + 70);
    ctx.strokeStyle = 'rgba(160,180,210,0.14)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(rx, cb.y + 84); ctx.lineTo(rx + rw, cb.y + 84); ctx.stroke();
    ctx.restore();

    // 全球对比（m.world 之后出现）
    const kw = m.world != null ? clamp((t - m.world) / 0.5, 0, 1) : 0;
    if (d.budget && kw <= 0) {
      // 预算模式：三个月烧完的刻度条
      const by = cb.y + 132;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(12, 500); ctx.fillStyle = C.sub;
      ctx.fillText('燃料预算 · 三个月', rx, by - 14);
      const gx0 = rx, gx1 = rx + rw - 18, gy = by + 12, gw = gx1 - gx0;
      ctx.fillStyle = 'rgba(255,255,255,0.075)';
      rr(ctx, gx0, gy, gw, 10, 5); ctx.fill();
      const mo = 3 * easeInOut(kd);
      const frac2 = Math.min(1, mo / 3);
      ctx.fillStyle = low ? '#ff8a6a' : '#8fe3f2';
      rr(ctx, gx0, gy, Math.max(3, gw * frac2), 10, 5); ctx.fill();
      for (let i = 0; i <= 3; i++) {
        const xx = gx0 + gw * i / 3;
        ctx.strokeStyle = 'rgba(190,214,232,0.35)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(xx, gy - 4); ctx.lineTo(xx, gy + 14); ctx.stroke();
        ctx.font = mono(10, 500); ctx.fillStyle = C.gray; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(i === 3 ? '3 月' : String(i), xx, gy + 17);
      }
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(gx0 + gw * frac2, gy + 5, 4.2, 0, 6.283); ctx.fill();
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(12, 500); ctx.fillStyle = low ? '#ff9c90' : C.gray;
      ctx.fillText(low ? '三个月见底 · 撑不到下一次换料' : '只够烧三个月 · 从 110 g 烧到见底', rx, by + 88);
      ctx.restore();
    }
    if (kw > 0) {
      const by = cb.y + 132;
      ctx.save();
      ctx.globalAlpha = a * kw;
      const sx = (1 - easeOut(kw)) * 14;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(12, 500); ctx.fillStyle = C.sub;
      ctx.fillText('全球民用氚 · 数十公斤（估算）', rx + sx, by - 16);
      // 大条
      const bw2 = rw - 66;
      ctx.fillStyle = 'rgba(255,255,255,0.075)';
      rr(ctx, rx + sx, by, bw2, 20, 4); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1;
      rr(ctx, rx + sx + 0.5, by + 0.5, bw2 - 1, 19, 4); ctx.stroke();
      ctx.font = mono(11, 700); ctx.fillStyle = C.gray; ctx.textBaseline = 'middle';
      ctx.fillText('数十公斤', rx + bw2 + 10, by + 10);
      // 中国的 110 g 一小条
      const sl = Math.max(2.5, bw2 * 0.0044);
      const bl = 0.55 + 0.45 * Math.abs(Math.sin(t * 3.6));
      ctx.save();
      ctx.globalAlpha = a * kw * bl;
      ctx.fillStyle = '#ffc061';
      ctx.shadowColor = 'rgba(255,180,90,0.9)'; ctx.shadowBlur = 9;
      ctx.fillRect(rx + sx, by - 2, sl + 1.5, 24);
      ctx.restore();
      // 引线 + 放大说明
      ctx.save();
      ctx.globalAlpha = a * kw;
      ctx.strokeStyle = 'rgba(255,190,110,0.75)'; ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(rx + sl + 1, by + 25);
      ctx.lineTo(rx + sl + 1, by + 44);
      ctx.lineTo(rx + 44, by + 44);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,196,120,0.14)';
      rr(ctx, rx, by + 44, 132, 30, 6); ctx.fill();
      ctx.strokeStyle = 'rgba(255,190,110,0.55)';
      rr(ctx, rx + 0.5, by + 44.5, 131, 29, 6); ctx.stroke();
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.font = mono(14, 700); ctx.fillStyle = '#ffd08a';
      ctx.fillText('110 g', rx + 12, by + 60);
      ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
      ctx.fillText('≈ 0.4%', rx + 64, by + 60);
      ctx.restore();
      // 说明
      ctx.globalAlpha = a * kw;
      ctx.font = zh(12, 500); ctx.fillStyle = C.gray; ctx.textBaseline = 'alphabetic';
      ctx.fillText('氚，没有矿 · 只能从重水堆里一点点攒', rx + sx, by + 104);
      ctx.restore();
    }
    ctx.restore();
  }

  // ================================================================ qcurve
  function drawQCurve(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '等离子体 · 能量增益 Q', '2030 · 合肥', '#f5a524');

    const px0 = cb.x + 62, px1 = cb.x + 372;
    const py0 = cb.y + cb.h - 52;
    const py1 = cb.y + 38;
    const QMAX = 1.6;
    const qy = function (q) { return py0 + (py1 - py0) * (q / QMAX); };
    const yr = function (y) { return px0 + (px1 - px0) * ((y - 2026.8) / (2030.05 - 2026.8)); };

    // 网格
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let i = 0; i <= 3; i++) {
      const q = i * 0.5;
      const yy = qy(q);
      ctx.strokeStyle = q === 1 ? 'rgba(245,165,36,0.55)' : 'rgba(160,180,210,0.14)';
      ctx.lineWidth = 1;
      if (q === 1) ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(px0, yy); ctx.lineTo(px1, yy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = mono(10, 500);
      ctx.fillStyle = q === 1 ? 'rgba(255,196,110,0.95)' : C.gray;
      ctx.fillText(q.toFixed(1), px0 - 8, yy);
    }
    // 轴
    ctx.strokeStyle = 'rgba(170,190,220,0.35)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(px0, py1 - 10); ctx.lineTo(px0, py0); ctx.lineTo(px1 + 6, py0); ctx.stroke();
    // 年份
    ctx.font = mono(10, 500); ctx.fillStyle = C.gray; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let y = 2027; y <= 2030; y++) {
      const xx = yr(y);
      ctx.strokeStyle = 'rgba(160,180,210,0.3)'; ctx.beginPath(); ctx.moveTo(xx, py0); ctx.lineTo(xx, py0 + 5); ctx.stroke();
      ctx.fillText(String(y), xx, py0 + 10);
    }
    // Q=1 标注
    ctx.textAlign = 'left'; ctx.font = zh(10, 500); ctx.fillStyle = 'rgba(255,196,110,0.95)';
    ctx.fillText('Q = 1 · 收支平衡', px0 + 8, qy(1) - 12);
    ctx.restore();

    // 曲线
    const pts = [[2026.85, 0.04], [2027.35, 0.10], [2027.95, 0.18], [2028.5, 0.29], [2029.05, 0.42], [2029.5, 0.58], [2029.78, 0.82], [2030.0, 1.30]];
    const samples = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let j = 0; j < 24; j++) {
        const u = j / 24;
        const u2 = u * u, u3 = u2 * u;
        const yv = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3);
        const qv = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3);
        samples.push([yv, Math.max(0, qv)]);
      }
    }
    samples.push([2030.0, 1.30]);
    const k = clamp((t - m.rise) / 2.3, 0, 1);
    const head = Math.max(0, Math.round(k * (samples.length - 1)));
    ctx.save();
    ctx.globalAlpha = a;
    if (k > 0.001) {
      ctx.beginPath();
      for (let i = 0; i <= head; i++) {
        const xx = yr(samples[i][0]), yy = qy(samples[i][1]);
        if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
      }
      ctx.strokeStyle = '#ffb454'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(255,170,70,0.75)'; ctx.shadowBlur = 10; ctx.stroke();
      ctx.shadowBlur = 0;
      // 头部圆点
      const hx = yr(samples[head][0]), hy = qy(samples[head][1]);
      const pulse = 0.5 + 0.5 * Math.abs(Math.sin(t * 5));
      ctx.fillStyle = 'rgba(255,196,120,0.35)';
      ctx.beginPath(); ctx.arc(hx, hy, 8 + 8 * pulse, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#fff3dc';
      ctx.beginPath(); ctx.arc(hx, hy, 4.4, 0, 6.283); ctx.fill();
      // 数值标签
      ctx.font = mono(12, 700); ctx.fillStyle = '#ffd08a'; ctx.textBaseline = 'middle';
      const nearRight = hx > px1 - 74;
      ctx.textAlign = nearRight ? 'right' : 'left';
      ctx.fillText('Q ' + samples[head][1].toFixed(2), hx + (nearRight ? -10 : 12), hy - 14);
    }
    ctx.restore();

    // 右侧读数
    const rx = cb.x + 414, rw = cb.w - 414 - 26;
    const qNow = k > 0.001 ? samples[head][1] : 0;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('能量增益 Q', rx, cb.y + 40);
    ctx.font = mono(46, 700);
    ctx.fillStyle = qNow >= 1 ? '#ffc061' : C.text;
    ctx.fillText(qNow.toFixed(2), rx, cb.y + 94);
    ctx.strokeStyle = 'rgba(160,180,210,0.14)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(rx, cb.y + 110); ctx.lineTo(rx + rw, cb.y + 110); ctx.stroke();
    ctx.restore();

    // 并网开关
    const kg = clamp((t - m.grid) / 0.4, 0, 1);
    if (kg > 0) {
      const sy = cb.y + 148;
      ctx.save();
      ctx.globalAlpha = a * kg;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
      ctx.fillText('并网', rx, sy - 10);
      // 开关胶囊
      const on = easeOut(kg);
      ctx.fillStyle = on > 0.5 ? 'rgba(245,165,36,0.28)' : 'rgba(255,255,255,0.1)';
      rr(ctx, rx, sy, 54, 26, 13); ctx.fill();
      ctx.strokeStyle = on > 0.5 ? 'rgba(255,190,110,0.9)' : 'rgba(190,204,222,0.4)'; ctx.lineWidth = 1.4;
      rr(ctx, rx + 0.7, sy + 0.7, 52.6, 24.6, 12.3); ctx.stroke();
      ctx.fillStyle = on > 0.5 ? '#ffc061' : 'rgba(200,212,228,0.8)';
      ctx.beginPath(); ctx.arc(rx + 13 + on * 28, sy + 13, 8.6, 0, 6.283); ctx.fill();
      // 文字
      ctx.font = zh(15, 700); ctx.fillStyle = on > 0.5 ? '#ffd08a' : C.gray;
      ctx.fillText(on > 0.5 ? '第一度电' : '待并网', rx + 62, sy + 19);
      if (on > 0.5) {
        const bl = 0.45 + 0.55 * Math.abs(Math.sin(t * 4.2));
        ctx.globalAlpha = a * kg * bl;
        ctx.fillStyle = '#ffb454';
        ctx.beginPath(); ctx.arc(rx + 62 + 66, sy + 13, 4, 0, 6.283); ctx.fill();
      }
      ctx.restore();
    }
    // 说明
    ctx.save();
    ctx.globalAlpha = a * 0.9;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('Q > 1 · 才有净能量输出', rx, cb.y + 216);
    ctx.restore();
    ctx.restore();
  }

  // ================================================================ S2 示意：18 米环（尺寸 + 重量 + 内部等离子体）
  function drawRing(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '真空室 · 尺寸与重量', '2026 · 合肥', '#f5a524');
    const cx = cb.x + 176, cy = cb.y + 182;
    const build = clamp((t - m.build) / 0.85, 0, 1);
    const sunK = clamp((t - m.sun) / 0.75, 0, 1);
    const bE = easeOut(build);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1.1, 1.1);
    ctx.translate(-cx, -cy);

    // 外层线圈轮廓（先画，作为背景光环）
    ctx.save();
    ctx.globalAlpha = a * bE * 0.9;
    ctx.strokeStyle = 'rgba(245,170,48,0.9)'; ctx.lineWidth = 8; ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(245,165,36,0.55)'; ctx.shadowBlur = 16;
    dShapePath(cx, cy, -78, 168, 110); ctx.stroke();
    ctx.restore();

    // 真空室
    ctx.save();
    ctx.globalAlpha = a * bE;
    ctx.fillStyle = 'rgba(12,18,30,0.92)';
    dShapePath(cx, cy, -54, 130, 90); ctx.fill();
    ctx.strokeStyle = 'rgba(184,202,226,0.75)'; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
    dShapePath(cx, cy, -54, 130, 90); ctx.stroke();
    ctx.restore();

    // 内部等离子体
    if (sunK > 0) {
      drawTokPlasma(cx, cy, t, a * sunK, 1, 1, 0);
    }

    // 直径标注（18 m）
    ctx.save();
    ctx.globalAlpha = a * bE;
    const dx = cx - 76, y0 = cy - 90, y1 = cy + 90;
    ctx.strokeStyle = 'rgba(255,214,150,0.85)'; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(dx, y0); ctx.lineTo(dx, y1);
    ctx.moveTo(dx - 5, y0); ctx.lineTo(dx + 5, y0);
    ctx.moveTo(dx - 5, y1); ctx.lineTo(dx + 5, y1);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dx - 4, y0 + 8); ctx.lineTo(dx, y0); ctx.lineTo(dx + 4, y0 + 8);
    ctx.moveTo(dx - 4, y1 - 8); ctx.lineTo(dx, y1); ctx.lineTo(dx + 4, y1 - 8);
    ctx.stroke();
    ctx.font = mono(13, 700); ctx.fillStyle = '#ffd08a'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText('18 m', dx - 9, cy - 4);
    ctx.font = zh(10, 500); ctx.fillStyle = C.gray;
    ctx.fillText('直径', dx - 9, cy + 12);
    ctx.restore();

    ctx.restore(); // 缩放

    // 右侧读数
    const rx = cb.x + 344, rw = cb.w - 344 - 26;
    let ry = cb.y + 30;
    ry = demoRow(rx, ry, rw, '主机直径', '18 m', C.text, a, clamp((t - m.build) / 0.35, 0, 1));
    ry = demoRow(rx, ry, rw, '总重', Math.round(6000 * bE).toLocaleString('en-US') + ' t', '#ffd08a', a, clamp((t - m.build - 0.15) / 0.4, 0, 1), mono(22, 700));
    {
      const has = sunK > 0.35;
      ry = demoRow(rx, ry, rw, '内部', has ? '等离子体 · 上亿度' : '待装上壁', has ? '#ffb46a' : C.gray, a, clamp((t - m.build - 0.4) / 0.35, 0, 1));
    }
    {
      const st = sunK > 0.5 ? '点火准备' : (build > 0.7 ? '总装中' : '开工');
      demoRow(rx, ry, rw, '状态', st, sunK > 0.5 ? '#ffc061' : C.text, a, clamp((t - m.build) / 0.4, 0, 1));
    }

    // 底部小注
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('BEST · 托卡马克主机 · 截面示意', cb.x + 28, cb.y + cb.h - 16);
    ctx.restore();
    ctx.restore();
  }

  // ================================================================ S5 示意：封锁四道闸门（布鲁塞尔）
  function drawChoke(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    const acc = '#c9b3ff';
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '封锁 · 四道闸门', '2031 · 布鲁塞尔', acc);

    const cutA = clamp((t - m.tape) / 0.28, 0, 1);
    const cutB = clamp((t - m.magnet) / 0.28, 0, 1);
    const patK = clamp((t - m.patent) / 0.28, 0, 1);
    const talK = clamp((t - m.talent) / 0.28, 0, 1);

    // ---- 供应链三节点：带材 → 磁体 → 工程堆
    const ny = cb.y + 52, nw = 96, nh = 58;
    const nodes = [
      { x: cb.x + 26, label: '带材', sub: '超导 · YBCO', dead: cutA },
      { x: cb.x + 152, label: '磁体', sub: '环向场线圈', dead: cutB },
      { x: cb.x + 278, label: '工程堆', sub: '合肥', dead: cutB }
    ];
    // 连线
    for (let i = 0; i < 2; i++) {
      const x0 = nodes[i].x + nw, x1 = nodes[i + 1].x - 6;
      const cut = i === 0 ? cutA : cutB;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = cut > 0.5 ? 'rgba(255,110,100,0.55)' : 'rgba(200,190,235,0.55)';
      ctx.lineWidth = 1.6;
      if (cut > 0.5) ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(x0, ny + nh / 2); ctx.lineTo(x1, ny + nh / 2); ctx.stroke();
      ctx.setLineDash([]);
      // 箭头
      ctx.fillStyle = cut > 0.5 ? 'rgba(255,110,100,0.6)' : 'rgba(200,190,235,0.7)';
      ctx.beginPath(); ctx.moveTo(x1, ny + nh / 2); ctx.lineTo(x1 - 7, ny + nh / 2 - 4); ctx.lineTo(x1 - 7, ny + nh / 2 + 4); ctx.closePath(); ctx.fill();
      // 流动光点
      if (cut < 0.5) {
        for (let j = 0; j < 3; j++) {
          const ph = ((t * 0.85) + j / 3 + i * 0.2) % 1;
          ctx.globalAlpha = a * Math.sin(ph * Math.PI) * 0.9;
          ctx.fillStyle = acc;
          ctx.beginPath(); ctx.arc(lerp(x0, x1, ph), ny + nh / 2, 2.4, 0, 6.283); ctx.fill();
        }
      }
      ctx.restore();
      // 断开标记
      if (cut > 0) {
        const mx = (x0 + x1) / 2, my = ny + nh / 2;
        const k = easeOut(cut);
        ctx.save();
        ctx.globalAlpha = a * k;
        ctx.strokeStyle = '#ff6a5e'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        const r = 8 * (0.6 + 0.4 * k);
        ctx.beginPath();
        ctx.moveTo(mx - r, my - r); ctx.lineTo(mx + r, my + r);
        ctx.moveTo(mx + r, my - r); ctx.lineTo(mx - r, my + r);
        ctx.stroke();
        ctx.restore();
      }
    }
    // 节点
    for (let i = 0; i < 3; i++) {
      const n = nodes[i];
      const k = clamp((t - d.t0 + 0.1 - i * 0.06) / 0.3, 0, 1);
      if (k <= 0) continue;
      const dead = n.dead;
      ctx.save();
      ctx.globalAlpha = a * k;
      if (dead > 0) {
        ctx.fillStyle = 'rgba(120,32,34,0.55)';
        ctx.strokeStyle = 'rgba(255,110,100,0.85)';
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.055)';
        ctx.strokeStyle = 'rgba(200,190,235,0.55)';
      }
      ctx.lineWidth = 1.4;
      rr(ctx, n.x, ny, nw, nh, 9); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = zh(18, 700);
      ctx.fillStyle = dead > 0 ? '#ffb0a8' : C.text;
      ctx.fillText(n.label, n.x + nw / 2, ny + nh / 2 - 8);
      ctx.font = mono(9, 500); ctx.fillStyle = dead > 0 ? 'rgba(255,160,150,0.75)' : C.gray;
      ctx.fillText(n.sub, n.x + nw / 2, ny + nh / 2 + 13);
      ctx.restore();
    }

    // ---- 软性封锁：专利·标准 / 人才
    ctx.save();
    ctx.globalAlpha = a * 0.9;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('规则与人才 · 非物理闸门', cb.x + 26, cb.y + 156);
    ctx.restore();
    const chips = [
      { x: cb.x + 26, label: '专利 · 标准', k: patK, on: '被抢注', off: '公开' },
      { x: cb.x + 196, label: '人才', k: talK, on: '留不住', off: '在岗' }
    ];
    for (const c of chips) {
      ctx.save();
      ctx.globalAlpha = a;
      const cw = 160, chh = 48, cyy = cb.y + 170;
      ctx.fillStyle = c.k > 0.5 ? 'rgba(120,32,34,0.5)' : 'rgba(255,255,255,0.045)';
      ctx.strokeStyle = c.k > 0.5 ? 'rgba(255,110,100,0.8)' : 'rgba(190,200,220,0.3)';
      ctx.lineWidth = 1.3;
      rr(ctx, c.x, cyy, cw, chh, 9); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = zh(14, 700); ctx.fillStyle = C.text;
      ctx.fillText(c.label, c.x + 14, cyy + 17);
      ctx.font = zh(11, 500);
      ctx.fillStyle = c.k > 0.5 ? '#ff9c90' : C.gray;
      ctx.fillText(c.k > 0.5 ? c.on : c.off, c.x + 14, cyy + 36);
      // 印章式对勾/叉
      if (c.k > 0) {
        const kk = easeOut(c.k);
        ctx.globalAlpha = a * kk;
        const bx = c.x + cw - 30, by = cyy + chh / 2;
        ctx.strokeStyle = '#ff6a5e'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
        const r = 9 * (0.7 + 0.3 * kk);
        ctx.beginPath();
        ctx.moveTo(bx - r, by - r); ctx.lineTo(bx + r, by + r);
        ctx.moveTo(bx + r, by - r); ctx.lineTo(bx - r, by + r);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 底部提示
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    const msg = cutB > 0.5 ? '停供 → 磁体造不出来 → 堆停在半空' : '带材，是整条链的第一颗扣子';
    ctx.fillText(msg, cb.x + 26, cb.y + cb.h - 20);
    ctx.restore();

    // 右侧读数
    const rx = cb.x + 392, rw = cb.w - 392 - 26;
    let ry = cb.y + 30;
    ry = demoRow(rx, ry, rw, '超导带材', t >= m.tape ? '停供' : '正常', t >= m.tape ? '#ff8a7e' : C.text, a, clamp((t - m.tape + 0.12) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '磁体', t >= m.magnet ? '造不出来' : '—', t >= m.magnet ? '#ff8a7e' : C.gray, a, clamp((t - m.magnet + 0.1) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '专利 · 标准', t >= m.patent ? '被抢注' : '—', t >= m.patent ? '#ffc061' : C.gray, a, clamp((t - m.patent + 0.1) / 0.3, 0, 1));
    demoRow(rx, ry, rw, '人才', t >= m.talent ? '留不住' : '—', t >= m.talent ? '#ffc061' : C.gray, a, clamp((t - m.talent + 0.1) / 0.3, 0, 1));
    ctx.restore();
  }

  // ================================================================ S5 示意：第一壁材料（东京）
  function drawFirstwall(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '第一壁 · 材料清单', '2031 · 东京', '#f5a524');

    const cutK = clamp((t - m.cut) / 0.3, 0, 1);
    const cutK2 = clamp((t - m.cut - 0.28) / 0.3, 0, 1);
    const scrapK = clamp((t - m.scrap) / 0.55, 0, 1);

    // 材料卡：钨 / 铍
    const cards = [
      { x: cb.x + 26, sym: 'W', name: '钨', sub: '第一壁 · 装甲', k: cutK, color: '#ffd08a' },
      { x: cb.x + 186, sym: 'Be', name: '铍', sub: '中子倍增层', k: cutK2, color: '#9fe6f2' }
    ];
    for (const c of cards) {
      const cw = 148, chh = 84, cyy = cb.y + 26;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = c.k > 0.5 ? 'rgba(120,32,34,0.5)' : 'rgba(255,255,255,0.05)';
      ctx.strokeStyle = c.k > 0.5 ? 'rgba(255,110,100,0.8)' : 'rgba(190,200,220,0.32)';
      ctx.lineWidth = 1.3;
      rr(ctx, c.x, cyy, cw, chh, 10); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = mono(24, 700);
      ctx.fillStyle = c.k > 0.5 ? '#ff9c90' : c.color;
      ctx.fillText(c.sym, c.x + 14, cyy + 32);
      const sw = ctx.measureText(c.sym).width;
      ctx.font = zh(16, 700); ctx.fillStyle = C.text;
      ctx.fillText(c.name, c.x + 22 + sw, cyy + 33);
      ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
      ctx.fillText(c.sub, c.x + 14, cyy + 60);
      // 状态
      if (c.k > 0.5) {
        ctx.font = zh(12, 700); ctx.fillStyle = '#ff9c90';
        ctx.textAlign = 'right';
        ctx.fillText('停供', c.x + cw - 12, cyy + 17);
      }
      ctx.restore();
    }

    // 向下箭头
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = scrapK > 0.5 ? 'rgba(255,110,100,0.6)' : 'rgba(200,210,230,0.45)';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cb.x + 180, cb.y + 116); ctx.lineTo(cb.x + 180, cb.y + 148); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cb.x + 180, cb.y + 152); ctx.lineTo(cb.x + 174, cb.y + 142); ctx.lineTo(cb.x + 186, cb.y + 142); ctx.closePath();
    ctx.fillStyle = scrapK > 0.5 ? 'rgba(255,110,100,0.7)' : 'rgba(200,210,230,0.6)'; ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('组装 → 第一壁', cb.x + 194, cb.y + 133);
    ctx.restore();

    // 第一壁瓦片阵列 3×2
    const tiles = 6, tw = 100, th2 = 38, gap = 8;
    const gx0 = cb.x + 26, gy0 = cb.y + 162;
    for (let i = 0; i < tiles; i++) {
      const r = Math.floor(i / 3), c = i % 3;
      const x = gx0 + c * (tw + gap), y = gy0 + r * (th2 + gap);
      ctx.save();
      ctx.globalAlpha = a;
      const g = ctx.createLinearGradient(0, y, 0, y + th2);
      if (scrapK > 0.5) {
        g.addColorStop(0, 'rgba(96,104,116,0.75)'); g.addColorStop(1, 'rgba(58,64,76,0.75)');
      } else {
        g.addColorStop(0, 'rgba(170,184,204,0.95)'); g.addColorStop(1, 'rgba(110,124,144,0.95)');
      }
      ctx.fillStyle = g;
      rr(ctx, x, y, tw, th2, 4); ctx.fill();
      ctx.strokeStyle = scrapK > 0.5 ? 'rgba(255,110,100,0.35)' : 'rgba(255,236,214,0.25)';
      ctx.lineWidth = 1;
      rr(ctx, x + 0.5, y + 0.5, tw - 1, th2 - 1, 4); ctx.stroke();
      ctx.font = mono(11, 700); ctx.fillStyle = scrapK > 0.5 ? 'rgba(255,170,160,0.6)' : 'rgba(22,28,40,0.8)';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText('W', x + 9, y + th2 / 2 + 1);
      ctx.restore();
    }
    // 裂纹（废铁阶段）
    if (scrapK > 0) {
      ctx.save();
      ctx.globalAlpha = a * scrapK;
      ctx.strokeStyle = 'rgba(255,120,100,0.8)'; ctx.lineWidth = 1.6;
      const seeds = [[70, 180, 120, 228, 96, 250], [190, 170, 230, 214, 214, 244], [310, 190, 344, 238, 330, 252]];
      for (const s of seeds) {
        ctx.beginPath();
        ctx.moveTo(cb.x + s[0], cb.y + s[1]);
        ctx.lineTo(cb.x + s[2], cb.y + s[3]);
        ctx.lineTo(cb.x + s[4], cb.y + s[5]);
        ctx.stroke();
      }
      // 印章：废铁
      ctx.translate(cb.x + 186, cb.y + 200);
      ctx.rotate(-0.12);
      ctx.font = zh(34, 700);
      ctx.fillStyle = 'rgba(255,90,80,' + (0.9 * scrapK).toFixed(3) + ')';
      ctx.strokeStyle = 'rgba(255,90,80,' + (0.7 * scrapK).toFixed(3) + ')';
      ctx.lineWidth = 3;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeRect(-74, -30, 148, 60);
      ctx.fillText('废铁', 0, 2);
      ctx.restore();
    }

    // 底部说明
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText(scrapK > 0.5 ? '缺了装甲与倍增层，堆体只是一堆钢' : '第一壁：直接面对上亿度等离子体的那一层', cb.x + 26, cb.y + cb.h - 18);
    ctx.restore();

    // 右侧读数
    const rx = cb.x + 392, rw = cb.w - 392 - 26;
    let ry = cb.y + 30;
    ry = demoRow(rx, ry, rw, '钨 W', t >= m.cut ? '停供' : '正常', t >= m.cut ? '#ff8a7e' : C.text, a, clamp((t - m.cut + 0.1) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '铍 Be', t >= m.cut + 0.28 ? '停供' : '正常', t >= m.cut + 0.28 ? '#ff8a7e' : C.text, a, clamp((t - m.cut - 0.18) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '第一壁', t >= m.scrap ? '无法交付' : (t >= m.cut + 0.3 ? '缺料' : '—'), t >= m.scrap ? '#ff8a7e' : C.amber, a, clamp((t - m.cut - 0.1) / 0.3, 0, 1));
    demoRow(rx, ry, rw, '工程堆', t >= m.scrap ? '废铁' : '—', '#ff8a7e', a, clamp((t - m.scrap) / 0.3, 0, 1));
    ctx.restore();
  }

  // ================================================================ S5 示意：重水堆与氚（新德里）
  function drawHeavywater(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '氚供应 · 重水堆', '2031 · 新德里', '#f5a524');

    const sellK = clamp((t - m.sell) / 0.4, 0, 1);
    const onlyK = clamp((t - m.only) / 0.45, 0, 1);
    const termsK = clamp((t - m.terms) / 0.35, 0, 1);

    // 反应堆罐体
    const tx = cb.x + 64, ty = cb.y + 44, tw = 118, th = 196;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(10,18,30,0.92)';
    rr(ctx, tx, ty, tw, th, 16); ctx.fill();
    ctx.strokeStyle = onlyK > 0.3 ? 'rgba(255,196,110,0.9)' : 'rgba(150,180,215,0.55)';
    ctx.lineWidth = onlyK > 0.3 ? 2.2 : 1.6;
    rr(ctx, tx, ty, tw, th, 16); ctx.stroke();
    // 脉冲环
    if (onlyK > 0) {
      for (let i = 0; i < 2; i++) {
        const ph = ((t * 0.55) + i * 0.5) % 1;
        ctx.globalAlpha = a * (1 - ph) * 0.5 * onlyK;
        ctx.strokeStyle = '#ffc061'; ctx.lineWidth = 1.5;
        rr(ctx, tx - ph * 22, ty - ph * 22, tw + ph * 44, th + ph * 44, 16 + ph * 12); ctx.stroke();
      }
    }
    ctx.restore();

    // 内部管道（重水通道）
    ctx.save();
    ctx.globalAlpha = a;
    for (let i = 0; i < 6; i++) {
      const cx2 = tx + 20 + i * 15.6;
      ctx.strokeStyle = 'rgba(110,214,236,0.55)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(cx2, ty + 26); ctx.lineTo(cx2, ty + th - 26); ctx.stroke();
      for (let j = 0; j < 2; j++) {
        const ph = ((t * 0.5) + i * 0.17 + j * 0.5) % 1;
        const yy = ty + 30 + (th - 64) * ph;
        ctx.fillStyle = 'rgba(190,244,255,0.85)';
        ctx.beginPath(); ctx.arc(cx2, yy, 2.4, 0, 6.283); ctx.fill();
      }
    }
    ctx.restore();

    // 罐体标注
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(12, 700); ctx.fillStyle = 'rgba(190,230,250,0.85)';
    ctx.fillText('重水堆 · D₂O', tx + tw / 2, ty + th + 20);
    ctx.font = zh(10, 500); ctx.fillStyle = C.gray;
    ctx.fillText('慢化剂兼氚源', tx + tw / 2, ty + th + 37);
    ctx.restore();

    // 出口管：罐 → 合肥
    const py = cb.y + 136;
    const x0 = tx + tw + 6, x1 = cb.x + 352;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = sellK > 0.3 ? 'rgba(255,196,110,0.75)' : 'rgba(160,180,210,0.35)';
    ctx.lineWidth = 2;
    if (sellK < 0.3) ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(x0, py + 12); ctx.lineTo(x1, py + 12); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = sellK > 0.3 ? 'rgba(255,196,110,0.85)' : 'rgba(160,180,210,0.5)';
    ctx.beginPath(); ctx.moveTo(x1 + 7, py + 12); ctx.lineTo(x1 - 3, py + 7); ctx.lineTo(x1 - 3, py + 17); ctx.closePath(); ctx.fill();
    // 氚粒子流
    if (sellK > 0) {
      for (let i = 0; i < 5; i++) {
        const ph = ((t * 0.9) + i / 5) % 1;
        ctx.globalAlpha = a * Math.sin(ph * Math.PI) * 0.95;
        ctx.fillStyle = '#8fe3f2';
        ctx.beginPath(); ctx.arc(lerp(x0 + 4, x1 - 4, ph), py + 12, 2.6, 0, 6.283); ctx.fill();
      }
    }
    ctx.restore();
    // ³H 标签
    ctx.save();
    ctx.globalAlpha = a * sellK;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = mono(13, 700); ctx.fillStyle = '#8fe3f2';
    ctx.fillText('³H 氚', (x0 + x1) / 2, py - 2);
    ctx.restore();

    // 目的地小盒：合肥
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(120,30,34,0.5)';
    ctx.strokeStyle = 'rgba(255,120,110,0.65)'; ctx.lineWidth = 1.3;
    rr(ctx, x1 - 6, py + 12 - 20, 58, 40, 8); ctx.fill(); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(13, 700); ctx.fillStyle = C.text;
    ctx.fillText('合肥', x1 + 23, py + 12);
    ctx.restore();

    // 条件印章
    if (termsK > 0) {
      const kk = easeOut(termsK);
      ctx.save();
      ctx.globalAlpha = a * kk;
      ctx.translate(cb.x + 262, cb.y + 236);
      ctx.rotate(-0.07);
      ctx.strokeStyle = 'rgba(255,110,100,0.85)'; ctx.lineWidth = 2;
      ctx.fillStyle = 'rgba(120,32,34,0.55)';
      rr(ctx, -74, -21, 148, 42, 7); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = zh(16, 700); ctx.fillStyle = '#ffb3aa';
      ctx.fillText('条件 · 卖方开', 0, 1);
      ctx.restore();
    }

    // 底部说明
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('民用氚几乎全部来自重水堆 · 买方没有第二条路', cb.x + 26, cb.y + cb.h - 18);
    ctx.restore();

    // 右侧读数
    const rx = cb.x + 422, rw = cb.w - 422 - 22;
    let ry = cb.y + 30;
    ry = demoRow(rx, ry, rw, '氚', t >= m.sell ? '可出售' : '—', '#8fe3f2', a, clamp((t - m.sell) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '来源', t >= m.sell ? '重水堆副产' : '—', C.text, a, clamp((t - m.sell - 0.15) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '重水堆', t >= m.only ? '仅少数国家' : '—', t >= m.only ? '#ffc061' : C.gray, a, clamp((t - m.only) / 0.3, 0, 1));
    demoRow(rx, ry, rw, '条件', t >= m.terms ? '卖方开价' : '—', t >= m.terms ? '#ff8a7e' : C.gray, a, clamp((t - m.terms) / 0.3, 0, 1));
    ctx.restore();
  }

  // ================================================================ S6 示意：超导带材（断供 → 国产拉制）
  function drawTape(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    const selfK = clamp((t - m.self) / 0.45, 0, 1);
    const phaseB = selfK >= 0.5;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a,
      phaseB ? '国产带材 · 钇钡铜氧 YBCO' : '供应链 · 超导带材',
      phaseB ? '2032 · 合肥 · 拉制' : '2032 · 合肥 · 断链',
      '#f5a524');

    const cutK = clamp((t - m.cut) / 0.28, 0, 1);
    const hangK = clamp((t - m.hang) / 0.32, 0, 1);
    const delayK = clamp((t - m.delay) / 0.5, 0, 1);
    const enoughK = clamp((t - m.enough) / 0.35, 0, 1);

    // 带材长度：179.9 → 1 km；182.06 → 2 km；184.4 → 10,000 km
    const b0 = m.self + 0.6;
    let km = 0;
    if (t >= b0) {
      if (t < 182.06) km = 1 * clamp((t - b0) / 0.5, 0, 1);
      else if (t < 182.9) km = 1 + clamp((t - 182.06) / 0.35, 0, 1);
      else if (t < 184.45) {
        const u = clamp((t - 182.9) / (184.45 - 182.9), 0, 1);
        km = 2 * Math.pow(5000, easeInOut(u));
      } else km = 10000;
    }
    const kmTxt = Math.round(km).toLocaleString('en-US');

    // ---------------- 阶段 A：进口断供 / 悬停 / 延期
    if (selfK < 1) {
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK);
      // 线轴（进口带材）
      const rx0 = cb.x + 74, ry0 = cb.y + 84, rr0 = 26;
      ctx.save();
      ctx.translate(rx0, ry0);
      ctx.rotate(t * 0.8 * (1 - cutK));
      ctx.strokeStyle = cutK > 0.5 ? 'rgba(160,172,190,0.55)' : '#f5a524';
      ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(0, 0, rr0, 0, 6.283); ctx.stroke();
      ctx.strokeStyle = 'rgba(200,212,228,0.5)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-rr0 + 8, 0); ctx.lineTo(rr0 - 8, 0); ctx.moveTo(0, -rr0 + 8); ctx.lineTo(0, rr0 - 8); ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = zh(11, 500); ctx.fillStyle = cutK > 0.5 ? '#ff9c90' : C.gray;
      ctx.fillText(cutK > 0.5 ? '进口 · 断供' : '进口带材', rx0, ry0 + rr0 + 16);
      ctx.restore();

      // 连线：带材 → 磁体
      const ax0 = rx0 + rr0 + 6, ax1 = cb.x + 162, ay = ry0;
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK);
      ctx.strokeStyle = cutK > 0.5 ? 'rgba(255,110,100,0.6)' : 'rgba(245,190,120,0.65)';
      ctx.lineWidth = 1.8;
      if (cutK > 0.5) ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(ax0, ay); ctx.lineTo(ax1, ay); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = cutK > 0.5 ? 'rgba(255,110,100,0.7)' : 'rgba(245,190,120,0.8)';
      ctx.beginPath(); ctx.moveTo(ax1 + 7, ay); ctx.lineTo(ax1 - 3, ay - 4); ctx.lineTo(ax1 - 3, ay + 4); ctx.closePath(); ctx.fill();
      if (cutK < 0.5) {
        for (let j = 0; j < 3; j++) {
          const ph = ((t * 0.85) + j / 3) % 1;
          ctx.globalAlpha = a * (1 - selfK) * Math.sin(ph * Math.PI);
          ctx.fillStyle = '#ffd08a';
          ctx.beginPath(); ctx.arc(lerp(ax0, ax1, ph), ay, 2.3, 0, 6.283); ctx.fill();
        }
      }
      if (cutK > 0) {
        const mx = (ax0 + ax1) / 2;
        ctx.globalAlpha = a * (1 - selfK) * easeOut(cutK);
        ctx.strokeStyle = '#ff6a5e'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(mx - 7, ay - 7); ctx.lineTo(mx + 7, ay + 7);
        ctx.moveTo(mx + 7, ay - 7); ctx.lineTo(mx - 7, ay + 7);
        ctx.stroke();
      }
      ctx.restore();

      // 磁体：悬停半空
      const mx = cb.x + 202, my = cb.y + 86 + Math.sin(t * 0.9) * 2.5;
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK);
      if (hangK > 0) {
        ctx.strokeStyle = 'rgba(255,170,100,0.55)'; ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(mx + 6, cb.y + 12); ctx.lineTo(mx + 6, my - 30); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(0.30, 0.30);
      ctx.strokeStyle = cutK > 0.5 ? (hangK > 0.3 ? '#ffb46a' : 'rgba(180,150,120,0.75)') : '#f5a524';
      ctx.lineWidth = 12; ctx.lineJoin = 'round';
      if (hangK > 0.3) { ctx.shadowColor = 'rgba(245,165,36,0.55)'; ctx.shadowBlur = 20; }
      dShapePath(0, 0, -78, 168, 110); ctx.stroke();
      ctx.restore();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = zh(11, 500); ctx.fillStyle = hangK > 0.3 ? '#ffb46a' : C.gray;
      ctx.fillText(hangK > 0.3 ? '磁体 · 停在半空' : '磁体', mx, my + 44);
      ctx.restore();

      // 连线：磁体 → 工程堆
      const bx0 = mx + 34, bx1 = cb.x + 268, by = ry0;
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK);
      ctx.strokeStyle = hangK > 0.3 ? 'rgba(255,110,100,0.5)' : 'rgba(200,210,230,0.4)';
      ctx.lineWidth = 1.8;
      if (hangK > 0.3) ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(bx0, by); ctx.lineTo(bx1, by); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = hangK > 0.3 ? 'rgba(255,110,100,0.6)' : 'rgba(200,210,230,0.5)';
      ctx.beginPath(); ctx.moveTo(bx1 + 7, by); ctx.lineTo(bx1 - 3, by - 4); ctx.lineTo(bx1 - 3, by + 4); ctx.closePath(); ctx.fill();
      ctx.restore();

      // 工程堆盒
      const sx = cb.x + 274, sy = cb.y + 62, sw = 84, sh = 48;
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK);
      ctx.fillStyle = delayK > 0.5 ? 'rgba(120,32,34,0.5)' : 'rgba(255,255,255,0.05)';
      ctx.strokeStyle = delayK > 0.5 ? 'rgba(255,110,100,0.8)' : 'rgba(190,200,220,0.35)';
      ctx.lineWidth = 1.4;
      rr(ctx, sx, sy, sw, sh, 9); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = zh(14, 700); ctx.fillStyle = C.text;
      ctx.fillText('工程堆', sx + sw / 2, sy + sh / 2 - 7);
      ctx.font = zh(11, 700); ctx.fillStyle = delayK > 0.5 ? '#ff9c90' : C.gray;
      ctx.fillText(delayK > 0.5 ? '延期两年' : '等磁体', sx + sw / 2, sy + sh / 2 + 13);
      ctx.restore();

      // 工期时间轴
      const tl0 = cb.x + 28, tl1 = cb.x + 352, tyy = cb.y + 236;
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK);
      ctx.strokeStyle = 'rgba(160,180,210,0.3)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(tl0, tyy); ctx.lineTo(tl1, tyy); ctx.stroke();
      const yrs = [2029, 2030, 2031, 2032, 2033];
      const yx = (y) => tl0 + (tl1 - tl0) * (y - 2029) / 4;
      ctx.font = mono(10, 500); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (const y of yrs) {
        const xx = yx(y);
        ctx.strokeStyle = 'rgba(160,180,210,0.35)'; ctx.beginPath(); ctx.moveTo(xx, tyy - 4); ctx.lineTo(xx, tyy + 4); ctx.stroke();
        ctx.fillStyle = C.gray; ctx.fillText(String(y), xx, tyy + 10);
      }
      // 延期区域
      if (delayK > 0) {
        ctx.save();
        ctx.globalAlpha = a * (1 - selfK) * delayK;
        ctx.fillStyle = 'rgba(229,72,77,0.20)';
        ctx.fillRect(yx(2030), tyy - 15, yx(2032) - yx(2030), 15);
        ctx.strokeStyle = 'rgba(255,120,110,0.8)'; ctx.lineWidth = 1.2;
        ctx.strokeRect(yx(2030), tyy - 15, yx(2032) - yx(2030), 15);
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.font = mono(11, 700); ctx.fillStyle = '#ff9c90';
        ctx.fillText('+2 年', (yx(2030) + yx(2032)) / 2, tyy - 18);
        ctx.restore();
      }
      // 标记：原计划 2030 → 2032
      const mxx = lerp(yx(2030), yx(2032), easeInOut(delayK));
      ctx.fillStyle = delayK > 0.5 ? '#ff6a5e' : '#f5a524';
      ctx.beginPath(); ctx.arc(mxx, tyy, 4.6, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
      ctx.fillText('工程堆 · 工期', tl0, tyy - 26);
      ctx.restore();

      // 阶段说明
      ctx.save();
      ctx.globalAlpha = a * (1 - selfK) * 0.95;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(13, 500); ctx.fillStyle = C.sub;
      const note = delayK > 0.5 ? '断供两年：带材没有，磁体就位不了，堆只能等。' :
        (cutK > 0.5 ? '带材一断，整条链一起停摆。' : '一台聚变堆，最卡的是绕磁体的带材。');
      ctx.fillText(note, cb.x + 28, cb.y + 316);
      ctx.restore();
      ctx.restore(); // 阶段 A 结束
    }

    // ---------------- 阶段 B：国产拉制
    if (selfK > 0) {
      ctx.save();
      ctx.globalAlpha = a * selfK;
      // 放卷轮 → 收卷轮
      const fy = cb.y + 150;
      const frx = cb.x + 68, trx = cb.x + 312;
      // 带材带
      const g = ctx.createLinearGradient(0, fy - 5, 0, fy + 5);
      g.addColorStop(0, 'rgba(255,214,150,0.95)'); g.addColorStop(0.5, 'rgba(255,170,70,0.95)'); g.addColorStop(1, 'rgba(200,120,40,0.9)');
      ctx.fillStyle = g;
      ctx.fillRect(frx + 20, fy - 3.5, trx - 26 - frx - 20, 7);
      ctx.shadowColor = 'rgba(245,165,36,0.6)'; ctx.shadowBlur = 10;
      ctx.fillRect(frx + 20, fy - 3.5, trx - 26 - frx - 20, 7);
      ctx.shadowBlur = 0;
      // 带材上的流动纹
      for (let j = 0; j < 8; j++) {
        const ph = ((t * 0.9) + j / 8) % 1;
        const xx = lerp(frx + 26, trx - 30, ph);
        ctx.globalAlpha = a * selfK * Math.sin(ph * Math.PI) * 0.8;
        ctx.fillStyle = '#fff0d0';
        ctx.fillRect(xx, fy - 2, 8, 4);
        ctx.globalAlpha = a * selfK;
      }
      // 轮子
      const drawReel = (cx2, cy2, r, ang, col) => {
        ctx.save();
        ctx.translate(cx2, cy2); ctx.rotate(ang);
        ctx.fillStyle = 'rgba(20,28,42,0.9)';
        ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 6 + (r > 26 ? 3 : 0);
        ctx.beginPath(); ctx.arc(0, 0, r - 4, 0, 6.283); ctx.stroke();
        ctx.strokeStyle = 'rgba(210,220,236,0.6)'; ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const aa = k * Math.PI / 3;
          ctx.moveTo(Math.cos(aa) * 6, Math.sin(aa) * 6);
          ctx.lineTo(Math.cos(aa) * (r - 10), Math.sin(aa) * (r - 10));
        }
        ctx.stroke();
        ctx.restore();
      };
      drawReel(frx, fy, 24, -t * 1.8, '#f5a524');
      drawReel(trx, fy, 30, t * 2.4, km >= 10000 ? '#ffd08a' : '#f5a524');

      // 上方大读数：已拉制 km
      ctx.save();
      ctx.globalAlpha = a * selfK;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
      ctx.fillText('已拉制 · 钇钡铜氧 YBCO', cb.x + 30, cb.y + 36);
      ctx.font = mono(38, 700); ctx.fillStyle = enoughK > 0.5 ? '#ffd08a' : '#fff3dc';
      const numTxt = kmTxt;
      ctx.fillText(numTxt, cb.x + 30, cb.y + 78);
      const nw2 = ctx.measureText(numTxt).width;
      ctx.font = mono(17, 700); ctx.fillStyle = C.gray;
      ctx.fillText('km', cb.x + 38 + nw2, cb.y + 78);
      ctx.restore();

      // 对数进度条：1 → 100 → 10,000
      const barX = cb.x + 30, barW = 296, barY = cb.y + 206;
      ctx.save();
      ctx.globalAlpha = a * selfK;
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      rr(ctx, barX, barY, barW, 10, 5); ctx.fill();
      const pk = km > 0 ? Math.max(0.02, Math.log10(Math.max(1, km)) / 4) : 0;
      if (pk > 0) {
        const bg = ctx.createLinearGradient(barX, 0, barX + barW, 0);
        bg.addColorStop(0, 'rgba(245,165,36,0.55)'); bg.addColorStop(1, '#ffd08a');
        ctx.fillStyle = bg;
        rr(ctx, barX, barY, Math.max(6, barW * pk), 10, 5); ctx.fill();
      }
      ctx.font = mono(9, 500); ctx.fillStyle = C.gray; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      ctx.fillText('1 km', barX, barY + 15);
      ctx.textAlign = 'center'; ctx.fillText('100 km', barX + barW * 0.5, barY + 15);
      ctx.textAlign = 'right'; ctx.fillText('10,000 km', barX + barW, barY + 15);
      ctx.restore();

      // 够了 / 拉制中
      ctx.save();
      ctx.globalAlpha = a * selfK;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      if (enoughK > 0) {
        ctx.font = zh(15, 700); ctx.fillStyle = '#ffc061';
        ctx.fillText('带材够了 · 够绕下一台堆', cb.x + 30, cb.y + 280);
        ctx.globalAlpha = a * selfK * enoughK;
        ctx.strokeStyle = '#ffc061'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cb.x + 236, cb.y + 274); ctx.lineTo(cb.x + 244, cb.y + 282); ctx.lineTo(cb.x + 258, cb.y + 264); ctx.stroke();
      } else {
        ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
        ctx.fillText('从一张带材开始，把断掉的链自己补上。', cb.x + 30, cb.y + 280);
      }
      ctx.restore();
      ctx.restore(); // 阶段 B 结束
    }

    // ---------------- 右侧读数（跨阶段）
    const rx = cb.x + 392, rw = cb.w - 392 - 26;
    let ry = cb.y + 26;
    if (!phaseB) {
      ctx.save(); ctx.globalAlpha = a;
      ry = demoRow(rx, ry, rw, '带材', t >= m.cut ? '进口 · 停供' : '进口 · 正常', t >= m.cut ? '#ff8a7e' : C.text, a, clamp((t - d.t0 + 0.1) / 0.3, 0, 1));
      ry = demoRow(rx, ry, rw, '磁体', t >= m.hang ? '停在半空' : (t >= m.cut ? '缺料' : '待吊装'), t >= m.hang ? '#ff8a7e' : (t >= m.cut ? C.amber : C.text), a, clamp((t - d.t0) / 0.3, 0, 1));
      ry = demoRow(rx, ry, rw, '工期', t >= m.delay ? '延期两年' : '2029 计划', t >= m.delay ? '#ff8a7e' : C.text, a, clamp((t - d.t0) / 0.3, 0, 1));
      demoRow(rx, ry, rw, '状态', t >= m.delay ? '停工等料' : (t >= m.cut ? '断链' : '备料'), t >= m.delay ? '#ff8a7e' : C.gray, a, clamp((t - d.t0) / 0.3, 0, 1));
      ctx.restore();
    } else {
      ctx.save(); ctx.globalAlpha = a;
      ry = demoRow(rx, ry, rw, '带材', enoughK > 0.5 ? '国产 · 够了' : '国产 YBCO', '#ffd08a', a, clamp((t - m.self - 0.2) / 0.3, 0, 1));
      ry = demoRow(rx, ry, rw, '磁体', enoughK > 0.5 ? '恢复吊装' : '待料重启', enoughK > 0.5 ? '#ffc061' : C.text, a, clamp((t - m.self - 0.2) / 0.3, 0, 1));
      ry = demoRow(rx, ry, rw, '工程堆', enoughK > 0.5 ? '2032 · 复工' : '延期两年', enoughK > 0.5 ? '#ffc061' : '#ff8a7e', a, clamp((t - m.self - 0.2) / 0.3, 0, 1));
      demoRow(rx, ry, rw, '拉制进度', km > 0 ? kmTxt + ' km' : '—', C.text, a, clamp((t - m.self - 0.2) / 0.3, 0, 1));
      ctx.restore();
    }
    ctx.restore();
  }

  // ================================================================ S6 示意：氚自持 · 增殖包层 TBR
  function drawTbr(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    const acc = '#45b6cc';
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '氚自持 · 增殖包层', '2034 · 合肥', acc);

    const genK = clamp((t - m.gen) / 0.5, 0, 1);
    const tbrK = clamp((t - m.tbr) / 0.8, 0, 1);
    const cycK = clamp((t - m.cycle) / 0.45, 0, 1);
    const tbrVal = 0.8 + 0.3 * easeOut(tbrK);

    const cx = cb.x + 176, cy = cb.y + 152;
    const rPl = 46, rIn = 86, rOut = 126;

    // ---- 包层（分块环）
    ctx.save();
    ctx.globalAlpha = a;
    for (let i = 0; i < 14; i++) {
      const a0 = i * 2 * Math.PI / 14 + 0.03, a1 = (i + 1) * 2 * Math.PI / 14 - 0.03;
      ctx.beginPath();
      ctx.arc(cx, cy, rOut, a0, a1);
      ctx.arc(cx, cy, rIn, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? 'rgba(58,110,128,0.55)' : 'rgba(46,90,108,0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(140,220,236,0.4)'; ctx.lineWidth = 1.1;
      ctx.stroke();
    }
    // 壁
    ctx.strokeStyle = 'rgba(190,206,228,0.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, rOut + 6, 0, 6.283); ctx.stroke();
    ctx.restore();

    // ---- 堆芯等离子体
    ctx.save();
    ctx.globalAlpha = a;
    const pg = ctx.createRadialGradient(cx, cy, 2, cx, cy, rPl);
    pg.addColorStop(0, 'rgba(255,246,220,0.98)');
    pg.addColorStop(0.35, 'rgba(255,200,110,0.92)');
    pg.addColorStop(0.75, 'rgba(255,110,76,0.55)');
    pg.addColorStop(1, 'rgba(150,40,90,0)');
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.arc(cx, cy, rPl, 0, 6.283); ctx.fill();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = mono(12, 700); ctx.fillStyle = 'rgba(40,24,10,0.78)';
    ctx.fillText('D-T', cx, cy - 2);
    ctx.restore();

    // ---- 粒子：中子 n 向外，氚 T 向内
    if (genK > 0) {
      ctx.save();
      // 中子（黄）向外
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + 0.22;
        const ph = ((t * 0.8) + i * 0.37) % 1;
        const r = lerp(18, rIn - 2, ph);
        ctx.globalAlpha = a * genK * Math.sin(ph * Math.PI) * 0.95;
        ctx.fillStyle = '#ffd27a';
        ctx.beginPath(); ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 2.3, 0, 6.283); ctx.fill();
      }
      // 氚（青）从包层向内
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + 0.22;
        const ph = ((t * 0.62) + i * 0.37 + 0.45) % 1;
        const r = lerp(rIn + 26, 16, ph);
        ctx.globalAlpha = a * genK * Math.sin(ph * Math.PI) * 0.95;
        ctx.fillStyle = '#8fe3f2';
        ctx.beginPath(); ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 2.4, 0, 6.283); ctx.fill();
      }
      ctx.restore();
    }

    // ---- 标注引线：锂包层
    ctx.save();
    ctx.globalAlpha = a * 0.95;
    ctx.strokeStyle = 'rgba(140,220,236,0.6)'; ctx.lineWidth = 1.1;
    const lx0 = cx - rOut * 0.72, ly0 = cy - rOut * 0.72;
    ctx.beginPath(); ctx.moveTo(lx0, ly0); ctx.lineTo(lx0 - 26, ly0 - 22); ctx.lineTo(lx0 - 62, ly0 - 22); ctx.stroke();
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.font = zh(11, 700); ctx.fillStyle = '#9fe6f2';
    ctx.fillText('锂包层 Li₆', lx0 - 6, ly0 - 30);
    ctx.restore();

    // ---- 底部大读数 TBR
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('氚增殖比 TBR', cb.x + 30, cb.y + 282);
    ctx.font = mono(28, 700);
    ctx.fillStyle = tbrK > 0.55 ? '#ffd08a' : C.text;
    ctx.fillText(tbrVal.toFixed(2), cb.x + 30, cb.y + 317);
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText(tbrK < 0.05 ? '目标 ≥ 1.00' : (tbrK > 0.55 ? 'TBR > 1 · 氚才能自持' : '计算中…'), cb.x + 110, cb.y + 315);
    if (cycK > 0) {
      ctx.globalAlpha = a * cycK;
      ctx.font = zh(12, 700); ctx.fillStyle = '#ffc061';
      ctx.fillText('消耗 1 个氚 → 生成 1.1 个氚', cb.x + 30, cb.y + 342);
    }
    ctx.restore();

    // ---- 右侧读数
    const rx = cb.x + 352, rw = cb.w - 352 - 24;
    let ry = cb.y + 24;
    ry = demoRow(rx, ry, rw, '包层材料', t >= m.gen ? '锂-6 · 增殖' : '—', C.text, a, clamp((t - m.gen) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '氚来源', t >= m.gen ? '包层自产' : '—', '#8fe3f2', a, clamp((t - m.gen - 0.15) / 0.3, 0, 1));
    ry = demoRow(rx, ry, rw, '增殖比 TBR', tbrK > 0 ? tbrVal.toFixed(2) : '—', tbrVal >= 1 ? '#ffc061' : C.text, a, clamp((t - m.tbr) / 0.35, 0, 1), mono(20, 700));
    demoRow(rx, ry, rw, '消耗 / 生成', t >= m.cycle ? '1 : 1.1' : '—', t >= m.cycle ? '#ffc061' : C.gray, a, clamp((t - m.cycle) / 0.35, 0, 1), mono(19, 700));

    // 图例
    ctx.save();
    ctx.globalAlpha = a * genK * 0.9;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const lgY = cb.y + 316;
    ctx.fillStyle = '#ffd27a'; ctx.beginPath(); ctx.arc(rx, lgY, 3, 0, 6.283); ctx.fill();
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray; ctx.fillText('中子 n', rx + 9, lgY + 1);
    ctx.fillStyle = '#8fe3f2'; ctx.beginPath(); ctx.arc(rx + 64, lgY, 3, 0, 6.283); ctx.fill();
    ctx.fillText('氚 T', rx + 73, lgY + 1);
    ctx.restore();

    ctx.restore();
  }

  // ================================================================ 调度
  // ================================================================ S8 示意：平价之后（电解铝 / 海水淡化 / 沙漠种粮）
  function drawCheap(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '平价之后 · 电变成什么', '2040 · 全球', '#f5a524');

    // 顶部：度电成本
    const nk = clamp((t - d.t0 - 0.15) / 0.5, 0, 1);
    ctx.save();
    ctx.globalAlpha = a * nk;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('度电成本 · 推演估算', cb.x + 26, cb.y + 24);
    ctx.font = zh(50, 700); ctx.fillStyle = '#ffd479';
    ctx.fillText('¥0.01', cb.x + 24, cb.y + 76);
    const dw = ctx.measureText('¥0.01').width;
    ctx.font = zh(15, 500); ctx.fillStyle = C.sub;
    ctx.fillText('元 / 度', cb.x + 30 + dw, cb.y + 76);
    ctx.restore();
    // 右侧：电，比水便宜
    const qk = easeOut(clamp((t - d.t0 - 0.5) / 0.45, 0, 1));
    if (qk > 0) {
      ctx.save();
      ctx.globalAlpha = a * qk;
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(26, 700); ctx.fillStyle = C.text;
      ctx.fillText('电，比水便宜', cb.x + cb.w - 26, cb.y + 60);
      ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
      ctx.fillText('1 度电 = 1 分钱', cb.x + cb.w - 26, cb.y + 82);
      ctx.restore();
    }

    // 三张场景卡：依次点亮
    const defs = [
      { k: m.alu, ttl: '电解铝', sub: '电，变成材料', col: '#9fc2e8' },
      { k: m.water, ttl: '海水淡化', sub: '电，变成淡水', col: '#7fd7ef' },
      { k: m.grain, ttl: '沙漠种粮', sub: '电，变成粮食', col: '#f5c15a' }
    ];
    const cw = 170, ch = 176, gap = 14, y0 = cb.y + 116, x0 = cb.x + 24;
    for (let i = 0; i < defs.length; i++) {
      const df = defs[i], cxp = x0 + i * (cw + gap);
      const k = clamp((t - df.k + 0.12) / 0.42, 0, 1);
      const ek = easeOut(k);
      ctx.save();
      ctx.globalAlpha = a * (0.34 + 0.66 * ek);
      ctx.fillStyle = ek > 0 ? 'rgba(14,22,36,0.92)' : 'rgba(10,16,26,0.55)';
      rr(ctx, cxp, y0, cw, ch, 10); ctx.fill();
      ctx.strokeStyle = ek > 0 ? df.col : 'rgba(150,175,210,0.28)';
      ctx.globalAlpha = a * (0.35 + 0.5 * ek);
      ctx.lineWidth = ek > 0 ? 1.6 : 1.1;
      if (ek <= 0) ctx.setLineDash([5, 5]);
      rr(ctx, cxp + 0.5, y0 + 0.5, cw - 1, ch - 1, 10); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      const icx = cxp + cw / 2, icy = y0 + 62;
      ctx.save();
      ctx.globalAlpha = a * (0.3 + 0.7 * ek);
      if (ek > 0) {
        const gr = ctx.createRadialGradient(icx, icy, 2, icx, icy, 52);
        gr.addColorStop(0, df.col + '44'); gr.addColorStop(1, df.col + '00');
        ctx.fillStyle = gr; ctx.fillRect(cxp + 6, y0 + 6, cw - 12, 110);
      }
      ctx.translate(icx, icy);
      const pop = 0.86 + 0.14 * ek;
      ctx.scale(pop, pop);
      ctx.strokeStyle = df.col; ctx.fillStyle = df.col; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      if (i === 0) {
        // 铝锭堆叠
        for (let r = 0; r < 3; r++) {
          const bw = 54 - r * 12, bh = 13, byy = 24 - r * 15;
          ctx.globalAlpha = a * (0.3 + 0.7 * ek) * (0.55 + 0.15 * r);
          ctx.fillStyle = df.col;
          rr(ctx, -bw / 2, byy - bh, bw, bh, 3); ctx.fill();
        }
        ctx.globalAlpha = a * (0.3 + 0.7 * ek);
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.fillRect(-16, -14, 16, 1.5);
      } else if (i === 1) {
        // 水滴
        ctx.beginPath();
        ctx.moveTo(0, -30);
        ctx.bezierCurveTo(20, -4, 22, 22, 0, 24);
        ctx.bezierCurveTo(-22, 22, -20, -4, 0, -30);
        ctx.closePath();
        ctx.globalAlpha = a * (0.3 + 0.7 * ek) * 0.9;
        ctx.fill();
        ctx.globalAlpha = a * (0.3 + 0.7 * ek) * 0.55;
        ctx.strokeStyle = '#0a1420'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-11, 6); ctx.quadraticCurveTo(-4, 0, 0, 7); ctx.quadraticCurveTo(5, 13, 12, 6); ctx.stroke();
      } else {
        // 麦穗
        ctx.globalAlpha = a * (0.3 + 0.7 * ek);
        ctx.strokeStyle = df.col; ctx.lineWidth = 2.2;
        const sway = Math.sin(t * 1.8) * 0.06;
        for (let s = -1; s <= 1; s++) {
          ctx.save();
          ctx.translate(s * 15, 26);
          ctx.rotate(s * 0.22 + sway);
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -32); ctx.stroke();
          for (let g = 0; g < 4; g++) {
            const gy = -10 - g * 8;
            ctx.beginPath(); ctx.ellipse(-4, gy, 3.4, 5.2, -0.5, 0, Math.PI * 2); ctx.fillStyle = df.col; ctx.fill();
            ctx.beginPath(); ctx.ellipse(4, gy, 3.4, 5.2, 0.5, 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
        }
      }
      ctx.restore();

      // 文字
      ctx.save();
      ctx.globalAlpha = a * (0.35 + 0.65 * ek);
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(16, 700); ctx.fillStyle = ek > 0 ? C.text : 'rgba(170,185,210,0.55)';
      ctx.fillText(df.ttl, icx, y0 + 128);
      ctx.font = zh(11, 500); ctx.fillStyle = ek > 0 ? df.col : 'rgba(150,165,190,0.45)';
      ctx.fillText(df.sub, icx, y0 + 148);
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('电便宜到可以当原料 · 场景为推演假设', cb.x + 26, cb.y + cb.h - 16);
    ctx.restore();
    ctx.restore();
  }

  // ================================================================ S9 示意：电力加一道税（本地成分 70% · 并网开关）
  function drawTariff(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const cb = demoFrame(t, box, a, '电力 · 加一道税', '2042 · 布鲁塞尔', '#c9b3ff');
    const acc = '#c9b3ff';
    const taxK = clamp((t - m.tax) / 0.4, 0, 1);
    const locK = clamp((t - m.local7) / 0.6, 0, 1);
    const cutK = clamp((t - m.cut) / 0.45, 0, 1);

    // ---- 左：本地成分环形仪表（0 → 70%）
    const gx = cb.x + 104, gy = cb.y + 150, gr = 76;
    const prog = easeOut(locK) * 0.7;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(150,170,205,0.16)'; ctx.lineWidth = 16;
    ctx.beginPath(); ctx.arc(gx, gy, gr, 0, Math.PI * 2); ctx.stroke();
    // 70% 目标刻度
    const markA = -Math.PI / 2 + 0.7 * Math.PI * 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(gx + Math.cos(markA) * (gr - 13), gy + Math.sin(markA) * (gr - 13));
    ctx.lineTo(gx + Math.cos(markA) * (gr + 13), gy + Math.sin(markA) * (gr + 13));
    ctx.stroke();
    // 进度弧
    if (prog > 0.002) {
      ctx.strokeStyle = acc; ctx.lineWidth = 16;
      ctx.beginPath(); ctx.arc(gx, gy, gr, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2); ctx.stroke();
      const ea = -Math.PI / 2 + prog * Math.PI * 2;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(gx + Math.cos(ea) * gr, gy + Math.sin(ea) * gr, 5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = acc; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(gx + Math.cos(ea) * gr, gy + Math.sin(ea) * gr, 8, 0, Math.PI * 2); ctx.stroke();
    }
    const pct = Math.round(prog * 100);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = mono(40, 700); ctx.fillStyle = locK > 0.6 ? acc : C.text;
    ctx.fillText(pct + '%', gx, gy - 4);
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('本地成分', gx, gy + 28);
    ctx.font = zh(13, 700); ctx.fillStyle = locK > 0.3 ? C.text : 'rgba(170,185,210,0.6)';
    ctx.fillText('本地制造 ≥ 70%', gx, gy + gr + 34);
    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('才有资格并网', gx, gy + gr + 54);
    ctx.restore();

    // ---- 右：条款两行
    const rx = cb.x + 300, rw = cb.w - 300 - 22;
    const row = (yy, num, label, val, vcol, k) => {
      if (k <= 0) return;
      ctx.save();
      ctx.globalAlpha = a * k;
      const sx = (1 - easeOut(k)) * 12;
      ctx.fillStyle = 'rgba(160,180,215,0.14)';
      ctx.fillRect(rx, yy + 46, rw, 1);
      ctx.fillStyle = vcol; ctx.beginPath(); ctx.arc(rx + 11, yy + 14, 9, 0, Math.PI * 2); ctx.fill();
      ctx.font = mono(11, 700); ctx.fillStyle = '#0b0f18'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(num, rx + 11, yy + 14.5);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
      ctx.fillText(label, rx + 28 + sx, yy + 18);
      ctx.font = zh(19, 700); ctx.fillStyle = vcol;
      ctx.fillText(val, rx + 28 + sx, yy + 41);
      ctx.restore();
    };
    row(cb.y + 12, '1', '进口电力 · 加一道税', taxK > 0.3 ? '电力税 + 本地成分' : '—', taxK > 0.3 ? acc : C.gray, taxK);
    row(cb.y + 72, '2', '本地制造占比', locK > 0.35 ? '≥ 70%' : '—', locK > 0.35 ? acc : C.gray, clamp((t - m.local7) / 0.4, 0, 1));

    // ---- 右下：并网开关（闭合 → 断开）
    const bx0 = rx + 6, by0 = cb.y + 158, bw = rw - 12;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('电网并网开关', bx0, by0 + 12);
    const stK = cutK;
    ctx.font = mono(13, 700); ctx.textAlign = 'right';
    ctx.fillStyle = stK > 0.5 ? '#ff8a7e' : '#8fe3a6';
    ctx.fillText(stK > 0.5 ? 'OFF · 不许接入' : 'ON · 并网', bx0 + bw, by0 + 12);
    // 开关底槽
    const swY = by0 + 54, swX0 = bx0 + 16, swX1 = bx0 + bw - 16;
    ctx.strokeStyle = 'rgba(160,180,215,0.25)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(swX0, swY); ctx.lineTo(swX1, swY); ctx.stroke();
    // 左端：电网
    ctx.fillStyle = 'rgba(160,180,215,0.9)';
    ctx.beginPath(); ctx.arc(swX0, swY, 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(swX0, swY, 5, 0, Math.PI * 2); ctx.stroke();
    // 右端：中方电站（红色）
    ctx.fillStyle = 'rgba(255,120,110,0.95)'; ctx.beginPath(); ctx.arc(swX1, swY, 6, 0, Math.PI * 2); ctx.fill();
    // 刀闸：闭合时贴导线，断开时抬起
    const pivX = swX0 + (swX1 - swX0) * 0.18, levLen = (swX1 - swX0) * 0.66;
    const ang = -0.86 * easeOut(stK);
    const lx = pivX + Math.cos(ang) * levLen, ly = swY + Math.sin(ang) * levLen;
    ctx.strokeStyle = stK > 0.5 ? '#ff8a7e' : '#8fe3a6'; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(pivX, swY); ctx.lineTo(lx, ly); ctx.stroke();
    ctx.fillStyle = '#0b0f18'; ctx.strokeStyle = stK > 0.5 ? '#ff8a7e' : '#8fe3a6'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(pivX, swY, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // 断开瞬间火花
    if (stK > 0.1 && stK < 0.85) {
      const sp = Math.sin(clamp((stK - 0.1) / 0.5, 0, 1) * Math.PI);
      ctx.save();
      ctx.globalAlpha = a * sp;
      ctx.strokeStyle = '#ffd479'; ctx.lineWidth = 1.8;
      for (let i = 0; i < 7; i++) {
        const aa = -Math.PI * 0.5 + (i - 3) * 0.42;
        const r0 = 9, r1 = 17 + 9 * Math.abs(Math.sin(i * 2.1 + t * 22));
        ctx.beginPath();
        ctx.moveTo(swX1 + Math.cos(aa) * r0, swY + Math.sin(aa) * r0);
        ctx.lineTo(swX1 + Math.cos(aa) * r1, swY + Math.sin(aa) * r1);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();

    // 底部说明
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('条款为推演设定：税 + 本地成分 + 并网审批，三道闸一起落下', cb.x + 26, cb.y + cb.h - 16);
    ctx.restore();
    ctx.restore();
  }

  // ================================================================ S7 示意：追赶 · 钱与电的时差（2036 · 华盛顿）
  function drawCatchup(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const acc = '#8fb6ff', warm = '#ffb06a';
    const cb = demoFrame(t, box, a, '追赶 · 钱与电的时差', '2036 · 华盛顿', acc);

    const x0 = cb.x + 52, x1 = cb.x + 536, yT = cb.y + 62, yB = cb.y + 274;
    const yOf = v => yB - (yB - yT) * v;
    const vA = x => 0.14 + 0.80 * Math.pow(x, 1.95);          // 钱：越往后越陡
    const vB = x => 0.14 + 0.18 * Math.pow(x, 0.9);           // 电：贴着地面走
    const p = clamp((t - (d.t0 + 0.3)) / ((d.t1 - 0.35) - (d.t0 + 0.3)), 0, 1);
    const curX = x0 + (x1 - x0) * p;

    // 顶部两枚状态签
    const moneyK = clamp((t - m.money) / 0.32, 0, 1);
    const gridK = clamp((t - m.grid) / 0.32, 0, 1);
    const fastK = clamp((t - m.fast) / 0.3, 0, 1);
    const pill = (px, py, col, label, val, active) => {
      ctx.save();
      ctx.font = zh(12, 500);
      const lw = ctx.measureText(label).width;
      ctx.font = zh(13, 700);
      const vw = ctx.measureText(val).width;
      const w = lw + vw + 36;
      ctx.fillStyle = active ? col + '26' : 'rgba(12,18,30,0.7)';
      rr(ctx, px, py, w, 26, 13); ctx.fill();
      ctx.strokeStyle = active ? col : 'rgba(150,175,210,0.28)'; ctx.lineWidth = 1;
      rr(ctx, px + 0.5, py + 0.5, w - 1, 25, 13); ctx.stroke();
      ctx.fillStyle = active ? col : 'rgba(150,175,210,0.55)';
      ctx.beginPath(); ctx.arc(px + 13, py + 13, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = zh(12, 500); ctx.fillStyle = active ? C.sub : C.gray;
      ctx.fillText(label, px + 22, py + 13.5);
      ctx.font = zh(13, 700); ctx.fillStyle = active ? col : 'rgba(170,185,210,0.62)';
      ctx.fillText(val, px + 22 + lw + 6, py + 13.5);
      ctx.restore();
    };
    pill(cb.x + 24, cb.y + 16, acc, '钱 · 预算', moneyK > 0.5 ? '不是问题' : '待加注', moneyK > 0.5);
    pill(cb.x + 188, cb.y + 16, warm, '电 · 电网', gridK > 0.5 ? '才是问题' : '跟不上', gridK > 0.5);
    // 再快一点：三枚推进箭头
    if (fastK > 0) {
      ctx.save();
      ctx.globalAlpha = a * fastK;
      ctx.font = zh(12, 700); ctx.fillStyle = acc;
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText('再快一点', cb.x + cb.w - 44, cb.y + 29);
      for (let i = 0; i < 3; i++) {
        const ph = ((t * 1.8 + i * 0.22) % 0.66) / 0.66;
        ctx.globalAlpha = a * fastK * (0.25 + 0.75 * Math.sin(ph * Math.PI));
        const ax = cb.x + cb.w - 36 + i * 7, ay = cb.y + 29;
        ctx.beginPath(); ctx.moveTo(ax, ay - 4); ctx.lineTo(ax + 5, ay); ctx.lineTo(ax, ay + 4);
        ctx.strokeStyle = acc; ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.stroke();
      }
      ctx.restore();
    }

    // 网格 + 年份轴
    ctx.save();
    ctx.strokeStyle = 'rgba(150,175,210,0.12)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const gy = yT + (yB - yT) * i / 4;
      ctx.beginPath(); ctx.moveTo(x0, gy); ctx.lineTo(x1, gy); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(x0, yB); ctx.lineTo(x1, yB); ctx.stroke();
    ctx.font = mono(9, 500); ctx.fillStyle = C.gray; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let i = 0; i <= 9; i += 2) {
      const gx = x0 + (x1 - x0) * i / 9;
      ctx.fillText(String(2031 + i), gx, yB + 8);
      ctx.beginPath(); ctx.moveTo(gx, yB); ctx.lineTo(gx, yB + 4); ctx.stroke();
    }
    ctx.font = zh(10, 500); ctx.fillStyle = C.dim; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('装机 / 投入（推演示意）', x0, yT - 6);
    ctx.restore();

    // 两曲线间的"缺口"
    if (p > 0.05) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x0, yOf(vB(0)));
      const n = 36;
      for (let i = 0; i <= n; i++) { const x = p * i / n; ctx.lineTo(x0 + (x1 - x0) * x, yOf(vB(x))); }
      for (let i = n; i >= 0; i--) { const x = p * i / n; ctx.lineTo(x0 + (x1 - x0) * x, yOf(vA(x))); }
      ctx.closePath();
      const gg = ctx.createLinearGradient(0, yT, 0, yB);
      gg.addColorStop(0, 'rgba(255,176,106,' + (0.04 + 0.13 * gridK).toFixed(3) + ')');
      gg.addColorStop(1, 'rgba(255,176,106,0.02)');
      ctx.fillStyle = gg; ctx.fill();
      ctx.restore();
    }

    // 曲线
    const drawCurve = (fn, col, width, glow) => {
      ctx.save();
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.shadowColor = glow; ctx.shadowBlur = 10;
      ctx.strokeStyle = col; ctx.lineWidth = width;
      ctx.beginPath();
      const n = Math.max(2, Math.ceil(60 * p));
      for (let i = 0; i <= n; i++) {
        const x = p * i / n;
        const px = x0 + (x1 - x0) * x, py = yOf(fn(x));
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    };
    if (p > 0.01) {
      drawCurve(vB, warm, 3.2, 'rgba(255,176,106,0.45)');
      drawCurve(vA, acc, 3.6, 'rgba(143,182,255,0.55)');
    }

    // 头点 + 曲线名
    if (p > 0.03) {
      const ya = yOf(vA(p)), yb = yOf(vB(p));
      const pulse = 0.5 + 0.5 * Math.sin(t * 6);
      ctx.save();
      ctx.fillStyle = acc; ctx.shadowColor = acc; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.arc(curX, ya, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = warm; ctx.shadowColor = warm;
      ctx.beginPath(); ctx.arc(curX, yb, 4.4, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(143,182,255,' + (0.55 * (1 - pulse)).toFixed(3) + ')'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(curX, ya, 5 + 7 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.textBaseline = 'middle';
      ctx.font = zh(14, 700);
      if (p < 0.86) {
        ctx.textAlign = 'left';
        const tight = (yb - ya) < 24;
        ctx.fillStyle = acc; ctx.fillText('钱', curX + 11, tight ? ya - 10 : ya - 2);
        ctx.fillStyle = warm; ctx.fillText('电', curX + 11, tight ? yb + 13 : yb + 6);
      } else {
        ctx.textAlign = 'right';
        ctx.fillStyle = acc; ctx.fillText('钱 · 预算', curX - 11, ya - 14);
        ctx.fillStyle = warm; ctx.fillText('电 · 并网', curX - 11, yb + 16);
      }
      ctx.restore();
    }

    // "隔着电网"：双箭头 + 标签
    if (gridK > 0 && p > 0.3) {
      const ya = yOf(vA(p)), yb = yOf(vB(p));
      const gx = clamp(curX, x0 + 90, x1 - 40);
      const ay0 = Math.max(yT + 6, ya + 15), ay1 = Math.min(yB - 8, yb - 10);
      ctx.save();
      ctx.globalAlpha = a * gridK;
      if (ay1 - ay0 > 14) {
        ctx.strokeStyle = warm; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(gx, ay0); ctx.lineTo(gx, ay1);
        ctx.moveTo(gx - 5, ay0 + 7); ctx.lineTo(gx, ay0); ctx.lineTo(gx + 5, ay0 + 7);
        ctx.moveTo(gx - 5, ay1 - 7); ctx.lineTo(gx, ay1); ctx.lineTo(gx + 5, ay1 - 7);
        ctx.stroke();
      }
      const txt = '隔着电网';
      ctx.font = zh(14, 700);
      const tw = ctx.measureText(txt).width + 24;
      let bx = gx + 14;
      if (bx + tw > x1 - 2) bx = gx - 14 - tw;
      const by = clamp((ya + yb) / 2 - 14, yT + 4, yB - 36);
      ctx.fillStyle = 'rgba(30,20,8,0.94)';
      rr(ctx, bx, by, tw, 28, 14); ctx.fill();
      ctx.strokeStyle = warm; ctx.lineWidth = 1.2;
      rr(ctx, bx + 0.5, by + 0.5, tw - 1, 27, 14); ctx.stroke();
      ctx.fillStyle = warm; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx + tw / 2, by + 15);
      ctx.restore();
    }

    // 底部说明
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('推演示意：预算可以加，电网要一年一年建', cb.x + 24, cb.y + cb.h - 16);
    ctx.restore();
    ctx.restore();
  }

  // ================================================================ S7 示意：ITER 二期 · 进度压缩（2036 · 布鲁塞尔）
  function drawIter(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const acc = '#c9b3ff', red = '#ff8a7e', gold = '#f5c15a';
    const cb = demoFrame(t, box, a, 'ITER 二期 · 进度压缩', '2036 · 布鲁塞尔', acc);

    const x0 = cb.x + 92, x1 = cb.x + 548;
    const xOf = yr => x0 + (x1 - x0) * (yr - 2036) / 12;
    const yAxis = cb.y + 36;

    // 时间轴
    ctx.save();
    ctx.strokeStyle = 'rgba(160,180,220,0.28)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, yAxis); ctx.lineTo(x1, yAxis); ctx.stroke();
    ctx.font = mono(9, 500); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let yr = 2036; yr <= 2048; yr += 2) {
      const gx = xOf(yr);
      ctx.fillStyle = C.gray;
      ctx.fillText(String(yr), gx, yAxis + 6);
      ctx.strokeStyle = 'rgba(160,180,220,0.35)';
      ctx.beginPath(); ctx.moveTo(gx, yAxis); ctx.lineTo(gx, yAxis + 4); ctx.stroke();
    }
    ctx.restore();

    const rowLabel = (txt, yy) => {
      ctx.save();
      ctx.font = zh(13, 700); ctx.fillStyle = C.sub; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, cb.x + 22, yy);
      ctx.restore();
    };

    // ---- 行 1：原计划 12 年
    const r1y = cb.y + 62, r1h = 24;
    rowLabel('原计划', r1y + r1h / 2);
    ctx.save();
    ctx.globalAlpha = a * clamp((t - d.t0) / 0.4, 0, 1);
    ctx.fillStyle = 'rgba(150,172,205,0.30)';
    rr(ctx, x0, r1y, x1 - x0, r1h, 5); ctx.fill();
    ctx.strokeStyle = 'rgba(180,198,228,0.35)'; ctx.lineWidth = 1;
    rr(ctx, x0 + 0.5, r1y + 0.5, x1 - x0 - 1, r1h - 1, 5); ctx.stroke();
    ctx.font = zh(12, 700); ctx.fillStyle = 'rgba(220,230,246,0.85)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('12 年', (x0 + x1) / 2, r1y + r1h / 2 + 0.5);
    ctx.restore();

    // ---- 行 2：提前五年（12 → 7）
    const r2y = cb.y + 112, r2h = 34;
    rowLabel('提前五年', r2y + r2h / 2);
    const cutK = clamp((t - m.cut) / 0.35, 0, 1);
    const shrinkK = easeOut(clamp((t - m.cut - 0.1) / 0.85, 0, 1));
    const endYr = 2048 - 5 * shrinkK;
    const bx1 = xOf(endYr);
    if (cutK > 0) {
      ctx.save();
      ctx.globalAlpha = a * cutK;
      const bg = ctx.createLinearGradient(x0, 0, bx1, 0);
      bg.addColorStop(0, 'rgba(140,110,220,0.42)'); bg.addColorStop(1, 'rgba(201,179,255,0.75)');
      ctx.fillStyle = bg;
      rr(ctx, x0, r2y, bx1 - x0, r2h, 6); ctx.fill();
      ctx.strokeStyle = acc; ctx.lineWidth = 1.4;
      rr(ctx, x0 + 0.5, r2y + 0.5, bx1 - x0 - 1, r2h - 1, 6); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillRect(bx1 - 2, r2y - 4, 3, r2h + 8);
      const yrs = (endYr - 2036).toFixed(1).replace('.0', '');
      if (bx1 - x0 > 62) {
        ctx.font = zh(13, 700); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(yrs + ' 年', (x0 + bx1) / 2, r2y + r2h / 2 + 0.5);
      }
      // 被切掉的 5 年（虚框 + −5 年）
      ctx.globalAlpha = a * cutK * clamp(1 - shrinkK * 0.55, 0, 1);
      ctx.strokeStyle = 'rgba(201,179,255,0.55)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      rr(ctx, bx1 + 3, r2y + 2, Math.max(2, x1 - bx1 - 3), r2h - 4, 5); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = zh(12, 700); ctx.fillStyle = acc; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('−5 年', (bx1 + x1) / 2 + 1, r2y + r2h / 2 + 0.5);
      ctx.restore();
    }

    // 预算 +30 亿：落在行 1 与行 2 的间隙右侧
    const moneyK = easeOut(clamp((t - m.money) / 0.34, 0, 1));
    if (moneyK > 0) {
      const px = xOf(2044.1), py = (r1y + r1h + r2y) / 2 + 1;
      const bw = 122;
      ctx.save();
      ctx.globalAlpha = a * moneyK;
      ctx.translate(px, py); ctx.scale(0.82 + 0.18 * moneyK, 0.82 + 0.18 * moneyK); ctx.translate(-px, -py);
      ctx.fillStyle = 'rgba(40,30,12,0.94)';
      rr(ctx, px, py - 15, bw, 30, 15); ctx.fill();
      ctx.strokeStyle = gold; ctx.lineWidth = 1.3;
      rr(ctx, px + 0.5, py - 14.5, bw - 1, 29, 14.5); ctx.stroke();
      ctx.fillStyle = gold; ctx.beginPath(); ctx.arc(px + 15, py, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(px + 15, py, 6.8, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#3a2a08'; ctx.font = mono(11, 700); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('¥', px + 15, py + 1);
      ctx.font = zh(13, 700); ctx.fillStyle = gold; ctx.textAlign = 'left';
      ctx.fillText('预算 +30 亿', px + 32, py + 1);
      ctx.restore();
    }

    // ---- 行 3：议会吵两年（把 7 年顶成 9 年）
    const r3y = cb.y + 170, r3h = 30;
    rowLabel('议会审议', r3y + r3h / 2);
    const argueK = clamp((t - m.argue) / 0.45, 0, 1);
    const redK = easeOut(clamp((t - m.argue - 0.05) / 0.55, 0, 1));
    const pushK = clamp((t - m.argue - 0.55) / 0.55, 0, 1);
    if (argueK > 0) {
      ctx.save();
      ctx.globalAlpha = a * argueK;
      // 红条：议会 2 年（2036 → 2038）
      const rx1 = xOf(2036 + 2 * redK);
      ctx.fillStyle = 'rgba(255,120,110,0.62)';
      rr(ctx, x0, r3y, rx1 - x0, r3h, 6); ctx.fill();
      ctx.strokeStyle = red; ctx.lineWidth = 1.3;
      rr(ctx, x0 + 0.5, r3y + 0.5, Math.max(1, rx1 - x0 - 1), r3h - 1, 6); ctx.stroke();
      if (rx1 - x0 > 54) {
        ctx.font = zh(12, 700); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('吵 2 年', (x0 + rx1) / 2, r3y + r3h / 2 + 0.5);
      }
      // 紫条：7 年，从 2038 推到 2045
      if (pushK > 0) {
        ctx.globalAlpha = a * clamp(pushK * 1.6, 0, 1);
        const sx = xOf(2038), ex = xOf(2038 + 7 * easeOut(pushK));
        const bg2 = ctx.createLinearGradient(sx, 0, ex, 0);
        bg2.addColorStop(0, 'rgba(140,110,220,0.42)'); bg2.addColorStop(1, 'rgba(201,179,255,0.75)');
        ctx.fillStyle = bg2;
        rr(ctx, sx, r3y, ex - sx, r3h, 6); ctx.fill();
        ctx.strokeStyle = acc; ctx.lineWidth = 1.4;
        rr(ctx, sx + 0.5, r3y + 0.5, Math.max(1, ex - sx - 1), r3h - 1, 6); ctx.stroke();
        if (ex - sx > 62) {
          ctx.font = zh(12, 700); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('7 年', (sx + ex) / 2, r3y + r3h / 2 + 0.5);
        }
      }
      ctx.restore();
    }

    // 结论行：提前 5 年 − 议会 2 年 = 净提前 3 年
    const f3 = clamp((t - m.argue - 0.9) / 0.4, 0, 1);
    ctx.save();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let fx = cb.x + 24;
    const fy = cb.y + 242;
    const part = (txt, col, k, font) => {
      if (k <= 0) return;
      ctx.save();
      const e = easeOut(clamp(k, 0, 1));
      ctx.globalAlpha = a * clamp(k * 1.5, 0, 1);
      ctx.font = font; ctx.fillStyle = col;
      ctx.fillText(txt, fx + (1 - e) * 8, fy);
      fx += ctx.measureText(txt).width + 8;
      ctx.restore();
    };
    part('提前 5 年', acc, cutK, zh(20, 700));
    part('−', C.gray, argueK, zh(18, 500));
    part('议会 2 年', red, argueK, zh(20, 700));
    part('=', C.gray, f3, zh(18, 500));
    part('净提前 3 年', gold, f3, zh(22, 700));
    ctx.restore();

    // 底部说明
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('推演设定：压缩工期 5 年，议会审批再占 2 年；工程规模参照 ITER 二期', cb.x + 24, cb.y + cb.h - 16);
    ctx.restore();
    ctx.restore();
  }

  // ================================================================ S9 示意：阿布扎比微网 · 总闸（2042 · 阿联酋）
  function drawSwitch(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const acc = '#f5c15a', src = '#ff8a7e', ok = '#8fe3a6', red = '#ff8a7e';
    const cb = demoFrame(t, box, a, '阿布扎比微网 · 总闸在谁手里', '2042 · 阿联酋', acc);

    const cx = cb.x + 300, cy = cb.y + 156;
    const swW = 128, swH = 96;
    const nh = 54;
    const rNodeX = cb.x + 474;
    const busL = cb.x + 196, busR = cb.x + 408;
    const wireEdgeL = cb.x + 126;

    const sources = [
      { y: cb.y + 82, ttl: '光伏', key: 'pv' },
      { y: cb.y + 212, ttl: '储能', key: 'bat' }
    ];
    const loads = [
      { y: cb.y + 54, ttl: '淡化厂', key: 'water' },
      { y: cb.y + 148, ttl: '铝厂', key: 'alu' },
      { y: cb.y + 242, ttl: '算力中心', key: 'dc' }
    ];
    const totalNodes = sources.length + loads.length;
    const nodeOn = i => clamp((t - m.on - 0.3 - i * 0.14) / 0.32, 0, 1);
    const whoK = clamp((t - m.who) / 0.35, 0, 1);
    const onK = clamp((t - m.on) / 0.36, 0, 1);
    const onE = easeOut(onK);

    // 栏目小标
    ctx.save();
    ctx.font = zh(11, 700); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,138,126,0.88)';
    ctx.fillText('中国承建 · 电源', cb.x + 22, cb.y + 16);
    ctx.fillStyle = 'rgba(245,193,90,0.92)'; ctx.textAlign = 'right';
    ctx.fillText('本地用电 · 负荷', rNodeX + 106, cb.y + 16);
    ctx.restore();

    // ---- 导线
    const wk = clamp((t - d.t0) / 0.45, 0, 1);
    const wireCol = 'rgba(160,185,225,0.42)';
    const wire = (pts, alpha) => {
      if (alpha <= 0) return;
      ctx.save();
      ctx.globalAlpha = a * alpha;
      ctx.strokeStyle = wireCol; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
      ctx.stroke();
      ctx.restore();
    };
    for (let i = 0; i < sources.length; i++) wire([wireEdgeL, sources[i].y, busL, sources[i].y], wk);
    wire([busL, sources[0].y, busL, sources[1].y], wk);
    wire([busL, cy, cx - swW / 2, cy], wk);
    wire([cx + swW / 2, cy, busR, cy], wk);
    wire([busR, loads[0].y, busR, loads[loads.length - 1].y], wk);
    for (let i = 0; i < loads.length; i++) wire([busR, loads[i].y, rNodeX, loads[i].y], wk);

    // 通电后导线变暖 + 流动光点
    if (onE > 0) {
      ctx.save();
      ctx.globalAlpha = a * onE * 0.5;
      ctx.strokeStyle = acc; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(wireEdgeL, sources[0].y); ctx.lineTo(busL, sources[0].y);
      ctx.moveTo(wireEdgeL, sources[1].y); ctx.lineTo(busL, sources[1].y);
      ctx.moveTo(busL, sources[0].y); ctx.lineTo(busL, sources[1].y);
      ctx.moveTo(busL, cy); ctx.lineTo(cx - swW / 2, cy);
      ctx.moveTo(cx + swW / 2, cy); ctx.lineTo(busR, cy);
      ctx.moveTo(busR, loads[0].y); ctx.lineTo(busR, loads[loads.length - 1].y);
      for (let i = 0; i < loads.length; i++) { ctx.moveTo(busR, loads[i].y); ctx.lineTo(rNodeX, loads[i].y); }
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const pulse = (x, y, r) => {
        ctx.fillStyle = '#ffe6a8';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(245,193,90,0.35)';
        ctx.beginPath(); ctx.arc(x, y, r * 2.4, 0, Math.PI * 2); ctx.fill();
      };
      for (let i = 0; i < 8; i++) {
        const ph = (t * 0.95 + i * 0.17) % 1;
        const si = i % sources.length, li = i % loads.length;
        ctx.globalAlpha = a * onE * Math.sin(ph * Math.PI) * 0.9;
        // 源 → 母线
        pulse(lerp(wireEdgeL, busL, ph), sources[si].y, 2.2);
        // 母线 → 总闸
        pulse(lerp(busL, cx - swW / 2, ph), cy, 2.2);
        // 总闸 → 母线
        pulse(lerp(cx + swW / 2, busR, (ph + 0.35) % 1), cy, 2.2);
        // 母线 → 负荷
        pulse(lerp(busR, rNodeX, ph), loads[li].y, 2.4);
      }
      ctx.restore();
    }

    // ---- 节点
    const icon = (kind, tt, e) => {
      ctx.lineWidth = 1.7; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (kind === 'pv') {
        ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
        for (let i = 0; i < 8; i++) {
          const aa = i * Math.PI / 4 + (e > 0 ? tt * 0.5 : 0);
          ctx.beginPath(); ctx.moveTo(Math.cos(aa) * 8, Math.sin(aa) * 8); ctx.lineTo(Math.cos(aa) * 11, Math.sin(aa) * 11); ctx.stroke();
        }
      } else if (kind === 'bat') {
        ctx.strokeRect(-10, -7, 18, 14);
        ctx.fillRect(8, -3, 2.6, 6);
        for (let i = 0; i < 3; i++) {
          const kk = clamp(e * 1.5 - i * 0.22, 0, 1);
          ctx.fillRect(-8 + i * 5.2, 5 - 10 * (0.3 + 0.7 * kk), 3.8, 10 * (0.3 + 0.7 * kk));
        }
      } else if (kind === 'water') {
        ctx.beginPath();
        ctx.moveTo(0, -11); ctx.bezierCurveTo(8, -2, 8, 8, 0, 9); ctx.bezierCurveTo(-8, 8, -8, -2, 0, -11);
        ctx.closePath(); ctx.fill();
      } else if (kind === 'alu') {
        for (let r = 0; r < 3; r++) ctx.fillRect(-11 + r * 2.5, 5 - r * 6, 22 - r * 5, 5);
      } else if (kind === 'dc') {
        for (let r = 0; r < 3; r++) {
          ctx.strokeRect(-11, -10 + r * 7, 22, 5);
          ctx.beginPath(); ctx.arc(8, -7.5 + r * 7, 1.1, 0, Math.PI * 2); ctx.fill();
        }
      }
    };
    const drawNode = (x, y, w, h, ttl, ic, bK, litK, col) => {
      if (bK <= 0) return;
      const e = easeOut(clamp(litK, 0, 1));
      ctx.save();
      ctx.globalAlpha = a * clamp(bK * 1.5, 0, 1);
      if (e > 0) {
        ctx.save();
        ctx.globalAlpha = a * bK * e * 0.6;
        ctx.shadowColor = col; ctx.shadowBlur = 16;
        ctx.fillStyle = col + '3a';
        rr(ctx, x, y - h / 2, w, h, 9); ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = e > 0 ? 'rgba(14,22,36,0.86)' : 'rgba(10,16,26,0.62)';
      rr(ctx, x, y - h / 2, w, h, 9); ctx.fill();
      ctx.strokeStyle = e > 0 ? col : 'rgba(150,175,210,0.26)';
      ctx.lineWidth = e > 0 ? 1.6 : 1;
      rr(ctx, x + 0.5, y - h / 2 + 0.5, w - 1, h - 1, 9); ctx.stroke();
      ctx.save();
      ctx.translate(x + 26, y);
      ctx.globalAlpha = a * clamp(bK * 1.5, 0, 1) * (0.45 + 0.55 * e);
      ctx.strokeStyle = e > 0 ? col : 'rgba(170,190,220,0.72)';
      ctx.fillStyle = e > 0 ? col : 'rgba(170,190,220,0.72)';
      icon(ic, t, e);
      ctx.restore();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = zh(13, 700);
      ctx.fillStyle = e > 0 ? C.text : 'rgba(190,204,224,0.78)';
      ctx.fillText(ttl, x + 48, y + 1);
      ctx.restore();
    };
    for (let i = 0; i < sources.length; i++) {
      const s = sources[i];
      drawNode(cb.x + 22, s.y, 104, nh, s.ttl, s.key,
        clamp((t - d.t0 - 0.02 - i * 0.06) / 0.32, 0, 1), nodeOn(i), src);
    }
    for (let i = 0; i < loads.length; i++) {
      const l = loads[i];
      drawNode(rNodeX, l.y, 106, nh, l.ttl, l.key,
        clamp((t - d.t0 - 0.12 - i * 0.06) / 0.32, 0, 1), nodeOn(sources.length + i), acc);
    }

    // ---- 总闸面板
    const boxX = cx - swW / 2, boxY = cy - swH / 2;
    ctx.save();
    ctx.globalAlpha = a * clamp((t - d.t0 - 0.1) / 0.35, 0, 1);
    if (whoK > 0 && onE < 0.6) {
      const pl = 0.5 + 0.5 * Math.sin(t * 4.6);
      ctx.save();
      ctx.globalAlpha = a * whoK * (0.3 + 0.5 * pl);
      ctx.strokeStyle = acc; ctx.lineWidth = 2;
      rr(ctx, boxX - 7, boxY - 7, swW + 14, swH + 14, 15); ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(9,14,24,0.95)';
    rr(ctx, boxX, boxY, swW, swH, 12); ctx.fill();
    ctx.strokeStyle = onK > 0.5 ? ok : (whoK > 0 ? acc : 'rgba(170,190,225,0.38)');
    ctx.lineWidth = 1.6;
    rr(ctx, boxX + 0.5, boxY + 0.5, swW - 1, swH - 1, 12); ctx.stroke();
    ctx.font = zh(11, 700); ctx.fillStyle = C.gray; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('总闸', boxX + 13, boxY + 11);

    // 闸刀
    const pvX = boxX + 24, pvY = cy + 12, levL = swW - 46;
    const ang = -0.72 * (1 - onE);
    const tipX = pvX + Math.cos(ang) * levL, tipY = pvY + Math.sin(ang) * levL;
    ctx.fillStyle = 'rgba(160,185,225,0.8)';
    ctx.beginPath(); ctx.arc(pvX, pvY, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = onE > 0.8 ? ok : 'rgba(160,185,225,0.5)';
    ctx.beginPath(); ctx.arc(pvX + levL, pvY, 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = onE > 0.5 ? ok : (whoK > 0 ? acc : '#c8d6ee');
    ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(pvX, pvY); ctx.lineTo(tipX, tipY); ctx.stroke();
    ctx.fillStyle = '#0b1220'; ctx.strokeStyle = onE > 0.5 ? ok : (whoK > 0 ? acc : '#c8d6ee'); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(tipX, tipY, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // 闭合瞬间火花
    if (onK > 0.55 && onK < 1) {
      const sp = Math.sin(clamp((onK - 0.55) / 0.45, 0, 1) * Math.PI);
      ctx.save();
      ctx.globalAlpha = a * sp;
      ctx.strokeStyle = '#ffe6a8'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
      const cxp = pvX + levL;
      for (let i = 0; i < 6; i++) {
        const aa = -Math.PI * 0.85 + i * 0.5;
        const r0 = 8, r1 = 14 + 6 * Math.abs(Math.sin(i * 2.1 + t * 24));
        ctx.beginPath();
        ctx.moveTo(cxp + Math.cos(aa) * r0, pvY + Math.sin(aa) * r0);
        ctx.lineTo(cxp + Math.cos(aa) * r1, pvY + Math.sin(aa) * r1);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();

    // 纳税标签：想卡在闸口，被电流弹开
    const taxK = clamp((t - m.on + 0.2) / 0.25, 0, 1);
    if (taxK > 0) {
      const deflect = easeOut(clamp((t - m.on - 0.15) / 0.5, 0, 1));
      ctx.save();
      ctx.globalAlpha = a * taxK * (1 - deflect * 0.78);
      ctx.translate(442 + deflect * 18, 274 - deflect * 18);
      ctx.rotate(deflect * 0.55);
      ctx.fillStyle = 'rgba(60,18,18,0.94)';
      rr(ctx, -16, -11, 32, 22, 6); ctx.fill();
      ctx.strokeStyle = red; ctx.lineWidth = 1.3; rr(ctx, -15.5, -10.5, 31, 21, 6); ctx.stroke();
      ctx.font = zh(12, 700); ctx.fillStyle = red; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('税', 0, 1);
      ctx.restore();
    }

    // 总闸下方状态
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const stY = boxY + swH + 19;
    if (onE < 0.5) {
      const blink = 0.55 + 0.45 * Math.abs(Math.sin(t * 3.2));
      ctx.font = zh(13, 700);
      ctx.fillStyle = whoK > 0 ? 'rgba(245,193,90,' + (0.55 + 0.45 * blink).toFixed(3) + ')' : 'rgba(170,185,210,0.65)';
      ctx.fillText(whoK > 0 ? '开关，在谁手里？' : '总闸 · 断开', cx, stY);
    } else {
      ctx.font = zh(13, 700); ctx.fillStyle = ok;
      ctx.fillText('加税，也挡不住', cx, stY);
    }
    ctx.restore();

    // 底部说明
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('推演设定：源—储—荷微网 + 一个总闸；税在外，开关在内', cb.x + 24, cb.y + cb.h - 16);
    ctx.restore();
    ctx.restore();
  }

  // ================================================================ S10 示意：内罗毕微网 · 灯先亮了（2045 · 肯尼亚）
  function drawMicrogrid(t, d, box, a) {
    const m = d.marks;
    const slide = (1 - easeOut(clamp((t - d.t0) / 0.34, 0, 1))) * 28;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(slide, 0);
    const acc = '#8fe3a6', red = '#ff8a7e';
    const cb = demoFrame(t, box, a, '离网微网 · 灯先亮了', '2045 · 内罗毕', acc);

    const COLS = 11, ROWS = 8, N = COLS * ROWS;
    const gx0 = cb.x + 48, gy0 = cb.y + 78, gdx = 26, gdy = 25;
    const rx = cb.x + 478;
    const p = clamp((t - (m.on + 0.25)) / (m.count + 0.25 - m.on - 0.25), 0, 1);
    const pp = p * 1.06;

    // 点阵点亮矩阵（从左下角起按列向右上扫）
    const lk = [];
    let litDots = 0;
    for (let r = 0; r < ROWS; r++) {
      lk.push([]);
      for (let c = 0; c < COLS; c++) {
        const idx = c * ROWS + (ROWS - 1 - r);
        const th = idx / (N - 1);
        const k = clamp((pp - th) / (1.9 / N), 0, 1);
        lk[r].push(k);
        if (k >= 0.5) litDots++;
      }
    }

    // 顶部状态：大电网还没到 → 灯先亮
    const cntK = clamp((t - m.count) / 0.32, 0, 1);
    ctx.save();
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    if (cntK < 1) {
      ctx.globalAlpha = a * (1 - cntK);
      ctx.font = zh(13, 700); ctx.fillStyle = C.gray;
      ctx.fillText('灯，在等大电网', cb.x + 26, cb.y + 26);
    }
    if (cntK > 0) {
      ctx.globalAlpha = a * cntK;
      ctx.font = zh(13, 700); ctx.fillStyle = acc;
      ctx.fillText('没等电网，灯先亮了', cb.x + 26, cb.y + 26);
    }
    ctx.globalAlpha = a * 0.8;
    ctx.strokeStyle = 'rgba(160,185,220,0.34)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(cb.x + 196, cb.y + 26); ctx.lineTo(cb.x + 344, cb.y + 26); ctx.stroke();
    ctx.setLineDash([]);
    // 大电网还没接上：末端一个红色 ✕
    ctx.strokeStyle = red; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cb.x + 348, cb.y + 21); ctx.lineTo(cb.x + 358, cb.y + 31);
    ctx.moveTo(cb.x + 358, cb.y + 21); ctx.lineTo(cb.x + 348, cb.y + 31);
    ctx.stroke();
    ctx.restore();

    // 分隔线
    ctx.save();
    ctx.globalAlpha = a * 0.7;
    ctx.strokeStyle = 'rgba(160,180,215,0.14)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cb.x + 362, cb.y + 40); ctx.lineTo(cb.x + 362, cb.y + 286); ctx.stroke();
    ctx.restore();

    // 点阵连线（相邻已亮才显）
    ctx.save();
    ctx.lineCap = 'round';
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const k = lk[r][c];
        if (k <= 0) continue;
        const x = gx0 + c * gdx, y = gy0 + r * gdy;
        if (c > 0) {
          const k2 = lk[r][c - 1];
          const a2 = Math.min(k, k2);
          if (a2 > 0) {
            ctx.globalAlpha = a * 0.36 * a2;
            ctx.strokeStyle = acc; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(x - gdx, y); ctx.lineTo(x, y); ctx.stroke();
          }
        }
        if (r > 0) {
          const k2 = lk[r - 1][c];
          const a2 = Math.min(k, k2);
          if (a2 > 0) {
            ctx.globalAlpha = a * 0.36 * a2;
            ctx.strokeStyle = acc; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(x, y - gdy); ctx.lineTo(x, y); ctx.stroke();
          }
        }
      }
    }
    ctx.restore();

    // 点阵
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = gx0 + c * gdx, y = gy0 + r * gdy, k = lk[r][c];
        ctx.save();
        if (k <= 0) {
          ctx.globalAlpha = a * 0.55;
          ctx.strokeStyle = 'rgba(150,175,210,0.42)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(x, y, 4.4, 0, Math.PI * 2); ctx.stroke();
        } else {
          const e = easeOut(k);
          const pop = 1 + 0.55 * Math.sin(Math.min(1, k) * Math.PI);
          ctx.globalAlpha = a * e;
          ctx.shadowColor = acc; ctx.shadowBlur = 9;
          ctx.fillStyle = acc;
          ctx.beginPath(); ctx.arc(x, y, 4.6 * pop, 0, Math.PI * 2); ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(255,255,255,' + (0.5 + 0.5 * (1 - e)).toFixed(3) + ')';
          ctx.beginPath(); ctx.arc(x, y, 1.7, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    }

    // ---- 右侧计数器：第一次有电的人
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(13, 600); ctx.fillStyle = C.gray;
    ctx.fillText('第一次有电的人', rx, cb.y + 58);

    const cur = 6.8 * p;
    const numTxt = cur.toFixed(1);
    ctx.font = mono(46, 700);
    const nw = ctx.measureText(numTxt).width;
    ctx.font = zh(24, 700);
    const uw = ctx.measureText('亿').width;
    const total = nw + 8 + uw;
    const sx = rx - total / 2;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = mono(46, 700);
    ctx.fillStyle = p > 0.985 ? acc : C.text;
    ctx.shadowColor = p > 0.985 ? acc : 'transparent'; ctx.shadowBlur = p > 0.985 ? 14 : 0;
    ctx.fillText(numTxt, sx, cb.y + 118);
    ctx.shadowBlur = 0;
    ctx.font = zh(24, 700); ctx.fillStyle = p > 0.985 ? acc : C.sub;
    ctx.fillText('亿', sx + nw + 8, cb.y + 116);
    ctx.restore();

    ctx.font = zh(11, 500); ctx.fillStyle = C.gray;
    ctx.fillText('撒哈拉以南 · 推演估算', rx, cb.y + 152);

    // 进度条
    const barW = 150, barX = rx - barW / 2, barY = cb.y + 176;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    rr(ctx, barX, barY, barW, 6, 3); ctx.fill();
    if (p > 0) {
      const bg = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      bg.addColorStop(0, 'rgba(143,227,166,0.55)'); bg.addColorStop(1, acc);
      ctx.fillStyle = bg;
      rr(ctx, barX, barY, Math.max(4, barW * p), 6, 3); ctx.fill();
    }
    ctx.restore();

    // 微网计数
    ctx.save();
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('已点亮微网', rx, cb.y + 214);
    ctx.font = mono(18, 700); ctx.fillStyle = litDots > 0 ? C.text : C.gray;
    ctx.fillText(litDots + ' / ' + N, rx, cb.y + 240);
    ctx.restore();

    // 底部说明
    ctx.save();
    ctx.globalAlpha = a * 0.85;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = zh(12, 500); ctx.fillStyle = C.gray;
    ctx.fillText('推演估算：离网微网 + 储能，先覆盖撒哈拉以南无电人口', cb.x + 24, cb.y + cb.h - 16);
    ctx.restore();
    ctx.restore();
  }

  function drawDemos(t) {
    const list = TL.demos || [];
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      const a = inWindow(t, d.t0, d.t1, 0.3, 0.26);
      if (a <= 0) continue;
      const box = demoBoxOf(d);
      if (d.kind === 'tokamak') drawTokamak(t, d, box, a);
      else if (d.kind === 'tritium') drawTritium(t, d, box, a);
      else if (d.kind === 'qcurve') drawQCurve(t, d, box, a);
      else if (d.kind === 'ring') drawRing(t, d, box, a);
      else if (d.kind === 'choke') drawChoke(t, d, box, a);
      else if (d.kind === 'firstwall') drawFirstwall(t, d, box, a);
      else if (d.kind === 'heavywater') drawHeavywater(t, d, box, a);
      else if (d.kind === 'tape') drawTape(t, d, box, a);
      else if (d.kind === 'tbr') drawTbr(t, d, box, a);
      else if (d.kind === 'cheap') drawCheap(t, d, box, a);
      else if (d.kind === 'tariff') drawTariff(t, d, box, a);
      else if (d.kind === 'catchup') drawCatchup(t, d, box, a);
      else if (d.kind === 'iter') drawIter(t, d, box, a);
      else if (d.kind === 'switch') drawSwitch(t, d, box, a);
      else if (d.kind === 'microgrid') drawMicrogrid(t, d, box, a);
    }
  }

  function drawCards(t) {
    ctx.save();
    ctx.translate((CAM.shakeX || 0) * 0.6, (CAM.shakeY || 0) * 0.6);
    for (const c of TL.cards) {
      switch (c.kind) {
        case 'hook': drawHook(t, c); break;
        case 'maintitle': drawMainTitle(t, c); break;
        case 'compare': drawCompare(t, c); break;
        case 'verify': drawVerify(t, c); break;
        case 'assess': drawAssess(t, c); break;
        case 'branches': drawBranches(t, c); break;
        case 'title': drawTitleCard(t, c); break;
        case 'chapter': drawChapter(t, c); break;
        case 'note': drawNote(t, c); break;
        case 'versus': drawVersus(t, c); break;
        case 'numbers': drawNumbers(t, c); break;
        case 'ledger': drawLedger(t, c); break;
        case 'number': drawNumberCard(t, c); break;
        case 'quote': drawQuote(t, c); break;
        case 'real': drawReal(t, c); break;
        case 'disclaimer': drawDisclaimer(t, c); break;
        case 'tribute': drawTribute(t, c); break;
        case 'tribute2': drawTribute2(t, c); break;
        case 'refs': drawRefs(t, c); break;
        case 'end': drawEnd(t, c); break;
      }
    }
    ctx.restore();
  }

  // ================================================================ 故障 / 白闪
  function drawGlitch(t, frame) {
    let on = 0;
    for (const [a, b] of TL.fx.glitch) if (t >= a && t <= b) on = Math.max(on, inWindow(t, a, b, 0.1, 0.2));
    if (on <= 0) return;
    ctx.save();
    for (let i = 0; i < 7; i++) {
      const y = Math.floor(rnd(frame * 11.3 + i * 3.1) * H);
      const h = 8 + Math.floor(rnd(frame * 7.7 + i) * 70);
      const dx = (rnd(frame * 5.1 + i * 9.3) - 0.5) * 90;
      ctx.drawImage(cv, 0, y, W, h, dx, y, W, h);
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.18 * on;
    ctx.drawImage(cv, 7, 0);
    ctx.drawImage(cv, -7, 3);
    ctx.restore();
    // 文字
    ctx.save();
    ctx.globalAlpha = on * (0.75 + 0.25 * Math.sin(t * 40));
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = mono(64, 700); ctx.fillStyle = '#ffd9a0';
    ctx.fillText('SIGNAL LOST', W / 2, H / 2 - 20);
    ctx.font = zh(30, 700); ctx.fillStyle = C.text;
    ctx.fillText('通讯中断', W / 2, H / 2 + 44);
    ctx.restore();
  }

  // 闪光：[t, 时长, 峰值alpha, 类型 white|red|amber]
  function drawFlash(t) {
    let fl = TL.fx.flashes || [];
    for (const d of (TL.demos || [])) { if (d.flashes && d.flashes.length) fl = fl.concat(d.flashes); }
    for (let i = 0; i < fl.length; i++) {
      const ft = fl[i][0], d = fl[i][1];
      const peak = fl[i][2] === undefined ? 0.5 : fl[i][2];
      const kind = fl[i][3] || 'white';
      if (t < ft || t > ft + d) continue;
      const k = 1 - (t - ft) / d;
      ctx.save();
      ctx.globalAlpha = peak * k * k * k;
      ctx.fillStyle = kind === 'red' ? '#ff2a2a' : (kind === 'amber' ? '#ffb347' : '#ffffff');
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  // 警报频闪：[t0, t1, 频率Hz] 红色边缘脉冲
  function drawAlert(t) {
    const al = TL.fx.alerts || [];
    for (let i = 0; i < al.length; i++) {
      const t0 = al[i][0], t1 = al[i][1], hz = al[i][2] || 2;
      if (t < t0 || t > t1) continue;
      const a = inWindow(t, t0, t1, 0.3, 0.3);
      const pulse = 0.5 + 0.5 * Math.sin(2 * Math.PI * hz * (t - t0) - Math.PI / 2);
      const k = a * (0.25 + 0.75 * pulse);
      ctx.save();
      const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.30, W / 2, H / 2, H * 0.95);
      g.addColorStop(0, 'rgba(255,30,30,0)');
      g.addColorStop(1, `rgba(255,30,30,${0.42 * k})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      // 扫描线
      ctx.globalAlpha = 0.10 * k;
      ctx.fillStyle = '#ff4a4a';
      for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 1);
      ctx.restore();
    }
  }

  // 大字脉冲光晕（章节卡 / 数字卡）
  function pulseGlow(t, x, y, r, color) {
    const p = 0.5 + 0.5 * Math.sin(t * 5.2);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color.replace('ALPHA', (0.30 + 0.25 * p).toFixed(3)));
    g.addColorStop(1, color.replace('ALPHA', '0'));
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.restore();
  }

  // ================================================================ 主渲染
  function renderAt(t) {
    const frame = Math.round(t * FPS);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#04060a'; ctx.fillRect(0, 0, W, H);   // 清屏，避免交叉淡化时残留上一帧

    camAt(t);
    const mapAlpha = clamp((t - 0.15) / 0.9, 0, 1);

    // 世界视图窗口（美国视角 / 各国立场）：与主图交叉淡化，不硬切
    let wv = 0;
    for (const w of (TL.worldView || [])) {
      wv = Math.max(wv, inWindow(t, w[0], w[1], 0.5, 0.5));
    }
    // 两条淡化曲线故意重叠：中段两者都不低于 0.6，避免交叉淡化时整屏发黑
    const wvMain = 1 - wv * wv;
    const wvWorld = Math.pow(wv, 0.75);

    // ---- 主图（淡出阶段仍需绘制）
    if (mapAlpha > 0 && wv < 1) {
      // 地图先画到离屏画布，再合成（便于运动模糊与故障效果）
      const main = ctx;
      ctx = mctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      drawBase(t);
      drawFaction(t);
      drawProvinces(t);
      drawScenePulse(t);
      drawLabels(t);
      drawRadars(t);
      drawClashes(t);
      drawArrows(t);
      drawArcs(t);
      drawBlasts(t);
      drawCallouts(t);
      drawAsh(t);
      ctx = main;

      // 运动模糊：镜头高速移动/变焦时多次叠加
      const [vx, vy, vz] = camVelocity(t);
      const speed = Math.hypot(vx, vy);
      const zoomSpeed = Math.abs(vz);
      ctx.save();
      ctx.globalAlpha = wvMain;
      if (speed > 8 || zoomSpeed > 0.02) {
        const n = 8;
        const vx0 = vx * 0.75, vy0 = vy * 0.75;
        const vz0 = Math.max(-0.11, Math.min(0.11, vz));
        for (let i = 0; i < n; i++) {
          const k = i / (n - 1);
          const ox = -vx0 * k, oy = -vy0 * k;
          const zs = 1 - vz0 * k * 1.5;
          ctx.globalAlpha = (i === 0 ? 1 : 0.34 / i) * wvMain;
          if (zs !== 1) {
            const sw = W * zs, sh = H * zs;
            ctx.drawImage(mapCv, (W - sw) / 2 + ox, (H - sh) / 2 + oy, sw, sh);
          } else {
            ctx.drawImage(mapCv, ox, oy);
          }
        }
        ctx.globalAlpha = wvMain;
      } else {
        ctx.drawImage(mapCv, 0, 0);
      }
      ctx.restore();

      if (mapAlpha < 1) {
        ctx.save();
        ctx.globalAlpha = 1 - mapAlpha;
        ctx.fillStyle = '#04060a'; ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
    } else if (wv <= 0) {
      ctx.fillStyle = '#04060a'; ctx.fillRect(0, 0, W, H);
    }

    // ---- 世界视图（与主图交叉淡化 + 自身运动模糊）
    if (wv > 0) {
      const main = ctx;
      ctx = wctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      drawWorld(t);
      ctx = main;
      const [wx, wy, wz] = wcamVelocity(t);
      const wspeed = Math.hypot(wx, wy);
      const wzoom = Math.abs(wz);
      ctx.save();
      ctx.globalAlpha = wvWorld;
      if (wspeed > 8 || wzoom > 0.02) {
        const n = 28;
        const bl = Math.min(wspeed * 1.5, 80);           // 模糊长度封顶，避免整屏拖影
        const ux = wspeed > 0.01 ? wx / wspeed : 0, uy = wspeed > 0.01 ? wy / wspeed : 0;
        for (let i = 0; i < n; i++) {
          const k = i / (n - 1);
          const ox = -ux * bl * k, oy = -uy * bl * k;
          const zs = 1 - wz * k * 2.0;                   // 变焦分量：与主图同样的处理
          ctx.globalAlpha = wvWorld / (i + 1);           // 1/(i+1) = 等权平均，得到连续的运动模糊
          if (Math.abs(zs - 1) > 1e-4) {
            const sw = W * zs, sh = H * zs;
            ctx.drawImage(wCv, (W - sw) / 2 + ox, (H - sh) / 2 + oy, sw, sh);
          } else {
            ctx.drawImage(wCv, ox, oy);
          }
        }
      } else {
        ctx.drawImage(wCv, 0, 0);
      }
      ctx.restore();
      drawActorText(t);
      drawUsLines(t);
    }

    drawAlert(t);

    // 真实历史段去饱和
    const ds = keyframePair(TL.fx.desat, t);
    if (ds > 0 && mapAlpha > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'saturation';
      ctx.globalAlpha = ds;
      ctx.fillStyle = 'hsl(0,0%,50%)';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    drawGrainVignette(t, frame);

    const hudA = hudFade(t);
    if (hudA > 0) {
      ctx.save();
      ctx.globalAlpha = hudA;
      drawHudTopLeft(t);
      drawHudTopRight(t);
      drawLog(t);
      drawPanel(t);
      drawSource(t);
      drawCountdown(t);
      ctx.restore();
    }

    drawDialogs(t);
    drawSpeakerWindow(t);
    drawDemos(t);
    drawCards(t);
    drawWave(t);
    drawProgress(t);
    drawFlash(t);
    drawGlitch(t, frame);
  }

  window.renderAt = renderAt;
  window.renderFrame = function (i) { renderAt(i / FPS); return true; };
  // 质检用：返回该时刻的运动模糊状态（像素/帧 与 缩放速度），用于全片逐帧审计
  window.blurAt = function (t) {
    const [vx, vy, vz] = camVelocity(t);
    const [wx, wy, wz] = wcamVelocity(t);
    let wv = 0;
    for (const w of (TL.worldView || [])) wv = Math.max(wv, inWindow(t, w[0], w[1], 0.5, 0.5));
    return {
      main: Math.hypot(vx, vy) > 8 || Math.abs(vz) > 0.02,
      world: wv > 0 && (Math.hypot(wx, wy) > 8 || Math.abs(wz) > 0.02),
      wv,
      ms: Math.hypot(vx, vy), mz: Math.abs(vz), ws: Math.hypot(wx, wy), wz: Math.abs(wz)
    };
  };
  window.READY = false;
  // 质检用：返回某时刻各阵营国旗铺贴的屏幕矩形
  window.debugFlagBox = function (t) {
    camAt(t);
    const out = {};
    for (const f of (TL.factions || [])) {
      const polys = ((GEO[f.data] || {}).polys) || [];
      if (polys.length) out[f.key] = screenBBox(bboxOfMain(polys, proj), CAM.scale, CAM.scale, CAM.tx, CAM.ty);
    }
    return out;
  };

  window.addEventListener('DOMContentLoaded', function () {
    setup();
    loadFlags().then(function () {
      renderAt(0);
      window.READY = true;
    }).catch(function (e) {
      console.error(e);
      renderAt(0);
      window.READY = true;
    });
  });
})();

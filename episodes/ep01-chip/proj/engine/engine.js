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
    return { c: proj(cl, ct), scale: camScale(cl, ct, sp), span };
  }
  function camAt(t) {
    const s = camState(t);
    const [sx, sy] = shakeAt(t);
    const z = punchAt(t);
    const scale = s.scale * (1 + z);
    CAM_PREV = { scale: CAM.scale, tx: CAM.tx, ty: CAM.ty };
    CAM = {
      scale,
      tx: W / 2 - scale * s.c[0] + sx,
      ty: centerYAt(t) - scale * s.c[1] + sy,
      span: s.span,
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
      ctx.font = mono(12, 400);
      ctx.fillStyle = C.gray;
      ctx.fillText(h.date, X + 1, 116);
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
    const bw = Math.max(w1, w2) + 72, bh = 112;
    const cx = W / 2, cy = (c.pos === 'bottom' ? H - 200 : 190) + slide;
    const x = cx - bw / 2, y = cy - bh / 2;
    ctx.fillStyle = 'rgba(9,13,22,0.92)'; ctx.fillRect(x, y, bw, bh);
    ctx.fillStyle = C.red; ctx.fillRect(x, y, 7, bh);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = zh(42, 700); ctx.fillStyle = C.text;
    ctx.fillText(c.zh, cx + 4, cy - 16);
    ctx.font = mono(14, 400); ctx.fillStyle = C.gray;
    ctx.fillText(c.en.split('').join(' '), cx + 4, cy + 30);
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
    let y = 284;
    c.groups.forEach((g, gi) => {
      const k = easeOut(clamp((t - c.t0 - 0.4 - gi * 0.32) / 0.45, 0, 1));
      if (k > 0) {
        ctx.globalAlpha = a * k;
        ctx.font = zh(24, 700); ctx.fillStyle = C.amber;
        ctx.fillText(g.head, 330, y);
        ctx.font = zh(21, 400); ctx.fillStyle = C.sub;
        g.items.forEach((it, ii) => ctx.fillText('·  ' + it, 352, y + 42 + ii * 38));
      }
      y += 42 + g.items.length * 38 + 30;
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
  function drawDialogs(t) {
    for (const d of (TL.dialogs || [])) {
      const a = inWindow(t, d.t0, d.t1, 0.22, 0.28);
      if (a <= 0) continue;
      const b = DIALOG_BADGES[d.who] || ['#4a5568', '·'];
      ctx.save();
      ctx.globalAlpha = a;
      const up = (1 - easeOut(clamp((t - d.t0) / 0.28, 0, 1))) * 10;
      const fs = W < 1600 ? 26 : 34;
      ctx.font = zh(fs, 700);
      const tw = ctx.measureText(d.text).width;
      ctx.font = zh(13, 500);
      const nw = ctx.measureText(d.name || '').width;
      const padL = 70, padR = 28;
      const bw = Math.min(Math.max(tw + padL + padR, nw + padL + padR + 30, 300), W - 120);
      const bh = 86;
      const cx = W / 2, by = H - 116 + up;
      const x = cx - bw / 2, y = by - bh;
      ctx.fillStyle = 'rgba(7,10,17,0.88)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, bw, bh, 12); else ctx.rect(x, y, bw, bh);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x + 0.5, y + 0.5, bw - 1, bh - 1, 12); else ctx.rect(x + 0.5, y + 0.5, bw - 1, bh - 1);
      ctx.stroke();
      // 国别/地区徽章（色块 + 单字，不使用图片）
      const bx = x + 38, byc = y + bh / 2;
      ctx.fillStyle = b[0];
      ctx.beginPath(); ctx.arc(bx, byc, 20, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(bx, byc, 20, 0, Math.PI * 2); ctx.stroke();
      ctx.font = zh(19, 700); ctx.fillStyle = '#fff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b[1], bx, byc + 1);
      // 角色名 + 台词
      ctx.textAlign = 'left';
      ctx.font = zh(13, 500); ctx.fillStyle = C.gray;
      ctx.fillText(d.name || '', x + padL, y + 23);
      ctx.font = zh(fs, 700); ctx.fillStyle = C.text;
      ctx.fillText(d.text, x + padL, y + 57);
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
    const fl = TL.fx.flashes || [];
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

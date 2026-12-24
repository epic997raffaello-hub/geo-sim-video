// EP02 推演时间线（v2）：假如中国先点亮人造太阳
// 形式：架空推演 · 对话体地图信息图（1280x720 / 30fps / 360s = 6:00）
// 结构：S2 立旗 → S3 三条路 → S4 第一度电 → S5 封锁 → S6 断链 → S7 追赶
//       → S8 平价 → S9 电税 → S10 账本 → S11 尾声
// 音轨：原片 BGM（108 BPM）循环铺到 360s，节拍相位 0.475s，卡片起点对齐拍点
(function () {
  const W = 1280, H = 720, FPS = 30;
  const BPM = 108, WBPM = 108, EBPM = 108;
  const DUR = 360.0;

  // ================================================================ 阵营
  const factions = [
    { key: 'gs', name: '全球南方 / 中东', data: 'gs', fill: 'rgba(196,164,66,0.28)', edge: 'rgba(240,210,130,0.85)', edgeW: 1.3, glow: 'rgba(255,214,120,0.18)' },
    { key: 'jp', name: '日本', data: 'jp', fill: 'rgba(60,170,190,0.34)', edge: 'rgba(150,235,245,0.90)', edgeW: 1.5, glow: 'rgba(90,210,230,0.22)' },
    { key: 'eu', name: '欧洲', data: 'eu', fill: 'rgba(140,90,210,0.36)', edge: 'rgba(200,170,255,0.92)', edgeW: 1.8, glow: 'rgba(170,120,255,0.26)' },
    { key: 'us', name: '美国', data: 'usa', fill: 'rgba(60,110,220,0.38)', edge: 'rgba(140,180,255,0.95)', edgeW: 2.0, glow: 'rgba(90,140,255,0.28)' },
    { key: 'cn', name: '中国', data: 'china', fill: 'rgba(205,55,60,0.44)', edge: 'rgba(255,140,140,0.95)', edgeW: 2.2, glow: 'rgba(255,90,90,0.30)' }
  ];

  // ================================================================ 镜头
  // 每段: [holdStart, holdEnd, lon, lat, span, viaSpan?]
  const SEG = [
    [0,      7.5,    30,      12,    310],        // 免责：全球
    [8.0,    15.2,   42,      22,    275],        // 片头
    [16.6,   50.6,   117.27,  31.86, 24],         // 合肥 2026
    [52.6,   71.3,   30,      12,    310],        // 全球 · 三条路
    [73.2,   116.6,  117.27,  31.86, 24],         // 合肥 2027–2030
    [118.2,  129.0,  -77.04,  38.90, 20, 300],    // 华盛顿 2031
    [130.4,  145.6,  4.35,    50.85, 18, 200],    // 布鲁塞尔 2031
    [147.3,  152.9,  139.69,  35.69, 17, 280],    // 东京 2031
    [154.6,  162.6,  77.21,   28.61, 17, 200],    // 新德里 2031
    [164.3,  198.5,  117.27,  31.86, 24, 240],    // 合肥 2032
    [200.2,  205.8,  139.69,  35.69, 17, 180],    // 东京 2032
    [207.6,  219.2,  -77.04,  38.90, 20, 300],    // 华盛顿 2036
    [221.0,  229.3,  4.35,    50.85, 18, 200],    // 布鲁塞尔 2036
    [231.0,  238.9,  139.69,  35.69, 17, 280],    // 东京 2036
    [240.8,  245.9,  77.21,   28.61, 17, 200],    // 新德里 2038
    [247.7,  285.2,  60,      25,    300],        // 全球 · 平价
    [287.0,  298.9,  4.35,    50.85, 18],         // 布鲁塞尔 2042
    [300.6,  305.8,  -77.04,  38.90, 20, 200],    // 华盛顿 2042
    [307.6,  315.7,  54.37,   24.45, 18, 240],    // 阿布扎比 2042
    [317.4,  319.9,  4.35,    50.85, 18, 200],    // 布鲁塞尔 2042
    [321.6,  326.6,  36.82,   -1.29, 17, 240],    // 内罗毕 2045
    [328.8,  359.6,  30,      12,    310]         // 尾声 · 全球
  ];
  const cam = [];
  (function buildCam() {
    // 每段 hold 内不再完全静止：缓慢推近（局部 10% / 全球 3.5%）并轻微横移，形成持续呼吸
    let last = null;
    for (let i = 0; i < SEG.length; i++) {
      const s = SEG[i];
      const local = s[4] < 150;
      const span0 = s[4];
      const span1 = s[4] * (local ? 0.905 : 0.968);
      const dir = i % 2 ? 1 : -1;
      const lon1 = s[2] + dir * s[4] * (local ? 0.014 : 0.004);
      const lat1 = s[3] - dir * s[4] * (local ? 0.007 : 0.002);
      if (i === 0) {
        cam.push({ t: s[0], lon: s[2], lat: s[3], span: span0 });
      } else {
        const p = SEG[i - 1];
        if (s[5] != null) {
          const D = s[0] - p[1];
          cam.push({ t: p[1] + D * 0.28, lon: last.lon, lat: last.lat, span: s[5] });
          cam.push({ t: p[1] + D * 0.72, lon: s[2], lat: s[3], span: s[5] });
          cam.push({ t: s[0], lon: s[2], lat: s[3], span: span0 });
        } else if (Math.abs(s[0] - p[1]) > 0.01) {
          cam.push({ t: s[0], lon: s[2], lat: s[3], span: span0 });
        }
      }
      last = { t: s[1], lon: lon1, lat: lat1, span: span1 };
      cam.push(last);
    }
    cam.sort((a, b) => a.t - b.t);
  })();

  // ================================================================ HUD
  const hud = [
    { t: 0.0,   tag: 'EARTH · EP02', place: '全球', date: 'EARTH / EP02 / 01', status: '架空推演', level: 2 },
    { t: 16.0,  tag: 'CHINA · HEFEI', place: '中国 · 合肥', date: 'EARTH / EP02 / 02', status: '2026 · 十八米的环', level: 2 },
    { t: 51.6,  tag: 'EARTH · THREE ROADS', place: '全球 · 三条路', date: 'EARTH / EP02 / 03', status: '2026 · 分岔点', level: 2 },
    { t: 73.0,  tag: 'CHINA · HEFEI', place: '中国 · 合肥', date: 'EARTH / EP02 / 04', status: '2027 · 六千吨', level: 2 },
    { t: 107.0, tag: 'CHINA · HEFEI', place: '中国 · 合肥', date: 'EARTH / EP02 / 04', status: '2030 · 第一度电', level: 2 },
    { t: 118.0, tag: 'UNITED STATES · WASHINGTON', place: '美国 · 华盛顿', date: 'EARTH / EP02 / 05', status: '2031 · 数据是假的', level: 2 },
    { t: 130.4, tag: 'EUROPE · BRUSSELS', place: '欧洲 · 布鲁塞尔', date: 'EARTH / EP02 / 06', status: '2031 · 停供', level: 2 },
    { t: 147.2, tag: 'JAPAN · TOKYO', place: '日本 · 东京', date: 'EARTH / EP02 / 06', status: '2031 · 断钨铍', level: 2 },
    { t: 154.5, tag: 'INDIA · NEW DELHI', place: '印度 · 新德里', date: 'EARTH / EP02 / 06', status: '2031 · 氚，我们卖', level: 2 },
    { t: 164.2, tag: 'CHINA · HEFEI', place: '中国 · 合肥', date: 'EARTH / EP02 / 07', status: '2032 · 断链', level: 2 },
    { t: 200.1, tag: 'JAPAN · TOKYO', place: '日本 · 东京', date: 'EARTH / EP02 / 07', status: '2032 · 全球八成', level: 2 },
    { t: 207.5, tag: 'UNITED STATES · WASHINGTON', place: '美国 · 华盛顿', date: 'EARTH / EP02 / 08', status: '2036 · 再快一点', level: 2 },
    { t: 220.8, tag: 'EUROPE · BRUSSELS', place: '欧洲 · 布鲁塞尔', date: 'EARTH / EP02 / 08', status: '2036 · 十五年，缩到八年', level: 2 },
    { t: 230.9, tag: 'JAPAN · TOKYO', place: '日本 · 东京', date: 'EARTH / EP02 / 08', status: '2036 · 那就卖材料', level: 2 },
    { t: 240.7, tag: 'INDIA · NEW DELHI', place: '印度 · 新德里', date: 'EARTH / EP02 / 08', status: '2038 · 强制许可', level: 2 },
    { t: 247.5, tag: 'EARTH · COST OF POWER', place: '全球 · 度电成本', date: 'EARTH / EP02 / 09', status: '2040 · 平价', level: 2 },
    { t: 286.9, tag: 'EUROPE · BRUSSELS', place: '欧洲 · 布鲁塞尔', date: 'EARTH / EP02 / 10', status: '2042 · 加一道税', level: 2 },
    { t: 300.5, tag: 'UNITED STATES · WASHINGTON', place: '美国 · 华盛顿', date: 'EARTH / EP02 / 10', status: '2042 · 安全审查', level: 2 },
    { t: 307.5, tag: 'UAE · ABU DHABI', place: '阿联酋 · 阿布扎比', date: 'EARTH / EP02 / 10', status: '2042 · 开关在谁手里', level: 2 },
    { t: 317.3, tag: 'EUROPE · BRUSSELS', place: '欧洲 · 布鲁塞尔', date: 'EARTH / EP02 / 10', status: '2042 · 我们也买', level: 2 },
    { t: 321.5, tag: 'KENYA · NAIROBI', place: '肯尼亚 · 内罗毕', date: 'EARTH / EP02 / 11', status: '2045 · 第一次有电', level: 2 },
    { t: 328.7, tag: 'EARTH · FINAL LEDGER', place: '全球 · 终局盘点', date: 'EARTH / EP02 / 12', status: '2045 · 谁在付电费', level: 2 }
  ];

  // ================================================================ 对话气泡（虚构匿名角色 · 每条 ≤ 14 字）
  const dialogs = [
    // S2 · 2026 · 合肥：立 flag
    { t0: 17.12, t1: 19.57, who: 'cn', name: '合肥总装工程师', text: '直径十八米。六千吨。' },
    { t0: 19.99, t1: 22.39, who: 'cn', name: '合肥总装工程师', text: '里面，装一个太阳。' },
    { t0: 22.81, t1: 25.16, who: 'cn', name: '合肥总装工程师', text: '一百一十克氚。' },
    { t0: 25.58, t1: 27.93, who: 'cn', name: '合肥总装工程师', text: '只够烧三个月。' },
    { t0: 28.35, t1: 30.70, who: 'eu', name: '布鲁塞尔能源专员', text: '十四度，零电阻。' },
    { t0: 31.12, t1: 33.47, who: 'eu', name: '布鲁塞尔能源专员', text: '超导，才是未来。' },
    { t0: 33.89, t1: 36.39, who: 'eu', name: '布鲁塞尔能源专员', text: '聚变？永远还有三十年。' },
    { t0: 36.81, t1: 39.26, who: 'us', name: '华盛顿能源官员', text: '这是科学，不是工程。' },
    { t0: 39.68, t1: 42.08, who: 'cn', name: '合肥总装工程师', text: '2027，就建成。' },
    { t0: 42.50, t1: 44.85, who: 'cn', name: '合肥总装工程师', text: '2030，点灯。' },
    // S4 · 2027 总装
    { t0: 77.03, t1: 79.38, who: 'cn', name: '合肥总装工程师', text: '磁体，吊进去了。' },
    { t0: 79.80, t1: 82.10, who: 'cn', name: '合肥总装工程师', text: '第一壁，全钨。' },
    { t0: 82.52, t1: 84.92, who: 'cn', name: '合肥总装工程师', text: '上亿度，就隔着它。' },
    { t0: 85.34, t1: 87.64, who: 'eu', name: '布鲁塞尔能源专员', text: '祝你们好运。' },
    // S4 · 2028 第 41 次
    { t0: 88.06, t1: 90.41, who: 'cn', name: '合肥装置工程师', text: '第 41 次，破裂。' },
    { t0: 90.83, t1: 93.18, who: 'cn', name: '合肥装置工程师', text: '壁，烧穿三毫米。' },
    { t0: 93.60, t1: 95.85, who: 'eu', name: '布鲁塞尔能源专员', text: '我早说过。' },
    { t0: 96.27, t1: 98.62, who: 'cn', name: '合肥装置工程师', text: '那就换壁，再来。' },
    // S4 · 2029 氚
    { t0: 99.04, t1: 101.29, who: 'cn', name: '合肥燃料工程师', text: '氚，见底了。' },
    { t0: 101.71, t1: 104.26, who: 'us', name: '华盛顿能源官员', text: '氚，全世界只有几十公斤。' },
    { t0: 104.68, t1: 106.98, who: 'us', name: '华盛顿能源官员', text: '你们，烧什么？' },
    // S4 · 2030 第一度电
    { t0: 111.32, t1: 113.57, who: 'cn', name: '合肥总装工程师', text: 'Q，一点三。' },
    { t0: 113.99, t1: 116.39, who: 'cn', name: '合肥总装工程师', text: '灯亮了。第一度电。' },
    // S5 · 2031 验证
    { t0: 118.29, t1: 120.59, who: 'us', name: '华盛顿能源官员', text: '数据，是假的。' },
    { t0: 121.01, t1: 123.31, who: 'us', name: '华盛顿能源官员', text: '重复了三次。' },
    { t0: 123.73, t1: 125.93, who: 'us', name: '华盛顿能源官员', text: '是真的。' },
    { t0: 126.35, t1: 128.75, who: 'us', name: '华盛顿能源官员', text: '我们，落后十五年。' },
    // S5 · 2031 停供
    { t0: 134.57, t1: 136.92, who: 'eu', name: '布鲁塞尔能源专员', text: '超导带材，停供。' },
    { t0: 137.34, t1: 139.79, who: 'eu', name: '布鲁塞尔能源专员', text: '磁体，他们造不出来。' },
    { t0: 140.21, t1: 142.71, who: 'eu', name: '布鲁塞尔能源专员', text: '专利和标准，我们抢注。' },
    { t0: 143.13, t1: 145.43, who: 'eu', name: '布鲁塞尔能源专员', text: '人，也留不住。' },
    { t0: 147.33, t1: 149.78, who: 'jp', name: '东京材料商', text: '钨和铍，我们不卖了。' },
    { t0: 150.20, t1: 152.75, who: 'jp', name: '东京材料商', text: '没有第一壁，堆就是废铁。' },
    { t0: 154.65, t1: 156.90, who: 'gs', name: '新德里核能官员', text: '氚，我们卖。' },
    { t0: 157.32, t1: 159.77, who: 'gs', name: '新德里核能官员', text: '重水堆，只有我们有。' },
    { t0: 160.19, t1: 162.49, who: 'gs', name: '新德里核能官员', text: '条件，你们开。' },
    // S6 · 2032 断链
    { t0: 168.31, t1: 170.56, who: 'cn', name: '合肥总装工程师', text: '带材，断了。' },
    { t0: 170.98, t1: 173.33, who: 'cn', name: '合肥总装工程师', text: '磁体，停在半空。' },
    { t0: 173.75, t1: 176.15, who: 'cn', name: '合肥总装工程师', text: '工程堆，延期两年。' },
    { t0: 176.57, t1: 178.82, who: 'eu', name: '布鲁塞尔能源专员', text: '慢慢等吧。' },
    { t0: 179.24, t1: 181.64, who: 'cn', name: '合肥材料工程师', text: '钇钡铜氧，自己拉。' },
    { t0: 182.06, t1: 184.61, who: 'cn', name: '合肥材料工程师', text: '一公里，两公里，一万公里。' },
    { t0: 185.03, t1: 187.28, who: 'cn', name: '合肥材料工程师', text: '带材，够了。' },
    { t0: 187.70, t1: 190.15, who: 'eu', name: '布鲁塞尔能源专员', text: '他们自己拉出来了？' },
    { t0: 190.57, t1: 192.82, who: 'cn', name: '合肥燃料工程师', text: '氚，自己生。' },
    { t0: 193.24, t1: 195.59, who: 'cn', name: '合肥燃料工程师', text: '增殖比，一点一。' },
    { t0: 196.01, t1: 198.36, who: 'cn', name: '合肥燃料工程师', text: '烧多少，生多少。' },
    { t0: 200.26, t1: 202.66, who: 'jp', name: '东京材料商', text: '钨，他们自己炼了。' },
    { t0: 203.08, t1: 205.58, who: 'jp', name: '东京材料商', text: '全球八成，在他们手里。' },
    // S7 · 2036 追赶
    { t0: 211.40, t1: 213.65, who: 'us', name: '华盛顿能源官员', text: '再快一点。' },
    { t0: 214.07, t1: 216.37, who: 'us', name: '华盛顿能源官员', text: '钱，不是问题。' },
    { t0: 216.79, t1: 219.09, who: 'us', name: '华盛顿能源官员', text: '电，才是问题。' },
    { t0: 220.99, t1: 223.54, who: 'eu', name: '布鲁塞尔能源专员', text: 'ITER 二期，提前五年。' },
    { t0: 223.96, t1: 226.36, who: 'eu', name: '布鲁塞尔能源专员', text: '预算，再加三十亿。' },
    { t0: 226.78, t1: 229.18, who: 'eu', name: '布鲁塞尔能源专员', text: '议会，还要吵两年。' },
    { t0: 231.08, t1: 233.28, who: 'jp', name: '东京材料商', text: '打不过。' },
    { t0: 233.70, t1: 236.00, who: 'jp', name: '东京材料商', text: '那就卖材料。' },
    { t0: 236.42, t1: 238.92, who: 'jp', name: '东京材料商', text: '他们的堆，用我们的钢。' },
    { t0: 240.82, t1: 243.02, who: 'gs', name: '新德里核能官员', text: '我们仿。' },
    { t0: 243.44, t1: 245.79, who: 'gs', name: '新德里核能官员', text: '强制许可，仿制。' },
    // S8 · 2040 平价
    { t0: 254.71, t1: 257.01, who: 'cn', name: '合肥总装工程师', text: '电，比水便宜。' },
    { t0: 257.43, t1: 259.83, who: 'cn', name: '合肥总装工程师', text: '电解铝，搬回来了。' },
    { t0: 260.25, t1: 262.70, who: 'cn', name: '合肥总装工程师', text: '海水淡化，沙漠种粮。' },
    { t0: 263.12, t1: 265.42, who: 'gs', name: '利雅得项目负责人', text: '油，跌破二十。' },
    { t0: 265.84, t1: 268.14, who: 'gs', name: '利雅得项目负责人', text: '我们，卖阳光。' },
    { t0: 268.56, t1: 270.91, who: 'eu', name: '布鲁塞尔能源专员', text: '碳关税，没用了。' },
    { t0: 271.33, t1: 273.78, who: 'eu', name: '布鲁塞尔能源专员', text: '电太便宜，收不到钱。' },
    { t0: 274.20, t1: 276.55, who: 'us', name: '华盛顿能源官员', text: '我们赢了芯片。' },
    { t0: 276.97, t1: 279.17, who: 'us', name: '华盛顿能源官员', text: '输了电。' },
    // S9 · 2042 电税
    { t0: 290.81, t1: 293.16, who: 'eu', name: '布鲁塞尔能源专员', text: '电力，加一道税。' },
    { t0: 293.58, t1: 295.93, who: 'eu', name: '布鲁塞尔能源专员', text: '本地成分，七成。' },
    { t0: 296.35, t1: 298.75, who: 'eu', name: '布鲁塞尔能源专员', text: '电网，不许他们接。' },
    { t0: 300.65, t1: 302.90, who: 'us', name: '华盛顿能源官员', text: '安全审查。' },
    { t0: 303.32, t1: 305.72, who: 'us', name: '华盛顿能源官员', text: '他们的设备，拆掉。' },
    { t0: 307.62, t1: 310.02, who: 'gs', name: '阿布扎比项目负责人', text: '电网，是他们建的。' },
    { t0: 310.44, t1: 312.79, who: 'gs', name: '阿布扎比项目负责人', text: '开关，在谁手里？' },
    { t0: 313.21, t1: 315.56, who: 'gs', name: '阿布扎比项目负责人', text: '加税，也挡不住。' },
    { t0: 317.46, t1: 319.76, who: 'eu', name: '布鲁塞尔能源专员', text: '那……我们也买。' },
    { t0: 321.66, t1: 324.11, who: 'gs', name: '内罗毕微网工程师', text: '没等电网，灯先亮了。' },
    { t0: 324.53, t1: 327.13, who: 'gs', name: '内罗毕微网工程师', text: '六亿八千万人，第一次有电。' }
  ];

  // ================================================================ 卡片
  const cards = [];

  // S0 免责声明
  cards.push({
    kind: 'disclaimer', t0: 0.47, t1: 7.47, en: 'DISCLAIMER', title: '免责声明',
    lines: [
      '本片为架空历史推演，并非史实。',
      '推演数据与政策变化均为假设。',
      '出镜角色均为虚构匿名身份。',
      '数据基线来自公开资料，片尾列明。'
    ],
    foot: '全部画面由代码逐帧生成 · 无真实影像'
  });

  // S1 主标题
  cards.push({
    kind: 'maintitle', t0: 7.70, t1: 15.10,
    kicker: 'EARTH · EP02 · 2026—2045',
    zh: '假如中国先点亮人造太阳', sub: '电不再稀缺之后', size: 72
  });

  // S2 低点金句
  cards.push({
    kind: 'quote', t0: 45.48, t1: 51.28,
    lines: ['人类离聚变，', '永远还有三十年。'],
    sub: '2010s 最常说的一句话', size: 46
  });

  // S3 三条路
  cards.push({ kind: 'chapter', t0: 52.70, t1: 56.10, date: '2026', zh: '三条路', note: '推演分岔点 · 非史实' });
  cards.push({
    kind: 'note', t0: 56.59, t1: 65.39,
    title: '三条路，只有一条能改总量', en: 'THREE ROADS',
    lines: [
      '光伏 · 储能 · 特高压——存得住、送得到，已经做到',
      '常温超导——14℃ 零电阻，一百万大气压，带不出实验室',
      '可控核聚变——唯一能改「总量」的路，还差第一度电'
    ]
  });
  cards.push({
    kind: 'versus', t0: 66.03, t1: 71.23,
    left: { tag: 'CHINA · 2026', big: '押工程', sub: '2030 · 第一度电', flag: 'cn' },
    right: { tag: 'WORLD · 2026', big: '押论文', sub: '14℃ · 一百万大气压' }
  });

  // S4 第一度电
  cards.push({ kind: 'title', t0: 73.25, t1: 76.75, zh: '2027 · 六千吨', en: '2027 · 6,000 T', flag: 'cn' });
  cards.push({ kind: 'title', t0: 107.14, t1: 110.64, zh: '2030 · 第一度电', en: '2030 · FIRST LIGHT', flag: 'cn' });

  // S5 封锁
  cards.push({ kind: 'title', t0: 130.48, t1: 133.98, zh: '2031 · 停供', en: '2031 · CUT THE SUPPLY', flag: 'eu' });

  // S6 断链
  cards.push({ kind: 'title', t0: 164.36, t1: 167.86, zh: '2032 · 断链', en: '2032 · THE CHAIN BREAKS', flag: 'cn' });

  // S7 追赶
  cards.push({ kind: 'title', t0: 207.70, t1: 211.20, zh: '2036 · 再快一点', en: '2036 · FASTER', flag: 'us' });

  // S8 平价
  cards.push({
    kind: 'numbers', t0: 247.70, t1: 254.30,
    title: '度电成本', en: 'RMB / KWH',
    items: [
      { v: '0.25', l: '2026', c: '#f2f5fa' },
      { v: '0.05', l: '2040', c: '#f5a524' },
      { v: '0.01', l: '2045', c: '#ffd479' }
    ],
    note: '元/度 · 推演估算（2026 为光伏综合口径，其后含聚变）'
  });
  cards.push({
    kind: 'versus', t0: 279.36, t1: 284.76,
    left: { tag: 'CHINA · 2040', big: '电比水便宜', sub: '一度，一分钱', flag: 'cn' },
    right: { tag: 'EUROPE · 2040', big: '账单还在涨', sub: '电网，还是旧的', flag: 'eu' }
  });

  // S9 电税
  cards.push({ kind: 'title', t0: 287.14, t1: 290.64, zh: '2042 · 加一道税', en: '2042 · A TAX ON ELECTRONS', flag: 'eu' });

  // S10 账本 + 终局金句
  cards.push({
    kind: 'ledger', t0: 328.81, t1: 339.01,
    title: '终局账本', en: 'THE FINAL LEDGER',
    headA: '阵营 · 筹码', headB: '2026', headC: '2045',
    rows: [
      ['能源结算', '石油美元', '电力人民币'],
      ['欧洲 · 工业电价', '0.20 欧元', '0.40 欧元'],
      ['中国 · 度电成本', '0.25 元', '0.01 元'],
      ['中东 · 出口', '原油', '绿电 + 算力']
    ],
    note: '推演估算 · 非史实 ｜ 结算份额为假设外推'
  });
  cards.push({
    kind: 'quote', t0: 339.92, t1: 345.52,
    lines: ['上一轮，世界围着油田转；', '这一轮，围着反应堆转。'],
    sub: 'EP02 · 终', size: 44
  });

  // S11 文献 + 片尾
  cards.push({
    kind: 'refs', t0: 345.77, t1: 352.97, en: 'DATA & SOURCES', title: '数据与文献',
    groups: [
      { head: '真实基线（公开资料，2025–2026）', items: [
        'BEST 18m×19m / 6000 吨 · 2027 建成 · 2030 第一度电 · 初始氚 110 克',
        'EAST 1066 秒 · 风光 18.4 亿千瓦 · 特高压 46 项 · 2026.12 高压 14℃ 超导'
      ] },
      { head: '推演估算 · 非史实', items: [
        '2028 第 41 次破裂 · 2030 Q=1.3 · 2031 停供 · 工程堆延期两年 · 2034 TBR=1.1',
        '2036 领先 8 年 · 度电 0.25→0.01 元 · 2042 电力成分税 · 2045 电力结算份额'
      ] },
      { head: '说明', items: [
        '角色虚构 · 企业名仅作产业锚点 · 不构成未来预测 · 全部画面由代码逐帧生成'
      ] }
    ],
    note: '全部画面由代码逐帧生成 · 制作时以最新公开口径为准'
  });
  cards.push({
    kind: 'end', t0: 353.25, t1: 359.25,
    lines: [
      '本片为架空推演 · 纯属虚构',
      '推演数据仅为估算，不代表真实预测',
      '角色均为虚构 · 全部画面由代码逐帧生成'
    ]
  });

  // ================================================================ 连线（cable 虚线：带材 / 氚 / 电力）
  const arcs = [];
  const arc = (t0, dur, from, to, f, t1) => arcs.push({ t0, dur, from, to, f, t1, kind: 'cable' });
  // S5 停供：带材 / 钨铍 / 氚 → 合肥
  arc(134.0, 4.5, 'brussels', 'hefei', 'eu', 150.0);
  arc(147.5, 3.6, 'tokyo', 'hefei', 'jp', 156.0);
  arc(154.8, 3.6, 'newdelhi', 'hefei', 'gs', 166.0);
  // S6 国产带材
  arc(190.8, 3.6, 'hefei', 'shanghai', 'cn', 198.0);
  // S8 电力出海
  arc(263.2, 4.0, 'hefei', 'riyadh', 'cn', 270.0);
  arc(263.6, 4.0, 'hefei', 'abudhabi', 'cn', 270.0);
  arc(268.8, 4.0, 'hefei', 'nairobi', 'cn', 279.0);
  // S9 电网
  arc(307.8, 4.0, 'hefei', 'abudhabi', 'cn', 316.0);
  arc(321.8, 4.0, 'hefei', 'nairobi', 'cn', 327.0);

  // ================================================================ 特效
  const fx = {
    flashes: [], shakes: [], punches: [],
    alerts: [], glitch: [], ash: [[0, 0]],
    faction: [[0.2, 0], [1.0, 1]],
    sparks: [
      ['hefei', 16.4, 50.8], ['hefei', 73.0, 116.8], ['washington', 118.0, 129.2],
      ['brussels', 130.2, 145.8], ['tokyo', 147.1, 153.1], ['newdelhi', 154.4, 162.8],
      ['hefei', 164.1, 198.7], ['tokyo', 200.0, 206.0], ['washington', 207.4, 219.4],
      ['brussels', 220.8, 229.5], ['tokyo', 230.8, 239.1], ['newdelhi', 240.6, 246.1],
      ['brussels', 286.8, 299.1], ['washington', 300.4, 306.0], ['abudhabi', 307.4, 315.9],
      ['brussels', 317.2, 320.1], ['nairobi', 321.4, 326.8]
    ],
    clashes: [], radars: [], countdown: [],
    microShake: [[0, 0]],
    desat: [[0, 0]],
    hudHide: 328.6
  };

  const add = (arr, t, a, b, c) => arr.push([t, a, b, c]);
  for (const c of cards) {
    if (c.kind === 'title') {
      add(fx.flashes, c.t0, 0.14, 0.32, 'amber');
      add(fx.shakes, c.t0, 6, 0.24);
      add(fx.punches, c.t0, 0.04, 0.32);
    } else if (c.kind === 'chapter') {
      add(fx.flashes, c.t0, 0.42, 0.6, 'white');
      add(fx.shakes, c.t0, 14, 0.6);
      add(fx.punches, c.t0, 0.06, 0.5);
    } else if (c.kind === 'maintitle') {
      add(fx.flashes, c.t0, 0.38, 0.6, 'white');
      add(fx.shakes, c.t0, 16, 0.6);
      add(fx.punches, c.t0, 0.06, 0.5);
    } else if (c.kind === 'note') {
      add(fx.flashes, c.t0, 0.10, 0.25, 'amber');
      add(fx.punches, c.t0, 0.03, 0.3);
    } else if (c.kind === 'quote') {
      add(fx.flashes, c.t0, 0.16, 0.4, 'white');
      add(fx.punches, c.t0, 0.03, 0.4);
    } else if (c.kind === 'versus') {
      add(fx.flashes, c.t0, 0.18, 0.32, 'white');
      add(fx.shakes, c.t0, 9, 0.28);
      add(fx.punches, c.t0, 0.045, 0.36);
      add(fx.punches, c.t0 + 0.20, 0.035, 0.30);
    } else if (c.kind === 'numbers') {
      add(fx.flashes, c.t0, 0.12, 0.28, 'amber');
      add(fx.punches, c.t0, 0.035, 0.30);
    } else if (c.kind === 'ledger') {
      add(fx.flashes, c.t0, 0.10, 0.3, 'amber');
      add(fx.punches, c.t0, 0.03, 0.32);
    }
  }
  // 对打快切：白闪 + 轻震
  for (const t of [118.2, 130.4, 147.3, 154.6, 164.3, 200.2, 207.6, 221.0, 231.0, 240.8, 287.0, 300.6, 307.6, 317.4, 321.6]) {
    add(fx.flashes, t, 0.09, 0.24, 'white');
    add(fx.shakes, t, 5, 0.20);
  }

  // ================================================================ 进度条分段
  const SEGS = [
    [0, 7.6, '免责'], [7.6, 15.4, '片头'], [15.4, 51.3, '立旗'], [51.3, 72.4, '三条路'],
    [72.4, 117.0, '第一度电'], [117.0, 164.0, '封锁'], [164.0, 207.4, '断链'], [207.4, 247.4, '追赶'],
    [247.4, 287.0, '平价'], [287.0, 328.6, '电税'], [328.6, 345.8, '账本'], [345.8, 360, '尾声']
  ].map(([t0, t1, label]) => ({ t0, t1, label }));

  // ================================================================ 标签
  const ALL_CITIES = ['shanghai', 'shenzhen', 'beijing', 'wuxi', 'hefei', 'tokyo', 'brussels', 'dresden',
    'washington', 'santaclara', 'newdelhi', 'bengaluru', 'hochiminh', 'penang', 'singapore', 'riyadh',
    'dubai', 'abudhabi', 'nairobi'];
  const labels = [
    { style: 'city', from: 16.0, to: 51.0, keys: ['hefei'] },
    { style: 'cityMinor', from: 51.4, to: 72.0, keys: ALL_CITIES },
    { style: 'city', from: 72.8, to: 117.0, keys: ['hefei'] },
    { style: 'cityMinor', from: 247.0, to: 286.0, keys: ALL_CITIES }
  ];


  // ================================================================ 示意层（S4 装置/机理演示）
  // kind: tokamak（真空室剖面：磁体吊装/钨瓦/等离子体/破裂/烧穿/换壁）、tritium（氚库存）、qcurve（Q 曲线+并网）
  const demos = [
    // S2 · 2026 · 合肥
    { kind: 'ring', t0: 17.02, t1: 22.40,
      marks: { build: 17.15, sun: 19.95 } },
    { kind: 'tritium', t0: 22.62, t1: 28.18, budget: true,
      header: '氚燃料 · 库存', right: '2026 · 合肥 · 许可 110 g',
      marks: { drain: 25.58 } },
    // S4 · 2027–2030 · 合肥
    { kind: 'tokamak', t0: 76.82, t1: 98.90,
      marks: { coils: 77.0, wall: 79.8, plasma: 82.4, quench: 88.0, burn: 90.8, replace: 96.2 } },
    { kind: 'tritium', t0: 98.86, t1: 107.05,
      marks: { drain: 99.0, world: 101.75 } },
    { kind: 'qcurve', t0: 110.95, t1: 116.55,
      marks: { rise: 111.25, grid: 113.95 },
      // 屏闪：[时刻, 时长, 强度, 颜色]
      flashes: [[113.55, 0.30, 0.28, 'amber'], [113.93, 0.46, 0.44, 'white']] },
    // S5 · 2031 · 封锁
    { kind: 'choke', t0: 134.32, t1: 145.62,
      marks: { tape: 134.57, magnet: 137.34, patent: 140.21, talent: 143.13 } },
    { kind: 'firstwall', t0: 147.16, t1: 152.98,
      marks: { cut: 147.33, scrap: 150.20 } },
    { kind: 'heavywater', t0: 154.52, t1: 162.80,
      marks: { sell: 154.65, only: 157.32, terms: 160.19 } },
    // S6 · 2032–2034 · 断链 / 自持
    { kind: 'tape', t0: 168.06, t1: 188.82,
      marks: { cut: 168.31, hang: 170.98, delay: 173.75, self: 179.24, enough: 185.03 } },
    { kind: 'tbr', t0: 190.34, t1: 198.45,
      marks: { gen: 190.57, tbr: 193.24, cycle: 196.01 } },
    // S8 · 2040 · 平价之后（全球段）
    { kind: 'cheap', t0: 254.42, t1: 262.80,
      marks: { alu: 257.43, water: 260.25, grain: 261.35 } },
    // S9 · 2042 · 电力加税（布鲁塞尔）
    { kind: 'tariff', t0: 290.50, t1: 299.05,
      marks: { tax: 290.81, local7: 293.58, cut: 296.35 } },
    // S7 · 2036 · 追赶（华盛顿 / 布鲁塞尔）
    { kind: 'catchup', t0: 211.45, t1: 219.05,
      marks: { fast: 211.42, money: 214.07, grid: 216.79 } },
    { kind: 'iter', t0: 220.85, t1: 228.95,
      marks: { cut: 221.0, money: 223.96, argue: 226.78 } },
    // S9 · 2042 · 电税（阿布扎比 / 内罗毕）
    { kind: 'switch', t0: 307.60, t1: 315.55,
      marks: { who: 310.44, on: 313.21 } },
    { kind: 'microgrid', t0: 321.62, t1: 326.70,
      marks: { on: 321.66, count: 324.53 } }
  ];

  // ================================================================ 国旗（素材由 tools/build_flags.py 打包进 flags.js）
  // 素材：flagcdn.com 现行国旗 PNG（cn/eu/us/jp/in/sa/ae/ke）
  const FLAGS = {
    cn: { file: 'cn.png', mode: 'tile' }, eu: { file: 'eu.png', mode: 'tile' },
    us: { file: 'us.png', mode: 'tile' }, jp: { file: 'jp.png', mode: 'tile' },
    in: { file: 'in.png', mode: 'tile' }, sa: { file: 'sa.png', mode: 'tile' },
    ae: { file: 'ae.png', mode: 'tile' }, ke: { file: 'ke.png', mode: 'tile' }
  };
  // ================================================================ 组装
  window.TL = {
    W, H, fps: FPS, duration: DUR,
    proj: { type: 'equirect', lon0: 0, lat0: 0 },
    factions,
    flags: FLAGS,
    factionColors: { cn: '#ff9a9a', us: '#8fb6ff', eu: '#c9b3ff', jp: '#8ee6ee', gs: '#ffe08a' },
    arcColors: { cn: [255, 196, 72], us: [120, 165, 255], eu: [200, 170, 255], jp: [140, 225, 235], gs: [255, 215, 130] },
    arrowColors: {},
    chips: {},
    music: {
      bpm: BPM, warBpm: WBPM, endBpm: EBPM,
      sections: [
        { t0: 0, t1: 7.5, bpm: BPM, style: 'intro' },
        { t0: 7.5, t1: 36, bpm: BPM, style: 'build' },
        { t0: 36, t1: 45.5, bpm: BPM, style: 'breath' },
        { t0: 45.5, t1: 100, bpm: BPM, style: 'us' },
        { t0: 100, t1: 148, bpm: BPM, style: 'war' },
        { t0: 148, t1: 165, bpm: BPM, style: 'after' },
        { t0: 165, t1: 182, bpm: BPM, style: 'build' },
        { t0: 182, t1: 194, bpm: BPM, style: 'breath' },
        { t0: 194, t1: 212, bpm: BPM, style: 'war' },
        { t0: 212, t1: 235, bpm: BPM, style: 'refs' },
        { t0: 235, t1: 283, bpm: BPM, style: 'war' },
        { t0: 283, t1: 300, bpm: BPM, style: 'after' },
        { t0: 300, t1: 317, bpm: BPM, style: 'build' },
        { t0: 317, t1: 329, bpm: BPM, style: 'breath' },
        { t0: 329, t1: 347, bpm: BPM, style: 'war' },
        { t0: 347, t1: 360, bpm: BPM, style: 'refs' }
      ]
    },
    cam, hud, cards, dialogs, arcs, demos,
    log: [], callouts: [], blasts: [], arrows: [], actors: [], wcam: [],
    worldView: [],
    labels,
    progress: { segments: SEGS },
    fx
  };
})();

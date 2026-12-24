// EP01 推演时间线（精修版 v3）：假如国产芯片全链路突围十年后：谁被挤出牌桌？
// 形式：架空推演 · 对话体地图信息图（1280x720 / 30fps / 225s = 原片时长）
// 改动：① 剧本加「立 flag → 回旋镖」与硬数字，S7 用「十年账本」对照卡
//       ② 镜头转场统一为「拉远 → 平移 → 推近」，跨洲转场拉远到洲际/全球视野
//       ③ 时间对齐原片音轨（沿用原片 BGM 音效：纯音乐 + 音效，无人声）
(function () {
  const W = 1280, H = 720, FPS = 30;
  const BPM = 108, WBPM = 132, EBPM = 96;
  const DUR = 225.0;

  // ================================================================ 阵营
  const factions = [
    { key: 'gs', name: '全球南方 / 中东', data: 'gs', fill: 'rgba(196,164,66,0.28)', edge: 'rgba(240,210,130,0.85)', edgeW: 1.3, glow: 'rgba(255,214,120,0.18)' },
    { key: 'jp', name: '日本', data: 'jp', fill: 'rgba(60,170,190,0.34)', edge: 'rgba(150,235,245,0.90)', edgeW: 1.5, glow: 'rgba(90,210,230,0.22)' },
    { key: 'kr', name: '韩国', data: 'kr', fill: 'rgba(230,150,60,0.40)', edge: 'rgba(255,200,140,0.95)', edgeW: 1.8, glow: 'rgba(255,170,90,0.26)' },
    { key: 'eu', name: '欧洲', data: 'eu', fill: 'rgba(140,90,210,0.36)', edge: 'rgba(200,170,255,0.92)', edgeW: 1.8, glow: 'rgba(170,120,255,0.26)' },
    { key: 'us', name: '美国', data: 'usa', fill: 'rgba(60,110,220,0.38)', edge: 'rgba(140,180,255,0.95)', edgeW: 2.0, glow: 'rgba(90,140,255,0.28)' },
    { key: 'cn', name: '中国', data: 'china', fill: 'rgba(205,55,60,0.44)', edge: 'rgba(255,140,140,0.95)', edgeW: 2.2, glow: 'rgba(255,90,90,0.30)' }
  ];

  // ================================================================ 镜头
  // 每段: [holdStart, holdEnd, lon, lat, span, viaSpan?]
  //   viaSpan 有值：上一段 holdEnd 起先拉远到 viaSpan → 平移到新位置 → 推近到位（缩小-横移-放大）
  //   viaSpan 缺省：直接推近 / 拉远（全球 ↔ 区域）
  const SEG = [
    [0,      7.8,    30,      12,    310],        // 免责声明：全球
    [7.8,    15.2,   42,      22,    275],        // 片头：缓慢推近
    [16.4,   25.8,   9,       51,    21],         // 埃因霍温 2026
    [27.7,   36.2,   112,     32,    40,    260], // 上海 2026
    [37.3,   51.0,   70,      12,    315],        // 全球供应链 / 分岔点 / 假设
    [52.5,   59.4,   112,     32,    40],         // 上海 2027
    [61.3,   64.4,   9,       51,    20,    240], // 埃因霍温 2027 反应
    [66.4,   73.6,   120.3,   31.4,  18,    220], // 无锡 2028
    [75.8,   78.6,   -77.2,   38.8,  19,    300], // 华盛顿 2028 反应
    [80.8,   87.2,   116.4,   39.6,  22,    300], // 北京 2029
    [88.5,   91.5,   139.69,  35.69, 17,    80],  // 东京 2029 反应
    [92.9,   98.5,   117.1,   31.9,  24,    80],  // 合肥 2029
    [99.6,   105.3,  80,      16,    300],        // 价格雪崩（全球）
    [106.7,  112.4,  9,       51,    21],         // 埃因霍温 2030
    [114.3,  120.0,  127.0,   36.6,  15,    260], // 首尔 2031
    [121.3,  124.0,  121.0,   24.8,  14,    60],  // 新竹 2031
    [125.3,  131.5,  30,      12,    310],        // 全球 价格对照
    [133.0,  138.3,  114.6,   23.4,  17],         // 深圳 2032
    [140.0,  142.3,  8.5,     50.8,  19,    260], // 布鲁塞尔 2033
    [144.1,  152.5,  -77.2,   38.8,  19,    240], // 华盛顿 2034（对撞卡叠在其上）
    [154.3,  167.8,  30,      12,    310],        // 终局盘点
    [169.4,  179.6,  78.6,    21,    34],         // 印度
    [181.0,  186.8,  104,     10.5,  36,    95],  // 东南亚
    [188.4,  194.1,  50,      25.5,  32,    120], // 中东
    [195.0,  225.0,  30,      12,    310]         // 尾声 全球
  ];
  const cam = [];
  (function buildCam() {
    // 每段 hold 内不再完全静止：缓慢推近（局部 9.5% / 全球 3.2%）并轻微横移，形成持续呼吸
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
    { t: 0.0,   tag: 'EARTH · EP01', place: '全球', date: 'EARTH / EP01 / 01', status: '架空推演', level: 2 },
    { t: 16.2,  tag: 'NETHERLANDS · EINDHOVEN', place: '荷兰 · 埃因霍温', date: 'EARTH / EP01 / 02', status: '2026 · 出口管制升级', level: 2 },
    { t: 27.5,  tag: 'CHINA · SHANGHAI', place: '中国 · 上海', date: 'EARTH / EP01 / 03', status: '同一时间 · 上海张江', level: 2 },
    { t: 37.1,  tag: 'EARTH · GLOBAL SUPPLY CHAIN', place: '全球 · 芯片流向', date: 'EARTH / EP01 / 04', status: '2026 · 一台芯片的环球旅行', level: 2 },
    { t: 44.3,  tag: 'SIMULATION · BRANCH POINT', place: '推演 · 分岔点', date: 'EARTH / EP01 / 05', status: '推演假设 · 非史实', level: 2 },
    { t: 52.4,  tag: 'CHINA · SHANGHAI', place: '中国 · 上海', date: 'EARTH / EP01 / 06', status: '2027 · 光源点亮', level: 2 },
    { t: 61.1,  tag: 'NETHERLANDS · EINDHOVEN', place: '荷兰 · 埃因霍温', date: 'EARTH / EP01 / 06', status: '2027 · 不可能', level: 2 },
    { t: 66.2,  tag: 'CHINA · WUXI', place: '中国 · 无锡', date: 'EARTH / EP01 / 06', status: '2028 · 28 纳米全国产线', level: 2 },
    { t: 75.6,  tag: 'UNITED STATES · WASHINGTON', place: '美国 · 华盛顿', date: 'EARTH / EP01 / 06', status: '2028 · 他们哪来的设备', level: 2 },
    { t: 80.6,  tag: 'CHINA · BEIJING', place: '中国 · 北京', date: 'EARTH / EP01 / 06', status: '2029 · 工具链闭环', level: 2 },
    { t: 88.3,  tag: 'JAPAN · TOKYO', place: '日本 · 东京', date: 'EARTH / EP01 / 06', status: '2029 · 材料也能换？', level: 2 },
    { t: 92.7,  tag: 'CHINA · HEFEI', place: '中国 · 合肥', date: 'EARTH / EP01 / 06', status: '2029 · 产能释放', level: 2 },
    { t: 99.6,  tag: 'EARTH · CHIP PRICE INDEX', place: '全球 · 芯片价格', date: 'EARTH / EP01 / 07', status: '2030 · 价格雪崩', level: 2 },
    { t: 106.5, tag: 'NETHERLANDS · EINDHOVEN', place: '荷兰 · 埃因霍温', date: 'EARTH / EP01 / 07', status: '2030 · 订单去哪了', level: 2 },
    { t: 114.1, tag: 'SOUTH KOREA · SEOUL', place: '韩国 · 首尔', date: 'EARTH / EP01 / 07', status: '2031 · 没有溢价了', level: 2 },
    { t: 121.1, tag: 'TAIWAN, CHINA · HSINCHU', place: '中国台湾地区 · 新竹', date: 'EARTH / EP01 / 07', status: '2031 · 先进制程也守不住', level: 2 },
    { t: 125.1, tag: 'EARTH · PRICE IS POWER', place: '全球 · 价格对照', date: 'EARTH / EP01 / 07', status: '2032 · 同性能，三折', level: 2 },
    { t: 132.8, tag: 'CHINA · SHENZHEN', place: '中国 · 深圳', date: 'EARTH / EP01 / 08', status: '2032 · 换一条路', level: 2 },
    { t: 139.8, tag: 'EUROPE · BRUSSELS', place: '欧洲 · 布鲁塞尔', date: 'EARTH / EP01 / 08', status: '2033 · 补贴还在，市场没了', level: 2 },
    { t: 144.0, tag: 'UNITED STATES · WASHINGTON', place: '美国 · 华盛顿', date: 'EARTH / EP01 / 08', status: '2034 · 清单还管得住谁', level: 2 },
    { t: 146.3, tag: 'EARTH · RULES WITHOUT TEETH', place: '全球 · 管制对照', date: 'EARTH / EP01 / 08', status: '2034 · 清单还在', level: 2 },
    { t: 154.1, tag: 'EARTH · FINAL LEDGER', place: '全球 · 终局盘点', date: 'EARTH / EP01 / 09', status: '2036 · 谁的溢价消失了', level: 2 },
    { t: 169.2, tag: 'INDIA · BENGALURU', place: '印度 · 班加罗尔', date: 'EARTH / EP01 / 10', status: '真正的赢家 · 推演', level: 2 },
    { t: 180.8, tag: 'SOUTHEAST ASIA · HO CHI MINH CITY', place: '越南 · 胡志明市', date: 'EARTH / EP01 / 10', status: '真正的赢家 · 推演', level: 2 },
    { t: 188.2, tag: 'SAUDI ARABIA · RIYADH', place: '沙特 · 利雅得', date: 'EARTH / EP01 / 10', status: '真正的赢家 · 推演', level: 2 }
  ];

  // ================================================================ 对话气泡（虚构匿名角色 · 建议 ≤ 20 字，名字带城市名触发异地小窗）
  const dialogs = [
    // S2-1 埃因霍温 2026：先立 flag
    { t0: 16.8,  t1: 19.3,  who: 'nl', name: '荷兰设备工程师', text: 'EUV，十万个零件。' },
    { t0: 19.5,  t1: 22.2,  who: 'nl', name: '荷兰设备工程师', text: '给他们十年，也拼不出来。' },
    { t0: 22.4,  t1: 25.4,  who: 'us', name: '华盛顿贸易官员', text: '那就一个零件都别卖。' },
    // S2-2 上海 2026
    { t0: 27.9,  t1: 30.4,  who: 'cn', name: '上海晶圆厂工程师', text: '机器进不来，下一代就断。' },
    { t0: 30.6,  t1: 33.2,  who: 'cn', name: '深圳芯片投资人', text: '那就自己造。造一条链。' },
    { t0: 33.4,  t1: 36.0,  who: 'cn', name: '上海晶圆厂工程师', text: '从光源起，一个一个换。' },
    // S4 突围四连拍：中国节点 → 海外反应（回旋镖）
    { t0: 56.2,  t1: 59.3,  who: 'cn', name: '上海光刻工程师', text: '灯亮了。十三个月。' },
    { t0: 61.5,  t1: 64.3,  who: 'nl', name: '荷兰设备商高管', text: '不可能。十万个零件呢？' },
    { t0: 70.0,  t1: 73.5,  who: 'cn', name: '无锡产线工程师', text: '28 纳米，良率 92%。' },
    { t0: 76.0,  t1: 78.5,  who: 'us', name: '华盛顿贸易官员', text: '他们哪来的设备？' },
    { t0: 84.4,  t1: 87.1,  who: 'cn', name: '北京 EDA 工程师', text: '设计、制造、封装，闭环了。' },
    { t0: 88.7,  t1: 91.4,  who: 'jp', name: '日本材料商高管', text: '材料……也可以不用我们？' },
    { t0: 96.3,  t1: 98.4,  who: 'cn', name: '合肥产线工程师', text: '一条线，一个月三万片。' },
    // S5 价格海啸
    { t0: 106.9, t1: 109.5, who: 'nl', name: '荷兰设备商高管', text: '订单……去哪了？' },
    { t0: 109.7, t1: 112.3, who: 'nl', name: '荷兰设备商高管', text: '他们的设备，一台不买了。' },
    { t0: 114.4, t1: 117.1, who: 'kr', name: '首尔代工厂高管', text: '成熟制程，没有溢价了。' },
    { t0: 117.3, t1: 119.9, who: 'kr', name: '首尔代工厂高管', text: '产能，成了负担。' },
    { t0: 121.5, t1: 123.9, who: 'tw', name: '新竹工程师', text: '先进制程……也守不住？' },
    // S6 先进制程的黄昏
    { t0: 136.1, t1: 138.3, who: 'cn', name: '深圳芯片架构师', text: '不追 2 纳米。四颗拼一颗。' },
    { t0: 140.2, t1: 142.3, who: 'eu', name: '布鲁塞尔产业官员', text: '补贴还在，市场没了。' },
    { t0: 144.3, t1: 146.3, who: 'us', name: '华盛顿贸易官员', text: '清单……还管得住谁？' },
    // S8 反转：真正的赢家
    { t0: 173.4, t1: 176.4, who: 'in', name: '班加罗尔创业者', text: '三年前，我们连一片都买不起。' },
    { t0: 176.6, t1: 179.5, who: 'in', name: '班加罗尔创业者', text: '现在，算力是地板。' },
    { t0: 181.3, t1: 183.8, who: 'vn', name: '胡志明市开发者', text: '跳过 PC，跳过移动互联网——' },
    { t0: 184.2, t1: 186.6, who: 'vn', name: '胡志明市开发者', text: '直接进入 AI。' },
    { t0: 188.7, t1: 191.3, who: 'sa', name: '利雅得数据中心负责人', text: '电便宜，芯片也便宜。' },
    { t0: 191.5, t1: 194.0, who: 'sa', name: '利雅得数据中心负责人', text: '沙漠里也能长出硅谷。' }
  ];

  // ================================================================ 卡片
  const cards = [];

  // S0 免责声明
  cards.push({
    kind: 'disclaimer', t0: 0.4, t1: 7.4, en: 'DISCLAIMER', title: '免责声明',
    lines: [
      '本片为架空历史推演，并非史实。',
      '推演数据与政策变化均为假设。',
      '出镜角色均为虚构匿名身份。',
      '数据基线来自公开资料，片尾列明。'
    ],
    foot: '全部画面由代码逐帧生成 · 无真实影像'
  });

  // S1 片头主标题（对齐音乐 8.5s 主题进入）
  cards.push({
    kind: 'maintitle', t0: 7.8, t1: 15.4,
    kicker: 'EARTH · EP01 · 2026—2036',
    zh: '假如国产芯片全链路突围十年后', sub: '谁被挤出牌桌？', size: 72
  });

  // S2-3 全球供应链信息卡
  cards.push({
    kind: 'note', t0: 37.3, t1: 41.3,
    title: '一台芯片，绕地球一圈', en: 'ONE CHIP · AROUND THE WORLD',
    lines: [
      '美国设计，荷兰光刻，日韩制造',
      '到中国封装，装进全球手机',
      '2024 年进口 3856 亿美元'
    ]
  });

  // S2-4 低点金句（音乐下行段）
  cards.push({
    kind: 'quote', t0: 41.6, t1: 45.2,
    lines: ['全球最大的芯片买家，', '买不到一台最关键的设备。'],
    size: 44
  });

  // S3 分岔点 + 推演假设
  cards.push({ kind: 'chapter', t0: 44.4, t1: 47.4, date: '2026', zh: '分岔点', note: '推演假设 · 非史实' });
  cards.push({
    kind: 'note', t0: 47.6, t1: 52.2,
    title: '推演假设', en: 'SIMULATION ASSUMPTIONS',
    lines: [
      '① 国产 EUV 小批量交付',
      '② 设备、EDA 三年闭环',
      '③ 2036 先进产能占全球三成'
    ]
  });

  // S4 突围四连拍
  cards.push({ kind: 'title', t0: 52.8, t1: 56.0, zh: '2027 · 光源点亮', en: '2027 · THE LIGHT COMES ON' });
  cards.push({ kind: 'title', t0: 66.6, t1: 69.8, zh: '2028 · 28 纳米全国产线', en: '2028 · 28NM, ALL DOMESTIC' });
  cards.push({ kind: 'title', t0: 81.0, t1: 84.2, zh: '2029 · 工具链闭环', en: '2029 · THE TOOLCHAIN CLOSES' });
  cards.push({ kind: 'title', t0: 93.1, t1: 96.1, zh: '2029 · 产能释放', en: '2029 · CAPACITY UNLEASHED' });

  // S5 价格海啸：大数字卡（对齐音乐 100s 峰值）
  cards.push({
    kind: 'numbers', t0: 99.8, t1: 105.3,
    title: '同性能芯片价格指数', en: 'PRICE INDEX · 2026 = 100',
    items: [
      { v: '100', l: '2026', c: '#f2f5fa' },
      { v: '62', l: '2030', c: '#f5a524' },
      { v: '33', l: '2036', c: '#ffd479' }
    ],
    note: '成熟制程先降，先进制程跟上（推演估算 · 非史实）'
  });

  // S5 尾 对撞卡：三折 × 卖不出溢价
  cards.push({
    kind: 'versus', t0: 125.5, t1: 131.4,
    left: { tag: 'CHINA · 2032', big: '同性能，三折', sub: '产能爬坡，价格一路下行' },
    right: { tag: 'OVERSEAS · 2032', big: '卖不出溢价', sub: '同一片晶圆，利润归零' }
  });

  // S6 先进制程的黄昏
  cards.push({ kind: 'title', t0: 133.0, t1: 135.9, zh: '2032 · 换一条路', en: '2032 · BYPASS THE NODE' });

  // S6 尾 对撞卡（对齐音乐 146s 峰值）
  cards.push({
    kind: 'versus', t0: 146.5, t1: 152.5,
    left: { tag: 'CHINA · 2034', big: '不再需要了', sub: '设备、材料、EDA 全线替代' },
    right: { tag: 'UNITED STATES · 2034', big: '清单还在', sub: '能管的东西，没了' }
  });

  // S7 十年账本 + 金句
  cards.push({
    kind: 'ledger', t0: 154.5, t1: 160.6,
    title: '十年账本', en: 'THE 10-YEAR LEDGER',
    headA: '阵营 · 筹码', headB: '2026', headC: '2036',
    rows: [
      ['欧洲 · EUV', '全球独一份', '订单 −70%'],
      ['日本 · 材料', '份额约五成', '被替代一半'],
      ['韩国 · 代工', '溢价 30%', '溢价归零'],
      ['中国台湾地区 · 先进制程', '溢价 40%', '溢价归零']
    ],
    note: '推演估算 · 非史实 ｜ 溢价＝客户愿意多付的价格'
  });
  cards.push({
    kind: 'quote', t0: 160.9, t1: 167.4,
    lines: ['被挤出牌桌的，不是哪个国家——', '而是「高毛利」本身。'],
    size: 46
  });

  // S8 反转：真正的赢家
  cards.push({ kind: 'title', t0: 169.8, t1: 173.0, zh: '2036 · 真正的赢家', en: '2036 · THE REAL WINNER' });

  // S9 金句 · 数据与文献 · 片尾（对齐音乐 195s 高潮与结尾渐弱）
  cards.push({
    kind: 'quote', t0: 195.0, t1: 204.0,
    lines: [
      '上一轮，卖铲子的人赚走了黄金；',
      '这一轮，铲子成了白菜价——',
      '挖到金矿的，是第一次买得起铲子的人。'
    ],
    sub: 'EP01 · 终', size: 40
  });
  cards.push({
    kind: 'refs', t0: 204.4, t1: 212.2, en: 'DATA & SOURCES', title: '数据与文献',
    groups: [
      { head: '真实基线（公开资料，2024）', items: ['SIA 6276 亿 · 海关总署 3856 亿 · SEMI 1170 亿（中国大陆 42%）'] },
      { head: '推演估算 · 非史实', items: ['设备国产化率 15→75% ｜ 先进产能 0→30% ｜ 价格指数 100→62→33 ｜ 良率 92% ｜ 单线月产 3 万片'] },
      { head: '说明', items: ['角色虚构 · 企业名仅作产业锚点 · 不构成未来预测'] }
    ],
    note: '全部画面由代码逐帧生成 · 制作时以最新公开口径为准'
  });
  cards.push({
    kind: 'end', t0: 212.6, t1: 224.2,
    lines: [
      '本片为架空推演 · 纯属虚构',
      '推演数据仅为估算，不代表真实预测',
      '角色均为虚构 · 全部画面由代码逐帧生成'
    ]
  });

  // ================================================================ 连线（cable 虚线：贸易 / 设备 / 算力）
  const arcs = [];
  const arc = (t0, dur, from, to, f, t1) => arcs.push({ t0, dur, from, to, f, t1, kind: 'cable' });
  // S2-1 荷兰 / 美国 / 中国
  arc(17.2, 5.0, 'eindhoven', 'washington', 'eu', 25.6);
  arc(18.4, 5.0, 'washington', 'shanghai', 'us', 25.6);
  arc(22.8, 4.2, 'eindhoven', 'shanghai', 'eu', 25.6);
  // S2-2 上海 → 北京 / 深圳 / 无锡 / 合肥
  arc(28.1, 3.6, 'shanghai', 'beijing', 'cn', 36.0);
  arc(28.5, 3.4, 'shanghai', 'shenzhen', 'cn', 36.0);
  arc(28.9, 3.4, 'shanghai', 'wuxi', 'cn', 36.0);
  arc(29.3, 3.4, 'wuxi', 'hefei', 'cn', 36.0);
  // S2-3 全球供应链
  arc(37.6, 3.8, 'santaclara', 'eindhoven', 'us', 41.0);
  arc(38.0, 3.8, 'eindhoven', 'tokyo', 'eu', 41.0);
  arc(38.4, 3.8, 'tokyo', 'hsinchu', 'jp', 41.0);
  arc(38.8, 3.8, 'hsinchu', 'seoul', 'kr', 41.0);
  arc(39.2, 3.8, 'seoul', 'shanghai', 'kr', 41.0);
  arc(39.6, 3.8, 'shanghai', 'shenzhen', 'cn', 41.0);
  // S4 国内网络
  arc(53.0, 4.0, 'shanghai', 'shenzhen', 'cn', 59.3);
  arc(53.6, 4.0, 'shanghai', 'wuxi', 'cn', 59.3);
  arc(67.0, 3.4, 'wuxi', 'hefei', 'cn', 73.4);
  arc(67.5, 3.4, 'wuxi', 'shanghai', 'cn', 73.4);
  arc(81.2, 3.8, 'beijing', 'shanghai', 'cn', 87.0);
  arc(81.7, 3.8, 'beijing', 'shenzhen', 'cn', 87.0);
  arc(93.3, 3.5, 'hefei', 'shanghai', 'cn', 98.3);
  arc(93.7, 3.5, 'hefei', 'shenzhen', 'cn', 98.3);
  // S8 算力弧线：中国 → 印度 / 东南亚 / 中东
  arc(170.2, 5.0, 'shanghai', 'bengaluru', 'cn', 194.0);
  arc(171.4, 5.0, 'shenzhen', 'newdelhi', 'cn', 194.0);
  arc(181.5, 4.2, 'shenzhen', 'hochiminh', 'cn', 194.0);
  arc(182.3, 4.2, 'shanghai', 'penang', 'cn', 194.0);
  arc(188.6, 4.4, 'shanghai', 'riyadh', 'cn', 194.5);
  arc(189.4, 4.4, 'beijing', 'dubai', 'cn', 194.5);

  // ================================================================ 特效
  const fx = {
    flashes: [], shakes: [], punches: [],
    alerts: [], glitch: [], ash: [[0, 0]],
    faction: [[0.2, 0], [1.0, 1]],
    sparks: [
      ['eindhoven', 16.2, 25.6], ['shanghai', 27.5, 36.1], ['shanghai', 37.2, 41.2],
      ['shanghai', 52.4, 59.4], ['wuxi', 66.4, 73.6], ['beijing', 80.8, 87.2], ['hefei', 92.9, 98.5],
      ['eindhoven', 106.7, 112.4], ['seoul', 114.3, 120.0], ['hsinchu', 121.3, 124.0],
      ['shenzhen', 132.9, 138.3], ['brussels', 140.0, 142.3], ['washington', 144.1, 152.5],
      ['bengaluru', 169.3, 179.6], ['hochiminh', 180.9, 186.8], ['riyadh', 188.3, 194.1]
    ],
    clashes: [], radars: [], countdown: [],
    microShake: [[0, 0]],
    desat: [[0, 0]],
    hudHide: 194.5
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
  for (const t of [61.3, 75.8, 88.5, 106.7, 114.3, 121.3, 140.0, 144.1]) {
    add(fx.flashes, t, 0.09, 0.24, 'white');
    add(fx.shakes, t, 5, 0.20);
  }

  // ================================================================ 进度条分段
  const SEGS = [
    [0, 7.6, '免责'], [7.6, 15.4, '片头'], [15.4, 44.4, '断供'], [44.4, 52.4, '分岔'],
    [52.4, 99.8, '突围'], [99.8, 131.4, '海啸'], [131.4, 152.5, '黄昏'], [152.5, 167.8, '洗牌'],
    [167.8, 194.5, '反转'], [194.5, 225, '尾声']
  ].map(([t0, t1, label]) => ({ t0, t1, label }));

  // ================================================================ 标签
  const labels = [
    { style: 'city', maxSpan: 130, from: 16.0, keys: ['tokyo', 'kumamoto', 'santaclara', 'dresden', 'penang', 'singapore', 'dubai', 'pyeongtaek'] },
    { style: 'city', from: 27.7, to: 36.2, keys: ['beijing', 'shenzhen', 'wuxi', 'hefei'] },
    { style: 'city', from: 52.5, to: 59.4, keys: ['beijing', 'shenzhen', 'wuxi', 'hefei'] },
    { style: 'city', from: 106.7, to: 112.4, keys: ['brussels', 'dresden'] },
    { style: 'cityMinor', from: 154.2, to: 167.8, keys: ['shanghai', 'shenzhen', 'beijing', 'wuxi', 'hefei', 'hsinchu', 'eindhoven', 'brussels', 'dresden', 'tokyo', 'kumamoto', 'seoul', 'pyeongtaek', 'washington', 'santaclara', 'newdelhi', 'bengaluru', 'hochiminh', 'penang', 'singapore', 'riyadh', 'dubai'] },
    { style: 'cityMinor', from: 169.4, to: 194.1, keys: ['bengaluru', 'newdelhi', 'hochiminh', 'penang', 'singapore', 'riyadh', 'dubai'] }
  ];

  // ================================================================ 组装
  window.TL = {
    W, H, fps: FPS, duration: DUR,
    proj: { type: 'equirect', lon0: 0, lat0: 0 },
    factions,
    factionColors: { cn: '#ff9a9a', us: '#8fb6ff', eu: '#c9b3ff', jp: '#8ee6ee', kr: '#ffb56a', gs: '#ffe08a' },
    arcColors: { cn: [255, 196, 72], us: [120, 165, 255], eu: [200, 170, 255], jp: [140, 225, 235], kr: [255, 180, 110], gs: [255, 215, 130] },
    arrowColors: {},
    chips: {},
    music: {
      bpm: BPM, warBpm: WBPM, endBpm: EBPM,
      sections: [
        { t0: 0, t1: 7.6, bpm: BPM, style: 'intro' },
        { t0: 7.6, t1: 15.4, bpm: BPM, style: 'build' },
        { t0: 15.4, t1: 36, bpm: BPM, style: 'us' },
        { t0: 36, t1: 45, bpm: BPM, style: 'actors' },
        { t0: 45, t1: 52.4, bpm: BPM, style: 'breath' },
        { t0: 52.4, t1: 99.8, bpm: BPM, style: 'build' },
        { t0: 99.8, t1: 125, bpm: WBPM, style: 'war' },
        { t0: 125, t1: 152.5, bpm: BPM, style: 'after' },
        { t0: 152.5, t1: 167.8, bpm: BPM, style: 'countdown' },
        { t0: 167.8, t1: 194.5, bpm: EBPM, style: 'real' },
        { t0: 194.5, t1: 225, bpm: EBPM, style: 'refs' }
      ]
    },
    cam, hud, cards, dialogs, arcs,
    log: [], callouts: [], blasts: [], arrows: [], actors: [], wcam: [],
    worldView: [],
    labels,
    progress: { segments: SEGS },
    fx
  };
})();

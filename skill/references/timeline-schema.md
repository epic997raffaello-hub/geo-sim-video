# `timeline.js` 字段字典

`engine/timeline.js` 导出 `window.TL`，是整个片子的剧本 + 分镜。`renderAt(t)` 只读它，改完 `node tools/dump_timeline.js` 即时生效。

## 顶层字段

| 字段 | 说明 |
|---|---|
| `W, H` | 画布尺寸，固定 `1280, 720` |
| `fps` | 30 |
| `duration` | 总时长（秒），模板 225.0；长篇例 360.0 |
| `proj` | `{ type: 'equirect', lon0: 0, lat0: 0 }` 等距圆柱投影：`x=(lon-lon0)*cos(lat0)`、`y=-(lat-lat0)`，北朝上全球视图，镜头靠 `span` 推近 |
| `factions` | 阵营数组，**顺序即绘制顺序（后面的盖在前面上）**。`{key, name, data, fill, edge, edgeW, glow}`；`data` 对应 `engine/data/<name>.js`（`cn` 用 `china`） |
| `factionColors` | `{key: '#hex'}` 用于 UI 点缀（HUD、进度条、徽章等） |
| `arcColors` | `{key: [r,g,b]}` 连线颜色 |
| `flags` | 国旗标注表：`{ key: { file: 'cn.png', mode: 'tile' } }`；`key` 与 `places[].iso` 对应，实际图像由 `flags.js`（data URL）提供。**只用于标注**（窗格、气泡头像、对比卡、标题卡、窗格小地图），主地图不铺旗 |
| `arcs` | 城市连线，见下 |
| `demos` | 示意层（左侧 600×400 面板），见下 |
| `cam` | 相机关键帧，**由 `SEG` 自动生成，不要手写** |
| `hud` | 左上地点 HUD 列表 |
| `dialogs` | 对白列表（底部气泡 / 异地窗格） |
| `cards` | 字幕卡列表 |
| `fx` | 闪白/震屏/冲击/火花/隐藏 HUD |
| `progress` | `{segments: [{t0, t1, label}]}` 底部进度条 |
| `labels` | 城市标签显隐窗口 |
| `music` | `{bpm, warBpm, endBpm, sections: [{t0, t1, bpm, style}]}`；`style` 取值 `intro build us actors breath war after countdown real tribute refs`（仅 `make_audio.py` 使用） |
| 兼容保留 | `arrowColors/chips/log/callouts/blasts/arrows/actors/wcam/worldView` 传空即可（模板均空） |

> 已移除的旧字段：`countryGeo` / `flagAlpha` / `flagFocus`（主地图国旗铺地已废弃，见「历史遗留」）。

## 镜头 `SEG` 与 `buildCam()`

```js
const SEG = [
  // [holdStart, holdEnd, lon, lat, span, viaSpan?]
  [0,    7.8,   30, 12, 310],           // 全球
  [7.8,  15.2,  42, 22, 275],           // 缓慢推近
  [16.4, 25.8,  9,  51, 21],            // 埃因霍温（上一段无 viaSpan → 直接推近）
  [27.7, 36.2,  112,32, 40, 260],       // 上海：跨洲 → 带 viaSpan，拉远到 260 再平移推近
];
```

- `span`：视野经度跨度（度）。全球约 `310`，洲际 `220–300`，区域 `15–40`。数值越小越近。
- `viaSpan`（第 6 项）：
  - **有值** → 在「上一段 `holdEnd`」到本段 `holdStart` 之间自动插入三拍：`28%` 处先拉远到 `viaSpan`（仍在旧位置）→ `72%` 处平移到新位置（仍 `viaSpan`）→ `holdStart` 推近到位。这就是「先缩小 → 平移 → 再放大」的转场。
  - **缺省** → 直接在两段间插值（同一区域连续推近/拉远时用）。
  - 经验值：跨洲 `220–300`，相邻国家 `60–120`，同城不设。转场时长 1.3–2.2s。
- 每段 `holdEnd` 会生成一个保持关键帧，但该段内镜头不是死的：`buildCam` 会把 `span` 缓慢缩到 `0.905×`（`span≥150` 的全球段 `0.968×`）并横移约 `1.4%/0.4%`，画面持续缓推。
- 规则：`holdStart` 严格递增；`holdStart < holdEnd`；`holdStart` 必须 ≥ 上一段 `holdEnd`。

## `hud`（左上角地点条）

```js
{ t: 16.2, tag: 'NETHERLANDS · EINDHOVEN', place: '荷兰 · 埃因霍温',
  date: 'EARTH / EP01 / 02', status: '2026 · 出口管制升级', level: 2 }
```

- 出现时刻 `t` 通常与对应镜头 `holdStart` 对齐（-0.2s 左右淡入）。
- `date` 用 `EARTH / EPxx / NN` 递增，不表示年份（年份放 `status`）。
- `tag` 英文大写 `COUNTRY · CITY`；`place` 中文 `国家 · 城市`。
- 中国台湾地区写 `TAIWAN, CHINA · HSINCHU` / `中国台湾地区 · 新竹`，香港、澳门同理。
- 画面上「架空推演 · 纯属虚构」与 HUD 在 16.0s 后开始淡入；`fx.hudHide` 之后 1.5s 淡出。示意层展开时 HUD 的日期行会自动淡出（见 `demos`）。

## `dialogs`（对白 → 底部气泡 / 异地窗格）

```js
{ t0: 16.8, t1: 19.3, who: 'nl', name: '荷兰设备工程师', text: 'EUV，十万个零件。' }
```

- `t0/t1`：显示区间，2.2–3.2s；相邻两条留 ≥ 0.2s。
- `who`：两字母键，决定徽章底色与单字。已登记：`cn` 中 / `us` 美 / `nl` 荷 / `eu` 欧 / `jp` 日 / `kr` 韩 / `tw` 台 / `in` 印 / `vn` 越 / `sa` 沙 / `gs` 南 / `gb` 英；未登记的回落为 `·` 灰块。新增键改 `engine.js` 的 `DIALOG_BADGES`。
- `text`：建议 10–20 字、不超过 24 字；引擎会 28px 起自动缩字（最小 22px），仍放不下按标点折成两行、气泡加高。
- `name`：角色名。**必须带城市名**（「布鲁塞尔能源专员」），引擎据此算说话地；没有城市名时写 `at: 'brussels'`；`who` 只作最后回落（`cn→hefei`、`us→washington`、`eu→brussels`、`jp→tokyo`）。
- **本地镜头**（说话地 = 镜头锚点城市）：底部气泡；头像右下角挂一面小国旗（按 `places[].iso`，无 iso 不挂），圆徽章仍显示阵营字。
- **异地**（说话地 ≠ 镜头锚点；全球镜头下所有说话人）：右上/四角弹 REMOTE 窗格（368×236），**台词显示在窗格下方的台词条**（23px 起自动缩到 19px、按标点折两行、左缘阵营色条 + 小三角），底部气泡不再重复；窗格顶栏 = 小国旗 + 阵营字徽章 + 角色名（19px），中部 348×120 小地图（当前国家叠国旗），底部音量条。连续异地台词（间隔 ≤ 0.85s 且同一说话地）合并为一个会话。
- **槽位**：`WIN_SLOTS` 有 RT/RM/RB/LT/LB 五个位置（本地镜头与全球镜头两套 y），`WIN_PREFS` / `WIN_PREFS_G` 按 `iso` 给偏好顺序，再结合空位（避开 HUD、左侧示意面板、底部气泡、进度条）动态挑一个，并按会话 `k|t0|t1|mode` 锁定不跳。改位置/尺寸只改 `engine.js` 这几张表。
- 气泡在屏幕底部 `y = H-116`（约 y 604–690）；局部镜头底部 `x 0–520` 与右侧 `x ≥ 888` 是窗格区，镜头里避免在这两块放长期可见的标签。

## `demos`（示意层 · 左侧面板）

```js
{ kind: 'tape', t0: 168.06, t1: 188.82,
  marks: { cut: 168.31, hang: 170.98, delay: 173.75, self: 179.24, enough: 185.03 } }
```

- 面板固定 600×400，位于 `(56,110)`；出入场 `inWindow(t, t0, t1, 0.3, 0.26)`；顶栏由 `header`（标题）/ `right`（年份 · 地点）覆盖，缺省用示意函数自带的文本。
- **地图右移**：`demoPanK(t)` 在任意 demo 激活期间（间隔 ≤5s 的 demo 合并为一个窗口）把镜头整体右移 `DEMO_PAN = 200px`，HUD 日期行随之淡出——避免面板挡住镜头锚点；不要关掉。
- `marks`：该示意内各步动作的发生秒（键名由对应 `kind` 的函数定义，通常就是台词开口时刻 +0.2s 左右）。文档表中的键名见 [references/adaptation.md](references/adaptation.md)「示意层示例库」。
- `flashes`（可选）：`[[时刻, 时长, 强度, 'amber'|'white'], ...]`，并入全片闪白；强度 ≤ 0.46（再高画面发灰）。示例见 `qcurve`。
- `budget`（可选，`tritium` 用）：切换为「预算/额度」版式（三个月刻度条）。
- 面板与 REMOTE 窗格互相避让：`winBlocked()` 把面板区域（x 56–656, y 110–510）算作禁区，窗格自动换右侧槽位。
- 示例库 15 种 `kind`：`ring` `tritium` `tokamak` `qcurve` `choke` `firstwall` `heavywater` `tape` `tbr` `cheap` `tariff` `catchup` `iter` `switch` `microgrid`。全部实现在 `engine.js` 的 `drawDemos` 分发 + 各自 `drawXxx(t, d, box, a)` 函数；新题材照抄一个改数据与文案，并在 `drawDemos` 加一行 `else if`。

## `cards`（字幕卡）

每张卡：`kind` + `t0/t1` + 各自字段。`t0` 尽量落在音乐小节线（`60/BPM*4` 的整数倍）。相邻卡不重叠。

| kind | 字段 | 视觉 | 用法 |
|---|---|---|---|
| `disclaimer` | `en, title, lines[], foot` | 全屏纯色文字卡，line 逐条入 | 片头免责 4 行 + 底部一行 foot |
| `maintitle` | `kicker, zh, sub, size?` | 红字阴影大标题 + 红下划线 + 金色副标 | 片头主标题；`size` 默认 72（1280 屏） |
| `note` | `title, en, lines[]` | 居中深色面板，左侧琥珀色竖条，line 逐条滑入 | 信息卡，≤ 3 行，每行 ≤ 16 字 |
| `quote` | `lines[], sub?, size?` | 0.88 黑遮罩 + 居中大字 | 金句；≤ 3 行；`size` 40–46；`sub` 小字落款 |
| `chapter` | `date, zh, note` | 全屏黑（0.988）+ 红 `date` + 124px 大字 + 红线 + `note` | 章节点题（「2026 / 分岔点 / 推演假设 · 非史实」） |
| `title` | `zh, en, pos?, flag?` | 居中偏上（`cy=190`）深色条 + 红竖条，zh 42px + en 小字；`flag` 在条右侧加该国小国旗（48×32，白描边） | 幕中翻转点标题；`pos:'bottom'` 放下方 |
| `numbers` | `title, en, items:[{v,l,c}], note?` | 横向大数字 108px 逐项弹入，项间琥珀色 `→` | 趋势数字，2–3 项；`c` 是数字颜色（如 `'#f5a524'` `'#ffd479'`）；底部 `note` 20px |
| `versus` | `left/right: {tag, big, sub, flag?}` | 左右对撞面板（各 488×238），左红 `C.red` / 右钢蓝 `#7f9fd6`，中缝金色圆圈 `VS`；`flag` 给该栏加 ~12% 旗面水印 + 右上角小国旗 | 中外对撞结论；`big` ≤ 6 字，`sub` ≤ 14 字 |
| `ledger` | `title, en, headA, headB, headC, rows:[[a,b,c,color?]], note?` | 全屏半透明 + 三列表格，行逐条滑入 | 十年账本对账；≤ 4 行；`rows[i][3]` 可覆盖第三列颜色（默认琥珀） |
| `refs` | `en, title, groups:[{head, items[]}], note` | 全屏深色 + 金色光晕 + 分组列表（行数多时自动缩字号，防止溢出） | 数据与文献；三组：真实基线 / 推演估算 / 说明 |
| `end` | `lines[3]` | 全屏 0.90 黑 + 三行居中 | 片尾声明 |

旧模板遗留卡种（`hook compare verify assess branches number real tribute tribute2`）仍在引擎里，模板不用，新片不建议使用。

**示例**（`t0/t1` 必须自己排）：

```js
cards.push({
  kind: 'versus', t0: 273.0, t1: 280.4,
  left:  { tag: 'CHINA · 2040',  big: '电比水便宜', sub: '一度，一分钱', flag: 'cn' },
  right: { tag: 'EUROPE · 2040', big: '账单还在涨', sub: '电网，还是旧的', flag: 'eu' }
});
cards.push({ kind: 'title', t0: 287.14, t1: 290.64, zh: '2042 · 加一道税', en: '2042 · A TAX ON ELECTRONS', flag: 'eu' });
```

## `arcs`（城市连线）

```js
const arc = (t0, dur, from, to, f, t1) => arcs.push({ t0, dur, from, to, f, t1, kind: 'cable' });
arc(17.2, 5.0, 'eindhoven', 'washington', 'eu', 25.6);
```

- `from/to` 是 `places.js` 的 key；`f` 决定颜色（`arcColors[f]`）；`t1` 是截止消失时刻（与镜头结束对齐）。
- 线条为虚线流动效果，出现在镜头推近到位后 0.3–0.4s。

## `fx`

```js
const fx = {
  flashes: [], shakes: [], punches: [],         // 由 cards 与 demos.flashes 自动生成，不建议手写
  sparks: [['eindhoven', 16.2, 25.6], ...],    // 城市火花 [placeKey, t0, t1]
  hudHide: 194.5,                               // 之后 1.5s HUD 淡出（尾声/文献前）
  alerts: [], glitch: [], ash: [[0, 0]],
  faction: [[0.2, 0], [1.0, 1]],               // 阵营整体亮度/存在感关键帧
  clashes: [], radars: [], countdown: [],
  microShake: [[0, 0]], desat: [[0, 0]]
};
```

模板里的自动生成规则（`for (const c of cards)`）已经按卡种配好闪白/震屏/冲击强度；新增卡种不用改。示意层的瞬时冲击写在 demo 的 `flashes` 里，由 `drawFlash` 合并绘制。

## `progress.segments`

```js
[[0, 7.6, '免责'], [7.6, 15.4, '片头'], [15.4, 44.4, '断供'], ...].map(...)
```

分段首尾相接覆盖全片；`label` 2–4 字；间距对齐各幕边界。

## `labels`

```js
{ style: 'city', maxSpan: 130, from: 16.0, keys: ['tokyo', 'kumamoto', ...] }
{ style: 'cityMinor', from: 154.2, to: 167.8, keys: [...] }
```

- `style: 'city'` 正常字号，`'cityMinor'` 小号灰字（只在 `span` 足够大或该窗口内出现）。
- `from/to` 限定显示时间窗（可省略 `to`）；`maxSpan` 限定仅当镜头 `span` ≤ 该值时显示（防止特写时标签挤满）。

## `places.js`

```js
window.PLACES = {
  shanghai: { n: '上海', x: 121.47, y: 31.23, k: 'cap', f: 'cn' },
  hefei:    { n: '合肥', x: 117.27, y: 31.86, k: 'city', f: 'cn', iso: 'cn' },
  ...
};
```

- `n` 中文名（`drawLabels` 与说话地推断显示用）、`x` 经度、`y` 纬度、`k: 'cap'|'city'`（首府/城市点样式）、`f` 所属阵营键（决定点颜色，与 `factionColors` 对应）、`iso` 国旗键（对应 `flags/` 文件名与 `TL.flags`，用于窗格小国旗、窗格小地图、气泡角标；没有就只显示阵营字）。
- 新增城市直接按格式追加，必须同时登记到某条 `hud`/`dialogs`/`labels`/`arcs` 才会出现。

## 常用时间网格（模板 BPM=108）

- `BAR = 60/108*4 = 2.222s`；卡片起点落在 `k * BAR` 附近（例如 52.4、99.8、154.5、195.0 均大致对齐）。
- `WBPM=132` 用于海啸段（99.8–125）；`EBPM=96` 用于反转与尾声。
- 使用外部音轨时：`BPM` 仅作 `make_audio` 用，实际以音轨重拍为准，手动把 `cards[].t0`、`SEG[].holdStart` 往重拍上贴。

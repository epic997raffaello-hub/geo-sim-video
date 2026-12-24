---
name: geo-sim-video
description: 制作「架空推演 · 对话体地图信息图」横屏视频（1280×720，3–6 分钟）：全球地图镜头 + 底部角色对白 + 异地 REMOTE 窗格（国旗标注、动态槽位、台词条）+ 左侧示意层面板（装置 / 机理 / 图表演示）+ 对撞卡 / 大数字卡 / 十年账本卡 + 配乐，全部由代码逐帧渲染成 MP4。当用户要做地缘、产业、科技、能源类推演或对比类信息图视频（如「假如国产芯片全链路突围十年后」「假如可控核聚变 2040 年商业化」「某条供应链断了会怎样」），或要修改、重建这类视频工程时使用。不要用于真人实拍剪辑、PPT 讲解、纯文字内容或竖屏短视频。
agent_created: true
---

# 地缘推演 · 对话体地图信息图视频

把一段「假如……十年后会怎样」的推演，做成 3–6 分钟的横屏信息图视频：地图镜头推拉 + 底部角色对白 + 异地 REMOTE 窗格 + 左侧示意层（装置 / 机理 / 曲线演示）+ 字幕卡（对撞 / 数字 / 账本）+ 配乐，全部由 HTML Canvas 逐帧渲染并经 ffmpeg 封装。

**剧本是第一位的，包装是第二位的**：这类片子好不好看，八成取决于台词是否够短够狠、有没有「立 flag → 回旋镖」、数字是否够硬；但**只有地图 + 对白 = 不合格**——凡是台词点名了具体东西（壁、钨、第一炉、专利、关税、电网开关），画面上就必须有对应的示意层在演示，否则观众只看到一张静止的地图。先写剧本并让用户过目，再做示意层设计（和用户确认），最后才动时间线与全篇渲染。

## 成品规格

- 1280×720、30fps、H.264 + AAC 48kHz 立体声、3–6 分钟（样例：EP01 225s；长篇 EP02 360s）
- 画面是时间 `t` 的纯函数 `renderAt(t)`，任意时刻可复现、可抽帧验收
- 底部有对白气泡 + 伪波形 + 节点进度条；左上地点 HUD、右上「架空推演 · 纯属虚构」空心字
- 异地说话 → REMOTE 窗格（368×236，带国旗、动态槽位、窗格台词条）；本地镜头 → 底部气泡（头像带国旗）
- 示意层：`demos` 声明的左侧演示面板（600×400），激活时地图自动右移 200px 让位
- 国旗只作为**标注**出现在信息组件上（窗格、气泡头像、对比卡、标题卡、窗格小地图），**不在主地图上平铺**

## 环境要求

Python 3（`playwright` `Pillow` `numpy` `scipy`）、Node.js、ffmpeg（`build.py` 依次找 `FFMPEG_EXE` → 工程 `bin/` → PATH → `imageio-ffmpeg`）、本机 Chrome（`CHROME_EXE` 可指定路径，否则用 Playwright `channel="chrome"`）。pip 装包用 `-i https://mirrors.aliyun.com/pypi/simple/`。

## 流程（每步跑通再进下一步）

命令中的 `<工程>` 指工程目录。所有命令在工程根目录执行。

### 1. 建工程并跑通示例

```bash
python <skill目录>/scripts/init_project.py <工程目录>
node tools/dump_timeline.js
python tools/capture.py --out build/chk --times "10,60,150" --quality 88
python tools/sheet.py build/chk build/chk.jpg --cols 3 --width 640
```

模板自带完整可跑的 **EP01 芯片突围**（2026—2036，225s，等距圆柱全球投影，6 阵营，29 条对白，对撞 / 数字 / 账本卡）。能出图说明环境 OK；接着替换成新题材。

### 2. 剧本先行（核心步骤，不要跳过）

先写 `<工程>/01_script_plan.md`：一句话主题 → 幕骨架 → 每段对白逐条列出（含 `who` / 角色名 / 台词）→ 用到的卡片与示意层 → 真实基线与推演假设。剧本经用户确认后再改时间线。

写剧本必须遵守 [references/script-method.md](references/script-method.md) 的三条法则（**立 flag → 回旋镖**、**硬数字**、**中外对撞**），并避开这些坑：

- 单条对白 **建议 10–20 字、别超 24 字**（取消了 14 字硬限制；引擎自动缩字到 22px，仍放不下按标点折两行）；一条只讲一件事；单条展示 2.2–3.2s
- 每条对白 `who` 用两字母键（cn/us/eu/jp/kr/in/sa/gs…），角色一律虚构匿名（「合肥聚变堆工程师」这类）
- 每幕至少一个可记的数字；数字卡 ≤ 3 项，账本卡 ≤ 4 行
- 关键台词要能被后文原句打回（回旋镖）：至少 2 组，间隔 ≥ 2 幕
- 长片（6 分钟）按「主命题 + 暗线」双线写（例：EP02 主线可控核聚变、暗线高温超导），并为每条关键台词标出**它需要什么画面演示**——这张表就是下一步的示意层清单

### 3. 示意层设计（第二重要，先出样板再全篇）

台词点名了具体事物却只给地图 = 不合格包装。把第 2 步标出的「需要演示」逐条转成 `demos` 条目（左侧 600×400 面板上的装置 / 机理 / 曲线演示），并和用户确认样板段后再铺全篇：

- 每个 `demo`：`{ kind, t0, t1, header?, right?, marks: {...} }`；`marks` 是面板内各动作的发生秒（从台词时间推），如 `{ cut: 168.31, hang: 170.98, delay: 173.75 }`
- 面板自带头条（标题 + 年份 · 地点）与出入场淡入淡出；激活期间地图自动右移 200px、HUD 日期行淡出（`demoPanK`）
- 面板与 REMOTE 窗格互相避让（左侧被面板占用时窗格自动换右侧槽位）
- 现有 15 种 `kind` 是 EP02 留下的**示例库**（`tokamak / tritium / qcurve / ring / choke / firstwall / heavywater / tape / tbr / cheap / tariff / catchup / iter / switch / microgrid`），新题材在 `engine.js` 的 `drawDemos` 里加一行 `else if (d.kind === 'xxx') drawXxx(t, d, box, a);`，函数照 [references/adaptation.md](references/adaptation.md) 的「示意层配方」写
- 细节：面板内文字 13–24px、贴边留 12px 以上；底部结论条别压面板底边；需要「冲击」时在 timeline 的 demo 里加 `flashes: [[t, dur, strength, 'amber'|'white']]`（会并入全片闪白，别超过 0.46 强度，否则发灰）

### 4. 地理数据与阵营

- 世界底图与阵营陆块由 `tools/build_data.py` 顶部的 `FACTIONS` 决定（`ADM0_A3` 合并）；原始数据用 `python tools/fetch_raw.py` 下载（Natural Earth 1:50m + DataV 中国国界）
- 模板已随带处理好的 `engine/data/*.js|json`（world/china/usa/eu/jp/kr/gs），不换阵营就不用重跑
- 新增或更换阵营：改 `build_data.py` 的 `FACTIONS` → 重跑 `fetch_raw.py` + `build_data.py` → 在 `engine/index.html` 里按顺序加上对应 `data/xxx.js`
- `places.js` 已含 25 个常用地点（经度/纬度/首府或城市/阵营键 `f`/国旗键 `iso`）；新地点按同样格式加进去，`iso` 写国旗代码（`cn/eu/us/jp/in/sa/ae/ke…`，对应 `flags/` 下的文件名）
- 旗帜素材：把 `<key>.png`（或 svg）放进 `engine/flags/`，跑 `python tools/build_flags.py` 重新生成 `flags.js`（data URL，避免 file:// 污染 canvas）。现行素材取自 flagcdn.com（320px 宽 PNG）

### 5. 改时间线（`engine/timeline.js`）

`window.TL` 就是剧本 + 分镜。只改这个文件（加 `places.js`、`index.html` 的 data 列表）。全部字段见 [references/timeline-schema.md](references/timeline-schema.md)，常用改点：

| 位置 | 作用 |
|---|---|
| `DUR` / `BPM` | 总时长与音乐网格；卡片 `t0/t1` 落在小节线上 |
| `factions` / `factionColors` / `arcColors` | 阵营颜色与数据文件 |
| `SEG` | 镜头分段 `[holdStart, holdEnd, lon, lat, span, viaSpan?]`；带 `viaSpan` 的段会自动「先拉远 → 平移到新位置 → 推近」，跨洲 220–300，区域 60–120，转场 1.3–2.2s；每段 hold 自动缓推 + 锚点脉冲 |
| `hud` | 每条镜头左上角地点 HUD（`tag/place/date/status`），`date` 用 `EARTH / EPxx / NN` |
| `dialogs` | 对白，`t0/t1/who/name/text`（可选 `at` 指定说话地）。说话地 ≠ 镜头锚点时自动弹窗格 |
| `demos` | 示意层面板（见第 3 步）；`kind` 对应 engine 的绘制函数 |
| `cards` | 字幕卡：`disclaimer` `maintitle` `note` `quote` `chapter` `title` `numbers` `versus` `ledger` `refs` `end`；`title` / `versus` 可带 `flag` |
| `flags` | `{ key: { file: 'cn.png', mode: 'tile' } }`，key 与 `places[].iso` 对应（`flags.js` 提供数据） |
| `arcs` | 城市间虚线连线（贸易 / 设备 / 算力流向），`arc(t0, dur, from, to, faction, t1)` |
| `fx` | 闪白 / 震屏 / 冲击由 `cards` 与 `demos.flashes` 自动生成；`sparks` 是城市火花 `[key, t0, t1]`，`hudHide` 控制 HUD 淡出时刻 |
| `progress.segments` | 底部进度条分段 `[t0, t1, 标签]` |
| `labels` | 城市标签显隐窗口（`style: 'city' \| 'cityMinor'`） |
| `music.sections` | 段落风格（只对 `make_audio.py` 合成有意义；使用外部音轨时仅作记录） |

**顺序建议**：先排 `SEG` 镜头 → 对齐 `hud` → 填 `dialogs`（顺带确认窗格出现位置）→ 加 `cards` → 加 `demos` → 补 `arcs`/`fx`/`progress`/`labels` → `music.sections`。

### 6. 抽帧验收（循环到满意）

```bash
node tools/dump_timeline.js
python tools/capture.py --out build/v1 --times "20,58,110,158" --quality 92
python tools/sheet.py build/v1 build/v1.jpg --cols 2 --width 960
```

专挑 **卡片出现后 0.8–1.5s**、**示意层每个 `marks` 动作后 0.3–0.6s**、**对白显示中段** 抽帧，检查：台词是否完整、气泡/窗格是否压住示意面板或 HUD、面板内文字是否贴边溢出、数字卡三项是否都在画面内、国旗标注是否清晰而不抢戏。修改后再抽。**不要跳过抽帧直接渲染全片**（6 分钟 10800 帧，返工成本高）。

### 7. 音频

- **优先让用户提供音轨**（原片配乐/授权音乐）：`python tools/build.py --audio "<绝对路径音轨>" ...` 会转 48k 立体声并用 `volume=1.5dB` 匹配响度；此时按音轨重排时间线，让卡片 / 镜头转折落在重拍上。音轨短于成片时用 `-stream_loop` 循环（或先剪一条循环铺满并做接缝淡入）
- 没有音轨时用 `tools/make_audio.py` 合成（`build.py` 默认会调它）：它读 `build/timeline.json`，按 `music.sections` 的风格与卡片时间点布鼓点/重音；新增卡种需同步在 `make_audio.py` 的 `CARD_T` / 音效分支里登记
- 成片音频响度参考：原片 mean ≈ −15.5dB，成片 −15.6dB 左右算对齐

### 8. 全片渲染与片段样板

```bash
# 全片
python tools/build.py --workers 4 --quality 90 --audio "<绝对路径音轨>" --final "<成片名>.mp4"
# 只渲一段（送给用户确认样板，帧号仍按全片索引、音频自动对齐片段）
python tools/build.py --start 247.4 --end 285.2 --audio "<绝对路径音轨>" --final "S8_样板.mp4"
# 无音轨（合成）时去掉 --audio
```

`build.py` 一条龙：导出时间线 → 准备音频 → 4 进程逐帧截图 → ffmpeg 封装到 `output/`。支持 `--workers`、`--quality`、`--audio`（**必须绝对路径**）、`--start/--end`（片段）、`--skip-render`（只重做音频与封装）、`--skip-audio`（复用 `build/audio.wav`）、`--keep-frames`、`--final`。帧序列写系统临时目录，可用 `FRAMES_DIR` 覆盖。4 进程约 1.0–1.2 帧/秒。

### 9. 成片抽帧复核

```bash
ffmpeg -y -ss 58 -i output/<成片>.mp4 -frames:v 1 build/chk_58.jpg
ffmpeg -hide_banner -i output/<成片>.mp4 -af volumedetect -vn -f null - 2>&1 | grep -E "mean_volume|max_volume"
```

至少复核开头标题、一张对撞卡、一张数字卡/账本卡、对白、每张示意层的两个动作帧、片尾文献；并核对时长 / 分辨率 / 帧率 / 音轨（`ffmpeg -i` 头部输出）。确认无黑帧、无叠字、无错位。

## 硬性约束

1. **合规**：中国国界只用 DataV（`fetch_raw.py` 已内置）；**中国领土不叠国旗**（含窗格小地图的中国版图）；「中国台湾地区」统一表述（HUD 写 `TAIWAN, CHINA · HSINCHU` / `中国台湾地区 · 新竹`）；香港、澳门同理
2. **推演与史实分开**：真实基线（公开数据）+ 推演估算（标注「推演估算 · 非史实」）分列；片头 `disclaimer`、片尾 `refs` 必须完整；角色全员虚构匿名；片中 `refs` 不超过三组、逐条缩字号避免溢出
3. **对白长度**：单条建议 10–20 字、上限 24 字（别为凑字数砍信息，也别把长段落塞进来）；引擎自动缩字（最小 22px）与超长折两行；单条展示 2.2–3.2s
4. **镜头转场用 `viaSpan`**：跨洲/跳区必须「缩小拉远 → 平移 → 放大到位」，不要直接划过去；同区域相邻镜头可直接推
5. **卡片时间不冲突**：每张卡 `t0 < t1`、相邻卡不重叠；`t0` 落在小节线上
6. **关键帧时间严格递增**（`buildCam` 已保证，不要手改 `cam`）
7. **国旗只作标注、不铺主地图**：主画面地图上**不**平铺/叠加国旗（引擎已去掉该逻辑，不要加回 `drawCountryFlags` / `countryGeo`）；国旗只出现在：窗格顶栏、气泡头像角标、对比卡两栏水印与角标、标题卡右上角、窗格小地图的当前国家填充。旗帜必须是真实图片经 `build_flags.py` 打包成 data URL；中国旗帜不用于领土填充
8. **文字卡单屏只放一件事**：`note` ≤ 3 行且每行 ≤ 16 字；`quote` ≤ 3 行；`versus` 左右 `big` ≤ 6 字、`sub` ≤ 14 字
9. **画面不能静止 / 异地说话要开口**：`buildCam` 自动缓推 + 锚点脉冲；说话人不在当前镜头城市时引擎自动弹 REMOTE 窗格（368×236，顶栏国旗 + 阵营字徽章 + 小地图 + 下方台词条），连续异地台词自动合并为一个会话，窗格槽位按国家偏好动态挑空位（避开 HUD / 示意面板 / 气泡 / 进度条）并锁定不跳。前提：角色名带城市名（「布鲁塞尔能源专员」），没有城市名时写 `at: 'brussels'`；不要写成「欧洲官员」这种无城市写法
10. **示意层先确认样板再全篇**：新增/改示意层后先用 `--start/--end` 渲一段给用户确认，再铺全片；面板激活时地图右移是设计（不是 bug）
11. **修改方式（工作约定）**：涉及包装思路、镜头、时长、大改之前先和用户讨论并确认，再动手；不要先改了再解释

## 交付

成片放 `output/`，验收拼图放 `build/` 或 `output/`。告知用户：成片路径、时长、选用了哪条音轨、改了什么、抽帧复核结果。

换题材的完整操作清单、引擎改造点、示意层配方与踩坑记录见 [references/adaptation.md](references/adaptation.md)。

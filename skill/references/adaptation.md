# 换题材清单 · 引擎说明 · 踩坑

## 工程结构

```
<工程>/
  engine/
    index.html     画布 1280×720 + 拖动条；按顺序引入 data/*.js → flags.js → places.js → timeline.js → engine.js
    engine.js      绘制引擎（约 6200 行）：投影/镜头、地图、HUD、对白、窗格、示意层、波形、进度条、各卡种、特效
    timeline.js    ★ 剧本 + 分镜（只改它 + places.js + build_data.py）
    places.js      地点表（含 iso 国旗键）
    data/          地理数据（world/china/usa/eu/jp/kr/gs 的 .js 与 .json）
    flags/ flags.js 真实国旗素材（12 面：cn eu us jp in sa ae ke fi fr gb ussr）及其 data URL 打包
  tools/
    fetch_raw.py   下载 Natural Earth + DataV 原始数据
    build_data.py  合并阵营陆块 → data/*.js|json（顶部 FACTIONS 配置）
    build_flags.py 打包 flags/ → flags.js
    dump_timeline.js  timeline.js → build/timeline.json
    capture.py     抽帧（--times 秒数列表 / --start --end --step）
    sheet.py       拼图
    make_audio.py  程序合成 BGM（备选，默认 build.py 会调用）
    build.py       一键：导出时间线 → 音频 → 并行渲染 → 按段/全片封装
  build/   output/   中间产物 / 成片
```

## 换题材：操作清单

按顺序做，每步都可单独验证。

1. **建工程**：`python <skill>/scripts/init_project.py <新工程目录>`，跑模板示例确认环境正常（`dump_timeline` → `capture --times` → `sheet`）。
2. **写剧本**：`01_script_plan.md`，按 `script-method.md` 的骨架列对白、卡片、数字、真实基线；**给每条关键台词标出它需要什么画面演示**。先给用户确认。
3. **选阵营**：确定本片哪几方上色。改 `tools/build_data.py` 的 `FACTIONS = {key: [ADM0_A3, ...]}`；需要新国家时到 Natural Earth 的 `ADM0_A3` 码查。中国永远走 DataV（`china.js`），不要放进 `FACTIONS`。重跑：`python tools/fetch_raw.py` → `python tools/build_data.py`。模板已带一份处理好的数据，不换阵营可跳过。
4. **改 `engine/index.html`** 的 `<script src="data/...">` 列表：删掉不用的阵营 js，加上新生成的。
5. **写 `places.js`**：新城市 `key: { n, x, y, k, f, iso }`；`x` 经度、`y` 纬度；`iso` 写国旗代码（决定窗格/气泡/小地图用哪面旗，缺省则只显示阵营字）。模板带 25 个常用地点。
6. **改 `timeline.js`**：
   - 顶部 `DUR`、`BPM`（随后按音轨或估算）
   - `factions` 只保留本片阵营（顺序决定叠放）
   - `flags` 列出用到的国旗 key（与 `flags.js` 对应）
   - `SEG` 镜头表：先只排镜头，抽几帧看落位
   - `hud` 与 `SEG` 一一对应
   - `dialogs` 按剧本填；抽几帧看哪些台词触发窗格、落在哪个槽位
   - `cards` 按剧本填（`t0/t1` 不重叠）；`title`/`versus` 可加 `flag`
   - `demos` 按示意层清单填（`kind` + `t0/t1` + `marks`）；新示意先写 `drawXxx` 再挂 `drawDemos`
   - `arcs`、`fx.sparks`、`progress.segments`、`labels`、`music.sections`
7. **示意层先出样板段**：新增或改动的示意先 `python tools/build.py --start A --end B --audio <绝对路径> --final "样板.mp4"` 渲一段，让用户确认后**再铺全篇**（不要直接全片重渲）。
8. **剧本与镜头对齐音乐**：若用外部音轨，先看音轨的能量转折（`ffmpeg -i x.wav -af astats` 或直接听），把 `SEG[].holdStart` 与 `cards[].t0` 往重拍上贴；音轨短于片长时剪一条循环音轨（原曲铺满 + 接缝 1.2s 淡入）并让 `DUR` 等于音轨长度。
9. **抽帧验收**（必做）：每张卡出现后 0.8–1.5s、每条对白中段、**示意层每个 `marks` 动作后 0.3–0.6s** 各抽一帧；拼图检查重叠与溢出。
10. **渲染**：`python tools/build.py --workers 4 --quality 90 [--audio 音轨] --final "<名字>.mp4"`。6 分钟 / 30fps = 10800 帧，4 进程约 2.5–3 分钟/千帧；先 `--start/--end` 打分段样板。
11. **成片复核**：从 mp4 里按关键时刻抽 4–12 帧，确认封装后画面/时长/音轨正常（`ffmpeg -i` 看 `Duration`、视频流 1280×720/30fps、音频 48k 立体声；`volumedetect` 看 mean/max）；`ffmpeg -v error -i out.mp4 -f null -` 确认无解码报错。

## 音频

- **首选外部音轨**（用户提供的原片配乐或授权音乐）：`build.py --audio <绝对路径>` 会 `-vn -af volume=1.5dB -ar 48000 -ac 2` 转成 `build/audio.wav`，成片再 `-af volume=-1.5dB`。
  - 原片（EP01 参考）音轨 mean ≈ −15.5 dB，处理成成片 −15.6 dB 左右即对齐。校验：`ffmpeg -i out.mp4 -af volumedetect -f null - 2>&1 | grep mean_volume`。
  - `--audio` 传**绝对路径**；片段渲染（`--start/--end`）时 ffmpeg 用 `-ss` 对齐片段起点。
- **程序合成**：`tools/make_audio.py`，读 `build/timeline.json` 按 `music.sections` 风格（`intro/build/us/actors/breath/war/after/countdown/real/tribute/refs`）与 `CARD_T`（卡种 `title/chapter/number/compare/note/verify/assess/quote/maintitle/versus/numbers/ledger`）在卡片入场处放重拍。风格是电子鼓+弦乐垫底，偏通用；**风格要求高时优先外部音轨**。

## 引擎改造点（相对原 history-sim-video 模板）

维护 `engine.js` 时知道这些是自加的：

**地图与镜头**

- `POLAR` 兼容判断加 `equirect`；`proj()` 新增等距圆柱分支（`x=(lon-lon0)*cos(lat0)`，`y=-(lat-lat0)`）
- `timeline.js` 的 `SEG`/`buildCam` 是本 Skill 新增的镜头模板语法（原模板是手写 `cam` 数组）；每段 hold 内自动缓推（局部 `span×0.905`、全球 `0.968`）并轻微横移 1.4%/0.4%
- `camState`/`camAt` 把当前镜头 `lon/lat` 写进 `CAM`，供 `sceneAnchor()` 判断「镜头锚定在哪个城市」，从而决定是否弹异地窗格、脉冲环画在哪
- `drawScenePulse`：镜头锚点脉冲环与十字刻度（让局部镜头不静止）
- 运动模糊减弱：采样 `n=8`、`vx0=vx*0.75`、`vz` 封顶、透明度 `0.34/i`
- **主图不再铺国旗**：已删除旧版 `drawCountryFlags` / `countryGeo` / `countryPolys`（以及 `timeline.js` 的 `flagAlpha`/`flagFocus`）。`flagOnPath()` 只剩「阵营旗（factions[].flag，默认不配）」与「窗格小地图当前国家」两处调用。不要把它加回主地图

**HUD / 对白 / 窗格**

- `drawHudTopLeft` 重写：红色 tag 条 + 地点大字 + `Earth / EPxx / NN`；日期行在示意层展开（`demoPanK`）时淡出；`drawHudTopRight`：场景标签 + 空心字「架空推演 · 纯属虚构」
- `drawDialogs`（底部气泡）：28px 起、放不下自动缩到 22px、再放不下折两行；左缘阵营色条；头像圆徽章为阵营字 + 右下角小国旗（`places[].iso` → `TL.flags`）；窗格会话期间跳过对应本地台词，避免气泡与窗格台词条重复
- `activeRemote` / `drawSpeakerWindow`：异地说话人窗格（**368×236**，原 304×198）。顶栏 40×26 国旗 + 阵营字 + 地名 19px；小地图 348×120（46° 视野渲染 `paths.world`，当前国家用 `flagOnPath` 叠旗 0.66 并高亮描边）；底部音量条；**窗格下方台词条**（23px 起、最小 19px、折两行、左阵营色条 + 小三角，`WIN_CAP=96` 为它预留高度）。连续异地台词合并为一个会话
- **动态槽位**：`WIN_SLOTS`（RT/RM/RB/LT/LB，`yLocal` / `yGlobal` 两套 y）、`WIN_PREFS`（局部镜头，按国家偏好）、`WIN_PREFS_G`（全球镜头，中→右下 / 沙特→左上 / 欧盟→右中 / 美国→右上 等）、`winBlocked()` 检查 HUD / 示意面板 / 底部气泡 / 进度条占用，`WIN_CACHE` 按 `iso|t0|t1|mode` 锁定
- 窗格会话分组：`activeRemote` 只合并**同一说话地**（`speakerPlaceKey` 相同）的连续台词，跨国家切换时各自独立选槽位
- 窗格引线：非本地镜头（全球段）从该国城市点到窗格角画流动虚线

**示意层（demos）**

- `demoPanK(t)`：任意 demo 激活（间隔 ≤5s 合并）时把镜头右移 `DEMO_PAN=200`，HUD 日期行淡出（`drawHudTopLeft` 读它）
- `demoFrame(t, box, a, header, right, accent)`：600×400 半透明面板 + 顶栏 + 出入场
- `drawDemos`：按 `d.kind` 分发 15 个 `drawXxx(t, d, box, a)`：`ring` `tritium` `tokamak` `qcurve` `choke` `firstwall` `heavywater` `tape` `tbr` `cheap` `tariff` `catchup` `iter` `switch` `microgrid`
- `drawFlash` 合并 `demos[i].flashes`（`[t, dur, strength, 'amber'|'white']`）
- 渲染顺序：`drawDialogs → drawSpeakerWindow → drawDemos → drawCards`（卡片在最上层；窗格避让已把面板区算进去）

**卡种与其它**

- 新卡种：`drawVersus`（左右对撞，支持 `flag` 水印+角标）、`drawNumbers`（横向大数字）、`drawLedger`（三列账本）
- `drawTitleCard`：42px/112 高，支持 `flag`（条右侧小国旗）；`drawQuote` 多行 + `sub` + `size`；`drawMainTitle` 支持 `size`；`drawNote` 高度按行数自适应；`drawDisclaimer` 上移到 `H/2 - 28`；`drawChapter` 遮罩 0.988；`drawRefs` 不依赖旧 `tribute` 结构 + 多行自动缩字号
- `drawWave`（装饰伪波形）、`drawProgress`（底部分段进度条）
- `build.py` 新增 `--audio`、`--skip-render`、`--start/--end`（片段渲染：帧号仍用全局索引，音频 `-ss` 对齐）、`find_ffmpeg()` 自动解析
- `make_audio.py` 增加 `versus`/`numbers`/`ledger` 的入场音效

## 示意层配方（写一个新的 `drawXxx`）

1. **函数签名**：`function drawXxx(t, d, box, a)`。`box = {x, y, w, h}` 是 600×400 的面板区域，`a` 是 `inWindow` 的 0..1 透明度，`d` 是 timeline 里的 demo 条目（`d.marks.xxx` 是各动作时刻）。
2. **框架**：开门见山
   ```js
   function drawXxx(t, d, box, a) {
     const m = d.marks || {};
     const cb = demoFrame(t, box, a, d.header || '面板标题', d.right || '2030 · 合肥', '#f5a524'); // 返回内容区内框 {x,y,w,h}
     // 用 inWindow(t, m.foo, m.foo + 0.45, 0.18, 0.18) 得到某一步的入场进度 p
     // 用 clamp((t - m.foo) / 0.9, 0, 1) 做生长/点亮/计数动画
   }
   ```
   `demoFrame` 已处理面板底板、边角、出入场缩放/淡出；回调内先 `ctx.save(); ctx.globalAlpha *= a;`（`demoFrame` 内部已乘 a，直接画即可），结束 `ctx.restore()`。
3. **节奏**：每个 `marks.xxx` 对应一句台词开口时刻（+0.15~0.3s），动画 0.35–0.9s 完成；一步一个视觉变化（点亮/打叉/盖章/滑入/数字跳），不要一口气全出。
4. **布局安全区**：内容区距面板边 ≥ 12px；底部结论条留 26px 以上，别压底边；标签贴右/下边缘时先测 `measureText` 往回缩。
5. **配色**：主色可用 `C.red/#f5a524/#45b6cc` 与阵营色 `factionColors`；「推演估算」类数字在面板底部加小字说明。
6. **挂接**：在 `drawDemos` 里加 `else if (d.kind === 'xxx') drawXxx(t, d, box, a);`，在 `timeline.js` 的 `demos` 里加 `{ kind: 'xxx', t0, t1, marks: {...} }`。
7. **联动**：需要屏闪/轻震时在 demo 里加 `flashes: [[t, dur, strength, 'amber'|'white']]`（强度 ≤ 0.46）；需要地图让位时无需操作（`demoPanK` 自动右移）。

### 示意层示例库（EP02 留下的 15 种，可改文案复用）

| kind | 面板内容 | marks 键（时刻表） |
|---|---|---|
| `ring` | 托卡马克环形线圈搭建 + 等离子体点亮 | `build` `sun` |
| `tritium` | 氚库存条 / 月度预算刻度（`budget:true` 切版式） | `drain` `world` |
| `tokamak` | 真空室剖面：磁体吊装→钨瓦→等离子体→破裂→烧穿→换壁 | `coils` `wall` `plasma` `quench` `burn` `replace` |
| `qcurve` | Q 值曲线 0.04→1.30，Q=1 虚线、并网开关（配 `flashes` 屏闪） | `rise` `grid` |
| `choke` | 四道封锁闸门：胶带/磁体/专利/人才逐个切断 | `tape` `magnet` `patent` `talent` |
| `firstwall` | 第一壁材料清单：钨/钢/铍 → 切供 → 报废 | `cut` `scrap` |
| `heavywater` | 重水堆与氚：出口罐 → 唯一来源 → 条款印章 | `sell` `only` `terms` |
| `tape` | 胶带产业链：切断→悬空→延期→自研→够用 | `cut` `hang` `delay` `self` `enough` |
| `tbr` | 增殖包层：产氚→TBR→循环闭合 | `gen` `tbr` `cycle` |
| `cheap` | 平价之后：电解铝 / 海水淡化 / 沙漠种粮 三卡依次点亮 | `alu` `water` `grain` |
| `tariff` | 电力加税：本地成分环形 0→70%、条款、并网刀闸 ON→OFF | `tax` `local7` `cut` |
| `catchup` | 钱曲线 vs 电曲线，中隔「电网」 | `fast` `money` `grid` |
| `iter` | 工期横道 12→7 年、+30 亿徽章、议会 2 年红条 | `cut` `money` `argue` |
| `switch` | 微网拓扑：光伏/储能→总闸→淡化/铝/算力，关闸点亮节点 | `who` `on` |
| `microgrid` | 88 点阵逐亮 + 「第一次有电的人」计数到 6.8 亿 | `on` `count` |

## 踩坑记录

| 现象 | 原因 | 处理 |
|---|---|---|
| 抽帧全黑或页面 NOT READY | 某条 `hud`/`dialogs` 引用了 `places.js` 里不存在的 key，或 `cards` 缺字段导致 `pageerror` | 看 `capture.py` 打印的 `PAGEERROR`；`dump_timeline.js` 后直接跑 `capture` 看报错 |
| 镜头落位后画面发糊/拖影 | 运动模糊过强，或某段缺少保持关键帧 | 用 `SEG` 模板（自动生成 hold 关键帧）；不要手写 `cam` |
| 镜头转场「刷一下就过去」 | 没设 `viaSpan`，直接长距离插值 | 跨洲/跳区加 `viaSpan`（220–300），同区域 60–120 或不设 |
| 示意面板挡住镜头锚点（城市点） | 面板固定左侧，锚点居中 | `demoPanK` 自动右移 200px；若仍不够，调 `DEMO_PAN` 或把该段 `SEG` 的 `lon` 往西偏 3–5° |
| 示意面板顶住 HUD 日期 | HUD 日期行在 y≈100 | 日期行随 `demoPanK` 自动淡出，不要改回去 |
| 窗格与示意面板重叠 | 窗格槽位没避开面板 | `winBlocked()` 已把面板区算作禁区，窗格自动换右侧槽位；改 `WIN_SLOTS` 时保持互斥 |
| 窗格在不同段之间乱跳 / 同一会话左右跳 | 槽位按帧动态挑 | `WIN_CACHE` 按 `iso|t0|t1|mode` 锁定；同一句话的连续台词靠 `speakerPlaceKey` 归组 |
| 本地镜头冒出窗格、或底部气泡与窗格台词条重复 | `windowHosted`/`drawDialogs` 的跳过条件不对 | 本地镜头（说话地 = `sceneAnchor()`）只走底部气泡；异地/全球段由窗格承载台词，`drawDialogs` 里 `if (rem && rem.d === d && rem.local) continue` |
| 屏闪后画面发灰/过曝 | `flashes` 强度 > 0.5 或时长过长 | 白闪强度 ≤ 0.44、时长 ≤ 0.46s；琥珀闪 ≤ 0.30 |
| 示意层底部数字压面板底边 | 内容区 y 值过大 | 底部结论行上移，或缩短面板内纵排布；验收时专门抽该帧 |
| 全局段窗格台词条被底部进度条压住 | 槽位 `yGlobal` 太低 | 现为 330（RT/RM 104、RM 236、RB/LB 330），如需更宽正文调 `WIN_W` 与 `WIN_CAP` |
| 同一国家多条窗格同时出现（老版本） | `activeRemote` 把不同国家的连续异地台词合并了 | 已改为按 `speakerPlaceKey` 切分；换国家即新会话 |
| 地图国旗平铺后画面发脏 / 洗白 | 旗面纹理叠加在地图上把底图信息盖掉 | **已废弃主地图铺旗**（用户反馈：不要平铺，只在窗格/徽章/卡上标注）；不要恢复 `drawCountryFlags` |
| 片段渲染 `--audio` 用相对路径报错 | build.py 内 ffmpeg 的 cwd 不是工程根 | 传绝对路径 |
| 片段渲染抽帧对不上时间 | `--start/--end` 后帧号仍是全局索引 | 抽帧用全片时间（`capture.py --times <全片秒>`），不是片段内秒 |
| `build.py` 报 `ffmpeg` 不可用 | 系统 PATH 无 ffmpeg | `pip install imageio-ffmpeg`，或设 `FFMPEG_EXE`，或把 ffmpeg 放 `<工程>/bin/` |
| 画面出现错误国界 | 用了 Natural Earth 的中国边界 | 中国只用 DataV（`china.js`）；不要替换 |
| 成片音频偏小/偏大 | 外部音轨响度没对齐 | 用 `volumedetect` 看 mean；调整 `build.py` 里 `--audio` 的 `volume=` 值与封装时 `-af volume=` 互抵后的净值 |
| 通过 `file://` 直接 load 图片字体失效 | canvas 被污染 | 国旗一律走 `flags.js` data URL |
| 章节/卡片残留残影 | 旧版遮罩透明度不足 | `drawChapter` 遮罩 0.988；保持 |
| 文献卡行数多时溢出 | `refs` 分组行数不固定 | `drawRefs` 已按总行数自动缩字号；仍建议每组 ≤ 4 条 |
| 真实旗舰素材缺失 / 窗格显示「南」 | `places[].iso` 没写，或 `flags.js` 里没打包该国旗 | 在 `flags/` 放 `<key>.png` → `python tools/build_flags.py`；`places.js` 对应城市加 `iso` |

## 已知限制

- 无旁白，靠对白字幕 + 卡片叙事；若要旁白需另行加 TTS 音轨并把对白改成「通话感」节奏。
- 底部波形是装饰性伪波形（`hash` 生成），不反映实际音频包络。
- 质检脚本 `check_blur.py`/`check_sync.py` 未随模板提供，改为人工抽帧验收。
- 地理数据是静态文件；`build_data.py` 每次全量重建，不增量更新。
- 示意层函数库是 EP02 题材的示例（文案、数字写死在各 `drawXxx` 里）；换题材时改文案与 `marks` 即可，但更推荐按配方新写函数，不要把旧题材的专有名词留在新片里。

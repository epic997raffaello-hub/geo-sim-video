# geo-sim-video · 架空推演视频

> 把一段「假如……十年后会怎样」的推演，做成 3–6 分钟的横屏信息图视频。  
> 没有演员、没有素材库、没有剪辑软件——每一帧都是时间 `t` 的函数，改一行时间线，全片重算。

两支成片：**EP01《芯片突围》**（225s）与 **EP02《人造太阳》**（360s，10800 帧 / 80 条对白 / 18 张卡片 / 16 条示意层）。  
本仓库包含改造后的渲染引擎、`geo-sim-video` Skill、两期工程的时间线与剧本，以及 EP02 的全过程复盘（文章 + 手机长图）。

> 成片视频（含配乐）可到抖音 / B 站观看；**因配乐版权原因，仓库不分发带配乐的完整成片**。复现时请自备音轨。

---

## 画面预览

| 开场 · 合肥 · 环形装置示意 | Q 曲线 · 并网瞬间 |
|---|---|
| ![开场](docs/assets/01_开场_合肥_环形装置.jpg) | ![Q 曲线](docs/assets/05_Q曲线_并网.jpg) |

| 真空室 · 烧穿换壁 | 第一壁 · 材料断供 |
|---|---|
| ![真空室](docs/assets/04_真空室_烧穿换壁.jpg) | ![第一壁](docs/assets/06_第一壁_材料断供.jpg) |

| 2040 平价之后 · 全球镜头的 REMOTE 窗格 | 中欧对比卡 |
|---|---|
| ![全球窗格](docs/assets/10_平价之后_全球窗格.jpg) | ![对比卡](docs/assets/11_对比卡_电比水便宜.jpg) |

| 电力加税 · 本地成分仪表 | 微电网 · 没等电网，灯先亮了 |
|---|---|
| ![电力加税](docs/assets/12_电力加税_环形表.jpg) | ![微电网](docs/assets/14_微电网_点阵.jpg) |

---

## 仓库里有什么

```
.
├── skill/                         geo-sim-video Skill（可直接安装）
│   ├── SKILL.md                   制作流程、规格、验收清单
│   ├── references/
│   │   ├── script-method.md       剧本方法：立 flag → 回旋镖、硬数字、对撞
│   │   ├── timeline-schema.md     timeline.js 全字段：镜头 / 对白 / 卡片 / 窗格 / 示意层 / 国旗
│   │   └── adaptation.md          换题材改造指南、15 种示意层配方、踩坑表
│   ├── assets/template/           起手工程（引擎 + 数据 + 国旗 + 工具，EP01 示例时间线）
│   └── scripts/init_project.py    新建工程
├── episodes/
│   ├── ep01-chip/                 EP01《芯片突围》剧本与工程源码
│   └── ep02-fusion/               EP02《人造太阳》剧本（v1 / v2）与工程源码
├── docs/
│   ├── ep02-retrospective.md      EP02 全过程复盘：从选题、剧本、包装到合规
│   ├── ep02-retrospective.html    图文版（750 宽手机排版）
│   ├── ep02-retrospective.png     图文长图（1125 × 11589）
│   └── assets/                    20 张成片实拍帧
└── LICENSE
```

两期工程都是**纯内容源码**：`proj/engine/`（引擎、地点、国旗、时间线、地理数据）+ `proj/tools/`（抽帧、拼图、构建、音轨等脚本）。`build/`、`output/`、`bin/` 与音频素材不入库。

### 引擎能力

- **1280×720 / 30fps / H.264 + AAC**，`renderAt(t)` 纯函数，可任意抽帧验收
- **镜头**：等距圆柱投影，`viaSpan` 拉远 → 平移 → 推进，每段 hold 缓推
- **对白**：底部气泡自动缩字（28→22px）、按标点折两行；左上地点 HUD
- **REMOTE 窗格**：异地说话人 368×236 小窗（国旗 + 阵营字 + 46° 小地图 + 音量条 + 窗格下台词条），5 个槽位按国家偏好 + 画面空位动态挑选、会话内锁定，可拉引线到国家点位
- **示意层 `demos`**：左侧 600×400 面板，台词点名什么就演示什么；激活时主地图自动右移 200px 让位；全片 16 条，15 种 `kind`
  `ring` `tritium`（含预算模式） `tokamak` `qcurve`（含跨阈值屏闪） `choke` `firstwall` `heavywater` `tape` `tbr` `cheap` `tariff` `catchup` `iter` `switch` `microgrid`
- **卡片**：`disclaimer` `maintitle` `quote` `chapter` `note` `versus`（带国旗） `numbers` `ledger` `refs` `end` `title`（带国旗）
- **国旗**：只作**标注**——窗格顶栏、窗格小地图、气泡头像角标、对比卡水印、标题卡；主地图不铺旗

---

## 用 Skill 起新片子

```bash
# 安装（用户级）
cp -r skill ~/.workbuddy/skills/geo-sim-video
# Windows: Copy-Item -Recurse skill "$env:USERPROFILE\.workbuddy\skills\geo-sim-video"

# 新建工程（从模板复制）
python skill/scripts/init_project.py my_new_episode
cd my_new_episode
node tools/dump_timeline.js          # 导出并检查时间线结构
```

之后在对话里说「用 geo-sim-video 做一期：假如……」，按 `skill/SKILL.md` 的流程走：**写剧本并过目 → 设计示意层并确认 → 改时间线 → 抽帧验收 → 全片渲染**。

环境要求：Python 3（`playwright` `Pillow` `numpy` `scipy` `shapely`，必要时 `imageio-ffmpeg`）、Node.js、ffmpeg、本机 Chrome。pip 走 `-i https://mirrors.aliyun.com/pypi/simple/`。

### 常用命令（在工程目录 `proj/` 下）

```bash
# 抽帧 + 拼图验收（改完只抽几帧，先看再全片）
python tools/capture.py --out build/chk --times 20,91.5,257
python tools/sheet.py build/chk build/chk.jpg --cols 3 --width 640

# 片段渲染（只渲一段，验样板）
python tools/build.py --start 247.4 --end 285.2 \
  --audio /abs/path/to/loop360.wav --final sample_s8.mp4

# 全片渲染
python tools/build.py --audio /abs/path/to/loop360.wav --final EP02_人造太阳.mp4

# 不用 --audio 时，build.py 会调用 tools/make_audio.py 合成音轨（EP01 / 模板）
```

> `--audio` 必须传**绝对路径**；`ffmpeg` 查找顺序：`FFMPEG_EXE` → 工程 `bin/` → PATH → `imageio-ffmpeg`。

---

## 两期片子

### EP01《芯片突围》（225s）

2026—2036，价格指数 100 → 62 → 33，6 个阵营、29 条对白，做了三版：砍文案 → 换原片配乐 + `viaSpan` 镜头 → 重写剧本加「立 flag → 回旋镖」与十年账本。它是试水，也是 `geo-sim-video` 的原型。

### EP02《人造太阳》（360s）

> 如果中国先点亮「人造太阳」，2040 年电价比水便宜，世界会怎样？

主线是可控核聚变，暗线是高温超导（2026.12《自然》14℃ / 一百万大气压）。11 幕：

| 时段 | 内容 |
|---|---|
| 0:00–0:15 | 免责声明 + 片头「假如中国先点亮人造太阳」 |
| 0:15–0:51 | 立 flag：合肥「先干起来」vs 欧美「永远还差三十年」 |
| 0:51–1:12 | 三条路：聚变 / 高温超导 / 押论文 |
| 1:12–1:57 | 2027 六千吨 → 2030 第一度电：Q 曲线跨过 1，并网屏闪 |
| 1:57–2:44 | 封锁四道闸门：胶带 / 磁体 / 专利 / 人才；断第一壁、卡重水堆；合肥自己炼钨、拉带材 |
| 2:44–3:27 | 2032 断链 → 自产胶带 → 2034 增殖包层 TBR > 1 → 十年账本 |
| 3:27–4:07 | 2036 追赶：「钱不是问题，电才是问题」；ITER 提前五年被议会拖回「净提前三年」 |
| 4:07–4:47 | 2040 平价之后：¥0.01/度；电解铝 / 海水淡化 / 沙漠种粮；「电比水便宜」vs「账单还在涨」 |
| 4:47–5:29 | 2042 电力加税：本地成分七成；「开关在谁手里？」；「没等电网，灯先亮了」 |
| 5:29–5:46 | 终局账本：谁押对了、谁丢了什么 |
| 5:46–6:00 | 尾声、数据与文献、片尾 |

剧本方法、包装三连改、示意层、国旗方案为何被否、数据口径——都写在 [`docs/ep02-retrospective.md`](docs/ep02-retrospective.md) 里。

---

## 数据与合规

片子是**架空推演**，不是预测，也不是新闻：

- **真实基线**（有公开出处）：EAST 1066 秒、BEST 2027 建成 / 2030 发电、氚许可 110 g、风光装机 18.4 亿千瓦、特高压 46 项、德国 0.40 欧/度与 573 小时负电价、2026 年 12 月《自然》14℃ 高压超导等
- **推演估算**（片尾标注「推演估算 · 非史实」）：Q 曲线数值、TBR 1.08、¥0.01/度、6.8 亿人、本地成分 0.7 等
- **说明**：全部角色虚构匿名；全部画面由代码逐帧生成

地图与表述遵循：中国国界使用 DataV 数据；中国领土不叠国旗（含窗格小地图）；「中国台湾地区」统一写法（HUD 写 `TAIWAN, CHINA · HSINCHU`）；片头 7 秒 `disclaimer`、片尾 `end` 不可删。

---

## 致谢与许可

本项目的渲染引擎改造自 **history-sim-video**（作者：郑雅斌，MIT License）：  
https://github.com/vhengeee-coder/history-sim-video

在此基础上重写了统一对白与窗格系统、示意层 `demos`、卡片体系、动态槽位与国旗标注、片段渲染，以及 `geo-sim-video` Skill 的三篇方法论文档。遵循 MIT License，见 [`LICENSE`](LICENSE)。

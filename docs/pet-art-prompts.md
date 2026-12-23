# 桌宠形象提示词包（供专业游戏素材网站生成）

## 懒人版：只做 1 张图就够了

不用准备 9 个状态，也不用跑图生视频。**用任意文生图模型出 1 张正面全身图**，
后面的"动"全部由程序用 CSS 做（浮动、抖动、跳一下、睡觉变暗）。

**当前采用：DeepSeek 那只蓝色鲸鱼的卡通版**（直接复制）：

```
a cute chibi blue whale mascot, smooth rounded body, big round head, small tail fin,
tiny flippers, big friendly dark eyes, gentle smile, light-blue belly,
flat cel-shaded 2D game sprite, clean bold dark-navy outline,
main color DeepSeek brand blue (#4D6BFE), front view, full body,
centered with margin, simple solid light-gray background,
whale only, no human, no girl, no text, no watermark, square image
```

中文站贴这一条：

```
一只可爱的Q版蓝色小鲸鱼吉祥物，圆润光滑的身体、大圆头、小尾鳍、小鳍脚、大而友善的深色眼睛，
温柔微笑，浅蓝色肚皮，扁平赛璐璐风格的2D游戏精灵，干净粗深蓝描边，主体颜色为品牌蓝 #4D6BFE，
正面视角、全身、居中留白、纯浅灰背景，只有鲸鱼，不要人物，不要文字和水印
```

> 想要"会说话"的感觉，在最后加一句 `wearing a small white headset with a boom microphone`
> （戴白色小耳麦）；不加就是更贴近官方吉祥物。**推荐先出不戴耳麦的纯鲸鱼版**。

负面词（有这一栏就填，没有就不管）：

```
human, girl, anime girl, boy, text, watermark, letters, numbers, multiple characters,
extra limbs, extra fins, deformed, cropped, cut off tail, complex background,
photorealistic, 3d render, heavy texture, blurry, low contrast
```

如果网站支持**参考图 / 角色保持**：把 DeepSeek 的蓝色鲸鱼 logo 传进去当参考图，
强度调到中等偏低（30–60%），再填上面的提示词，出图会更像"官方那只鲸鱼变成卡通"。

> 一句提醒：如果以后要上架插件市场并公开发布，这只鲸鱼最好当作"原创卡通鲸鱼"来用，
> 别直接照搬官方 logo 图形，并在说明里写一句"与 DeepSeek 官方无关"。

设置：画幅 1:1、1024×1024、背景用纯浅灰或纯白即可（**不用绿幕**，我来抠图）。

**做完把图给我就行**（放到工作区任意位置，告诉我路径）。我负责：抠背景 → 缩到 512 →
接成 Web 桌宠，CSS 驱动动画。想更讲究，再加两张可选：一张"闭眼"、一张"张嘴"，
用局部编辑（只改眼睛 / 只改嘴）出，其余一律不用做。

### 要做几张图？

| 方案 | 张数 | 做什么 | 效果 |
|---|---|---|---|
| A 最省事 | **1 张** | 只做 `idle.png`（睁眼、闭嘴） | 能出声、能悬浮、能抖、能跳、睡觉变暗，但没有眨眼和嘴动 |
| B 推荐 | **3 张** | `idle.png` + `blink.png` + `talk.png` | 加上眨眼和说话嘴动，配合 CSS 就"活"了 |
| C 完整 | 6–8 张 | 再加 `alert`（抬鳍警觉）、`happy`（跃起开心）、`sleep`（蜷着睡） | 每个状态一个专属姿势，最像成品桌宠 |

**推荐 B（3 张）**：先出 `idle.png` 定稿，再对同一张图做两次**局部编辑**——

- `blink.png`（只闭眼）：`same character, same pose, same colors, only close the eyes, everything else unchanged`
- `talk.png`（只张嘴）：`same character, same pose, same colors, only open the mouth in a small round "o" shape, everything else unchanged`

> 下面才是完整版（9 个状态 + 图生视频 + 一致性流程），懒人版用不上，**先别看**。


配套插件：`dsh-voice-announce`（语音播报：完成 / 中断 / 出错 / 授权 / 提问 / 睡眠）。
目标不是画一张好看的角色图，而是**一次产出一整套状态一致、能直接接进插件的素材**。

---

## 0. 先定三件事（不先定，后面每张图都会不一样）

1. **角色锁**（Character Lock）：写清角色长什么样，每个 prompt 原样复制。
2. **风格锁**（Style Lock）：写法一致（赛璐璐平涂 / 粗描边 / 正面 3/4 全身 / 纯色平背景）。
3. **固定机位与画布**：同一画布、同一比例、同一条脚底基线，程序才能对齐切换。

> 网站通常不吃中文提示词，下面以英文为主；国产站（即梦、可灵、通义万相）贴中文版即可。
> 两张锁文本**不要改词、不要改顺序**，只改最后的 `POSE` 段。

---

## 1. 推荐角色：小鲸音（DeepSeek 品牌色的蓝鲸语音助手）

- 圆脸大头小身、深蓝短发 + 鲸尾发夹、**白色耳麦 + 细麦克风**（提示"语音"主题）
- 浅蓝卫衣 + 胸前白色声波小标、蓝色小鱼尾、短手短腿
- 配色：深蓝 `#1F2A44`、主蓝 `#4D6BFE`、浅青 `#7FD4FF`、白 `#FFFFFF`、肤色 `#FFE3D0`、点缀珊瑚 `#FF8A7A`

**角色锁（英文，原样复制）**

```
a chibi whale-girl voice assistant, round head, big dark-blue eyes, short navy-blue hair
with a small fin-shaped hair clip, white over-ear headset with a thin boom microphone,
light-blue hoodie with a tiny white sound-wave emblem on the chest, small blue tail fin,
stubby arms and legs, soft peach skin, 2-head-tall proportions
```

**风格锁（英文，原样复制）**

```
2D game character sprite, flat cel-shaded vector illustration, clean bold dark-navy outline,
soft pastel palette, front-facing three-quarter view, full body visible, centered,
generous margin, isolated on a solid flat #00FF00 chroma-green background, no ground shadow,
no text, no letters, no watermark, no frame, crisp anti-aliased edges, 1024x1024 square
```

**完整拼法**：`[风格锁] + [角色锁] + [POSE 段]`。大多数网站按 `Subject` / `Style` / `Negative` 分框，
就把这三段分别贴进去。

**角色三视图（先跑这张当参考图，后面每张都挂它）**

```
character design sheet, turnaround, same character shown in three views: front view, side view,
back view, standing T-pose, consistent proportions, flat white background, no text, no labels
```
再拼上角色锁 + 风格锁（把风格锁里的绿幕改成 `flat white background`）。

---

## 2. 备选概念（只想换角色，其余全不动）

| 概念 | 一句话角色锁 |
|---|---|
| **小喇叭**（提示音小精灵，最贴合"播报"） | `a tiny round blue megaphone creature with a face, big eyes, small arms, a white speaker-mouth that opens when speaking, a little bell on its head, 2-head-tall proportions` |
| **猫耳听筒**（中性可爱，避开鲸鱼扎堆） | `a chibi cat-eared headset robot, round head, glowing light-blue eyes, white headphones with a mic, small antenna with a blue light, tiny arms and legs, soft matte plastic, 2-head-tall proportions` |

选定一个后，把它的角色锁替换进上面所有 prompt 即可。

---

## 3. 逐状态 POSE 段（只换这一段）

| 状态 | 插件里什么时候出现 | POSE 段 |
|---|---|---|
| idle | 平时待机 | `standing idle, arms relaxed at sides, gentle smile, eyes open, calm, slight head tilt` |
| idle_blink | 眨眼帧 | 用 idle 图做局部编辑：`same character, same pose, only close the eyes (blink), everything else unchanged` |
| talk_a | 正在播报，嘴闭 | `standing, one hand slightly raised, mouth closed in a small smile, attentive eyes` |
| talk_b | 正在播报，嘴张 | `same pose as talk_a, mouth open in a small round 'o' shape as if saying one syllable, everything else unchanged` |
| alert | 需要授权 / 提问 / 催促提醒 | `standing on tiptoes, both hands raised to shoulder height, wide alert eyes, open mouth calling out, bouncy pose` |
| happy | 任务完成 | `jumping with joy, arms raised in a V, eyes closed in happy arcs, big smile, a few small sparkles around` |
| sad | 出错 / 被中断 | `slumped shoulders, drooping, eyes downcast, worried frown, one small sweat drop on the cheek` |
| sleep | 21:00–09:00 睡眠模式 | `sitting curled up, eyes closed, sleeping peacefully, head resting on arms` |
| wave | 插件加载 / 打招呼 | `waving one hand high, big friendly smile, standing, lively` |

> **不要在 prompt 里要文字/感叹号/问号**，AI 生成的字一定是乱码；`任务完成`、`需要你授权` 这些文字气泡由插件
> 用界面文字画，**只要角色姿态**。`!`、`?`、`Zzz` 也用界面元素叠。

---

## 4. 负面提示词（每个网站都填）

```
text, letters, numbers, watermark, signature, logo, ui elements, frame, border,
multiple characters, duplicate, extra limbs, extra fingers, deformed hands, bad anatomy,
cropped head, cut off feet, cluttered background, gradient background, drop shadow, floor,
photorealistic, 3d render, heavy texture, noisy, blurry, low contrast, jpeg artifacts
```

---

## 5. 图生视频（想要"真动态"再跑这组）

只做待机和说话两个循环就够，其余用 CSS 抖一下即可。

- **待机循环（2 秒无缝）**
  ```
  seamless looping animation, the character stands idle, gentle breathing, slow sway, one blink,
  static camera, no camera movement, no zoom, transparent background
  ```
- **说话循环（2 秒无缝）**
  ```
  seamless looping animation, the character talks, mouth opens and closes rhythmically,
  slight head bob, static camera, no camera movement, transparent background
  ```

导出优先 **WebM（带 alpha）**；不支持 alpha 就导出 GIF / APNG / PNG 序列，程序做循环。
帧数别贪多：待机 12–24 帧、说话 8–16 帧、12–15fps 足够，文件越小加载越快。

---

## 6. 交付规格（程序要按这个接）

| 项 | 要求 |
|---|---|
| 画布 | `512×512` 透明 PNG（网站出 1024 也行，统一缩到 512） |
| 人物占比 | 高度约 70%（≈360px），**脚底落在 y=470**，**水平居中 x=256** |
| 一致性 | 各状态头身比、描边粗细、配色一致 |
| 命名 | `idle.png` `idle_blink.png` `talk_a.png` `talk_b.png` `alert.png` `happy.png` `sad.png` `sleep.png` `wave.png` |
| 市场图标 | 另外裁一张 `icon-180.png`（512 裁成方形头像，给插件市场卡片，要 GitHub 托管） |
| 文件大小 | 单张 < 150KB（PNG 量化即可） |

背景处理：生成的绿幕/白底图，用抠图工具（网站自带或 remove.bg 一类）去背景；
**统一用同一套抠图参数**，否则不同状态的边缘毛糙程度会不一样。

---

## 7. 一致性操作顺序（很重要）

1. 先只生成 **idle**，挑出最满意的一张，定为主图。
2. 之后每个状态都把主图传成"参考图 / 角色保持 / Characters reference"，
   只改 POSE 段；有 Seed / Seed 锁定的保持同一个。
3. 各状态出 3–4 张候选，挑头身比、配色最接近主图的那张。
4. `idle_blink` 和 `talk_b` 用**局部编辑**（只改眼睛 / 只改嘴），别整张重画。
5. 最后统一检查：把 9 张拼一行看，头大小是否一致、脚底线是否对齐、蓝色是否一样。
6. 通过后批量缩到 512、去背景、量化、按命名表归档。

---

## 8. 这些素材怎么接进插件

**已实现：Windows 原生置顶透明浮窗**（`lib/pet-window.ps1`，WinForms + Win32 窗口跟随），
贴在 DeepSeek Harness 主窗口右下角、随窗口移动，DSH 不在前台时自动隐藏。
状态通过 `%TEMP%\dsh-voice-announce\pet-state.json` 传递，不经过任何 HTTP/Web 服务。

| 插件事件 | 桌宠状态 | 动作 |
|---|---|---|
| 默认 | `idle` | 眨眼 GIF + 轻浮动 |
| 正在播报（TTS 播放中） | `talking` | 说话 GIF + 轻微上下跳 |
| `approval/asked` / 提问 / 催促 | `alert` | 警觉 GIF + 左右抖 + 气泡文字 |
| `turn/end: completed` | `happy` | 跃起 GIF + 跳跃 |
| `turn/end: error/interrupted` | `alert` | 同警觉态 + 气泡文字 |
| 21:00–09:00 睡眠窗口 | `sleep` | 蜷睡 GIF + 缓慢呼吸 + Zzz |
| 插件加载 | — | 语音"语音播报已就绪"（桌宠保持 idle） |

当前素材映射（`sprite-actions/` 里 5 个 GIF）：
`idle`→`closing_eyes.gif`、`talking`→`talking.gif`、
`alert`→`raising_a_fin_into_a_guarded_alert_stance.gif`、
`happy`→`jumping_up_happily_with_cheering_fins.gif`、
`sleep`→`curled_up_sleeping.gif`。

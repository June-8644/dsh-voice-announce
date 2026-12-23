# dsh-voice-announce

给 DeepSeek Harness 加"语音喊话"：**任务做完**、**需要你授权**、**任务被中断/出错**时，用
Microsoft Edge TTS（就是 `edge-tts` 用的那个在线语音服务）合成一句中文播报，并从本机默认
扬声器放出来。

不需要 Python、不需要 API Key、不装 npm 依赖：合成走 Edge 的 readaloud 接口，播放走
Windows 自带的多媒体接口（MCI）。

```
任务完成  ← 一轮 Agent 结束时
需要你授权：运行命令  ← 工具调用等你点「允许」时
任务已中断  ← 你按了停止 / 任务被打断时
需要你回答一个问题  ← Agent 用 ask_user_question 问你时
```

## 它监听什么（不是猜的，是会话日志里的事实）

| 触发 | 依据 | 播报 |
|---|---|---|
| 任务完成 | 会话日志 `turn/end` 且 `reason.kind === 'completed'` | 任务完成 ×3，**不催** |
| 被中断 | `turn/end` 的 `reason.kind` 为 `aborted` / `interrupted` | 任务已中断 ×3，没处理就每 10 分钟再 ×3 |
| 出错 / 被拦截 / 输出超限 | `reason.kind` 为 `error` / `blocked` / `max-tokens` | 对应话术 ×3，没处理就每 10 分钟再 ×3 |
| 需要授权 | `approval/asked`（带工具名，例如 `pwsh` → "运行命令"） | ×3，没处理就每 10 分钟再 ×3 |
| 需要回答 | `tool/call` 且工具是 `ask_user_question` | ×3，没处理就每 10 分钟再 ×3 |

子 Agent（subagent）的会话默认不播报（`onlyRootSessions: true`），只播主会话。

### 重复与催促

- **每句连报 3 遍**（`repeatDone` / `repeatAttention`），中间停 350ms（`repeatGapMs`），
  所以听起来是三句独立的话，不是连成一串。
- **除了"任务完成"，其余四类都会催**。播报之后插件记住这条待办，
  **每 10 分钟**（`reminderIntervalMin`）再报一轮（`reminderRepeat` 遍）。
- **什么算"我处理了"**：
  - 授权 → 你批准/拒绝（`approval/decided`）；
  - 提问 → 你答完（`tool/result`）；
  - 中断 / 出错 → **该会话开始下一轮**（`turn/start`，即你回来发话或任务重新跑起来）。
    这也意味着：任务停在"已中断/出错"状态没人管，就会一直每 10 分钟催。
- 同时挂着好几条待办时，每轮提醒只念**最新那条**，避免一次念一分钟。
- `maxReminders: 0` 表示一直催到你处理为止；设成正数（如 `6`）则最多催 6 轮就放弃。

### 睡眠模式（默认 21:00–09:00 静音）

- 落在窗口内的事件**完全不播报**（记一行 `muted` 到日志，不排队、不攒着早上补播）；
- 窗口内的催促也静音，且**不消耗提醒轮数**（`reminder-muted`），所以早上 9 点后
  仍在等你的待办会按时再报一轮；
- 窗口按本机时间计算，可跨午夜，`quietFromHour: 21` + `quietToHour: 9` 就是
  "晚上 9 点到次日早上 9 点"。要**关掉睡眠模式**，把两个值设成一样（如都写 `0`）；
- 支持小数小时，例如 `22.5` = 22:30。

## 安装

**从插件市场 / npm 安装（上架后）**

```sh
dsh plugin --profile web add dsh-voice-announce
# 刚发布的 24 小时内 pnpm 不会自动选到新版本，要写明确版本：
dsh plugin --profile web add dsh-voice-announce@0.1.0
```

**从 GitHub 直接安装（还没有 npm 包时）**

```sh
dsh plugin --profile web add github:June-8644/dsh-voice-announce
```

装完打开 DSH 的「插件」页，在插件市场里搜索 `dsh-voice-announce` 点安装即可，或者用上面的命令行。
听到"语音播报已就绪"说明加载成功。

**手动安装（任意 profile，离线 / 开发）**

1. 把整个包目录复制到 `<profile>/plugins/dsh-voice-announce`；
2. 在 `<profile>/node_modules/` 下建一个 `dsh-voice-announce` 目录联接指向它；
3. 在 profile 的 `cordis.patch.yml` 末尾追加：

```yaml
- insert:
    - id: voice-announce
      name: "dsh-voice-announce"
      config:
        enabled: true
        voice: zh-CN-XiaoxiaoNeural
        repeatDone: 3
        repeatAttention: 3
        reminderIntervalMin: 10
        quietFromHour: 21
        quietToHour: 9
```

> 网络与权限：插件用微软 Edge TTS 在线合成，会把**要说的那句短文本**发到
> `api.msedgeservices.com`（不发送其他内容）；播放时 Windows 上会调 `powershell.exe`
> 的 `winmm` MCI 接口（每次播报一个短进程），macOS 用 `afplay`、Linux 用 `ffplay`。

**（原工作区里的开发安装脚本）**

插件源码在本仓库的 `plugins/dsh-voice-announce`，安装脚本把它链接进 DSH profile 并写入配置：

```powershell
# 一次即可（需要写 DSH 配置目录，会请求授权）
node tools/install-plugin.mjs
```

它做两件事：

1. `C:\Users\ttyy\.dsh\profiles\desktop\node_modules\dsh-voice-announce`
   → 指向本目录的目录联接（junction），所以改代码不用重装；
2. 在 profile 的 `cordis.patch.yml` 追加一行 `- insert:` 插件行，并备份为
   `cordis.patch.yml.voice-announce.bak`。

DSH 开着 HMR，配置改动会**即时生效**，不用重启（插件加载时会说一句"语音播报已就绪"）。
`cordis.patch.yml` 里还有一行 `- id: hmr` 把本目录加入 HMR 的源码监听，改完代码直接热加载。

> 也可以用「插件商城 / Plugins 页面」以 bundle 方式安装：包内自带 `cordis.patch.yml`，
> 把 `dsh-voice-announce` 加进 profile 的 `dsh.profile.bundles` 即可。**两种方式二选一**，
> 同一个 id 出现两次会报组合错误。

## 配置

改 profile 的 `cordis.patch.yml` 里 `voice-announce` 行的 `config`（保存即生效）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `voice` | `zh-CN-XiaoxiaoNeural` | 音色。`node lib/cli.js voices zh-CN` 可列出全部中文音色（`zh-CN-YunxiNeural` 男声、`zh-CN-XiaoyiNeural` 少女、`zh-CN-liaoning-XiaobeiNeural` 东北话…） |
| `rate` / `pitch` / `volume` | `+0%` / `+0Hz` / `+0%` | 语速、音调、音量，如 `+15%` 更快 |
| `onDone` | `true` | 任务完成时播报 |
| `onInterrupted` | `true` | 中断/停止时播报 |
| `onError` | `true` | 出错/被拦截/输出超限时播报 |
| `onApproval` | `true` | 需要授权时播报 |
| `onQuestion` | `true` | Agent 提问时播报 |
| `preview` | `false` | 在"任务完成"后把回复的第一句也念出来 |
| `previewChars` | `40` | preview 的截断长度 |
| `onlyRootSessions` | `true` | 只播主会话，忽略子 Agent |
| `announceOnLoad` | `true` | 插件加载时说一句"语音播报已就绪" |
| `warmup` | `true` | 启动时把固定话术预先合成缓存，事件来了立刻出声（否则首句要等 1~2 秒） |
| `logFile` | 空 | 每次播报写一行 JSONL，便于排查；当前指向工作区的 `voice-announce.log` |
| `dryRun` | `false` | 只记日志不出声，用来验证触发逻辑 |
| `dedupeMs` | `1500` | 同一句话在这个窗口内不重复播 |
| `repeatDone` | `3` | 任务完成/中断/出错时，一句话连报几遍（1~10） |
| `repeatAttention` | `3` | 授权/提问时，一句话连报几遍（1~10） |
| `repeatGapMs` | `350` | 连报之间的停顿（毫秒） |
| `reminderIntervalMin` | `10` | 待办没被处理时，每隔几分钟催一次（`0` 关闭催促） |
| `reminderRepeat` | `3` | 每轮催促连报几遍 |
| `maxReminders` | `0` | 最多催几轮；`0` = 一直催到你处理 |
| `nagOnInterrupted` | `true` | 被中断的任务也进入催促循环 |
| `nagOnError` | `true` | 出错/被拦截/输出超限的任务也进入催促循环 |
| `quietFromHour` | `21` | 睡眠模式起点（本机时间，0–24，可小数）；与终点相同 = 关闭 |
| `quietToHour` | `9` | 睡眠模式终点（可跨午夜） |
| `petEnabled` | `true` | 在 DSH 窗口右下角显示蓝鲸桌宠（Windows 原生浮窗） |
| `petSize` | `150` | 桌宠大小（像素，60–320） |
| `phrases` | `{}` | 覆盖话术，如 `{ done: "老板，搞定了", interrupted: "停了" }` |

## 桌宠（悬停在 DSH 窗口右下角的蓝鲸）

插件在 Windows 上启动一个独立的置顶透明小窗（`lib/pet-window.ps1`，用 `powershell.exe` 跑
WinForms），显示一只蓝鲸，跟着播报状态换动作，并在它上方显示正在播报的话。素材在 `sprite-actions/`：

| 桌宠状态 | 什么时候 | 用的图 |
|---|---|---|
| `idle` | 平时 | `closing_eyes.gif`（眨眼循环）+ 轻浮动 |
| `talking` | 正在语音播报 | `talking.gif` + 上下轻跳 |
| `alert` | 等你授权 / 回答 / 催促提醒 | `raising_a_fin_into_a_guarded_alert_stance.gif` + 左右抖动 |
| `happy` | 一轮任务完成后的几秒 | `jumping_up_happily_with_cheering_fins.gif` + 跳跃 |
| `sleep` | 21:00–09:00 睡眠时段 | `curled_up_sleeping.gif` + 缓慢呼吸 + Zzz |

**位置与可见性**：桌宠窗口每 250ms 读取一次 DSH 主窗口的位置，默认贴在 DSH 窗口右下角
（`right - 12px, bottom - 12px`）。**按住蓝鲸可以拖动**到任意位置，松手后记住位置：
偏移量（相对 DSH 窗口左上角）存进 `%TEMP%\dsh-voice-announce\pet-anchor.json`，所以重启后
还在原地，拖动 DSH 窗口时桌宠也跟着走，超出屏幕工作区会被夹回来。只有 DSH 窗口在前台时
才显示，切到别的程序或最小化时隐藏。它不抢焦点、不出现在任务栏、不改变 DSH 窗口本身；
透明区域点击穿透，只有鲸鱼身体能接住鼠标。

**状态通道**：不经过任何网络/HTTP 服务。宿主每 400ms 把状态以 JSON 写进
`%TEMP%\dsh-voice-announce\pet-state.json`（先写 `.tmp` 再改名，避免读到半截）；桌宠进程
轮询这个文件。宿主退出时桌宠进程也会检测到并自行关闭。

**右键菜单**：在鲸鱼上右键会弹出菜单——

| 项 | 作用 |
|---|---|
| 打开 DeepSeek Harness 窗口 | 把最小化的 DSH 窗口恢复并激活 |
| 关闭 DeepSeek Harness 窗口 | 发送关闭请求（先弹确认框，防误点） |
| 静音播报 / 取消静音 | 只静音语音；桌宠的动作、气泡照常。状态会记住（`%TEMP%\dsh-voice-announce\pet-muted.flag`） |
| 试听播报 | 立刻说一句"语音播报测试"（显式点击，会绕过静音和睡眠窗口） |
| 回到右下角 | 清除拖动后的位置，回到默认的 DSH 窗口右下角 |
| 退出桌宠 | 关掉鲸鱼窗口；重启 DSH 或重载插件后会再出现 |

**跨平台**：桌宠窗口目前只实现了 Windows（WinForms + Win32 窗口跟随）；macOS/Linux 上
不启动桌宠，语音播报和其它功能照常。没有桌面会话时（纯 headless `dsh web`）也自然没有窗口。

> 排查：`%TEMP%\dsh-voice-announce\pet-state.json` 是当前状态，`pet-window.log` 是桌宠脚本
> 的启动/报错日志；桌宠进程找不到 DSH 窗口（比如 `dsh web` 跑在浏览器里）就一直不显示。

## 卸载

1. 删掉 `C:\Users\ttyy\.dsh\profiles\desktop\node_modules\dsh-voice-announce`（是个目录联接）；
2. 在 profile 的 `cordis.patch.yml` 里删掉 `# Voice announcements:` 那一整段 `- insert:`，
   以及（如果不再需要）末尾 `- id: hmr` 那段源码监听。

保存即生效。想临时关掉而不卸载：把该行的 `enabled` 改成 `false`。

## 不用 DSH 也能测

```powershell
# 直接念一句（验证音色、音量、网络）；--repeat 3 连念三遍
& "D:\Program Files\DeepSeek Harness\DeepSeek Harness.exe" plugins\dsh-voice-announce\lib\cli.js say "测试一下语音" --repeat 3

# 看默认话术 / 列音色
... cli.js phrases
... cli.js voices zh-CN
```

## 排查

- **没有声音**：先跑上面的 `cli.js say`。能合成不能出声 → 看默认播放设备；
  出声 → 看 `voice-announce.log` 里的 `trigger` / `speak` / `error` 行。
- **`error` 行显示 `websocket handshake rejected: HTTP 403`**：Edge 的 DRM 令牌没通过。
  令牌算法在 `lib/drm.js`（`Sec-MS-GEC` v2，每 5 分钟一个窗口，依赖本机时间），
  机器时间偏差过大也会 403。
- **播报慢**：首次合成要建连（~1.3 秒）；`warmup` 会把固定话术提前合成好。
  带 `preview` 的动态句子无法预热。
- **一次说了两遍**：热重载的瞬间旧实例和新实例各说一句，属正常；重启后不会。
- **日志里只有 `trigger` 没有 `speak`**：合成失败了，看紧随其后的 `synth-error` 行。

## 免责声明 / 非官方

本插件是社区作品，**与 DeepSeek 官方无关，未获得官方背书、许可或授权**。
"DeepSeek"、"DeepSeek Harness" 仅用于说明兼容性（指示性使用）。插件里的蓝鲸桌宠是本项目
自行生成的**原创卡通形象**，不是 DeepSeek 官方 logo，也不代表官方。

## 实现说明

- `lib/index.js` — Cordis 插件入口：`export const name` + `export function apply(ctx, config)`，
  注册一个 `session/event` 监听器，把会话事实翻译成一句话。
- `lib/edge-tts.js` — Edge TTS 合成（`wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1`，
  需要 `Origin`、浏览器 UA 和 v2 令牌）。
- `lib/drm.js` — `Sec-MS-GEC` 令牌 v2（`CS64-SHA256`）实现。
  CS64 部分移植自 MIT 许可的 [node-edge-tts](https://github.com/SchneeHertz/node-edge-tts)，
  算法与参考实现 [edge-tts](https://github.com/rany2/edge-tts)（GPL-3.0）一致。
- `lib/ws.js` — 最小 RFC6455 客户端（Node 内置 `WebSocket` 发不了这些请求头）。
- `lib/speech.js` — 串行队列、磁盘缓存、预热、看门狗，播放调用 `powershell.exe` 的 MCI 接口。
- `lib/phrases.js` — 默认话术、`turn/end` 映射、把回复压成一句话的工具函数。

播放器按平台选：Windows → `powershell.exe` + `winmm` MCI；macOS → `afplay`；其他 → `ffplay`。

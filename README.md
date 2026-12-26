<div align="center">

<img src="public/synhale.svg" width="110" alt="Synhale logo" />

# Synhale

**半模块化呼吸声疗数字合成器** · A Semi-Modular Breath Synthesizer

呼吸的生物节律，与现代合成器的声音纹理，在此共生。

[下载最新版](https://github.com/met-tk/Synhale/releases/latest) · [核心特性](#核心特性) · [从源码运行](#从源码运行)

</div>

---

![Synhale 主界面 · 浅色主题与开普勒玫瑰动效](docs/screenshots/overview-light.png)

Synhale 是一件桌面乐器：呼吸引擎驱动声音与光影随节律起伏，四大独立声源经插槽式效果链汇入双 BUS 混音；同一台机器，既是严肃的半模块化合成器，也是沉浸式呼吸声疗仪器。内置呼吸状态机提供 Box 4-4-4-4 等多种节律引导，实录呼吸提示音与 12 套声疗预设开箱即用。

## 界面一览

深色主题下的同一舞台：

![深色主题 · 极简圆环动效](docs/screenshots/overview-dark.png)

八套纯单色光学呼吸动效，屏息阶段时间流速放缓，悬停之际禅意渐生：

![呼吸动效特写](docs/screenshots/stage-visual-closeup.png)

声学调制台 Console，从底部滑出的深色玻璃拟态控制舱：

![声学调制台](docs/screenshots/console.png)

呼吸节律、提示音色、动效与主题，尽在设置弹窗：

![设置弹窗](docs/screenshots/settings.png)

## 核心特性

**声源机架**

- OSC A：Serum 级 12-TET 音乐调谐，乒乓交替双振荡波表，4-Voice 立体声和弦引擎，PWM / Sync / Bend / Mirror 四倍过采样塑形
- Granular Cloud：17 款声学与物理建模采样，本地音频拖拽导入，倒吸包络与微粒功率补偿
- OSC B 与 Sub Drone：独立的发生、调谐与推子
- Ambient：120 款分类环境声景

**效果链与混音**

- Filter / Drive / EQ / Delay / Reverb / Dual LFO 等插槽式效果机架，拖拽实时重排
- 双 BUS 等功率交叉混音，3ms 微淡出调度，热插拔零爆音
- 全链路 setTargetAtTime 声学防爆音，极端调制下无咔嗒

**呼吸引擎**

- 呼吸状态机节律引导（Box 4-4-4-4、4-4-6-2 等多种节奏与自定义）
- 高保真实录呼吸提示音，极端场景纯合成平滑降级
- 12 套声疗预设，运行态切换平滑重新触发

**视觉舞台**

- 八套 100% 独立设计语言的纯单色呼吸动效
- 周期念珠与中心呼吸指示器，随节律明灭
- 零 Emoji 工业美学，冷灰、科技天蓝与极光青主色调

**桌面端**

- Electron 无边框一体化硬件机架外壳，后台与最小化状态下音频时钟零降频
- 浅色纸感与深色工作台双主题

## 下载与安装

前往 [Releases](https://github.com/met-tk/Synhale/releases/latest) 获取最新版本。

| 文件 | 说明 |
| --- | --- |
| `Synhale-Setup-x.y.z.exe` | 标准安装版，支持自选安装目录与快捷方式 |
| `Synhale-Portable-x.y.z.exe` | 绿色便携版，免安装直接运行 |
| `Synhale-x.y.z-release.apk` | Android 签名安装包 |

### 应用内更新

从 v1.3.0 起，Windows 和 Android 默认在启动后及每六小时检查一次正式版。可在设置的「关于」区域手动检查或关闭自动检查。发现新版时不会中断播放。确认下载后可查看进度、取消或重试，校验通过后再确认安装。使用 v1.2.3 或更早版本的用户需要先手动升级一次。

Windows 安装版沿用原安装位置，便携版保留原 EXE 的文件名和路径。安装前请保存工作，确认安装后应用会退出并重新启动。Android 会调用系统安装界面，首次安装可能需要允许 Synhale 安装应用。浏览器预览不执行更新。

更新器只从本仓库的 GitHub Releases API 或官方 `Synhale-updates.json` 获取发布信息。安装包下载遇到网络故障时可回退到内置镜像，始终按官方记录的文件大小和 SHA-256 校验。

## 从源码运行

```bash
npm install
npm run dev            # 浏览器开发模式
npm run build          # 生产构建
npm test               # 全量测试
npm run electron:dist  # 打包 Windows 安装版与便携版
```

桌面端开发（`npm run electron:dev`）加载 `dist/` 产物，需先执行一次 `npm run build`。

### 发布更新

1. 同步 `package.json`、锁文件和 Android 的 `versionName`，递增 `versionCode`，更新版本契约测试。运行 `npm test`，并在 Windows 上用 `node tools/test-update-handoff.cjs` 验证安装交接、便携版替换和回滚。
2. 构建两个 Windows 包及使用原证书签名的 Android Release 包，按上表命名放入 `release/`。将更新说明保存为 `release/vx.y.z-notes.md`。
3. 执行 `node tools/prepare-release.mjs`，从实际产物生成 `Synhale-updates.json` 和 `Synhale-x.y.z-SHA256SUMS.txt`。
4. 在对应的 `vx.y.z` 标签下创建 GitHub Release 草稿。上传三个包、清单和校验文件，核对摘要后发布为最新正式版。

### Android 播放性能

Android 使用 Capacitor WebView 与原生 Web Audio 节点。设备预算会将四核及以下或内存不超过 4GB 的移动设备归入低档，优先保住音频播放；不强制采样率，不改写保存的预设参数。

| 策略 | 低档 | 中档 | 高档 |
| --- | --- | --- | --- |
| 舞台帧率 / DPR 上限 | 30fps / 1 | 60fps / 1.5 | 60fps / 2 |
| React 呼吸状态刷新间隔 | 100ms | 50ms | 16ms |
| 预热任务并发数 | 1 | 2 | 4 |
| 环境声 / 粒子正向 PCM 缓存上限（每个库） | 24MiB | 48MiB | 128MiB |
| 混响 IR 缓存上限 | 6MiB | 12MiB | 32MiB |
| 粒子声部预算 | 12 | 24 | 32 |
| 粒子目标发射率上限（含 Spray） | 60/秒 | 100/秒 | 保留 200Hz × 4 Spray |

移动档只预热当前选中声景、粒子采样与噪声，其余按需加载；长录音的响度处理分块让出主线程。缓存淘汰不会断开正在播放的音频，但下次选择已淘汰的录音需要重新解码。上述缓存上限不包含当前播放、反向副本及用户导入音频所持有的缓冲。

粒子调度将预排和释音节点一并计入硬上限（声部预算 + 4 个短释音余量），负载过高时丢弃超额粒子，不补发过期粒子。低档增加预排窗口至 200ms，并请求 `playback` 音频延迟以换取缓冲余量；因此高密度粒子音色会变稀疏，实时参数响应可能稍慢。循环录音首尾各加 5ms 防咔嗒淡变，主体内容保持不变。

安卓容器的呼吸调制时钟不依赖动画帧；切换阶段与播放状态立即通知界面。应用退到后台仍按原行为暂停，不提供锁屏后台播放。

项目已配备本地 Android SDK 与 Gradle 缓存时，可在 PowerShell 构建测试包，无需全局安装依赖：

```powershell
npm run build
.\node_modules\.bin\cap.cmd sync android
$env:ANDROID_HOME = Join-Path (Get-Location) 'tools\android-sdk'
$env:GRADLE_USER_HOME = Join-Path (Get-Location) 'tools\gradle-home'
.\android\gradlew.bat -p .\android assembleDebug --offline --no-daemon --console plain
```

输出为 `android\app\build\outputs\apk\debug\app-debug.apk`。性能验收仍需在受影响真机的 Release 包上进行：连续播放至少 20 分钟，覆盖高密度粒子、长混响、反复切换声景、打开/关闭调制台和前后台切换，记录设备型号、Android/WebView 版本及发生异常的音色。不应以 Mock 测试通过或模拟器帧率代替听感与音频欠载验证。

## 技术架构

- 纯原生 Web Audio API 构建 DSP 全链路，不依赖第三方音频黑盒
- React 19 + TypeScript + Vite 6 + Tailwind CSS
- Electron 44 桌面运行时，electron-builder 出包
- 工程质量：覆盖音频调度、移动性能预算、参数安全与存储校验的自动化回归测试

---

<div align="center">

Crafted by [met-tk](https://github.com/met-tk)

</div>

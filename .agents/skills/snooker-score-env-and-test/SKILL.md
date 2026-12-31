---
name: snooker-score-env-and-test
description: "超分（snooker-score）环境、4项认领测试面与自动化验证指南。凡单兵或机器人子任务在本仓改计分状态机、横屏UI/PWA离线缓存或端侧语音演进时无条件必读。"
---

# 超分（`snooker-score`）环境与自动化验证指南

> **无条件适用**：无论终端单兵会话还是超距中枢（`nonlocal-hub`）机器人子任务，凡在本仓修改斯诺克计分/超分状态机、三段式横屏 UI/皮肤、`sw.js` 离线缓存或推进端侧语音/高光切片演进时，均**无条件必读**。
> **产品与技术选型真值**：动手做新功能设计前必读 [`docs/product-roadmap-and-asr-baseline.md`](../../../docs/product-roadmap-and-asr-baseline.md) 与根 [`AGENTS.md`](../../../AGENTS.md)，严守“自用爽的小草、极简零膨胀、公网 GitHub Pages 零隐私”三条铁律。

---

## 1. 认领适用测试面（4 项）与单环境边界

- **单环境边界**：**本机 macOS 开发宿主（Node + 本地 Chrome CDP）+ iPhone 物理真机（Safari 添加主屏幕 PWA / 后续原生端侧容器）**。本项目无多租户服务端业务数据库、无管理后台、无微信小程序端，**测试矩阵中永不列出服务端 DB 预置/校验、后台 HTTP 接口或小程序 UI 等无关行**。
- **认领的 4 项适用测试面**：
  1. **单元测试（纯状态机）**：覆盖 `src/engine.js` 的 `15红/10红/6红` 开局与让分、红彩交替与最后一红补彩 34 分台面剩分、分差/已超分/所需斯诺克杆数与「至少打到哪颗球超分」目标球计算、自由球（不扣红）、犯规罚分（`+4/+5/+6/+7`）与扣红重打、以及无限步撤销状态完整性；
  2. **网页 / PWA UI 与横屏视口自动化检查**：覆盖 `926×428`（横屏实战）与 `428×926`（竖屏旋转守卫）视口下的左/中/右三段式几何零溢出、`312px` 巨字及三位数（如 `108`）不裁切、5 套皮肤切换持久化、`localStorage` 杀后台恢复、`manifest.webmanifest` 与 `sw.js` 离线资源清单 100% 闭环及原始分辨率截图视觉判读；
  3. **端侧音视频与模型协议测试（进入语音/高光切片阶段启用）**：覆盖 `Qwen3-ASR-0.6B` 极窄封闭词槽映射准确率、前端音量/VAD 静音门限零幻觉误加分（呼吸/擦巧粉/撞击声阴性拦截 + 正常低声报分阳性命中）、`Qwen3-ForcedAligner-0.6B` 时间戳切片 `[T-6s, T+2s]` 边界及 4K 录像同驻内存水位；
  4. **手工真机验证**：球房 5 米远视清晰度、iPhone 横屏三脚架与手持触控手感、Safari「添加到主屏幕」飞行模式断网全屏离线实测及 AirPods 球房实战报分。

---

## 2. 本地必跑自动化验证命令（零第三方依赖）

本仓内置两套零第三方依赖标准库自动化测试，统一采用 **`direct-native`** 一手原生输出与原始分辨率截图留证（严禁用“肉眼看了代码没问题”替代实跑）：

### 2.1 纯状态机单元测试（改 `src/engine.js` 或算分规则必跑）

```bash
node --test tests/engine.test.mjs
```

- 必须确认全部用例退出码 `0`、零 skip、零吞异常。

### 2.2 无头 Chrome CDP 端到端 UI / 几何 / 离线缓存验证（改 HTML/CSS/`app.js`/`sw.js`/图标必跑）

```bash
node tests/browser-verify.mjs --mode local --screenshots /tmp/snooker-shots
```

- **该脚本自动完成的硬断言**（严禁绕过）：自动在 `127.0.0.1` 随机空闲端口拉起静态服务并驱动本机无头 Chrome CDP，实测 `926×428` 横屏三段式零横向/纵向溢出、三位数大比分不裁切、5 套皮肤循环切换与持久化、`localStorage` 刷新恢复、`sw.js` 预缓存列表全部资源 HTTP 200 可达、竖屏 `428×926` 旋转守卫浮层正常展示，以及全程零 `console.error` / 未捕获异常 / 网络 404。
- **原图视觉核验**：跑完后直接读取 `/tmp/snooker-shots/` 下产出的**原始分辨率 PNG 截图原件**核查排版、字重对比度与灵动岛/安全区避让（遵循用户级 `~/.agents/skills/test-standards/SKILL.md` 原图判读铁律）。
- **人工本地预览命令**（按需）：`python3 -m http.server 8080 --bind 127.0.0.1`
- **公网线上回归命令**（仅在获用户明确授权执行 `git push` 更新 GitHub Pages 后按需补跑）：
  ```bash
  node tests/browser-verify.mjs --mode public --url https://backtocimacoppi.github.io/snooker-score/ --screenshots /tmp/snooker-public-shots
  ```

---

## 3. 工程红线、演进衔接与公网提交脱敏门禁

1. **Web/PWA 零构建零依赖纯净性**：当前 H5/PWA 层保持零 npm 运行时第三方依赖与纯原生 ES Module；凡新增、重命名或删除静态文件（`.js` / `.css` / `.svg` / `.png`），**必须同步更新 `sw.js` 缓存版本号与预缓存清单**，否则会导致球房离线打开白屏或卡死旧缓存！
2. **iOS 端侧演进必配读**：后续开启 iOS 原生工程接入 `mlx-swift` `Qwen3-ASR-0.6B` 与 4K 30 秒环形视频缓冲时，**必须同时读取用户级 `~/.agents/skills/ios-xcode-testing/SKILL.md`**（使用本地未跟踪 `Signing.local.xcconfig` 装独立开发版，严禁把 Team ID/UDID 写进版本库，且严禁往手机端塞 `1.7B` 模型防 Jetsam 杀后台）。
3. **提交前脱敏硬门禁（直通公网 GitHub Pages）**：
   - 执行 `git add / git commit` 前，**必须按路径显式读取 `~/.agents/skills/commit-changes/SKILL.md`**；
   - 先扫描全部 `??` 未跟踪新文件，确认 **100% 零个人隐私、零真实亲友姓名、零私密 IP/路径、零密钥凭据**，再逐文件精确 `git add <path>`（严禁 `git add -A / . / -f`）并跑 `git diff --cached --check`；
   - 未经用户当次明确指令严禁执行 `git push`（完工汇报须显式提醒：推送 `main` 即同步更新公网 GitHub Pages 静态站）。

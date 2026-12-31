# 超分 · snooker-score — 共享 Agent 项目规则

> 本文件是本仓库唯一的 AI 规则根入口，所有工具（终端单兵与超距中枢 `nonlocal-hub` 机器人编队）共用。项目共享技能位于 `.agents/skills/`；不再维护工具专用规则或技能副本。

## 1. 项目定位

- 项目正式名称：**超分**（仓库名：**`snooker-score`**）。
- 一句话定位：球房实战专用 1v1 横屏三段式（`312px` 巨字）电子记分牌 H5/PWA 基座，并按三阶飞轮向「超分目标球导航 + AirPods 端侧离线语音免手点报分 → 30 秒环形视频缓冲自动切转播级单杆高光 → 端侧弱监督视觉辅助」渐进演化。
- 现役目录结构：
  - `index.html` / `styles.css` / `manifest.webmanifest` / `sw.js` / `icons/`：零第三方依赖纯原生横屏 H5 + PWA 离线全屏外壳；
  - `src/engine.js`：纯函数 1v1 斯诺克计分、台面剩分、超分与所需斯诺克杆数、自由球、犯规罚分扣红及无限步撤销状态机；
  - `src/app.js`：三段式界面绑定、5 套皮肤循环切换、`localStorage` 实时持久化防丢分与屏幕常亮 Wake Lock；
  - `tests/`：零第三方依赖 Node 状态机单元测试（`tests/engine.test.mjs`）与无头 Chrome CDP 端到端几何/离线回归脚本（`tests/browser-verify.mjs`）；
  - `docs/`：本项目三阶演进路线、语音模型盲测选型真值（[`docs/product-roadmap-and-asr-baseline.md`](docs/product-roadmap-and-asr-baseline.md)）与历史计划裁决档案（`docs/plans/`）。

## 2. 🛑 战略克制硬护栏（`DEC-3` · 不可违背）

> [!CAUTION]
> 1. **“自用爽的小草”定位**：本项目的首要定位是**让用户自己去球房打球用得爽的随身自用工具，作为一颗小草任其自由生长**。
> 2. **严控工程复杂度与投入程度**：保持极简轻量与零冗余依赖，**严禁主动催促立项、严禁把轻量需求膨胀为重资产服务端大工程、严禁在主线项目繁忙时争抢整机并发写槽或测试 iPhone 真机**。
> 3. **仓内自闭环**：本项目全部产品路线与语音/音视频技术选型真值均已完整沉淀于仓内 [`docs/product-roadmap-and-asr-baseline.md`](docs/product-roadmap-and-asr-baseline.md)，开发与决策直接读取本仓文档即可，严禁跨仓库读取任何个人私人外脑目录。

## 3. 开发、测试与演进路由

- **无条件必读项目技能**：凡在本仓修改计分状态机、横屏 UI/皮肤样式、`sw.js` 离线缓存或推进端侧语音/高光切片演进，单兵与机器人子任务均**无条件必读** [`.agents/skills/snooker-score-env-and-test/SKILL.md`](.agents/skills/snooker-score-env-and-test/SKILL.md)。
- **本地必跑双重自动化验证**：
  - 改状态机逻辑必跑：`node --test tests/engine.test.mjs`
  - 改界面、样式、皮肤或 `sw.js` 离线资源必跑：`node tests/browser-verify.mjs --mode local --screenshots /tmp/snooker-shots`
- **端侧 iOS 演进衔接**：后续开启 iOS 原生 / `mlx-swift` 端侧离线语音报分（`Qwen3-ASR-0.6B`）与 4K 环形视频缓冲阶段时，无条件必配读用户级 `~/.agents/skills/ios-xcode-testing/SKILL.md`。

## 4. 公网 GitHub Pages 静态发布脱敏红线与提交规范

1. **公网静态站零隐私铁律（最高优先级）**：本仓库 `main` 分支根目录直接绑定公网可访问的 GitHub Pages 静态站点（`https://backtocimacoppi.github.io/snooker-score/`）。**仓库内一切文档、源码、注释、测试夹具与 Git 提交说明必须保持 100% 纯技术与产品化表述，严禁写入任何个人隐私、真实亲友姓名关系、私密服务器 IP/域名、API Key/Token、个人主目录绝对路径或开发者签名 Team ID/UDID**。
2. **工作树管理分流**：默认主干分支为 `main`。机器人编队会话统一由超距中枢 `WorktreeManager` 原生托管工作树（严禁调用单兵 `git-worktree`）；终端单兵按需使用分支或 `git-worktree`。
3. **提交与上线提醒规范**：
   - 沟通与 Git 提交说明统一使用简体中文，代码标识符使用英文；
   - 执行 `git add / git commit` 前必须按路径显式读取用户级 `~/.agents/skills/commit-changes/SKILL.md`，先扫描未跟踪新增文件、逐文件精确 `git add <path>`（严禁 `git add -A / . / -f`）；
   - 未经用户当次明确指令严禁执行 `git push`；**且因推送 `main` 即自动同步更新线上公网 GitHub Pages 静态站，完工汇报时必须显式注明“推送主干即同步更新线上公网静态站”**。

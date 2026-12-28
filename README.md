# TraceSpace｜分支式对话与文档版本化工作空间

系统分析与设计课程项目（CST3487）· 第 20 组（Course Project 20）

TraceSpace 是一个运行在 DeepSeek Harness（DSH）桌面客户端中的**分支式对话与文档版本化工作空间插件**，将多轮对话分支拓扑、重点轮次标星、本地文档不可变快照与跨分支 `@` 引用整合在三栏多标签工作台中，帮助用户在大模型迭代文档和方案时随时分叉探索、安全回查历史版本并综合多条思路产出最终结果。

## 项目当前状态（Assignment 3 终版）

- **交付阶段**：已完成 Assignment 1（Idea / SRS）、Assignment 2（中期设计）与 Assignment 3（设计改进与实现、PoC 评估、实机演示视频与期末展示）。
- **核心产品模型**：自 HW2 的“对象画布 + 方案”精简为**对话分支（Branch）**与**文档（Document）**两类核心概念；每条对话分支与一条 DSH Session 1:1 绑定，支持从回复分叉、改写历史提问新建分支、重点轮次标星与边缘快跳。
- **版本隔离机制**：工作区硬盘仅保留一份真实文件供 IDE/Typora/Git 正常访问，历史不可变快照与分支版本锁独立保存在 `.tracespace/workspace.json`（`schema: 3`，支持旧版自动备份升级），不操作用户 Git 仓库，切回旧分支不静默覆盖硬盘；外部改盘自动检出并提供行级 Diff 与覆盘前兜底备份。
- **人机协作与引用**：界面操作与 `tracespace_workspace` AI 工具共用宿主命令服务并按风险分层授权；跨分支 `@` 引用采用“前端短标记原生胶囊 + 后端 `agent/pre-step` 尾部去重静默展开”，支持点击胶囊就地弹窗预览。
- **验证状态**：本机 DSH Desktop `0.3.0-rc.4`（Windows x64，搭配 `DeepSeek-V4.1-Flash`）与 Node.js `v22.20.0` 实机运行通过；`code/` 下 22 项自动化回归测试全绿，并附可复现 PoC 验证脚本与 2 分 58.6 秒 1080P 实机演示视频。

## 快速开始与复现

需要 Node.js >= 22.12.0，在 `code/` 目录执行：

```powershell
cd code
npm install
npm run build              # tsc 类型检查 + Vite 前端构建 + 插件打包
npm test                   # 运行全部 22 项自动化回归测试
node scripts/poc-eval.mjs  # 复现演示工作区不变量与上下文压缩验证
```

- **在 DSH Desktop 中加载**：打开 DSH Desktop（已验证 `0.3.0-rc.4`）的“插件 → 添加插件”，填入仓库 `code/` 的本地绝对路径并启用。详细说明见 [工程说明](code/README.md)。
- **无 DSH 环境快速体验**：可直接用浏览器打开两份单文件离线交互 HTML 原型：
  - [自由沙盒原型](code/docs/tracespace-app-demo.html)
  - [自习室预约 8 步场景演练](code/docs/tracespace-scenario-demo.html)
- **观看实机演示视频**：[TraceSpace_HW3_演示视频.mp4](HW3/演示视频/output/TraceSpace_HW3_演示视频.mp4)（1920×1080，30fps，2 分 58.6 秒）。

## 核心架构与技术栈

| 层次 | 技术选型与位置 | 说明 |
| --- | --- | --- |
| 运行宿主 | DeepSeek Harness Desktop `0.3.0-rc.4` | 复用原生文件树、会话区、会话分叉、引用胶囊与结构化草稿 |
| 插件前端 | TypeScript、React 19、Vite 7（`code/src/client/`） | 三栏多标签工作台、外层分支拓扑、多开分支详情、左右分屏与无框文档编辑 |
| 领域与宿主服务 | TypeScript、Cordis、Myers Diff、Zod（`code/src/`） | 双概念状态机、原子快照存储、事件桥接与白名单约束的 `tracespace_workspace` 工具 |
| 数据持久化 | `.tracespace/workspace.json` + 客户端 `localStorage` | 业务数据串行乐观锁原子落盘；视图标签与分屏偏好按 `workspaceId` 独立存本地 |
| 后续演进规划 | Git Worktree 独立目录隔离 + SQLite + 轻量共享服务 | 面向多文件代码并发修改与 2–4 人小团队异步协作（详见 HW3 报告第 5 章） |

## 仓库目录与文档导航

### Assignment 3：设计改进与实现（当前终版）

| 文件 / 目录 | 内容 |
| --- | --- |
| [HW3 最终报告（PDF）](HW3/报告/TraceSpace_HW3_设计改进与实现报告.pdf) · [XeLaTeX 源码](HW3/报告/TraceSpace_HW3_设计改进与实现报告.tex) | 覆盖作业 3 全部 9 项交付物与附录 A 四人 AI 使用记录（27 页） |
| [期末答辩 PPT](HW3/展示/第20组-TraceSpace-第三次课程汇报-最终稿.pptx) | 第 20 组第三次课程汇报最终展示稿 |
| [实机演示视频](HW3/演示视频/output/TraceSpace_HW3_演示视频.mp4) · [视频目录说明](HW3/演示视频/README.md) | 1080P 实机分幕录屏、配音与可复用合成脚本（含独立演示工作区） |
| [设计变更日志与关键决策](HW3/docs/设计变更日志与关键决策.md) | 自 HW2 起的 19 项变更日志（CL-01–CL-19）与 11 项关键决策取舍（D1–D11） |
| [智能体开发反思](HW3/docs/智能体开发反思.md) | 迭代 0–10 智能体辅助开发实录、人工纠偏与 Harness 工程体会 |
| [AI 工具反思与使用记录](HW3/docs/AI工具反思与使用记录.md) | 四类 AI 工具横向评估与四位成员逐项使用记录表 |
| [PoC 验证脚本](code/scripts/poc-eval.mjs) · [实测结果 JSON](HW3/poc/poc_results.json) | 演示工作区不变量、隔离安全性与 `@`/工具上下文压缩可复现结果 |
| [产品主线与期末范围](code/docs/产品主线与期末范围.md) | HW3 定稿交互规格、双概念边界与宿主接口清单 |
| [Assignment 3 官方要求原文](HW3/作业要求/System%20Analysis%20%26%20Design%20Assignment_3.pdf) · [中英对照整理](HW3/作业要求/作业3官方要求_中英对照.md) | 官方两页要求、九项交付清单与展示规范 |

### 工程实现与历史阶段归档

| 文件 / 目录 | 内容 |
| --- | --- |
| [工程说明](code/README.md) · [工程文档索引](code/docs/README.md) | 插件源码结构、构建测试与离线交互原型入口 |
| [开发协作规范](CONTRIBUTING.md) · [开发约定](AGENTS.md) | `main` / `dev` 分支工作流、提交规范与宿主环境说明 |
| [HW2 设计报告](HW2/设计方案/设计报告.md) · [HW2 官方要求](HW2/作业要求/System%20Analysis%20%26%20Design%20Assignment_2.pdf) | 中期设计基线、可行性核查与中期汇报材料 |
| [HW1 SRS](HW1/SRS/SRS.md) · [HW1 Idea](HW1/Idea/Idea.md) | 需求规格说明书与项目构想基线 |
| [课程理解与选题](课程理解与选题/index.md) | 前期课程笔记与选题框架 |

## 团队与分支说明

| 学号 | 成员 | 主要分工 |
| --- | --- | --- |
| 2452281 | 李柏言 | 组长；需求统筹、多工作区状态隔离、热重载排错、答辩 PPT 与课堂主讲 |
| 2451460 | 庞乐鸣 | 画布连线与交互优化、独立工作区冷启动/长文档实机测试与风险整理 |
| 2450324 | 赵晨瑞 | `@` 引用胶囊协议、本地快照存储加固、Myers Diff、工具白名单与 PoC 验证脚本 |
| 2451200 | 桑治 | DSH 宿主接入与核心插件重构、架构与双概念收口、实机演示视频与报告统筹 |

- **分支策略**：`main` 为稳定交付分支（包含各阶段最终报告、PPT、演示视频与验证通过的插件代码）；`dev` 为日常开发集成与联调分支；各 `feature/*`、`fix/*`、`docs/*`、`refactor/*` 工作分支均从 `dev` 切出并合入 `dev`，阶段成果经验证后集成至 `main`。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

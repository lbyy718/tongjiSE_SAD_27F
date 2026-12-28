# TraceSpace · DSH 插件

运行在 DeepSeek Harness（DSH）桌面客户端中的分支式对话与文档版本化工作空间插件，支持对话分支与 Session 1:1 映射、重点轮次标星与边缘跳轮、本地 `.tracespace/` 不可变文档快照隔离、跨分支 `@` 原生胶囊引用、三栏多标签分屏以及人机共用的 `tracespace_workspace` 工具。

## 快速开始

需要 Node.js >= 22.12.0（已实测 `v22.20.0` + DSH Desktop `0.3.0-rc.4`）。在本目录执行：

```powershell
npm install
npm run build              # tsc 类型检查 + Vite 前端构建 + 插件打包
npm test                   # 运行全部 22 项自动化回归测试
node scripts/poc-eval.mjs  # 复现演示工作区核验与上下文压缩测量
```

- **在 DSH Desktop 中使用**：构建后，在 DSH 插件页“添加插件”中填入本目录（`code/`）的绝对路径并启用；修改代码后重新执行 `npm run build`，在插件页停用再启用 TraceSpace 即可热重载。
- **网页预览 / 离线原型**：执行 `npm run preview` 可在 `http://127.0.0.1:4174/` 预览前端壳；无需 DSH 环境体验完整交互可直接用浏览器打开 [自由沙盒原型](docs/tracespace-app-demo.html) 或 [自习室预约 8 步场景演练](docs/tracespace-scenario-demo.html)。

## 文档

- [产品主线与期末范围（HW3 定稿）](docs/产品主线与期末范围.md)：双概念模型、三栏多标签交互规格、本地快照同步规则与 AI 工具设计。
- [工程文档入口](docs/README.md)：按主题查阅设计、开发与归档记录。
- [开发与运行](docs/development.md)：安装、构建、隔离实例、存储与验证说明。
- [宿主适配与界面](docs/ui-adaptation.md)：宿主接口、组件布局与历史阶段实机验证记录。
- [协作规范](../CONTRIBUTING.md)：`main` / `dev` 分支、提交与合并约定。

正式源码在 `src/`，自动化回归在 `tests/`，验证脚本在 `scripts/`，构建输出 `lib/` 与 `dist/`。模型、工具、凭据及审批由 DSH 统一管理。

# TraceSpace · DSH 插件

在 DSH 中直接对话完成任务，使用画布检查材料、内容版本与引用关系，并保留尝试及来源。

## 快速开始

需要 Node.js >= 22.12.0。在本目录执行：

```powershell
npm.cmd ci --include=dev
npm.cmd run build
npm.cmd run preview
```

网页预览地址为 `http://127.0.0.1:4174/`；真实文件和对话在 DSH 插件中使用。构建后，在 DSH 插件页添加本目录的绝对路径。修改代码后重新构建，在插件页停用并启用 TraceSpace。

## 文档

- [工程文档入口](docs/README.md)：按任务查阅当前说明。
- [产品设计](docs/product-design.md)：任务、内容、方案及交互职责。
- [开发与运行](docs/development.md)：安装、构建、隔离实例、存储与验证。
- [宿主适配与界面](docs/ui-adaptation.md)：组件、接口、布局和实际验证。
- [协作规范](../CONTRIBUTING.md)：分支、提交与合并。

正式代码在 `src/`，回归在 `tests/`，构建输出 `lib/` 与 `dist/`。模型、工具、凭据及审批由 DSH 管理。

# DSH 内开发 TraceSpace 模块化前端：可行性核查

核查日期：2026-11-09。对象为核查环境中已安装的 DSH `0.2.2-rc.1`，构建提交 `c59d10aff167ad7eefead4b3a9082fb57c8fbfe8`。

> 本文记录早期可行性调查与探针结果，保留当次结论和验证范围。后续进展见[第一阶段桌面验收](../../code/docs/phase1-verification.md)、[第二、三阶段验收](../../code/docs/phase2-3-verification.md)及[当前工程说明](../../code/README.md)。文中的 `E:/workspace/` 与临时证据路径属于原核查机器；可跨机器复核的官方版本和源码位置见第 7 节。

## 1. 核查结论

**DSH 的插件接口支持自定义 TraceSpace 前端，可承载效果图中的模块化布局。** TraceSpace 自行实现业务页面，DSH 提供宿主环境、会话与执行能力。

结论依据为官方同版本接口和已安装程序实现。本次探针验证了宿主启动、插件发现、启动图编排和脚本提供；浏览器工具当时被禁用，页面渲染与交互留待后续验收。具体结果见第 5 节。

## 2. 与效果图逐项对照

依据 SRS 的统一界面要求及工作空间、运行记录、方案比较效果图。

| 效果图要求 | 已核实的承载机制 | 判断与边界 |
|---|---|---|
| 左侧全局导航，工作空间／运行／比较等页面 | `main` 是 keyed、root-scoped 页面插槽；`sidebar.panellist` 可添加导航；`ctx.layout.selectPanel(id)` 选择已注册页面 | 支持独立业务页面；定制 sidebar 时需接管并保留原有子插槽，每个子插槽由一个所有者声明 |
| 顶部项目／任务／方案与保存按钮 | 自定义页面组件拥有内部 DOM、CSS 与状态 | 页面与数据保存接口由 TraceSpace 实现 |
| 文件树＋画布＋右侧对话／上下文的三栏 | 页面插槽接收 React 组件 | 可使用 Grid/Flex、拖拽、节点连线和可调整面板；React Flow 可作为第三方依赖引入，打包与尺寸适配待验证 |
| 右侧嵌入 DSH 对话 | `conversation.content` 支持 `variant: 'embedded'`；`SessionProvider` 为子树绑定 SessionReference | 需管理 Session 创建、持有、绑定、释放及 Run—Session 映射 |
| 运行列表＋工具事件时间线＋审批详情 | 自定义业务页面接入 DSH 会话服务及状态 | 需实现事件转换、运行持久化、取消和审批，授权由执行端校验 |
| 方案 A/B 差异、历史来源、协作页面 | 独立 React 页面或根应用内部路由 | 页面由插件承载，比较、版本和协作逻辑由 TraceSpace 实现 |

本表说明接口承载能力与后续实现任务，具体页面和交互按第 6 节验收。

## 3. 推荐的插件组织方式

采用一个 TraceSpace 前端插件，进入独立 `main` 页面，在该页内管理：

```text
DSH 宿主
├─ DSH 会话、模型配置、工具与执行能力
└─ TraceSpace 自定义页面
   ├─ 项目／任务／方案选择
   ├─ 工作空间：文件树 | 画布 | 对话与上下文
   ├─ 运行记录与审批
   ├─ 方案比较
   └─ 历史来源、协作
```

先保留 DSH 默认侧栏，添加 TraceSpace 入口即可验证主要布局。需要统一成效果图中的左侧菜单时，再定制 sidebar；原 sidebar 被替换后，它声明的设置、工作空间等内层插槽也会受影响，必须显式保留／重新组织相应入口。

DSH 默认 `rightbar` 的 Session 内容随原 Conversation 页面显示，TraceSpace 应在自定义页面内嵌入对话。

项目通过公开插件接口实现功能。若最小验收需要修改宿主核心，则重新评估插件路线的成本与替代方案。

## 4. 必须遵守的加载与生命周期约束

1. 插件包声明 `dsh.client`，设置 `platform: 'web'`，导出 `./client`，声明依赖的客户端提供者。
2. 宿主加载构建后的客户端脚本；官方 helper 输出 `window.__ModuleLoader__.load({ id, factory })` 格式。React 等共享模块复用宿主，其他依赖声明提供者或打包进插件。
3. `main` 和导航列表分别使用独立 key、id，每个子插槽由一个有效所有者声明。
4. 使用 `ctx.slots.inject` 扩展现有区域，订阅、事件、样式与临时资源随区域生命周期清理。
5. 会话绑定变化时可能重挂载组件，方案、版本与 Run 应保存在独立于局部组件的存储中。
6. 权限和审批由执行端校验，界面负责展示请求、收集应答并提交执行端。

## 5. 本次实际验证

使用用户现有桌面安装内置的 CLI，没有重新下载安装 DSH。

- 独立 DSH_HOME：`E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/home`。
- 单独的 web profile 与 TraceSpace 探针包，未修改用户正常使用的 `C:/Users/lbyy/.dsh`。
- 本地隔离服务成功启动。
- 启动页面返回 HTTP 200，`__DSH_BOOT__` 包含 `tracespace-ui-probe`。
- 启动图记录版本 `0.2.2-rc.1`、提交 `c59d10a`，及布局、侧栏、对话三个客户端依赖。
- 插件 bundle 返回 HTTP 200，包含预期 factory；Node 语法检查通过。
- 未读取模型密钥，未提交模型请求。
- **未验证**：浏览器客户端依赖注入完成、React 页面成功挂载、画布拖拽、文件与节点联动、真实对话绑定、插件卸载重载、桌面壳尺寸适配。
- 服务已停止；停止后本次 `127.0.0.1:18743` 连接被拒绝。启动日志中的临时令牌已打码。

探针用于诊断插件加载，文件树、运行事件、审批和比较使用合成数据，按钮用于界面占位。

机器可读验证结果：`E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/evidence.json`。

## 6. 建议的最小验收

在 DSH 内按以下项目验收：

- 自定义页面呈现文件树、画布和嵌入式对话。
- 节点能拖动；选择节点／文件会更新上下文面板；导航切换后方案状态按设计保留。
- 绑定一个测试 Session，确认对话和当前任务对应，无串会话；本阶段无需付费模型调用。
- 插件停用／启用后无重复注册、遗留监听或失效设置入口。
- 常用窗口尺寸下无关键面板被挤出；至少核查原效果图尺寸及较窄窗口。

## 7. 可复查的原始证据

官方来源为 `deepseek-ai/deepseek-harness` 仓库的 `dsh-v0.2.2-rc.1` 版本。

| 证据 | 本地副本与定位 |
|---|---|
| main/sidebar 插槽及会话作用域 | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/sources/packages__client__ui-layout__src__client__index.ts`，SlotMap 声明 |
| 页面选择校验 | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/sources/packages__client__ui-layout__src__client__service.ts`，`selectPanel` |
| 声明、生命周期和 SessionProvider | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/sources/docs__subsystems__slots.md`，Declaration and lifecycle、Component inputs，尤其 85 行 |
| 内嵌对话与限制 | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/installed/dsh-client-ui-conversation/README.md`，Shell and standard props、Known Limitations |
| 安装程序中的真实 Factory 注册 | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/installed/dsh-client-ui-conversation/lib/client.js`，`registerConversationContent` |
| 安装程序中的 SessionProvider 实现 | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/installed/dsh-client-ui-renderer/lib/client.js`，`scopeAreaProvider`、`standardKit` |
| 客户端 manifest、共享模块、构建要求及热卸载 | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/installed/dsh-client-modules/README.md`，Declaring a client plugin、Sharing modules、Build requirements |
| 官方客户端构建格式 | `E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/sources/packages__client__tsdown.client.ts`，文件头及构建实现 |

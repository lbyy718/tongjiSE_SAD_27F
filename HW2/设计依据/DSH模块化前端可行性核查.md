# DSH 内开发 TraceSpace 模块化前端：可行性核查

核查日期：2026-11-09。对象为核查环境中已安装的 DSH `0.2.2-rc.1`，构建提交 `c59d10aff167ad7eefead4b3a9082fb57c8fbfe8`。

> 本文记录早期可行性调查与探针结果，保留当次结论和验证范围。后续进展见[第一阶段桌面验收](../../code/docs/phase1-verification.md)、[第二、三阶段验收](../../code/docs/phase2-3-verification.md)及[当前工程说明](../../code/README.md)。文中的 `E:/workspace/` 与临时证据路径属于原核查机器；可跨机器复核的官方版本和源码位置见第 7 节。

## 1. 结论与证据等级

**架构判断：可以走“DSH 内完整前端插件”路线，没有发现迫使我们放弃效果图模块化布局的接口硬障碍，也没有发现必须 fork DSH 主程序的要求。**

这是基于官方同版本契约和已安装程序实现的可行性判断，**不是整套界面已经实测通过**。实际完成了宿主启动、插件发现、启动图编排和脚本提供验证；浏览器渲染与交互尚未验证，因为当前工具明确返回 `Local browser use is disabled in Work settings`。不能把 HTTP 200 当作 React 挂载、拖动、会话联动已经成功。

需要修正的前提是：**“DSH 默认主要呈现长文本”不等于“插件只能呈现长文本”。** 此路线是自己编写完整 TraceSpace 前端，只是把 DSH 作为其宿主，而非仅安装一个工具或改变回答格式。

## 2. 与效果图逐项对照

依据 SRS 的统一界面要求及工作空间、运行记录、方案比较效果图。

| 效果图要求 | 已核实的承载机制 | 判断与边界 |
|---|---|---|
| 左侧全局导航，工作空间／运行／比较等页面 | `main` 是 keyed、root-scoped 页面插槽；`sidebar.panellist` 可添加导航；`ctx.layout.selectPanel(id)` 选择已注册页面 | 支持独立业务页面，不需要把内容塞进对话消息。若要求左栏完全匹配效果图，可自定义 sidebar，但必须处理原 sidebar 声明的子插槽，不能同时抢占所有权 |
| 顶部项目／任务／方案与保存按钮 | 自定义页面组件拥有其内部 DOM、CSS 与状态 | 可在页面内部实现；项目、方案数据及保存接口仍需我们编写 |
| 文件树＋画布＋右侧对话／上下文的三栏 | 页面插槽接收 React 组件；页面内部不受消息卡片结构约束 | 可自行做 Grid/Flex、拖拽、节点连线和可调整面板。React Flow 是可选实现，不是 DSH 自带功能；其打包与尺寸适配未实测 |
| 右侧保留真正 DSH 对话 | `conversation.content` Component Factory 支持 `variant: 'embedded'`；`SessionProvider` 可为子树绑定 SessionReference | 有官方接入机制。不能直接给 Factory 塞一个 sessionId 就认为切换完成，必须处理 Session 的创建／持有／绑定／释放，以及 TraceSpace Run 与 Session 的映射 |
| 运行列表＋工具事件时间线＋审批详情 | 完整业务页面可自行呈现；DSH 会话服务及对话状态可作为接入点 | 视觉布局可实现。真实事件转换、运行持久化、取消和审批必须另做；演示按钮不构成真正授权 |
| 方案 A/B 差异、历史来源、协作页面 | 同样使用独立 React 页面或同一根应用的内部路由 | 不存在必须长文本展示的约束；比较、版本和协作业务并不会因为接入 DSH 自动获得 |

本表后三类“可实现”是由组件／布局接口支持的工程推断，不代表对应产品功能已开发完成。也不保证桌面标题栏、全局设置、窄屏行为与效果图逐像素一致。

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

不要把 DSH 默认 `rightbar` 误当成 TraceSpace 右侧对话的唯一容器：已安装 ui-layout 文档说明默认右栏的 Session 内容随原 Conversation 页面显示。自定义页面应在自身内部嵌入对话，不依赖原右栏偶然仍在。

**不建议为本项目直接 fork 或修改安装目录中的 DSH 核心文件。** 如果后续只有修改核心代码才能通过最小验收，应重新评估路线收益，而不是不断补丁式扩展范围。

## 4. 必须遵守的加载与生命周期约束

1. 插件包声明 `dsh.client`，设置 `platform: 'web'`，导出 `./client`，声明依赖的客户端提供者。GitHub 仓库能被下载不代表其内容自动就是可运行的 DSH 前端插件。
2. 宿主消费构建好的客户端脚本；官方构建 helper 输出 `window.__ModuleLoader__.load({ id, factory })` 格式。共享 React 等模块复用宿主基线；非基线外部请求必须正确声明，或把合适的第三方代码打包进插件。
3. `main` 使用新 key，导航列表使用新 id；独占区域不是可随意叠加的列表。子插槽只能有一个有效声明所有者。
4. 扩展别人的区域要通过 `ctx.slots.inject` 跟随该区域声明的生命周期。卸载要清理订阅、事件、样式与临时资源。
5. 会话区域存在绑定代次变化与重挂载规则。不能把尚未保存的方案、版本和 Run 只放在可能卸载的局部 React 状态中。
6. UI 上显示“批准”不等于宿主执行已被授权；真实权限与审批需要后端执行端校验，不能只依赖前端按钮。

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

探针只用于可行性诊断，其文件树、运行事件、审批和比较数据均为合成数据，保存与批准按钮不写真实业务数据。它不是可交付产品，也不能作为已完成界面验收的证据。

机器可读验证结果：`E:/workspace/系统分析设计/tmp/dsh-ui-feasibility/evidence.json`。

## 6. 建议的最小验收与停止条件

这条路线值得保留，但在投入完整业务开发前，必须在浏览器可用时完成一轮真正验收：

- 真正 DSH 页面内呈现文件树、画布、右侧对话；布局不依赖原聊天消息容器。
- 节点能拖动；选择节点／文件会更新上下文面板；导航切换后方案状态按设计保留。
- 绑定一个测试 Session，确认对话和当前任务对应，无串会话；本阶段无需付费模型调用。
- 插件停用／启用后无重复注册、遗留监听或失效设置入口。
- 常用窗口尺寸下无关键面板被挤出；至少核查原效果图尺寸及较窄窗口。

若这些步骤要求修改 DSH 核心、绕过声明所有权、长期使用全局 CSS 隐藏原界面，或无法可靠管理会话，则应停止并改用独立前端。当前源码证据尚未触发这些停止条件。

## 7. 可复查的原始证据

官方来源固定在 `dsh-v0.2.2-rc.1`，没有用其他版本来冒充本机接口。对应 GitHub 仓库为 `deepseek-ai/deepseek-harness`。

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

本次未更改 README 的原技术方案、SRS 或效果图，也未提交 Git。

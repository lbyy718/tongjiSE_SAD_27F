# TraceSpace · DSH 插件

TraceSpace 在 DSH 主区域打开，保留宿主侧栏。左侧浏览项目文件，中央检查方案及内容关系，右侧直接使用 **DSH 原生对话**提出任务。用户可让 AI 搜索工作区并组织材料，也可手动准备内容；模型、工具和审批由 DSH 管理。每轮请求前自动保存方案，关联原始要求与实际工具事件。

当前基本界面已在 DSH Desktop `0.2.2-rc.3` 实测加载、文件读取和原生对话。详细布局、复用接口、数据与后续功能见[宿主适配设计](ui-adaptation.md)。

## 目录

```text
code/
├── src/
│   ├── index.ts                 # 宿主插件装配入口
│   ├── project-api.ts           # GUI／宿主共用请求和接口
│   ├── host/
│   │   ├── project-service.ts   # 会话目录、Remote 服务与请求处理
│   │   ├── import-files.ts      # 文件导入与原子批量业务
│   │   └── workspace-tool.ts    # AI 业务工具注册与调用契约
│   ├── domain.ts                # 对象版本、方案组合、引用与变更规则
│   ├── project-store.ts         # 项目文件快照与原子持久化
│   ├── session-bridge.ts        # 请求前保存、原始要求与文件访问来源
│   ├── remote.ts                # GUI 共用的 Remote 描述符
│   └── client/
│       ├── index.tsx            # 注册主页面、侧栏和 session 子插槽
│       ├── host-contract.ts     # 会话、工作区、文件与插槽适配
│       ├── FileBrowser.tsx       # 原生文件树与真实文本预览
│       ├── App.tsx              # 正式页面和预览共用的 React 组件
│       ├── ProjectCanvas.tsx    # 方案栏、选择和业务操作协调
│       ├── canvas/
│       │   ├── CanvasObjects.tsx       # 节点和关系线绘制
│       │   ├── useCanvasInteraction.ts # 拖动、缩放、平移和拉线
│       │   ├── ObjectDetails.tsx       # 对象直接编辑、用途和复用
│       │   ├── ObjectDialog.tsx        # 新建／展开编辑与焦点管理
│       │   ├── RelationEditor.tsx      # 关系名称、说明和确认
│       │   ├── ObjectLibrary.tsx       # 使用已有对象
│       │   └── PlanHistory.tsx         # 只读快照与派生
│       ├── useProject.ts        # 项目服务读写与跨入口刷新
│       ├── RenderedFile.tsx     # 宿主 Markdown/公式/高亮及隔离 Mermaid
│       ├── Conversation.tsx     # 嵌入宿主原生会话与草稿插入
│       ├── session-lease.ts     # 持有并释放当前会话引用
│       ├── run-controller.ts    # 创建会话、写入 Run 映射、处理重试
│       ├── workspace.ts         # 方案版本、运行与本地存储
│       └── styles.css           # ts-app 作用域内样式，随页面卸载
├── preview/main.tsx             # 仅供浏览器独立预览，不进插件包
├── scripts/build-plugin.mjs     # 生成 DSH 延迟工厂格式的插件脚本
├── scripts/dsh-dev.mjs          # Windows 独立桌面测试启动器
├── docs/                       # 当前设计、开发与适配说明；archive 保存历史记录
├── tests/                      # 插件契约和业务逻辑测试
├── cordis.patch.yml             # bundle 向 DSH 插入插件的配置
├── package.json                # bundle / client 声明和依赖
├── package-lock.json           # 锁定依赖
├── AGENTS.md                   # 本目录的简明开发约定
├── tsconfig.json
├── vite.config.mjs
└── index.html                  # 网页预览入口
```

## 从 GitHub 获取并构建

需要 Git 和 Node.js >= 22.12.0（含 npm）。以下为 Windows PowerShell 命令；macOS/Linux 使用 `npm` 代替 `npm.cmd`。

```powershell
git clone https://github.com/lbyy718/tongjiSE_SAD_27F.git
cd tongjiSE_SAD_27F/code
npm.cmd ci --include=dev
npm.cmd run build
npm.cmd test
npm.cmd run preview
```

打开 `http://127.0.0.1:4174/` 查看网页预览，Ctrl+C 停止。预览支持方案编辑与保存，数据存于内存，刷新后清空；会话功能在 DSH 中使用。`npm ci` 按 `package-lock.json` 安装项目依赖，构建与预览使用 Git 和 Node.js 环境即可。

构建生成 `dist/`（网页预览）和 `lib/`（DSH 插件）。桌面使用需安装 DSH 并完成插件加载；`dsh:dev` 启动器当前支持 Windows。分发时执行 `npm.cmd pack`，会重新构建、测试并生成 tgz。

仓库保留源码、构建脚本、配置、测试、README.md、AGENTS.md 和锁文件；不上传 `node_modules/`、`dist/`、`lib/`、`*.tgz`、`.npm-cache/`、`.dsh-dev/` 或 `.env`。私有仓库需先给协作者访问权限。正式开源分发前应明确项目许可。

## 开发预览与构建产物

以下命令均在仓库的 `code/` 目录执行。Node.js/npm 使用项目本地依赖；若新安装后找不到命令，重新打开终端刷新 PATH。

预览地址：`http://127.0.0.1:4174/`。开发时用 `npm.cmd run dev`，地址 `http://127.0.0.1:5174/`。通过上述 HTTP 地址查看静态产物。

### Windows：找不到 tsc 或 vite

若 Node.js 和 npm 可用，但构建提示找不到 `tsc` 或 `vite`，检查项目本地依赖中的 `.bin/tsc.cmd`、`.bin/vite.cmd` 及对应包。可按下列步骤重新安装锁定依赖。

先在运行本项目开发/预览服务的终端按 Ctrl+C，避免 Windows 上依赖文件被占用，再逐行执行：

```powershell
npm.cmd ci --include=dev
npm.cmd run build
npm.cmd test
npm.cmd run dev
```

若安装出现 `EPERM` / `unlink`，先停止占用依赖的本项目开发或预览进程，再重新执行 `npm.cmd ci --include=dev`。

构建产物（不提交 Git）：
- `dist/index.html` 与 `dist/assets/`：普通网页预览，包含预览所需的 React。
- `lib/index.js`：宿主入口。
- `lib/client.js`：DSH 加载脚本，通过 `window.__ModuleLoader__.load({ id, factory })` 注册；不内联 React，复用宿主基线。

网页预览与 DSH 插件复用页面组件，分别在浏览器和宿主中检查显示与交互。

## 打包为本地插件

```powershell
npm pack --dry-run
npm pack
```

得到 `dsh-tracespace-0.1.0.tgz`，包含 `lib/`、manifest、配置 patch 和说明。
包设置 `private: true`，通过本地 tgz 分发。

## 真实 DSH 桌面启动

已有验收记录覆盖静态页面、导航和插件启停，后续覆盖原生会话、草稿隔离及正常重启恢复，见[第一阶段](archive/phase1-verification.md)与[第二、三阶段](archive/phase2-3-verification.md)。这些记录对应原验收环境；每台新机器按下方首次初始化流程建立自己的隔离实例。

### 重新打开已初始化的测试窗口

在本机已完成首次初始化和本地链接后，于 `code/` 运行：

```powershell
npm.cmd run dsh:dev
```

在弹出的 **DSH 测试窗口**左侧选择 **TraceSpace**。会话创建、草稿插入和恢复可在空白测试环境中验收；若启动时出现欢迎页，选择“添加 API Key → 稍后配置”，进入主界面后再选 TraceSpace。

启动器 `scripts/dsh-dev.mjs` 调用已安装的桌面版并输出实际版本，为子进程设置 `DSH_HOME=code/.dsh-dev` 和独立的 `electron-data`，终端环境、日常配置与现有进程保持原样。启动后在测试窗口检查页面显示和交互。

仅检查安装和版本、不启动窗口：

```powershell
npm.cmd run dsh:dev -- --check
```

默认查找 `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe`。其他安装位置可传 `--desktop-path "绝对路径\DeepSeek Harness.exe"`。

### 在另一台 Windows 机器首次初始化

1. 安装 DSH，执行 `npm.cmd ci`、`npm.cmd run build`。
2. 执行 `npm.cmd run dsh:dev`，由桌面应用创建独立 `desktop` profile；欢迎页选择 **稍后配置**，不要复制日常账号或输入模型密钥。
3. 完成欢迎流程后执行：

   ```powershell
   npm.cmd run dsh:dev -- --link
   ```

4. 在**测试窗口**选择 **应用 → 退出**，再执行 `npm.cmd run dsh:dev`，然后点击 TraceSpace。

`--link` 使用与本机安装的 `dsh.cmd` 相同的 CLI 入口，执行 `plugin --profile desktop add <code绝对路径>`，链接已构建的源码目录，只写测试 profile。首次链接可能联网解析包；网络失败时保留测试目录，修复后重试，不重置 profile。请不要在 `--link` 同时修改插件管理页。

隔离目录通过子进程环境变量 `DSH_HOME` 指定；`desktop` profile 由 Electron 初始化和管理，开发启动器使用既有安装中的 CLI 链接插件。

### 修改代码后的开发循环

```powershell
npm.cmd run build
npm.cmd test
```

本地链接持续指向构建目录。编译后在**测试窗口**选择 **应用 → 退出**，再运行 `npm.cmd run dsh:dev` 加载新产物；`npm.cmd run dev` 用于浏览器预览。

在获准使用的 DSH 实例“插件”页，找到 `dsh-tracespace`，停用／重新启用可重新读取本地产物；当前 Desktop `0.2.2-rc.3` 已实测此流程。保留 DSH 原侧栏、原生聊天页和插件管理页。

`code/.dsh-dev/` 包含本地访问凭据、会话及桌面状态，已整体忽略，**不可提交、打包或分享原始日志**。根目录的 `.pnpm-store/` 也已忽略。可分发产物仍是前述 tgz；tgz 是快照，与开发用的本地链接不同，本次实际 UI 验收使用本地链接。

## 使用工作空间与运行记录

1. 选择 DSH 工作区，点击右侧 **新对话**，直接提出任务。空方案会自动建立；已有方案在准备时保存。原生输入框保持空白供用户输入，固定内容通过 DSH 动态上下文提供。
2. AI 使用宿主搜索、读取和修改工具探索项目，再通过 `tracespace_workspace` 将选定材料或成果导入方案。导入可指定 `reference`、`target`、`result`、`note` 用途，同路径内容复用对象身份并追加版本。用户也可从左侧手动导入。
3. 内容类型为文件、文本和可复用规则；参考、修改目标、成果和说明是方案内用途。用户与 AI 可创建项目自定义分类。同一对象在不同方案可以有不同用途，旧对象与历史版本继续可读。
4. 画布提供 **保存方案**、对象版本选择、复用、引用及派生。每轮模型请求前自动保存方案，并记录原始消息 ID 和要求文本；轮次结束前再次保存探索后的内容。历史轮次继续指向原输入版本。
5. 尝试详情展示原始要求、固定轮次和宿主事件。成功文件工具调用依据 DSH 的读取、差异和搜索展示契约记录路径，选定材料与实际访问分别展示。终端等其他调用保留原事件引用。

AI 和 GUI 共用业务服务及原子存储，界面约 1.5 秒刷新。业务装配回归已覆盖导入、用途、请求前保存及工具访问；完整自然语言任务待实际模型验收。执行工作副本、自动成果完整归档、比较与协作继续后续实现。

文件预览支持渲染／源码切换，Markdown、KaTeX 公式与代码高亮复用 DSH 共享组件；Mermaid 在无同源权限、无网络访问的沙箱 iframe 中渲染。
4. 拖动文件与对话区分隔条调整宽度；左上角开关收起／展开 DSH 侧栏。字体跟随 DSH“设置 → 常规”的正文／代码字体与字号，插件正文直接使用宿主正文字号，次要说明和辅助文字分别约为其 93% 与 86%，标题约为 143%。
5. 通过右侧尝试选择或“运行记录”恢复原方案与会话；DSH 原生历史仍保存这些对话。DSH 新会话和历史保留原生页面，已关联会话通过“在 TraceSpace 中打开”按钮显式进入插件。

## 数据保存与恢复

- 对象正文、不可变对象版本、方案历史、派生、分类、会话关联、原始要求、固定轮次和文件访问来源保存在所选 DSH 工作目录的 `.tracespace/workspace.json`。界面与 AI 通过同一宿主命令保存；写入采用预期 revision、进程队列、独占锁和临时文件原子替换，批量导入整体保存。异常退出遗留 `workspace.lock` 时，确认无写入进程后再处理。
- 首版存储是 JSON 内容快照，尚未接报告规划的 SQLite／Git；单文件导入上限 2MB，项目数据上限 6MB。原文件不被覆盖，工具配置对象仅保存描述，不扩大 DSH 权限。
- 原有文字表单版本和会话关联仍留在 Electron 网页存储中，作为旧记录保留；它们不是材料内容快照。新会话桥记录 `planId`、`planVersionId` 和固定输入，聊天正文及草稿继续由 DSH 管理。
- Desktop `0.2.2-rc.3` 已实测对象版本、关系、渲染、新对话关联、空白原生输入及文件区标题栏收起。28 项回归覆盖内容角色、分类、文件版本复用、会话原始要求、请求前保存、成功文件访问及失败重试。模型自主完成任务、执行工作副本、完整成果归档及空白会话标题持久化继续验收。当前界面与后续安排见[宿主适配设计](ui-adaptation.md)。
- DSH 管理聊天正文、原生草稿、工具事件和审批。`空闲` 表示会话当前状态，执行结果需查看回复、事件和产物。
- 当前采用单机、单窗口存储；跨设备同步与多窗口并发编辑留待后续实现。
- 本地记录读取失败时保留原数据；原会话不可用时保留历史映射，显示错误并提供重连入口。
- 会话创建成功而本地写入失败时，点击右侧 **重试保存** 可在当前插件实例内保存原关联；该重试状态保留到实例结束。

## 验证记录

- `npm run build`：检查 TypeScript，生成网页和插件脚本。
- `npm test`：使用模拟宿主注册、服务和存储，检查插件声明、会话引用清理、持久化、状态去重和失败重试。
- `npm pack --dry-run`：检查分发文件清单，确认凭据和测试数据保持本地排除。
- 桌面验收覆盖两个版本对应独立运行、草稿隔离及正常退出后的恢复，消息保留在草稿中；模型回复、工具执行、审批和其他宿主版本待验证。详见[第二、三阶段验收](archive/phase2-3-verification.md)。

客户端构建器当前支持单文件脚本、内联样式、PNG 图片内联和宿主 React。品牌图标位于 `src/client/assets/tracespace-icon.png`，由仓库 `assets/branding/logo/tracespace-symbol.png` 导出，顶部、侧栏与空白提示共用。增加动态 chunk 或外部图片资源加载时，先核对同版本官方构建 preset 与资源协议。

## 同版本依据

- 官方 `dsh-v0.2.2-rc.1` 的插件打包教程：`docs/user/develop/basic/publish.md`。
- 官方同版本 `packages/client/modules/README.md`、`packages/client/tsdown.client.ts` 和 `docs/subsystems/slots.md`。
- 版本核查与原始出处定位见[插件可行性核查](../../HW2/设计依据/DSH模块化前端可行性核查.md)。原始临时副本路径按当次核查环境记录。

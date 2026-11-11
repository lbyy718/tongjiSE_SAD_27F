# TraceSpace · DSH 插件

TraceSpace 在 DSH 桌面版 `0.2.2-rc.1` 的右侧主区域打开，保留宿主侧栏。左侧编辑方案、保存版本和选择运行；右侧查看运行快照，并使用该运行对应的 **DSH 原生对话**。创建运行和插入快照都不会自动发送消息。

## 目录

```text
code/
├── src/
│   ├── index.ts                 # DSH 宿主入口（目前无服务）
│   └── client/
│       ├── index.tsx            # 注册主页面、侧栏和 session 子插槽
│       ├── host-contract.ts     # 固定版本的会话与插槽类型适配
│       ├── App.tsx              # 正式页面和预览共用的 React 组件
│       ├── Conversation.tsx     # 嵌入宿主原生会话与草稿插入
│       ├── session-lease.ts     # 持有并释放当前会话引用
│       ├── run-controller.ts    # 创建会话、写入 Run 映射、处理重试
│       ├── workspace.ts         # 方案版本、运行与本地存储
│       └── styles.css           # ts-app 作用域内样式，随页面卸载
├── preview/main.tsx             # 仅供浏览器独立预览，不进插件包
├── scripts/build-plugin.mjs     # 生成 DSH 延迟工厂格式的插件脚本
├── scripts/dsh-dev.mjs          # Windows 独立桌面测试启动器
├── docs/phase1-verification.md  # 第一阶段实测记录
├── docs/phase2-3-verification.md # 第二、三阶段实测记录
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

构建生成 `dist/`（网页预览）和 `lib/`（DSH 插件）。桌面使用需安装 DSH `0.2.2-rc.1` 并完成下方首次初始化；`dsh:dev` 启动器当前支持 Windows。分发时执行 `npm.cmd pack`，会重新构建、测试并生成 tgz。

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

已有验收记录覆盖静态页面、导航和插件启停，后续覆盖原生会话、草稿隔离及正常重启恢复，见[第一阶段](docs/phase1-verification.md)与[第二、三阶段](docs/phase2-3-verification.md)。这些记录对应原验收环境；每台新机器按下方首次初始化流程建立自己的隔离实例。

### 重新打开已初始化的测试窗口

在本机已完成首次初始化和本地链接后，于 `code/` 运行：

```powershell
npm.cmd run dsh:dev
```

在弹出的 **DSH 测试窗口**左侧选择 **TraceSpace**。会话创建、草稿插入和恢复可在空白测试环境中验收；若启动时出现欢迎页，选择“添加 API Key → 稍后配置”，进入主界面后再选 TraceSpace。

启动器 `scripts/dsh-dev.mjs` 调用已安装的桌面版并检查版本，为子进程设置 `DSH_HOME=code/.dsh-dev` 和独立的 `electron-data`，终端环境、日常配置与现有进程保持原样。启动后在测试窗口检查页面显示和交互。

仅检查安装和版本、不启动窗口：

```powershell
npm.cmd run dsh:dev -- --check
```

默认查找 `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe`。其他安装位置可传 `--desktop-path "绝对路径\DeepSeek Harness.exe"`；不同版本会停止，不自动升级宿主。

### 在另一台 Windows 机器首次初始化

1. 安装同版本 DSH，执行 `npm.cmd ci`、`npm.cmd run build`。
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

在 DSH 的“插件”页，找到已安装的 `dsh-tracespace`，可以停用/重新启用；只在测试实例中操作。当前保留 DSH 原侧栏、原生聊天页和插件管理页。

`code/.dsh-dev/` 包含本地访问凭据、会话及桌面状态，已整体忽略，**不可提交、打包或分享原始日志**。根目录的 `.pnpm-store/` 也已忽略。可分发产物仍是前述 tgz；tgz 是快照，与开发用的本地链接不同，本次实际 UI 验收使用本地链接。

## 第二、三阶段：使用对话与运行记录

1. 在测试窗口打开 **TraceSpace**，填写方案名称、目标和可选参考上下文，点击 **保存方案版本**。
2. 点击 **创建运行**。TraceSpace 为这次运行创建一个独立的 DSH 会话（使用 DSH 默认工作目录），并将该会话和已保存版本绑定。此时没有向模型发送请求。
3. 点击右侧 **将快照上下文插入草稿**，检查 DSH 原生输入框中的内容。按钮只插入文本；是否发送、何时发送由用户在 DSH 中决定。
4. 选择左侧不同运行，右侧切换到各自的方案快照和原生会话。继续编辑并保存新版本，不会改写旧运行。正常退出后用同一测试环境启动，再从历史运行打开原会话。

## 数据保存与恢复

- TraceSpace 在当前 Electron 用户数据目录的网页存储中保存方案快照、Run—Session 映射，以及每条运行最近 100 次页面可见期间观察到的状态变化。
- DSH 管理聊天正文、原生草稿、工具事件和审批。`空闲` 表示会话当前状态，执行结果需查看回复、事件和产物。
- 当前采用单机、单窗口存储；跨设备同步与多窗口并发编辑留待后续实现。
- 本地记录读取失败时保留原数据；原会话不可用时保留历史映射，显示错误并提供重连入口。
- 会话创建成功而本地写入失败时，点击 **重试保存运行** 可在当前插件实例内保存原关联；该重试状态保留到实例结束。

## 验证记录

- `npm run build`：检查 TypeScript，生成网页和插件脚本。
- `npm test`：使用模拟宿主注册、服务和存储，检查插件声明、会话引用清理、持久化、状态去重和失败重试。
- `npm pack --dry-run`：检查分发文件清单，确认凭据和测试数据保持本地排除。
- 桌面验收覆盖两个版本对应独立运行、草稿隔离及正常退出后的恢复，消息保留在草稿中；模型回复、工具执行、审批和其他宿主版本待验证。详见[第二、三阶段验收](docs/phase2-3-verification.md)。

客户端构建器当前支持单文件脚本、内联样式和宿主 React。增加动态 chunk 或图片资源加载时，先核对同版本官方构建 preset 与资源协议。

## 同版本依据

- 官方 `dsh-v0.2.2-rc.1` 的插件打包教程：`docs/user/develop/basic/publish.md`。
- 官方同版本 `packages/client/modules/README.md`、`packages/client/tsdown.client.ts` 和 `docs/subsystems/slots.md`。
- 版本核查与原始出处定位见[插件可行性核查](../HW2/设计依据/DSH模块化前端可行性核查.md)。原始临时副本路径按当次核查环境记录。

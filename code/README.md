# TraceSpace · DSH 插件

TraceSpace 在 DSH 桌面版 `0.2.2-rc.1` 的右侧主区域打开，保留宿主侧栏。左侧编辑方案、保存版本和选择运行；右侧查看运行快照，并使用该运行对应的 **DSH 原生对话**。创建运行和插入快照都不会自动发送消息。

## 目录

```text
code/
├── src/
│   ├── index.ts                 # DSH 宿主入口（目前无服务）
│   └── client/
│       ├── index.tsx            # 注册主页面、侧栏和 session 子插槽
│       ├── host-contract.ts     # 固定版本的窄类型适配，不是完整 SDK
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

打开 `http://127.0.0.1:4174/` 查看网页预览，Ctrl+C 停止预览。只构建和预览不需要 DSH、Conda 或模型密钥，也不用全局安装 TypeScript/Vite。预览只支持内存中的方案编辑和保存，刷新会清空；不创建 DSH 会话，也不模拟模型回复。`npm ci` 使用仓库中的 `package-lock.json` 安装锁定依赖；请保留该文件，不要改用他人电脑的 `node_modules/`。

构建会生成 `dist/`（网页预览）和 `lib/`（DSH 插件），不是自动安装到 DSH。要在真实 DSH 内查看，另安装 DSH `0.2.2-rc.1`，按下方首次桌面测试流程操作；当前 `dsh:dev` 启动器仅支持 Windows。需要分享插件包时执行 `npm.cmd pack`，会重新构建、测试并生成 tgz；源码仓库不提交这些产物。

仓库保留源码、构建脚本、配置、测试、README.md、AGENTS.md 和锁文件；不上传 `node_modules/`、`dist/`、`lib/`、`*.tgz`、`.npm-cache/`、`.dsh-dev/` 或 `.env`。私有仓库需先给协作者访问权限。正式开源分发前应明确项目许可。

## 安装、构建和预览

需要 Node.js >= 22.12。

Node.js/npm 与 Python 的 Conda 环境是独立的，不要求装在某个 Conda 环境里。Windows PowerShell 下若直接运行 npm 遇到脚本执行问题，可将下列命令中的 npm 换成 `npm.cmd`；如果找不到命令，先重新打开终端以刷新 PATH。

```powershell
cd E:\workspace\系统分析设计\code
npm ci
npm run build
npm test
npm run preview
```

预览地址：`http://127.0.0.1:4174/`。开发时用 `npm run dev`，地址 `http://127.0.0.1:5174/`。
静态产物需要通过 HTTP 提供，不保证直接双击 `dist/index.html` 可用。

### Windows：找不到 tsc 或 vite

若 `node --version` 和 `npm.cmd --version` 正常，但构建或启动提示 `tsc` / `vite` 不是命令，先检查项目本地依赖，而不是切换 Conda 环境或全局安装这些工具。仅有 `node_modules` 文件夹不代表安装完整；本项目还需要 `.bin/tsc.cmd`、`.bin/vite.cmd` 及对应包的命令文件。

先在运行本项目开发/预览服务的终端按 Ctrl+C，避免 Windows 上依赖文件被占用，再逐行执行：

```powershell
cd E:\workspace\系统分析设计\code
npm.cmd ci --include=dev
npm.cmd run build
npm.cmd test
npm.cmd run dev
```

`npm ci` 按锁定版本重新安装项目依赖，不修改 Conda 环境。若出现 `EPERM` / `unlink`，先检查本项目是否仍有开发、预览或构建进程占用依赖；不要直接结束所有 Node 进程。若 npm 报 `Missing script: "devconda"`，是 `npm.cmd run dev` 与 `conda activate base` 被粘成了一条命令，应分行运行。

构建产物（不提交 Git）：
- `dist/index.html` 与 `dist/assets/`：普通网页预览，包含预览所需的 React。
- `lib/index.js`：宿主入口。
- `lib/client.js`：DSH 加载脚本，通过 `window.__ModuleLoader__.load({ id, factory })` 注册；不内联 React，复用宿主基线。

普通网页预览与 DSH 插件复用页面组件，但普通网页构建成功不代表 DSH 集成成功。
本次没有引入 React Flow、数据库或独立后端。

## 打包为本地插件

```powershell
npm pack --dry-run
npm pack
```

得到 `dsh-tracespace-0.1.0.tgz`，包含 `lib/`、manifest、配置 patch 和说明。
暂时设置 `private: true` 防止误发布；它不妨碍本地打包与本地安装。
不从 `tmp/` 导入正式代码，不要求用户具备 DSH 源码仓库。

## 真实 DSH 桌面启动

第一阶段已在本机隔离实例中验证页面加载、导航往返和插件停用与重新启用，见 `docs/phase1-verification.md`。第二、三阶段沿用同一启动器。

### 现在重新打开测试窗口

本机已完成初始化和本地链接，直接运行：

```powershell
cd E:\workspace\系统分析设计\code
npm.cmd run dsh:dev
```

在弹出的 **DSH 测试窗口**左侧选择 **TraceSpace**。原来日常使用的 DSH 窗口不会自动安装这个插件，不要混淆两个窗口。只测试创建会话、插入草稿和恢复记录不需要登录或 API Key。未配置凭据时，冷启动可能再次显示欢迎页；请手动选择“添加 API Key → 稍后配置”（不填写密钥），进入主界面后再选 TraceSpace。

启动器位于 `scripts/dsh-dev.mjs`，使用已有桌面安装，不额外全局安装 CLI、不调整 PowerShell 脚本执行策略。它检查固定版本，为子进程设置 `DSH_HOME=code/.dsh-dev`，并使用独立的 `electron-data`。不修改终端的环境变量，不复制账号、密钥或原会话，不终止任何现有进程。启动请求成功不等于窗口已渲染，仍应目视验收。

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

**纠正旧命令说明：**该版本没有可依赖的 `--home` 参数；通过子进程 `DSH_HOME` 指定隔离目录。`desktop` profile 由 Electron 管理，不能用 CLI 的普通 profile 启动/初始化流程代替。当前脚本不自动初始化一个 CLI Web profile，也不修改安装目录。

### 修改代码后的开发循环

```powershell
npm.cmd run build
npm.cmd test
```

本地链接不需要每次重新安装。为可靠加载新产物，在**测试窗口**选择 **应用 → 退出**，再运行 `npm.cmd run dsh:dev`；不要结束全部 Node/DSH 进程。普通 `npm.cmd run dev` 仍只是 Vite 独立预览，不是 DSH 内热更新。本机可能观察到宿主刷新链接产物，但本阶段不保证自动热更新。

在 DSH 的“插件”页，找到已安装的 `dsh-tracespace`，可以停用/重新启用；只在测试实例中操作。当前保留 DSH 原侧栏、原生聊天页和插件管理页。

`code/.dsh-dev/` 包含本地访问凭据、会话及桌面状态，已整体忽略，**不可提交、打包或分享原始日志**。根目录的 `.pnpm-store/` 也已忽略。可分发产物仍是前述 tgz；tgz 是快照，与开发用的本地链接不同，本次实际 UI 验收使用本地链接。

## 第二、三阶段：使用对话与运行记录

1. 在测试窗口打开 **TraceSpace**，填写方案名称、目标和可选参考上下文，点击 **保存方案版本**。
2. 点击 **创建运行**。TraceSpace 为这次运行创建一个独立的 DSH 会话（使用 DSH 默认工作目录），并将该会话和已保存版本绑定。此时没有向模型发送请求。
3. 点击右侧 **将快照上下文插入草稿**，检查 DSH 原生输入框中的内容。按钮只插入文本；是否发送、何时发送由用户在 DSH 中决定。
4. 选择左侧不同运行，右侧切换到各自的方案快照和原生会话。继续编辑并保存新版本，不会改写旧运行。正常退出后用同一测试环境启动，再从历史运行打开原会话。

**本地数据边界：**TraceSpace 在当前 Electron 用户数据目录的网页存储中保存方案快照、Run 与 Session 映射，以及每条运行最多 100 次可见期间观察到的状态变化。不保存聊天正文、原生草稿、工具事件或审批；这些由 DSH 管理。状态记录不是完整执行日志，`空闲` 也不代表执行成功。不支持跨设备同步或多窗口并发编辑。若本地记录无法读取，插件不会覆盖它；若原 DSH 会话不可用，历史映射保留，不自动换绑。若创建会话后本地写入失败，可在当前插件实例内点击 **重试保存运行**，不会再创建一个会话；这不是跨进程事务。

## 验收边界

- `npm run build`：TypeScript 检查、网页预览和插件脚本生成。
- `npm test`：模拟宿主注册、服务和存储，验证插件声明、会话引用清理、版本与运行持久化、状态去重和失败重试；不是桌面集成测试。
- `npm pack --dry-run`：检查分发文件，不包含测试配置、会话或凭据。
- 真实桌面已验证两个方案版本对应两条独立运行，原生草稿不串线，退出重启后可以打开两条历史运行及各自原生草稿。没有发送消息，不把这次测试当成模型回复、工具执行、审批或跨版本验收。见 `docs/phase2-3-verification.md`。

客户端构建器是针对本插件的最小实现，不是官方全功能构建 preset：仅支持单文件、内联样式和宿主 React，无动态 chunk 或图片资源协议支持。新增此类能力前应核对同版本官方 preset，不直接扩展猜测行为。

## 同版本依据

- 官方 `dsh-v0.2.2-rc.1` 的插件打包教程：`docs/user/develop/basic/publish.md`。
- 官方同版本 `packages/client/modules/README.md`、`packages/client/tsdown.client.ts` 和 `docs/subsystems/slots.md`。
- 本工作区已保存原文与核查定位，见 `../HW2/DSH模块化前端可行性核查.md`。

# TraceSpace 开发约定

- 先读本目录 README.md。正式目标是 DSH `0.2.2-rc.1` 插件，不是独立 AI 平台；不修改 DSH 核心或安装目录。
- 使用 TypeScript、React 与局部 CSS；区分宿主入口、插件客户端入口和网页预览，插件复用宿主 React。
- 网页预览只使用内存；真实 DSH 中为每次 Run 绑定独立 Session，切换或卸载时释放引用。上下文只插入草稿，不自动发送。
- 保存的版本不随编辑改写；Run 映射与观察状态在本机存储，原生对话由 DSH 管理。观察状态不等于完整审计。
- 在本目录执行 `npm ci --include=dev`、`npm run build`、`npm test`；分发前检查 `npm pack --dry-run`。Windows PowerShell 可用 `npm.cmd`。
- 真实宿主测试用 `npm run dsh:dev`，当前仅支持 Windows 与对应版本的已安装 DSH；首次初始化和链接步骤见 README.md。
- 测试数据只放 `.dsh-dev/`，不改日常 profile，不复制账号或密钥，不擅自启动付费模型调用。
- 不提交依赖、构建产物、缓存、`.dsh-dev/`、`.env` 或密钥；提交源码、配置、测试和 package-lock.json。
- 注册、监听与样式随插件停用清理；页面自行滚动，不用全局 CSS 改写宿主界面。
- 保留已有修改，保持改动最小，不擅自提交或推送；目录、命令或兼容边界变化时同步 README.md。
- 先核对前提和证据；区分编译通过、宿主显示与业务正确。未验证就明确说明，关键前提失败时先停止依赖它的后续工作。

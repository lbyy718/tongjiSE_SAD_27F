# TraceSpace 开发约定

- 先读本目录 `README.md`。目标为 DSH `0.2.2-rc.1` 插件，通过公开接口扩展功能，保持宿主核心和安装目录原样。
- 使用 TypeScript、React 与局部 CSS；区分宿主入口、插件客户端入口和网页预览，插件复用宿主 React。
- 网页预览使用内存；真实 DSH 中为每次 Run 绑定独立 Session，切换或卸载时释放引用。上下文插入草稿后由用户决定发送。
- 编辑生成新版本，历史版本保留；Run 映射与页面观察到的状态在本机存储，对话、工具事件和审批由 DSH 管理。
- 在本目录执行 `npm ci --include=dev`、`npm run build`、`npm test`；分发前检查 `npm pack --dry-run`。Windows PowerShell 可用 `npm.cmd`。
- 真实宿主测试用 `npm run dsh:dev`，当前仅支持 Windows 与对应版本的已安装 DSH；首次初始化和链接步骤见 README.md。
- 测试使用 `.dsh-dev/` 中的独立 profile，日常配置和凭据保持原样；付费模型调用事先取得用户同意。
- Git 跟踪源码、配置、测试和 `package-lock.json`；依赖、构建产物、缓存、`.dsh-dev/`、`.env` 和密钥保持本地排除。
- 注册、监听与样式随插件停用清理；页面在自身样式范围内管理滚动。
- 保留已有修改，按任务范围编辑；提交和推送依用户授权，目录、命令或兼容版本变化时同步 `README.md`。
- 分别记录构建、宿主加载、界面交互与业务测试的结果及待验证项；关键检查失败时先修复，再继续后续工作。

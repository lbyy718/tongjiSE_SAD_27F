# TraceSpace 开发约定

- 先读本目录 `README.md` 及本次相关源码；界面结构与宿主复用见 `docs/ui-adaptation.md`。通过 DSH 公开接口扩展功能，保持宿主核心和安装目录原样，记录实际验证的宿主版本。
- 使用 TypeScript、React 与局部 CSS；区分宿主入口、插件客户端入口和网页预览，插件复用宿主 React。
- 分支与提交遵循 `../CONTRIBUTING.md`。网页预览使用内存；真实 DSH 新对话绑定方案与独立 Session，切换或卸载时释放引用。
- 对话可以从空方案起步；模型请求前通过 `agent/pre-step` 保存输入和原始消息引用，动态上下文由宿主管理。内容类型、方案用途、自定义分类分别记录；旧数据保持可读。
- 对象和方案版本、会话关联、轮次与文件访问来源保存在项目文件，旧输入桥和页面导航映射保留网页存储。完整对话、工具输出和审批由 DSH 管理。
- 在本目录执行 `npm ci --include=dev`、`npm run build`、`npm test`；分发前检查 `npm pack --dry-run`。Windows PowerShell 可用 `npm.cmd`。
- 真实宿主测试可连接用户授权的日常 Desktop；需要隔离时用 `npm run dsh:dev`，当前启动器支持 Windows 的已安装 DSH，初始化和链接步骤见 `docs/development.md`。
- 日常 Desktop 测试保留已有数据及未发送草稿；隔离实例使用 `.dsh-dev/`。付费模型调用事先取得用户同意。
- Git 跟踪源码、配置、测试和 `package-lock.json`；依赖、构建产物、缓存、`.dsh-dev/`、`.env` 和密钥保持本地排除。
- 注册、监听与样式随插件停用清理；页面在自身样式范围内管理滚动。
- 保留已有修改，按任务范围编辑；提交和推送依用户授权，产品设计、目录、命令或兼容版本变化时同步 `docs/` 对应主题，入口见 `docs/README.md`。
- 分别记录构建、宿主加载、界面交互与业务测试的结果及待验证项；关键检查失败时先修复，再继续后续工作。

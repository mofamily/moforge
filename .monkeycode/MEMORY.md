# 用户指令记忆

## 格式

### 用户指令条目
[用户指令摘要]
- Date: [YYYY-MM-DD]
- Context: [提及的场景或时间]
- Instructions:
  - [逐行描述]

### 项目知识条目
[项目知识摘要]
- Date: [YYYY-MM-DD]
- Context: Agent 在任务执行中发现
- Category: [运维部署|构建方法|测试方法|排错调试|工作流协作|环境配置]
- Instructions:
  - [逐行描述]

---

## 条目

### AI 编程工具 - 设计文档规范
- Date: 2026-06-23
- Context: 用户要求在开发前输出设计文档，每次变动时更新
- Instructions:
  - 设计文档放在根目录 设计文档/ 下，使用中文目录名
  - 每个功能的设计文档放在 设计文档/{功能名}/ 目录下
  - 代码变动时必须同步更新对应的设计文档
  - 文档要遵循 EARS 规范和项目约定的格式
  - 设计不能凭空编造，需基于真实技术调研

### AI 编程工具 - 注释与技术学习文档
- Date: 2026-06-23
- Context: 用户对该领域不熟悉，需要学习支持
- Instructions:
  - 所有代码必须写详细注释，解释每一步的作用和原理
  - 关键概念需在注释中说明设计理由（Why）
  - 学习文档放在根目录 学习文档/ 下，使用中文目录名
  - 技术术语首次出现时需在注释中解释
  - 参考真实开源项目（opencode、claude code），不编造设计

### AI 编程工具 - 启动脚本与 README
- Date: 2026-06-23
- Context: 用户要求提供启动脚本并在 README 中说明
- Instructions:
  - 每个实现目录下提供启动脚本（start.sh）
  - README.md 需包含项目介绍、快速开始、目录结构说明
  - 脚本中需设置环境变量模板和帮助信息

### AI 编程工具 - 技术栈确认
- Date: 2026-06-23
- Context: 用户确认双技术栈并行（TypeScript + Java），CLI 优先，国内模型优先
- Instructions:
  - TypeScript 实现在 ai-coding-tool-ts/ 目录
  - Java 实现在 ai-coding-tool-java/ 目录
  - 两个技术栈均先实现 CLI，再演进桌面
   - LLM 对接优先国内模型（通义千问、DeepSeek），使用 OpenAI 兼容协议

### 禁止自动执行 git 操作
- Date: 2026-07-01 (更新于 2026-07-03)
- Context: 用户多次强调: 完成开发后只告知修改内容，不自动执行任何 git 操作，也不主动询问是否提交
- Instructions:
  - **严禁**自动执行 git add / git commit / git push / git pull / git rebase / git reset 等任何修改仓库状态的操作
  - **严禁**在完成开发后主动询问"是否要提交"、"是否要 push"等
  - **严禁** force push 到远程
  - 用户明确说"提交"/"push"/"推送"等指令时才能执行 git 操作
  - 完成开发后只告知修改了哪些文件及变更概要，然后就停下来

### AI 编程工具 - 构建与启动命令
- Date: 2026-07-02
- Context: Agent 在执行 Agent UX 增强功能开发时发现
- Category: 构建编译
- Instructions:
  - 根目录 `ai-coding-tool-ts/`，使用 npm workspaces（core/cli/desktop/web）
  - 构建 core：`npm run build -w packages/core`（编译到 dist/）
  - 构建 web（前端 Vite + 后端 Express 合并在 web 包内）：`npm run build -w packages/web`
  - 完整构建：`npm run build:all`
  - Web 开发服务器：`npm run dev:web`（端口 5173），或 `node start.js`（Express 端口 3000）

### AI 编程工具 - 服务端配置文件
- Date: 2026-07-02
- Context: Agent 在排查千问 API 连接失败时发现
- Category: 环境配置
- Instructions:
  - 服务端配置文件路径：`~/.ai-coding-tool/config.json`
  - 包含 `activeProvider`、各 provider 的 `apiKey`/`baseURL`/`model` 等字段
  - `loadFromServer()` 方法定义在 `settings.ts` store，需要在 `App.vue` onMounted 显式调用才会加载服务端配置
  - 加载优先级：localStorage 恢复 → 服务端 `/api/config` 接口覆盖
  - API key 测试方法：`curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer <KEY>" <BASE_URL>/models`

### AI 编程工具 - 验证执行偏好
- Date: 2026-07-12
- Context: 用户要求修复完成后由 Agent 优先自行验证
- Instructions:
  - 完成修改后，若当前环境可执行验证命令，则由 Agent 先自行运行验证
  - 若当前环境缺少验证条件或无法完成验证，再由用户接手验证

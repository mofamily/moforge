# V3 界面技术设计（v3-ui-redesign）

> 状态：草稿（待评审）
> 关联需求：`/design/v3-ui-redesign/requirements`
> 关联历史：V1(`App.vue`)、V2(`AppV2.vue`)
> 编写日期：2026-07-15，补充（终态 / 设置 / 扩展 / 迁移 / UI 框架选型）：2026-07-16

## 0. 技术选型（UI 框架）

> 选型结论（用户确认：2026-07-16）：**V3 前端基础 UI 采用 Element Plus（Vue 3）+ 现代主题工程**，替换自写基础控件。

### 0.1 背景与候选
项目实际为 Vue 3 + Vite SPA，需要组件化、响应式的中后台组件库。候选（Vue 3 桌面中后台向）：Element Plus / Ant Design Vue / Naive UI / TDesign Vue / Arco Design Vue / View UI Plus / Vuetify。

### 0.2 排除与取舍
- **排除 layui**：基于 jQuery、非组件化、不兼容 Vue 3 SPA，与现有组件树范式冲突。
- **Ant Design Vue**：企业级最规范、组件最全，但体积稍大、设计范式较强——作为「若需更原生现代」的备选。
- **Naive UI**：最轻量现代、TS 一流，但现成业务组件/生态较少。
- **选定 Element Plus**：文档最全、社区最大、组件最全、迁移成本最低；其「老套」观感可由主题工程解决（见 0.3），对（Java+Web 背景、非专业前端）的维护者最友好。

### 0.3 现代主题工程（解决「交互老套」痛点）
| 手段 | 做法 |
|---|---|
| 暗色模式 | 引入 `element-plus/theme-chalk/dark/css-vars.css` + `<html class="dark">` |
| 圆角/间距 | 覆盖 `--el-border-radius-base`（≈8px）、加大卡片 padding、柔和阴影 |
| 主色/字体 | 自定义 `--el-color-primary`、统一无衬线字体栈（Inter / 系统字体） |
| 原子化辅助 | 配合 **UnoCSS**（可选）做布局与微间距，摆脱 Element 默认密度 |
| 图标 | 用 `@element-plus/icons-vue` 或 `lucide-vue-next` 替代老式图标 |

### 0.4 桌面端（Tauri）兼容性
TS 端最终由 **Tauri 把 V3 的 Web 包成 .exe**，本质仍是浏览器 WebView2 渲染。Element Plus 为纯前端 Web 框架，**100% 兼容 Tauri，零额外适配**。独立的 `ai-coding-tool-java`（JavaFX 桌面端）为 Java 技术栈，不受此选型影响。

### 0.5 对实现的影响
基础控件（弹窗/树/表格/抽屉/折叠/输入/下拉/标签/进度/提示/菜单）改用 Element Plus 组件；业务组件（TaskList/FileTree/TaskPanel/ChangeRecord/CodeEditor/SettingsPanel/ChatHistoryPanel 等）保留并包裹在 Element Plus 布局容器中（见 §3）。

## 1. 信息架构（三栏）

```
┌─────────────────┬──────────────────────────────┬──────────────────────┐
│ 左栏 SidebarV3   │ 中栏 ChatPanelV3             │ 右栏 RightPanelV3     │
│                  │                              │                      │
│ [品牌] [+新任务]  │ [单行工具栏]                 │ ┌─ 任务拆分 ───────┐  │
│ ── 任务列表段 ── │  状态·模型·路径(只读)·进度·记录│ │ TaskPanel         │  │
│ [搜索/过滤]      │                              │ │ 嵌套计划树(默认展开)│ │
│ TaskList         │ ┌─ 消息流 ──────────────┐    │ └──────────────────┘  │
│ (统计/刷新/清理/  │ │ ChatMessages          │    │ ┌─ 变更记录 ───────┐  │
│  重命名/置顶/备注)│ │ user/assistant/tool   │    │ │ ChangeRecord      │  │
│ ── 文件树段 ──── │ └───────────────────────┘    │ │ git diff/history  │  │
│ FileTree(刷新/   │ [输入区(可最大化)]            │ └──────────────────┘  │
│  折叠)           │                              │                      │
└─────────────────┴──────────────────────────────┴──────────────────────┘
顶栏 StatusBar: [Agent状态] [UI版本 v1/v2/v3] [模型] [设置齿轮] [主题]

弹窗层(Teleport)：CreateTaskModal(选目录+命名+备注) · CodeEditor(文件查看 modal) · SettingsPanel(设置) · ExportDialog(导出) · ConfirmDialog · ContextMenu
```

## 2. 布局详述

### 2.1 左栏 `SidebarV3.vue`（新增，复用 `TaskList`/`FileTree`）
- 顶部：品牌 + 「+ 新任务」按钮（触发 `CreateTaskModal`）。
- 任务列表段：
  - 段头提供「搜索框（FR-22：标题模糊 + 状态过滤）」「数量统计」「刷新」「清理无效」。
  - 包裹 `TaskList`（V2 组件），任务项支持选中、置顶（pin）、右键菜单（重命名/清理/置顶/备注）。
  - 段支持折叠（`collapsed` 状态）。
- 文件树段：包裹 `FileTree`，段头提供「刷新」；段支持折叠。
- 整体：支持整体折叠手柄（沿用 V1 `Sidebar` 折叠范式）。
- 可拖拽分隔调整任务段 / 文件树段高度。

### 2.2 中栏 `ChatPanelV3.vue`（新增，整合 V2 元素）
- **顶部单行工具栏 `chat-toolbar-single`**（FR-9）：
  - `AgentStatusBar`（状态：就绪/运行中/取消）
  - `ModelSelector`（**唯一一处**，移除 V2 在 `TaskInputCard` 内重复的那份）
  - `WorkspaceIndicatorV3`（只读路径 + 刷新按钮，FR-10）
  - 进度（上下文用量 / 任务进度，复用 V2 `P2-7` 展示）
  - 聊天记录开关（控制 `ChatHistoryPanel` 抽屉显隐）
- **消息流 `ChatMessages`**：复用 `MessageBubbleV2` 渲染（含 `ToolCallCardV2` 实时工具卡片）；每条助手消息挂 `MessageActionMenu`（复制/重新生成，FR-23），用户消息支持编辑后重发（FR-23）。
- **输入区 `TaskInputCard`（改造）**：保留自动增高，新增「最大化 / 还原」按钮（FR-12）；移除此处重复的 `ModelSelector`。
- **聊天记录抽屉 `ChatHistoryPanel`（改造）**：列表 `filter(role !== 'tool')`（FR-11 严格仅问答）；保留关键词/语义搜索（FR-20）；每条预览 用户10字/助手20字，点击定位。
- **设置入口**：沿用顶栏 `StatusBar` 的「设置」齿轮 → `SettingsPanel`（FR-18/FR-19），无需在中栏重复放置。

### 2.3 右栏 `RightPanelV3.vue`（新增，复用 `TaskPanel`/`ChangeRecord`）
- 上半「任务拆分」：`TaskPanel`（与 V1/V2 同一组件，读 `taskStore`，递归 `TaskStepNode`）。**`rightCollapsed` 默认值改为 `false`（默认展开）**（FR-14，修正 V2 误以为丢失的根因）。
- 下半「变更记录」：`ChangeRecord`（git 未提交 + 提交历史 + diff）。
- 可拖拽分隔。

### 2.4 弹窗层
- `CreateTaskModal.vue`（**新增**）：任务名称输入 + 目录选择器（复用 `WorkspacePicker` 的目录浏览能力或 `CreateWorkspaceModal` 的目录浏览器；V2 的 `WorkspacePicker` 当前未被引用，本次接线/替代）+ 可选「备注」输入框。确认 → 建 session + taskMeta（含 `description`）。
- `CodeEditor`（复用）：父容器改为 `Teleport` 到 body 的 modal 浮层（FR-8），保留拖拽/缩放/编辑保存。
- `SettingsPanel`（复用）：设置面板（API Key/Provider/模型/执行策略/主题）。
- `ExportDialog.vue`（**新增**）：选择导出格式（Markdown/JSON）与范围（全部/仅问答），触发下载。
- `ConfirmDialog` / `ContextMenu`（复用）：清理无效、重命名、置顶、备注等确认/菜单。

## 3. 组件清单（新增 / 复用 / 废弃）

| 类别 | 组件 | 说明 |
|---|---|---|
| 基础 UI | Element Plus（`el-dialog`/`el-tree`/`el-table`/`el-drawer`/`el-collapse`/`el-input`/`el-select`/`el-tabs`/`el-progress`/`el-tooltip`/`el-dropdown`/`el-message` 等） | 替换自写基础控件，承载所有交互容器 |
| 新增 | `index-v3.html` / `src/main-v3.ts` / `src/AppV3.vue` | V3 入口与根组件 |
| 新增 | `SidebarV3.vue` | 左栏（任务段[含搜索] + 文件树段 + 折叠） |
| 新增 | `ChatPanelV3.vue` | 中栏（单行工具栏 + 消息流 + 输入区） |
| 新增 | `RightPanelV3.vue` | 右栏（任务拆分 + 变更记录） |
| 新增 | `CreateTaskModal.vue` | 选目录 + 命名（+ 备注）弹窗 |
| 新增 | `WorkspaceIndicatorV3.vue` | 只读路径 + 刷新按钮 |
| 新增 | `ExportDialog.vue` | 导出对话（Markdown/JSON） |
| 新增 | `MessageActionMenu.vue` | 消息操作（复制/重新生成/编辑重发） |
| 新增 | `TaskSearch.vue`（或并入 `TaskList` 段头） | 任务搜索/过滤（FR-22） |
| 新增 | `composables/useTaskMigration.ts` | 存量任务一次性迁移（FR-26） |
| 复用 | `TaskList` / `TaskItem` | 任务列表/项（选中/置顶/右键/备注） |
| 复用 | `FileTree` / `FileTreeNode` | 文件树 |
| 复用 | `TaskPanel` / `TaskStepNode` | 嵌套计划树（V1/V2 同一组件） |
| 复用 | `ChangeRecord` / `DiffViewer` | 变更记录 |
| 复用 | `CodeEditor` / `CodeBlock` | 文件查看（改为 modal） |
| 复用 | `ModelSelector` / `AgentStatusBar` / `StatusBar` | 模型/状态/顶栏（含设置齿轮+主题） |
| 复用 | `ChatHistoryPanel`（改造） | 聊天记录（仅问答 + 搜索） |
| 复用 | `TaskInputCard`（改造） | 输入区（最大化 + 去重模型选择器） |
| 复用 | `MessageBubbleV2` / `ToolCallCardV2` | 消息/工具卡片 |
| 复用 | `SettingsPanel` | 设置面板（API Key/Provider/主题） |
| 废弃 | V2 `WorkspacePicker`（未接线） | 由 `CreateTaskModal` 替代其目录选择职责 |
| 规划废弃 | V1 `App.vue` / V2 `AppV2.vue` | V3 稳定后移除，使 V3 成为唯一版本 |

## 4. 状态管理与映射（会话 + 任务 两层）

复用既有 store，仅新增映射字段与联动逻辑：

```
stores/session.ts   sessions[]  { id, name, projectPath, messageCount, ... }
stores/taskMeta.ts  tasks[]     { id, title, status, pinned, groupId, sessionId, description←新增, createdAt, updatedAt }
stores/project.ts   rootPath, projectName, files, selectedFile, fileContent
stores/task.ts      plan, steps(嵌套 parentStepId), progress, simpleTaskDone ...
stores/chat.ts      messages(含 role:tool), isStreaming ...
stores/settings.ts  uiVersion('v1'|'v2'|'v3'), activeProvider, theme, ...
```

**`useAgent`（共用单例）** 事件写入不变：`task_plan`→`taskStore.setPlan`、`tool_end`→`chatStore.addToolResult`、`confirm_required`→`pendingConfirmation` 等。

**会话 ↔ 任务映射**（FR-7 核心）：
- 新建任务：`createTaskWithSession({ title, projectPath, description })` → 先 `sessionStore.createSession({ name: title, projectPath })` 得到 `sessionId`，再 `taskMetaStore.createTask({ title, sessionId, description })`。
- 选中任务：`selectTask(taskId)` → 取 `task.sessionId` → `sessionStore.switchSession(sessionId)`（加载 messages）+ `projectStore.setRootPath(session.projectPath)` + `projectStore.loadFileTree()` + `WorkspaceIndicatorV3` 显示路径。
- 清理无效：`cleanupInvalidTasks()` → 过滤 `tasks` 中 `sessionId` 缺失或对应 `session.projectPath` 为空者并删除。

**存量迁移（FR-26）**：新增 `composables/useTaskMigration.ts`：
```
migrateLegacyTasks()
  → tasks = taskMetaStore.all
  → for t in tasks where !t.sessionId:
        sid = sessionStore.createSession({ name: t.title, projectPath: t.projectPath ?? settings.defaultRoot })
        taskMetaStore.patch(t.id, { sessionId: sid })
  → 幂等：已含 sessionId 跳过
```
在 `AppV3` `onMounted` 中调用一次（或经 `settings.v3Migrated` 标记保证仅首次）。

## 5. 关键交互流程

### 5.1 新建任务（FR-1 + FR-7）
```
点击[+新任务] → CreateTaskModal{ 名称, 目录选择器, 备注? }
  → confirm → createTaskWithSession({title, projectPath, description})
       → sessionStore.createSession → sessionId
       → taskMetaStore.createTask({title, sessionId, description})
       → TaskList 即时出现新任务(数量统计+1)
       → 自动 selectTask(新任务) → 加载会话+文件树+路径
```

### 5.2 选中任务联动（FR-7）
```
selectTask(taskId)
  → task = taskMetaStore.get(taskId)
  → session = sessionStore.get(task.sessionId)
  → sessionStore.switchSession(session.id)   // 加载 messages
  → projectStore.setRootPath(session.projectPath)
  → projectStore.loadFileTree()
  → WorkspaceIndicatorV3 显示 session.projectPath(只读)
```

### 5.3 清理无效（FR-5）
```
cleanupInvalidTasks()
  → 遍历 tasks, 剔除 sessionId 无效 / session.projectPath 为空
  → taskMetaStore.deleteTask(...) 逐个移除
  → 数量统计刷新
```

### 5.4 聊天记录定位与搜索（FR-11 + FR-20）
```
ChatHistoryPanel(过滤 role!=='tool', 保留搜索)
  → 每条预览 用户10字/助手20字
  → 搜索框: 关键词(本地) / 语义(后端 RAG, 缺配置降级关键词并提示)
  → click(item) → emit('locate', messageId) → ChatPanelV3 滚动消息流到该 message
```

### 5.5 文件查看（FR-8）
```
FileTree 点击文件 → projectStore.selectFile → CodeEditor(Teleport modal) 展示
  → 可拖拽/缩放/编辑 → Save/Cancel
```

### 5.6 存量任务迁移（FR-26）
```
AppV3.onMounted → migrateLegacyTasks()
  → 扫描 taskMeta 中 sessionId 为空者
  → 批量 createSession 并 patch sessionId 落库
  → 幂等, 可重复运行
```

### 5.7 消息操作（FR-23）
```
助手消息 hover → MessageActionMenu{ 复制 / 重新生成 }
  → 复制: navigator.clipboard.writeText(content)
  → 重新生成: useAgent.regenerate(lastUserMsg)
用户消息 → 编辑后重发: 替换内容并重新提交
```

### 5.8 导出对话（FR-24）
```
点击[导出] → ExportDialog{ 格式: Markdown|JSON, 范围: 全部|仅问答 }
  → 序列化 chatStore.messages(按范围过滤)
  → Blob 下载 conversation-<taskId>.<md|json>
```

## 6. 构建与切换配置（NF-1 / NF-2）

- `vite.config.mjs`：`rollupOptions.input` 增加 `'v3': resolve(__dirname, 'index-v3.html')`（同时补 `index-v2.html` 以修 V2 既有缺陷）。
- **UI 框架依赖（Element Plus）**：
  - `package.json` 增加 `element-plus`、`@element-plus/icons-vue`、`unplugin-vue-components`、`unplugin-auto-import`（按需自动引入，减小体积）；可选 `unocss` 做原子化辅助。
  - `vite.config.mjs` 增加 `ElementPlusResolver`（unplugin-vue-components）+ `AutoImport`（unplugin-auto-import）配置，使 `el-*` 组件与 `ElMessage` 等 API 免手动 import。
  - `src/main-v3.ts` 引入 `element-plus/dist/index.css`（或按需）与暗色变量 `element-plus/theme-chalk/dark/css-vars.css`；经 `settings.theme` 切换 `<html class="dark">`。
- `StatusBar.vue`：UI 版本下拉 `handleUiVersionChange` 选项增加 `'v3'`，`settingsStore.uiVersion` 允许 `'v1'|'v2'|'v3'`，持久化不变。
- **V3 采用独立入口（决议 D12）**：`index-v3.html` → `main-v3.ts` → `AppV3.vue`，**不嵌套进 `App.vue`**（镜像 V2 的 `index-v2.html` 模式）。`StatusBar` 切换到 v3 时整页跳转 `window.location.href = "index-v3.html"`，以保证 Monaco Worker 与 Element Plus 独立正确加载，也便于终态移除 V1/V2 时干净删除。
- **终态（规划）**：V3 稳定后，移除 `App.vue`/`AppV2.vue` 及 `v1`/`v2` 分支，`uiVersion` 仅 `'v3'`，StatusBar 版本下拉移除或仅留 `v3`。

## 7. 与 V1/V2 差异 & 风险

| 项 | V1 | V2 | V3 |
|---|---|---|---|
| 任务模型 | 会话 | 任务(taskMeta) | 会话+任务两层 + 映射 |
| 新建弹窗 | 有 | 无 | 有（选目录+命名+备注） |
| 任务拆分 | 右栏 | 右栏(默认折叠→看不见) | 右栏**默认展开** |
| 聊天记录 | 仅问答 | 含工具 | **仅问答 + 搜索**（过滤 tool） |
| 文件查看 | modal | 内联 | modal |
| 模型选择器 | 顶栏1处 | 对话栏+输入卡2处 | 顶部单行1处 |
| 路径 | 可编辑 | 按钮(未真选目录) | 只读+刷新 |
| 设置/主题 | 有(SettingsPanel) | 有(SettingsPanel) | 有（保留齿轮+主题切换） |
| 任务搜索 | 会话搜索 | 无 | 有（标题/状态过滤） |
| 消息操作 | — | — | 复制/重新生成/编辑重发 |
| 导出 | — | — | Markdown/JSON |
| 任务备注 | — | — | 有（description） |
| 存量任务 | — | 可能无 sessionId | **首次启动自动迁移补 session** |
| UI 框架 | 自写基础控件 | 自写基础控件 | **Element Plus + 现代主题**（弹窗/树/表格/抽屉/折叠等） |

**风险**：
1. `selectedTaskId → session` 联动为新增逻辑，需确保 `createTaskWithSession` 与 V2 存量任务兼容；存量无 `sessionId` 者由 FR-26 迁移补建（已规划，幂等）。
2. `index-v2.html` 补 build 输入后需回归验证 V2 行为不变。
3. 聊天记录「仅问答」过滤需在 `ChatHistoryPanel` 计算属性中 `filter(role !== 'tool')`，不影响对话主线程的 `tool` 实时展示。
4. V3 成终态移除 V1/V2 时，需同步清理 `uiVersion` 分支与未复用组件，避免死代码。

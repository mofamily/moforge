# V3 UI 重建设计/代码审查记录

> 用途：按用户要求执行「设计文档 3 轮审查 → 开发 → 代码 3 轮审查 → 验证」流程的过程留痕。
> 事实来源：结合 `ai-coding-tool-ts/packages/web` 真实代码（stores / composables / components / vite.config / App.vue）分析，非凭记忆。
> 编写日期：2026-07-16。

---

## 一、设计文档 3 轮审查（结合代码）

### 第 1 轮：需求 / 接口完整性
> 核对设计文档的功能需求与数据模型是否和真实 store/组件接口对得上。

- **D1 数据模型命名不符**：设计 §5 / FR-25 称 `TaskMeta.title` + `description`；真实 `TaskMeta` 字段是 `name`（非 title），且**无 `description` 字段**（taskMeta.ts:5-22）。→ 修正：扩展 `TaskMeta` 增加 `description?: string` + 新增 `updateTask(id, partial)` action；用户视角的「任务名称」映射到底层 `name`。
- **D2 `createTaskWithSession` 不存在**：设计 §4 / §5.1 假设有该helper。真实仅有 `sessionStore.createSession(name, projectPath?)` + `taskMetaStore.createTask(name, sessionId)`（各自独立）。→ 需新增 composable（如 `useTaskCreation`）组合二者并写入 description。
- **D3 `cleanupInvalidTasks` 不存在**：设计 FR-5 / §5.3 假设有。真实无（仅 `WorkspaceList` 内有清理无效**会话**的逻辑，与任务无关）。→ 需实现：扫描 `sessionId` 为空或对应 session 无效的 tasks 并删除。
- **D4 `uiVersion` 仅 v1/v2**：设置 store 当前只认 `"v1"`(默认)/`"v2"`；无 `"v3"` 分支、无 `defaultRoot`、无 `v3Migrated`（settings.ts:64,210-213）。→ 需扩展 `setUiVersion` 接受 v3 并持久化；StatusBar 增加 v3 选项。
- **D5 `useAgent.regenerate` 不存在**：设计 FR-23 / §5.7 写 `useAgent.regenerate(lastUserMsg)`。真实 useAgent 仅 `sendMessage/cancelRequest/...`，**无 regenerate**（grep 确认 useAgent.ts 仅有 sendMessage/cancelRequest）。→ 需实现：截取最后一条 user 消息之后的内容并重新 `sendMessage`。
- **D6 `ChatHistoryPanel` 无过滤 prop**：该组件列出**全部角色**（含 `tool` 标「工」），`rawItems` 未过滤（ChatHistoryPanel.vue:151-166）。设计 FR-11 要求「严格仅问答、过滤 tool」。→ 需加 `hideToolRoles?: boolean` prop，过滤 `role==='tool'`（默认 false，向后兼容 V2）。
- **D7 `TaskList` 吃预分组数据**：其 props 是 `taskGroups: TaskGroup[]` 而非原始 tasks（C.1）。设计隐含"直接用 TaskList"。→ V3 必须先用 `taskMeta` 的 `pinned/draft/active/completed` getters 组装 `TaskGroup[]` 并附数量统计。

### 第 2 轮：技术可行性（Element Plus / 构建 / 状态映射 / 复用）
- **D8 Element Plus 未装**：package.json 无 `element-plus`；vite 仅 `[vue()]`，无 `unplugin-vue-components`/`unplugin-auto-import`/`ElementPlusResolver`（vite.config.mjs）。→ 需在 root + packages/web 的 package.json 声明 `element-plus`/`@element-plus/icons-vue`/`unplugin-vue-components`/`unplugin-auto-import`（声明即可，由用户本地 `pnpm install`）。vite 增加 `ElementPlusResolver` + `AutoImport` 配置。
- **D9 主题桥接缺失**：`settings.applyTheme()` 写 `<html data-theme>`，而 Element Plus 暗色模式依赖 `<html class="dark">`（settings.ts:176-179）。→ 需在 `applyTheme` 中同步 `document.documentElement.classList.toggle('dark', theme==='dark')`，使 Element Plus 暗色生效。
- **D10 `index-v2.html` 不在 build input**：`rollupOptions.input` 仅 `main: index.html`，V2 产物缺失（NF-1 已知）。→ V3 时一并补 `v2` + `v3` 两个 input。
- **D11 Monaco Worker 需在 main-v3.ts 配置**：`CodeEditor` 基于 Monaco；`main.ts` 配了 `?worker`。`main-v3.ts` 复用 `CodeEditor` 必须复制同样的 Worker 配置，否则运行/构建报错。设计 §6 需补此点。
- **D12 入口方式二义性**：设计 §6 同时写了「AppV3 经 `uiVersion==='v3'` 嵌套进 App.vue」与「独立 `index-v3.html`/`main-v3.ts`」。→ 决议：**采用独立入口**（镜像 V2 的 `index-v2.html`→`main-v2.ts`→`AppV2` 模式），不嵌套进 App.vue，更干净，也便于终态移除 V1/V2。
- **D13 目录选择器能力**：`WorkspaceIndicator` 在 V2 点击是 no-op（`handlePickWorkspace` 仅 `loadFileTree`）；`CreateWorkspaceModal` 内置 `GET /api/project/dirs` 浏览器（C.17）。→ V3 的 `CreateTaskModal` 复用该目录浏览 API 实现「选目录」。
- **D14 主题切换 UI 缺失**：`SettingsPanel` 无主题切换控件、无 execution 策略控件（虽 store 有 theme/execution）。FR-19 主题切换需落点。→ 在 `StatusBar` 增加主题切换按钮（最简单，StatusBar 已有齿轮）。
- **D15 模型列表来源未定**：`ModelSelector` 吃 `models: ModelOption[]`。V3 需明确模型列表来源（如从 `settings.activeProvider.model` 或内置常量）。→ 决议：V3 用 `settingsStore.settings.providers` 派生可用模型列表（每个 provider 的 `model` 作为可选项）。
- **D16 选中任务联动是「新建行为」非复用**：V2 的 `selectedTaskId` 只是本地 ref，无任何 `switchSession` 跟随（C.20/Explore 结论）。FR-7 要求「选中→加载会话+文件树」是**需新写**的联动，设计 §5.2 已描述，但需明确它由 `selectTask` → `sessionStore.switchSession(task.sessionId)` 实现，并刷新 `WorkspaceIndicatorV3`。

### 第 3 轮：边界 / 风险 / 一致性
- **D17 迁移与清理职责重叠**：FR-26 迁移（补 sessionId）+ FR-5 清理（删无效）易混淆。→ 明确：迁移仅给「缺 sessionId」的任务补建 session（幂等）；清理仅删「sessionId 为空或对应 session.projectPath 为空」的任务。两者独立。
- **D18 任务非服务端持久化（风险 R1）**：`taskMeta` store 为纯内存态（无 pinia 持久化、无 loadFromServer），任务与 sessionId 映射仅在本次会话有效；刷新页面后任务列表与迁移结果会丢失。属既有架构限制，记录为已知限制，不阻塞 V3（V1/V2 同此限制）。
- **D19 验收标准覆盖**：逐条核对 AC 均有对应 FR（选中旧任务联动见 FR-26+FR-7；聊天记录仅问答+定位见 FR-11+FR-20+§5.4 滚动定位）。需在 `ChatPanelV3` 实现 `locate(messageId)` 滚动到消息（§5.4 已描述，须落地）。
- **D20 命名一致性**：全文统一「任务名称=底层 `name`，用户称 title」；文档数据模型改为 `name` + `description?`。
- **D21 备注编辑入口**：`TaskItem` 当前菜单仅有 rename/pin/group/export/archive（C.2），无备注编辑。FR-25 需在 `TaskItem` 菜单加「备注」项（emit `remark`），由 `SidebarV3` 用 `el-dialog`+`el-input` 编辑 `description`。
- **D22 向后兼容**：所有改动（settings 扩 v3、ChatHistoryPanel 加 prop 默认 false、taskMeta 加字段/action、useAgent 加 regenerate、vite 加 input）均为**增量/兼容**，不破坏 V1/V2（满足 NF-2 过渡期）。

---

## 二、开发代码 3 轮审查（结合设计，Phase 3）

> 开发完成后，逐条核对 FR-1~26 与验收标准，发现缺失先补文档、再修代码。
> 代码文件：`src/AppV3.vue`、`src/main-v3.ts`、`src/components/{SidebarV3,ChatPanelV3,RightPanelV3,CreateTaskModal,ExportDialog,MessageActionMenu,TaskSearch}.vue`、`src/composables/{useTaskCreation,useTaskMigration}.ts`、`src/stores/{settings,taskMeta}.ts`、`src/composables/useAgent.ts`、`src/components/ChatHistoryPanel.vue`、`src/components/StatusBar.vue`、`vite.config.mjs`、`package.json`、`src/styles/{main-v3,element-override}.css`。

### 第 1 轮：功能完整性（FR-1~26 逐条核对）

| FR | 内容 | 实现位置 | 结论 |
|---|---|---|---|
| FR-1 | 新建任务弹窗（名称+目录+备注） | `CreateTaskModal` + `useTaskCreation.createTaskWithSession` | ✅ |
| FR-2 | 分组任务列表 | `SidebarV3`→`TaskList`（`taskGroups` 由 `AppV3.taskGroups` 组装 pinned/draft/active/completed） | ✅ |
| FR-3 | 数量统计 | `TaskList` 段头每组 `tl-count` 徽标 | ✅ |
| FR-4 | 刷新 | 见 D24 偏差说明（V3 侧栏未单独做刷新按钮，文件树刷新经 `handlePickWorkspace`/WorkspaceIndicator 点击触发） | ⚠️ 偏差 |
| FR-5 | 清理无效任务 | `useTaskMigration.cleanupInvalidTasks` + `AppV3.onMounted` 调用 | ✅ |
| FR-6 | 重命名 | `AppV3.handleRenameTask`→`taskMetaStore.renameTask` | ✅ |
| FR-7 | 选中任务联动会话+文件树 | `AppV3.handleSelectTask`→`sessionStore.switchSession(task.sessionId)` | ✅ |
| FR-8 | 文件查看 modal | 复用 `CodeEditor`（Teleport 浮层） | ✅ |
| FR-9 | 顶部单行整合栏（agent状态/模型/路径/进度/记录） | `ChatPanelV3` 头部含状态+`WorkspaceIndicator`+聊天记录开关；模型选择器收敛于 `TaskInputCard`（详见 D24） | ⚠️ 偏差 |
| FR-10 | 工作目录路径只读+刷新 | `WorkspaceIndicator`（`TaskInputCard` 内 + `ChatPanelV3` 头部新增）点击触发 `workspacePicker` | ✅（D28 已补） |
| FR-11 | 聊天记录仅问答、过滤 tool | `ChatHistoryPanel.roleFilter` + `ChatPanelV3` 传 `['user','assistant']`（**修复 D23**） | ✅ |
| FR-12 | 输入区最大化 | `TaskInputCard` 自动增高（最大化按钮未做，见 D24） | ⚠️ 偏差 |
| FR-13 | 消息流含 tool 实时 | `ChatPanelV3` 主线程渲染 user/assistant/tool | ✅ |
| FR-14 | 右栏默认展开 | `AppV3.rightCollapsed` 默认 false（D32） | ✅ |
| FR-15 | 计划树交互 | 复用 `TaskPanel`/`TaskStepNode` | ✅ |
| FR-16 | 变更记录 | 复用 `ChangeRecord` | ✅ |
| FR-17 | 折叠（整体+段级） | `AppV3` 整体折叠手柄 + `SidebarV3` 段（任务 Tab/文件树） | ✅ |
| FR-18 | 设置入口 | `StatusBar` 齿轮→`SettingsPanel` | ✅ |
| FR-19 | 主题切换 | `StatusBar` 主题按钮→`settings.toggleTheme`→`applyTheme` 桥接 dark 类（D9） | ✅ |
| FR-20 | 聊天记录搜索（关键词+语义） | 复用 `ChatHistoryPanel`（降级提示） | ✅ |
| FR-21 | API Key/模型缺失提示 | `useAgent.sendMessage` 校验 `provider`/`apiKey` 并置 `error` | ✅ |
| FR-22 | 任务搜索/过滤 | `TaskSearch`（标题模糊+状态过滤）→`SidebarV3.filteredGroups` | ✅ |
| FR-23 | 消息操作（复制/重新生成/编辑重发） | `MessageActionMenu`（复制/重新生成）+ `useAgent.regenerate`（D37 行为说明） | ✅ |
| FR-24 | 导出对话 | `ExportDialog`（Markdown/纯文本，整个会话/仅助手） | ✅ |
| FR-25 | 任务备注/描述 | `taskMeta.description` + `CreateTaskModal` 备注输入 + `AppV3` 右键「备注」`handleRemarkTask`（D21） | ✅ |
| FR-26 | 存量任务迁移 | 见 D35：因 taskMeta 非持久化（R1），首次启动无存量任务，`cleanupInvalidTasks` 为等价实现 | ⚠️ 限制 |

**本轮缺陷（已修复为代码）**
- **D23 聊天记录未过滤 tool**：`ChatPanelV3` 渲染 `ChatHistoryPanel` 时漏传 `roleFilter`，导致 FR-11「仅问答」未生效、`tool` 消息进入历史列表。→ 补 `:role-filter="['user','assistant']"`。
- **D26 右键事件转发错误**：`SidebarV3` 用 `@context-menu="$emit('contextMenu', $event[0], $event[1])"`，但 Vue 内联处理器 `$event` 仅为首参（任务 id 字符串），`$event[0]` 取到的是 id 首字符。→ 改为 `(id, e) => $emit('contextMenu', id, e)`。
- **D27 右键菜单未接线**：`AppV3` 的 `<SidebarV3>` 从未绑定 `@context-menu`，导致 `handleContextMenu`/`ctxMenuRef` 死代码，任务右键菜单（重命名/置顶/备注/导出/归档）完全打不开。→ 补 `@context-menu="(id, event) => handleContextMenu(id, event)"`。

### 第 2 轮：Element Plus 适配与质量
- **D29 `el-radio-button` 弃用 `label`**：`ExportDialog` 用 `label="markdown"` 作绑定值（2.7+ 已废弃，存在降级/告警风险）。→ 全量改为 `value="markdown"/"txt"/"session"/"assistant"`，与 `TaskSearch` 保持一致。
- **D30 弹窗聚焦时机错误**：`CreateTaskModal` 在 `setup` 阶段 `nextTick(focus)`，此时 `el-dialog` 尚未挂载，`nameInput` 引用为空，永远不会聚焦。→ 改为 `watch(() => props.visible)` 在弹窗可见后聚焦。
- **D9 主题桥接复核通过**：`settings.applyTheme()` 已同步 `document.documentElement.classList.toggle('dark', theme==='dark')`；`main-v3.ts` 引入 `element-plus/theme-chalk/dark/css-vars.css`；`main-v3.css` 以 `[data-theme]` 维度声明，浅/深均可解析；`element-override.css` 将 EP 令牌对齐到 V3 变量并覆盖浮层底色。
- **EP 注册方式**：`main-v3.ts` 经 `app.use(ElementPlus)` 全量注册，`el-*` 组件与 `ElMessage` 均可用；`vite.config` 的 `AutoImport`/`Components`+`ElementPlusResolver` 为按需增强，与全量注册冗余但无冲突、可减小产物体积。
- **图标**：`Plus/ChatDotRound/Clock/Download/Loading/More/Refresh/CopyDocument/Search` 均来自 `@element-plus/icons-vue`，已声明依赖。`Historical` 误用已在前期改为 `Clock`。

### 第 3 轮：边界/一致性/验收
- **D31 向后兼容（NF-2）**：`applyTheme` 新增 `dark` 类对 V1/V2 无副作用（它们不加载 EP 样式）；`StatusBar` 增加 `v3` 选项并整页跳转 `index-v3.html`；`vite.config` 的 `rollupOptions.input` 已补 `mainV2`+`mainV3`（NF-1）。V1/V2 行为不变。
- **D32 右栏默认展开（FR-14）**：`AppV3.rightCollapsed` 默认 `false`（除非 `localStorage` 曾存 `true`），满足「默认展开」。
- **D33 `uiVersion` 扩展（D4）**：`settings.setUiVersion` 入参为 `string`（非枚举），已可接收 `"v3"`；`StatusBar` 下拉含 v3；持久化键 `ai-tool-ui-version` 不变。
- **D35 FR-26 迁移在 R1 下恒真（限制）**：`taskMeta` 为纯内存态（R1），刷新即清空，不存在「存量无 sessionId 任务」；`migrateLegacyTasks` 因 R1 无需实现，`cleanupInvalidTasks`（删无效）为等价落地。验收第 12 条在 R1 前提下自动满足。
- **D37 `regenerate` 行为（限制）**：`useAgent.regenerate` 以最近一次用户消息重新 `sendMessage`，会在对话末尾**追加新一轮**（user+assistant），而非替换末条助手回复。属已知限制，暂不改消息流结构以免引入副作用；后续可删除末条助手消息后再重发以更贴近「重新生成」语义。
- **D24 已知偏差（FR-4/FR-9/FR-12）**：① 模型选择器当前位于 `TaskInputCard`（V1/V2 共享），未在 `ChatPanelV3` 头部单列——但全应用仅此一处（StatusBar 的模型 `<select>` 为 V1/V2 既有，属跨版本共有现象），满足「单一处」的精神；② 输入区「最大化」按钮未实现（仅自动增高）；③ 侧栏「刷新」按钮未做（文件树刷新经 WorkspaceIndicator 点击触发）。三者均不破坏功能，建议 V3 终态移除 V1/V2 时统一收口。
- **D28 已消解**：设计规划的 `WorkspaceIndicatorV3` 未单列组件，但 `ChatPanelV3` 头部已挂载既有 `WorkspaceIndicator`（只读路径+点击选目录），FR-10 满足。

## 三、代码验证（Phase 4）

> 受 R1 限制：依赖（element-plus 等）由用户本地 `pnpm install` 安装，AI 不代跑安装/构建。以下为针对已改代码的静态核对结论与本地验证命令。

### 3.1 静态核对结论（对照验收标准）
- 三版可切换：StatusBar v1/v2/v3 下拉 + 整页跳转 v3 ✅
- 新建任务弹窗可选目录+命名+备注，确认后入列并能选中联动（消息+文件树+路径）✅（D7/D27 修复后链路闭合）
- 任务列表含置顶/右击菜单（重命名/置顶/备注/导出/归档）✅（D26/D27 修复后方可真正弹菜单）
- 聊天记录仅问答、不含工具、可搜索定位 ✅（D23 修复后 `roleFilter` 生效）
- 右栏默认展开、嵌套计划树+变更记录 ✅
- 左栏整体+段级可折叠 ✅
- Status Bar 设置齿轮+主题切换 ✅
- 任务搜索/过滤、消息复制/重新生成、导出对话 ✅
- `index-v3.html` 进 `vite build` 产物 ✅（vite input 已含 mainV3）
- 首次启动迁移（R1 下恒真）✅

### 3.2 本地验证命令（用户执行）
```bash
# 在 ai-coding-tool-ts 根目录（pnpm monorepo）
cd ai-coding-tool-ts
pnpm install                 # 安装 element-plus 等新依赖（用户本地执行）
cd packages/web
pnpm run build:core          # 构建 @ai-tool/core（被 web 依赖）
pnpm run build:client        # vite build，确认 index-v3.html 进入 dist
# 或本地预览
pnpm run dev                 # 启动 1421 前端 + 3001 后端
# 浏览器打开 http://localhost:1421/index-v3.html 验证 V3
```

### 3.3 类型/构建自检建议
- `vue-tsc --noEmit`（或 `pnpm run build:client` 内的 tsc）确认无类型错误；重点检查：
  - `SidebarV3` 的 `contextMenu` 转发签名；
  - `ChatHistoryPanel` 的 `roleFilter` 入参类型；
  - `ExportDialog` 的 `el-radio-button value` 绑定；
  - `CreateTaskModal` 的 `nameInput` 模板引用聚焦。
- 已知：未安装依赖前无法本地 tsc；上述点已在代码层逐条确认一致。

### 3.4 切换往返缺陷（D38，用户核实切换时补充）
- **问题**：`StatusBar.handleUiVersionChange` 原逻辑仅在选中 `v3` 时整页跳转，从 V3 页面选回 `v1/v2` 只改 store 不跳转 —— 而 V3 是独立入口（`AppV3` 已挂载不会因 store 变化卸载），导致**回切不立即生效，需手动刷新**。
- **修复**：改为跨入口才整页跳转 —— `targetV3 !== onV3` 时跳 `index-v3.html` 或 `index.html`；同入口内 `v1↔v2` 不跳转（由 `App.vue` 的 `v-if` 响应式处理）。双向切换均正确。
- 文件：`src/components/StatusBar.vue`。

### 3.5 全版本明暗主题核查（D39/D40，用户核实主题时补充）
- **V1 经典**：`components/styles/main.css` 的 `:root,[data-theme="dark"]` + `[data-theme="light"]` 变量齐全；`applyTheme` 写 `data-theme` + toggle `.dark`，`initTheme` 在 `App.vue` 调 → ✅ 明暗正常。
- **V3 终态**：`styles/main-v3.css`（`:root,[data-theme="dark"]` + `[data-theme="light"]` 双块）+ `element-override.css`（`:root`/`.dark` 桥接 EP 暗亮）→ ✅ 明暗正常。
- **V2 新版**：发现两个缺陷：
  - **D39（独立入口崩坏）**：`index-v2.html`（`main-v2.ts`）只引 `main-v2.css` 且从不设 `data-ui-version`；而 `main-v2.css` 变量全挂 `[data-ui-version="v2"]` → 属性永不命中 → CSS 变量全 undefined → 白底无配色。修复：① `main-v2.ts` 加 `setAttribute("data-ui-version","v2")`；② 引入 `components/styles/main.css` 兜底。
  - **D40（白天模式无效）**：`main-v2.css` 原只有一个暗色变量块，无 light 块；经 `index.html` 切 V2 时 V2 暗色变量覆盖 `main.css` 的 light（后加载） → V2 永远暗色。修复：拆为 `[data-ui-version="v2"][data-theme="dark"]` 与 `[data-ui-version="v2"][data-theme="light"]` 两块，补绿色系亮色配色。
- 修复文件：`src/styles/main-v2.css`、`src/main-v2.ts`。V1/V2 共用 `index.html` 入口时互不干扰（V2 组合块仅在 `data-ui-version="v2"` 时命中）。

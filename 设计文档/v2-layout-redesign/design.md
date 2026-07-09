# V2 页面布局重构

Feature Name: v2-layout-redesign
Updated: 2026-07-09

## Description

重构 V2 版本的页面布局，实现"任务 - 对话 - 工作目录"三栏架构。核心变更：
1. 左侧：任务列表 + 计划监控（原右侧 TaskPanel 移入）
2. 中间：对话区（保持不变）
3. 右侧：工作目录文件树（原左侧 FileTree 移入）
4. 会话跟随任务：选任务即切换对话，移除全局会话列表
5. 文件预览改为弹窗模式

## Architecture

### 新布局结构

```mermaid
graph LR
    A["左侧栏 (260-400px)"]
    B["中间对话区 (自适应)"]
    C["右侧栏 (260-500px)"]

    A --> A1["任务列表<br/>分组: 置顶/进行中/已完成/归档"]
    A --> A2["计划监控<br/>TaskPanel: 步骤列表+进度"]

    B --> B1["ChatPanelV2<br/>消息列表 + 输入框"]
    B --> B2["文件预览弹窗<br/>Monaco Editor 浮层"]

    C --> C1["工作目录<br/>文件树 FileTree"]
    C --> C2["当前任务信息<br/>任务名称 + 路径"]
```

### 组件层级关系

```
AppV2 (layout manager)
├── SidebarV2 (左栏容器: 任务列表 + 计划监控)
│   ├── TaskList          (新: 任务列表组件, 替代原 taskGroups prop)
│   │   ├── TaskGroup     (可折叠分组)
│   │   └── TaskItem[]    (任务项, 支持选择/右键菜单)
│   └── TaskPanel         (从 RightPanelV2 移入: 计划监控)
│
├── ChatPanelV2           (中间对话区, 展示聊天内容 + 步骤请求/响应)
│   ├── MessageBubbleV2[]
│   └── TaskInputCard     (输入框 + 模型选择 + 工作目录指示)
│
├── FilePreviewModal      (新: 文件预览弹窗, 替代 CodeEditor 嵌入)
│   └── Monaco Editor     (复用 CodeEditor.vue 的逻辑)
│
└── RightPanelV2          (右栏容器: 工作目录)
    ├── WorkspaceHeader   (当前任务名称 + 只读工作空间路径)
    └── FileTree          (从 SidebarV2 移入, 仅浏览当前 workspace)
```

### 数据流

```mermaid
graph TD
    TaskMeta["taskMetaStore<br/>tasks[], selectedTaskId"]
    Session["sessionStore<br/>activeSessionId"]
    Chat["chatStore<br/>messages[]"]
    Project["projectStore<br/>rootPath, files[], fileContent"]
    Task["taskStore<br/>plan, steps[]"]

    TaskMeta -->|"切换任务 → 获取 sessionId"| Session
    Session -->|"switchSession → loadMessages"| Chat
    Session -->|"switchSession → loadFileTree"| Project
    TaskMeta -->|"创建任务时绑定"| Session
    Session -.->|"agent 事件 → task_plan"| Task
```

## Components and Interfaces

### 1. AppV2.vue (layout manager)

**Props**: 无
**职责**: 三栏布局容器，管理面板宽度、折叠状态、拖拽分栏

**关键状态**:
```typescript
const selectedTaskId = ref<string>();   // 当前选中的任务
const leftWidth = ref(280);              // 左侧栏宽度
const rightWidth = ref(320);             // 右侧栏宽度
const leftCollapsed = ref(false);        // 左侧折叠
const rightCollapsed = ref(false);       // 右侧默认展开
const filePreviewPath = ref<string>();   // 预览文件路径
```

**关键方法**:
```typescript
function handleSelectTask(taskId: string): void {
  selectedTaskId.value = taskId;
  const task = taskMetaStore.getTask(taskId);
  if (task?.sessionId) {
    sessionStore.switchSession(task.sessionId);
  }
  // 如果没有 sessionId，等待用户发送消息时自动创建
}

function handleFileSelect(filePath: string): void {
  filePreviewPath.value = filePath;
  // 打开弹窗
}

function handleNewTask(): void {
  // 打开工作目录选择对话框
  showWorkspacePicker.value = true;
}

function handleWorkspaceSelected(dirPath: string): void {
  const task = taskMetaStore.createTask(/*...*/);
  // 创建 session 并绑定 task
  const session = await sessionStore.createSession(task.name, dirPath);
  taskMetaStore.setSessionId(task.id, session.id);
  selectedTaskId.value = task.id;
}
```

### 2. TaskList.vue (新组件)

**职责**: 左侧栏上方的任务列表

**Props**:
```typescript
interface TaskListProps {
  taskGroups: TaskGroup[];      // 分组任务数据
  selectedTaskId?: string;      // 当前选中任务
}
```

**Emits**:
```typescript
{
  'select-task': [taskId: string];
  'new-task': [];
  'rename-task': [taskId: string];
  'delete-task': [taskId: string];
  'pin-task': [taskId: string];
  'archive-task': [taskId: string];
}
```

**UI 结构**:
```
[+ 新建任务]
──────────────
▼ 进行中 (3)
  ├─ 编写前端模块
  ├─ 编写后端 API  ▸ 选中
  └─ 部署测试环境
──────────────
▼ 已完成 (2)
  ├─ 修复登录 Bug
  └─ 优化数据库查询
```

### 3. WorkspacePicker.vue (新组件)

**职责**: 新建任务时选择工作目录的对话框

**Props**:
```typescript
interface WorkspacePickerProps {
  visible: boolean;
  defaultPath: string;          // 默认路径 /workspace
}
```

**Emits**:
```typescript
{
  'close': [];
  'confirm': [path: string];
  'use-default': [];
}
```

### 4. FilePreviewModal.vue (新组件)

**职责**: 文件内容预览弹窗，可拖拽

**Props**:
```typescript
interface FilePreviewModalProps {
  visible: boolean;
  filePath: string;
  content: string;
  language?: string;            // Monaco 语言模式
}
```

**Emits**:
```typescript
{
  'close': [];
  'save': [path: string, content: string];
}
```

### 5. SidebarV2.vue (重构)

**变更**:
- 移除 FileTree 组件
- 移除 `<slot name="sessions">` 会话列表插槽
- 新增 TaskList 组件
- 新增 TaskPanel 组件（从 RightPanelV2 移入）
- 任务列表与计划监控之间增加上下拖动分隔条
- TaskPanel 仅展示步骤标题、状态、重试次数，不展示步骤结果正文

**Props**:
```typescript
interface SidebarV2Props {
  width: number;
  collapsed: boolean;
}
```

### 6. RightPanelV2.vue (重构)

**变更**:
- 移除 Tab 切换机制（原 task/preview/activities）
- 固定展示：工作目录信息头 + FileTree
- FileTree 仅浏览当前已绑定工作空间，不提供手动输入路径跳转
- 右上操作按钮语义调整为“刷新当前工作空间文件树”
- 新增文件点击时触发父组件的 filePreviewModal

**Props**:
```typescript
interface RightPanelV2Props {
  width: number;
  collapsed: boolean;
  workspaceName: string;        // 当前任务/项目名称
  workspacePath: string;        // 当前工作目录路径（只读展示）
}
```

**Emits**:
```typescript
{
  'file-click': [filePath: string];
}
```

## Data Models

### 新增/修改的字段

#### taskMeta store

需要新增 `setSessionId` 方法：

```typescript
function setSessionId(taskId: string, sessionId: string): void {
  const task = tasks.value.find(t => t.id === taskId);
  if (task) {
    task.sessionId = sessionId;
    task.updatedAt = Date.now();
  }
}
```

#### project store

新增方法 `setWorkspace`:

```typescript
function setWorkspace(path: string, name: string): void {
  rootPath.value = path;
  projectName.value = name;
  loadFileTree();  // 自动加载文件树
}
```

### 任务-会话-工作目录关系

```
Task (taskMeta)
  ├── id: "task-001"
  ├── name: "编写后端 API"
  ├── sessionId: "sess-001"     → 指向 session store
  └── groupId: null

Session (session store)
  ├── id: "sess-001"
  ├── name: "编写后端 API"
  ├── projectPath: "/workspace/backend"
  └── messages: [...]           → chat store

Project (project store)
  ├── rootPath: "/workspace/backend"
  ├── files: FileTree[]
  └── fileContent: {...}
```

## Correctness Properties

1. **任务切换原子性**: 切换任务时，必须先完成会话切换（加载消息），再加载文件树
2. **WebSocket 唯一性**: 任意时刻只有一个活跃 WebSocket 连接（绑定当前 sessionId）
3. **面板宽度持久化**: 左右面板宽度和折叠状态存储在 localStorage
4. **任务-会话一致性**: `taskMeta.sessionId` 和 `sessionStore.activeSessionId` 必须同步

## Error Handling

| 场景 | 处理方式 |
|------|----------|
| 切换任务时加载消息失败 | 显示 Toast 提示，保留旧消息，不切换 |
| WebSocket 连接断开 | 显示 banner 重连提示，自动重试 3 次 |
| 工作目录不可访问 | 显示错误图标，路径不变，发送消息时提示 |
| 文件内容加载失败 | 弹窗显示 "无法加载文件" 消息 |
| 创建任务时 session 创建失败 | 回滚 taskMeta 记录，显示错误提示 |

## Test Strategy

### 单元测试

1. `taskMetaStore.setSessionId` 正确更新 task 的 sessionId
2. `projectStore.setWorkspace` 更新路径并触发 loadFileTree
3. 任务选择后 sessionStore.switchSession 被调用

### 集成测试

1. 创建任务流程：选择目录 → 创建 taskMeta → 创建 session → 绑定 sessionId
2. 切换任务流程：选择任务 → switchSession → 加载消息 + 加载文件树
3. WebSocket 绑定：发送消息 → WS 建立 → 事件路由到正确会话

### 组件测试

1. TaskList 渲染和选择事件
2. WorkspacePicker 模态框打开/关闭/确认
3. FilePreviewModal 文件内容展示

## References

[^1]: 当前 V2 实现 - `ai-coding-tool-ts/packages/web/src/AppV2.vue`
[^2]: TaskMeta store - `ai-coding-tool-ts/packages/web/src/stores/taskMeta.ts`
[^3]: Session store - `ai-coding-tool-ts/packages/web/src/stores/session.ts`
[^4]: Project store - `ai-coding-tool-ts/packages/web/src/stores/project.ts`
[^5]: TaskPanel 组件 - `ai-coding-tool-ts/packages/web/src/components/TaskPanel.vue`

# UI 优化设计方案 -- 技术设计规格

## 设计来源

基于两张参考设计图（AI 工作台 / WorkBuddy）的 UI 模式分析，结合项目当前 Catppuccin Mocha 暗色主题，进行定向优化。

## 已确认决策

| # | 决策点 | 选择 |
|---|--------|------|
| 1 | 输入形式 | 中心大卡片替代底部条，支持 Markdown |
| 2 | 任务管理 | 左侧侧边栏改为任务驱动导航（分组/菜单/切换器） |
| 3 | 首页/欢迎页 | 无活跃任务时显示引导页（Logo + 模式切换 + 快捷入口） |
| 4 | 配色升级 | Catppuccin 暗色底 + 绿色强调（`#a6e3a1`）替代蓝色 `#89b4fa` |
| 5 | 消息气泡 | 紧凑右对齐用户消息 + 工具调用折叠卡片 |
| 6 | 右侧面板 | 保留文件预览，新增活动通知 |
| 7 | 布局 | 三栏保持（左 260px / 中自适应 / 右 320px），全部可拖拽收起 |

---

## 一、布局架构对比

### 当前布局

```
┌─────────┬──────────────────────┬──────────┐
│ 侧边栏   │      主工作区         │  右侧面板  │
│ 200-260 │                      │ 200-320   │
│         │ ┌──────────────────┐ │           │
│ 文件树   │ │  StatusBar       │ │ 任务/预览  │
│         │ ├──────────────────┤ │  Tab      │
│ 会话列表 │ │  ChatPanel       │ │           │
│         │ │  + CodeEditor    │ │           │
│         │ ├──────────────────┤ │           │
│         │ │  textarea + 发送  │ │           │
│         │ └──────────────────┘ │           │
└─────────┴──────────────────────┴──────────┘
```

### 目标布局

```
┌──────────┬──────────────────────────┬───────────┐
│ 侧边栏    │      主工作区             │  右侧面板   │
│ 200-260  │                          │ 200-320    │
│          │  ┌────────────────────┐  │            │
│ 产品Logo  │  │  [首页/欢迎引导]    │  │  文件预览   │
│ [新任务]  │  │                    │  │            │
│          │  │  模式切换 pills     │  │  活动通知   │
│ 工作目录  │  │                    │  │            │
│          │  │  快捷入口 chips     │  │            │
│ [任务]   │  │                    │  │            │
│  [会话]  │  │  ┌──────────────┐  │  │            │
│          │  │  │ 任务输入卡片   │  │  │            │
│ 草稿     │  │  │ (Markdown)   │  │  │            │
│ 进行中   │  │  │              │  │  │            │
│ 已完成   │  │  │ [工][模][发] │  │  │            │
│          │  │  └──────────────┘  │  │            │
│ [文件树]  │  │                    │  │            │
│  (折叠)  │  │  消息/执行结果区域   │  │            │
│          │  │  (对话气泡 +       │  │            │
│          │  │   工具调用卡片)     │  │            │
└──────────┴──────────────────────────┴───────────┘
```

---

## 二、组件规格

### 2.1 首页欢迎页 (`WelcomeHero.vue`)

**触发条件：** `chatStore.messages.length === 0`

```vue
<template>
  <div class="welcome-hero">
    <div class="welcome-logo">
      <!-- 吉祥物 Logo / 图标 -->
      <div class="logo-icon">🦊</div>
    </div>
    <h1 class="welcome-title">任务驱动，搞定一切</h1>
    <p class="welcome-subtitle">本地运行 · 自主规划 · 安全可控的 AI 工作搭子</p>

    <!-- 模式切换 -->
    <div class="mode-switcher">
      <button
        v-for="m in modes"
        :key="m.id"
        :class="{ active: currentMode === m.id }"
        @click="currentMode = m.id"
      >{{ m.label }}</button>
    </div>

    <!-- 快捷入口 -->
    <div class="quick-actions">
      <button v-for="a in quickActions" :key="a.id" @click="a.action">
        <component :is="a.icon" />
        <span>{{ a.label }}</span>
      </button>
    </div>
  </div>
</template>
```

**视觉规范：**
- 标题：28px, `font-weight: 700`, `var(--text-primary)`
- 副标题：14px, `var(--text-muted)`
- 模式切换器：pill 分段控件，选中项 `var(--accent)` 底 + `var(--bg-primary)` 字
- 快捷入口：`border-radius: 20px`, `var(--bg-input)` 底
- 整体垂直居中，上留白 120px

### 2.2 任务输入卡片 (`TaskInputCard.vue`)

**替代当前底部 `.input-area`，从 ChatPanel 中抽出为独立组件。**

```vue
<template>
  <div class="task-card" :class="{ focused: isFocused }">
    <!-- 编辑区：Markdown textarea -->
    <div class="card-editor">
      <textarea
        ref="editorRef"
        v-model="content"
        class="card-textarea"
        placeholder="今天帮你做些什么？ @引用文件，/调用技能"
        @focus="isFocused = true"
        @blur="isFocused = false"
        @keydown="handleKeydown"
      />
    </div>

    <!-- 底部工具栏 -->
    <div class="card-toolbar">
      <div class="toolbar-left">
        <button class="toolbar-btn" title="添加附件">
          <PlusIcon />
        </button>
        <button class="toolbar-btn" title="引用文件">
          <AtIcon />
        </button>
        <button class="toolbar-btn" title="调用技能">
          <SlashIcon />
        </button>
      </div>
      <div class="toolbar-right">
        <!-- 模型选择器 -->
        <select v-model="selectedModel" class="model-select">
          <option v-for="m in models" :key="m.id" :value="m.id">
            {{ m.name }}
          </option>
        </select>
        <!-- 工作目录选择器 -->
        <button class="workspace-btn" @click="openWorkspacePicker">
          <FolderIcon />
          <span>{{ workspacePath || '选择工作目录' }}</span>
        </button>
        <!-- 发送按钮 -->
        <button
          class="send-btn"
          :class="{ hasContent: content.trim() }"
          :disabled="!content.trim() && !agentRunning"
          @click="send"
        >
          {{ agentRunning ? '■' : '↑' }}
        </button>
      </div>
    </div>
  </div>
</template>
```

**CSS 规范：**

```css
.task-card {
  background: var(--bg-card, #282a3f);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 24px 24px 12px;
  margin: 24px auto;
  max-width: 720px;
  transition: border-color 0.25s, box-shadow 0.25s;
}

.task-card.focused {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(166, 227, 161, 0.25);
}

.card-textarea {
  width: 100%;
  min-height: 80px;
  max-height: 400px;
  background: transparent;
  border: none;
  outline: none;
  resize: none;
  color: var(--text-primary);
  font-size: 15px;
  line-height: 1.7;
  font-family: var(--font-sans);
}

.card-textarea::placeholder {
  color: var(--text-muted);
}

.card-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  margin-top: 8px;
}

.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 4px;
}

.toolbar-btn {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, color 0.15s;
}

.toolbar-btn:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}

.model-select {
  background: var(--bg-input);
  color: var(--text-secondary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 5px 28px 5px 10px;
  font-size: 12px;
  cursor: pointer;
  appearance: none;
  background-image: url("data:image/svg+xml,..."); /* chevron */
  background-position: right 8px center;
  background-repeat: no-repeat;
}

.send-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: #292c3a;
  color: var(--text-muted);
  font-size: 16px;
  cursor: pointer;
  transition: background 0.2s, color 0.2s, transform 0.15s;
  display: flex;
  align-items: center;
  justify-content: center;
}

.send-btn.hasContent {
  background: var(--accent);
  color: var(--bg-primary);
}

.send-btn:hover:not(:disabled) {
  transform: scale(1.05);
}
```

### 2.3 侧边栏重构 (`Sidebar.vue`)

**新增文件，当前逻辑在 `App.vue` 中。**

```
Sidebar
├── SidebarHeader      (Logo + 产品名 + 新任务按钮)
├── WorkspaceIndicator (当前工作目录路径)
├── SegmentSwitcher    (任务 / 会话 切换)
├── TaskList           (草稿 / 进行中 / 已完成 分组)
│   └── TaskItem       (重命名/置顶/分组/导出/归档 菜单)
├── FileTree           (折叠式，默认收起)
└── SessionList        (会话历史，切换到"会话"Tab时显示)
```

**任务项右键菜单：**

```typescript
interface TaskContextAction {
  id: string;
  label: string;
  icon: string;
  danger?: boolean;
  children?: TaskContextAction[]; // 分组子菜单
}

const taskActions: TaskContextAction[] = [
  { id: 'rename', label: '重命名', icon: 'edit' },
  { id: 'pin', label: '置顶', icon: 'pin' },
  { id: 'group', label: '分组', icon: 'folder', children: [
    { id: 'group-new', label: '新建分组', icon: 'plus' },
  ] },
  { id: 'export', label: '导出对话记录', icon: 'download' },
  { id: 'archive', label: '归档', icon: 'archive', danger: true },
];
```

### 2.4 消息气泡优化 (`MessageBubble.vue`)

**改动范围：样式重构，增加工具调用折叠卡片。**

```vue
<template>
  <div class="message-row" :class="msg.role">
    <!-- 用户消息：右对齐气泡 -->
    <div v-if="msg.role === 'user'" class="user-bubble">
      <div class="bubble-content">{{ msg.content }}</div>
      <span class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
    </div>

    <!-- AI 消息：左对齐，Markdown 渲染 -->
    <div v-else class="assistant-block">
      <div class="ai-label">AI</div>
      <div class="markdown-body" v-html="renderMarkdown(msg.content)" />

      <!-- 工具调用折叠卡片 -->
      <div v-if="msg.toolCalls?.length" class="tool-calls-section">
        <details v-for="tc in msg.toolCalls" :key="tc.id" class="tool-card">
          <summary class="tool-summary">
            <span class="tool-status" :class="tc.status">
              <template v-if="tc.status === 'done'">✓</template>
              <template v-else-if="tc.status === 'running'">◌</template>
              <template v-else-if="tc.status === 'error'">✗</template>
            </span>
            <span class="tool-name">{{ tc.function.name }}</span>
            <span class="tool-summary-line">
              {{ getToolSummary(tc) }}
            </span>
          </summary>
          <pre class="tool-detail"><code>{{ formatToolResult(tc) }}</code></pre>
        </details>
      </div>

      <span class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
    </div>
  </div>
</template>
```

**视觉规范：**

```css
/* 用户气泡 */
.user-bubble {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
  max-width: 70%;
  margin-left: auto;
}

.user-bubble .bubble-content {
  background: var(--bg-input);
  color: var(--text-primary);
  border-radius: 16px 16px 4px 16px;
  padding: 10px 16px;
  font-size: 14px;
  line-height: 1.5;
}

/* AI 区块：无背景底 */
.assistant-block {
  max-width: 85%;
}

.assistant-block .markdown-body {
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.7;
}

/* 工具调用卡片 */
.tool-card {
  margin: 8px 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}

.tool-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--bg-input);
  cursor: pointer;
  font-size: 13px;
  color: var(--text-secondary);
}

.tool-summary::-webkit-details-marker {
  display: none;
}

.tool-status {
  font-size: 12px;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  flex-shrink: 0;
}

.tool-status.done { color: var(--success); background: rgba(166, 227, 161, 0.15); }
.tool-status.running { color: var(--warning); background: rgba(249, 226, 175, 0.15); animation: pulse 1.5s infinite; }
.tool-status.error { color: var(--danger); background: rgba(243, 139, 168, 0.15); }

.tool-detail {
  padding: 12px;
  background: var(--bg-primary);
  font-size: 12px;
  line-height: 1.5;
  max-height: 200px;
  overflow: auto;
  margin: 0;
  border-top: 1px solid var(--border);
}

.tool-detail code {
  color: var(--text-secondary);
  font-family: var(--font-mono);
}

.bubble-time {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
  display: block;
}
```

### 2.5 右侧面板优化 (`RightPanel.vue`)

**在当前 `App.vue` 中内嵌 right-panel，修改为独立组件。**

```
RightPanel
├── RightPanelHeader  (Tab: 预览 / 通知)
├── FilePreviewPanel  (当前已有，preview tab 内容)
└── ActivityFeed      (通知 tab，活动通知列表)
```

```typescript
// 活动通知项
interface ActivityItem {
  id: string;
  type: 'info' | 'success' | 'warning';
  title: string;
  description: string;
  action?: { label: string; url: string };
  timestamp: number;
  dismissed?: boolean;
}
```

---

## 三、视觉系统升级

### 3.1 CSS 变量变更

在 `main.css` 的 `:root` 中调整：

| 变量 | 当前值 | 新值 | 说明 |
|------|--------|------|------|
| `--accent` | `#89b4fa` | `#a6e3a1` | 蓝色 → 绿色（安全可控） |
| `--accent-hover` | `#74c7ec` | `#94e2a0` | 同步绿色系 hover |
| `--bg-card` | 无 | `#282a3f` | 新增卡片背景 |
| `--shadow-card` | 无 | `0 2px 12px rgba(0,0,0,0.3)` | 新增卡片阴影 |
| `--shadow-glow` | 无 | `0 0 0 2px rgba(166,227,161,0.25)` | 聚焦光晕 |
| `--radius-lg` | 无 | `16px` | 大卡片圆角 |
| `--radius-pill` | 无 | `20px` | 胶囊圆角 |
| `--border` | `#45475a` | `#3a3d54` | 稍柔和 |

### 3.2 字体规范

| 用途 | 字号 | 字重 | 行高 |
|------|------|------|------|
| 欢迎标题 | 28px | 700 | 1.3 |
| 欢迎副标题 | 14px | 400 | 1.5 |
| 输入卡片文字 | 15px | 400 | 1.7 |
| 消息气泡 | 14px | 400 | 1.5 |
| 工具栏文字 | 12px | 400 | 1.0 |
| 时间戳 | 11px | 400 | 1.0 |
| 侧边栏项 | 13px | 400 | 1.4 |
| 分组标题 | 11px | 600 | 1.0 |

### 3.3 间距系统

```
--space-xs:  4px    (工具栏按钮间距)
--space-sm:  8px    (消息气泡内边距)
--space-md:  12px   (工具栏内边距)
--space-lg:  16px   (卡片内边距)
--space-xl:  24px   (卡片外层 padding, 区域间距)
--space-2xl: 32px   (大区块间距)
```

---

## 四、交互状态机

### 4.1 输入卡片状态

```
        ┌────────────────┐
        │   idle（空闲）   │ ← border: 1px solid var(--border)
        └───────┬────────┘
          focus │ blur
        ┌───────▼────────┐
        │ focused（聚焦）  │ ← border: var(--accent) + glow
        └───────┬────────┘
         submit │
        ┌───────▼────────┐
        │ running（执行） │ ← 发送按钮变 ■，卡片只读
        └───────┬────────┘
         done   │
        ┌───────▼────────┐
        │  idle (清空)   │
        └────────────────┘
```

### 4.2 侧边栏任务项状态

```
hover:     bg → rgba(205, 214, 244, 0.04)
selected:  bg → rgba(205, 214, 244, 0.08)
menu:      right-click/... → context menu (absolute positioned near item)
drag:      mousedown + move → reorder in list
```

### 4.3 消息气泡交互

```
工具调用卡片:
  default:  折叠 (details closed)
  click:    展开，显示完整 tool result
  running:  脉冲动画 pulse 1.5s

消息滚动:
  new msg:  自动 scrollToBottom (smooth)
  user scroll up: 暂停自动滚动，显示"回到底部"按钮
```

---

## 五、组件树变更

### 当前

```
App.vue
├── FileTree
├── SessionList
├── ChatPanel
│   ├── MessageBubble (×N)
│   ├── ActiveToolsArea
│   ├── InputArea (textarea + send)
│   └── ConfirmDialog
├── CodeEditor
├── TaskPanel (右侧)
├── FilePreviewPanel (右侧)
├── SettingsPanel
└── StatusBar
```

### 目标

```
App.vue
├── Sidebar.vue                    [新增]
│   ├── SidebarHeader              [新增] Logo + 新任务
│   ├── WorkspaceIndicator         [新增] 工作目录
│   ├── SegmentSwitcher            [新增] 任务/会话 Tabs
│   ├── TaskList                   [新增] 分组任务列表
│   │   └── TaskItem               [新增] 右键菜单
│   ├── FileTree                   [移动] 折叠式
│   └── SessionList                [移动]
│
├── MainArea.vue                   [新增]
│   ├── StatusBar
│   ├── WelcomeHero                [新增] 首页（无消息时）
│   ├── ChatPanel                  [重构]
│   │   ├── MessageBubble (×N)     [重构]
│   │   └── ConfirmDialog
│   ├── TaskInputCard              [新增] 中心卡片
│   ├── CodeEditor
│   └── AutoScrollButton           [新增] 回到底部
│
├── RightPanel.vue                 [新增]
│   ├── RightPanelHeader           [新增] 预览/通知 Tab
│   ├── FilePreviewPanel           [移动]
│   └── ActivityFeed               [新增]
│
└── SettingsPanel
```

---

## 六、Pinia Store 变更

### taskStore（新增）

```typescript
interface TaskItem {
  id: string;
  name: string;
  status: 'draft' | 'active' | 'completed' | 'archived';
  groupId?: string;
  pinned: boolean;
  sessionId: string;
  createdAt: number;
  updatedAt: number;
}

// actions
createTask(name: string): TaskItem;
renameTask(id: string, name: string): void;
pinTask(id: string): void;
groupTask(id: string, groupId: string): void;
archiveTask(id: string): void;
exportTask(id: string): string; // 导出对话为 markdown
```

### uiStore 扩展

```typescript
// 新增字段
welcomeVisible: boolean;       // 是否显示首页
sidePanelTab: 'tasks' | 'sessions';
rightPanelTab: 'preview' | 'activities';
inputCardFocused: boolean;
```

---

## 七、实施计划

### Phase 1: 视觉基础 (P0)

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/styles/main.css` | 修改 | 更新 accent 变量为绿色，新增 --bg-card, --shadow-*, --radius-lg/pill |
| `src/App.vue` | 重构 | 移除侧边栏和右侧面板内联代码，改为引用新组件 |

### Phase 2: 输入卡片 (P0)

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/components/TaskInputCard.vue` | **新增** | 中心输入卡片（Markdown textarea + 工具栏 + 发送） |
| `src/components/ChatPanel.vue` | 修改 | 移除底部 input-area，引用 TaskInputCard |

### Phase 3: 消息气泡 (P0)

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/components/MessageBubble.vue` | 重构 | 用户气泡右对齐 + 工具调用折叠卡片 + 时间戳 |
| `src/components/ToolCallCard.vue` | 新增/修改 | 折叠式 tool details |

### Phase 4: 侧边栏 (P1)

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/components/Sidebar.vue` | **新增** | 侧边栏容器 |
| `src/components/SidebarHeader.vue` | **新增** | Logo + 新任务按钮 |
| `src/components/SegmentSwitcher.vue` | **新增** | 任务/会话 胶囊切换器 |
| `src/components/TaskList.vue` | **新增** | 分组任务列表 |
| `src/components/TaskItem.vue` | **新增** | 任务项 + 右键菜单 |
| `src/components/ContextMenu.vue` | **新增** | 通用浮层菜单组件 |
| `src/stores/task.ts` | **新增** | 任务管理 store |

### Phase 5: 首页 (P1)

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/components/WelcomeHero.vue` | **新增** | 首页欢迎引导 |
| `src/components/ModeSwitcher.vue` | **新增** | 模式切换胶囊 |

### Phase 6: 右侧面板 (P1)

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/components/RightPanel.vue` | **新增** | 右侧面板容器 |
| `src/components/RightPanelHeader.vue` | **新增** | 预览/通知 Tab |
| `src/components/ActivityFeed.vue` | **新增** | 活动通知列表 |

### Phase 7: 模型 & 工作目录选择器 (P2)

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/components/ModelSelector.vue` | **新增** | 模型下拉选择器 |
| `src/components/WorkspacePicker.vue` | **新增** | 工作目录选择弹窗 |

---

## 八、不变更的部分

以下代码/功能保持不变，只做样式调整：

| 模块 | 说明 |
|------|------|
| `useAgent.ts` | WebSocket 连接、消息收发逻辑不动 |
| `agent-loop.ts` | 后端 Agent 循环逻辑不动 |
| `context-composer.ts` | 上下文装配逻辑不动 |
| `session-manager.ts` | 会话持久化逻辑不动 |
| `CodeEditor.vue` | 代码编辑器组件不动 |
| `SettingsPanel.vue` | 设置面板不动 |
| `project.ts`, `session.ts` routes | 后端路由不动 |
| Panel resize/collapse 逻辑 | 拖拽和收起展开逻辑保留 |
| localStorage 持久化 | 面板宽度和折叠状态持久化保留 |

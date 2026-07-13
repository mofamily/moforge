# Agent UX 增强 — 设计方案

> **✅ 已归档（2026-07-13）**：本文档三项增强经核查均已实现 —— ① Agent 执行反馈条 `AgentStatusBar.vue`；② 图片上传 `chat.ts` 的 `selectedImages` + vision content 透传；③ 暗/亮主题 `settings.ts` 的 `applyTheme()`/`toggleTheme()` + `data-theme`。故归档，后续如需改动请新开设计文档。

Date: 2026-07-01

---

## 一、Agent 执行反馈条

### 现状

运行时仅靠发送按钮变红色方块 + 输入框禁用 + "正在生成..." 文字提示。用户无法感知 Agent 当前在做什么、已经耗时多久。

### 参考设计

根据参考截图：
- 左侧：橙色旋转菊花图标 + "任务正在执行，耗时 14.7 秒"
- 右侧：红色胶囊按钮 "取消"
- 整体：浅灰描边圆角卡片，低干扰状态条

### 目标 UI

```
┌───────────────────────────────────────────────────┐
│ ⟳ 任务正在执行，耗时 14.7 秒               [取消] │
└───────────────────────────────────────────────────┘
```

放置在 `input-area` 上方（原 `active-tools-area` 的位置），合并工具状态和运行进度。

### 组件设计

#### AgentStatusBar 组件（新建）

```typescript
// components/AgentStatusBar.vue
props: {
  isRunning: boolean;          // 是否正在运行
  elapsed: number;             // 已耗时（秒）
  activeToolName: string;      // 当前正在执行的工具名
  activeToolStatus: string;    // awaiting_approval | running | success | error
}
emits: ['cancel']
```

**三种状态：**

| 状态 | 图示 |
|------|------|
| **空闲** | 隐藏不显示 |
| **运行中** | `⟳` 橙色旋转 + "任务正在执行，耗时 X.X 秒" + 红色 [取消] |
| **等待审批** | `!` 黄色 + "等待确认：{toolName}" + 红色 [取消] |

**耗时计算：**
- `useAgent.ts` 中在 `sendMessage()` 开始时记录 `startTime = Date.now()`
- 通过 `setInterval` 每秒更新 `elapsed` 传递给组件
- `cancelRequest` / `done` / `error` 时清除定时器

### 变更文件

| # | 文件 | 变更 |
|---|------|------|
| 1 | `components/AgentStatusBar.vue` | **新建** — 运行状态条 |
| 2 | `composables/useAgent.ts` | 新增 `elapsed` 计时逻辑 + 暴露 `cancelRequest` |
| 3 | `components/ChatPanel.vue` | 替换 `active-tools-area` + `streaming-indicator` 为 `AgentStatusBar` |

---

## 二、图片上传

### 方案选型

采用**本地文件引用**方式，不上传到 OSS：

- 用户选择图片 → 读取为 base64 data URL → 存入 `chatStore` 当前消息的 `images[]`
- 发送时作为 `content: [{ type: "text", text: "..." }, { type: "image_url", image_url: { url: "data:image/png;base64,..." } }]` 发送
- 支持**剪贴板粘贴**和**文件选择**两种方式

### 目标 UI

```
┌─────────────────────────────────────────────────────┐
│ ┌────┐ ┌────┐                                       │
│ │图片│ │图片│  ← 已选图片缩略图（可删除）             │
│ └────┘ └────┘                                       │
│ [📎]  ________________________________________  [→] │
│      ↑ textarea                          ↑ send     │
└─────────────────────────────────────────────────────┘
```

### 数据模型

```typescript
// types.ts 扩展
export interface ChatInputImage {
  id: string;
  dataUrl: string;      // base64
  fileName: string;
  fileSize: number;
}

// chat.ts store 扩展
selectedImages: ChatInputImage[];
```

### 交互流程

1. 用户点击 📎 按钮或 Ctrl+V 粘贴图片
2. 图片缩略图出现在 textarea 上方
3. 支持点击 X 删除单张图片
4. 发送时将图片转为 OpenAI vision format

### 发送格式

```typescript
// useAgent.ts sendMessage() 中
const visionContent: any[] = [];
if (selectedImages.length > 0) {
  visionContent.push(...selectedImages.map(img => ({
    type: "image_url",
    image_url: { url: img.dataUrl }
  })));
}
visionContent.push({ type: "text", text: content });
// 以 visionContent 作为 message content 发送
```

### 后端适配

- `agent-loop.ts` 接收消息时支持数组格式的 content
- 当前 `this.messages.push({ role: 'user', content: userMessage })` — `userMessage` 需支持 `string | VisionContent[]`
- `agent-service.ts` 的 `POST /api/chat/send` body 中的 `message` 字段需支持两种格式

### 变更文件

| # | 文件 | 变更 |
|---|------|------|
| 4 | `stores/chat.ts` | 新增 `selectedImages` 状态 |
| 5 | `types.ts` | 新增 `ChatInputImage` 接口 |
| 6 | `components/ChatPanel.vue` | 新增图片附件区域 + 📎 按钮 |
| 7 | `composables/useAgent.ts` | `sendMessage` 支持 vision format |
| 8 | `agent/agent-loop.ts` | `run()` 的 `userMessage` 支持 `VisionContent[]` |
| 9 | `server/services/agent-service.ts` | 透传 vision content |
| 10 | `components/MessageBubble.vue` | 用户消息气泡中渲染已发送的图片缩略图 |

---

## 三、暗色/亮色主题切换

### 现状

- `stores/settings.ts` 中已有 `theme: "dark" | "light"` 字段，默认 `"dark"`
- CSS 变量在 `main.css` 中仅定义了一套硬编码的深色调
- 没有主题切换按钮，没有 `[data-theme]` 选择器
- 两个重复的 `main.css` 文件（`styles/` 和 `components/styles/`）

### 设计方案

采用 CSS 变量 + `data-theme` 属性的经典方案：

```css
/* main.css */
:root, [data-theme="dark"] {
  --bg-primary: #1e1e2e;
  --bg-secondary: #181825;
  /* ... 现有暗色变量保持不变 ... */
}

[data-theme="light"] {
  --bg-primary: #ffffff;
  --bg-secondary: #f4f4f5;
  --bg-tertiary: #e4e4e7;
  --bg-input: #f4f4f5;
  --text-primary: #18181b;
  --text-secondary: #3f3f46;
  --text-muted: #71717a;
  --accent: #3b82f6;
  --accent-hover: #2563eb;
  --success: #16a34a;
  --warning: #d97706;
  --danger: #dc2626;
  --border: #d4d4d8;
  --shadow: rgba(0,0,0,0.06);
}
```

### 主题切换入口

在 Sidebar header 或 StatusBar 中添加一个日月图标切换按钮：

```
┌──────────────────┐
│ AI 编程助手  ☀   │  ← sidebar-header 右侧
│ v0.1.0           │
└──────────────────┘
```

### 持久化

- `settingsStore.theme` 在 `localStorage` 中持久化（组件挂载时读取）
- 同时写入 `document.documentElement.dataset.theme`
- 首次访问时检测 `prefers-color-scheme` 媒体查询作为默认值

### 清理

- 删除冗余的 `src/styles/main.css`（仅保留 `src/components/styles/main.css`）

### 变更文件

| # | 文件 | 变更 |
|---|------|------|
| 11 | `components/styles/main.css` | 新增 `[data-theme="light"]` 变量块 |
| 12 | `stores/settings.ts` | 新增 `applyTheme()` 方法 + localStorage 持久化 |
| 13 | `App.vue` | 挂载时调用 `applyTheme()` |
| 14 | `components/StatusBar.vue` | 新增主题切换按钮（日月图标） |
| — | `src/styles/main.css` | **删除**（冗余文件） |

---

## 四、执行计划

| 优先级 | 功能 | 原因 |
|:---:|------|------|
| P1 | Agent 执行反馈条 | 用户需要感知 Agent 状态和耗时 |
| P2 | 主题切换 | 简单改动，用户体验提升明显 |
| P3 | 图片上传 | 涉及前后端数据模型变更，工作量大 |

### 估算

| 功能 | 文件数 | 预估工时 |
|------|:------:|:-------:|
| Agent 执行反馈条 | 3 | 1h |
| 图片上传 | 7 | 3h |
| 主题切换 | 3 | 0.5h |

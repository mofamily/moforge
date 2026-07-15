# 任务步骤展示与历史回放修正

Feature Name: task-step-history-replay-fix
Updated: 2026-07-12

## Description

本设计文档用于修正 Web 端当前“步骤展示不完整、历史回放失真、步骤与工具调用关联错误、聊天区与任务面板职责混杂”的问题。文档基于既有设计链路与历史开发记录统一落地，重点覆盖以下目标：
1. 聊天区恢复为执行细节主视图。
2. 任务面板收敛为计划进度视图。
3. 实时执行态与历史回放态使用同构数据模型。
4. 服务端补齐 SessionManager 持久化接线。
5. 步骤、文本流、工具调用通过稳定主键建立可回放关系。
6. 步骤块按“开始执行时刻”逐步进入聊天区，总结消息独立落在步骤块之后。

## References

- `/design/task-step-execution/design.md`
- `/design/v2-layout-redesign/requirements.md`
- `/design/v2-layout-redesign/design.md`
- `/design/web-workspace-task-preview-fix/design.md`
- `/dev/记录/2026-07-02-task-step-execution.md`
- `/dev/进度/开发进度_20260706.md`
- `/dev/问题排查/2026-06-30-数据持久化设计.md`
- `/dev/问题排查/2026-07-01-工作空间与文件预览设计.md`

## 已整理的历史问题

### 来自此前对话的直接问题

1. 用户消息在部分情况下不可见。
2. 聊天区节点缺少展开结构，只剩完成态标签。
3. 步骤和工具调用的归属关系错误。
4. 当前展示结果与既有设计主线不一致。
5. 历史回放把当前运行态结构错误套到旧消息上。
6. 切换会话后旧任务仍影响当前界面。
7. 步骤块在任务计划生成后一次性全部落在聊天区尾部。
8. 首个步骤的明细文本会泄漏到助手总结消息中。
9. 最终总结会被归入最后一个步骤块，无法独立阅读。

### 归并后的五类根因

1. 展示模型混乱：聊天消息、步骤块、工具结果三套结构耦合。
2. 事件归属不稳定：前端缺少基于 `stepId` + `toolCallId` 的稳定映射。
3. 回放模型缺失：实时态和历史态没有共享同一渲染模型。
4. 服务端接线不完整：SessionManager 基础设施已具备，Web 端未完整接入。
5. 上下文隔离不足：会话切换、WS 复用、缓存复用导致串线。
6. 消息边界不清晰：步骤正文和最终总结共用同一助手消息缓冲，缺少结构分隔符。
7. 反馈层级未收敛：单步骤完成摘要与最终汇总同时复述，导致用户看到重复回复。

## Architecture

```mermaid
graph TD
    A["AgentEvent 实时事件"] --> B["useAgent 事件适配层"]
    H["SessionManager 历史数据"] --> C["HistoryAssembler 回放组装层"]
    B --> D["ExecutionTimelineStore 时间线模型"]
    C --> D
    D --> E["ChatPanel 聊天区"]
    D --> F["MessageBubble 步骤执行块"]
    G["taskStore 计划概要"] --> I["TaskPanel 任务面板"]
```

### 架构原则

1. 聊天区显示执行正文和工具明细。
2. 任务面板显示计划概要和进度。
3. 实时事件和历史数据先汇聚到统一时间线模型，再进入 UI。
4. UI 组件只消费结构化结果，不自行推断步骤归属。

## Components and Interfaces

### 1. ExecutionTimelineStore

职责：作为聊天区唯一数据源，统一承载实时执行与历史回放。

```typescript
interface TimelineMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

interface TimelineToolCall {
  toolCallId: string;
  stepId: string;
  toolName: string;
  status: 'running' | 'success' | 'error';
  inputText?: string;
  outputText?: string;
  startedAt?: string;
  completedAt?: string;
}

interface TimelineStepBlock {
  id: string;
  planId: string;
  stepId: string;
  stepIndex: number;
  title: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'paused';
  streamedText: string;
  finalSummary?: string;
  toolCalls: TimelineToolCall[];
  expanded: boolean;
}

interface ExecutionTimelineState {
  sessionId: string;
  items: Array<TimelineMessage | TimelineStepBlock>;
}
```

关键约束：
- `items` 中的顺序代表最终渲染顺序。
- `TimelineStepBlock` 在步骤创建后保持主键稳定。
- `toolCalls` 只通过 `toolCallId` 增量更新。
- 步骤块在计划创建时允许先注册为隐藏项，进入 `running`、`completed`、`failed` 等执行态后再显示。
- 最终总结必须作为独立消息项插入到最后一个步骤块之后。

### 2. useAgent 事件适配层

职责：消费 WebSocket 实时事件，并转换为时间线增量操作。

事件到状态的映射：
- `text`：根据结构边界写入计划概要消息、步骤正文或最终总结消息
- `task_plan`：初始化计划概要与隐藏步骤骨架
- `task_step`：显式激活目标步骤块并更新状态与结果摘要
- `tool_start`：在目标步骤下创建工具调用
- `tool_end`：补齐工具调用结果与状态
- `task_done`：结束当前计划运行态

新增约束：
- 单步骤执行期间产生的自然语言文本默认视为步骤块正文。
- 单步骤完成事件只更新步骤状态与必要摘要，不再额外生成普通助手消息。
- 最终普通助手消息只保留计划概要和任务级统一汇总两类。
- 若步骤回复包含“创建文件、修改文件、写入内容”等口头执行表述且未产生工具调用，执行引擎必须在当前步骤内追加纠偏提示并重试，直到产生真实工具调用或明确失败。

### 3. HistoryAssembler 回放组装层

职责：把消息表、计划表、步骤表、工具调用表组装为与实时态一致的 `ExecutionTimelineState`。

组装顺序：
1. 读取消息时间线。
2. 识别计划概要、步骤边界和最终总结边界。
3. 读取计划及步骤元数据。
4. 读取工具调用明细。
5. 按 `stepId` 将工具调用并入步骤块。
6. 产出与实时态同构的 `items` 数组。

补充规则：
- 历史回放时，单步骤完成摘要优先落在步骤块内部。
- 任务级统一汇总只生成一条独立消息，并固定出现在最后一个已显示步骤块之后。

### 4. ChatPanel

职责：按时间线顺序渲染聊天消息和步骤执行块。

渲染规则：
- `TimelineMessage` 渲染普通消息气泡。
- `TimelineStepBlock` 只在进入执行态后渲染为可展开的步骤块。
- 初始计划列表和最终总结保持普通消息形态。
- 聊天区不主动读取 `taskStore.steps` 进行结构推断。

### 5. TaskPanel

职责：显示计划级监控摘要。

保留字段：
- 当前计划标题
- 总步骤数 / 完成数
- 当前运行步骤
- 每步状态
- 暂停原因

移除字段：
- 步骤正文
- 工具调用输出
- 聊天区已经承载的执行细节

### 6. 工作目录上下文同步

职责：保证左侧工作空间选择、项目文件根目录、会话元数据 `projectPath` 与 Agent 执行根路径保持一致。

同步规则：
- 用户在目录输入框确认新路径后，前端统一调用 `projectStore.setWorkspace(...)`。
- 服务端 `project/init` 在更新运行时 `workspaceMap` 的同时，必须同步持久化当前会话的 `projectPath`。
- 会话切换时优先以会话元数据中的 `projectPath` 重建 `workspaceMap` 与前端 `rootPath`。
- Agent 发起执行时使用当前会话最新 `projectPath`，避免复用旧会话或旧目录残留值。

## Data Models

### 服务端持久化组装输入

```typescript
interface PersistedSessionPayload {
  messages: StoredMessage[];
  plans: PersistedPlan[];
  steps: PersistedStep[];
  toolCalls: PersistedToolCall[];
}
```

### 前端统一回放模型

```typescript
interface TimelineHydrationPayload {
  sessionId: string;
  timeline: ExecutionTimelineState;
  taskSummary: {
    activePlanId?: string;
    totalSteps: number;
    completedSteps: number;
  };
}
```

### 关键主键策略

| 实体 | 主键 | 用途 |
|---|---|---|
| 会话消息 | `message.id` | 还原用户/助手消息顺序 |
| 计划 | `plan.id` | 绑定整次任务拆解 |
| 步骤块 | `step.id` | 实时与回放统一归属 |
| 工具调用 | `tool_call.id` 或 `toolCallId` | 增量更新工具状态 |

## Correctness Properties

1. 同一 `stepId` 在任何时刻只对应一个步骤执行块。
2. 同一 `toolCallId` 在任何时刻只对应一个工具调用条目。
3. 聊天区中的用户消息顺序与持久化顺序一致。
4. 历史回放加载后，步骤块数量与持久化步骤数量一致。
5. TaskPanel 中的步骤数量与聊天区步骤块数量来自同一计划源。
6. 会话切换后，新事件只写入当前会话的时间线状态。
7. 单个步骤的完成结果在聊天区只保留一份主展示，主展示位置为该步骤执行块。
8. 成功任务的最终汇总消息在聊天区中只出现一次。

## Error Handling

### 1. 工具调用缺失主键

处理策略：
- 服务端生成稳定 `toolCallId`。
- 回放时若发现缺失，归入“未归档执行块”并输出诊断日志。

### 2. 步骤状态已完成但正文为空

处理策略：
- 允许显示空正文完成态。
- 若存在 `result_summary`，使用摘要补齐展示。

### 3. 历史数据缺少步骤记录

处理策略：
- 聊天区仅回放普通消息。
- TaskPanel 显示该计划数据不完整状态。

### 5. 任务级总结缺失或与步骤内容重复

处理策略：
- 服务端显式区分步骤级文本与任务级总结文本。
- 统一汇总阶段只保留任务结果、关键产出和必要提示。
- 若检测到总结与单步摘要逐条重复，优先压缩为任务级结论。

## Implementation Plan

### 阶段 1 - 文档对齐与模型收敛

1. 新增本专题需求文档。
2. 新增本专题设计文档。
3. 以本专题作为后续代码修复的唯一对齐依据。

### 阶段 2 - 前端时间线模型改造

1. 在 `packages/web/src/stores` 或 `composables` 中新增统一时间线状态。
2. 重写 `useAgent` 的事件归并逻辑。
3. 重写 `MessageBubble.vue` 的步骤块渲染边界。
4. 调整 `ChatPanel.vue`，改为消费统一时间线。

### 阶段 3 - 服务端持久化接线

1. 在 `packages/web/server/src/services/agent-service.ts` 接入 SessionManager。
2. 为消息、计划、步骤、工具调用增加完整写入点。
3. 为历史加载接口返回组合回放数据。

### 阶段 4 - 回放与隔离修复

1. 实现 HistoryAssembler。
2. 修复切会话清理与旧事件隔离。
3. 统一实时态与回放态的渲染入口。

### 阶段 5 - 反馈层级收敛

1. 区分步骤级正文、步骤完成摘要、任务级统一汇总三类文本。
2. 移除单步骤完成后的普通消息复述。
3. 在全部步骤成功后生成一次统一汇总消息。
4. 校正历史回放，使统一汇总位置与实时态一致。

## Test Strategy

### 单元测试

1. `useAgent` 事件归并测试。
2. 时间线模型增量更新测试。
3. HistoryAssembler 回放组装测试。
4. `toolCallId` 关联更新测试。

### 集成测试

1. 发送消息后，用户消息、助手消息、步骤块顺序正确。
2. 单步骤多工具调用时，工具结果都归属到同一步骤块。
3. 刷新页面后，历史回放结构与执行完成前一致。
4. 切换会话时，旧任务事件不污染当前页面。
5. TaskPanel 仅显示步骤概要，聊天区显示执行正文。
6. 单步骤完成后，聊天区不追加重复的普通助手复述消息。
7. 全部步骤成功后，聊天区只出现一条任务级统一汇总消息。

### 验收回归

1. 验证“用户消息可见”。
2. 验证“步骤节点可展开”。
3. 验证“节点关系正确”。
4. 验证“历史回放与实时展示一致”。
5. 验证“服务端重启后记录可恢复”。
6. 验证“单步骤完成后无额外重复复述”。
7. 验证“成功任务在末尾存在统一汇总反馈”。

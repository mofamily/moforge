# ai-coding-tool-ts 编码规范（CONVENTIONS）

> 本规范由 AI 结对伙伴在 2026-08-17 根据用户三条硬约束 + 全仓代码勘察结果制定。
> 所有新增代码必须遵循；存量代码按计划分批整改（见 §4 优先级）。

---

## 1. 用户硬约束（三条铁律）

### 1.1 接口/类型归接口
- **对外契约与可复用类型**必须定义在 `types/`（core）或各包 `src/types/` 下的 `*.types.ts` 中。
- **禁止**在实现文件（`.ts` 业务逻辑、`.vue`）内联定义 `interface` / `type` 后被跨文件 import。
- 例外：仅在定义它的那个文件内部使用一次、不出文件的私有辅助类型，可保留在内联位置。

### 1.2 常量归常量
- 所有**枚举式字面量**（风险档 `safe|moderate|dangerous`、监督档 `off|step|risky-only|full`、权限预设 `autonomous|balanced|cautious|strict`、WS 事件类型名、工具名、默认数值、固定路径、ID 前缀、分隔符 magic marker）必须抽到：
  - core 共享：`packages/core/src/constants.ts`
  - 各包自有：`packages/web/server/src/constants.ts`、`packages/web/src/constants.ts` 等
- **同一概念多处出现时必须提取单一权威常量**，禁止每处各写一遍字面量。
- 单位要统一（超时统一用毫秒；页面尺寸用 number）。

### 1.3 配置归配置
- 运行时可调参数必须集中在 `packages/core/src/config/default-config.ts`（或专用 config 模块），业务代码**从配置读取**，禁止在业务函数里写死默认值。
- 涉及的具体项：baseURL、maxTurns、toolTimeout、fontSize、theme、provider 预设表、模型价格表、重试次数、各阈值（复杂度/截断/限频）、HITL 超时、看门狗超时。

---

## 2. 补充规范（基于全仓勘察）

### 2.1 单一权威类型（无重复定义）
- 跨包共享类型（`WSMessage` / `AppConfig` / `ToolDefinition`）只定义一份；重复定义必须合并或改名消歧。
- WebSocket 入站/出站消息用判别联合 `ClientMessage | ServerMessage` 统一，三端（core / web-server / web）共用同一份类型。

### 2.2 统一词表
- 风险等级使用**单一词表**。当前 `RiskLevel`（工具定义用 `moderate`）与 `ToolRiskClass`（门禁/DB 用 `risky`）双轨并存，DB CHECK 约束认 `risky`。整改方向：类型层统一为 `risky`，或在类型层显式建立 `moderate → risky` 映射，禁止两套字面量在业务代码里混用。

### 2.3 统一错误处理
- **禁止空 `catch {}`**（除非显式注释且确实 non-fatal）。
- 失败语义统一三选一明确范式：core 内部用「错误事件」，边界/不可恢复用「抛错」，禁止 `console.error` 静默吞错后继续。
- 未使用变量/未处理分支要显式标注原因。

### 2.4 统一日志
- 全仓使用统一 `logger`（core 已有 `logOperation` 审计能力，应扩展为通用 logger，分 level：debug/info/warn/error）。
- 禁止在业务代码中散落 `console.log/error/warn`，仅允许在 CLI 入口做用户可见输出（且走统一输出封装）。

### 2.5 统一依赖获取
- `sessionManager` / `configStore` 等单例，统一**一种**取法（推荐构造注入，或单一容器 `getX()`）。
- 禁止「构造注入 + 懒缓存 + 直接 import 单例」三种并存。

### 2.6 命名一致
- TS 类型/字段统一 **camelCase**。
- DB 列名 snake_case 仅在持久化边界（SQL / row mapper）出现，**禁止**在 TS 类型里写 `plan_id` / `step_index` / `created_at` 等。
- 语义字段统一命名：`providerId`（构造入参）/ `activeProvider`（当前激活）/ `providerName`（展示）区分清楚，不混用 `provider` / `activeProvider` / `providerName`。

### 2.7 消除重复小工具
- 复杂度归一、动作意图正则、ID 生成（`crypto.randomUUID` / `Date.now()+random` / `genId`）、前缀拼接等重复逻辑必须抽到 `utils/` 单一实现，全仓引用。

### 2.8 文件/函数规模
- 单文件建议 **≤ 600 行**；单个函数建议 **≤ 80 行**，超长必须拆分。
- 当前超规文件（`agent-loop.ts` ≈2000 行、`agent-service.ts` ≈1620 行）需按职责拆子模块（门禁 / 事件分发 / 计划执行 / 运行编排 等）。

### 2.9 注释/文档
- 规范章节引用（`§4.8` / `§6` / `G1` / `H1` 等）集中到本规范或对应设计文档，内联注释精简为中文「意图说明」，避免散落且缺出处链接。
- 关键不变量（invariant）与陷阱（gotcha）用注释显式标注。

### 2.10 避免平行重复实现
- `packages/server` 与 `packages/web/server` 是两套平行后端（都做 chat/session/config/agent + WS）。新增能力优先复用而非再写一份；长期目标合并为单一后端。

---

## 3. 目录与模块约定

```
packages/core/src/
  constants.ts          # 全仓共享常量/枚举（风险/监督/预设/事件类型/默认数值/分隔符）
  config/
    default-config.ts   # 唯一权威默认配置 + PROVIDER_PRESETS
  types/                # 所有对外/共享类型，禁止实现逻辑
  utils/                # 纯函数工具（ID 生成/复杂度归一/字符串）
  agent/                # Agent 编排（内部实现）
  tools/                # 工具实现
```

---

## 4. 整改优先级

| 优先级 | 内容 | 对应勘察章节 |
|--------|------|--------------|
| **P0** | 抽共享常量/枚举（`/workspace`、deepseek baseURL、maxTurns、toolTimeout、fontSize、theme、provider 预设、风险/监督/预设/事件类型字面量） | 2.1–2.8 |
| **P1** | 配置归一：5 处默认配置引用 `core.DEFAULT_CONFIG` + `PROVIDER_PRESETS` | 3.1/3.2 |
| **P2** | 类型上提：移动 `AgentLoopConfig` / `BridgeConfig` / `WsMessage` / `EventCallback` / `RunAgentConfig` 到 `types/`；统一三份 `WSMessage` 与三份 `AppConfig` | 1.1/1.2 |
| **P3** | 统一风险词表（`moderate` → `risky`） | 1.3 |
| **P4** | 统一错误处理 / 日志 / 单例获取 | 4.1–4.3 |
| **P5** | 拆分大文件（agent-loop / agent-service） | 4.6 |

> 整改原则：**每批后用 `tsc --noEmit` 验证零新增错误**；不自动 commit/push；按功能分组走 commit-review 提交。

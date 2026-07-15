# 智谱 (Zhipu/GLM) 渠道对接 — 技术设计

Feature Name: zhipu-provider-integration
Updated: 2026-06-30

## 一、现状分析

### 已实现（无需变更）

| 模块 | 状态 |
|------|:---:|
| TS LLM Provider 创建（`LLM_PROVIDERS.zhipu`） | 完整 |
| TS CLI 入口（`-p zhipu` / 环境变量 / 模型管理） | 完整 |
| Java LLM Provider 创建（`OpenAICompatibleProvider.zhipu()`） | 完整 |
| Java CLI 入口（`-p zhipu` / 环境变量） | 完整 |
| 启动脚本中的 zhipu 配置说明 | 完整 |

### 存在缺口（需变更）

| # | 模块 | 问题 |
|---|------|------|
| 1 | TS EmbeddingProvider | 硬编码 `/v1/embeddings`，智谱端点为 `/api/paas/v4/embeddings` |
| 2 | TS EmbeddingProvider | 硬编码模型 `text-embedding-3-small`，智谱模型为 `embedding-3`(2048d) / `embedding-2`(1024d) |
| 3 | TS EmbeddingProvider | 请求参数名：OpenAI 用 `dimension`，智谱用 `dimensions`（复数） |
| 4 | TS CLI RAG 初始化 | 未做 provider 感知，embedding 端点/模型直接使用 baseURL 拼接 |
| 5 | TS Web Agent Service | 硬编码 DeepSeek 作为 embedding provider（`agent-service.ts:76-78`） |
| 6 | TS Web settings store | 智谱不在默认 provider 预设列表中 |
| 7 | Java AgentWebService | 构造函数参数顺序错误：`new OpenAICompatibleProvider(providerId, apiKey, model, baseURL)` 将 `providerId` 传给了 `apiKey` 位置 |

---

## 二、变更设计

### 2.1 TS Core — EmbeddingProvider 重构

**目标**：使 `OpenAIEmbeddingProvider` 支持不同服务商的 embedding 端点差异。

**方案**：新增 `EmbeddingProviderConfig`，包含 `providerName` 和 `endpoint` 字段。

```typescript
// embedding-provider.ts 新增

interface EmbeddingProviderConfig {
  baseURL: string;
  apiKey: string;
  model?: string;
  providerName?: string;   // 用于路由到正确的 API 端点
}

const EMBEDDING_ENDPOINTS: Record<string, { path: string; defaultModel: string; dimension: number }> = {
  zhipu: {
    path: '/embeddings',                    // 拼接方式: baseURL + '/embeddings'
    defaultModel: 'embedding-3',
    dimension: 2048,
  },
  // 其他服务商使用 OpenAI 标准 /v1/embeddings（默认行为）
};

// 变更: embed() 方法中 URL 拼接逻辑
const endpoint = EMBEDDING_ENDPOINTS[this.providerName || ''];
const url = endpoint
  ? `${this.baseURL}${endpoint.path}`
  : `${this.baseURL}/v1/embeddings`;
```

**影响文件**：
- `packages/core/src/rag/embedding-provider.ts`（+30 行）

**智谱 embedding API 要点**：
- 端点：`POST https://open.bigmodel.cn/api/paas/v4/embeddings`
- 模型：`embedding-3`（2048 维，可调 256/512/1024/2048）/ `embedding-2`（1024 维）
- 参数名用 `dimensions`（复数），OpenAI 用 `dimension`（单数）

---

### 2.2 TS CLI — RAG 初始化感知 Provider

**目标**：CLI 启动 RAG 时，embedding provider 使用当前活跃 provider 的信息。

**变更**：`chat-loop.ts` 中 `RagService` 初始化代码。

```typescript
// 变更前（chat-loop.ts:146-148）
const embeddingProvider = new OpenAIEmbeddingProvider(
  baseURL, currentApiKey, 'text-embedding-3-small',
);

// 变更后
const embeddingProvider = new OpenAIEmbeddingProvider(
  baseURL, currentApiKey,
  undefined,  // model: 使用服务的默认 embedding 模型
  currentProviderName,  // providerName: 用于路由端点
);
```

**影响文件**：`packages/cli/src/chat-loop.ts`（~5 行变更）

---

### 2.3 TS Web — Agent Service RAG 修复

**目标**：Web 端 Agent Service 不再硬编码 DeepSeek，改为根据用户配置的 provider 选择 embedding。

**变更**：`agent-service.ts` 中 embedding provider 创建逻辑。

```typescript
// 变更前（agent-service.ts:76-78）
this.embeddingProvider = new OpenAIEmbeddingProvider(
  "https://api.deepseek.com/v1", "", "text-embedding-3-small"
);

// 变更后
const cfg = await configStore.load();
const active = cfg.activeProvider;
const pCfg = cfg.providers[active] || {};
const embProvider = new OpenAIEmbeddingProvider(
  pCfg.baseURL || LLM_PROVIDERS[active]?.baseURL,
  pCfg.apiKey || active.apiKey,
  undefined,  // 使用 provider 默认 embedding 模型
  active,     // providerName
);
```

**影响文件**：`packages/web/server/src/services/agent-service.ts`（~20 行变更）

---

### 2.4 TS Web — Settings Store 预设列表

**目标**：Web 前端设置面板中直接可选智谱。

**变更**：`stores/settings.ts` 默认 providers 列表。

```typescript
// 变更前
const defaultProviders = ['deepseek', 'qwen', 'ollama-qwen'];

// 变更后
const defaultProviders = ['deepseek', 'qwen', 'zhipu', 'ollama-qwen'];
```

同时补充智谱的 `baseURL`、`defaultModel` 等元信息。

**影响文件**：
- `packages/web/src/stores/settings.ts`（~10 行）
- `packages/desktop/src/stores/settings.ts`（~10 行，同步）

---

### 2.5 Java — AgentWebService Provider 构造修复

**目标**：修复 Java Web 端 provider 构造参数传递错误。

**变更**：`AgentWebService.java` 使用工厂方法替代原始构造。

```java
// 变更前（AgentWebService.java:64-80）
return new OpenAICompatibleProvider(providerId, apiKey, model, baseURL);
// 参数错位: providerId 被当成 apiKey

// 变更后
return OpenAICompatibleProvider.create(providerId, apiKey, model, baseURL);
// 或直接 switch:
case "zhipu" -> OpenAICompatibleProvider.zhipu(apiKey, model);
```

同时需要在 `OpenAICompatibleProvider` 中新增统一的工厂方法 `create(providerName, apiKey, model, customBaseURL)`。

**影响文件**：
- `ai-tool-web/.../service/AgentWebService.java`（~10 行）
- `ai-tool-core/.../llm/OpenAICompatibleProvider.java`（+15 行，新增 create 方法）

---

## 三、变更文件清单

| # | 文件 | 变更量 | 优先级 |
|---|------|:---:|:---:|
| 1 | `ts/core/src/rag/embedding-provider.ts` | +30 行 | P0 |
| 2 | `ts/cli/src/chat-loop.ts` | ~5 行 | P0 |
| 3 | `ts/web/server/src/services/agent-service.ts` | ~20 行 | P0 |
| 4 | `ts/web/src/stores/settings.ts` | ~10 行 | P1 |
| 5 | `ts/desktop/src/stores/settings.ts` | ~10 行 | P1 |
| 6 | `java/ai-tool-core/.../OpenAICompatibleProvider.java` | +15 行 | P0 |
| 7 | `java/ai-tool-web/.../AgentWebService.java` | ~10 行 | P0 |

---

## 四、不涉及的内容

- Java 端 RAG/Embedding：Java 无 RAG 模块，不在此次对接范围
- 智谱 Chat API：已完成，无需变更
- 智谱原始 SDK（`zhipuai-sdk-java`）：项目使用 OpenAI 兼容协议统一层，不需要引入第三方 SDK

---

## 五、验证方式

1. **TS 单元测试**：新增 `OpenAIEmbeddingProvider` 的 zhipu 端点测试
2. **TS CLI**：`aitool chat -p zhipu --rag -k $ZHIPU_API_KEY` 验证 RAG 索引正常工作
3. **TS Web**：设置面板选择智谱后，对话和 RAG 功能正常
4. **Java CLI**：`java -jar aitool.jar -p zhipu -k $ZHIPU_API_KEY` 对话正常
5. **Java Web**：修复后 agent 调用不再因参数错位而失败

<!--
 * 语义检索（Embedding）设置页。
 *
 * #118 重构：配置来源双模式——
 *  · 跟随对话厂商（默认，推荐）：零维护，自动使用当前活跃 Provider 的凭据与按渠道匹配的向量模型；
 *  · 独立配置：整套填写同渠道的 BaseURL/模型/Key（与对话模型解耦）。
 * 说明：前端按安全设计拿不到明文 API Key（仅掩码），故「自动配置」不复制 Key，
 *      而是以「跟随」模式呈现回退链路（运行时自动使用对话厂商凭据，切换厂商自动跟随）。
 -->
<template>
  <div class="semantic-tab">
    <div class="st-section">
      <div class="st-section-title">
        <span>语义检索（Embedding）</span>
        <span class="st-mode-save" title="修改后需点击「保存配置」或面板底部「保存设置」才生效，并写入配置文件">保存后生效</span>
      </div>
      <p class="st-desc">
        把历史对话 / 知识库向量化，供「召回 N 轮」语义检索使用。召回内容为轮次摘要；
        会话内近期原文由对话窗口直接携带。
      </p>
      <div class="st-chain">
        <div class="st-chain-title">这条链路在「记忆」页可以看到全貌</div>
        <div class="st-chain-flow">写入记忆 → 向量化入库（同一套 zvec）→ 语义检索召回 → 注入 LLM 上下文</div>
        <div class="st-chain-note">
          向量库不只存代码：全局画像 user_profile、会话轮次 sessions_*、任务步骤 task_steps 都是集合。
          关闭语义召回时，记忆改由 SQLite 结构化表做关键词兜底，<b>不会失效</b>，只是失去语义相似度排序。
        </div>
      </div>

      <div class="st-row st-row-switch">
        <span class="st-label">语义召回</span>
        <el-switch v-model="emb.enabled" />
        <span class="st-hint" style="padding-top: 6px;">关闭后「召回 N 轮」恒为 0（轮次不再向量化入库），用户画像仍由结构化表兜底。</span>
      </div>

      <template v-if="emb.enabled">
        <div class="st-row">
          <span class="st-label">配置来源</span>
          <el-radio-group v-model="mode" class="st-control" @change="onModeChange">
            <el-radio-button label="follow">跟随对话厂商（推荐）</el-radio-button>
            <el-radio-button label="custom">独立配置</el-radio-button>
          </el-radio-group>
        </div>

        <!-- 跟随模式：只读展示当前生效渠道与自动匹配的向量模型（仅作来源展示，不可在此修改） -->
        <template v-if="mode === 'follow'">
          <div class="st-row">
            <span class="st-label">当前对话厂商</span>
            <div class="st-control st-follow-card">
              <div class="st-follow-name">
                <b>{{ activeProviderName || "（未选择厂商）" }}</b>
                <span class="st-mode-tag">仅作来源展示 · 不可在此修改</span>
                <span class="st-hint">{{ activeBaseURL }}</span>
              </div>
              <div class="st-hint">
                当前派生模型（只读，由对话厂商决定）：<code>{{ fallbackModel }}</code>；API Key 直接使用该厂商已配置的
                （不重复存储、前端不显示明文）。切换对话厂商时自动跟随，无需修改本页。
              </div>
            </div>
          </div>
        </template>

        <!-- 独立模式：完整字段（与对话模型完全隔离，保存只影响语义检索） -->
        <template v-else>
          <p class="st-isolation-hint">独立配置：与对话模型完全隔离，保存只影响语义检索（向量化），不会改动对话区模型。</p>
          <div class="st-row">
            <span class="st-label">Embedding 厂商</span>
            <el-select v-model="emb.provider" class="st-control" @change="onProviderChange">
              <el-option label="OpenAI 兼容（/v1/embeddings）" value="openai" />
              <el-option label="智谱 GLM（embedding-3）" value="zhipu" />
              <el-option label="自定义兼容服务" value="custom" />
              <el-option label="Ollama（本地 /api/embed）" value="ollama" />
            </el-select>
          </div>

          <div class="st-row">
            <span class="st-label">模型</span>
            <!-- #1213：模型下拉——输入用于搜索过滤；候选来自渠道实时拉取，硬编码仅兜底 -->
            <div class="st-model-row">
              <el-select
                v-model="emb.model"
                filterable
                :allow-create="canManualModel"
                :loading="settingsStore.embeddingModelsLoading"
                class="st-control"
                placeholder="搜索 / 选择向量模型"
              >
                <el-option v-for="m in modelChoices" :key="m" :label="m" :value="m" />
              </el-select>
              <button
                type="button"
                class="st-refresh-models"
                :disabled="!canFetchModels || settingsStore.embeddingModelsLoading"
                :title="!canFetchModels ? '请先填写 BaseURL 与 API Key' : '重新拉取该渠道的模型列表'"
                @click="doFetchModels"
              >↻</button>
            </div>
            <p v-if="settingsStore.embeddingModelsError" class="st-hint st-warn">
              模型列表拉取失败（{{ settingsStore.embeddingModelsError }}）；{{ canManualModel ? '可直接输入模型 ID。' : '请检查 BaseURL / Key 后重试。' }}
            </p>
            <p v-else class="st-hint">输入可搜索过滤候选；{{ canManualModel ? '列表里没有的可直接输入服务 ID。' : '请从列表中选择。' }}</p>
          </div>

          <div class="st-row">
            <span class="st-label">BaseURL</span>
            <el-input
              v-model="emb.baseURL"
              placeholder="OpenAI 兼容根地址，如 https://api.openai.com（不含 /v1）"
              class="st-control"
              @change="onCredentialChange"
            />
            <p class="st-hint" v-if="emb.provider === 'ollama'">
              Ollama 填根地址（如 http://localhost:11434），墨坊会自动拼接 <code>/api/embed</code>。
            </p>
            <p class="st-hint" v-else>
              填 API 根地址（会自动拼接 <code>/v1/embeddings</code>），不要带末尾 <code>/v1</code>。
            </p>
          </div>

          <div class="st-row">
            <span class="st-label">API Key</span>
            <el-input v-model="emb.apiKey" type="password" show-password :placeholder="emb.keyConfigured ? '已配置（留空保持不变，改填新值会用于拉取）' : 'Bearer 密钥'" class="st-control" @change="onCredentialChange" />
          </div>

          <div class="st-row">
            <span class="st-label">向量维度</span>
            <el-input v-model.number="emb.dimension" type="number" class="st-control st-control-num" />
            <p class="st-hint">OpenAI 默认 1536；智谱 embedding-3 为 2048；qwen text-embedding-v3 为 1024。</p>
          </div>

          <p class="st-hint">
            <b>请整套填写</b>同渠道的 BaseURL + 模型 + Key——只填 Key 等于「拿 A 渠道的钥匙开 B 渠道的门」，必然失败。
          </p>
        </template>

        <div class="st-row">
          <span class="st-label">连接状态</span>
          <div class="st-control st-status-wrap">
            <span :class="['st-status', statusClass]">{{ statusText }}</span>
            <el-button size="small" :loading="testing" @click="testConnection">测试连接</el-button>
          </div>
        </div>

        <div class="st-actions">
          <el-button v-if="mode === 'custom'" size="small" @click="copyFromChat">从对话模型复制 API Key</el-button>
          <el-button size="small" type="primary" :loading="saving" @click="saveConfig">保存语义检索配置</el-button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from "vue";
import { ElMessage } from "element-plus";
import { useSettingsStore } from "../stores/settings";
import { getAuthHeaders } from "../api/auth";

const settingsStore = useSettingsStore();
// #221：语义检索为「保存后生效」——绑定草稿层 draft.embedding，编辑只改草稿，
// 点「保存配置」或面板「保存设置」才 commitDraft 落盘（默认值已在 store 初始化时保证存在）。
const emb = computed(() => settingsStore.draft.embedding!);

// #118：回退链路的默认向量模型镜像（与 server 端 FALLBACK_EMBED_MODEL 保持一致，仅用于页面展示与预填）
const FALLBACK_EMBED: Record<string, { model: string; dimension: number }> = {
  qwen: { model: "text-embedding-v3", dimension: 1024 },
  zhipu: { model: "embedding-3", dimension: 2048 },
  openai: { model: "text-embedding-3-small", dimension: 1536 },
};
const DEFAULT_EMBED = { model: "text-embedding-3-small", dimension: 1536 };

/** 2026-12-12：custom 模式下向量模型下拉选项——已知模型 + 常见向量模型，支持手动输入兜底 */
const embedModelOptions = computed(() => {
  const p = emb.value.provider;
  const known: string[] = [];
  if (p === "openai") known.push("text-embedding-3-small", "text-embedding-3-large", "text-embedding-ada-002");
  else if (p === "zhipu") known.push("embedding-3", "embedding-2");
  else if (p === "qwen") known.push("text-embedding-v3", "text-embedding-v2");
  else if (p === "ollama") known.push("nomic-embed-text", "bge-m3", "mxbai-embed-large");
  else if (p === "custom") known.push("text-embedding-3-small", "text-embedding-3-large");
  // 去重保序
  return [...new Set(known)];
});

/** #1213：候选 = 渠道实时拉取优先，硬编码已知模型兜底（去重保序） */
const modelChoices = computed(() => {
  const live = settingsStore.embeddingModels || [];
  return [...new Set([...live, ...embedModelOptions.value])];
});
/** 拉取前置条件：baseURL 非空 +（有 key 或本地 ollama）——凭据不全静默不拉 */
const canFetchModels = computed(() => {
  const e = emb.value;
  if (!e || !String(e.baseURL || "").trim()) return false;
  if (e.provider === "ollama" || /11434/.test(e.baseURL)) return true;
  // 已配置但 key 脱敏（前端只见空/掩码）时允许拉取——后端 body 不传 key 会回退磁盘真实 key
  return !!String(e.apiKey || "").trim() || e.keyConfigured === true;
});
/** 允许手填：自定义渠道，或该渠道确实拉过但列表为空（避免死锁） */
const canManualModel = computed(() => emb.value?.provider === "custom" || (modelChoices.value.length === 0 && !!String(emb.value?.baseURL || "").trim()));
let fetchTimer: ReturnType<typeof setTimeout> | null = null;
function doFetchModels() {
  if (!canFetchModels.value || !emb.value) return;
  void settingsStore.fetchEmbeddingModels(
    String(emb.value.baseURL || ""),
    String(emb.value.apiKey || ""),
    String(emb.value.provider || "openai"),
  );
}
/** baseURL / apiKey 失焦后 500ms 拉一次（input 只做 filterable 过滤，不拉取） */
function onCredentialChange() {
  if (fetchTimer) clearTimeout(fetchTimer);
  fetchTimer = setTimeout(() => { if (canFetchModels.value) doFetchModels(); }, 500);
}
onBeforeUnmount(() => { if (fetchTimer) clearTimeout(fetchTimer); });

const activeProvider = computed(() => settingsStore.activeProvider);
const activeProviderName = computed(() => activeProvider.value?.name || "");
const activeBaseURL = computed(() => activeProvider.value?.baseURL || "");
const fallbackModel = computed(() => {
  const id = activeProvider.value?.id || "";
  return (FALLBACK_EMBED[id] || DEFAULT_EMBED).model;
});

/** 配置来源：follow = 跟随对话厂商（baseURL 留空作为落库标记，后端据此走回退）；custom = 独立配置。 */
type SemMode = "follow" | "custom";
const mode = ref<SemMode>("follow");

/** 判定初始模式：专用配置「可用」（有 baseURL 且 keyConfigured / 本地 ollama）→ custom，否则 follow。 */
function detectMode(): SemMode {
  const e = emb.value;
  if (!e) return "follow";
  const usable = !!(e.baseURL && String(e.baseURL).trim() && (e.provider === "ollama" || e.keyConfigured));
  return usable ? "custom" : "follow";
}

/** 模式切换：follow 清空专用字段（落库标记）；custom 预填当前对话厂商的 baseURL 与匹配模型。 */
function onModeChange(m: SemMode) {
  if (!emb.value) return;
  if (m === "follow") {
    emb.value.baseURL = "";
    emb.value.apiKey = "";
    emb.value.model = "";
    return;
  }
  const p = activeProvider.value;
  const fb = FALLBACK_EMBED[p?.id || ""] || DEFAULT_EMBED;
  if (!emb.value.baseURL || emb.value.baseURL === "https://api.openai.com") {
    emb.value.baseURL = (p?.baseURL || "").replace(/\/v1\/?$/, "");
  }
  if (!emb.value.model || emb.value.model === "text-embedding-3-small") {
    emb.value.model = fb.model;
  }
  if (!emb.value.dimension || emb.value.dimension === 1536) {
    emb.value.dimension = fb.dimension;
  }
  // #1213：切到独立模式且凭据齐全时拉一次候选
  if (canFetchModels.value) doFetchModels();
}

/** 切到 Ollama 时给一组本地默认值（仅当用户还停在 OpenAI 默认上，避免覆盖手动填过的值） */
function onProviderChange(val: string) {
  if (val !== "ollama" || !emb.value) return;
  if (!emb.value.baseURL || emb.value.baseURL === "https://api.openai.com") {
    emb.value.baseURL = "http://localhost:11434";
  }
  if (!emb.value.model || emb.value.model === "text-embedding-3-small") {
    emb.value.model = "nomic-embed-text";
  }
  if (emb.value.dimension === 1536) {
    emb.value.dimension = 768;
  }
}

/** 从当前对话模型复制 API Key（仅独立模式有意义；凭据通常一致） */
function copyFromChat() {
  const p = activeProvider.value;
  if (p && emb.value) {
    emb.value.apiKey = p.apiKey || "";
  }
}

// #77 Phase3：语义检索 Embedder 连通性状态展示 + 测试连接
const ragStatus = ref<any>(null);
const testing = ref(false);
const statusText = computed(() => {
  const s = ragStatus.value;
  if (!s) return "未知";
  if (s.status === "connected") return "已连通";
  if (s.status === "error") return `测试失败：${s.reason || "未知错误"}`;
  if (s.status === "unconfigured") return "未配置";
  return "降级";
});
const statusClass = computed(() => {
  const s = ragStatus.value;
  if (!s) return "st-status-unknown";
  if (s.status === "connected") return "st-status-ok";
  if (s.status === "error") return "st-status-err";
  return "st-status-warn";
});
async function loadStatus() {
  try {
    const res = await fetch("/api/rag/status");
    // #253（扫描 P2）：不检查 res.ok 会把 500 的错误 JSON 当正常状态展示。
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    ragStatus.value = await res.json();
  } catch {
    ragStatus.value = { status: "error", reason: "无法连接服务" };
  }
}
async function testConnection() {
  testing.value = true;
  try {
    const res = await fetch("/api/rag/test", { method: "POST" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    ragStatus.value = await res.json();
  } catch (e) {
    ragStatus.value = { status: "error", reason: String(e) };
  } finally {
    testing.value = false;
  }
}
onMounted(() => {
  mode.value = detectMode();
  loadStatus();
});

// 配置隔离（2026-12-12）：语义检索保存走专用 PUT /api/config/embedding——
// 只写 embedding 一个键，绝不全量 PUT 触碰 providers/activeProvider 等对话区配置。
const saving = ref(false);
async function saveConfig() {
  saving.value = true;
  try {
    const res = await fetch("/api/config/embedding", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify(emb.value),
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    await settingsStore.applyEmbedding(data.embedding);
    ElMessage.success("语义检索配置已保存（仅影响向量化，不改动对话模型）");
    await loadStatus();
  } catch (error) {
    console.error("[semantic] 保存配置失败", error);
    ElMessage.error("保存失败，请重试");
  } finally {
    saving.value = false;
  }
}

// #152：进入语义检索页自动加载连接状态（GET /status 会按需自动探测）
onMounted(loadStatus);

</script>

<style scoped>
.semantic-tab { display: flex; flex-direction: column; gap: 18px; }
.st-section { display: flex; flex-direction: column; gap: 14px; }
.st-section-title { display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 600; color: var(--text-primary); }
.st-mode-save { font-size: 11px; font-weight: 600; line-height: 1; padding: 4px 8px; border-radius: 6px; white-space: nowrap; cursor: help; color: #9a6700; background: rgba(154, 103, 0, 0.14); }
.st-desc { font-size: 13px; line-height: 1.6; color: var(--text-secondary); margin: 0; }
.st-chain { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.st-chain-title { font-size: 12px; font-weight: 600; color: var(--text-primary); }
.st-chain-flow { font-size: 12px; color: var(--accent); line-height: 1.6; }
.st-chain-note { font-size: 12px; color: var(--text-muted); line-height: 1.6; }
.st-row { display: grid; grid-template-columns: 140px 1fr; align-items: start; gap: 12px; }
.st-row-switch { align-items: center; }
.st-label { font-size: 13px; color: var(--text-secondary); padding-top: 6px; }
.st-control { max-width: 480px; }
.st-model-row { display: flex; align-items: center; gap: 6px; }
.st-refresh-models {
  flex-shrink: 0; width: 30px; height: 30px; font-size: 15px;
  color: var(--text-secondary); background: var(--bg-secondary);
  border: 1px solid var(--border); border-radius: 6px; cursor: pointer;
}
.st-refresh-models:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); }
.st-refresh-models:disabled { opacity: .45; cursor: not-allowed; }
.st-warn { color: #cf222e !important; }
.st-control-num { max-width: 160px; }
.st-hint { grid-column: 2; font-size: 12px; color: var(--text-muted); margin: 4px 0 0; line-height: 1.5; }
.st-hint code { background: var(--bg-input); padding: 1px 5px; border-radius: 4px; font-size: 11px; }
.st-follow-card { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.st-follow-name { display: flex; align-items: baseline; gap: 10px; color: var(--text-primary); font-size: 13px; }
.st-mode-tag { font-size: 10px; font-weight: 600; color: #9a6700; background: rgba(154, 103, 0, 0.14); padding: 1px 6px; border-radius: 4px; white-space: nowrap; }
.st-isolation-hint { font-size: 12px; line-height: 1.6; color: var(--accent); background: rgba(var(--accent-rgb), 0.1); border: 1px solid rgba(var(--accent-rgb), 0.3); border-radius: 6px; padding: 6px 10px; margin: 0; }
.st-actions { padding-left: 152px; }
.st-status-wrap { display: flex; align-items: center; gap: 10px; }
.st-status { font-size: 13px; padding: 2px 10px; border-radius: 10px; }
.st-status-ok { color: #1a7f37; background: rgba(26,127,55,0.12); }
.st-status-err { color: #cf222e; background: rgba(207,34,46,0.12); }
.st-status-warn { color: #9a6700; background: rgba(154,103,0,0.12); }
.st-status-unknown { color: var(--text-muted); background: var(--bg-input); }
</style>

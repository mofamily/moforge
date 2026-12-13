<template>
  <div class="model-tab">
    <!-- 顶部：标题 + 视图切换 + 新增厂商 -->
    <div class="mt-head">
      <div class="mt-head-text">
        <h4 class="mt-title">模型配置</h4>
        <!-- #1212：一级 tab——模型厂商 / 扩展搜索，与原 anysearch 下方卡片整合为平级切换 -->
        <div class="mt-top-tabs" role="tablist" aria-label="模型配置分区">
          <button type="button" :class="{ on: topTab === 'vendors' }" @click="topTab = 'vendors'">模型厂商</button>
          <button type="button" :class="{ on: topTab === 'search' }" @click="topTab = 'search'">扩展搜索</button>
        </div>
        <p class="mt-hint">
          每个厂商一份独立配置、互不干扰。单选某厂商的「当前使用」决定对话实际调用的厂商；
          配置改动即时保存，下次打开自动恢复。
        </p>
      </div>
      <div class="mt-head-actions">
        <!-- #1211：说明改为问号图标悬浮提示，不再占用整块垂直空间 -->
        <el-tooltip placement="bottom-end" :show-after="120">
          <template #content>
            <div class="mt-tip-content">
              <p><b>为什么「通义千问」卡里还能选 kimi / MiniMax？</b><br/>阿里云 DashScope 把 kimi、智谱、小米、MiniMax 等第三方模型接到同一个 OpenAI 兼容 API 上，一个 apiKey 能调多个厂商模型；实际计费走该厂商账号。</p>
              <p>「当前使用」单选决定对话实际调用的厂商；配置随设置持久化。</p>
              <p>点模型行右侧 ↻ 可在改完 Key / URL 后重新拉取模型列表。</p>
            </div>
          </template>
          <button class="mt-tip-btn" aria-label="厂商与模型说明"><el-icon><QuestionFilled /></el-icon></button>
        </el-tooltip>
        <!-- #128：双视图切换——列表（概览为主，点击展开配置） / 卡片（全部并列，无概览）；仅模型厂商 tab 显示 -->
        <div v-if="topTab === 'vendors'" class="mt-view-seg" role="tablist" aria-label="视图模式">
          <button
            type="button"
            :class="{ on: viewMode === 'list' }"
            title="列表视图：概览为主，点击展开对应配置卡"
            @click="setViewMode('list')"
          >列表</button>
          <button
            type="button"
            :class="{ on: viewMode === 'cards' }"
            title="卡片视图：全部厂商配置卡并列展示"
            @click="setViewMode('cards')"
          >卡片</button>
        </div>
        <button v-if="topTab === 'vendors'" type="button" class="vendor-add" @click="addVendor">+ 新增厂商</button>
      </div>
    </div>

    <!-- #1212：内容区独立滚动，顶部标题/tab 固定不随滚动 -->
    <div class="mt-scroll">
    <!-- 列表模式（默认）：概览条目点击展开对应配置卡（手风琴） -->
    <template v-if="topTab === 'vendors' && viewMode === 'list'">
      <SettingCard title="提供商概览" desc="点击任意厂商展开其配置卡；「当前使用」决定对话实际调用的厂商">
        <div class="provider-list">
          <template v-for="p in settingsStore.settings.providers" :key="p.id">
            <div
              class="provider-item clickable"
              :class="{ expanded: expandedId === p.id, 'is-active': p.id === activeProviderId }"
              @click="toggleExpand(p.id)"
            >
              <span v-if="p.id === activeProviderId" class="provider-current">当前使用</span>
              <span class="provider-name">{{ p.name }}</span>
              <span class="provider-url">{{ p.baseURL }}</span>
              <span class="provider-key" :class="keyBadgeOf(p).cls">{{ keyBadgeOf(p).text }}</span>
              <span class="provider-arrow" :class="{ open: expandedId === p.id }">▾</span>
            </div>
            <div v-if="expandedId === p.id" class="provider-expand">
              <VendorConfigCard :key="`list-${p.id}`" :provider="p" @remove="removeVendor" />
            </div>
          </template>
        </div>
      </SettingCard>
    </template>

    <!-- 卡片模式：全部厂商配置卡并列展示（无概览） -->
    <template v-else-if="topTab === 'vendors'">
      <div class="vendor-grid">
        <VendorConfigCard
          v-for="p in settingsStore.settings.providers"
          :key="`card-${p.id}`"
          :provider="p"
          @remove="removeVendor"
        />
      </div>
    </template>

    <!-- #161：anysearch AI 搜索工具 API Key 配置（扩展搜索 tab） -->
    <SettingCard
      v-if="topTab === 'search'"
      title="扩展搜索工具 · anysearch"
      desc="配置 anysearch API Key 后，Agent 即可调用 anysearch 工具做可溯源实时检索（与 web_search 互补）"
      mode="instant"
    >
      <div class="anysearch-card">
        <label class="as-label">anysearch API Key</label>
        <div class="as-row">
          <input
            class="as-input"
            type="password"
            placeholder="粘贴你的 anysearch Key，如 as_sk_xxxxxxxx"
            :value="settingsStore.settings.anysearch?.apiKey || ''"
            @input="onAnysearchKeyInput($event)"
          />
          <span class="as-badge" :class="anysearchKeyConfigured ? 'ready' : ''">
            {{ anysearchKeyConfigured ? '已配置' : '待配置' }}
          </span>
        </div>
        <p class="as-tip">密钥仅保存在本地 config.json（权限 0600），不会以明文下发前端；保存后立即生效。</p>
      </div>
    </SettingCard>
    </div><!-- /.mt-scroll -->

  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { QuestionFilled } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { useSettingsStore } from "../stores/settings";
import type { ProviderConfig } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import VendorConfigCard from "./VendorConfigCard.vue";

/**
 * Settings → 模型厂商配置 Tab（#128 重构为双视图）：
 *  · 列表模式（默认）：概览条目为主，点击展开对应厂商的配置卡（手风琴）；
 *  · 卡片模式：全部厂商配置卡并列展示（无概览，原形态）。
 * 单选「当前使用」切换对话实际调用的厂商（持久化）。
 * 本地 Ollama 无需 API Key（卡片隐藏 Key 输入、概览徽标显示「本地服务」）。
 */
const settingsStore = useSettingsStore();

// ---------- #128 视图模式（localStorage 持久化，默认列表） ----------
type ModelViewMode = "list" | "cards";
const VIEW_KEY = "mofang-model-tab-view";
/** #1212：一级 tab（模型厂商 / 扩展搜索），默认厂商 */
const topTab = ref<"vendors" | "search">("vendors");
const viewMode = ref<ModelViewMode>(
  (localStorage.getItem(VIEW_KEY) as ModelViewMode | null) === "cards" ? "cards" : "list"
);
function setViewMode(m: ModelViewMode) {
  viewMode.value = m;
  try {
    localStorage.setItem(VIEW_KEY, m);
  } catch {
    /* localStorage 不可用忽略 */
  }
}

// ---------- 列表模式手风琴：默认展开当前使用厂商 ----------
const expandedId = ref<string | null>(null);
function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id;
}

// ---------- Ollama 免 Key 判定（与 VendorConfigCard 同口径） ----------
function isOllama(p: ProviderConfig): boolean {
  return p.id.toLowerCase().includes("ollama") || (p.baseURL || "").includes("11434");
}

/** 概览 Key 状态徽标文案与样式类（#128：Ollama 显示「本地服务」而非「待配置 Key」） */
function keyBadgeOf(p: ProviderConfig): { text: string; cls: string } {
  if (isOllama(p)) return { text: "本地服务 · 无需 Key", cls: "local" };
  if (p.keyConfigured) return { text: "已配置 Key", cls: "ready" };
  return { text: "待配置 Key", cls: "" };
}

const activeProviderId = computed(() => settingsStore.settings.activeProvider || "");

/** #161：anysearch key 是否已配置（来自后端 GET 脱敏后的 keyConfigured 标记） */
const anysearchKeyConfigured = computed(() => !!settingsStore.settings.anysearch?.keyConfigured);
/** #161：写入并即时保存 anysearch key（落本地 config.json，PUT 掩码保护避免覆盖真实 key） */
function onAnysearchKeyInput(e: Event) {
  const v = (e.target as HTMLInputElement).value;
  if (!settingsStore.settings.anysearch) {
    settingsStore.settings.anysearch = { apiKey: "", keyConfigured: false };
  }
  settingsStore.settings.anysearch.apiKey = v;
  settingsStore.settings.anysearch.keyConfigured = !!v.trim();
  settingsStore.saveToServer();
}


/** 进入页面即拉取所有厂商模型列表；列表模式默认展开当前使用厂商 */
onMounted(() => {
  settingsStore.settings.providers.forEach((p) => settingsStore.fetchModels(p.id));
  if (!expandedId.value) {
    expandedId.value = settingsStore.settings.activeProvider || settingsStore.settings.providers[0]?.id || null;
  }
});

/** 新增自定义 OpenAI 兼容厂商并立即选中（列表模式同时展开它） */
function addVendor() {
  const id = `custom-${Date.now()}`;
  settingsStore.settings.providers.push({
    id,
    name: "自定义厂商",
    baseURL: "",
    apiKey: "",
    model: "",
    description: "自定义 OpenAI 兼容厂商",
    models: [],
  });
  settingsStore.setActiveProvider(id);
  settingsStore.saveToServer();
  expandedId.value = id;
  ElMessage.success("已新增厂商，展开配置 API Key 与 Base URL");
}

/** 删除自定义厂商（内置不可删）；若删的是当前厂商则回退到第一个 */
function removeVendor(id: string) {
  const idx = settingsStore.settings.providers.findIndex((p) => p.id === id);
  if (idx === -1) return;
  settingsStore.settings.providers.splice(idx, 1);
  if (settingsStore.settings.activeProvider === id) {
    const first = settingsStore.settings.providers[0];
    if (first) settingsStore.setActiveProvider(first.id);
  }
  if (expandedId.value === id) {
    expandedId.value = settingsStore.settings.activeProvider || null;
  }
  settingsStore.saveToServer();
}
</script>

<style scoped>
.model-tab {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 0;
}
/* #1212：顶部标题+tab 固定，内容区在固定高度内独立滚动 */
.mt-head { flex-shrink: 0; }
.mt-scroll { flex: 1; min-height: 0; overflow-y: auto; padding-right: 4px; }
.mt-top-tabs { display: flex; gap: 4px; margin-top: 10px; }
.mt-top-tabs button {
  padding: 5px 12px; font-size: 12px; color: var(--text-secondary);
  background: transparent; border: 1px solid transparent; border-radius: 6px; cursor: pointer;
}
.mt-top-tabs button:hover { background: var(--bg-hover, var(--bg-secondary)); }
.mt-top-tabs button.on { background: var(--accent, #409eff); color: #fff; }

/* 顶部标题 + 视图切换 + 新增 */
.mt-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.mt-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
}
.mt-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 6px 0 0;
  line-height: 1.6;
  max-width: 560px;
}
.mt-head-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

/* #128：视图切换（分段按钮） */
.mt-view-seg {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  align-self: center;
}
.mt-view-seg button {
  padding: 7px 16px;
  border: none;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.mt-view-seg button + button {
  border-left: 1px solid var(--border);
}
.mt-view-seg button:hover {
  color: var(--accent);
}
.mt-view-seg button.on {
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent);
  font-weight: 600;
}

/* 厂商卡片网格：自适应 2 列，小屏自动单列（卡片模式） */
.vendor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
  gap: 16px;
}

/* 加载/空态文案占据剩余宽度，使右侧刷新按钮始终贴右对齐（VendorConfigCard 内） */
.model-loading,
.model-empty {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  color: var(--text-muted);
}
.model-empty {
  color: var(--warning);
}

/* 新增厂商按钮 */
.vendor-add {
  flex-shrink: 0;
  align-self: center;
  padding: 8px 16px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  background: none;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.vendor-add:hover {
  border-color: var(--accent);
  color: var(--accent);
}

/* 提供商概览（列表模式）：可点击条目 + 展开区（手风琴） */
.provider-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.provider-item {
  display: grid;
  grid-template-columns: 120px 1fr auto auto;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 13px;
}
/* #128：列表模式条目可点击展开；当前使用厂商高亮 */
.provider-item.clickable {
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}
.provider-item.clickable:hover {
  border-color: var(--accent);
}
.provider-item.expanded {
  border-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.05);
}
.provider-current {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent);
  white-space: nowrap;
  justify-self: start;
}
.provider-arrow {
  font-size: 11px;
  color: var(--text-muted);
  transition: transform 0.2s;
  text-align: center;
}
.provider-arrow.open {
  transform: rotate(180deg);
}
.provider-expand {
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--bg-card, var(--bg-secondary));
}
.provider-name { font-weight: 600; color: var(--text-primary); }
.provider-url {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.provider-key {
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--bg-secondary);
  color: var(--text-muted);
  white-space: nowrap;
}
.provider-key.ready {
  color: #1a7f37;
  background: rgba(26, 127, 55, 0.12);
}
/* #128：本地服务（Ollama）徽标——强调色区分，与「待配置」明确区分 */
.provider-key.local {
  color: var(--accent);
  background: rgba(var(--accent-rgb), 0.1);
}

/* #1211：厂商说明改为图标悬浮 */
.mt-tip-btn {
  width: 26px; height: 26px; display: flex; align-items: center; justify-content: center;
  background: transparent; border: none; color: var(--text-muted); cursor: pointer;
  border-radius: 50%; font-size: 15px;
}
.mt-tip-btn:hover { color: var(--accent); background: var(--bg-secondary); }
.mt-tip-content { max-width: 340px; font-size: 12px; line-height: 1.6; }
.mt-tip-content p { margin: 0 0 8px; }
.mt-tip-content p:last-child { margin-bottom: 0; }

.model-tip p {
  margin: 0 0 10px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-secondary);
}
.model-tip p:last-child {
  margin-bottom: 0;
}
.model-tip strong {
  color: var(--text-primary);
}

/* 窄屏：概览条目换行（名称+徽标一行，URL 独占一行） */
@media (max-width: 760px) {
  .provider-item {
    grid-template-columns: 1fr auto auto;
  }
  .provider-url {
    grid-column: 1 / -1;
  }
  .mt-head {
    flex-direction: column;
  }
}

/* #161：anysearch 配置卡 */
.anysearch-card { display: flex; flex-direction: column; gap: 10px; }
.as-label { font-size: 13px; color: var(--text-secondary); font-weight: 600; }
.as-row { display: flex; align-items: center; gap: 10px; }
.as-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 13px;
  font-family: var(--font-mono, monospace);
}
.as-input:focus { outline: none; border-color: var(--accent); }
.as-badge {
  flex-shrink: 0;
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--bg-secondary);
  color: var(--text-muted);
  white-space: nowrap;
}
.as-badge.ready { color: #1a7f37; background: rgba(26, 127, 55, 0.12); }
.as-tip { font-size: 12px; color: var(--text-muted); line-height: 1.6; margin: 0; }
</style>

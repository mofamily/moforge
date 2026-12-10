<template>
  <!--
    #282：两级模型选择——先选厂商，再选该厂商的模型。
    旧实现（#231）把全部厂商的模型平铺在一个下拉里（用户实测 5 厂商共 204 个模型，
    通义千问一家 194 个），找模型要滚很久且不直观。改为「厂商 + 模型」两个并排下拉，
    与设置页「先配置厂商、再配该厂商模型」的流程一致。

    刻意不用 filterable：Element Plus 的 filterable 会渲染可编辑 input，被 360 登录管家 /
    Chrome 密码管理器误判成登录用户名框（#231 踩坑），改普通点击下拉从根上规避。
  -->
  <div class="model-selector-two">
    <span v-if="pendingHint" class="model-pending-hint" :title="pendingHint">{{ pendingHint }}</span>
    <span v-else-if="selectorDisabled" class="model-pending-hint is-locked" title="当前设置为「运行中禁止切换模型」，本轮结束后可选">运行中不许切换</span>
    <el-select
      class="provider-select"
      :model-value="currentProviderId"
      :disabled="selectorDisabled"
      size="small"
      :teleported="true"
      placement="top"
      placeholder="选择厂商"
      popper-class="model-select-popper"
      @update:model-value="onProviderChange"
    >
      <el-option v-for="p in providers" :key="p.id" :label="providerLabel(p)" :value="String(p.id)">
        <div class="provider-opt">
          <span class="provider-opt-name">{{ p.name || p.id }}</span>
          <span v-if="isProviderUnconfigured(p)" class="provider-opt-warn">未配置密钥</span>
        </div>
      </el-option>
    </el-select>

    <el-select
      class="model-select"
      :model-value="currentModelId"
      :disabled="selectorDisabled"
      size="small"
      :teleported="true"
      placement="top"
      :placeholder="modelPlaceholder"
      :loading="isLoading"
      popper-class="model-select-popper"
      @update:model-value="onModelChange"
    >
      <template v-if="currentModels.length">
        <el-option v-for="m in currentModels" :key="m.id" :label="m.name" :value="m.id">
          <div class="model-opt" :title="m.blurb || m.description">
            <div class="model-opt-head">
              <span class="model-opt-name">{{ m.name }}</span>
              <span v-if="m.reasoningEfforts && m.reasoningEfforts.length" class="model-opt-effort" :title="'可选思考强度：' + m.reasoningEfforts.join(' / ')">思考 {{ m.reasoningEfforts.join('/') }}</span>
              <span class="model-opt-modality" :class="m.vision ? 'is-multi' : 'is-text'">{{ m.vision ? '多模态' : '文本' }}</span>
              <span class="model-opt-ctx">上下文 {{ formatTokens(m.contextWindow) }}<em class="model-opt-src" :class="{ 'is-fallback': !m.contextFromProvider && (!m.contextWindowSource || m.contextWindowSource === 'fallback') }">{{ m.contextFromProvider ? '目录' : sourceTag(m.contextWindowSource) }}</em></span>
            </div>
            <div v-if="m.blurb" class="model-opt-desc">{{ m.blurb }}</div>
          </div>
        </el-option>
      </template>
    </el-select>

    <button
      class="model-refresh"
      type="button"
      :title="'重新拉取「' + (activeProvider?.name || activeProvider?.id || '当前厂商') + '」的模型列表'"
      :disabled="isLoading || !currentProviderId"
      @click="onRefresh"
    >↻</button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { describeModel, formatTokens } from "../config/modelCatalog";
import { useSettingsStore } from "../stores/settings";

/** 下拉选项：模型 id 与展示名（来自远端 /v1/models 的 id/name） */
interface ModelOption {
  id: string;
  name: string;
}

/**
 * 模型选择器（#282 两级）：厂商下拉 + 该厂商模型下拉。
 *
 * props 保留旧签名（modelId / models），作为「当前厂商」缓存不可用时的回退，兼容父组件。
 * emits：select 值仍为 `厂商ID::模型ID`，父组件据此同时切 activeProvider 与 model（下游链路不变）。
 */
const props = defineProps<{
  modelId: string;
  models: ModelOption[];
  /** #1209-b：父组件传入的运行态，驱动「会话内切换模型」策略 */
  running?: boolean;
}>();
const emit = defineEmits<{ select: [value: string] }>();
const settingsStore = useSettingsStore();
const switchPolicy = computed(() => settingsStore.settings?.modelSwitchPolicy || "next");
const isRunning = computed(() => !!props.running);
const selectorDisabled = computed(() => isRunning.value && switchPolicy.value === "disabled");
const pendingSelect = ref<string | null>(null);
const pendingHint = computed(() => (pendingSelect.value ? "已选模型，本轮结束后生效" : ""));

const providers = computed<any[]>(() => (settingsStore.settings?.providers || []).filter((p: any) => p && p.id));
const activeProvider = computed(() => settingsStore.activeProvider);

const currentProviderId = computed(() => String(activeProvider.value?.id || ""));
const currentModelId = computed(() => String(activeProvider.value?.model || props.modelId || ""));
const isLoading = computed(() => (currentProviderId.value ? settingsStore.isModelLoading(currentProviderId.value) : false));

function providerLabel(p: any): string {
  return `${p.name || p.id}${isProviderUnconfigured(p) ? "（未配置密钥）" : ""}`;
}

function isProviderUnconfigured(p: any): boolean {
  const isLocal = /^ollama(?:-|$)/i.test(String(p.id || "")) || p.apiKey === "ollama";
  return !isLocal && p.keyConfigured === false;
}

/**
 * 当前厂商的可选模型。
 * 优先用该厂商自身缓存的 models（fetchModels 写入）；缓存为空时退回父组件传入的当前厂商模型表。
 * 严格遵守 #232 修正：绝不拿别家厂商的模型来填。
 */
const currentModels = computed(() => {
  const p = activeProvider.value;
  if (!p) return [];
  const list: ModelOption[] = Array.isArray(p.models) && p.models.length
    ? p.models.map((m: any) => ({
        id: String(m.id ?? m),
        name: String(m.name ?? m.id ?? m),
        contextWindow: Number(m.contextWindow) > 0 ? Number(m.contextWindow) : undefined,
        reasoningEfforts: Array.isArray(m.reasoningEfforts) && m.reasoningEfforts.length ? m.reasoningEfforts.map(String) : undefined,
      }))
    : (props.models || []);
  const out = list.map((m) => {
    const info = describeModel(m.id, m.name);
    const providerContext = Number((m as any).contextWindow) > 0 ? Number((m as any).contextWindow) : undefined;
    return {
      ...info,
      id: m.id,
      contextWindow: providerContext ?? info.contextWindow,
      contextFromProvider: providerContext !== undefined,
      reasoningEfforts: (m as any).reasoningEfforts,
    };
  });
  // #232 修正：当前 model 可能是用户手填、不在缓存里；补一条同名选项保证选中态可渲染。
  const cur = currentModelId.value;
  if (cur && !out.some((m) => m.id === cur)) {
    out.unshift({ ...describeModel(cur, cur), id: cur });
  }
  return out;
});

const modelPlaceholder = computed(() => {
  if (!currentProviderId.value) return "先选厂商";
  if (isLoading.value) return "加载模型中…";
  return "选择模型";
});

/**
 * #282 + #231：缓存优先、缺失才实时拉取。
 * 切厂商时若该厂商 models 缓存为空则触发 fetchModels（后台拉取，不阻塞选中态展示）。
 */
watch(() => currentProviderId.value, (pid) => {
  if (!pid) return;
  const p = providers.value.find((x: any) => x.id === pid);
  if (p && !(Array.isArray(p.models) && p.models.length)) {
    void settingsStore.fetchModels(pid);
  }
});

/** #1209-b：next=排队到本轮结束；realtime=立即生效；disabled 已在 UI 锁住。 */
function applySelect(value: string) {
  if (isRunning.value && switchPolicy.value === "next") {
    pendingSelect.value = value;
    return;
  }
  // #1209-审查：realtime + 运行中 + 跨窗口档位差异 → 先弹一次确认，避免已裁剪历史与新窗口错配。
  if (isRunning.value && switchPolicy.value === "realtime") {
    if (!confirmCrossWindow(value)) return;
  }
  emit("select", value);
}

/**
 * #1209-审查：新旧模型窗口跨档时同步确认。
 * 返回 true=同档/无窗口数据，由 applySelect 直接 emit；返回 false=已弹窗，
 * emit 交给确认回调：确认→立即切；取消→排队到本轮结束（比直接丢弃更符合用户意图）。
 * 取不到任一可信窗口值时直接放行，避免聚合网关统一标称值造成误报。
 */
function confirmCrossWindow(value: string): boolean {
  const newModelId = String(value || "").split("::")[1] || "";
  if (!newModelId) return true;
  const oldWin = Number(settingsStore.effectiveContextWindow) || 0;
  // #1210 审查 P2：describeModel 会查内置目录 + fetchModels 灌入的 modelMeta/runtime 缓存，
  // 两者覆盖"已拉过元数据"的厂商窗口；未拉过时返回兜底值，此时不拦以免误报。
  const newWin = Number(describeModel(newModelId)?.contextWindow) || 0;
  if (oldWin <= 0 || newWin <= 0) return true;
  const tierOf = (w: number) => (w < 64_000 ? "small" : w < 200_000 ? "mid" : "large");
  if (tierOf(oldWin) === tierOf(newWin)) return true;
  ElMessageBox.confirm(
    `当前模型上下文窗口约 ${formatTokens(oldWin)}，目标模型约 ${formatTokens(newWin)}。运行中实时切换可能让已按旧窗口裁剪的历史与新窗口不匹配、占用显示跳变。`,
    "跨窗口切换模型",
    { confirmButtonText: "立即切换", cancelButtonText: "改为下一条生效", type: "warning" },
  )
    .then(() => emit("select", value))
    .catch(() => {
      // #1209-审查：弹窗期间本轮可能已结束（running true→false 已被 watch 消费），
      // 此时排队会残留到「再下一轮」才生效，比用户点的「下一条生效」晚一轮。
      // 若已空闲，直接生效即等价于下一条消息使用新模型。
      if (isRunning.value) pendingSelect.value = value;
      else emit("select", value);
    });
  return false; // emit 交给 confirm 回调；下方 applySelect 不再 emit
}
function onProviderChange(pid: unknown) {
  if (pid == null) return;
  const id = String(pid);
  const target = providers.value.find((p: any) => p.id === id);
  if (target) {
    if (isProviderUnconfigured(target)) {
      ElMessage.warning(`「${target.name || target.id}」尚未配置 API Key，请到「设置 → 厂商」补全后再发送`);
    }
    // 缓存缺失时触发拉取（watch 已覆盖，这里再兜一次，确保点击路径也触发）
    if (!(Array.isArray(target.models) && target.models.length)) void settingsStore.fetchModels(id);
    // 切厂商即上抛「新厂商 :: 该厂商当前模型」，一步完成 activeProvider + model 切换。
    // 必须始终带 `::` 分隔符：新加的自定义厂商 model 为空，若退化为裸 id，
    // 下游 onModelChange 会把它当 modelId 写进「当前」厂商（污染模型且没切厂商）。
    // 空 model 时 emit `id::`，下游 setActiveModel("") 清空模型，由 fetchModels 补候选。
    const model = String(target.model || "");
    applySelect(`${id}::${model}`);
  }
}

function onModelChange(mid: unknown) {
  if (mid == null) return;
  applySelect(`${currentProviderId.value}::${String(mid)}`);
}

watch(
  () => props.running,
  (running, was) => {
    if (was && !running && pendingSelect.value) {
      const value = pendingSelect.value;
      pendingSelect.value = null;
      // #1209-审查：若排队期间策略被改成 disabled，本轮结束时不再补发，直接丢弃，避免残留到下一轮。
      if (switchPolicy.value === "disabled") return;
      emit("select", value);
    }
  },
);

function onRefresh() {
  if (!currentProviderId.value) return;
  void settingsStore.fetchModels(currentProviderId.value, true);
  ElMessage.info("正在重新拉取模型列表…");
}

/** #197：窗口数值出处徽标——官方接口 / 兼容接口 / 手填 / 统一兜底。 */
function sourceTag(s?: string): string {
  if (s === "official") return "官方";
  if (s === "runtime") return "接口";
  if (s === "override") return "手填";
  return "兜底";
}
</script>

<style scoped>
.model-pending-hint {
  font-size: 10px; color: var(--accent, #409eff); white-space: nowrap; align-self: center;
}
.model-selector-two {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.provider-select {
  width: 132px;
}
.model-select {
  width: 168px;
}
.model-refresh {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
}
.model-refresh:hover:not(:disabled) {
  color: var(--accent);
  border-color: var(--accent);
}
.model-refresh:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.provider-opt,
.model-opt {
  display: flex;
  align-items: center;
  gap: 6px;
}
.provider-opt-name {
  font-size: 13px;
  color: var(--text-primary);
}
.provider-opt-warn {
  margin-left: auto;
  font-size: 10px;
  color: var(--warning);
}
.model-opt {
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  padding: 2px 0;
  max-width: 380px;
}
.model-opt-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.model-opt-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.model-opt-modality {
  flex-shrink: 0;
  font-size: 10px;
  line-height: 1;
  padding: 1px 6px;
  border-radius: 999px;
  font-weight: 600;
}
.model-opt-modality.is-text {
  background: rgba(205, 214, 244, 0.1);
  color: var(--text-secondary);
}
.model-opt-modality.is-multi {
  background: rgba(var(--accent-rgb), 0.16);
  color: var(--accent);
}
.model-opt-effort {
  flex-shrink: 0;
  font-size: 10px;
  line-height: 1;
  padding: 1px 6px;
  border-radius: 999px;
  font-weight: 600;
  background: rgba(155, 187, 157, 0.16);
  color: var(--text-secondary);
}
.model-opt-ctx {
  margin-left: auto;
  flex-shrink: 0;
  font-size: 10px;
  color: var(--text-muted);
  white-space: nowrap;
}
.model-opt-desc {
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.model-opt-src { font-style: normal; margin-left: 4px; opacity: .8; }
.model-opt-src.is-fallback { color: var(--warning); }
</style>

<style>
.model-select-popper .el-select-dropdown__item {
  height: auto;
  white-space: normal;
  padding: 6px 12px;
}
.model-select-popper .el-select-group__title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
}
</style>

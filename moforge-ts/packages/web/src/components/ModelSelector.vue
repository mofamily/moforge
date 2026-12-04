<template>
  <!--
    #231/P03+P04：厂商 + 模型一步切换。
    刻意**不用 filterable**：Element Plus 的 filterable 会渲染一个可编辑 input，
    被 360 登录管家 / Chrome 密码管理器误判成「登录用户名框」，弹出已保存账号列表，
    看起来就像把模型选择做成了账号密码输入框。改成普通点击展开的下拉后，
    页面上不再有可编辑输入框，误判从根上消失（比 new-password 之类的抑制标记更可靠）。
  -->
  <el-select
    class="model-selector"
    :model-value="currentValue"
    size="small"
    :teleported="true"
    placement="top"
    placeholder="选择模型"
    popper-class="model-select-popper"
    @update:model-value="onChange"
  >
    <el-option-group v-for="p in providers" :key="p.id" :label="groupLabel(p)">
      <el-option
        v-for="m in providerModels(p)"
        :key="`${p.id}::${m.id}`"
        :label="m.name"
        :value="`${p.id}::${m.id}`"
      >
        <div class="model-opt" :title="m.blurb || m.description">
          <div class="model-opt-head">
            <span class="model-opt-vendor">{{ p.name || p.id }}</span>
            <span class="model-opt-name">{{ m.name }}</span>
            <span v-if="m.reasoningEfforts && m.reasoningEfforts.length" class="model-opt-effort" :title="'可选思考强度：' + m.reasoningEfforts.join(' / ')">思考 {{ m.reasoningEfforts.join('/') }}</span>
            <span class="model-opt-modality" :class="m.vision ? 'is-multi' : 'is-text'">{{ m.vision ? '多模态' : '文本' }}</span>
            <span class="model-opt-ctx">上下文 {{ formatTokens(m.contextWindow) }}<em class="model-opt-src" :class="{ 'is-fallback': !m.contextFromProvider && (!m.contextWindowSource || m.contextWindowSource === 'fallback') }">{{ m.contextFromProvider ? '目录' : sourceTag(m.contextWindowSource) }}</em></span>
          </div>
          <div v-if="m.blurb" class="model-opt-desc">{{ m.blurb }}</div>
        </div>
      </el-option>
    </el-option-group>
  </el-select>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElMessage } from "element-plus";
import { describeModel, formatTokens } from "../config/modelCatalog";
import { useSettingsStore } from "../stores/settings";

/** 下拉选项：模型 id 与展示名（来自远端 /v1/models 的 id/name） */
interface ModelOption {
  id: string;
  name: string;
}

/**
 * 模型选择器 —— 普通点击下拉，按厂商分组，可一步切换到任意厂商下的任意模型。
 *
 * props：
 * - modelId / models：保留旧签名（当前厂商的模型列表），作为厂商数据不可用时的回退。
 * emits：
 * - select：值为 `厂商ID::模型ID`；父组件据此同时切 activeProvider 与 model。
 */
const props = defineProps<{
  modelId: string;
  models: ModelOption[];
}>();

const emit = defineEmits<{ select: [value: string] }>();
const settingsStore = useSettingsStore();

const providers = computed<any[]>(() => (settingsStore.settings?.providers || []).filter((p: any) => p && p.id));

function groupLabel(p: any): string {
  // #232 审核修正：前端 loadFromServer() 会**清空内存里的 apiKey**（只保留服务端下发的 keyConfigured），
  // 所以 `!p.apiKey` 对**所有**厂商恒为 true → 已正确配好密钥的厂商也被标成「未配置密钥」；
  // 且 ProviderConfig 里根本没有 provider 字段，ollama 豁免是死代码。
  // 正确信号：服务端下发的 keyConfigured；本地模型按 id / 键值判定豁免。
  const isLocal = /ollama/i.test(String(p.id || "")) || p.apiKey === "ollama";
  const keyState = !isLocal && p.keyConfigured === false ? "（未配置密钥）" : "";
  return `${p.name || p.id}${keyState}`;
}

/**
 * 厂商下可选模型。
 * #232 审核修正：旧实现的兜底 `list.length ? list : (props.models || [])` 会让**没有模型配置的厂商
 * 列出当前激活厂商的模型** —— 自定义厂商（model 为空）下拉里赫然是别家的模型；
 * 选中后会给该厂商发一个它不认识的模型 → 404/400。兜底必须按厂商自身取值。
 */
function providerModels(p: any) {
  const list: ModelOption[] = Array.isArray(p.models) && p.models.length
    ? p.models.map((m: any) => ({
        id: String(m.id ?? m),
        name: String(m.name ?? m.id ?? m),
        // 墨桥等接入方写入的目录声明：上下文窗口 + 思考强度档位
        contextWindow: Number(m.contextWindow) > 0 ? Number(m.contextWindow) : undefined,
        reasoningEfforts: Array.isArray(m.reasoningEfforts) && m.reasoningEfforts.length ? m.reasoningEfforts.map(String) : undefined,
      }))
    : p.model ? [{ id: String(p.model), name: String(p.model) }] : [];
  // 仅当这个厂商**就是**当前激活厂商时，才允许退回父组件传入的（当前厂商）模型表。
  const source = list.length
    ? list
    : (p.id === settingsStore.activeProvider?.id ? (props.models || []) : []);
  const out = source.map((m) => {
    const info = describeModel(m.id, m.name);
    const providerContext = Number((m as any).contextWindow) > 0 ? Number((m as any).contextWindow) : undefined;
    return {
      ...info,
      // 目录声明（厂商自带）优先于内置目录/元数据的兜底推断
      contextWindow: providerContext ?? info.contextWindow,
      contextFromProvider: providerContext !== undefined,
      reasoningEfforts: (m as any).reasoningEfforts,
    };
  });
  // #232 审核修正：当前激活厂商的 model 可能是用户在设置页**手填**的、不在 models 缓存里；
  // 若它不在选项集合中，Element Plus 找不到对应 option，输入框会直接显示
  // `厂商::模型` 这种内部串。这里补一条同名选项，保证选中态可渲染。
  const active = settingsStore.activeProvider;
  const cur = active?.model || props.modelId;
  if (active?.id === p.id && cur && !out.some((m) => m.id === cur)) {
    out.push(describeModel(cur, cur));
  }
  return out;
}

const currentValue = computed(() => {
  const active = settingsStore.activeProvider;
  // #232 审核修正：option 的 value 一律是 `${厂商ID}::${模型ID}`；
  // 旧实现在无激活厂商时返回**裸 modelId**（格式不一致 → Element Plus 找不到对应 option，
  // 输入框直接显示内部串）。统一返回空串（显示 placeholder）。
  if (!active?.id) return "";
  return `${active.id}::${active.model || props.modelId}`;
});

/** #197：窗口数值出处徽标——官方接口 / 兼容接口 / 手填 / 统一兜底。 */
function sourceTag(s?: string): string {
  if (s === "official") return "官方";
  if (s === "runtime") return "接口";
  if (s === "override") return "手填";
  return "兜底";
}

function onChange(v: unknown) {
  if (v == null) return;
  const raw = String(v);
  // #232 审核修正：厂商未配置 API Key 时，选中它会让用户卡在一个「发不出消息」的厂商上
  // （发送时才由 useAgent 拦截）。这里在切换当下就给出明确提示。
  const sep = raw.indexOf("::");
  const pid = sep > 0 ? raw.slice(0, sep) : "";
  const target = providers.value.find((p: any) => p.id === pid);
  if (target) {
    const isLocal = /ollama/i.test(String(target.id || "")) || target.apiKey === "ollama";
    if (!isLocal && target.keyConfigured === false) {
      ElMessage.warning(`「${target.name || target.id}」尚未配置 API Key，请到「设置 → 厂商」补全后再发送`);
    }
  }
  emit("select", raw);
}
</script>

<style scoped>
.model-selector {
  width: 220px;
}
.model-opt {
  display: flex;
  flex-direction: column;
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
.model-opt-vendor {
  flex-shrink: 0;
  font-size: 10px;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(var(--accent-rgb), 0.1);
  color: var(--text-secondary);
  font-weight: 600;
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

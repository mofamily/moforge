<template>
  <el-select
    class="model-selector"
    :model-value="modelId"
    size="small"
    filterable
    :teleported="true"
    placement="top"
    placeholder="选择模型"
    popper-class="model-select-popper"
    @update:model-value="onChange"
  >
    <el-option
      v-for="m in enriched"
      :key="m.id"
      :label="m.name"
      :value="m.id"
    >
      <div class="model-opt" :title="m.blurb || m.description">
        <div class="model-opt-head">
          <span v-if="m.vendor && m.vendor !== '未知'" class="model-opt-vendor">{{ m.vendor }}</span>
          <span class="model-opt-name">{{ m.name }}</span>
          <span class="model-opt-modality" :class="m.vision ? 'is-multi' : 'is-text'" :title="m.vision ? '支持文本 + 图像输入（多模态）' : '仅支持文本输入'">{{ m.vision ? '多模态' : '文本' }}</span>
          <span class="model-opt-ctx" :title="sourceHint(m.contextWindowSource)">上下文 {{ formatTokens(m.contextWindow) }}<em class="model-opt-src" :class="{ 'is-fallback': !m.contextWindowSource || m.contextWindowSource === 'fallback' }">{{ sourceTag(m.contextWindowSource) }}</em></span>
        </div>
        <div v-if="m.blurb" class="model-opt-desc">{{ m.blurb }}</div>
      </div>
    </el-option>
  </el-select>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { describeModel, formatTokens } from "../config/modelCatalog";

/** 下拉选项：模型 id 与展示名（来自远端 /v1/models 的 id/name） */
interface ModelOption {
  id: string;
  name: string;
}

/**
 * 模型选择器 — 可搜索的受控下拉框（Element Plus el-select + filterable），选中后向上 emit select。
 *
 * 相比原生 select，这里支持：① 输入关键字实时过滤模型；② 向上弹出（输入卡在页面底部，避免下拉被裁切）；
 * ③ 每个选项展示「名称 + 一句话简介 + 厂商/上下文窗口」，并对已知模型补齐人话介绍（对标第三方 Agent 的模型卡片）。
 *
 * props：
 * - modelId: string 当前选中模型 id。
 * - models: ModelOption[] 可选模型列表（id + name）。
 * emits：
 * - select 选中变化（携带模型 id）。
 */
const props = defineProps<{
  modelId: string;
  models: ModelOption[];
}>();

const emit = defineEmits<{ select: [value: string] }>();

/** 把远端裸 id/name  enrichment 成本地目录里的可读介绍（未知模型走启发式兜底） */
const enriched = computed(() =>
  (props.models || []).map((m) => describeModel(m.id, m.name)),
);

/** #197：窗口数值出处徽标——官方接口 / 兼容接口 / 手填 / 统一兜底。 */
function sourceTag(s?: string): string {
  if (s === "official") return "官方";
  if (s === "runtime") return "接口";
  if (s === "override") return "手填";
  return "兜底";
}

function sourceHint(s?: string): string {
  if (s === "official") return "来自百炼官方 /api/v1/models（已写入 model_meta 表）";
  if (s === "runtime") return "来自厂商 /v1/models 回传（已写入 model_meta 表）";
  if (s === "override") return "用户在设置中手动覆盖";
  return "接口未取到窗口，使用全局统一兜底档位";
}

/** 受控回调：el-select 的 update:model-value 值类型宽松，统一归一为字符串 id 上抛 */
function onChange(v: unknown) {
  if (v == null) return;
  emit("select", String(v));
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
/* #52：厂商标签移到模型名左侧（徽章形态），上下文贴最右，一行放完 */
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
.model-opt-vision {
  flex-shrink: 0;
  font-size: 10px;
  line-height: 1;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(var(--accent-rgb), 0.14);
  color: var(--accent);
  font-weight: 600;
}
/* 模态描述徽章：文本（仅文本）/ 多模态（文本+图像） */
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
.model-opt-ctx {
  margin-left: auto;
  flex-shrink: 0;
  font-size: 10px;
  color: var(--text-muted);
  white-space: nowrap;
}
/* #52：简介仅在模型有真实介绍（blurb）时渲染，单行省略避免选项过高 */
.model-opt-desc {
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>

<style>
/* 下拉面板比输入框更宽，给简介留出空间（Element Plus popper 为全局节点，需非 scoped 样式） */
.model-select-popper .el-select-dropdown__item {
  height: auto;
  white-space: normal;
  padding: 6px 12px;
}
.model-opt-src {
  font-style: normal;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  margin-left: 4px;
  background: rgba(var(--accent-rgb), 0.14);
  color: var(--accent);
}
.model-opt-src.is-fallback {
  background: var(--bg-input);
  color: var(--text-muted);
}
</style>

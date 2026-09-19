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
      <div class="model-opt" :title="m.description">
        <div class="model-opt-head">
          <span class="model-opt-name">{{ m.name }}</span>
          <span v-if="m.vision" class="model-opt-vision" title="支持图像输入">视觉</span>
        </div>
        <div class="model-opt-desc">{{ m.description }}</div>
        <div class="model-opt-meta">
          <span class="model-opt-vendor">{{ m.vendor }}</span>
          <span class="model-opt-ctx">上下文 {{ formatTokens(m.contextWindow) }}</span>
        </div>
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
  gap: 2px;
  padding: 2px 0;
  max-width: 320px;
}
.model-opt-head {
  display: flex;
  align-items: center;
  gap: 6px;
}
.model-opt-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.model-opt-vision {
  font-size: 10px;
  line-height: 1;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(var(--accent-rgb), 0.14);
  color: var(--accent);
  font-weight: 600;
}
.model-opt-desc {
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.4;
  /* 简介最多两行，超出省略，避免下拉过长 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.model-opt-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  color: var(--text-muted);
}
.model-opt-vendor {
  font-weight: 600;
}
.model-opt-ctx {
  margin-left: auto;
}
</style>

<style>
/* 下拉面板比输入框更宽，给简介留出空间（Element Plus popper 为全局节点，需非 scoped 样式） */
.model-select-popper .el-select-dropdown__item {
  height: auto;
  white-space: normal;
  padding: 8px 12px;
}
</style>

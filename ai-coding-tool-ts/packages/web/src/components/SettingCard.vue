<template>
  <section class="setting-card">
    <!-- #48 修复：原 `v-if="title || desc || $slots.header"` 把「插槽是否存在」写进条件。
         $slots 的判定落在**父组件渲染作用域**，当父级是 v-for + 插槽内再套 v-if/v-else
         （见 SettingsModelTab 厂商卡：无 title/desc、仅有 #header 槽、槽内含 isBuiltin ? 内置标签 : 删除按钮），
         Vue 3.5 的 block 树在锚点追踪时会拿到已被置空的旧 vnode → 打开设置面板即抛
         `Cannot read properties of null (reading 'subTree')`（patchElement 栈）。
         改为「结构恒定 + 用 $slots 只决定头部的显隐外壳」，避免把插槽存在性作为整体分支。 -->
    <header v-if="title || desc || hasHeaderSlot || mode" class="sc-header">
      <div class="sc-header-main">
        <slot name="header">
          <h4 v-if="title" class="sc-title">{{ title }}</h4>
          <p v-if="desc" class="sc-desc">{{ desc }}</p>
        </slot>
      </div>
      <!-- #221：生效模式标签。instant=即时生效（改完自动落盘）；save=保存后生效（需点「保存」）。
           mode 是稳定 prop，不参与 #48 的插槽存在性分支，故不会重新引入锚点竞态。 -->
      <span v-if="mode" class="sc-mode" :class="'sc-mode-' + mode" :title="modeHint">{{ modeLabel }}</span>
    </header>
    <div class="sc-body">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, useSlots } from "vue";

/**
 * SettingCard —— 设置页通用卡片容器
 * 参考 墨坊 / 现代 macOS 设置：圆角卡片、顶部标题区、内容区分行。
 * #221：新增 mode 生效模式标签（instant 即时生效 / save 保存后生效），让用户一眼知道哪些项需点保存。
 */
const props = defineProps<{ title?: string; desc?: string; mode?: "instant" | "save" }>();

/**
 * 是否存在具名 header 插槽。用 `useSlots()` 取一次并暴露为布尔，
 * 供模板在稳定作用域内判断，避免直接在 v-if 里读 `$slots` 造成的锚点竞态（见模板注释 #48）。
 */
const hasHeaderSlot = computed(() => !!useSlots().header);

/** #221：模式标签文案与悬浮解释。 */
const modeLabel = computed(() => (props.mode === "save" ? "保存后生效" : "即时生效"));
const modeHint = computed(() =>
  props.mode === "save"
    ? "修改后需点击下方「保存」按钮才生效，并写入配置文件"
    : "修改后立即生效，并自动写入配置文件（无需点保存）"
);
</script>

<style scoped>
.setting-card {
  background: var(--bg-card, var(--bg-secondary));
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: var(--shadow-card, 0 2px 12px rgba(0, 0, 0, 0.06));
}
.sc-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border);
}
.sc-header-main {
  flex: 1;
  min-width: 0;
}
/* #221：生效模式标签——即时=中性绿，保存=琥珀（与风险/状态标签同一套色板）。 */
.sc-mode {
  flex-shrink: 0;
  margin-top: 2px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  padding: 4px 8px;
  border-radius: 6px;
  white-space: nowrap;
  cursor: help;
}
.sc-mode-instant {
  color: #1a7f37;
  background: rgba(26, 127, 55, 0.12);
}
.sc-mode-save {
  color: #9a6700;
  background: rgba(154, 103, 0, 0.14);
}
.sc-title {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
  letter-spacing: -0.2px;
}
.sc-desc {
  font-size: 12px;
  color: var(--text-muted);
  margin: 4px 0 0;
  line-height: 1.5;
}
/* 卡片内容区统一内边距：此前为 0，导致不使用 SettingRow 的自定义块
   （单选列表 / 命令表 / 说明文字等）贴着卡片边缘，观感破碎。 */
.sc-body {
  display: flex;
  flex-direction: column;
  padding: 12px 20px 18px;
}
/* SettingRow 自带 14px 20px 内边距；卡片 body 已提供水平 20px 留白，
   这里让行「反向撑满」到卡片边缘，避免双倍留白：
   - 行内文字仍落在 20px 处，与卡片标题左对齐；
   - 行分隔线 / hover 高亮保持通栏（与改动前一致）。 */
.sc-body :deep(.setting-row) {
  margin-left: -20px;
  margin-right: -20px;
}
</style>

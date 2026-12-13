<template>
  <div class="memory-tab">
    <!-- 顶部 tab：记忆中心 / 向量库（与权限页顶部 tab 风格一致，2026-12-12 用户需求） -->
    <div class="mt-viewbar">
      <button
        v-for="t in tabs"
        :key="t.id"
        class="mt-viewtab"
        :class="{ active: activeTab === t.id }"
        @click="activeTab = t.id"
      >
        {{ t.label }}
      </button>
    </div>

    <!-- v-show 保留两卡状态，避免切来切去重复请求 -->
    <div v-show="activeTab === 'memory'" class="mt-pane">
      <SettingCard title="记忆中心" desc="一眼看清 Agent 记住了什么：偏好摘要、全局 / 项目 / 会话分层与召回链路">
        <div class="memory-body">
          <MemoryPanel />
        </div>
      </SettingCard>
    </div>
    <div v-show="activeTab === 'rag'" class="mt-pane">
      <SettingCard title="向量库（zvec RAG）" desc="同一套向量库同时存放全局记忆、会话轮次、任务步骤与代码索引；集合按用途分类标注，可手动触发代码库索引">
        <RagViewer />
      </SettingCard>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import MemoryPanel from "./MemoryPanel.vue";
import SettingCard from "./SettingCard.vue";
import RagViewer from "./RagViewer.vue";

/** 记忆页 tab：记忆中心 / 向量库（2026-12-12，替代上下堆叠两卡） */
const tabs = [
  { id: "memory", label: "记忆中心" },
  { id: "rag", label: "向量库" },
];
const activeTab = ref("memory");
</script>

<style scoped>
.memory-tab { display: flex; flex-direction: column; gap: 14px; }
/* 顶部 tab 条 */
.mt-viewbar { display: flex; gap: 4px; }
.mt-viewtab {
  font-size: 12px;
  padding: 5px 14px;
  border: 1px solid var(--border);
  border-radius: 6px 6px 0 0;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
}
.mt-viewtab.active {
  background: var(--bg-card);
  color: var(--accent);
  font-weight: 600;
}
.mt-pane { display: flex; flex-direction: column; }
/* SettingCard 的 .sc-body 已统一提供内边距，这里不再重复，避免双倍留白 */
.memory-body {
  padding: 0;
}
</style>

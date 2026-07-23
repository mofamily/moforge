<template>
  <div class="global-hitl" v-if="hasGrants">
    <!-- M1 去重：中断卡统一由对话区 ChatPanelV3 内联渲染（问题3/§4.3，覆盖 run 直接模式与
         计划步骤两种中断），此处不再重复渲染，仅保留「信任授权」管理面板。 -->

    <!-- 信任管理（§4.8.2）：列出「记住的授权」，可一键收回 -->
    <div class="trust-mgmt">
      <button class="tm-toggle" @click="open = !open">
        信任授权（{{ agent.trustGrants.value.length }}）{{ open ? '▾' : '▸' }}
      </button>
      <div v-if="open" class="tm-body">
        <p v-if="agent.trustGrants.value.length === 0" class="tm-empty">
          暂无记住的授权。下次确认工具时勾选「记住此授权」后会出现在这里。
        </p>
        <div v-for="g in agent.trustGrants.value" :key="g.id" class="tm-row">
          <span class="tm-tool">{{ g.toolName }}</span>
          <span class="tm-risk" :class="`risk-${g.riskClass}`">{{ g.riskClass }}</span>
          <button class="tm-revoke" @click="agent.revokeTrustGrant(g.toolName, g.riskClass)">收回</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useAgent } from "../composables/useAgent";

/**
 * 全局 HITL 兜底区（§4.8.2）：「信任授权」管理面板，列出本会话记住的授权并可收回。
 * M1 去重：中断卡已统一由对话区 ChatPanelV3 内联渲染（问题3/§4.3，覆盖 run 直接模式与计划步骤
 * 两种中断），本组件不再渲染任何中断卡，仅保留信任管理，避免同一中断卡多处重复。
 */
const agent = useAgent();
const open = ref(false);

const hasGrants = computed(() => agent.trustGrants.value.length > 0);

onMounted(() => {
  // 进入页面即拉取一次授权列表，供信任管理面板展示
  agent.fetchTrustGrants();
});
</script>

<style scoped>
.global-hitl {
  position: fixed;
  right: 16px;
  bottom: 16px;
  width: 340px;
  max-width: calc(100vw - 32px);
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.trust-mgmt {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-primary);
  padding: 8px 10px;
}
.tm-toggle {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
  background: transparent;
  border: none;
  cursor: pointer;
  padding: 0;
}
.tm-body {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tm-empty {
  font-size: 10px;
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 0;
}
.tm-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}
.tm-tool {
  font-weight: 600;
  color: var(--text-primary);
}
.tm-risk {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 3px;
}
.risk-dangerous { color: #fecaca; background: rgba(239, 68, 68, 0.18); }
.risk-risky { color: #fde68a; background: rgba(251, 191, 36, 0.14); }
.risk-safe { color: #bbf7d0; background: rgba(34, 197, 94, 0.14); }
.tm-revoke {
  margin-left: auto;
  font-size: 10px;
  padding: 2px 8px;
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 4px;
  background: rgba(239, 68, 68, 0.12);
  color: var(--danger);
  cursor: pointer;
}
</style>

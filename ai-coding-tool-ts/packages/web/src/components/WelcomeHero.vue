<template>
  <div class="welcome-hero">
    <div class="welcome-logo">
      <svg width="48" height="48" viewBox="0 0 64 64" fill="none">
        <circle cx="32" cy="32" r="30" fill="var(--accent)" opacity="0.15" />
        <circle cx="32" cy="32" r="24" fill="var(--accent)" opacity="0.25" />
        <rect x="18" y="22" width="28" height="24" rx="4" fill="var(--accent)" />
        <circle cx="42" cy="28" r="4" fill="var(--bg-card)" />
        <circle cx="42" cy="38" r="4" fill="var(--bg-card)" />
        <path d="M30 44 L30 52 L38 52 L38 44" stroke="var(--bg-card)" stroke-width="3" fill="none" />
      </svg>
    </div>
    <h1 class="welcome-title">{{ title }}</h1>
    <p class="welcome-subtitle">{{ subtitle }}</p>

    <div v-if="modes.length" class="mode-switcher">
      <button
        v-for="m in modes"
        :key="m.id"
        class="mode-btn"
        :class="{ active: currentMode === m.id }"
        @click="$emit('update:mode', m.id)"
      >
        {{ m.label }}
      </button>
    </div>

    <div v-if="quickActions.length" class="quick-actions">
      <button
        v-for="a in quickActions"
        :key="a.id"
        class="quick-action-chip"
        @click="$emit('action', a.id)"
      >
        {{ a.label }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
interface ModeOption {
  id: string;
  label: string;
}

interface QuickAction {
  id: string;
  label: string;
}

/**
 * 欢迎英雄区 — 空聊天时的首屏引导：标题/副标题、模式切换、快捷操作入口。
 *
 * props：title / subtitle / modes / currentMode / quickActions（均可选）。
 * emits：update:mode（切换模式）、action（点击快捷操作）。
 */
defineProps<{
  title?: string;
  subtitle?: string;
  modes?: ModeOption[];
  currentMode?: string;
  quickActions?: QuickAction[];
}>();

defineEmits<{
  "update:mode": [mode: string];
  action: [id: string];
}>();
</script>

<style scoped>
.welcome-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 100px;
  padding-bottom: 32px;
  text-align: center;
}

.welcome-logo {
  margin-bottom: var(--space-xl);
  animation: float 3s ease-in-out infinite;
}

.welcome-title {
  font-size: 28px;
  font-weight: 700;
  color: var(--text-primary);
  margin-bottom: var(--space-sm);
  letter-spacing: -0.5px;
}

.welcome-subtitle {
  font-size: 14px;
  color: var(--text-muted);
  margin-bottom: var(--space-xl);
}

.mode-switcher {
  display: flex;
  gap: 4px;
  margin-bottom: var(--space-xl);
  background: var(--bg-input);
  border-radius: var(--radius-pill);
  padding: 3px;
}

.mode-btn {
  padding: 6px 18px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.2s;
}

.mode-btn.active {
  background: var(--accent);
  color: var(--bg-primary);
  font-weight: 600;
}

.mode-btn:hover:not(.active) {
  color: var(--text-primary);
}

.quick-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-sm);
  max-width: 400px;
}

.quick-action-chip {
  padding: 6px 16px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s;
}

.quick-action-chip:hover {
  border-color: var(--accent);
  color: var(--text-primary);
  background: var(--bg-card);
}

@keyframes float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-6px); }
}
</style>

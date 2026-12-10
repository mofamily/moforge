<script setup lang="ts">
/** v3 §8.1：迁移期间全屏锁定、每步可见、失败可重试/回滚/取消 */
import type { MigrationUiState } from "../composables/useDataDirMigration";

const props = defineProps<{ state: MigrationUiState }>();
const emit = defineEmits<{ retry: []; rollback: []; cancel: [] }>();
</script>

<template>
  <div v-if="state.locked" class="mig-mask" role="alertdialog" aria-modal="true">
    <div class="mig-card">
      <div class="mig-title">正在迁移数据目录</div>
      <div class="mig-step">{{ state.label || '准备迁移…' }}</div>
      <div class="mig-progress"><div class="mig-bar" :style="{ width: `${(state.step / state.total) * 100}%` }" /></div>
      <div class="mig-count">{{ state.step }} / {{ state.total }}</div>

      <template v-if="state.status === 'error'">
        <div class="mig-error">{{ state.error }}</div>
        <div v-if="state.phase === 'cleanup'" class="mig-error mig-cleanup-hint">
          新目录已启用，旧目录仍保留；这里的失败仅影响清理，可点“重试清理”稍后再试，不影响正常使用。
        </div>
        <div class="mig-actions">
          <button @click="emit('retry')">{{ state.phase === 'cleanup' ? '重试清理' : '重试' }}</button>
          <button v-if="state.phase !== 'cleanup'" @click="emit('rollback')">回滚</button>
          <button class="mig-ghost" @click="emit('cancel')">{{ state.phase === 'cleanup' ? '稍后处理' : '取消' }}</button>
        </div>
      </template>
      <div v-else class="mig-hint">
        迁移顺序：复制数据 → 更新配置 → 重启软件 → 重启成功后清理原目录。源目录在重启成功前不会被删除。
      </div>
    </div>
  </div>
</template>

<style scoped>
.mig-mask { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; background: rgba(10, 12, 20, .72); backdrop-filter: blur(3px); }
.mig-card { width: min(460px, 92vw); padding: 28px; border-radius: 14px; background: #fff; color: #1a1b26; box-shadow: 0 20px 60px rgba(0,0,0,.35); }
@media (prefers-color-scheme: dark) { .mig-card { background: #1e1f2b; color: #e6e6f0; } }
.mig-title { font-size: 19px; font-weight: 700; margin-bottom: 10px; }
.mig-step { font-size: 14px; margin-bottom: 16px; }
.mig-progress { height: 8px; border-radius: 6px; background: rgba(127,127,127,.2); overflow: hidden; }
.mig-bar { height: 100%; background: #6b5ce7; transition: width .25s ease; }
.mig-count { margin-top: 8px; text-align: right; font-size: 12px; opacity: .7; }
.mig-hint { margin-top: 18px; font-size: 12px; line-height: 1.6; opacity: .72; }
.mig-error { margin-top: 18px; padding: 12px; border-radius: 8px; background: rgba(224,68,94,.1); color: #d0445e; font-size: 13px; line-height: 1.6; word-break: break-all; }
.mig-cleanup-hint { margin-top: 8px; background: rgba(255,180,60,.12); color: #8a5a00; }
.mig-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 18px; }
.mig-actions button { padding: 8px 16px; border: 1px solid #6b5ce7; border-radius: 7px; background: #6b5ce7; color: #fff; cursor: pointer; font-size: 13px; }
.mig-actions .mig-ghost { background: transparent; color: inherit; border-color: rgba(127,127,127,.4); }
</style>

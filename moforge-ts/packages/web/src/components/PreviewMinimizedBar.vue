<template>
  <transition name="pmb-fade">
    <div v-if="files.length" class="pmb-bar" role="toolbar" aria-label="最小化的文件预览">
      <button
        v-for="f in files"
        :key="f"
        class="pmb-chip"
        :title="f"
        @click="$emit('restore', f)"
      >
        <span class="pmb-ico">{{ iconOf(f) }}</span>
        <span class="pmb-name">{{ shortName(f) }}</span>
        <span class="pmb-close" title="关闭预览" @click.stop="$emit('close', f)">×</span>
      </button>
    </div>
  </transition>
</template>

<script setup lang="ts">
/**
 * PreviewMinimizedBar —— 文件预览最小化后的左下角悬浮条（#141，Web 形态）。
 *
 * 多个预览可同时最小化：横向 chips 排列（类型图标 + 文件名），点击 chip 恢复弹窗，
 * chip 上的 × 直接关闭（不再恢复）。桌面版（Tauri）走系统级窗口最小化，不经过本组件。
 */
defineProps<{
  files: string[];
}>();

defineEmits<{
  restore: [path: string];
  close: [path: string];
}>();

/** 文件名（末段） */
function shortName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

/** 按扩展名给类型图标 */
function iconOf(path: string): string {
  const n = path.toLowerCase();
  const ext = n.includes(".") ? n.split(".").pop()! : "";
  if (ext === "md" || ext === "markdown") return "📝";
  if (ext === "html" || ext === "htm") return "🌐";
  if (ext === "pdf") return "📕";
  if (ext === "docx" || ext === "doc") return "📄";
  if (ext === "xlsx" || ext === "xls") return "📊";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "🖼";
  return "📃";
}
</script>

<style scoped>
.pmb-bar {
  position: fixed;
  left: 12px;
  bottom: 12px;
  z-index: 2400;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 60vw;
  overflow-x: auto;
  padding: 6px 8px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
}
.pmb-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s, color 0.15s;
}
.pmb-chip:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.pmb-ico {
  font-size: 12px;
}
.pmb-name {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pmb-close {
  font-size: 12px;
  color: var(--text-muted);
  padding: 0 2px;
  border-radius: 4px;
}
.pmb-close:hover {
  color: #e55;
  background: rgba(229, 85, 85, 0.12);
}
.pmb-fade-enter-active,
.pmb-fade-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}
.pmb-fade-enter-from,
.pmb-fade-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>

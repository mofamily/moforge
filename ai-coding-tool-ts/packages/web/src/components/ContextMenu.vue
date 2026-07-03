<template>
  <Teleport to="body">
    <div v-if="visible" class="context-overlay" @click.self="close" @contextmenu.prevent="close">
      <div class="context-menu" :style="menuStyle" @click.stop>
        <div
          v-for="item in items"
          :key="item.id"
          class="context-item"
          :class="{ danger: item.danger, hasChildren: item.children?.length }"
          @click="handleItem(item)"
        >
          <span class="context-item-icon">{{ item.icon || '' }}</span>
          <span class="context-item-label">{{ item.label }}</span>
          <svg v-if="item.children?.length" class="context-item-arrow" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="9 6 15 12 9 18"/></svg>
        </div>
      </div>
      <div v-if="subItems.length && subVisible" class="context-menu sub-menu" :style="subMenuStyle">
        <div
          v-for="item in subItems"
          :key="item.id"
          class="context-item"
          @click="handleSubItem(item)"
        >
          <span class="context-item-label">{{ item.label }}</span>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: string;
  danger?: boolean;
  children?: ContextMenuItem[];
}

const props = defineProps<{
  items: ContextMenuItem[];
}>();

const emit = defineEmits<{
  select: [id: string, parentId?: string];
  close: [];
}>();

const visible = ref(false);
const position = ref({ x: 0, y: 0 });
const subItems = ref<ContextMenuItem[]>([]);
const subPosition = ref({ x: 0, y: 0 });
const subVisible = ref(false);

const menuStyle = computed(() => ({
  left: position.value.x + "px",
  top: position.value.y + "px",
}));

const subMenuStyle = computed(() => ({
  left: subPosition.value.x + "px",
  top: subPosition.value.y + "px",
}));

function open(x: number, y: number) {
  position.value = { x, y };
  visible.value = true;
  subVisible.value = false;
}

function close() {
  visible.value = false;
  subVisible.value = false;
  emit("close");
}

function handleItem(item: ContextMenuItem) {
  if (item.children?.length) {
    subItems.value = item.children;
    subPosition.value = { x: position.value.x + 160, y: position.value.y };
    subVisible.value = true;
  } else {
    emit("select", item.id);
    close();
  }
}

function handleSubItem(item: ContextMenuItem) {
  emit("select", item.id, subItems.value[0]?.id);
  close();
}

defineExpose({ open, close, visible });
</script>

<style scoped>
.context-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
}

.context-menu {
  position: fixed;
  min-width: 160px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 4px;
  box-shadow: var(--shadow-card);
}

.context-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--text-primary);
  cursor: pointer;
  transition: background 0.1s;
}

.context-item:hover {
  background: var(--bg-input);
}

.context-item:not(:last-child) {
  margin-bottom: 2px;
}

.context-item.danger {
  color: var(--danger);
}

.context-item-icon {
  width: 16px;
  text-align: center;
  color: var(--text-muted);
  flex-shrink: 0;
}

.context-item.danger .context-item-icon {
  color: var(--danger);
}

.context-item-label {
  flex: 1;
}

.context-item-arrow {
  color: var(--text-muted);
  flex-shrink: 0;
}

.sub-menu {
  z-index: 1001;
}
</style>

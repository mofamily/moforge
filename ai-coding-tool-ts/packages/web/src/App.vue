<template>
  <div class="app-container">
    <aside class="sidebar">
      <div class="sidebar-header">
        <h2 class="app-title">AI 编程助手</h2>
        <span class="version">v0.1.0</span>
      </div>
      <FileTree />
      <SessionList />
    </aside>
    <main class="main-area">
      <StatusBar />
      <ChatPanel ref="chatPanelRef" />
    </main>
    <SettingsPanel
      v-if="settingsStore.isOpen"
      @close="settingsStore.closeSettings"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import ChatPanel from "./components/ChatPanel.vue";
import FileTree from "./components/FileTree.vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import StatusBar from "./components/StatusBar.vue";
import SessionList from "./components/SessionList.vue";
import { useSettingsStore } from "./stores/settings";

const settingsStore = useSettingsStore();
const chatPanelRef = ref();
</script>

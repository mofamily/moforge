/**
 * Settings。
 *
 * 导出符号：useSettingsStore。
 */
import { defineStore } from "pinia";


import { ref, computed } from "vue";





/** ProviderConfig — 单个 LLM 服务商的接入配置。 */


import type { ProviderConfig, AppSettings } from "./settings-types";

export type { ProviderConfig, AppSettings } from "./settings-types";




/** AppSettings — 应用的完整可持久化设置。 */





/** 负责：维护模型 / Agent / 外观等设置，以及设置面板的开关状态。 */


export const useSettingsStore = defineStore("settings", () => {


  const isOpen = ref(false);





  const settings = ref<AppSettings>({


    activeProvider: "deepseek",


    providers: [


      {


        id: "deepseek",


        name: "DeepSeek",


        baseURL: "https://api.deepseek.com/v1",


        apiKey: "",


        model: "deepseek-chat",


        description: "编程能力强，价格便宜",


      },


      {


        id: "qwen",


        name: "通义千问",


        baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",


        apiKey: "",


        model: "qwen-plus",


        description: "中文能力强，性价比高",


      },


      {


        id: "ollama-qwen",


        name: "Ollama 千问",


        baseURL: "http://localhost:11434/v1",


        apiKey: "ollama",


        model: "qwen2.5:7b",


        description: "本地运行，免费",


      },


      {


        id: "zhipu",


        name: "智谱 GLM",


        baseURL: "https://open.bigmodel.cn/api/paas/v4",


        apiKey: "",


        model: "glm-4-flash",


        description: "国产大模型，免费额度",


      },


    ],


    theme: "dark",


    fontSize: 14,


    maxTurns: 30,


    toolTimeout: 120,


  });





  const activeProvider = computed(() =>


    settings.value.providers.find((p) => p.id === settings.value.activeProvider)


  );





/**
 * 打开设置面板。
 */
  function openSettings() {


    isOpen.value = true;


  }





/**
 * 关闭设置面板。
 */
  function closeSettings() {


    isOpen.value = false;


  }





/**
 * 切换设置面板的打开/关闭。
 */
  function toggleSettings() {


    isOpen.value = !isOpen.value;


  }





/**
 * 合并更新设置（响应式写入并持久化）。
 * @param partial 部分设置
 */
  function updateSettings(partial: Partial<AppSettings>) {


    Object.assign(settings.value, partial);


  }





/**
 * 设置当前激活的 Provider。
 * @param id Provider ID
 */
  function setActiveProvider(id: string) {


    settings.value.activeProvider = id;


  }





/**
 * 新增一个 Provider 配置。
 * @param provider Provider 配置
 */
  function addProvider(provider: ProviderConfig) {


    settings.value.providers.push(provider);


  }





/**
 * 移除指定 Provider 配置。
 * @param id Provider ID
 */
  function removeProvider(id: string) {


    settings.value.providers = settings.value.providers.filter((p) => p.id !== id);


  }





/**
 * 更新指定 Provider 的部分配置。
 * @param id Provider ID
 * @param updates 部分更新
 */
  function updateProvider(id: string, updates: Partial<ProviderConfig>) {


    const idx = settings.value.providers.findIndex((p) => p.id === id);


    if (idx !== -1) {


      settings.value.providers[idx] = { ...settings.value.providers[idx], ...updates };


    }


  }





  return {


    isOpen,


    settings,


    activeProvider,


    openSettings,


    closeSettings,


    toggleSettings,


    updateSettings,


    setActiveProvider,


    addProvider,


    removeProvider,


    updateProvider,


  };


});





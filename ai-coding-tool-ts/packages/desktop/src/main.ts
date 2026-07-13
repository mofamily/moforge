// 应用入口：创建 Vue 应用实例，注册 Pinia 状态管理，挂载到 index.html 的 #app。
import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import "./styles/main.css";

const app = createApp(App);
app.use(createPinia());
app.mount("#app");

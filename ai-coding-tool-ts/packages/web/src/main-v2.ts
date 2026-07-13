/**
 * 应用入口（V2 轻量版）：创建 Vue 应用并挂载，使用 Pinia 状态管理及 V2 样式。
 *
 * 相比 main.ts 不引入 Monaco Worker，适用于无需完整代码编辑器的场景。
 */
import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./AppV2.vue";
import "./styles/main-v2.css";

const app = createApp(App);
app.use(createPinia());
app.mount("#app");

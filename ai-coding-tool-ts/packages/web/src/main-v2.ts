/**
 * 应用入口（V2 轻量版）：创建 Vue 应用并挂载，使用 Pinia 状态管理及 V2 样式。
 *
 * 相比 main.ts 不引入 Monaco Worker，适用于无需完整代码编辑器的场景。
 */
import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./AppV2.vue";
// main.css 提供 :root 兜底变量（暗/亮），main-v2.css 在其上按 data-ui-version 覆盖为 V2 配色
import "./components/styles/main.css";
import "./styles/main-v2.css";

// 标记 UI 版本，供 main-v2.css 的 [data-ui-version="v2"] 选择器命中（修复 D39：独立入口此前未设置该属性）
document.documentElement.setAttribute("data-ui-version", "v2");

const app = createApp(App);
app.use(createPinia());
app.mount("#app");

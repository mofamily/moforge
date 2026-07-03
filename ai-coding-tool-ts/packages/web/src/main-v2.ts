import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./AppV2.vue";
import "./styles/main-v2.css";

const app = createApp(App);
app.use(createPinia());
app.mount("#app");

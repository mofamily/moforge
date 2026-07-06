import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import "./components/styles/main.css";
import "./styles/main-v2.css";

const app = createApp(App);
app.use(createPinia());
app.mount("#app");

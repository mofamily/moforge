import { createApp } from "./app.js";

/** 服务监听端口，可由环境变量 PORT 覆盖，默认 3001。 */
const PORT = process.env.PORT || 3001;

// 创建应用并启动 HTTP/WebSocket 服务
const { httpServer } = createApp();

httpServer.listen(PORT, () => {
  console.log(`[AI Tool Web Server] running on http://localhost:${PORT}`);
  console.log(`[AI Tool Web Server] WebSocket ready on ws://localhost:${PORT}`);
});

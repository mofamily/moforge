import { createApp } from "./app.js";

const PORT = process.env.PORT || 3001;

const { httpServer } = createApp();

httpServer.listen(PORT, () => {
  console.log(`[AI Tool Web Server] running on http://localhost:${PORT}`);
  console.log(`[AI Tool Web Server] WebSocket ready on ws://localhost:${PORT}`);
});

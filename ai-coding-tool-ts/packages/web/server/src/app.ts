import express from "express";
import cors from "cors";
import { createServer } from "http";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { chatRouter } from "./routes/chat.js";
import { sessionRouter } from "./routes/session.js";
import { projectRouter } from "./routes/project.js";
import { configRouter } from "./routes/config.js";
import { setupWebSocket } from "./ws/chat-ws.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = join(__dirname, "..", "..", "dist");

export function createApp() {
  const app = express();
  const httpServer = createServer(app);

  app.use(cors());
  app.use(express.json());

  app.use("/api/chat", chatRouter);
  app.use("/api/workspaces", sessionRouter);
  app.use("/api/project", projectRouter);
  app.use("/api/config", configRouter);

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", version: "0.1.0" });
  });

  app.use(express.static(distPath));

  app.get("*", (_req, res) => {
    res.sendFile(join(distPath, "index-v2.html"));
  });

  setupWebSocket(httpServer);

  return { app, httpServer };
}

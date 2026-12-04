import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { SessionManager } from "../session/session-manager";
import { unlinkSync, existsSync, mkdirSync } from "fs";
import path from "path";

const TEST_DB = "/tmp/test-sessions.db";

// Ensure ~/.ai-coding-tool directory exists for the fallback DB_PATH
const HOME_DIR = path.join("/tmp", ".ai-coding-tool");
if (!existsSync(HOME_DIR)) mkdirSync(HOME_DIR, { recursive: true });

describe("SessionManager", () => {
  let sm: SessionManager;

  beforeAll(() => {
    sm = new SessionManager(TEST_DB);
  });

  afterAll(() => {
    sm.close();
    try {
      unlinkSync(TEST_DB);
    } catch {}
  });

  describe("generateId", () => {
    it("生成唯一 ID", () => {
      const id1 = sm.generateId();
      const id2 = sm.generateId();
      expect(id1).toBeTruthy();
      expect(id2).toBeTruthy();
      expect(id1).not.toBe(id2);
    });
  });

  describe("saveSession + loadSession", () => {
    it("保存并加载会话（新建）", () => {
      const id = sm.generateId();
      sm.saveSession(
        id,
        "测试会话",
        [
          { role: "user", content: "hello" },
          { role: "assistant", content: "hi there", tool_calls: null },
        ],
        "/workspace/test",
        "test-model",
      );

      const meta = sm.getSessionMeta(id);
      expect(meta).not.toBeNull();
      expect(meta!.name).toBe("测试会话");
      expect(meta!.messageCount).toBe(1);
      expect(meta!.projectPath).toBe("/workspace/test");
      expect(meta!.model).toBe("test-model");

      const msgs = sm.loadSession(id);
      expect(msgs).toHaveLength(2);
      expect(msgs[0].role).toBe("user");
      expect(msgs[1].role).toBe("assistant");
      expect(msgs[1].content).toBe("hi there");
    });

    it("保存并加载会话（更新已有）", () => {
      const id = sm.generateId();
      sm.saveSession(id, "初始会话", [{ role: "user", content: "msg1" }], "/tmp", "gpt");

      sm.saveSession(
        id,
        "更新后会话",
        [
          { role: "user", content: "msg1" },
          { role: "assistant", content: "reply1", tool_calls: null },
          { role: "user", content: "msg2" },
        ],
        "/tmp",
        "gpt",
      );

      const meta = sm.getSessionMeta(id);
      expect(meta!.name).toBe("更新后会话");
      expect(meta!.messageCount).toBe(2);

      const msgs = sm.loadSession(id);
      expect(msgs).toHaveLength(3);
    });
  });

  describe("listSessions", () => {
    it("列出所有会话", () => {
      const id1 = sm.generateId();
      sm.saveSession(id1, "旧会话", [], "/tmp", "");

      const id2 = sm.generateId();
      sm.saveSession(id2, "新会话", [], "/tmp", "");

      const sessions = sm.listSessions();
      expect(sessions.length).toBeGreaterThanOrEqual(2);

      const ids = sessions.map((s) => s.id);
      expect(ids).toContain(id1);
      expect(ids).toContain(id2);
    });
  });

  describe("deleteSession", () => {
    it("删除会话及其消息", () => {
      const id = sm.generateId();
      sm.saveSession(id, "待删除", [{ role: "user", content: "test" }], "/tmp", "");

      sm.deleteSession(id);
      const meta = sm.getSessionMeta(id);
      expect(meta).toBeNull();

      const msgs = sm.loadSession(id);
      expect(msgs).toEqual([]);
    });

    it("删除不存在的会话不报错", () => {
      expect(() => sm.deleteSession("non-existent-id")).not.toThrow();
    });
  });

  describe("exportSession + importSession", () => {
    it("导出到文件并重新导入", () => {
      const id = sm.generateId();
      sm.saveSession(
        id,
        "导出测试",
        [
          { role: "user", content: "what is ts" },
          { role: "assistant", content: "TypeScript is...", tool_calls: null },
        ],
        "/workspace/ts",
        "claude",
      );

      const exportFile = "/tmp/test-export-session.json";
      const ok = sm.exportSession(id, exportFile);
      expect(ok).toBe(true);

      const newId = sm.generateId();
      const result = sm.importSession(exportFile);
      expect(result).toBeTruthy();

      const imported = sm.loadSession(result!);
      expect(imported).toHaveLength(2);
      expect(imported[0].role).toBe("user");
      expect(imported[0].content).toBe("what is ts");

      const meta = sm.getSessionMeta(result!);
      expect(meta!.name).toBe("导出测试");

      try {
        unlinkSync(exportFile);
      } catch {}
    });

    it("导入不存在的文件返回 null", () => {
      const result = sm.importSession("/tmp/non-existent-file.json");
      expect(result).toBeNull();
    });
  });

  describe("deleteSession（#191）", () => {
    it("只删目标会话，同目录其他会话保留，并清掉该会话的统计", () => {
      const a = sm.generateId();
      const b = sm.generateId();
      sm.saveSession(a, "A", [], "/same/dir", "m");
      sm.saveSession(b, "B", [], "/same/dir", "m");
      sm.addUsage(a, "m", 10, 20, 0.01);

      expect(sm.deleteSession(a)).toBe(true);

      expect(sm.getSessionMeta(a)).toBeNull();
      expect(sm.getSessionMeta(b)?.id).toBe(b);
      // usage_stats 无外键，必须随 deleteSession 显式清理
      expect(sm.getSessionTokenStats(a).totalTokens).toBe(0);
    });
  });
});

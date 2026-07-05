/**
 * RAG 子系统端到端测试
 *
 * 覆盖:
 * - EmbeddingProvider 接口兼容性
 * - RagService: indexDirectory → search 完整链路
 * - Conversation 记忆索引与检索
 * - rag_search / rag_index 工具注册与调用
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  RagService,
  type EmbeddingProvider,
  createRagTool,
  createRagIndexTool,
} from "../rag";
import { ToolRegistry } from "../tools/tool-registry";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

/**
 * 基于关键词哈希的确定性 Mock Embedding。
 *
 * 为每个文本生成 8 维向量:前 7 维由关键词匹配决定,第 8 维由文本哈希决定。
 * 相同关键词的文本得到相同向量,不同关键词的文本得到不同向量。
 */
function createMockEmbedding(dim = 8): EmbeddingProvider {
  const keywordToDim: Record<string, number> = {
    react: 0,
    vue: 1,
    angular: 2,
    next: 0,
    component: 3,
    typescript: 4,
    css: 5,
    api: 6,
  };
  return {
    dimension: dim,
    model: "mock-embedding",
    async embed(texts: string[]): Promise<number[][]> {
      return texts.map((text) => {
        const lower = text.toLowerCase();
        const vec = new Array(dim).fill(0);
        let matched = false;
        for (const [kw, d] of Object.entries(keywordToDim)) {
          if (lower.includes(kw)) {
            vec[d] = 1.0;
            matched = true;
          }
        }
        if (!matched) {
          let hash = 0;
          for (let i = 0; i < text.length; i++) {
            hash = (hash << 5) - hash + text.charCodeAt(i);
            hash |= 0;
          }
          vec[Math.abs(hash) % dim] = 0.3;
        }
        return vec;
      });
    },
  };
}

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rag-test-"));
}

function writeFile(dir: string, relPath: string, content: string) {
  const full = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf-8");
}

describe("RagService end-to-end", () => {
  let workspace: string;
  let embedding: EmbeddingProvider;

  beforeEach(() => {
    workspace = tmpDir();
    embedding = createMockEmbedding();
    fs.writeFileSync(
      path.join(workspace, "Button.tsx"),
      'import React from "react";\nexport const Button = () => <button>Click</button>;\n',
    );
    fs.writeFileSync(
      path.join(workspace, "Card.vue"),
      '<template><div class="card">{{ title }}</div></template>\n<script setup lang="ts">defineProps<{title:string}>();</script>\n',
    );
    fs.writeFileSync(
      path.join(workspace, "api.ts"),
      'export async function fetchUsers() {\n  const res = await fetch("/api/users");\n  return res.json();\n}\n',
    );
    fs.writeFileSync(
      path.join(workspace, "helpers.ts"),
      "export function formatDate(d: Date) { return d.toISOString(); }\nexport function capitalize(s: string) { return s[0].toUpperCase()+s.slice(1); }\n",
    );
  });

  afterEach(() => {
    try {
      fs.rmSync(workspace, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  describe("EmbeddingProvider interface", () => {
    it("produces correct dimension vectors", async () => {
      const vecs = await embedding.embed(["hello", "world"]);
      expect(vecs).toHaveLength(2);
      expect(vecs[0]).toHaveLength(embedding.dimension);
    });

    it("keyword-matched texts produce identical vectors, unmatched differ", async () => {
      const [reactA, reactB, vueVec] = await embedding.embed([
        "React component",
        "React component",
        "Vue component",
      ]);
      // Same keywords → identical
      expect(reactA).toEqual(reactB);
      // Different keywords → different (even though both have 'component')
      expect(reactA[0]).toBe(1.0); // react → dim 0
      expect(vueVec[1]).toBe(1.0); // vue   → dim 1
      expect(reactA[0]).not.toBe(vueVec[0]);
    });
  });

  describe("indexDirectory + search", () => {
    it("indexes files and returns search results", async () => {
      const rag = new RagService({
        workspacePath: workspace,
        embeddingProvider: embedding,
      });

      await rag.indexDirectory(".", { forceReindex: true });

      const results = await rag.search("React component button");
      expect(results.length).toBeGreaterThan(0);
      // Each result should have required fields
      for (const r of results) {
        expect(r).toHaveProperty("filePath");
        expect(r).toHaveProperty("content");
        expect(r).toHaveProperty("score");
        expect(r.score).toBeGreaterThanOrEqual(0);
        expect(r.score).toBeLessThanOrEqual(1);
      }
    });

    it("respects fileType filter", async () => {
      const rag = new RagService({
        workspacePath: workspace,
        embeddingProvider: embedding,
      });

      await rag.indexDirectory(".");

      const results = await rag.search("component", undefined, {
        fileTypes: [".vue"],
      });
      for (const r of results) {
        expect(r.filePath).toMatch(/\.vue$/);
      }
    });
  });

  describe("Conversation memory", () => {
    it("indexes and searches conversation turns", async () => {
      const rag = new RagService({
        workspacePath: workspace,
        embeddingProvider: embedding,
      });

      const turns = [
        {
          turnId: 1,
          role: "user" as const,
          content: "Add a login button component",
          timestamp: 1000,
        },
        {
          turnId: 2,
          role: "assistant" as const,
          content: "Created LoginButton.vue with form",
          timestamp: 2000,
        },
        {
          turnId: 3,
          role: "user" as const,
          content: "Fix the API endpoint",
          timestamp: 3000,
        },
        {
          turnId: 4,
          role: "assistant" as const,
          content: "Updated api.ts with /api/profile",
          timestamp: 4000,
        },
      ];

      await rag.indexConversation("test-session", turns);

      const results = await rag.searchConversation(
        "test-session",
        "login button",
        3,
      );
      expect(results.length).toBeGreaterThan(0);
      // Verify structure
      for (const r of results) {
        expect(r).toHaveProperty("summary");
        expect(r).toHaveProperty("score");
        expect(r).toHaveProperty("turnId");
      }
    });
  });
});

describe("RAG tools registration", () => {
  let workspace: string;
  let embedding: EmbeddingProvider;

  beforeEach(() => {
    workspace = tmpDir();
    embedding = createMockEmbedding();
    fs.writeFileSync(
      path.join(workspace, "Button.tsx"),
      'import React from "react";\nexport const Button = () => <button>Click</button>;\n',
    );
  });

  afterEach(() => {
    try {
      fs.rmSync(workspace, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("registers rag_search and rag_index tools", () => {
    const registry = new ToolRegistry();
    const rag = new RagService({
      workspacePath: workspace,
      embeddingProvider: embedding,
    });

    registry.register(createRagTool(rag));
    registry.register(createRagIndexTool(rag));

    const defs = registry.getDefinitions();
    const names = defs.map((d) => d.function.name);

    expect(names).toContain("rag_search");
    expect(names).toContain("rag_index");
  });

  it("rag_index + rag_search execute correctly", async () => {
    const registry = new ToolRegistry();
    const rag = new RagService({
      workspacePath: workspace,
      embeddingProvider: embedding,
    });

    registry.register(createRagTool(rag));
    registry.register(createRagIndexTool(rag));

    // Index
    const indexResult = await registry.execute(
      "rag_index",
      { directory: "." },
      {
        workspacePath: workspace,
        sessionId: "test",
        requestApproval: async () => true,
      },
    );
    expect(indexResult.success).toBe(true);
    expect(indexResult.output.length).toBeGreaterThan(0);

    // Search
    const searchResult = await registry.execute(
      "rag_search",
      { query: "React component" },
      {
        workspacePath: workspace,
        sessionId: "test",
        requestApproval: async () => true,
      },
    );
    expect(searchResult.success).toBe(true);
    expect(searchResult.output.length).toBeGreaterThan(0);
  });
});

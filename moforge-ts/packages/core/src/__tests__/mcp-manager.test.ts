import { describe, it, expect } from "vitest";
import { writeFileSync, unlinkSync } from "fs";
import path from "path";
import os from "os";
import { McpManager } from "../mcp/mcp-manager";

describe("McpManager - config parsing", () => {
  it("解析 .aitoolrc 中的 MCP 服务器配置", () => {
    const content = [
      "# Behavior Rules",
      "- Use TypeScript",
      "",
      "# MCP Servers",
      "mcp_servers:",
      '  filesystem: node -e "console.log(JSON.stringify({jsonrpc:\\\\"2.0\\\\",id:1,result:{tools:[]}}))"',
      '  postgres: echo "test"',
      "",
      "# Settings",
      "model: qwen-plus",
    ].join("\n");

    const tmpFile = path.join(os.tmpdir(), ".aitoolrc");
    writeFileSync(tmpFile, content);

    const manager = new McpManager();
    const configs = manager.loadServerConfigs(os.tmpdir());

    expect(configs.has("filesystem")).toBe(true);
    expect(configs.has("postgres")).toBe(true);
    expect(configs.get("filesystem")!.command).toContain("node");

    unlinkSync(tmpFile);
  });

  it("空文件中无 MCP 配置", () => {
    const manager = new McpManager();
    const configs = manager.loadServerConfigs();
    expect(configs.size).toBe(0);
  });

  it("getConnectedServers 初始为空", () => {
    const manager = new McpManager();
    expect(manager.getConnectedServers()).toEqual([]);
  });
});

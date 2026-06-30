/**
 * PluginManager — 插件生命周期管理
 *
 * 支持:
 * - 通过 npm 包名或本地路径加载插件
 * - 注册/卸载/启用/禁用插件
 * - 自动注册插件提供的工具和 Provider
 * - Agent 生命周期钩子
 */
import type { Plugin, PluginRegistration, AgentContext } from "./types";
import type { Tool, LLMProvider, ToolRegistry } from "../index";

export class PluginManager {
  private plugins = new Map<string, PluginRegistration>();
  private toolContributions = new Map<string, Tool[]>();
  private providerContributions = new Map<string, Array<{ name: string; createProvider(): LLMProvider }>>();

  async loadPlugin(packageName: string, workspacePath?: string): Promise<string> {
    const existing = this.findByName(packageName);
    if (existing) {
      existing.enabled = true;
      existing.loadedAt = new Date();
      return existing.id;
    }

    let pluginModule: { default?: Plugin; plugin?: Plugin };
    try {
      const importPath = workspacePath
        ? require.resolve(packageName, { paths: [workspacePath] })
        : packageName;
      pluginModule = await import(importPath);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`无法加载插件 "${packageName}": ${msg}`);
    }

    const plugin = pluginModule.default || pluginModule.plugin;
    if (!plugin || !plugin.manifest) {
      throw new Error(`插件 "${packageName}" 缺少 manifest 定义`);
    }

    const id = `${plugin.manifest.name}@${plugin.manifest.version}`;

    const existingById = this.plugins.get(id);
    if (existingById) {
      existingById.enabled = true;
      existingById.loadedAt = new Date();
      return id;
    }

    this.plugins.set(id, {
      id,
      plugin,
      enabled: true,
      loadedAt: new Date(),
    });

    return id;
  }

  registerTools(registry: ToolRegistry): void {
    for (const [, reg] of this.plugins) {
      if (!reg.enabled || !reg.plugin.registerTools) continue;
      const id = reg.id;
      if (!this.toolContributions.has(id)) {
        const tools = reg.plugin.registerTools();
        this.toolContributions.set(id, tools);
      }
      const tools = this.toolContributions.get(id)!;
      for (const tool of tools) {
        try {
          registry.register(tool);
        } catch {
          // 工具已注册则跳过
        }
      }
    }
  }

  registerProviders(): Map<string, LLMProvider> {
    const providers = new Map<string, LLMProvider>();
    for (const [, reg] of this.plugins) {
      if (!reg.enabled || !reg.plugin.registerProviders) continue;
      const id = reg.id;
      if (!this.providerContributions.has(id)) {
        const p = reg.plugin.registerProviders();
        this.providerContributions.set(id, p);
      }
      for (const p of this.providerContributions.get(id)!) {
        providers.set(`${reg.plugin.manifest.name}/${p.name}`, p.createProvider());
      }
    }
    return providers;
  }

  async fireAgentStart(context: AgentContext): Promise<void> {
    for (const [, reg] of this.plugins) {
      if (!reg.enabled || !reg.plugin.onAgentStart) continue;
      await reg.plugin.onAgentStart(context).catch(() => {});
    }
  }

  async fireAgentEnd(context: AgentContext): Promise<void> {
    for (const [, reg] of this.plugins) {
      if (!reg.enabled || !reg.plugin.onAgentEnd) continue;
      await reg.plugin.onAgentEnd(context).catch(() => {});
    }
  }

  enablePlugin(id: string): boolean {
    const reg = this.plugins.get(id);
    if (!reg) return false;
    reg.enabled = true;
    return true;
  }

  disablePlugin(id: string): boolean {
    const reg = this.plugins.get(id);
    if (!reg) return false;
    reg.enabled = false;
    return true;
  }

  unloadPlugin(id: string): boolean {
    this.toolContributions.delete(id);
    this.providerContributions.delete(id);
    return this.plugins.delete(id);
  }

  listPlugins(): PluginRegistration[] {
    return Array.from(this.plugins.values());
  }

  getPlugin(id: string): PluginRegistration | undefined {
    return this.plugins.get(id);
  }

  private findByName(name: string): PluginRegistration | undefined {
    for (const [, reg] of this.plugins) {
      if (reg.plugin.manifest.name === name) return reg;
    }
    return undefined;
  }
}

export const pluginManager = new PluginManager();

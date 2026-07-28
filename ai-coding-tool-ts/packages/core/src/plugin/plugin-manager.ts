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
import type { Tool, LLMProvider } from "../types";
import type { ToolRegistry } from "../tools/tool-registry";

export class PluginManager {
  /** 已加载插件：id（name@version）→ 注册信息 */
  private plugins = new Map<string, PluginRegistration>();
  /** 插件贡献的工具：插件 id → 工具列表（仅首次加载时构建，启用状态变化时复用） */
  private toolContributions = new Map<string, Tool[]>();
  /** 插件贡献的 Provider：插件 id → { name, createProvider } 列表 */
  private providerContributions = new Map<
    string,
    Array<{ name: string; createProvider(): LLMProvider }>
  >();

  /**
   * 加载插件（npm 包名或本地路径）。
   *
   * 已加载的同名插件会直接启用并返回既有 id；否则动态 import 并校验 manifest，
   * 生成一个 "name@version" 的 id 登记。加载失败抛出带原因的异常。
   *
   * @param packageName npm 包名或本地路径
   * @param workspacePath 可选，用于限定 require.resolve 的搜索范围
   * @returns 插件 id
   */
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

  /**
   * 把已启用插件的工具注册到工具注册表。
   *
   * 每个插件只在首次注册时调用 registerTools() 构建列表（结果缓存），
   * 之后直接复用；注册冲突（重复名）静默跳过。
   */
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

  /**
   * 实例化已启用插件贡献的 Provider。
   *
   * 返回 "插件名/Provider名" → 实例 的映射，供上层按需选用。
   */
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

  /** 触发所有已启用插件的 onAgentStart 钩子（单个失败不影响整体） */
  async fireAgentStart(context: AgentContext): Promise<void> {
    for (const [, reg] of this.plugins) {
      if (!reg.enabled || !reg.plugin.onAgentStart) continue;
      await reg.plugin.onAgentStart(context).catch(() => {});
    }
  }

  /** 触发所有已启用插件的 onAgentEnd 钩子（单个失败不影响整体） */
  async fireAgentEnd(context: AgentContext): Promise<void> {
    for (const [, reg] of this.plugins) {
      if (!reg.enabled || !reg.plugin.onAgentEnd) continue;
      await reg.plugin.onAgentEnd(context).catch(() => {});
    }
  }

  /** 启用指定插件（仅置标志位，已缓存的贡献在 registerTools/registerProviders 时复用） */
  enablePlugin(id: string): boolean {
    const reg = this.plugins.get(id);
    if (!reg) return false;
    reg.enabled = true;
    return true;
  }

  /** 禁用指定插件（后续 registerTools/registerProviders 将跳过其贡献） */
  disablePlugin(id: string): boolean {
    const reg = this.plugins.get(id);
    if (!reg) return false;
    reg.enabled = false;
    return true;
  }

  /** 卸载插件并清理其工具/Provider 贡献缓存 */
  unloadPlugin(id: string): boolean {
    this.toolContributions.delete(id);
    this.providerContributions.delete(id);
    return this.plugins.delete(id);
  }

  /** 列出全部已加载插件（含启用状态） */
  listPlugins(): PluginRegistration[] {
    return Array.from(this.plugins.values());
  }

  /** 按 id 获取插件注册信息 */
  getPlugin(id: string): PluginRegistration | undefined {
    return this.plugins.get(id);
  }

  /** 按 manifest.name 查找已加载插件 */
  private findByName(name: string): PluginRegistration | undefined {
    for (const [, reg] of this.plugins) {
      if (reg.plugin.manifest.name === name) return reg;
    }
    return undefined;
  }
}

/** 全局单例 PluginManager，供应用各模块共享同一插件注册表 */
export const pluginManager = new PluginManager();

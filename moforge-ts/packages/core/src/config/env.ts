/**
 * 品牌环境变量读取（#225 品牌收口，全量收口 MoForge · 2026-12-03）。
 *
 * 现前缀 `MOFORGE_*` 优先，依次回退两代旧前缀 `MOFANG_*`、`AI_TOOL_*`——
 * 老部署脚本 / 系统环境变量里已配置的旧前缀继续生效，无需一次性迁移。
 *
 * 用法：brandEnv("API_KEY") 等价于读
 * process.env.MOFORGE_API_KEY ?? process.env.MOFANG_API_KEY ?? process.env.AI_TOOL_API_KEY。
 */
export function brandEnv(name: string): string | undefined {
  return process.env[`MOFORGE_${name}`]
    ?? process.env[`MOFANG_${name}`]
    ?? process.env[`AI_TOOL_${name}`];
}

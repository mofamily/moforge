/**
 * 品牌环境变量读取（#225 品牌收口）。
 *
 * 新前缀 `MOFANG_*` 优先，旧前缀 `AI_TOOL_*` 兼容回退——
 * 老部署脚本 / 系统环境变量里已配置的 AI_TOOL_* 继续生效，无需一次性迁移。
 *
 * 用法：brandEnv("API_KEY") 等价于读 process.env.MOFANG_API_KEY ?? process.env.AI_TOOL_API_KEY。
 */
export function brandEnv(name: string): string | undefined {
  return process.env[`MOFANG_${name}`] ?? process.env[`AI_TOOL_${name}`];
}

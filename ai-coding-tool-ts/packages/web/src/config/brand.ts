/**
 * 品牌常量（唯一来源）
 *
 * 产品名此前散落在侧边栏、设置关于页、HTML title 等十余处硬编码，改名需全局搜改。
 * 统一收敛到本文件后，后续改名只需改这一处。
 *
 * ⚠️ 以下名称**不属于**品牌名，请勿在改名时一并替换：
 * - `.aitoolrc` —— 项目规则配置文件名（已有项目在用，改了破坏兼容）
 * - `aitool-config` → 已改名 `mofang-config` 并做一次性迁移（但旧键读取逻辑保留，勿删）
 * - `~/.ai-coding-tool` —— 旧数据目录名，新名 `~/.mofang`；core 的 `data-dir.ts` 会**新名优先、旧名回退**，请勿删除回退逻辑
 * - `@ai-tool/*` —— pnpm 工作区内部包名
 */

export const BRAND = {
  /** 中文品牌名 */
  name: "墨坊",
  /** 拉丁名（英文界面 / 安装包 / 窗口标题用） */
  nameEn: "MoForge",
  /** 完整展示名（中英并列） */
  full: "墨坊 MoForge",
  /** 标语 */
  slogan: "你的私人代码工坊",
} as const;

/**
 * 文档站点（VitePress）本地开发地址。
 *
 * 由 `dev:web` 一并拉起（见 ai-coding-tool-ts/package.json 的 `dev:docs`，
 * 固定 `--port 5173`）；若未随 dev:web 启动 docs，点击按钮将打不开——
 * 请确认 docs 服务已在 http://localhost:5173 运行（或单独 `pnpm run dev:docs`）。
 * 端口改动需同步本常量与 dev:docs 脚本。
 */
export const DOCS_URL = "http://localhost:5173";

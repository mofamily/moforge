/**
 * 工具分类元数据（#103 工具分类标识）。
 *
 * 单一事实来源：core 在打点工具轨迹（AgentEvent trace / kind=tool）时，
 * 按 toolName 查本表填充 `toolCategory` / `toolAction`，随 trace 下发前端直接渲染，
 * 前端无需再维护一份映射（老数据缺失该字段时，前端用极简兜底）。
 *
 * 导出符号：ToolTone / ToolMeta / TOOL_META / getToolMeta。
 */

/** 语义色调键：前端据此选择徽标配色（每个分类一色，便于一眼区分）。 */
export type ToolTone =
  | "command"
  | "file"
  | "search"
  | "network"
  | "code"
  | "git"
  | "task"
  | "preference"
  | "rag"
  | "browser"
  | "image"
  | "process"
  | "engineering"
  | "system"
  | "interaction"
  | "preview";

/** 单个工具的分类元数据。 */
export interface ToolMeta {
  /** 中文分类名（徽标主文案） */
  category: string;
  /** 动作描述（如「执行命令」「写入文件」），用于解释该工具「做了什么」 */
  action: string;
  /** 分类图标（emoji，前端可选渲染） */
  icon: string;
  /** 语义色调键（前端映射到配色） */
  tone: ToolTone;
}

/**
 * 全部已知工具的静态分类表。
 * 与 `packages/core/src/tools/*.ts` 中注册的 toolName 保持同步；
 * MCP 等动态工具名（如 `mcp__xxx`）不在表中，由 getToolMeta 回退为「工具」分类。
 */
export const TOOL_META: Record<string, ToolMeta> = {
  // —— 命令 ——
  bash: { category: "命令", action: "执行 Shell 命令", icon: "⌘", tone: "command" },

  // —— 文件 ——
  read_file: { category: "文件", action: "读取文件", icon: "📄", tone: "file" },
  write_file: { category: "文件", action: "写入文件", icon: "✍️", tone: "file" },
  edit_file: { category: "文件", action: "编辑文件", icon: "✏️", tone: "file" },
  delete_file: { category: "文件", action: "删除文件", icon: "🗑️", tone: "file" },
  list_files: { category: "文件", action: "列出目录", icon: "📁", tone: "file" },
  write_files: { category: "文件", action: "批量写文件", icon: "📝", tone: "file" },

  // —— 搜索 ——
  grep: { category: "搜索", action: "内容搜索", icon: "🔍", tone: "search" },
  glob: { category: "搜索", action: "文件匹配", icon: "🧩", tone: "search" },

  // —— 网络 ——
  web_fetch: { category: "网络", action: "抓取网页", icon: "🌐", tone: "network" },
  web_search: { category: "网络", action: "联网搜索", icon: "🔎", tone: "network" },

  // —— 代码 ——
  apply_patch: { category: "代码", action: "应用补丁", icon: "🩹", tone: "code" },

  // —— Git ——
  git_status: { category: "Git", action: "查看状态", icon: "🔰", tone: "git" },
  git_diff: { category: "Git", action: "查看差异", icon: "🔰", tone: "git" },
  git_log: { category: "Git", action: "查看历史", icon: "🔰", tone: "git" },
  git_commit: { category: "Git", action: "提交改动", icon: "🔰", tone: "git" },
  git_branch: { category: "Git", action: "分支操作", icon: "🔰", tone: "git" },
  git_push: { category: "Git", action: "推送远端", icon: "🔰", tone: "git" },

  // —— 任务 ——
  task_create: { category: "任务", action: "创建任务", icon: "✅", tone: "task" },
  task_update: { category: "任务", action: "更新任务", icon: "🔄", tone: "task" },

  // —— 偏好 ——
  user_preference: { category: "偏好", action: "记录用户偏好", icon: "⭐", tone: "preference" },

  // —— 知识库（RAG） ——
  rag_search: { category: "知识库", action: "语义检索", icon: "📚", tone: "rag" },
  rag_index: { category: "知识库", action: "建立索引", icon: "🗂️", tone: "rag" },

  // —— 浏览器 ——
  browser_extract: { category: "浏览器", action: "提取网页", icon: "🧭", tone: "browser" },

  // —— 图像 ——
  image_info: { category: "图像", action: "读取图片信息", icon: "🖼️", tone: "image" },
  image_describe: { category: "图像", action: "描述图片", icon: "🖼️", tone: "image" },

  // —— 进程 ——
  background_terminal: { category: "进程", action: "后台终端", icon: "🖥️", tone: "process" },
  process_kill: { category: "进程", action: "结束进程", icon: "⛔", tone: "process" },
  process_list: { category: "进程", action: "进程列表", icon: "📋", tone: "process" },

  // —— 工程（构建/测试/校验） ——
  build: { category: "工程", action: "构建", icon: "🏗️", tone: "engineering" },
  install_deps: { category: "工程", action: "安装依赖", icon: "📦", tone: "engineering" },
  test: { category: "工程", action: "运行测试", icon: "🧪", tone: "engineering" },
  lint: { category: "工程", action: "静态检查", icon: "🚨", tone: "engineering" },
  typecheck: { category: "工程", action: "类型检查", icon: "🧮", tone: "engineering" },
  project_detect: { category: "工程", action: "探测项目", icon: "🛰️", tone: "engineering" },

  // —— 系统 ——
  env_check: { category: "系统", action: "环境检查", icon: "⚙️", tone: "system" },

  // —— 交互 ——
  ask_user: { category: "交互", action: "向用户提问", icon: "💬", tone: "interaction" },

  // —— 预览 ——
  preview: { category: "预览", action: "本地预览", icon: "👁️", tone: "preview" },
};

/** MCP 等未知/动态工具名的回退元数据。 */
const FALLBACK_META: ToolMeta = {
  category: "工具",
  action: "调用工具",
  icon: "🔧",
  tone: "system",
};

/**
 * 按 toolName 取分类元数据；未知工具（如 `mcp__xxx`）回退为「工具」分类，
 * 保证前端永远有可渲染的分类标识，不会因新增工具而缺字段。
 */
export function getToolMeta(toolName?: string): ToolMeta {
  if (toolName && TOOL_META[toolName]) return TOOL_META[toolName];
  return FALLBACK_META;
}

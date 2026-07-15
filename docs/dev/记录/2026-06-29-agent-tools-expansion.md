# 2026-06-29 Agent 工具系统扩展

## 概述

本次修改为 AI Coding Tool 的 Agent 工具系统新增 17 个工具，将工具总数从 16 个扩展到 33 个。新增工具覆盖进程管理、项目构建、测试运行、代码质量检查、Git 分支管理、任务跟踪、环境探测等核心开发场景。

## 新增文件

| 文件 | 说明 |
|------|------|
| `packages/core/src/tools/project-tools.ts` | 进程管理 + 项目构建/测试/检查/探测工具 (9个) |
| `packages/core/src/tools/git-extended-tools.ts` | Git 分支管理 + 推送/创建 MR 工具 (2个) |
| `packages/core/src/tools/task-tools.ts` | 任务清单创建与更新工具 (2个) |
| `packages/core/src/tools/utility-tools.ts` | 环境检查 + 预览 URL 工具 (2个) |

## 修改文件

| 文件 | 改动 |
|------|------|
| `packages/core/src/index.ts` | 新增 6 行导出 (process/project/git-extended/task/utility tools) |
| `packages/web/server/src/services/agent-service.ts` | 注册全部 17 个新工具到 ToolRegistry |
| `packages/cli/src/chat-loop.ts` | 导入 + 注册全部 17 个新工具 |

## 新增工具清单

### P0 - 进程管理

| 工具名 | 风险等级 | 需确认 | 说明 |
|--------|----------|--------|------|
| `background_terminal` | moderate | 是 | 后台启动命令(dev server/守护进程)，返回进程 ID |
| `process_kill` | moderate | 是 | 终止指定的后台进程 |
| `process_list` | safe | 否 | 列出所有运行中的后台进程 |

### P0 - 项目构建

| 工具名 | 风险等级 | 需确认 | 说明 |
|--------|----------|--------|------|
| `build` | moderate | 否 | 自动检测项目类型并执行构建(支持 npm/mvn/gradle/go/cargo) |
| `install_deps` | moderate | 否 | 自动检测包管理器安装依赖(支持 npm/yarn/pnpm/pip/mvn/go/cargo) |
| `test` | safe | 否 | 自动检测测试框架运行测试(支持 jest/vitest/mvn/go/pytest) |

### P1 - 代码质量

| 工具名 | 风险等级 | 需确认 | 说明 |
|--------|----------|--------|------|
| `lint` | safe | 否 | 自动检测 linter 运行代码检查(支持 eslint/ruff/golangci-lint/clippy) |
| `typecheck` | safe | 否 | 自动检测类型检查器(支持 tsc/go vet/mypy) |

### P1 - 项目探测

| 工具名 | 风险等级 | 需确认 | 说明 |
|--------|----------|--------|------|
| `project_detect` | safe | 否 | 检测项目类型、框架、包管理器、可用脚本 |

### P1 - Git 扩展

| 工具名 | 风险等级 | 需确认 | 说明 |
|--------|----------|--------|------|
| `git_branch` | moderate | 是 | 分支管理(list/create/switch/create_and_switch) |
| `git_push` | dangerous | 是 | 推送到远程(push/push_upstream/create_mr) |

### P2 - 任务管理

| 工具名 | 风险等级 | 需确认 | 说明 |
|--------|----------|--------|------|
| `task_create` | safe | 否 | 创建任务清单，跟踪多步骤任务进度 |
| `task_update` | safe | 否 | 更新任务状态(pending/in_progress/completed/cancelled) |

### P2 - 环境与预览

| 工具名 | 风险等级 | 需确认 | 说明 |
|--------|----------|--------|------|
| `env_check` | safe | 否 | 检查运行环境(OS/Node/Python/Java/Go/Rust/Docker/GPU/端口) |
| `preview` | safe | 否 | 为本地端口请求预览 URL |

## 编译验证

- `packages/core` - TypeScript 编译通过
- `packages/cli` - TypeScript 编译通过
- `packages/web/server` - 存在一个预存的 WSMessage 类型不匹配错误(与本次修改无关)

## 设计要点

- 所有工具遵循统一的 `Tool` 接口: `definition` + `riskLevel` + `requiresApproval` + `handler`
- 构建/测试/类型检查类工具自动检测项目类型和对应命令
- 危险操作(git_push)标注 dangerous 等级并需要用户确认
- 进程管理使用 Map 存储活跃进程，支持查询和终止
- 任务管理使用内存 Map 存储，支持多会话状态跟踪

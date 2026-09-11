---
name: safe-git-workflow
description: 提交 / 推送 / 发 PR 的纪律工作流。当用户说"提交代码""git commit""push""发个 PR""预提交""commit"时使用。强制红线：绝不自动执行 git 写操作。
license: MIT
---

# 安全 Git 工作流（Safe Git Workflow）

本技能封装项目最强红线：**AI 绝不自动执行 git 写操作**（commit / push / pull / rebase / reset 等）。

## 何时使用
- 用户要求提交、推送、发 PR，或任何涉及 git 仓库状态变更的操作。

## 红线（不可逾越）
- 没有用户**明确允许**，永远不能 `git add / commit / push / pull / rebase / reset`。
- 完成开发后只**告知**改了哪些文件 / 变更概要，**不主动询问**是否提交。
- 仅在用户明确说"提交 / 推送 / push / 预提交 / commit"时才执行。

## 推荐流程（用户要求提交时）
1. **预提交预览**：先用 `run_command` 执行只读的 `git status` / `git diff --stat` 收集变更；按功能分组（不要按文件平铺）。
2. **呈现预览**：把分组后的变更清单 + 每组将执行的命令，清晰地回给用户确认。
3. **逐组提交**：用户确认后，按组执行 `git add <files>` + `git commit -m "<信息>"`；每组提交单独成 commit，便于审阅。
4. **推送**：除非用户明确要求 push，否则只提交到本地，不 push。
5. **包管理文件**：不要提交 `package-lock.json` 等被 .gitignore 排除的锁定文件（按项目约定）。

## 注意
- `run_command` 执行 git 写操作属于 dangerous，会触发人工确认（HITL）；这是预期行为，勿绕过。
- 若用户说"预提交"，特指上述「预览 → 确认 → 逐组提交」流程，禁止跳过预览直接 commit。

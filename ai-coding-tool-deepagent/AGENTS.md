# AGENTS.md — ai-coding-tool-deepagent 默认记忆

这是 deepagents 的持久记忆文件（长期上下文）。每次会话启动时都会被加载，
agent 也可根据交互更新它，使编码偏好与项目约定跨会话保留。

## 项目定位
- 这是一个「类 Claude Code」的本地 AI 编程助手后端（Python 实现，基于 LangChain `deepagents`）。
- 目标：在用户指定的工作目录（workspace / projectPath）内，通过工具读写文件、执行命令、检索代码，
  帮用户完成编码任务。数据默认全本地、隐私优先。

## 工作原则
- 所有文件操作必须限定在用户给定的工作目录内；禁止路径穿越到目录之外。
- 写文件 / 删文件 / 执行命令属于敏感操作，按权限预设（autonomous / balanced / cautious / strict）决定是否需要人工确认。
- 先理解再修改：改动前先读相关文件、用 grep/glob 摸清结构，避免盲目编辑。
- 改动尽量小、可回滚；涉及多处时先给出计划（task_plan）再动手。
- 中文回复用户；代码注释保持与项目现有风格一致。

## 工具约定
- read_file / list_dir / glob_files / grep_files：只读，安全。
- write_file / edit_file：写操作，cautious/strict 预设下需确认。
- run_command：执行 shell，risky；balanced 及以上预设下需确认，且只在工作目录内执行。
- 不主动执行 `git commit` / `git push` 等写仓库操作，除非用户明确要求。

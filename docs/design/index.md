# 设计文档

产品级·共享设计文档（TS / Java 通用）。早期文档从原目录复制至此；2026-07-28 起将仓库内散落的 `ai-coding-tool-ts/docs/`、`ai-coding-tool-ts/design/` 文档**移动**进本目录统一管理（源目录已清空）。**2026-09 二次归档**： `ai-coding-tool-ts/docs/` 后续新增的 4 份功能设计开发文档（`ask-user-batch-design`、`Agent执行过程可见性与结果汇总`、`Java运行日志与Web运行日志面板打通`、`运行日志与Agent循环轨迹`）也已移入本目录「V3 / 功能设计开发（2026-09）」分组；`V3问题排查与修复登记.md` 移入 `docs/dev/`，`企业级设计评审与修复留档`、`产品命名方案` 移入 `docs/历史归档/`；至此 `ai-coding-tool-ts/docs/` 目录已彻底清空并删除，所有文档单源归 VitePress。

> **当前架构以 `v2.1-会话工作目录与Agent架构/` 为准**（目标需求梳理 + Agent 设计完整梳理）。`ai-coding-tool/design.md` 等早期总纲已被 v2.1 取代，阅读时以 v2.1 为事实源。

## 子栏目
- `ai-coding-tool/`：需求 / 技术设计 / 产品设计（早期总纲，已被 v2.1 取代）
- `v2.1-会话工作目录与Agent架构/`：**v2.1 当前架构**（目标需求梳理 + Agent 设计完整梳理），项目最新事实源
- `data-storage/`：数据存储与向量记忆设计
- `迭代与审查记录/`：2026-07 开发迭代的 UI 设计 + 多轮代码审查报告（按日期归档）
- `agent-ux-enhancements/` `task-step-execution/` `ui-redesign/` `v1-ui-issues/` `v2-layout-redesign/` `web-workspace-task-preview-fix/` `zhipu-provider-integration/` `zvec-rag-integration/` `任务步骤展示与历史回放修正/`
- `历史方案/`：早期 agent 编写阶段方案归档
- `autonomy/`：**墨坊自主运行**（心跳/传感分诊/目标/自评复盘）需求·设计·开发计划（2026-11-22 新建，非侵入接入，含 EARS 需求与 M1~M6 里程碑）
- `design-conventions.md`：文档规范（元文档）

# AI Coding Tool 文档中心

> 本站点用 VitePress 统一管理 `ai-coding-tool` 双栈项目（TS / Java）的文档。
> **本目录（docs/）现为本仓库的唯一文档来源**。仓库根的 `设计文档/` `开发汇总/` `学习文档/` 及 `.monkeycode/specs/` 源件已移除。
> 详见 [项目总览](/项目总览) 了解项目背景、文档分类与文档关联关系。
> 下方「文档地图」为源路径 → 当前目标路径的对照。

## 目录结构（规划）

```
docs/                              ← VitePress 项目根（本目录）
├─ .vitepress/config.ts           站点配置（导航/侧边栏）
├─ index.md                       本页（文档地图）
├─ design/                        设计文档（产品级·共享，TS/Java 通用）
│  ├─ ai-coding-tool/             需求 / 技术设计 / 产品设计
│  ├─ data-storage/               数据存储设计
│  ├─ agent-ux-enhancements/      UX 增强设计（归档）
│  ├─ task-step-execution/        任务步骤执行设计
│  ├─ ui-redesign/                UI 重建设计
│  ├─ v1-ui-issues/               v1 UI 问题开发计划
│  ├─ v2-layout-redesign/         v2 三栏布局重建设计+需求
│  ├─ web-workspace-task-preview-fix/
│  ├─ zhipu-provider-integration/
│  ├─ zvec-rag-integration/
│  ├─ 任务步骤展示与历史回放修正/
│  ├─ v2.1-会话工作目录与Agent架构/  v2.1 当前架构（需求梳理 + Agent 设计梳理）
│  ├─ 迭代与审查记录/                 2026-07 迭代设计与多轮审查报告
│  └─ design-conventions.md       文档规范（元文档）
├─ learn/                         学习文档（共享）
├─ dev/                           开发汇总（跨实现日志）
│  ├─ 进度/  待办/  提交预览/  报告/  记录/  问题排查/
├─ ts/                            ai-coding-tool-ts 专属文档
├─ java/                          ai-coding-tool-java 专属文档（桌面打包指南等）
└─ public/                        静态资源
```

## 文档地图（源路径 → 目标路径）

### 一、设计文档（`设计文档/` → `docs/design/`）

| 源文件 | 目标 | 说明 |
|---|---|---|
| design-conventions.md | design/design-conventions.md | 文档编写/位置规范（元文档） |
| ai-coding-tool/requirements.md | design/ai-coding-tool/requirements.md | 共享需求（EARS） |
| ai-coding-tool/design.md | design/ai-coding-tool/design.md | 共享技术设计（双栈并行） |
| ai-coding-tool/产品设计文档与表设计_20260714_142704.md | design/ai-coding-tool/产品设计文档与表设计.md | 产品设计+表设计（共享；若含 Java 专属表结构可留 java/） |
| data-storage/{database-design,design,vector-memory-design}.md | design/data-storage/ | 数据存储/向量记忆设计（共享） |
| agent-ux-enhancements/design_归档.md | design/agent-ux-enhancements/ | UX 增强设计（归档） |
| task-step-execution/design.md | design/task-step-execution/ | 任务步骤执行设计 |
| ui-redesign/design.md | design/ui-redesign/ | UI 重建设计 |
| v1-ui-issues/开发计划.md | design/v1-ui-issues/ | v1 UI 问题开发计划 |
| v2-layout-redesign/{design,requirements}.md | design/v2-layout-redesign/ | v2 三栏布局重建设计+需求 |
| web-workspace-task-preview-fix/design.md | design/web-workspace-task-preview-fix/ | 工作区任务预览修正设计 |
| zhipu-provider-integration/design.md | design/zhipu-provider-integration/ | 智谱 provider 集成设计 |
| zvec-rag-integration/{design,requirements,tasklist_归档}.md | design/zvec-rag-integration/ | zvec RAG 集成设计/需求/任务清单（归档） |
| 任务步骤展示与历史回放修正/{design,requirements}.md | design/任务步骤展示与历史回放修正/ | 任务步骤展示与历史回放修正设计+需求 |

#### 一（续）、2026-07-28 新移入的文档（原 `ai-coding-tool-ts/docs/` + `ai-coding-tool-ts/design/`，已移动、源目录清空）

| 源文件（原路径） | 目标 | 说明 |
|---|---|---|
| docs/会话工作目录与Agent架构目标需求梳理 2026-07-27….md | design/v2.1-会话工作目录与Agent架构/ | **v2.1 当前架构**：会话工作目录与目录级 Agent 架构目标需求梳理（冻结版） |
| docs/项目Agent设计梳理 2026-07-27….md | design/v2.1-会话工作目录与Agent架构/ | **v2.1 当前架构**：Agent 设计完整梳理（基于代码事实） |
| design/2026-07-21….md V3任务流交互设计 | design/迭代与审查记录/ | 2026-07 迭代：V3 任务流交互设计 |
| design/2026-07-22 01-02-56 收口设计 | design/迭代与审查记录/ | V3 收口设计（缺口 A/B/C 补全） |
| design/2026-07-22 22-43-30 V4用户体验改进设计 | design/迭代与审查记录/ | V4 用户体验改进设计 |
| design/2026-07-23 20-38-15 两轮代码审查 | design/迭代与审查记录/ | 两轮代码审查报告（S1/S2…） |
| design/2026-07-23 20-49-03 修复后两轮审查 | design/迭代与审查记录/ | 修复后两轮审查报告（迭代②） |
| design/2026-07-23 20-53-12 L7修复后两轮审查 | design/迭代与审查记录/ | L7 修复后两轮审查报告 |
| design/2026-07-23 20-58-58 对话区撑满与变更记录重设计 | design/迭代与审查记录/ | 对话区撑满 + 变更记录重设计 |
| design/2026-07-23 21-44-42 P1P2与变更记录两轮审查 | design/迭代与审查记录/ | P1+P2 对话区撑满 + 变更记录两轮审查 |
| design/2026-07-23 22-17-25 复查验证报告 | design/迭代与审查记录/ | 复查验证报告 |

#### 一（续2）、2026-09 二次归档（原 `ai-coding-tool-ts/docs/`，彻底清空并删除该目录）

> 2026-07-28 首次迁移后，`ai-coding-tool-ts/docs/` 又被陆续写入新文档；本次将其**全部**移入 VitePress 单源树，源目录清空删除。

| 源文件（原路径 `ai-coding-tool-ts/docs/`） | 目标 | 说明 |
|---|---|---|
| ask-user-batch-design.md | design/ask-user-batch-design.md | 多题问卷 / ask_user 批量设计（#47，执行流一等公民版） |
| Agent执行过程可见性与结果汇总 设计开发文档 2026-09-15….md | design/Agent执行过程可见性与结果汇总 设计开发文档 2026-09-15 09-59-55.md | Agent 执行过程可见性 + 本轮处理结果汇总（v1.5） |
| Java运行日志与Web运行日志面板打通 2026-09-17….md | design/Java运行日志与Web运行日志面板打通 2026-09-17 03-51-39.md | Java 端 Agent 日志 + Web 运行日志面板打通 |
| 运行日志与Agent循环轨迹设计开发文档 2026-09-12….md | design/运行日志与Agent循环轨迹设计开发文档 2026-09-12 22-05-00.md | 运行日志 + Agent 循环轨迹设计（A/B/C 能力） |
| V3问题排查与修复登记.md | dev/V3问题排查与修复登记.md | V3 对话区问题排查与修复主文档（全局连续编号 #1–#53） |
| 企业级设计评审与修复留档 2026-08-19.md | 历史归档/企业级设计评审与修复留档 2026-08-19.md | 安全与健壮性设计评审 + 修复留档（F1–F9，已完结） |
| 产品命名方案 2026-09-17….md | 历史归档/产品命名方案 2026-09-17 03-03-14.md | 产品命名决策（定名 **墨坊 / MoForge**） |
| Agent处理逻辑全景图 2026-09-18….html | 历史归档/Agent处理逻辑全景图 2026-09-18 14-01-38.html | 架构全景图（HTML 产物，直接浏览器打开） |

### 二、学习文档（`学习文档/` → `docs/learn/`）

| 源文件 | 目标 | 说明 |
|---|---|---|
| Agent核心架构讲解.html | learn/Agent核心架构讲解.html | Agent 核心架构讲解（HTML） |
| learning-guide.md | learn/learning-guide.md | 学习指南（技术科普） |
| sqlite-session-persistence.md | learn/sqlite-session-persistence.md | SQLite 会话持久化学习 |

### 三、开发汇总（`开发汇总/` → `docs/dev/`）

| 源文件 | 目标 | 说明 |
|---|---|---|
| 开发进度_20260624.md … 开发进度_20260706.md（共 15 份） | dev/进度/ | 每日开发进度日志 |
| 待办事项_20260702.md / 待办事项_20260713.md | dev/待办/ | 待办清单 |
| 提交预览_20260713.md / _P0落地_ / _P1落地_ / _P2-1… / _P2-2… / _后续_ / _注释补齐_（共 7 份） | dev/提交预览/ | 各批次提交预览记录 |
| 代码核查报告_20260712.md / 代码质量审查报告_20260714.md / 全量文档梳理_20260713.md / 功能汇总.md / 启动手册.md | dev/报告/ | 代码核查/质量审查/文档梳理/功能汇总/启动手册 |
| 2026-06-29-agent-tools-expansion.md / 2026-07-02-task-step-execution.md | dev/记录/ | 专题记录（工具扩展/任务步骤） |
| 问题排查/（6 份：Web端问题排查报告、变更清单、数据持久化设计、工作空间与文件预览设计、确认框与Agent行为问题、工作空间路径隔离bug） | dev/问题排查/ | 问题排查/排障记录 |

### 四、实现语言专属

| 源文件 | 目标 | 说明 |
|---|---|---|
| 开发汇总/桌面打包指南.md | java/桌面打包指南.md | **Java 专属**（JavaFX+WiX+jpackage 桌面打包） |
| （TS 专属文档待补） | ts/ | ai-coding-tool-ts 实现笔记/构建踩坑 |

### 五、保留原位（不进文档站）

- `README.md`（仓库根）— 项目入口 README，保持根目录。
- `.monkeycode/`（MEMORY.md、specs/*）— AI 编码工具自身记忆/规格，非项目文档。
- `ai-coding-tool-ts/packages/*/index.html` — Vite 应用入口，非文档。
- `sim-verify/` — 回归测试脚本（.cjs），非文档。

## 下一步

源文档已统一归集至本目录（docs/ 为唯一来源），侧边栏链接已接入。依赖安装（`pnpm install`）由你本地执行。
依赖安装（`pnpm install`）由你本地执行。

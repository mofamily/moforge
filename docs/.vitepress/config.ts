import { defineConfig } from 'vitepress'

// AI Coding Tool 文档中心 —— VitePress 配置
export default defineConfig({
  title: 'AI Coding Tool 文档中心',
  description: 'ai-coding-tool 双栈(TS / Java)项目文档统一管理',
  lang: 'zh-CN',
  // 设计文档大量使用 <占位符> 写法（如 <projectPath>/.agent/profile.json）。
  // 关闭原始 HTML 透传，使其作为纯文本渲染，避免 VitePress 的 Vue 编译器把 <xxx> 当标签报错。
  markdown: {
    html: false,
  },
  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      { text: '项目总览', link: '/项目总览' },
      { text: '设计文档', link: '/design/' },
      { text: '学习文档', link: '/learn/' },
      { text: 'Python 后端', link: '/python/' },
      { text: 'Spring AI 调研', link: '/spring-ai/' },
      { text: '开发汇总', link: '/dev/' },
      { text: '历史归档', link: '/历史归档/' },
    ],
    sidebar: {
      '/项目总览': [{ text: '项目总览', items: [{ text: '项目总览', link: '/项目总览' }] }],
      '/design/': [
        {
          text: '概览与规范',
          collapsed: false,
          items: [
            { text: '设计文档概览', link: '/design/' },
            { text: '文档规范', link: '/design/design-conventions' },
          ],
        },
        {
          text: '核心架构与需求',
          collapsed: false,
          items: [
            { text: 'AI Coding Tool 技术设计', link: '/design/ai-coding-tool/design' },
            { text: '需求文档', link: '/design/ai-coding-tool/requirements' },
            { text: '产品设计与表设计', link: '/design/ai-coding-tool/产品设计文档与表设计' },
            { text: '【v2.1】会话工作目录与 Agent 架构 — 目标需求梳理', link: '/design/v2.1-会话工作目录与Agent架构/会话工作目录与Agent架构目标需求梳理 2026-07-27 13-48-09' },
            { text: '【v2.1】Agent 设计完整梳理', link: '/design/v2.1-会话工作目录与Agent架构/项目Agent设计梳理 2026-07-27 14-39-29' },
          ],
        },
        {
          text: 'V3 / 功能设计开发（2026-09）',
          collapsed: false,
          items: [
            { text: '多题问卷 / ask_user 批量设计（#47）', link: '/design/ask-user-batch-design' },
            { text: 'Agent 执行过程可见性与结果汇总', link: '/design/Agent执行过程可见性与结果汇总 设计开发文档 2026-09-15 09-59-55' },
            { text: 'Java 运行日志与 Web 运行日志面板打通', link: '/design/Java运行日志与Web运行日志面板打通 2026-09-17 03-51-39' },
            { text: '运行日志与 Agent 循环轨迹', link: '/design/运行日志与Agent循环轨迹设计开发文档 2026-09-12 22-05-00' },
          ],
        },
        {
          text: '数据存储与 RAG',
          collapsed: true,
          items: [
            { text: '数据存储设计', link: '/design/data-storage/design' },
            { text: '向量记忆设计', link: '/design/data-storage/vector-memory-design' },
            { text: 'zvec RAG 集成设计', link: '/design/zvec-rag-integration/design' },
            { text: 'zvec RAG 集成需求', link: '/design/zvec-rag-integration/requirements' },
          ],
        },
        {
          text: '功能差距与路线图（待实现）',
          collapsed: false,
          items: [
            { text: '功能差距与路线图', link: '/design/功能差距与路线图 2026-09-28' },
            { text: '沙盒执行隔离详细设计（功能 C）', link: '/design/沙盒执行隔离详细设计 2026-09-28' },
            { text: '子代理架构详细设计（功能 D）', link: '/design/子代理架构详细设计 2026-09-28' },
            { text: '多模态图片上传详细设计（功能 E）', link: '/design/多模态图片上传详细设计 2026-09-28' },
          ],
        },
        {
          text: 'UI 重建演进',
          collapsed: true,
          items: [
            { text: 'v1 UI 问题开发计划', link: '/design/v1-ui-issues/开发计划' },
            { text: 'v2 三栏布局重建设计', link: '/design/v2-layout-redesign/design' },
            { text: 'v2 三栏布局重建需求', link: '/design/v2-layout-redesign/requirements' },
            { text: 'v3 界面融合需求', link: '/design/v3-ui-redesign/requirements' },
            { text: 'v3 界面融合设计', link: '/design/v3-ui-redesign/design' },
            { text: 'v3 UI 重设计', link: '/design/v3-ui-redesign/review-notes' },
            { text: 'UX 增强设计（归档）', link: '/design/agent-ux-enhancements/design_归档' },
            { text: 'UI 重建设计', link: '/design/ui-redesign/design' },
            { text: '工作空间任务预览修正', link: '/design/web-workspace-task-preview-fix/design' },
            { text: '智谱 Provider 集成', link: '/design/zhipu-provider-integration/design' },
            { text: '任务步骤执行设计', link: '/design/task-step-execution/design' },
            { text: '任务步骤展示与历史回放', link: '/design/任务步骤展示与历史回放修正/design' },
          ],
        },
        {
          text: '迭代与审查记录（2026-07）',
          collapsed: true,
          items: [
            { text: 'V3 任务流交互设计', link: '/design/迭代与审查记录/2026-07-21 08-22-43 V3任务流交互设计' },
            { text: 'V3 收口设计', link: '/design/迭代与审查记录/2026-07-22 01-02-56 收口设计' },
            { text: 'V4 用户体验改进设计', link: '/design/迭代与审查记录/2026-07-22 22-43-30 V4用户体验改进设计' },
            { text: '两轮代码审查报告', link: '/design/迭代与审查记录/2026-07-23 20-38-15 两轮代码审查' },
            { text: '修复后两轮审查报告', link: '/design/迭代与审查记录/2026-07-23 20-49-03 修复后两轮审查' },
            { text: 'L7 修复后两轮审查报告', link: '/design/迭代与审查记录/2026-07-23 20-53-12 L7修复后两轮审查' },
            { text: '对话区撑满与变更记录重设计', link: '/design/迭代与审查记录/2026-07-23 20-58-58 对话区撑满与变更记录重设计' },
            { text: 'P1+P2 与变更记录两轮审查', link: '/design/迭代与审查记录/2026-07-23 21-44-42 P1P2与变更记录两轮审查' },
            { text: '复查验证报告', link: '/design/迭代与审查记录/2026-07-23 22-17-25 复查验证报告' },
          ],
        },
        {
          text: '历史方案归档（早期 agent 编写）',
          collapsed: true,
          items: [
            { text: '归档说明', link: '/design/历史方案/' },
            { text: '上下文管理与任务执行 · 设计', link: '/design/历史方案/context-management-20260629-design' },
            { text: '上下文管理与任务执行 · 任务清单', link: '/design/历史方案/context-management-20260629-tasklist' },
            { text: 'V1 Agent UX & Persistence · 设计', link: '/design/历史方案/v1-agent-ux-persistence-design' },
            { text: 'V1 Agent UX & Persistence · 需求', link: '/design/历史方案/v1-agent-ux-persistence-requirements' },
          ],
        },
      ],
      '/learn/': [
        {
          text: '入门',
          collapsed: false,
          items: [
            { text: '概览', link: '/learn/' },
            { text: '从零讲一遍 Agent 核心架构', link: '/learn/agent-architecture-101' },
            { text: '学习指南', link: '/learn/learning-guide' },
            { text: '架构总览', link: '/learn/architecture-overview' },
            { text: '快速上手', link: '/learn/quick-start' },
          ],
        },
        {
          text: 'Agent 核心',
          collapsed: false,
          items: [
            { text: 'Agent 开发实战', link: '/learn/agent-development' },
            { text: '会话工作目录与 Agent 架构 (v2.1)', link: '/learn/workspace-agent' },
          ],
        },
        {
          text: '子系统专题',
          collapsed: true,
          items: [
            { text: 'LLM Provider 适配层', link: '/learn/llm-provider' },
            { text: '工具系统', link: '/learn/tools-system' },
            { text: 'RAG 检索增强', link: '/learn/rag' },
            { text: '会话记忆', link: '/learn/session-memory' },
            { text: '任务规划', link: '/learn/task-planning' },
            { text: 'MCP 与插件', link: '/learn/mcp-plugins' },
          ],
        },
        {
          text: '数据与安全',
          collapsed: true,
          items: [
            { text: 'SQLite 会话持久化', link: '/learn/sqlite-session-persistence' },
            { text: '安全红线', link: '/learn/security' },
          ],
        },
      ],
      '/dev/': [
        {
          text: '开发汇总',
          collapsed: false,
          items: [{ text: '概览', link: '/dev/' }],
        },
        {
          text: 'V3 对话区问题排查登记',
          collapsed: false,
          items: [
            { text: 'V3 问题排查与修复登记（主文档 #1–#53）', link: '/dev/V3问题排查与修复登记' },
          ],
        },
        {
          text: '开发日志（记忆整合）',
          collapsed: false,
          items: [
            { text: '总览（蒸馏）', link: '/dev/开发日志/总览' },
            { text: '2026-07 奠基与 V3 打磨', link: '/dev/开发日志/2026-07-奠基与V3打磨' },
            { text: '2026-08 权限架构与类型治理', link: '/dev/开发日志/2026-08-权限架构与类型治理' },
            { text: '2026-09 可视化与 SpringAI 与总结机制', link: '/dev/开发日志/2026-09-可视化与SpringAI与总结机制' },
            { text: '原始日志（40 份按日期）', link: '/dev/开发日志/原始日志/' },
          ],
        },
      ],
      '/历史归档/': [
        {
          text: '历史归档',
          collapsed: false,
          items: [
            { text: '归档说明', link: '/历史归档/' },
            { text: '企业级设计评审与修复留档（2026-08-19）', link: '/历史归档/企业级设计评审与修复留档 2026-08-19' },
            { text: '产品命名方案（2026-09-17，定名墨坊/MoForge）', link: '/历史归档/产品命名方案 2026-09-17 03-03-14' },
          ],
        },
      ],
      '/spring-ai/': [
        {
          text: 'Spring AI 技术栈调研',
          collapsed: false,
          items: [
            { text: '调研总览', link: '/spring-ai/' },
            { text: 'Java Spring AI Alibaba 后端', link: '/spring-ai/java-backend' },
          ],
        },
      ],
      '/python/': [
        {
          text: 'deepagent 后端（Python）',
          collapsed: false,
          items: [
            { text: '总览', link: '/python/' },
            { text: '架构与前端契约', link: '/python/架构与前端契约' },
            { text: '任务规划实现', link: '/python/任务规划实现' },
            { text: '运行与部署', link: '/python/运行与部署' },
          ],
        },
      ],
    },
  },
})

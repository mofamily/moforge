import { defineConfig } from 'vitepress'

// AI Coding Tool 文档中心 —— VitePress 配置
export default defineConfig({
  title: 'AI Coding Tool 文档中心',
  description: 'ai-coding-tool 双栈(TS / Java)项目文档统一管理',
  lang: 'zh-CN',
  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      { text: '项目总览', link: '/项目总览' },
      { text: '设计文档', link: '/design/' },
      { text: '学习文档', link: '/learn/' },
      { text: '开发汇总', link: '/dev/' },
    ],
    sidebar: {
      '/项目总览': [{ text: '项目总览', items: [{ text: '项目总览', link: '/项目总览' }] }],
      '/design/': [
        {
          text: '设计文档',
          items: [
            { text: '概览', link: '/design/' },
            { text: '文档规范', link: '/design/design-conventions' },
            { text: 'AI Coding Tool 技术设计', link: '/design/ai-coding-tool/design' },
            { text: '需求文档', link: '/design/ai-coding-tool/requirements' },
            { text: '产品设计与表设计', link: '/design/ai-coding-tool/产品设计文档与表设计' },
            { text: '数据存储设计', link: '/design/data-storage/design' },
            { text: '任务步骤执行设计', link: '/design/task-step-execution/design' },
            { text: 'v2 三栏布局重建设计', link: '/design/v2-layout-redesign/design' },
            { text: 'v3 界面融合重建需求', link: '/design/v3-ui-redesign/requirements' },
            { text: 'v3 界面融合重建设计', link: '/design/v3-ui-redesign/design' },
            { text: 'zvec RAG 集成设计', link: '/design/zvec-rag-integration/design' },
            { text: 'UX 增强设计', link: '/design/agent-ux-enhancements/design_归档' },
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
        },
      ],
      '/learn/': [
        {
          text: '学习文档',
          items: [
            { text: '概览', link: '/learn/' },
            { text: '学习指南', link: '/learn/learning-guide' },
            { text: 'SQLite 会话持久化', link: '/learn/sqlite-session-persistence' },
            { text: 'Agent 核心架构讲解', link: '/learn/Agent核心架构讲解' },
          ],
        },
      ],
      '/dev/': [{ text: '开发汇总', items: [{ text: '概览', link: '/dev/' }] }],
    },
  },
})

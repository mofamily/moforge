# 设计文档规范

## 文档位置约定

| 文档类型 | 位置 | 命名 | 说明 |
|---------|------|------|------|
| 需求文档 | `.monkeycode/specs/{feature}/requirements.md` | EARS 规范 | 描述"做什么" |
| 技术设计 | `.monkeycode/specs/{feature}/design.md` | 架构图 + 组件设计 | 描述"怎么做" |
| 架构文档 | `.monkeycode/docs/architecture.md` | 项目级 | 整体架构说明 |
| 学习指南 | `.monkeycode/docs/learning-guide.md` | 技术科普 | 新领域学习资料 |
| 接口文档 | 代码内 JSDoc/JavaDoc | 标准注释 | 随代码维护 |
| 变更记录 | `.monkeycode/specs/{feature}/CHANGELOG.md` | 日期 + 变更内容 | 每次调整记录 |

## 设计文档编写规则

### 1. 设计必须基于真实调研
- 引用真实开源项目（opencode、claude code、aider 等）作为参考
- API 设计参考官方文档，不凭空编造
- 标注参考来源（文件链接、官方文档 URL）

### 2. 每次代码变更必须同步文档
- 变更前：在 CHANGELOG.md 记录计划变更
- 变更后：更新 design.md 相关章节
- 新增模块：在 architecture.md 补充架构描述

### 3. 文档格式规范
- 架构图使用 Mermaid（保持与项目一致）
- 接口定义使用 TypeScript interface 或 Java interface 风格
- 数据模型使用表格或代码块

### 4. 代码注释规范
- 每个文件顶部说明该文件的作用
- 每个公开接口/类说明职责
- 关键逻辑行内注释解释 Why（不解释 What）
- 技术术语首次出现时添加说明

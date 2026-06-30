---
name: commit-review
description: Git 提交前的变更文件审核流程。当需要提交代码变更时，按功能分组梳理文件、编写提交信息、呈现预览供用户确认后再执行提交。适用于任何 Git 项目。当用户提到"提交"、"commit"、"git commit"、"提交预览"、"变更梳理"、"提交确认"、"按功能提交"、"提交代码"、"我准备提交代码"、"预提交"、"准备commit"、"帮我提交"、"可以提交了"等表述时，主动触发本技能。
version: 1.0.0
---

# Git 提交审核标准流程

## 工作流概览

```
收集变更 → 识别排除项 → 按功能分组 → 呈现预览 → 迭代确认 → 逐组提交 → 验证
```

核心原则：**先预览后提交，未确认不执行**。用户必须对分组、文件清单、提交信息全部确认后，才执行 `git add` 和 `git commit`。

---

## 步骤1：收集变更

并行执行以下命令，获取完整的变更全貌：

```bash
git status -s                    # 简短状态（A/M/D/?? 前缀）
git diff --stat                  # 已跟踪文件的变更统计
git diff --cached --stat         # 已暂存文件的变更统计（如有）
git log --oneline -5             # 最近5条提交，了解提交风格
```

将所有变更文件分为三类：
- **Modified (M)**：修改已有文件
- **Added (A) / Untracked (??)**：新增文件
- **Deleted (D)**：删除文件

---

## 步骤2：识别排除项

以下文件/目录**自动排除**，不纳入提交：

### 通用排除模式

| 模式 | 说明 |
|------|------|
| `.idea/` `.vscode/` `.atomcode/` | IDE 配置和缓存 |
| `*.iml` `*.iws` `*.ipr` | IntelliJ 项目文件 |
| `graph.bin` | IDE 索引文件 |
| `*.class` `target/` `build/` `out/` | 编译产物 |
| `node_modules/` `.gradle/` | 依赖目录 |
| `*.log` `logs/` | 日志文件 |
| `.DS_Store` `Thumbs.db` | 系统文件 |
| `.env.local` `.env.*.local` | 本地环境变量 |

### 需判断的排除项

以下文件需要**检查内容**后决定是否排除：

| 类型 | 判断依据 |
|------|---------|
| 测试/调试代码 | 包含 `Thread.sleep`、`System.out.println` 调试输出、临时代码注释 |
| 本地查询脚本 | `queries/` 目录下的个人SQL文件、查询控制台记录 |
| 临时文件 | 用户明确说"不需要提交"的文件 |
| 敏感信息 | 包含密码、API Key、Token 的文件 |

对每个排除项记录排除原因，在预览中展示。

---

## 步骤3：按功能分组

将待提交文件按**功能模块/业务域**分组，每组对应一个独立的 commit。

### 分组原则

1. **功能优先**：同一功能的所有相关文件归为一组（Java + SQL + 文档 + 配置）
2. **粒度适中**：一个分组通常 3-15 个文件，过少说明拆太细，过多说明应再拆
3. **独立性**：每个分组应能独立编译通过，不依赖其他分组的文件
4. **顺序合理**：基础改动（DDL、枚举）排前面，依赖方（Service、Controller）排后面

### 分组命名

用简短的功能域名称作为分组标签，如：`scheduler`、`websocket`、`cache`、`user`、`docs`、`config`。

---

## 步骤4：呈现预览

按以下标准格式输出提交预览：

### 预览输出模板

```
## 提交预览

### 排除文件
| 文件 | 排除原因 |
|------|---------|
| .idea/workspace.xml | IDE 缓存 |
| queries/查询控制台.sql | 本地查询脚本 |
| DataCleanTask.java | 测试代码，含 Thread.sleep |

### Commit 1/N: {type}({scope}): {标题}

{多行详细描述}

**文件清单（{N}个）：**
- M  src/main/java/.../XxxController.java
- M  src/main/java/.../XxxServiceImpl.java
- A  src/main/java/.../XxxDTO.java
- M  file/调整后sql脚本/mysql/建表语句.sql

---

### Commit 2/N: {type}({scope}): {标题}

{多行详细描述}

**文件清单（{N}个）：**
- ...
```

---

## 步骤5：迭代确认

输出预览后，明确询问：

> 以上分组和提交信息是否 OK？你可以：
> 1. 调整某个分组的文件（移入/移出）
> 2. 修改提交信息
> 3. 排除额外文件
> 4. 确认无误，开始提交

收到用户反馈后：
- 如有调整 → 更新预览并重新展示
- 如确认 → 进入执行阶段

**禁止在用户确认前执行任何 git add 或 git commit。**

---

## 提交信息规范

采用 **Conventional Commits** 格式，语言跟随项目惯例（中文项目用中文，英文项目用英文）：

### 格式

```
type(scope): 简短标题（不超过50字）

详细描述（可选，多行）：
- 具体改动点1
- 具体改动点2
- ...
```

### type 类型

| type | 含义 |
|------|------|
| feat | 新功能 |
| fix | 修复 Bug |
| refactor | 重构（不改变外部行为） |
| docs | 文档变更 |
| style | 代码格式调整（空格、缩进等） |
| test | 测试相关 |
| chore | 构建/工具链/依赖变更 |
| perf | 性能优化 |

### scope 选择

- 使用功能模块名称：`scheduler`、`websocket`、`cache`、`user`、`auth`
- 如果项目有约定 scope（如 monorepo 的包名），遵循项目约定
- 无明确 scope 时可省略：`feat: 标题`

### 描述原则

- 标题行说明**做了什么**（What），不解释为什么
- 详细描述说明**为什么这样做**（Why）和**具体改了什么**
- 每个改动点一行，用 `-` 列表

---

## 执行与验证

用户确认后，按分组顺序逐个执行：

### 执行流程（每个 commit）

```bash
# 1. 暂存该分组的所有文件（逐个指定，不用 git add .）
git add file1.java file2.java file3.sql

# 2. 提交
git commit -m "$(cat <<'EOF'
type(scope): 标题

- 详情1
- 详情2
EOF
)"
```

### 注意事项

- 使用 `git add <具体文件>` 逐个添加，**禁止 `git add .` 或 `git add -A`**
- 提交信息通过 HEREDOC 传递，避免 shell 转义问题
- 每提交一个 commit 后立即确认成功再继续下一个

### 最终验证

所有 commit 执行完毕后：

```bash
git log --oneline -N          # 展示刚提交的 N 个 commit
git status -s                 # 确认工作区干净（仅剩排除的文件）
```

向用户展示最终结果：
```
已提交 N 个 commit：
- abc1234 feat(scheduler): 标题
- def5678 fix(cache): 标题

工作区剩余未跟踪文件（已排除）：
?? queries/查询控制台.sql
```

---

## 反模式与陷阱

| 反模式 | 正确做法 |
|--------|---------|
| 未预览直接提交 | 必须先输出预览，用户确认后才执行 |
| `git add .` 或 `git add -A` | 逐个 `git add <文件>` 精确控制 |
| 所有文件放一个 commit | 按功能分组，每组独立 commit |
| 提交信息只写"update"或"fix" | 用 Conventional Commits 格式，标题+详情 |
| 提交测试/调试代码 | 识别并排除临时测试代码 |
| 提交 IDE 缓存文件 | 自动排除 .idea/ .vscode/ 等 |
| 用户说"按上次的方式" | 查阅 `git log` 复用之前的 scope 和格式风格 |
| 一次性提交后不验证 | 提交后跑 `git log --oneline` + `git status` 确认 |

---

## 特殊场景

### 用户说"按上一次的提交方式"

```bash
git log --oneline -10    # 查看最近提交历史
```

复用之前的 scope 命名、提交信息风格、文件分组粒度。

### 变更文件过多（>30个）

- 先输出文件总数和按目录的统计摘要
- 建议拆分为 3-5 个 commit
- 询问用户是否有优先提交的功能模块

### 只有配置文件/文档变更

- 单独归为 `chore` 或 `docs` 类型的 commit
- 不与功能代码混在同一个 commit 中

### 用户要求修改已确认的分组

- 重新输出调整后的完整预览
- 再次等待确认
- 不执行部分提交（要么全部确认，要么重新调整）

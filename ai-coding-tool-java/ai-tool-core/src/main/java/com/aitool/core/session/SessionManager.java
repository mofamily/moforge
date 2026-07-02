package com.aitool.core.session;

import com.aitool.core.model.Message;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.sql.*;
import java.time.Instant;
import java.util.*;

/**
 * SQLite 会话持久化管理器
 *
 * 用 SQLite 数据库替代 JSON 文件存储对话历史。
 * 数据库文件位于 ~/.ai-coding-tool/sessions.db
 *
 * 设计理由:
 * - SQLite 支持结构化查询 (按时间/项目/关键词搜索历史)
 * - WAL 模式支持并发读写
 * - 单文件存储，无需额外服务
 * - JDBC API 标准化，与 Java 生态无缝集成
 *
 * 参考: 设计文档数据模型 (design.md:429-465)
 */
public class SessionManager {

    private static final Path DB_PATH = Path.of(
            System.getProperty("user.home"), ".ai-coding-tool", "sessions.db");
    private static final Path SESSION_DIR = Path.of(
            System.getProperty("user.home"), ".ai-coding-tool", "sessions");

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final String dbUrl;

    public SessionManager() {
        this(DB_PATH.toString());
    }

    /**
     * @param dbPath SQLite 数据库文件路径
     */
    public SessionManager(String dbPath) {
        this.dbUrl = "jdbc:sqlite:" + dbPath;
        try {
            Files.createDirectories(Path.of(dbPath).getParent());
        } catch (IOException ignored) { }
        initSchema();
    }

    /**
     * 获取数据库连接
     */
    private Connection getConnection() throws SQLException {
        Connection conn = DriverManager.getConnection(dbUrl);
        // 启用 WAL 模式和外键约束
        try (Statement stmt = conn.createStatement()) {
            stmt.execute("PRAGMA journal_mode=WAL");
            stmt.execute("PRAGMA foreign_keys=ON");
        }
        return conn;
    }

    /**
     * 创建数据库表结构
     *
     * 表设计:
     * - conversations: 会话元数据 (主键 id、名称、项目路径、模型、时间)
     * - messages: 对话消息，通过 conversation_id 外键关联到 conversations
     */
    private void initSchema() {
        try (Connection conn = getConnection();
             Statement stmt = conn.createStatement()) {
            stmt.execute("""
                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    project_path TEXT NOT NULL DEFAULT '',
                    model TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """);
            stmt.execute("""
                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL DEFAULT '',
                    tool_calls TEXT,
                    tokens INTEGER DEFAULT 0,
                    created_at TEXT NOT NULL
                )
            """);
            stmt.execute("""
                CREATE INDEX IF NOT EXISTS idx_messages_conv
                ON messages(conversation_id, created_at)
            """);

            // Task execution tables
            stmt.execute("""
                CREATE TABLE IF NOT EXISTS task_plans (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                    user_message TEXT NOT NULL,
                    goal TEXT NOT NULL DEFAULT '',
                    scope TEXT NOT NULL DEFAULT '',
                    constraints_json TEXT NOT NULL DEFAULT '[]',
                    steps_count INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','running','completed','failed','cancelled','paused')),
                    current_step_index INTEGER NOT NULL DEFAULT 0,
                    total_complexity INTEGER,
                    estimated_duration TEXT,
                    started_at TEXT,
                    completed_at TEXT,
                    created_at TEXT NOT NULL
                )
            """);
            stmt.execute("""
                CREATE INDEX IF NOT EXISTS idx_task_plans_session
                ON task_plans(session_id, created_at)
            """);
            stmt.execute("""
                CREATE TABLE IF NOT EXISTS task_steps (
                    id TEXT PRIMARY KEY,
                    plan_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,
                    step_index INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','running','completed','failed','skipped')),
                    safety TEXT NOT NULL DEFAULT 'safe'
                        CHECK (safety IN ('safe','risky','dangerous')),
                    complexity TEXT NOT NULL DEFAULT 'simple'
                        CHECK (complexity IN ('simple','moderate','complex')),
                    dependencies_json TEXT NOT NULL DEFAULT '[]',
                    tool_calls_json TEXT NOT NULL DEFAULT '[]',
                    result_summary TEXT NOT NULL DEFAULT '',
                    error_message TEXT,
                    started_at TEXT,
                    completed_at TEXT,
                    created_at TEXT NOT NULL
                )
            """);
            stmt.execute("""
                CREATE INDEX IF NOT EXISTS idx_task_steps_plan
                ON task_steps(plan_id, step_index)
            """);
            stmt.execute("""
                CREATE TABLE IF NOT EXISTS task_tool_calls (
                    id TEXT PRIMARY KEY,
                    step_id TEXT NOT NULL REFERENCES task_steps(id) ON DELETE CASCADE,
                    plan_id TEXT NOT NULL REFERENCES task_plans(id) ON DELETE CASCADE,
                    tool_name TEXT NOT NULL,
                    request_json TEXT NOT NULL DEFAULT '{}',
                    response_json TEXT NOT NULL DEFAULT '{}',
                    status TEXT NOT NULL DEFAULT 'success'
                        CHECK (status IN ('success','error','timeout')),
                    duration_ms INTEGER,
                    created_at TEXT NOT NULL
                )
            """);
            stmt.execute("""
                CREATE INDEX IF NOT EXISTS idx_task_tool_calls_step
                ON task_tool_calls(step_id, created_at)
            """);
            stmt.execute("""
                CREATE INDEX IF NOT EXISTS idx_task_tool_calls_plan
                ON task_tool_calls(plan_id, created_at)
            """);
            stmt.execute("""
                CREATE INDEX IF NOT EXISTS idx_task_tool_calls_name
                ON task_tool_calls(tool_name, created_at)
            """);
        } catch (SQLException e) {
            throw new RuntimeException("Failed to initialize SQLite schema", e);
        }
    }

    /**
     * 列出所有会话 (按更新时间倒序)
     *
     * @return 会话元数据列表，含消息数量
     */
    public List<Map<String, Object>> listSessions() {
        List<Map<String, Object>> sessions = new ArrayList<>();
        String sql = """
            SELECT c.*, COUNT(m.id) as message_count
            FROM conversations c
            LEFT JOIN messages m ON m.conversation_id = c.id
            GROUP BY c.id
            ORDER BY c.updated_at DESC
        """;
        try (Connection conn = getConnection();
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            while (rs.next()) {
                sessions.add(Map.of(
                    "id", rs.getString("id"),
                    "name", rs.getString("name"),
                    "projectPath", rs.getString("project_path"),
                    "model", rs.getString("model"),
                    "createdAt", rs.getString("created_at"),
                    "updatedAt", rs.getString("updated_at"),
                    "messageCount", rs.getInt("message_count")
                ));
            }
        } catch (SQLException e) {
            return List.of();
        }
        return sessions;
    }

    /**
     * 保存会话 (创建或更新)
     *
     * 使用事务保证数据一致性:
     * - 已存在的会话: 更新元数据, 删除旧消息后重新插入
     * - 新会话: 同时插入元数据和消息
     *
     * @param id       会话 ID
     * @param name     会话名称
     * @param messages 完整消息列表
     */
    public void saveSession(String id, String name, List<Message> messages)
            throws SQLException {
        saveSession(id, name, messages, "", "");
    }

    /**
     * 保存会话 (含项目和模型信息)
     */
    public void saveSession(String id, String name, List<Message> messages,
                            String projectPath, String model) throws SQLException {
        String now = Instant.now().toString();
        try (Connection conn = getConnection()) {
            conn.setAutoCommit(false);
            try {
                // 检查是否已存在，获取原始创建时间
                String createdAt = now;
                try (PreparedStatement ps = conn.prepareStatement(
                        "SELECT created_at FROM conversations WHERE id = ?")) {
                    ps.setString(1, id);
                    try (ResultSet rs = ps.executeQuery()) {
                        if (rs.next()) createdAt = rs.getString("created_at");
                    }
                }

                // Upsert 会话元数据
                try (PreparedStatement ps = conn.prepareStatement("""
                    INSERT OR REPLACE INTO conversations
                    (id, name, project_path, model, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                """)) {
                    ps.setString(1, id);
                    ps.setString(2, name);
                    ps.setString(3, projectPath);
                    ps.setString(4, model);
                    ps.setString(5, createdAt);
                    ps.setString(6, now);
                    ps.executeUpdate();
                }

                // 删除旧消息
                try (PreparedStatement ps = conn.prepareStatement(
                        "DELETE FROM messages WHERE conversation_id = ?")) {
                    ps.setString(1, id);
                    ps.executeUpdate();
                }

                // 插入新消息
                try (PreparedStatement ps = conn.prepareStatement("""
                    INSERT INTO messages
                    (id, conversation_id, role, content, tool_calls, tokens, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                """)) {
                    for (Message m : messages) {
                        ps.setString(1, UUID.randomUUID().toString());
                        ps.setString(2, id);
                        ps.setString(3, m.role());
                        ps.setString(4, m.content() instanceof String
                                ? (String) m.content() : objectMapper.writeValueAsString(m.content()));
                        ps.setString(5, null); // tool_calls 暂不持久化
                        ps.setInt(6, estimateTokens(m));
                        ps.setString(7, now);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }

                conn.commit();
            } catch (Exception e) {
                conn.rollback();
                if (e instanceof SQLException se) throw se;
                throw new SQLException("Failed to save session", e);
            } finally {
                conn.setAutoCommit(true);
            }
        }
    }

    /**
     * 加载会话的所有消息
     *
     * @param id 会话 ID
     * @return 消息列表 (按创建时间升序)
     */
    public List<Message> loadSession(String id) {
        List<Message> messages = new ArrayList<>();
        String sql = """
            SELECT role, content FROM messages
            WHERE conversation_id = ?
            ORDER BY created_at ASC
        """;
        try (Connection conn = getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    messages.add(new Message(
                        rs.getString("role"),
                        rs.getString("content"),
                        null, null
                    ));
                }
            }
        } catch (SQLException e) {
            return new ArrayList<>();
        }
        return messages;
    }

    /**
     * 删除会话及其所有消息
     *
     * @param id 会话 ID
     * @return 是否成功删除
     */
    public boolean deleteSession(String id) {
        try (Connection conn = getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "DELETE FROM conversations WHERE id = ?")) {
            ps.setString(1, id);
            return ps.executeUpdate() > 0;
        } catch (SQLException e) {
            return false;
        }
    }

    /**
     * 导出会话为 JSON 文件
     *
     * 保持与旧版 JSON 存储格式兼容,
     * 以便其他工具或跨版本导入。
     *
     * @param id         会话 ID
     * @param exportPath 导出文件路径
     * @return 是否成功导出
     */
    public boolean exportSession(String id, String exportPath) {
        try (Connection conn = getConnection()) {
            Map<String, Object> conv = null;
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT * FROM conversations WHERE id = ?")) {
                ps.setString(1, id);
                try (ResultSet rs = ps.executeQuery()) {
                    if (!rs.next()) return false;
                    conv = new LinkedHashMap<>();
                    conv.put("id", rs.getString("id"));
                    conv.put("name", rs.getString("name"));
                    conv.put("createdAt", rs.getString("created_at"));
                    conv.put("updatedAt", rs.getString("updated_at"));
                }
            }

            List<Message> messages = loadSession(id);
            Map<String, Object> data = new LinkedHashMap<>(conv);
            data.put("messages", messagesToMaps(messages));
            data.put("messageCount", messages.size());

            objectMapper.writerWithDefaultPrettyPrinter()
                    .writeValue(Path.of(exportPath).toFile(), data);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 从 JSON 文件导入会话
     *
     * 支持导入旧版 JSON 格式的会话文件。
     *
     * @param filePath JSON 文件路径
     * @return 导入后的会话 ID, 失败返回 null
     */
    @SuppressWarnings("unchecked")
    public String importSession(String filePath) {
        try {
            Map<String, Object> data = objectMapper.readValue(
                    Path.of(filePath).toFile(), Map.class);
            String id = (String) data.getOrDefault("id",
                    "import-" + System.currentTimeMillis());
            String name = (String) data.getOrDefault("name", "Imported Session");
            String projectPath = (String) data.getOrDefault("projectPath", "");
            String model = (String) data.getOrDefault("model", "");

            List<Map<String, Object>> rawMsgs =
                    (List<Map<String, Object>>) data.getOrDefault("messages", List.of());
            List<Message> messages = new ArrayList<>();
            for (Map<String, Object> m : rawMsgs) {
                messages.add(new Message(
                    (String) m.getOrDefault("role", "user"),
                    (String) m.getOrDefault("content", ""),
                    null, null
                ));
            }

            saveSession(id, name, messages, projectPath, model);
            return id;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 获取会话元数据 (不含消息)
     */
    public Map<String, Object> getSessionMeta(String id) {
        String sql = """
            SELECT c.*, COUNT(m.id) as message_count
            FROM conversations c
            LEFT JOIN messages m ON m.conversation_id = c.id
            WHERE c.id = ?
            GROUP BY c.id
        """;
        try (Connection conn = getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return Map.of(
                        "id", rs.getString("id"),
                        "name", rs.getString("name"),
                        "projectPath", rs.getString("project_path"),
                        "model", rs.getString("model"),
                        "createdAt", rs.getString("created_at"),
                        "updatedAt", rs.getString("updated_at"),
                        "messageCount", rs.getInt("message_count")
                    );
                }
            }
        } catch (SQLException ignored) { }
        return null;
    }

    /**
     * 生成全局唯一的会话 ID。
     *
     * 使用 UUID 保证绝对唯一性，不再依赖时间戳。
     */
    public String generateId() {
        return UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }

    // ---- 私有辅助方法 ----

    /**
     * 估算消息的 Token 数量
     *
     * 使用简单字符数除以 3.5 的粗略算法。
     * 正式的 Token 计数需要接入 tiktoken 等编码器。
     */
    private int estimateTokens(Message m) {
        Object content = m.content();
        if (content instanceof String s) {
            return (int) Math.ceil(s.length() / 3.5);
        }
        return 0;
    }

    /**
     * 消息列表转为 Map 列表 (用于 JSON 序列化)
     */
    private static List<Map<String, Object>> messagesToMaps(List<Message> messages) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Message m : messages) {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("role", m.role());
            map.put("content", m.content());
            if (m.toolCallId() != null) map.put("tool_call_id", m.toolCallId());
            result.add(map);
        }
        return result;
    }
}

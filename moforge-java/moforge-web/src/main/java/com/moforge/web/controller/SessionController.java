package com.moforge.web.controller;

import com.moforge.web.dto.SessionInfo;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 会话管理接口：维护前端可见的会话列表（内存存储）。
 *
 * <p>会话以 {@code Map<sessionId, SessionInfo>} 保存在内存（{@link ConcurrentHashMap}），
 * 服务重启即丢失。每个会话对应一次 Agent 交互上下文，供前端创建、查询、改名与删除。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */

@RestController
@RequestMapping("/api/sessions")
public class SessionController {

    /**
     * 会话仓储：sessionId → 会话元信息，并发安全，重启丢失。
     */
    private final Map<String, SessionInfo> sessions = new ConcurrentHashMap<>();

    /**
     * GET /api/sessions — 列出全部会话。
     *
     * @return 会话信息列表
     */
    @GetMapping
    public List<SessionInfo> list() {
        return new ArrayList<>(sessions.values());
    }

    /**
     * POST /api/sessions — 新建会话并生成唯一 ID。
     *
     * <p>name 缺省时按序号自动命名；model/projectPath 允许缺省。</p>
     *
     * @param body 请求体，可选 name / model / projectPath
     * @return 新建的会话信息
     */
    @PostMapping
    public SessionInfo create(@RequestBody Map<String, String> body) {
        String id = UUID.randomUUID().toString();
        String name = body.getOrDefault("name", "会话 " + (sessions.size() + 1));
        SessionInfo session = new SessionInfo(id, name, body.getOrDefault("model", "unknown"));
        session.setProjectPath(body.getOrDefault("projectPath", ""));
        session.setCreatedAt(Instant.now().toString());
        session.setUpdatedAt(Instant.now().toString());
        sessions.put(id, session);
        return session;
    }

    /**
     * GET /api/sessions/{id} — 按 ID 查询单个会话。
     *
     * @param id 会话 ID
     * @return 200 命中会话；404 若不存在
     */
    @GetMapping("/{id}")
    public ResponseEntity<SessionInfo> get(@PathVariable String id) {
        SessionInfo session = sessions.get(id);
        if (session == null) return ResponseEntity.notFound().build();
        return ResponseEntity.ok(session);
    }

    /**
     * PUT /api/sessions/{id} — 更新会话（当前仅支持修改 name）。
     *
     * @param id   会话 ID
     * @param body 请求体，含可选 name
     * @return 200 更新后的会话；404 若不存在
     */
    @PutMapping("/{id}")
    public ResponseEntity<SessionInfo> update(@PathVariable String id, @RequestBody Map<String, Object> body) {
        SessionInfo session = sessions.get(id);
        if (session == null) return ResponseEntity.notFound().build();
        if (body.containsKey("name")) session.setName((String) body.get("name"));
        session.setUpdatedAt(Instant.now().toString());
        return ResponseEntity.ok(session);
    }

    /**
     * DELETE /api/sessions/{id} — 删除会话。
     *
     * @param id 会话 ID
     * @return 200 且 status=deleted
     */
    @DeleteMapping("/{id}")
    public ResponseEntity<Map<String, String>> delete(@PathVariable String id) {
        sessions.remove(id);
        return ResponseEntity.ok(Map.of("status", "deleted"));
    }
}

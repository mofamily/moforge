package com.aitool.web.controller;

import com.aitool.web.dto.SessionInfo;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@RestController
@RequestMapping("/api/sessions")
public class SessionController {

    private final Map<String, SessionInfo> sessions = new ConcurrentHashMap<>();

    @GetMapping
    public List<SessionInfo> list() {
        return new ArrayList<>(sessions.values());
    }

    @PostMapping
    public SessionInfo create(@RequestBody Map<String, String> body) {
        String id = UUID.randomUUID().toString();
        String name = body.getOrDefault("name", "会话 " + (sessions.size() + 1));
        SessionInfo session = new SessionInfo(id, name, body.getOrDefault("model", "unknown"));
        session.setProjectPath(body.getOrDefault("projectPath", ""));
        session.setCreatedAt(java.time.Instant.now().toString());
        session.setUpdatedAt(java.time.Instant.now().toString());
        sessions.put(id, session);
        return session;
    }

    @GetMapping("/{id}")
    public ResponseEntity<SessionInfo> get(@PathVariable String id) {
        SessionInfo session = sessions.get(id);
        if (session == null) return ResponseEntity.notFound().build();
        return ResponseEntity.ok(session);
    }

    @PutMapping("/{id}")
    public ResponseEntity<SessionInfo> update(@PathVariable String id, @RequestBody Map<String, Object> body) {
        SessionInfo session = sessions.get(id);
        if (session == null) return ResponseEntity.notFound().build();
        if (body.containsKey("name")) session.setName((String) body.get("name"));
        session.setUpdatedAt(java.time.Instant.now().toString());
        return ResponseEntity.ok(session);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Map<String, String>> delete(@PathVariable String id) {
        sessions.remove(id);
        return ResponseEntity.ok(Map.of("status", "deleted"));
    }
}

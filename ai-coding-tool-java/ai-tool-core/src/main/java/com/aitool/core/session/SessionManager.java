package com.aitool.core.session;

import com.aitool.core.model.Message;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.*;

public class SessionManager {

    private static final Path SESSION_DIR = Path.of(
            System.getProperty("user.home"), ".ai-coding-tool", "sessions");
    private final ObjectMapper objectMapper = new ObjectMapper();

    public List<Map<String, Object>> listSessions() {
        try {
            Files.createDirectories(SESSION_DIR);
            List<Map<String, Object>> sessions = new ArrayList<>();
            try (var stream = Files.list(SESSION_DIR)) {
                for (Path file : stream.toList()) {
                    String name = file.getFileName().toString();
                    if (!name.endsWith(".json")) continue;
                    try {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> data = objectMapper.readValue(file.toFile(), Map.class);
                        sessions.add(Map.of(
                            "id", data.getOrDefault("id", name),
                            "name", data.getOrDefault("name", "Unnamed"),
                            "createdAt", data.getOrDefault("createdAt", ""),
                            "updatedAt", data.getOrDefault("updatedAt", ""),
                            "messageCount", data.getOrDefault("messageCount", 0)
                        ));
                    } catch (IOException ignored) { }
                }
            }
            sessions.sort((a, b) -> String.valueOf(b.get("updatedAt"))
                    .compareTo(String.valueOf(a.get("updatedAt"))));
            return sessions;
        } catch (IOException e) {
            return List.of();
        }
    }

    public void saveSession(String id, String name, List<Message> messages) throws IOException {
        Files.createDirectories(SESSION_DIR);
        String now = Instant.now().toString();
        Map<String, Object> data;
        Path sessionPath = sessionPath(id);
        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> existing = objectMapper.readValue(sessionPath.toFile(), Map.class);
            existing.put("updatedAt", now);
            existing.put("messages", messagesToMaps(messages));
            existing.put("messageCount", messages.size());
            data = existing;
        } catch (IOException e) {
            data = new LinkedHashMap<>();
            data.put("id", id);
            data.put("name", name);
            data.put("createdAt", now);
            data.put("updatedAt", now);
            data.put("messages", messagesToMaps(messages));
            data.put("messageCount", messages.size());
        }
        objectMapper.writerWithDefaultPrettyPrinter().writeValue(sessionPath.toFile(), data);
    }

    @SuppressWarnings("unchecked")
    public List<Message> loadSession(String id) {
        try {
            Map<String, Object> data = objectMapper.readValue(sessionPath(id).toFile(), Map.class);
            List<Map<String, Object>> rawMsgs = (List<Map<String, Object>>) data.getOrDefault("messages", List.of());
            List<Message> messages = new ArrayList<>();
            for (Map<String, Object> m : rawMsgs) {
                messages.add(new Message(
                    (String) m.getOrDefault("role", "user"),
                    (String) m.getOrDefault("content", ""),
                    (String) m.getOrDefault("tool_call_id", null),
                    null // tool_calls reconstruction not needed for persistence
                ));
            }
            return messages;
        } catch (IOException e) {
            return new ArrayList<>();
        }
    }

    public boolean deleteSession(String id) {
        try {
            Files.deleteIfExists(sessionPath(id));
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    public boolean exportSession(String id, String exportPath) {
        try {
            Files.copy(sessionPath(id), Path.of(exportPath), StandardCopyOption.REPLACE_EXISTING);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    public String importSession(String filePath) {
        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> data = objectMapper.readValue(Path.of(filePath).toFile(), Map.class);
            String id = (String) data.getOrDefault("id", "import-" + System.currentTimeMillis());
            Files.createDirectories(SESSION_DIR);
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(sessionPath(id).toFile(), data);
            return id;
        } catch (IOException e) {
            return null;
        }
    }

    public String generateId() {
        return Instant.now().toString().replace(":", "").replace("-", "").substring(0, 12)
                + "-" + Long.toHexString(System.nanoTime()).substring(0, 6);
    }

    private Path sessionPath(String id) {
        return SESSION_DIR.resolve(id + ".json");
    }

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

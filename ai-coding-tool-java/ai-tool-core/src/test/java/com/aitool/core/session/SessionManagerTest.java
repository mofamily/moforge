package com.aitool.core.session;

import com.aitool.core.model.Message;
import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

class SessionManagerTest {

    private static final Path TEST_DB = Path.of("/tmp/java-test-sessions.db");
    private SessionManager sm;

    @BeforeEach
    void setUp() {
        sm = new SessionManager(TEST_DB.toString());
    }

    @AfterEach
    void tearDown() {
        try { Files.deleteIfExists(TEST_DB); } catch (IOException ignored) { }
    }

    @Test
    void generateIdProducesUniqueIds() throws InterruptedException {
        String id1 = sm.generateId();
        Thread.sleep(1100); // ensure different time segments
        String id2 = sm.generateId();
        assertNotNull(id1);
        assertNotNull(id2);
        assertNotEquals(id1, id2);
    }

    @Test
    void saveAndLoadSession() throws SQLException {
        String id = sm.generateId();
        List<Message> msgs = List.of(
            new Message("user", "hello", null, null),
            new Message("assistant", "hi there", null, null)
        );
        sm.saveSession(id, "Test Session", msgs, "/workspace/test", "test-model");

        Map<String, Object> meta = sm.getSessionMeta(id);
        assertNotNull(meta);
        assertEquals("Test Session", meta.get("name"));
        assertEquals(2L, ((Number) meta.get("messageCount")).longValue());
        assertEquals("/workspace/test", meta.get("projectPath"));

        List<Message> loaded = sm.loadSession(id);
        assertEquals(2, loaded.size());
        assertEquals("user", loaded.get(0).role());
        assertEquals("hello", loaded.get(0).content());
        assertEquals("assistant", loaded.get(1).role());
    }

    @Test
    void saveSessionUpdatesExisting() throws SQLException {
        String id = sm.generateId();
        sm.saveSession(id, "Initial", List.of(new Message("user", "msg1", null, null)), "/tmp", "gpt");
        sm.saveSession(id, "Updated", List.of(
            new Message("user", "msg1", null, null),
            new Message("assistant", "reply1", null, null),
            new Message("user", "msg2", null, null)
        ), "/tmp", "gpt");

        Map<String, Object> meta = sm.getSessionMeta(id);
        assertEquals("Updated", meta.get("name"));
        assertEquals(3L, ((Number) meta.get("messageCount")).longValue());
        assertEquals(3, sm.loadSession(id).size());
    }

    @Test
    void listSessions() throws SQLException {
        String id1 = sm.generateId();
        sm.saveSession(id1, "Session A", List.of(), "/tmp", "");
        String id2 = sm.generateId();
        sm.saveSession(id2, "Session B", List.of(), "/tmp", "");

        List<Map<String, Object>> sessions = sm.listSessions();
        assertTrue(sessions.size() >= 2);
        List<String> ids = sessions.stream().map(s -> (String) s.get("id")).toList();
        assertTrue(ids.contains(id1));
        assertTrue(ids.contains(id2));
    }

    @Test
    void deleteSession() throws SQLException {
        String id = sm.generateId();
        sm.saveSession(id, "ToDelete", List.of(new Message("user", "test", null, null)), "/tmp", "");
        sm.deleteSession(id);
        assertNull(sm.getSessionMeta(id));
        assertTrue(sm.loadSession(id).isEmpty());
    }

    @Test
    void deleteNonExistentSessionDoesNotThrow() {
        assertDoesNotThrow(() -> sm.deleteSession("non-existent"));
    }

    @Test
    void exportAndImportSession() throws SQLException {
        String id = sm.generateId();
        sm.saveSession(id, "Export Test", List.of(
            new Message("user", "what is java", null, null),
            new Message("assistant", "Java is...", null, null)
        ), "/workspace/java", "claude");

        Path exportFile = Path.of("/tmp/java-test-export.json");
        sm.exportSession(id, exportFile.toString());

        String importedId = sm.importSession(exportFile.toString());
        assertNotNull(importedId);

        List<Message> imported = sm.loadSession(importedId);
        assertEquals(2, imported.size());
        assertEquals("user", imported.get(0).role());
        assertEquals("what is java", imported.get(0).content());

        assertEquals("Export Test", sm.getSessionMeta(importedId).get("name"));
        try { Files.deleteIfExists(exportFile); } catch (IOException ignored) { }
    }

    @Test
    void importNonExistentFileReturnsNull() {
        assertNull(sm.importSession("/tmp/non-existent-file.json"));
    }
}

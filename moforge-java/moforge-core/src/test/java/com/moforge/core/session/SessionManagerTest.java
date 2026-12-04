package com.moforge.core.session;

import com.moforge.core.model.Message;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 会话管理器单元测试。
 * <p>
 * 覆盖会话 ID 唯一性、会话写入与重载，以及临时测试库清理等场景。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
class SessionManagerTest {
    /**
     * TEST_DB。
     */

    private static final Path TEST_DB = Path.of("/tmp/java-test-sessions.db");
    /**
     * 被测会话管理器实例（SessionManager），每个用例复用
     */
    private SessionManager sm;

    @BeforeEach

    /**
     * set Up。
     *
     * @return 无返回值
     */
    void setUp() {
        this.sm = new SessionManager(TEST_DB.toString());
    }

    @AfterEach

    /**
     * tear Down。
     *
     * @return 无返回值
     */
    void tearDown() {
        try {
            Files.deleteIfExists(TEST_DB);
        } catch (IOException ignored) {
        }
    }

    @Test

    /**
     * generate Id Produces Unique Ids。
     *
     * @return 无返回值
     */
    void generateIdProducesUniqueIds() throws InterruptedException {
        String id1 = sm.generateId();
        Thread.sleep(1100); // ensure different time segments
        String id2 = sm.generateId();
        assertNotNull(id1);
        assertNotNull(id2);
        assertNotEquals(id1, id2);
    }

    @Test

    /**
     * save And Load Session。
     *
     * @return 无返回值
     */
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

    /**
     * save Session Updates Existing。
     *
     * @return 无返回值
     */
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

    /**
     * list Sessions。
     *
     * @return 无返回值
     */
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

    /**
     * delete Session。
     *
     * @return 无返回值
     */
    void deleteSession() throws SQLException {
        String id = sm.generateId();
        sm.saveSession(id, "ToDelete", List.of(new Message("user", "test", null, null)), "/tmp", "");
        sm.deleteSession(id);
        assertNull(sm.getSessionMeta(id));
        assertTrue(sm.loadSession(id).isEmpty());
    }

    @Test

    /**
     * delete Non Existent Session Does Not Throw。
     *
     * @return 无返回值
     */
    void deleteNonExistentSessionDoesNotThrow() {
        assertDoesNotThrow(() -> sm.deleteSession("non-existent"));
    }

    @Test

    /**
     * export And Import Session。
     *
     * @return 无返回值
     */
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
        try {
            Files.deleteIfExists(exportFile);
        } catch (IOException ignored) {
        }
    }

    @Test

    /**
     * import Non Existent File Returns Null。
     *
     * @return 无返回值
     */
    void importNonExistentFileReturnsNull() {
        assertNull(sm.importSession("/tmp/non-existent-file.json"));
    }
}

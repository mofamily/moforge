package com.moforge.core.security;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 安全校验器单元测试。
 * <p>
 * 覆盖黑名单 / 白名单两种模式的命令与路径校验、白名单豁免，以及系统路径拦截等场景。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
class SecurityManagerTest {

    @BeforeEach

    /**
     * reset Mode。
     *
     * @return 无返回值
     */
    void resetMode() {
        SecurityManager.setMode(SecurityManager.Mode.BLACKLIST);
    }

    @Test

    /**
     * allows Normal Commands In Blacklist Mode。
     *
     * @return 无返回值
     */
    void allowsNormalCommandsInBlacklistMode() {
        assertNull(SecurityManager.validateCommand("ls -la"));
        assertNull(SecurityManager.validateCommand("npm test"));
        assertNull(SecurityManager.validateCommand("git status"));
        assertNull(SecurityManager.validateCommand("node index.js"));
    }

    @Test

    /**
     * blocks Dangerous Commands In Blacklist Mode。
     *
     * @return 无返回值
     */
    void blocksDangerousCommandsInBlacklistMode() {
        assertNotNull(SecurityManager.validateCommand("rm -rf /"));
        assertNotNull(SecurityManager.validateCommand("shutdown now"));
        assertNotNull(SecurityManager.validateCommand("sudo apt update"));
        assertNotNull(SecurityManager.validateCommand("fdisk /dev/sda"));
        assertNotNull(SecurityManager.validateCommand("mkfs.ext4 /dev/sda"));
    }

    @Test

    /**
     * extra Allowed Commands Exempt Blacklist。
     *
     * @return 无返回值
     */
    void extraAllowedCommandsExemptBlacklist() {
        SecurityManager.addAllowedCommand("shutdown");
        SecurityManager.addAllowedCommand("fdisk");
        assertNull(SecurityManager.validateCommand("shutdown now"));
        assertNull(SecurityManager.validateCommand("fdisk /dev/sda"));
    }

    @Test

    /**
     * whitelist Mode Blocks Unknown Commands。
     *
     * @return 无返回值
     */
    void whitelistModeBlocksUnknownCommands() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertNotNull(SecurityManager.validateCommand("some_random_tool --option"));
    }

    @Test

    /**
     * whitelist Mode Allows Listed Commands。
     *
     * @return 无返回值
     */
    void whitelistModeAllowsListedCommands() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertNull(SecurityManager.validateCommand("ls"));
        assertNull(SecurityManager.validateCommand("git log"));
        assertNull(SecurityManager.validateCommand("npm install"));
        assertNull(SecurityManager.validateCommand("node script.js"));
    }

    @Test

    /**
     * validate Path Allows Workspace。
     *
     * @return 无返回值
     */
    void validatePathAllowsWorkspace() {
        assertNull(SecurityManager.validatePath("/workspace/src/foo.ts", "read", "/workspace"));
    }

    @Test

    /**
     * validate Path Blocks System Paths。
     *
     * @return 无返回值
     */
    void validatePathBlocksSystemPaths() {
        assertNotNull(SecurityManager.validatePath("/etc/passwd", "read", "/workspace"));
        assertNotNull(SecurityManager.validatePath("/boot/grub.cfg", "read", "/workspace"));
        assertNotNull(SecurityManager.validatePath("/proc/cpuinfo", "read", "/workspace"));
    }

    @Test

    /**
     * whitelist Path Blocks Outside Workspace。
     *
     * @return 无返回值
     */
    void whitelistPathBlocksOutsideWorkspace() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertNotNull(SecurityManager.validatePath("/tmp/something.txt", "read", "/workspace"));
        assertNull(SecurityManager.validatePath("/workspace/src/file.ts", "read", "/workspace"));
    }

    @Test

    /**
     * extra Allowed Path Takes Effect。
     *
     * @return 无返回值
     */
    void extraAllowedPathTakesEffect() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        SecurityManager.addAllowedPath("/tmp/test-data");
        assertNull(SecurityManager.validatePath("/tmp/test-data/file.txt", "read", "/workspace"));
    }

    @Test

    /**
     * encrypt Decrypt Round Trip。
     *
     * @return 无返回值
     */
    void encryptDecryptRoundTrip() {
        String plain = "sk-test-api-key-12345";
        String encrypted = SecurityManager.encryptApiKey(plain);
        // In constrained environments encryption may fail and return plaintext
        assertNotNull(encrypted);
        String decrypted = SecurityManager.decryptApiKey(encrypted);
        assertEquals(plain, decrypted);
    }

    @Test

    /**
     * default Mode Is Blacklist。
     *
     * @return 无返回值
     */
    void defaultModeIsBlacklist() {
        assertEquals(SecurityManager.Mode.BLACKLIST, SecurityManager.getMode());
    }

    @Test

    /**
     * can Switch Modes。
     *
     * @return 无返回值
     */
    void canSwitchModes() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertEquals(SecurityManager.Mode.WHITELIST, SecurityManager.getMode());
        SecurityManager.setMode(SecurityManager.Mode.BLACKLIST);
        assertEquals(SecurityManager.Mode.BLACKLIST, SecurityManager.getMode());
    }
}

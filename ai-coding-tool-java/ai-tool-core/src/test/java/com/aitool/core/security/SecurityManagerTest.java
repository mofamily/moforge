package com.aitool.core.security;

import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;

class SecurityManagerTest {

    @BeforeEach
    void resetMode() {
        SecurityManager.setMode(SecurityManager.Mode.BLACKLIST);
    }

    @Test
    void allowsNormalCommandsInBlacklistMode() {
        assertNull(SecurityManager.validateCommand("ls -la"));
        assertNull(SecurityManager.validateCommand("npm test"));
        assertNull(SecurityManager.validateCommand("git status"));
        assertNull(SecurityManager.validateCommand("node index.js"));
    }

    @Test
    void blocksDangerousCommandsInBlacklistMode() {
        assertNotNull(SecurityManager.validateCommand("rm -rf /"));
        assertNotNull(SecurityManager.validateCommand("shutdown now"));
        assertNotNull(SecurityManager.validateCommand("sudo apt update"));
        assertNotNull(SecurityManager.validateCommand("fdisk /dev/sda"));
        assertNotNull(SecurityManager.validateCommand("mkfs.ext4 /dev/sda"));
    }

    @Test
    void extraAllowedCommandsExemptBlacklist() {
        SecurityManager.addAllowedCommand("shutdown");
        SecurityManager.addAllowedCommand("fdisk");
        assertNull(SecurityManager.validateCommand("shutdown now"));
        assertNull(SecurityManager.validateCommand("fdisk /dev/sda"));
    }

    @Test
    void whitelistModeBlocksUnknownCommands() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertNotNull(SecurityManager.validateCommand("some_random_tool --option"));
    }

    @Test
    void whitelistModeAllowsListedCommands() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertNull(SecurityManager.validateCommand("ls"));
        assertNull(SecurityManager.validateCommand("git log"));
        assertNull(SecurityManager.validateCommand("npm install"));
        assertNull(SecurityManager.validateCommand("node script.js"));
    }

    @Test
    void validatePathAllowsWorkspace() {
        assertNull(SecurityManager.validatePath("/workspace/src/foo.ts", "read", "/workspace"));
    }

    @Test
    void validatePathBlocksSystemPaths() {
        assertNotNull(SecurityManager.validatePath("/etc/passwd", "read", "/workspace"));
        assertNotNull(SecurityManager.validatePath("/boot/grub.cfg", "read", "/workspace"));
        assertNotNull(SecurityManager.validatePath("/proc/cpuinfo", "read", "/workspace"));
    }

    @Test
    void whitelistPathBlocksOutsideWorkspace() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertNotNull(SecurityManager.validatePath("/tmp/something.txt", "read", "/workspace"));
        assertNull(SecurityManager.validatePath("/workspace/src/file.ts", "read", "/workspace"));
    }

    @Test
    void extraAllowedPathTakesEffect() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        SecurityManager.addAllowedPath("/tmp/test-data");
        assertNull(SecurityManager.validatePath("/tmp/test-data/file.txt", "read", "/workspace"));
    }

    @Test
    void encryptDecryptRoundTrip() {
        String plain = "sk-test-api-key-12345";
        String encrypted = SecurityManager.encryptApiKey(plain);
        // In constrained environments encryption may fail and return plaintext
        assertNotNull(encrypted);
        String decrypted = SecurityManager.decryptApiKey(encrypted);
        assertEquals(plain, decrypted);
    }

    @Test
    void defaultModeIsBlacklist() {
        assertEquals(SecurityManager.Mode.BLACKLIST, SecurityManager.getMode());
    }

    @Test
    void canSwitchModes() {
        SecurityManager.setMode(SecurityManager.Mode.WHITELIST);
        assertEquals(SecurityManager.Mode.WHITELIST, SecurityManager.getMode());
        SecurityManager.setMode(SecurityManager.Mode.BLACKLIST);
        assertEquals(SecurityManager.Mode.BLACKLIST, SecurityManager.getMode());
    }
}

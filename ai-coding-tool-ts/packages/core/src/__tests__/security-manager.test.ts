import { describe, it, expect } from "vitest";
import {
  validateCommand,
  validatePath,
  setSecurityMode,
  getSecurityMode,
  encryptApiKey,
  decryptApiKey,
  addAllowedCommand,
  addAllowedPath,
} from "../security/security-manager";

describe("SecurityManager", () => {
  describe("validateCommand - 黑名单模式", () => {
    it("允许普通命令", () => {
      const r = validateCommand("ls -la");
      expect(r.allowed).toBe(true);
    });

    it("允许开发工具命令", () => {
      expect(validateCommand("npm test").allowed).toBe(true);
      expect(validateCommand("git status").allowed).toBe(true);
      expect(validateCommand("node index.js").allowed).toBe(true);
    });

    it("阻止危险命令", () => {
      expect(validateCommand("rm -rf /").allowed).toBe(false);
      expect(validateCommand("shutdown now").allowed).toBe(false);
      expect(validateCommand("sudo apt update").allowed).toBe(false);
      expect(validateCommand("fdisk /dev/sda").allowed).toBe(false);
      expect(validateCommand("mkfs.ext4 /dev/sda").allowed).toBe(false);
    });

    it("额外允许的命令可豁免黑名单", () => {
      addAllowedCommand("shutdown");
      addAllowedCommand("fdisk");
      expect(validateCommand("shutdown now").allowed).toBe(true);
      expect(validateCommand("fdisk /dev/sda").allowed).toBe(true);
    });
  });

  describe("validateCommand - 白名单模式", () => {
    it("拒绝不在白名单中的命令", () => {
      setSecurityMode("whitelist");
      const r = validateCommand("some_random_tool --option");
      expect(r.allowed).toBe(false);
      setSecurityMode("blacklist");
    });

    it("允许白名单命令", () => {
      setSecurityMode("whitelist");
      expect(validateCommand("ls").allowed).toBe(true);
      expect(validateCommand("git log").allowed).toBe(true);
      expect(validateCommand("npm install").allowed).toBe(true);
      expect(validateCommand("node script.js").allowed).toBe(true);
      expect(validateCommand("python main.py").allowed).toBe(true);
      setSecurityMode("blacklist");
    });
  });

  describe("validatePath", () => {
    it("允许工作空间内的路径", () => {
      const r = validatePath("/workspace/src/foo.ts", "read", "/workspace");
      expect(r.allowed).toBe(true);
    });

    it("禁止系统关键路径", () => {
      if (process.platform === "win32") {
        // Windows 关键系统路径
        expect(
          validatePath("C:\\Windows\\System32\\config\\SAM", "read", "C:\\workspace").allowed,
        ).toBe(false);
        expect(validatePath("C:\\Windows\\bootmgr", "read", "C:\\workspace").allowed).toBe(false);
      } else {
        expect(validatePath("/etc/passwd", "read", "/workspace").allowed).toBe(false);
        expect(validatePath("/boot/grub.cfg", "read", "/workspace").allowed).toBe(false);
      }
    });

    it("白名单模式下拒绝工作空间外路径", () => {
      setSecurityMode("whitelist");
      expect(validatePath("/tmp/something.txt", "read", "/workspace").allowed).toBe(false);
      expect(validatePath("/workspace/src/file.ts", "read", "/workspace").allowed).toBe(true);
      setSecurityMode("blacklist");
    });

    it("额外允许的路径生效", () => {
      setSecurityMode("whitelist");
      addAllowedPath("/tmp/test-data");
      expect(validatePath("/tmp/test-data/file.txt", "read", "/workspace").allowed).toBe(true);
      setSecurityMode("blacklist");
    });
  });

  describe("encryptApiKey / decryptApiKey", () => {
    it("加密后解密得到原值", () => {
      const plain = "sk-test-api-key-12345";
      const encrypted = encryptApiKey(plain);
      expect(encrypted).not.toBe(plain);
      expect(encrypted).toContain(":"); // salt:iv:ciphertext 格式

      const decrypted = decryptApiKey(encrypted);
      expect(decrypted).toBe(plain);
    });

    it("不同输入产生不同密文", () => {
      const c1 = encryptApiKey("key-aaa");
      const c2 = encryptApiKey("key-bbb");
      expect(c1).not.toBe(c2);
    });

    it("无效加密字符串返回原值（透传模式）", () => {
      // 非加密格式的字符串被当作明文透传
      expect(decryptApiKey("invalid-format")).toBe("invalid-format");
      expect(decryptApiKey("a:b")).toBe("a:b");
    });
  });

  describe("getSecurityMode / setSecurityMode", () => {
    it("默认黑名单模式", () => {
      setSecurityMode("blacklist");
      expect(getSecurityMode()).toBe("blacklist");
    });

    it("切换为白名单模式", () => {
      setSecurityMode("whitelist");
      expect(getSecurityMode()).toBe("whitelist");
      setSecurityMode("blacklist");
    });
  });
});

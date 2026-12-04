package com.moforge.core.security;

import com.moforge.core.config.DataDir;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.time.Instant;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 安全管理器
 * <p>
 * 提供 API Key 加密、操作日志、命令/路径白名单等安全功能。
 * <p>
 * 安全策略模式:
 * - blacklist (默认): 阻止危险命令，其余允许
 * - whitelist (严格): 仅允许白名单中的命令和路径
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class SecurityManager {
    /**
     * 日志记录器。
     */

    private static final Logger log = LoggerFactory.getLogger(SecurityManager.class);
    /**
     * 对称加密算法（AES-GCM 认证加密模式）
     */

    private static final String ALGORITHM = "AES/GCM/NoPadding";
    /**
     * 密钥长度（位），AES-256 对应 256
     */
    private static final int KEY_LENGTH = 256;
    /**
     * 初始化向量长度（字节），GCM 推荐 12 字节
     */
    private static final int IV_LENGTH = 12;
    /**
     * 认证标签长度（位），GCM 默认 128
     */
    private static final int TAG_LENGTH = 128;
    /**
     * 密钥派生盐值（固定常量，仅用于本地加密演示）
     */
    // ⚠️ 加密盐保留旧值：改动会导致磁盘上既有 API Key（iv:密文）全部解密失败。
    // 这是数据兼容常量，不是待改的品牌命名（全量收口 MoForge 2026-12-03 明确保留）。
    private static final byte[] SALT = "ai-coding-tool-v1-key-derivation".getBytes(StandardCharsets.UTF_8);
    /**
     * PBKDF2 密钥派生迭代次数（越大越抗暴力）
     */
    private static final int ITERATIONS = 100000;
    /**
     * LOG_DIR。
     */
    private static final Path LOG_DIR = DataDir.resolve();
    /**
     * LOG_FILE。
     */
    private static final Path LOG_FILE = LOG_DIR.resolve("operations.log");
    /**
     * encryptionAvailable。
     */
    private static Boolean encryptionAvailable = null;

    /**
     * 派生加密密钥（基于 hostname + username + 固定 salt）。
     */
    private static byte[] deriveKey() throws Exception {
        String hostname = InetAddress.getLocalHost().getHostName();
        String username = System.getProperty("user.name", "default");
        String machineId = hostname + "|" + username;
        KeySpec spec = new PBEKeySpec(machineId.toCharArray(), SALT, ITERATIONS, KEY_LENGTH);
        SecretKeyFactory factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA512");
        return factory.generateSecret(spec).getEncoded();
    }

    /**
     * 加密 API Key（AES-256-GCM）。
     * 返回格式: iv:authTag:ciphertext (hex)
     */
    public static String encryptApiKey(String plaintext) {
        if (encryptionAvailable != null && !encryptionAvailable) {
            return plaintext;
        }
        try {
            byte[] key = deriveKey();
            byte[] iv = new byte[IV_LENGTH];
            new SecureRandom().nextBytes(iv);

            Cipher cipher = Cipher.getInstance(ALGORITHM);
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"),
                    new GCMParameterSpec(TAG_LENGTH, iv));
            byte[] encrypted = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));

            encryptionAvailable = true;
            HexFormat hex = HexFormat.of();
            return hex.formatHex(iv) + ":" + hex.formatHex(encrypted);
        } catch (Exception e) {
            if (encryptionAvailable == null) {
                log.warn("API Key 加密不可用，将使用明文存储: {}", e.getMessage());
                encryptionAvailable = false;
            }
            return plaintext;
        }
    }

    /**
     * 解密 API Key。
     */
    public static String decryptApiKey(String encoded) {
        if (encryptionAvailable != null && !encryptionAvailable) return encoded;
        try {
            String[] parts = encoded.split(":");
            if (parts.length != 2) return encoded;
            byte[] key = deriveKey();
            byte[] iv = HexFormat.of().parseHex(parts[0]);
            byte[] encrypted = HexFormat.of().parseHex(parts[1]);

            Cipher cipher = Cipher.getInstance(ALGORITHM);
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"),
                    new GCMParameterSpec(TAG_LENGTH, iv));
            byte[] decrypted = cipher.doFinal(encrypted);
            return new String(decrypted, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return encoded; // 解密失败，可能是旧版明文格式
        }
    }

    /**
     * 追加操作日志。
     */
    public static void logOperation(String tool, String params, boolean success, String outputPreview) {
        try {
            Files.createDirectories(LOG_DIR);
            String line = String.format("[%s] [%s] [%s] params=%s output=%s%n",
                    Instant.now().toString(), tool,
                    success ? "OK" : "FAIL",
                    params,
                    outputPreview.length() > 200 ? outputPreview.substring(0, 200) : outputPreview);
            Files.writeString(LOG_FILE, line,
                    StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (Exception ignored) {
        }
    }

    /**
     * 读取最近的 N 条操作日志
     */
    public static String readOperationLog(int lines) {
        try {
            if (!Files.exists(LOG_FILE)) return "(无操作日志)";
            List<String> allLines = Files.readAllLines(LOG_FILE);
            int start = Math.max(0, allLines.size() - lines);
            return String.join("\n", allLines.subList(start, allLines.size()));
        } catch (Exception e) {
            return "(读取日志失败)";
        }
    }

    // ============================================================
    // 白名单 / 黑名单安全策略
    // ============================================================

    /**
     * 安全模式
     */
    public enum Mode {
        BLACKLIST,  // 默认: 阻止危险操作，其余允许
        WHITELIST   // 严格: 仅允许白名单中的操作
    }

    /**
     * currentMode。
     */

    private static Mode currentMode = Mode.BLACKLIST;

    /**
     * 始终禁止的危险命令（黑名单，无论何种安全模式都不放行）。
     *
     * <p>这些命令一旦执行可能造成不可逆后果：关机/重启、篡改引导与内核模块、分区/格式化磁盘、
     * 改动防火墙与系统用户/权限、提权（sudo/chroot）。属于项目红线，必须无条件拦截。</p>
     */
    private static final Set<String> DANGEROUS_COMMANDS = Set.of(
            "shutdown", "reboot", "poweroff", "halt", "init", "telinit",
            "update-grub", "grub-install", "sysctl", "modprobe", "insmod", "rmmod",
            "fdisk", "parted", "gdisk", "mkfs", "mount", "umount",
            "lvcreate", "lvremove", "pvcreate", "vgcreate",
            "iptables", "ip6tables", "nft", "ufw", "firewall-cmd",
            "useradd", "userdel", "usermod", "passwd", "visudo",
            "chroot", "groupadd", "groupdel", "sudo"
    );

    /**
     * 白名单命令模式（仅 WHITELIST 模式生效）。
     *
     * <p>覆盖日常开发/调试所需的只读与构建类命令；在严格模式下，凡不匹配任一模式的命令一律拒绝，
     * 将 Agent 的可执行面收敛到最小可信集合。</p>
     */
    private static final Pattern[] ALLOWED_PATTERNS = {
            Pattern.compile("^(ls|dir|cat|head|tail|wc|du|df|stat|file|find|locate)(\\s|$)"),
            Pattern.compile("^(echo|printf|grep|rg|sed|awk|sort|uniq|cut|tr|tee)(\\s|$)"),
            Pattern.compile("^(ps|top|htop|pgrep|kill|pkill|killall)(\\s|$)"),
            Pattern.compile("^(curl|wget|ping|nc|netstat|ss|dig|nslookup)(\\s|$)"),
            Pattern.compile("^(git|npm|yarn|pnpm|node|python|python3?)(\\s|$)"),
            Pattern.compile("^(pip|pip3?|go|cargo|rustc|java|javac?|mvn|gradle|make|cmake|gcc|g\\+\\+|clang)(\\s|$)"),
            Pattern.compile("^(docker|docker-compose|tsc|eslint|prettier)(\\s|$)"),
            Pattern.compile("^(uname|whoami|id|date|uptime|hostname|env|printenv)(\\s|$)"),
            Pattern.compile("^(chmod|chown)(\\s|$)"),
            Pattern.compile("^(vi|vim|nano|emacs)(\\s|$)"),
            Pattern.compile("^(tar|gzip|gunzip|zip|unzip|bzip2|bunzip2|xz)(\\s|$)"),
            Pattern.compile("^(ssh|scp|rsync)(\\s|$)"),
    };

    /**
     * 禁止访问的系统关键路径（BLACKLIST 模式下也拦截）。
     *
     * <p>这些目录承载系统配置、引导、内核与设备，任意读写都可能破坏宿主机稳定性或泄露系统信息，
     * 因此无论安全模式如何都视为红线，仅在 extraAllowedPaths 显式放行时才可访问。</p>
     */
    private static final Set<String> FORBIDDEN_PATHS = Set.of(
            "/etc", "/boot", "/sys", "/proc", "/dev"
    );

    /**
     * 禁止写入/删除的敏感目录（位于用户主目录下时拦截）。
     *
     * <p>这些目录存放 SSH 密钥、GPG、云厂商凭证（AWS/Azure/GCloud），一旦被读取或改写将导致
     * 凭证泄露，属最高优先级红线。</p>
     */
    private static final Set<String> PROTECTED_DIRS = Set.of(
            ".ssh", ".gnupg", ".aws", ".azure", ".config/gcloud"
    );

    /**
     * 运行时可扩展的允许命令（从 .aitoolrc 的 allowedCommands 加载，可解除特定危险命令拦截）
     */
    private static final Set<String> extraAllowedCommands = new HashSet<>();
    /**
     * 运行时可扩展的允许路径（从 .aitoolrc 的 allowedPaths 加载，可放行特定受保护路径）
     */
    private static final Set<String> extraAllowedPaths = new HashSet<>();

    /**
     * 添加额外允许的命令
     */
    public static void addAllowedCommand(String cmd) {
        extraAllowedCommands.add(cmd);
    }

    /**
     * 添加额外允许的路径
     */
    public static void addAllowedPath(String filePath) {
        extraAllowedPaths.add(Path.of(filePath).toAbsolutePath().normalize().toString());
    }

    /**
     * 设置安全模式
     */
    public static void setMode(Mode mode) {
        currentMode = mode;
    }

    /**
     * 获取当前安全模式
     */
    public static Mode getMode() {
        return currentMode;
    }

    /**
     * 验证命令是否允许执行
     *
     * @param command 完整的命令行字符串
     * @return 如果禁止，返回原因；如果允许，返回 null
     */
    public static String validateCommand(String command) {
        String trimmed = command.trim();
        String cmdName = trimmed.split("\\s+")[0];

        // 始终阻止危险命令（支持前缀匹配如 mkfs.ext4），同时检查额外允许列表
        for (String d : DANGEROUS_COMMANDS) {
            if (d.contains(" ")) {
                if (trimmed.startsWith(d)) {
                    if (!extraAllowedCommands.contains(cmdName)) {
                        return "命令 \"" + cmdName + "\" 被安全策略禁止";
                    }
                }
            } else {
                if (cmdName.equals(d) || cmdName.startsWith(d + ".") || trimmed.startsWith(d + " ")) {
                    if (!extraAllowedCommands.contains(cmdName)) {
                        return "命令 \"" + cmdName + "\" 被安全策略禁止";
                    }
                }
            }
        }
        if (trimmed.startsWith("rm -rf /") || trimmed.startsWith("rm -rf /*")) {
            // 递归删除根目录会摧毁整个系统，属于绝对不可触发的红线，任何模式都直接拒绝
            return "禁止递归删除根目录";
        }

        // 白名单模式: 额外检查
        if (currentMode == Mode.WHITELIST) {
            boolean matched = false;
            for (Pattern p : ALLOWED_PATTERNS) {
                if (p.matcher(trimmed).find()) {
                    matched = true;
                    break;
                }
            }
            if (!matched && !extraAllowedCommands.contains(cmdName)) {
                return "命令 \"" + cmdName + "\" 不在白名单中";
            }
        }

        return null; // 允许
    }

    /**
     * 验证文件路径是否允许操作
     *
     * @param filePath      文件路径
     * @param operation     操作类型: read, write, delete
     * @param workspaceRoot 工作空间根目录
     * @return 如果禁止，返回原因；如果允许，返回 null
     */
    public static String validatePath(String filePath, String operation, String workspaceRoot) {
        Path resolved = Path.of(filePath).toAbsolutePath().normalize();
        String resolvedStr = resolved.toString();

        // 禁止操作系统关键路径（除非在额外允许列表中）
        for (String fp : FORBIDDEN_PATHS) {
            if (resolvedStr.startsWith(fp)) {
                if (!extraAllowedPaths.stream().anyMatch(resolvedStr::startsWith)) {
                    return "路径 \"" + resolvedStr + "\" 为系统关键目录，禁止访问";
                }
            }
        }

        // 白名单模式: 仅允许工作空间内或额外允许的路径
        if (currentMode == Mode.WHITELIST) {
            Path ws = Path.of(workspaceRoot).toAbsolutePath().normalize();
            if (!resolved.startsWith(ws)
                    && extraAllowedPaths.stream().noneMatch(resolvedStr::startsWith)) {
                return "路径 \"" + resolvedStr + "\" 不在工作空间白名单中";
            }
        }

        // 禁止读取/写入/删除敏感目录
        if (resolvedStr.startsWith(System.getProperty("user.home"))) {
            for (String pd : PROTECTED_DIRS) {
                if (resolvedStr.contains(pd)) {
                    String opLabel = "delete".equals(operation) ? "删除" : "write".equals(operation) ? "写入" : "读取";
                    return "路径包含敏感目录 \"" + pd + "\"，禁止" + opLabel;
                }
            }
        }

        return null; // 允许
    }
}

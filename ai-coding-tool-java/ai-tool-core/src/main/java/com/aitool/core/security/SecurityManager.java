package com.aitool.core.security;

import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;

public class SecurityManager {

    private static final String ALGORITHM = "AES/GCM/NoPadding";
    private static final int KEY_LENGTH = 256;
    private static final int IV_LENGTH = 12;
    private static final int TAG_LENGTH = 128;
    private static final byte[] SALT = "ai-coding-tool-v1-key-derivation".getBytes(StandardCharsets.UTF_8);
    private static final int ITERATIONS = 100000;
    private static final Path LOG_DIR = Path.of(System.getProperty("user.home"), ".ai-coding-tool");
    private static final Path LOG_FILE = LOG_DIR.resolve("operations.log");

    /**
     * 派生加密密钥（基于 hostname + username + 固定 salt）。
     */
    private static byte[] deriveKey() throws Exception {
        String hostname = java.net.InetAddress.getLocalHost().getHostName();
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
        try {
            byte[] key = deriveKey();
            byte[] iv = new byte[IV_LENGTH];
            new SecureRandom().nextBytes(iv);

            Cipher cipher = Cipher.getInstance(ALGORITHM);
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"),
                    new GCMParameterSpec(TAG_LENGTH, iv));
            byte[] encrypted = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));

            HexFormat hex = HexFormat.of();
            return hex.formatHex(iv) + ":" + hex.formatHex(encrypted);
        } catch (Exception e) {
            return plaintext; // 加密失败存明文
        }
    }

    /**
     * 解密 API Key。
     */
    public static String decryptApiKey(String encoded) {
        try {
            String[] parts = encoded.split(":");
            if (parts.length != 2) return encoded; // 旧版明文格式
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
        } catch (Exception ignored) { }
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
}

package com.moforge.core.config;

import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 本地数据目录解析（全量收口 MoForge · 2026-12-03）。
 *
 * <p>现名 {@code ~/.moforge}，依次回退 {@code ~/.mofang}、{@code ~/.ai-coding-tool}，
 * 保证历代用户的配置 / 会话 / SQLite 数据不被“改名”弄丢。与 TS data-dir.ts、Python config.py 同口径。</p>
 *
 * <p>只做「回退读取」，不移动 / 删除任何既有目录。</p>
 */
public final class DataDir {
    private DataDir() {}

    /** 现名数据目录 */
    public static final String NAME = ".moforge";
    /** 上一代（兼容回退） */
    public static final String LEGACY_MOFANG = ".mofang";
    /** 更早代（兼容回退） */
    public static final String LEGACY_AI_TOOL = ".ai-coding-tool";

    private static boolean holdsData(Path dir) {
        return Files.isRegularFile(dir.resolve("config.json"))
                || Files.isRegularFile(dir.resolve("sessions.db"));
    }

    /** 解析出实际生效的数据目录（现名持有数据优先 → 上一代 → 更早代 → 现名）。 */
    public static Path resolve() {
        String override = System.getenv("MOFORGE_DATA_DIR");
        if (override == null || override.isBlank()) override = System.getenv("MOFANG_DATA_DIR");
        if (override != null && !override.isBlank()) return Path.of(expandHome(override.trim()));

        Path home = Path.of(System.getProperty("user.home"));
        Path next = home.resolve(NAME);
        Path prev = home.resolve(LEGACY_MOFANG);
        Path legacy = home.resolve(LEGACY_AI_TOOL);
        if (Files.isDirectory(next) && holdsData(next)) return next;
        if (Files.isDirectory(prev) && holdsData(prev)) return prev;
        if (Files.isDirectory(legacy)) return legacy;
        return next;
    }

    /** 展开开头的 ~ 为用户主目录。 */
    public static String expandHome(String p) {
        if (p == null) return null;
        if (p.equals("~")) return System.getProperty("user.home");
        if (p.startsWith("~/") || p.startsWith("~\\")) {
            return System.getProperty("user.home") + p.substring(1);
        }
        return p;
    }
}

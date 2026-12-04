package com.moforge.springai.tools;

/**
 * 工具风险三档（对齐 TS / Java 端 {@code RiskLevel} 与 deepagent 体系）：
 * <ul>
 *   <li>{@link #SAFE}：只读、确定，无需确认（如读文件、列目录、grep）。</li>
 *   <li>{@link #RISKY}：会修改状态，需规划层确认后执行（如写文件）。</li>
 *   <li>{@link #DANGEROUS}：可能执行命令/破坏，需 HITL 授权门（如 run_command）。</li>
 * </ul>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
public enum Risk {
    SAFE,
    RISKY,
    DANGEROUS
}

package com.moforge.core.model;

/**
 * 工具风险级别 -- 用于安全分类。
 * <p>
 * - SAFE:     只读操作（读文件、搜索），无需特殊权限
 * - MODERATE: 写操作（创建/修改文件），需用户确认
 * - DANGEROUS: 命令执行，需用户确认且额外安全检查
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public enum RiskLevel {
    /**
     * 安全级别：只读操作（如读文件、搜索），无需特殊权限即可执行。
     */
    SAFE,
    /**
     * 中度风险：写操作（如创建/修改文件），执行前需经过用户确认。
     */
    MODERATE,
    /**
     * 高风险：命令执行等危险操作，需用户确认并附加额外安全检查。
     */
    DANGEROUS
}

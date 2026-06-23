package com.aitool.core.model;

/**
 * 工具风险级别 -- 用于安全分类。
 *
 * - SAFE:     只读操作（读文件、搜索），无需特殊权限
 * - MODERATE: 写操作（创建/修改文件），需用户确认
 * - DANGEROUS: 命令执行，需用户确认且额外安全检查
 */
public enum RiskLevel {
    SAFE,
    MODERATE,
    DANGEROUS
}

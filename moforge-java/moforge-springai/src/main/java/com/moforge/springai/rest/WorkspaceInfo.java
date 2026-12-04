package com.moforge.springai.rest;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * 工作区信息（持久化到 workspaces.json）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */

@JsonIgnoreProperties(ignoreUnknown = true)
public class WorkspaceInfo {
    /**
     * 工作区唯一 ID（UUID）。
     */
    public String id;
    /**
     * 工作区名称（展示用）。
     */
    public String name;
    /**
     * 工作区物理路径（绝对路径）。
     */
    public String path;
    /**
     * 创建时间（ISO-8601）。
     */
    public String createdAt;
}

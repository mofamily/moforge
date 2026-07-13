package com.aitool.web.dto;

import java.util.ArrayList;
import java.util.List;

/**
 * 会话元信息 DTO：描述一个 Agent 会话的可展示属性。
 *
 * <p>由 {@code SessionController} 创建与维护，供前端列表展示与持久化参考。</p>
 */
public class SessionInfo {
    /** 会话唯一标识。 */
    private String id;
    /** 会话展示名称。 */
    private String name;
    /** 该会话使用的模型。 */
    private String model;
    /** 关联的项目路径。 */
    private String projectPath;
    /** 累计消息数。 */
    private int messageCount;
    /** 创建时间（ISO-8601 字符串）。 */
    private String createdAt;
    /** 最近更新时间（ISO-8601 字符串）。 */
    private String updatedAt;

    public SessionInfo() {}

    /**
     * 全参构造：创建新会话并初始化消息计数为 0。
     *
     * @param id    会话 ID
     * @param name  会话名称
     * @param model 使用的模型
     */
    public SessionInfo(String id, String name, String model) {
        this.id = id;
        this.name = name;
        this.model = model;
        this.messageCount = 0;
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getModel() { return model; }
    public void setModel(String model) { this.model = model; }
    public String getProjectPath() { return projectPath; }
    public void setProjectPath(String projectPath) { this.projectPath = projectPath; }
    public int getMessageCount() { return messageCount; }
    public void setMessageCount(int messageCount) { this.messageCount = messageCount; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
}

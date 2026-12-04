package com.moforge.web.dto;

/**
 * 会话元信息 DTO：描述一个 Agent 会话的可展示属性。
 *
 * <p>由 {@code SessionController} 创建与维护，供前端列表展示与持久化参考。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class SessionInfo {
    /**
     * 会话唯一标识。
     */
    private String id;
    /**
     * 会话展示名称。
     */
    private String name;
    /**
     * 该会话使用的模型。
     */
    private String model;
    /**
     * 关联的项目路径。
     */
    private String projectPath;
    /**
     * 累计消息数。
     */
    private int messageCount;
    /**
     * 创建时间（ISO-8601 字符串）。
     */
    private String createdAt;
    /**
     * 最近更新时间（ISO-8601 字符串）。
     */
    private String updatedAt;

    /**
     * Session Info。
     */
    public SessionInfo() {
    }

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

    /**
     * get Id。
     *
     * @return 执行结果
     */
    public String getId() {
        return this.id;
    }

    /**
     * set Id。
     *
     * @param id id
     * @return 无返回值
     */
    public void setId(String id) {
        this.id = id;
    }

    /**
     * get Name。
     *
     * @return 执行结果
     */
    public String getName() {
        return this.name;
    }

    /**
     * set Name。
     *
     * @param name name
     * @return 无返回值
     */
    public void setName(String name) {
        this.name = name;
    }

    /**
     * get Model。
     *
     * @return 执行结果
     */
    public String getModel() {
        return this.model;
    }

    /**
     * set Model。
     *
     * @param model model
     * @return 无返回值
     */
    public void setModel(String model) {
        this.model = model;
    }

    /**
     * get Project Path。
     *
     * @return 执行结果
     */
    public String getProjectPath() {
        return this.projectPath;
    }

    /**
     * set Project Path。
     *
     * @param projectPath project Path
     * @return 无返回值
     */
    public void setProjectPath(String projectPath) {
        this.projectPath = projectPath;
    }

    /**
     * get Message Count。
     *
     * @return 执行结果
     */
    public int getMessageCount() {
        return this.messageCount;
    }

    /**
     * set Message Count。
     *
     * @param messageCount message Count
     * @return 无返回值
     */
    public void setMessageCount(int messageCount) {
        this.messageCount = messageCount;
    }

    /**
     * get Created At。
     *
     * @return 执行结果
     */
    public String getCreatedAt() {
        return this.createdAt;
    }

    /**
     * set Created At。
     *
     * @param createdAt created At
     * @return 无返回值
     */
    public void setCreatedAt(String createdAt) {
        this.createdAt = createdAt;
    }

    /**
     * get Updated At。
     *
     * @return 执行结果
     */
    public String getUpdatedAt() {
        return this.updatedAt;
    }

    /**
     * set Updated At。
     *
     * @param updatedAt updated At
     * @return 无返回值
     */
    public void setUpdatedAt(String updatedAt) {
        this.updatedAt = updatedAt;
    }
}

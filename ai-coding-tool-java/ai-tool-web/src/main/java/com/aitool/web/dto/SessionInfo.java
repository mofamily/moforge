package com.aitool.web.dto;

import java.util.ArrayList;
import java.util.List;

public class SessionInfo {
    private String id;
    private String name;
    private String model;
    private String projectPath;
    private int messageCount;
    private String createdAt;
    private String updatedAt;

    public SessionInfo() {}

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

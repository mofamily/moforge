package com.aitool.springai.rest;

import com.aitool.springai.config.ConfigService;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * 工作区服务：CRUD 并持久化到 {@code ~/.ai-coding-tool/workspaces.json}（对齐 deepagent workspaces）。
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@Service
public class WorkspaceService {

    /** 工作区信息（持久化到 workspaces.json）。 */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class WorkspaceInfo {
        /** 工作区唯一 ID（UUID）。 */
        public String id;
        /** 工作区名称（展示用）。 */
        public String name;
        /** 工作区物理路径（绝对路径）。 */
        public String path;
        /** 创建时间（ISO-8601）。 */
        public String createdAt;
    }

    /** JSON 解析器（读写 workspaces.json）。 */
    private final ObjectMapper objectMapper = new ObjectMapper();
    /** 持久化文件路径（已展开 ~ 为用户主目录）。 */
    private final String storePath;
    /** 内存中的工作区列表（启动时从磁盘加载）。 */
    private List<WorkspaceInfo> workspaces = new ArrayList<>();

    /**
     * 构造工作区服务。
     *
     * @param configService 配置服务（当前仅用于展开 ~ 路径，未直接使用）
     */
    public WorkspaceService(ConfigService configService) {
        this.storePath = ConfigService.expandHome("~/.ai-coding-tool/workspaces.json");
    }

    /**
     * 启动时从磁盘加载工作区清单。
     */
    @PostConstruct
    public void init() {
        this.load();
    }

    /**
     * 返回全部工作区的拷贝（防止外部修改内部列表）。
     *
     * @return 工作区信息列表
     */
    public List<WorkspaceInfo> list() {
        return new ArrayList<>(workspaces);
    }

    /**
     * 创建新工作区（生成 UUID 与创建时间）并持久化。
     *
     * @param name 工作区名称
     * @param path 工作区物理路径
     * @return 新建的工作区信息
     */
    public WorkspaceInfo create(String name, String path) {
        WorkspaceInfo w = new WorkspaceInfo();
        w.id = UUID.randomUUID().toString();
        w.name = name;
        w.path = path;
        w.createdAt = Instant.now().toString();
        workspaces.add(w);
        this.save();
        return w;
    }

    /**
     * 按 ID 查询工作区。
     *
     * @param id 工作区 ID
     * @return 工作区信息（不存在返回 null）
     */
    public WorkspaceInfo get(String id) {
        return workspaces.stream().filter(w -> w.id.equals(id)).findFirst().orElse(null);
    }

    /**
     * 更新工作区名称 / 路径（仅传入的字段更新）并持久化。
     *
     * @param id   工作区 ID
     * @param name 新名称（可空）
     * @param path 新路径（可空）
     * @return 更新后的工作区信息（不存在返回 null）
     */
    public WorkspaceInfo update(String id, String name, String path) {
        WorkspaceInfo w = this.get(id);
        if (w == null) {
            return null;
        }
        if (name != null) {
            w.name = name;
        }
        if (path != null) {
            w.path = path;
        }
        this.save();
        return w;
    }

    /**
     * 按 ID 删除工作区（命中才持久化）。
     *
     * @param id 工作区 ID
     * @return 是否删除成功
     */
    public boolean delete(String id) {
        boolean removed = workspaces.removeIf(w -> w.id.equals(id));
        if (removed) {
            this.save();
        }
        return removed;
    }

    /**
     * 从磁盘加载工作区清单；文件不存在或损坏时置空列表。
     */
    private void load() {
        Path p = Paths.get(storePath);
        if (Files.exists(p)) {
            try {
                WorkspaceInfo[] arr = objectMapper.readValue(p.toFile(), WorkspaceInfo[].class);
                workspaces = new ArrayList<>(List.of(arr));
            } catch (IOException e) {
                workspaces = new ArrayList<>();
            }
        }
    }

    /**
     * 将内存中的工作区列表持久化到 workspaces.json（父目录不存在时自动创建；失败静默忽略）。
     */
    private void save() {
        try {
            Path p = Paths.get(storePath);
            Files.createDirectories(p.getParent());
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(p.toFile(), workspaces);
        } catch (IOException ignored) {
            // 忽略持久化失败
        }
    }
}

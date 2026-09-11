package com.aitool.springai.rest;

import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 工作区 CRUD（对齐 deepagent /api/workspaces）。
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@RestController
@RequestMapping("/api/workspaces")
public class WorkspaceController {

    /** 工作区服务：CRUD 并持久化工作区清单。 */
    private final WorkspaceService workspaceService;

    public WorkspaceController(WorkspaceService workspaceService) {
        this.workspaceService = workspaceService;
    }

    /**
     * 列出全部工作区。
     *
     * @return 工作区信息列表
     */
    @GetMapping
    public java.util.List<WorkspaceService.WorkspaceInfo> list() {
        return workspaceService.list();
    }

    /**
     * 创建新工作区（生成 UUID 并记录创建时间）。
     *
     * @param name 工作区名称
     * @param path 工作区物理路径
     * @return 新建的工作区信息
     */
    @PostMapping
    public WorkspaceService.WorkspaceInfo create(@RequestParam String name, @RequestParam String path) {
        return workspaceService.create(name, path);
    }

    /**
     * 按 ID 查询单个工作区。
     *
     * @param id 工作区 ID
     * @return 工作区信息（不存在返回 null）
     */
    @GetMapping("/{id}")
    public WorkspaceService.WorkspaceInfo get(@PathVariable String id) {
        return workspaceService.get(id);
    }

    /**
     * 更新工作区名称 / 路径（仅传入的字段会被更新）。
     *
     * @param id   工作区 ID
     * @param name 新名称（可空，空则不更新）
     * @param path 新路径（可空，空则不更新）
     * @return 更新后的工作区信息（不存在返回 null）
     */
    @PutMapping("/{id}")
    public WorkspaceService.WorkspaceInfo update(@PathVariable String id,
                                                 @RequestParam(required = false) String name,
                                                 @RequestParam(required = false) String path) {
        return workspaceService.update(id, name, path);
    }

    /**
     * 删除工作区（按 ID）。
     *
     * @param id 工作区 ID
     * @return 是否删除成功
     */
    @DeleteMapping("/{id}")
    public Map<String, Object> delete(@PathVariable String id) {
        boolean ok = workspaceService.delete(id);
        return Map.of("ok", ok);
    }
}

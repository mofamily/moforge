package com.moforge.web.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 项目信息接口：返回当前工程的基本信息（占位实现）。
 *
 * <p>目前为<b>演示桩</b>：始终以当前工作目录作为根路径、返回空文件列表，
 * 真正的项目文件读写尚未接入，后续可对接 {@code core} 模块的文件工具。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */

@RestController
@RequestMapping("/api/project")
public class ProjectController {

    /**
     * GET /api/project/info — 返回当前项目根路径、名称与类型。
     *
     * @return 含 rootPath / name / type 的键值对
     */
    @GetMapping("/info")
    public ResponseEntity<Map<String, String>> getInfo() {
        return ResponseEntity.ok(Map.of(
                "rootPath", System.getProperty("user.dir"),
                "name", "current-project",
                "type", "java"
        ));
    }

    /**
     * GET /api/project/files — 返回项目文件树（当前为空，待实现）。
     *
     * @return 文件列表（目前为空数组）
     */
    @GetMapping("/files")
    public ResponseEntity<Object> getFiles() {
        return ResponseEntity.ok(new Object[]{});
    }

    /**
     * GET /api/project/file — 按路径读取单个文件内容（当前返回空内容）。
     *
     * @param path 文件相对/绝对路径
     * @return 含 path 与 content 的键值对
     */
    @GetMapping("/file")
    public ResponseEntity<Map<String, String>> getFile(@RequestParam String path) {
        return ResponseEntity.ok(Map.of("path", path, "content", ""));
    }
}

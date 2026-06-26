package com.aitool.web.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/project")
public class ProjectController {

    @GetMapping("/info")
    public ResponseEntity<Map<String, String>> getInfo() {
        return ResponseEntity.ok(Map.of(
                "rootPath", System.getProperty("user.dir"),
                "name", "current-project",
                "type", "java"
        ));
    }

    @GetMapping("/files")
    public ResponseEntity<Object> getFiles() {
        return ResponseEntity.ok(new Object[]{});
    }

    @GetMapping("/file")
    public ResponseEntity<Map<String, String>> getFile(@RequestParam String path) {
        return ResponseEntity.ok(Map.of("path", path, "content", ""));
    }
}

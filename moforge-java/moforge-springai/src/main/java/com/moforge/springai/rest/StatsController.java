package com.moforge.springai.rest;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 用量统计（v1 占位，预留扩展）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@RestController
public class StatsController {

    /**
     * 用量统计占位接口（v1 尚未实现，返回提示与空行列表）。
     *
     * @return 占位统计信息
     */
    @GetMapping("/api/stats")
    public Map<String, Object> stats() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("note", "v1 占位：用量统计尚未实现");
        m.put("rows", new ArrayList<>());
        return m;
    }
}

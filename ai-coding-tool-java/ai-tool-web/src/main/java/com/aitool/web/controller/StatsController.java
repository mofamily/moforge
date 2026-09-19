package com.aitool.web.controller;

import com.aitool.core.agent.TraceEntry;
import com.aitool.core.session.SessionManager;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * 统计与轨迹接口（能力 A/B/C 的只读查询侧）。
 *
 * <p>与 TS 后端 {@code /api/stats/*} 路由对齐，供前端 UsagePanel / TracePanel 拉取：
 * <ul>
 *   <li>{@code GET /api/stats/token/session?sessionId=} 某会话按模型的 token / 成本明细（层2 权威来源）</li>
 *   <li>{@code GET /api/stats/token/total} 全量会话汇总 token / 成本</li>
 *   <li>{@code GET /api/stats/trace?sessionId=&kind=&limit=&offset=} 会话的 Agent 循环轨迹分页</li>
 * </ul>
 * 每次请求新建一个 {@link SessionManager} 复用同一 SQLite 文件（~/.ai-coding-tool/sessions.db），
 * WAL 模式下并发读取安全。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */

@RestController
@RequestMapping("/api/stats")
public class StatsController {

    /**
     * GET /api/stats?sessionId= — 聚合 token / 成本消耗明细行（按模型）。
     *
     * <p>带 sessionId 返回该会话按模型的明细行；不带则返回全部会话明细行。
     * 响应用 {@code {rows:[...]}} 包裹，与 TS 后端 {@code /api/stats} 对齐，
     * 供前端 UsagePanel 的“按模型明细”表渲染。</p>
     *
     * @param sessionId 会话 ID（可选）
     * @return 200 且 {rows:[UsageRow...]}
     */
    @GetMapping("")
    public ResponseEntity<?> stats(@RequestParam(required = false) String sessionId) {
        SessionManager sm = new SessionManager();
        List<Map<String, Object>> rows = sm.getUsageStats(sessionId);
        return ResponseEntity.ok(Map.of("rows", rows));
    }

    /**
     * GET /api/stats/token/session — 某会话的 token / 成本统计（按模型明细）。
     *
     * @param sessionId 会话 ID（必填）
     * @return 200 且统计 Map；400 若缺少 sessionId
     */
    @GetMapping("/token/session")
    public ResponseEntity<?> tokenSession(@RequestParam String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "sessionId is required"));
        }
        SessionManager sm = new SessionManager();
        return ResponseEntity.ok(sm.getSessionTokenStats(sessionId));
    }

    /**
     * GET /api/stats/token/total — 全量会话汇总 token / 成本。
     *
     * @return 200 且汇总 Map
     */
    @GetMapping("/token/total")
    public ResponseEntity<?> tokenTotal() {
        SessionManager sm = new SessionManager();
        return ResponseEntity.ok(sm.getTotalTokenStats());
    }

    /**
     * GET /api/stats/trace — 某会话的 Agent 循环轨迹分页查询。
     *
     * <p>kind 可选（context / llm_request / llm_response / tool），不传则返回全部；
     * limit 上限 1000，offset 最小 0。</p>
     *
     * @param sessionId 会话 ID（必填）
     * @param kind      轨迹种类过滤（可选）
     * @param limit     每页条数（默认 200，上限 1000）
     * @param offset    偏移量（默认 0）
     * @return 200 且 {entries, limit, offset}；400 若缺少 sessionId
     */
    @GetMapping("/trace")
    public ResponseEntity<?> trace(@RequestParam String sessionId,
                                   @RequestParam(required = false) String kind,
                                   @RequestParam(defaultValue = "200") int limit,
                                   @RequestParam(defaultValue = "0") int offset) {
        if (sessionId == null || sessionId.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "sessionId is required"));
        }
        int safeLimit = Math.min(limit, 1000);
        int safeOffset = Math.max(offset, 0);
        SessionManager sm = new SessionManager();
        List<TraceEntry> entries = sm.getTracePage(sessionId, kind, safeLimit, safeOffset);
        return ResponseEntity.ok(Map.of(
                "sessionId", sessionId,
                "kind", kind,
                "count", entries.size(),
                "entries", entries,
                "limit", safeLimit,
                "offset", safeOffset
        ));
    }
}

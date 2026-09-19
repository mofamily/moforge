package com.aitool.springai;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * ai-tool-springai 启动类。
 * <p>这是 ai-coding-tool-java 的 Spring AI Alibaba 重写版：用 {@code ReactAgent} / {@code Graph}
 * 编排 Agent，原生接入 MCP 工具与 Agent Skills，复刻 ai-tool-core 与 Python deepagent 的能力，
 * 并以零改动方式驱动现有 Vue 前端（WS {@code /ws/chat}、REST {@code /api/*}）。</p>
 * <p>运行：{@code mvn -pl ai-tool-springai spring-boot:run}（依赖由你本地安装）。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@SpringBootApplication
public class SpringAiApplication {
    /**
     * 执行 main 操作。
     *
     * @param args args
     */

    public static void main(String[] args) {
        SpringApplication.run(SpringAiApplication.class, args);
    }
}

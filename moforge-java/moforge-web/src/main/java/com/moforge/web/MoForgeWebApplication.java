package com.moforge.web;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.springframework.core.env.Environment;

import java.util.TimeZone;

/**
 * AI 编程助手 Web 后端启动类。
 *
 * <p>作为 Spring Boot 应用入口，扫描 {@code com.moforge} 下所有组件（含 core 模块），
 * 启动内嵌 Web 容器与 WebSocket 端点。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@SpringBootApplication
public class MoForgeWebApplication {
    /**
     * 日志记录器。
     */

    private static final Logger log = LoggerFactory.getLogger(MoForgeWebApplication.class);

    /**
     * 应用入口：启动 Spring Boot 容器，并打印关键运行参数，便于排障。
     *
     * @param args 命令行参数（未使用）
     */
    public static void main(String[] args) {
        long start = System.currentTimeMillis();
        var context = SpringApplication.run(MoForgeWebApplication.class, args);
        Environment env = context.getEnvironment();
        int port = -1;
        try {
            port = ((ServletWebServerApplicationContext) context).getWebServer().getPort();
        } catch (Exception ignored) { /* 非 Web 容器时忽略 */ }

        String workspace = env.getProperty("aitool.workspace", env.getProperty("user.dir", "（未配置）"));
        String model = env.getProperty("aitool.llm.model", "（默认）");
        String activeProfiles = String.join(",", env.getActiveProfiles());
        if (activeProfiles.isEmpty()) {
            activeProfiles = "default";
        }

        log.info("=========================================================");
        log.info(" 墨坊 MoForge 后端已启动");
        log.info(" - 端口(Port)        : {}", port);
        log.info(" - 激活环境(Profile) : {}", activeProfiles);
        log.info(" - 工作区(Workspace) : {}", workspace);
        log.info(" - 默认模型(Model)   : {}", model);
        log.info(" - 时区(TimeZone)    : {}", TimeZone.getDefault().getID());
        log.info(" - 启动耗时          : {} ms", (System.currentTimeMillis() - start));
        log.info("=========================================================");
        log.info("[启动] Agent 执行链路日志已开启：注入上下文 / 调用 LLM / 执行工具 均会输出到控制台（DEBUG 级可见明细）");

        // 优雅关闭日志
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            try {
                log.info("[关闭] 墨坊 MoForge 后端正在停止...");
            } catch (Exception ignored) { /* 关闭阶段不再抛错 */ }
        }));
    }
}

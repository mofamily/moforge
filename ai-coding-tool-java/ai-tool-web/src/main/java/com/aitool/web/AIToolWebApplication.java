package com.aitool.web;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * AI 编程助手 Web 后端启动类。
 *
 * <p>作为 Spring Boot 应用入口，扫描 {@code com.aitool} 下所有组件（含 core 模块），
 * 启动内嵌 Web 容器与 WebSocket 端点。</p>
 */
@SpringBootApplication
public class AIToolWebApplication {

    /**
     * 应用入口：启动 Spring Boot 容器。
     *
     * @param args 命令行参数（未使用）
     */
    public static void main(String[] args) {
        SpringApplication.run(AIToolWebApplication.class, args);
    }
}

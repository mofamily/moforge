package com.moforge.web.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Web MVC 配置：处理静态页面与根路径转发。
 *
 * <p>将 {@code "/"} 转发到 {@code index.html}，使前端单页应用可通过根路径直接访问。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@Configuration
public class WebConfig implements WebMvcConfigurer {

    /**
     * 注册简单视图控制器，将根路径请求转发至前端首页。
     *
     * @param registry 视图控制器注册表
     */
    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        registry.addViewController("/").setViewName("forward:/index.html");
    }
}

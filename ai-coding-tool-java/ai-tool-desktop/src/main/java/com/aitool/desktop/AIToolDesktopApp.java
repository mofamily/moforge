/**
 * AI 编程助手 - JavaFX 桌面应用入口
 *
 * 启动 JavaFX 桌面窗口，加载主界面。
 * 通过 AgentService 桥接 Agent Core 引擎。
 */
package com.aitool.desktop;

import javafx.application.Application;
import javafx.stage.Stage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class AIToolDesktopApp extends Application {

    private static final Logger log = LoggerFactory.getLogger(AIToolDesktopApp.class);

    /**
     * JavaFX 应用入口：创建主窗口并展示。
     *
     * @param primaryStage JavaFX 启动器传入的主舞台
     */
    @Override
    public void start(Stage primaryStage) {
        log.info("AI 编程助手桌面应用启动中...");

        MainWindow mainWindow = new MainWindow(primaryStage);
        mainWindow.show();

        log.info("桌面应用启动完成");
    }

    /**
     * 程序主入口：委托给 JavaFX 的 {@code launch} 启动应用。
     *
     * @param args 命令行参数（透传给 JavaFX）
     */
    public static void main(String[] args) {
        launch(args);
    }
}

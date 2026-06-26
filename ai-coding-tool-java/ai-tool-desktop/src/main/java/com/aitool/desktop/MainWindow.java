/**
 * 主窗口 - 桌面应用的主界面布局
 *
 * 左侧：文件树 + 会话列表
 * 右侧：聊天面板
 * 底部：状态栏
 * 设置面板作为弹窗覆盖
 */
package com.aitool.desktop;

import com.aitool.desktop.component.ChatPanel;
import com.aitool.desktop.component.SidebarPanel;
import com.aitool.desktop.component.SettingsPanel;
import com.aitool.desktop.component.StatusBar;
import com.aitool.desktop.service.AgentService;
import javafx.scene.Scene;
import javafx.scene.control.SplitPane;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.StackPane;
import javafx.stage.Stage;

public class MainWindow {

    private final Stage stage;
    private final AgentService agentService;
    private final ChatPanel chatPanel;
    private final SidebarPanel sidebarPanel;
    private final StatusBar statusBar;
    private final SettingsPanel settingsPanel;

    private static final int DEFAULT_WIDTH = 1200;
    private static final int DEFAULT_HEIGHT = 800;
    private static final int MIN_WIDTH = 800;
    private static final int MIN_HEIGHT = 600;

    public MainWindow(Stage stage) {
        this.stage = stage;
        this.agentService = new AgentService();
        this.chatPanel = new ChatPanel(agentService);
        this.sidebarPanel = new SidebarPanel();
        this.statusBar = new StatusBar(agentService);
        this.settingsPanel = new SettingsPanel(agentService, this::onSettingsClose);
    }

    public void show() {
        stage.setTitle("AI 编程助手");
        stage.setMinWidth(MIN_WIDTH);
        stage.setMinHeight(MIN_HEIGHT);

        SplitPane splitPane = new SplitPane();
        splitPane.getItems().addAll(sidebarPanel.getRoot(), chatPanel.getRoot());
        splitPane.setDividerPositions(0.23);

        BorderPane mainLayout = new BorderPane();
        mainLayout.setCenter(splitPane);
        mainLayout.setBottom(statusBar.getRoot());

        statusBar.setOnSettingsClick(() -> showSettings());

        StackPane root = new StackPane(mainLayout, settingsPanel.getRoot());
        settingsPanel.getRoot().setVisible(false);

        Scene scene = new Scene(root, DEFAULT_WIDTH, DEFAULT_HEIGHT);
        scene.getStylesheets().add(getClass().getResource("/styles/main.css").toExternalForm());

        stage.setScene(scene);
        stage.setOnCloseRequest(e -> agentService.shutdown());
        stage.show();
    }

    private void showSettings() {
        settingsPanel.getRoot().setVisible(true);
    }

    private void onSettingsClose() {
        settingsPanel.getRoot().setVisible(false);
    }

    public AgentService getAgentService() {
        return agentService;
    }
}

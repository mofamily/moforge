/**
 * 主窗口 - 桌面应用的主界面布局
 * <p>
 * 左侧：文件树 + 会话列表
 * 右侧：聊天面板
 * 底部：状态栏
 * 设置面板作为弹窗覆盖
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop;

import com.moforge.desktop.component.ChatPanel;
import com.moforge.desktop.component.SettingsPanel;
import com.moforge.desktop.component.SidebarPanel;
import com.moforge.desktop.component.StatusBar;
import com.moforge.desktop.service.AgentService;
import javafx.scene.Scene;
import javafx.scene.control.SplitPane;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.StackPane;
import javafx.stage.Stage;

public class MainWindow {

    /**
     * 主舞台（JavaFX 顶层窗口）
     */
    private final Stage stage;
    /**
     * 桥接 Agent Core 的桌面端服务层，各子面板共享同一实例
     */
    private final AgentService agentService;
    /**
     * 右侧聊天交互面板
     */
    private final ChatPanel chatPanel;
    /**
     * 左侧文件树 + 会话列表面板
     */
    private final SidebarPanel sidebarPanel;
    /**
     * 底部状态栏（含设置入口）
     */
    private final StatusBar statusBar;
    /**
     * 设置弹层（叠放在主布局之上）
     */
    private final SettingsPanel settingsPanel;
    /**
     * 主窗口默认宽度（像素）
     */
    private static final int DEFAULT_WIDTH = 1200;
    /**
     * 主窗口默认高度（像素）
     */
    private static final int DEFAULT_HEIGHT = 800;
    /**
     * 主窗口最小宽度（像素）
     */
    private static final int MIN_WIDTH = 800;
    /**
     * 主窗口最小高度（像素）
     */
    private static final int MIN_HEIGHT = 600;

    /**
     * 构建主窗口，并初始化各子面板与共享的 {@link AgentService}。
     *
     * @param stage 主舞台
     */
    public MainWindow(Stage stage) {
        this.stage = stage;
        this.agentService = new AgentService();
        this.chatPanel = new ChatPanel(agentService);
        this.sidebarPanel = new SidebarPanel();
        this.statusBar = new StatusBar(agentService);
        this.settingsPanel = new SettingsPanel(agentService, this::onSettingsClose);
    }

    /**
     * 组装并展示主界面。
     *
     * <p>构建了：左侧 Sidebar + 右侧 ChatPanel 的可拖拽分栏（SplitPane）、
     * 底部 StatusBar，以及叠放在顶层的 SettingsPanel 弹层；
     * 绑定了状态栏「设置」按钮的点击事件，与窗口关闭时调用 {@link AgentService#shutdown()} 释放资源。</p>
     */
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
        // 设置弹层默认隐藏，点击状态栏「设置」时再显示
        settingsPanel.getRoot().setVisible(false);

        Scene scene = new Scene(root, DEFAULT_WIDTH, DEFAULT_HEIGHT);
        scene.getStylesheets().add(getClass().getResource("/styles/main.css").toExternalForm());

        stage.setScene(scene);
        stage.setOnCloseRequest(e -> agentService.shutdown());
        stage.show();
    }

    /**
     * 显示设置弹层
     */
    private void showSettings() {
        settingsPanel.getRoot().setVisible(true);
    }

    /**
     * 关闭设置弹层（由设置面板的保存/取消回调触发）
     */
    private void onSettingsClose() {
        settingsPanel.getRoot().setVisible(false);
    }

    /**
     * @return 共享的 {@link AgentService} 实例
     */
    public AgentService getAgentService() {
        return this.agentService;
    }
}

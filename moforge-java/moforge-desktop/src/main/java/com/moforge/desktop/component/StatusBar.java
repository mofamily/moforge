/**
 * 状态栏 - 显示 Agent 运行状态和快捷操作
 * <p>
 * 左侧：Agent 状态指示灯 + 模型名称
 * 右侧：设置按钮 + 版本号
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop.component;

import com.moforge.desktop.service.AgentService;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.control.Button;
import javafx.scene.control.Label;
import javafx.scene.control.Tooltip;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.HBox;

public class StatusBar {

    /**
     * 状态栏根容器（左状态 / 右操作）
     */
    private final BorderPane root;
    /**
     * 左侧状态文本（Agent 就绪 / 运行中 等）
     */
    private final Label statusLabel;
    /**
     * 右侧「设置」按钮
     */
    private final Button settingsBtn;
    /**
     * 设置按钮点击回调（由 MainWindow 注入）
     */
    private Runnable onSettingsClick;

    /**
     * 构建状态栏：左侧状态文本，右侧「设置」按钮与版本号，
     * 并绑定设置按钮的点击事件回调。
     *
     * @param agentService 共享的 Agent 服务（预留参数，当前未直接用于状态栏渲染）
     */
    public StatusBar(AgentService agentService) {
        this.root = new BorderPane();
        root.setPadding(new Insets(4, 12, 4, 12));
        root.getStyleClass().add("status-bar");

        HBox leftBox = new HBox(8);
        leftBox.setAlignment(Pos.CENTER_LEFT);

        statusLabel = new Label("Agent 就绪");
        statusLabel.getStyleClass().add("status-text");

        leftBox.getChildren().addAll(statusLabel);

        HBox rightBox = new HBox(8);
        rightBox.setAlignment(Pos.CENTER_RIGHT);

        settingsBtn = new Button("设置");
        settingsBtn.getStyleClass().add("status-button");
        settingsBtn.setTooltip(new Tooltip("打开设置面板"));
        settingsBtn.setOnAction(e -> {
            if (this.onSettingsClick != null) {
                onSettingsClick.run();
            }
        });

        Label versionLabel = new Label("v0.1.0");
        versionLabel.getStyleClass().add("status-text");

        rightBox.getChildren().addAll(settingsBtn, versionLabel);

        root.setLeft(leftBox);
        root.setRight(rightBox);
    }

    /**
     * 设置「设置」按钮的点击回调
     */
    public void setOnSettingsClick(Runnable callback) {
        this.onSettingsClick = callback;
    }

    /**
     * 更新左侧状态文本（如 Agent 就绪 / 运行中）
     */
    public void setStatus(String text) {
        statusLabel.setText(text);
    }

    /**
     * @return 状态栏根容器，供 MainWindow 置于底部
     */
    public BorderPane getRoot() {
        return this.root;
    }
}

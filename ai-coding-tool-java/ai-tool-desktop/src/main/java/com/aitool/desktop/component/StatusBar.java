/**
 * 状态栏 - 显示 Agent 运行状态和快捷操作
 *
 * 左侧：Agent 状态指示灯 + 模型名称
 * 右侧：设置按钮 + 版本号
 */
package com.aitool.desktop.component;

import com.aitool.desktop.service.AgentService;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.control.Button;
import javafx.scene.control.Label;
import javafx.scene.control.Tooltip;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.HBox;

public class StatusBar {

    private final BorderPane root;
    private final Label statusLabel;
    private final Button settingsBtn;
    private Runnable onSettingsClick;

    public StatusBar(AgentService agentService) {
        root = new BorderPane();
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
            if (onSettingsClick != null) {
                onSettingsClick.run();
            }
        });

        Label versionLabel = new Label("v0.1.0");
        versionLabel.getStyleClass().add("status-text");

        rightBox.getChildren().addAll(settingsBtn, versionLabel);

        root.setLeft(leftBox);
        root.setRight(rightBox);
    }

    public void setOnSettingsClick(Runnable callback) {
        this.onSettingsClick = callback;
    }

    public void setStatus(String text) {
        statusLabel.setText(text);
    }

    public BorderPane getRoot() {
        return root;
    }
}

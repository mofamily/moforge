/**
 * 消息气泡 - 单条聊天消息的渲染组件
 *
 * 支持 user/assistant/system 三种角色。
 * 代码块检测并渲染为独立 CodeBlock 组件。
 */
package com.aitool.desktop.component;

import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.Label;
import javafx.scene.layout.HBox;
import javafx.scene.layout.VBox;

public class MessageBubble {

    private final VBox root;
    private final Label roleLabel;
    private final Label contentLabel;
    private final String role;

    public MessageBubble(String role, String initialContent) {
        this.role = role;

        root = new VBox(6);
        root.setPadding(new Insets(8, 12, 8, 12));
        root.getStyleClass().add("message-bubble");
        root.getStyleClass().add("role-" + role);

        roleLabel = new Label(getRoleDisplayName(role));
        roleLabel.getStyleClass().add("role-badge");

        contentLabel = new Label(initialContent);
        contentLabel.setWrapText(true);
        contentLabel.getStyleClass().add("message-content");

        root.getChildren().addAll(roleLabel, contentLabel);
    }

    public void appendText(String text) {
        Platform.runLater(() -> {
            contentLabel.setText(contentLabel.getText() + text);
        });
    }

    public void setContent(String text) {
        contentLabel.setText(text);
    }

    private String getRoleDisplayName(String role) {
        return switch (role) {
            case "user" -> "你";
            case "assistant" -> "AI";
            case "system" -> "系统";
            default -> role;
        };
    }

    public VBox getRoot() {
        return root;
    }
}

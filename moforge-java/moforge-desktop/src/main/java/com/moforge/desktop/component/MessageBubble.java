/**
 * 消息气泡 - 单条聊天消息的渲染组件
 * <p>
 * 支持 user/assistant/system 三种角色。
 * 代码块检测并渲染为独立 CodeBlock 组件。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop.component;

import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.Label;
import javafx.scene.layout.VBox;

public class MessageBubble {

    /**
     * 气泡根容器
     */
    private final VBox root;
    /**
     * 顶部角色标签（你 / AI / 系统）
     */
    private final Label roleLabel;
    /**
     * 消息正文标签（支持流式追加，不解析 Markdown）
     */
    private final Label contentLabel;
    /**
     * 角色标识：user / assistant / system
     */
    private final String role;

    /**
     * 构建单条消息气泡：根据角色设置样式并渲染初始文本。
     *
     * <p>未对 initialContent 做 Markdown/代码块解析（检索阶段保持简单）。</p>
     *
     * @param role           角色标识：user / assistant / system
     * @param initialContent 初始文本内容（可为空）
     */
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

    /**
     * 以流式方式追加文本到气泡（供 Agent 流式响应逐段调用）。
     * 回调来自后台线程，必须切回 JavaFX 应用线程更新 UI。
     */
    public void appendText(String text) {
        // UI 更新必须切回 JavaFX 应用线程
        Platform.runLater(() -> {
            contentLabel.setText(contentLabel.getText() + text);
        });
    }

    /**
     * 直接覆盖气泡全文（用于非流式的一次性设置）
     */
    public void setContent(String text) {
        contentLabel.setText(text);
    }

    /**
     * 将角色标识映射为中文展示名（你 / AI / 系统），未知时原样返回
     */
    private String getRoleDisplayName(String role) {
        return switch (role) {
            case "user" -> "你";
            case "assistant" -> "AI";
            case "system" -> "系统";
            default -> role;
        };
    }

    /**
     * @return 气泡根容器，供面板加入消息列表
     */
    public VBox getRoot() {
        return this.root;
    }
}

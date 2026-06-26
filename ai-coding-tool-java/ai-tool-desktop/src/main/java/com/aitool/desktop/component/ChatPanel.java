/**
 * 聊天面板 - 桌面应用的核心交互区域
 *
 * 包含消息列表（可滚动）和底部输入框。
 * 通过 AgentService 发送消息并接收流式响应。
 */
package com.aitool.desktop.component;

import com.aitool.desktop.service.AgentService;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.control.Button;
import javafx.scene.control.ScrollPane;
import javafx.scene.control.TextArea;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.HBox;
import javafx.scene.layout.VBox;

import java.util.ArrayList;
import java.util.List;

public class ChatPanel {

    private final BorderPane root;
    private final VBox messagesContainer;
    private final TextArea inputArea;
    private final Button sendButton;
    private final AgentService agentService;

    private MessageBubble currentAssistantBubble;
    private final List<MessageBubble> allBubbles = new ArrayList<>();

    public ChatPanel(AgentService agentService) {
        this.agentService = agentService;

        messagesContainer = new VBox(8);
        messagesContainer.setPadding(new Insets(16));
        messagesContainer.getStyleClass().add("messages-container");

        ScrollPane scrollPane = new ScrollPane(messagesContainer);
        scrollPane.setFitToWidth(true);
        scrollPane.getStyleClass().add("chat-scroll");
        scrollPane.vvalueProperty().addListener((obs, old, val) -> {
            if (messagesContainer.getChildren().size() > 0 && val.doubleValue() < 0.1) {
                // Near bottom, auto-scroll with new messages
            }
        });

        inputArea = new TextArea();
        inputArea.setPromptText("输入你的编程需求...");
        inputArea.setPrefRowCount(3);
        inputArea.setMaxHeight(150);
        inputArea.getStyleClass().add("message-input");
        inputArea.setOnKeyPressed(e -> {
            if (e.getCode() == javafx.scene.input.KeyCode.ENTER && !e.isShiftDown()) {
                e.consume();
                handleSend();
            }
        });

        sendButton = new Button("发送");
        sendButton.getStyleClass().add("send-button");
        sendButton.setOnAction(e -> handleSend());

        HBox inputBar = new HBox(8, inputArea, sendButton);
        inputBar.setAlignment(Pos.BOTTOM_CENTER);
        inputBar.setPadding(new Insets(12, 16, 16, 16));
        inputBar.getStyleClass().add("input-bar");

        root = new BorderPane();
        root.setCenter(scrollPane);
        root.setBottom(inputBar);

        setupCallbacks();
    }

    private void setupCallbacks() {
        agentService.setCallbacks(
            text -> {
                if (currentAssistantBubble != null) {
                    currentAssistantBubble.appendText(text);
                }
            },
            toolName -> {
                addSystemBubble("工具调用: " + toolName);
            },
            toolName -> {
                addSystemBubble("工具完成: " + toolName);
            },
            error -> {
                addSystemBubble("错误: " + error);
            },
            () -> {
                sendButton.setDisable(false);
                inputArea.setDisable(false);
                currentAssistantBubble = null;
            }
        );
    }

    private void handleSend() {
        String text = inputArea.getText().trim();
        if (text.isEmpty() || agentService.isRunning()) {
            if (agentService.isRunning()) {
                agentService.cancelRequest();
                sendButton.setText("发送");
                inputArea.setDisable(false);
            }
            return;
        }

        addUserBubble(text);
        inputArea.clear();
        sendButton.setDisable(true);
        inputArea.setDisable(true);
        sendButton.setText("停止");

        currentAssistantBubble = addAssistantBubble();
        agentService.sendMessage(text);
    }

    private MessageBubble addUserBubble(String text) {
        MessageBubble bubble = new MessageBubble("user", text);
        messagesContainer.getChildren().add(bubble.getRoot());
        allBubbles.add(bubble);
        scrollToBottom();
        return bubble;
    }

    private MessageBubble addAssistantBubble() {
        MessageBubble bubble = new MessageBubble("assistant", "");
        messagesContainer.getChildren().add(bubble.getRoot());
        allBubbles.add(bubble);
        scrollToBottom();
        return bubble;
    }

    private void addSystemBubble(String text) {
        MessageBubble bubble = new MessageBubble("system", text);
        messagesContainer.getChildren().add(bubble.getRoot());
        allBubbles.add(bubble);
        scrollToBottom();
    }

    private void scrollToBottom() {
        Platform.runLater(() -> {
            ScrollPane sp = (ScrollPane) root.getCenter();
            sp.setVvalue(1.0);
        });
    }

    public void clearMessages() {
        messagesContainer.getChildren().clear();
        allBubbles.clear();
    }

    public BorderPane getRoot() {
        return root;
    }
}

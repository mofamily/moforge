/**
 * 聊天面板 - 桌面应用的核心交互区域
 * <p>
 * 包含消息列表（可滚动）和底部输入框。
 * 通过 AgentService 发送消息并接收流式响应。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop.component;

import com.moforge.desktop.MainWindow;
import com.moforge.desktop.service.AgentService;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.control.Button;
import javafx.scene.control.ScrollPane;
import javafx.scene.control.TextArea;
import javafx.scene.input.KeyCode;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.HBox;
import javafx.scene.layout.VBox;

import java.util.ArrayList;
import java.util.List;

public class ChatPanel {

    /**
     * 面板根容器（中心放消息滚动区，底部放输入栏）
     */
    private final BorderPane root;
    /**
     * 存放所有消息气泡的可滚动纵向容器
     */
    private final VBox messagesContainer;
    /**
     * 多行文本输入框
     */
    private final TextArea inputArea;
    /**
     * 发送 / 停止按钮（运行时切换文案）
     */
    private final Button sendButton;
    /**
     * 共享的 Agent 服务，用于发送消息并接收事件回调
     */
    private final AgentService agentService;

    /**
     * 当前正在流式追加文本的助手气泡；一轮对话结束后置空
     */
    private MessageBubble currentAssistantBubble;
    /**
     * 全部消息气泡引用，供清空等操作使用
     */
    private final List<MessageBubble> allBubbles = new ArrayList<>();

    /**
     * 构建聊天面板：创建消息列表、输入框与发送按钮，并绑定交互事件。
     *
     * <p>绑定了：输入框 Enter 发送（Shift+Enter 换行）、发送按钮点击发送、
     * 以及 {@link AgentService} 的流式文本 / 工具 / 错误回调。</p>
     *
     * @param agentService 共享的 Agent 服务
     */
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
            if (e.getCode() == KeyCode.ENTER && !e.isShiftDown()) {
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

    /**
     * 向 {@link AgentService} 注册事件回调：流式文本追加到当前助手气泡，
     * 工具开始/结束与错误显示为系统气泡，一轮结束时恢复输入并清空当前气泡。
     */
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

    /**
     * 处理发送逻辑：校验输入、创建助手气泡并转发给 {@link AgentService}。
     * 运行时发送按钮变为「停止」，再次触发则取消当前请求。
     */
    private void handleSend() {
        String text = inputArea.getText().trim();
        if (text.isEmpty() || agentService.isRunning()) {
            // 已处于运行时，这次回车视为「停止」：取消请求并恢复按钮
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

    /**
     * 追加一条用户消息气泡并滚动到底部
     */
    private MessageBubble addUserBubble(String text) {
        MessageBubble bubble = new MessageBubble("user", text);
        messagesContainer.getChildren().add(bubble.getRoot());
        allBubbles.add(bubble);
        scrollToBottom();
        return bubble;
    }

    /**
     * 追加一条空白助手气泡（后续由流式回调逐段填充），返回以便外部引用
     */
    private MessageBubble addAssistantBubble() {
        MessageBubble bubble = new MessageBubble("assistant", "");
        messagesContainer.getChildren().add(bubble.getRoot());
        allBubbles.add(bubble);
        scrollToBottom();
        return bubble;
    }

    /**
     * 追加一条系统提示气泡（工具调用 / 错误等），并滚动到底部
     */
    private void addSystemBubble(String text) {
        MessageBubble bubble = new MessageBubble("system", text);
        messagesContainer.getChildren().add(bubble.getRoot());
        allBubbles.add(bubble);
        scrollToBottom();
    }

    /**
     * 将消息区域滚动到底部，使最新消息可见。
     * 必须切回 JavaFX 应用线程执行 UI 更新。
     */
    private void scrollToBottom() {
        // UI 更新必须切回 JavaFX 应用线程
        Platform.runLater(() -> {
            ScrollPane sp = (ScrollPane) root.getCenter();
            sp.setVvalue(1.0);
        });
    }

    /**
     * 清空消息列表与气泡引用（用于「新会话」等场景）
     */
    public void clearMessages() {
        messagesContainer.getChildren().clear();
        allBubbles.clear();
    }

    /**
     * @return 面板根容器，供 {@link MainWindow} 嵌入布局
     */
    public BorderPane getRoot() {
        return this.root;
    }
}

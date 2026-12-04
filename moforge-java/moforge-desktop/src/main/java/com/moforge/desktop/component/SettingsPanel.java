/**
 * 设置面板 - 模型配置、Agent 参数和外观设置
 * <p>
 * 作为覆盖层显示在主窗口上方。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop.component;

import com.moforge.desktop.service.AgentService;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.Node;
import javafx.scene.control.*;
import javafx.scene.layout.*;

public class SettingsPanel {

    /**
     * 覆盖层根容器（半透明背景，点击空白处关闭）
     */
    private final StackPane root;
    /**
     * 居中弹窗面板本体
     */
    private final BorderPane panel;
    /**
     * 共享的 Agent 服务，用于保存时切换服务商
     */
    private final AgentService agentService;
    /**
     * 关闭回调（由 MainWindow 传入，点击 X / 空白处 / 保存后触发）
     */
    private final Runnable onClose;

    /**
     * 服务商下拉框（deepseek/qwen/...）
     */
    private final ComboBox<String> providerCombo;
    /**
     * API Key 输入框（密文）
     */
    private final PasswordField apiKeyField;
    /**
     * API 端点 URL 输入框（可选，为空则用默认）
     */
    private final TextField baseURLField;
    /**
     * 模型名称输入框
     */
    private final TextField modelField;
    /**
     * Agent 最大推理轮次
     */
    private final Spinner<Integer> maxTurnsSpinner;
    /**
     * 工具调用超时（秒）
     */
    private final Spinner<Integer> toolTimeoutSpinner;

    /**
     * 构建设置弹层：半透明遮罩 + 居中面板，含标题栏、可滚动内容区与保存按钮，
     * 并绑定关闭（X / 点击遮罩）与保存事件。
     *
     * @param agentService 共享的 Agent 服务
     * @param onClose      关闭弹层的回调
     */
    public SettingsPanel(AgentService agentService, Runnable onClose) {
        this.agentService = agentService;
        this.onClose = onClose;

        this.root = new StackPane();
        root.setStyle("-fx-background-color: rgba(0,0,0,0.5);");
        root.setAlignment(Pos.CENTER);
        root.setPickOnBounds(true);
        // 仅当点击遮罩本身（而非面板内容）时关闭，避免误触面板控件
        root.setOnMouseClicked(e -> {
            if (e.getTarget() == this.root) {
                onClose.run();
            }
        });

        panel = new BorderPane();
        panel.getStyleClass().add("settings-panel");
        panel.setMaxWidth(480);
        panel.setMaxHeight(600);

        // ---- 标题栏 ----
        BorderPane header = new BorderPane();
        header.setPadding(new Insets(16, 20, 12, 20));
        header.getStyleClass().add("sp-header");
        Label titleLabel = new Label("设置");
        titleLabel.getStyleClass().add("sp-title");
        Button closeBtn = new Button("X");
        closeBtn.getStyleClass().add("sp-close-btn");
        closeBtn.setOnAction(e -> onClose.run());
        header.setLeft(titleLabel);
        header.setRight(closeBtn);

        // ---- 内容区域 ----
        ScrollPane scrollPane = new ScrollPane();
        VBox content = new VBox(16);
        content.setPadding(new Insets(8, 20, 16, 20));
        content.getStyleClass().add("sp-body");

        content.getChildren().addAll(
                buildProviderSection(),
                buildAgentSection(),
                buildAppearanceSection()
        );

        scrollPane.setContent(content);
        scrollPane.setFitToWidth(true);

        // ---- 底部按钮 ----
        HBox footer = new HBox(8);
        footer.setAlignment(Pos.CENTER_RIGHT);
        footer.setPadding(new Insets(12, 20, 16, 20));
        footer.getStyleClass().add("sp-footer");

        Button saveBtn = new Button("保存设置");
        saveBtn.getStyleClass().add("save-button");
        saveBtn.setOnAction(e -> handleSave());

        footer.getChildren().add(saveBtn);

        panel.setTop(header);
        panel.setCenter(scrollPane);
        panel.setBottom(footer);

        root.getChildren().add(panel);

        // 初始化表单
        providerCombo = new ComboBox<>();
        providerCombo.getItems().addAll("deepseek", "qwen", "zhipu", "moonshot", "openai", "ollama");
        providerCombo.setValue("deepseek");
        providerCombo.setMaxWidth(Double.MAX_VALUE);

        apiKeyField = new PasswordField();
        apiKeyField.setPromptText("API Key");

        baseURLField = new TextField();
        baseURLField.setPromptText("API 端点 URL");

        modelField = new TextField();
        modelField.setPromptText("模型名称");
        modelField.setText("deepseek-chat");

        maxTurnsSpinner = new Spinner<>(5, 100, 30);
        maxTurnsSpinner.setEditable(true);
        maxTurnsSpinner.setMaxWidth(Double.MAX_VALUE);

        toolTimeoutSpinner = new Spinner<>(30, 600, 120);
        toolTimeoutSpinner.setEditable(true);
        toolTimeoutSpinner.setMaxWidth(Double.MAX_VALUE);
    }

    /**
     * 构建「模型配置」分区：Provider / API Key / Base URL / Model
     */
    private VBox buildProviderSection() {
        VBox section = new VBox(8);

        Label title = new Label("模型配置");
        title.getStyleClass().add("section-title");

        section.getChildren().addAll(
                title,
                buildField("Provider", this.providerCombo),
                buildField("API Key", this.apiKeyField),
                buildField("Base URL", this.baseURLField),
                buildField("Model", this.modelField)
        );

        return section;
    }

    /**
     * 构建「Agent 配置」分区：最大轮次 / 工具超时
     */
    private VBox buildAgentSection() {
        VBox section = new VBox(8);

        Label title = new Label("Agent 配置");
        title.getStyleClass().add("section-title");

        section.getChildren().addAll(
                title,
                buildField("最大轮次", this.maxTurnsSpinner),
                buildField("工具超时(秒)", this.toolTimeoutSpinner)
        );

        return section;
    }

    /**
     * 构建「外观」分区（当前仅标题占位，待扩展主题选项）
     */
    private VBox buildAppearanceSection() {
        VBox section = new VBox(8);

        Label title = new Label("外观");
        title.getStyleClass().add("section-title");

        section.getChildren().add(title);

        return section;
    }

    /**
     * 构建「标签 + 控件」的表单字段行，并让控件占满横向空间。
     *
     * @param label   字段标题
     * @param control 任意 JavaFX 控件
     */
    private VBox buildField(String label, Node control) {
        VBox field = new VBox(4);
        Label fieldLabel = new Label(label);
        fieldLabel.getStyleClass().add("field-label");
        control.getStyleClass().add("field-control");
        HBox.setHgrow(control, Priority.ALWAYS);
        field.getChildren().addAll(fieldLabel, control);
        return field;
    }

    /**
     * 保存设置：读取表单值并调用 {@link AgentService#switchProvider} 切换服务商，
     * 随后触发关闭回调收起弹层。
     */
    private void handleSave() {
        String provider = providerCombo.getValue();
        String apiKey = apiKeyField.getText();
        String baseURL = baseURLField.getText();
        String model = modelField.getText();

        // Base URL 为空传 null，由 AgentService 回退到服务商默认端点
        agentService.switchProvider(provider, apiKey, model, baseURL.isEmpty() ? null : baseURL);

        onClose.run();
    }

    /**
     * @return 覆盖层根容器，供 MainWindow 叠加显示
     */
    public StackPane getRoot() {
        return this.root;
    }
}

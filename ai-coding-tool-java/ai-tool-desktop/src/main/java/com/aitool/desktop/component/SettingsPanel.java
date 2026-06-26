/**
 * 设置面板 - 模型配置、Agent 参数和外观设置
 *
 * 作为覆盖层显示在主窗口上方。
 */
package com.aitool.desktop.component;

import com.aitool.desktop.service.AgentService;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.control.*;
import javafx.scene.layout.*;

public class SettingsPanel {

    private final StackPane root;
    private final BorderPane panel;
    private final AgentService agentService;
    private final Runnable onClose;

    private final ComboBox<String> providerCombo;
    private final PasswordField apiKeyField;
    private final TextField baseURLField;
    private final TextField modelField;
    private final Spinner<Integer> maxTurnsSpinner;
    private final Spinner<Integer> toolTimeoutSpinner;

    public SettingsPanel(AgentService agentService, Runnable onClose) {
        this.agentService = agentService;
        this.onClose = onClose;

        root = new StackPane();
        root.setStyle("-fx-background-color: rgba(0,0,0,0.5);");
        root.setAlignment(Pos.CENTER);
        root.setPickOnBounds(true);
        root.setOnMouseClicked(e -> {
            if (e.getTarget() == root) {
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

    private VBox buildProviderSection() {
        VBox section = new VBox(8);

        Label title = new Label("模型配置");
        title.getStyleClass().add("section-title");

        section.getChildren().addAll(
            title,
            buildField("Provider", providerCombo),
            buildField("API Key", apiKeyField),
            buildField("Base URL", baseURLField),
            buildField("Model", modelField)
        );

        return section;
    }

    private VBox buildAgentSection() {
        VBox section = new VBox(8);

        Label title = new Label("Agent 配置");
        title.getStyleClass().add("section-title");

        section.getChildren().addAll(
            title,
            buildField("最大轮次", maxTurnsSpinner),
            buildField("工具超时(秒)", toolTimeoutSpinner)
        );

        return section;
    }

    private VBox buildAppearanceSection() {
        VBox section = new VBox(8);

        Label title = new Label("外观");
        title.getStyleClass().add("section-title");

        section.getChildren().add(title);

        return section;
    }

    private VBox buildField(String label, javafx.scene.Node control) {
        VBox field = new VBox(4);
        Label fieldLabel = new Label(label);
        fieldLabel.getStyleClass().add("field-label");
        control.getStyleClass().add("field-control");
        HBox.setHgrow(control, Priority.ALWAYS);
        field.getChildren().addAll(fieldLabel, control);
        return field;
    }

    private void handleSave() {
        String provider = providerCombo.getValue();
        String apiKey = apiKeyField.getText();
        String baseURL = baseURLField.getText();
        String model = modelField.getText();

        agentService.switchProvider(provider, apiKey, model, baseURL.isEmpty() ? null : baseURL);

        onClose.run();
    }

    public StackPane getRoot() {
        return root;
    }
}

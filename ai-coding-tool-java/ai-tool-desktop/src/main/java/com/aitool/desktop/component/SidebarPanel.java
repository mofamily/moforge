/**
 * 侧边栏面板 - 包含文件树和会话列表
 *
 * 分为上下两部分：
 * - 上部：项目文件树（占 50%）
 * - 下部：会话列表（占 50%）
 */
package com.aitool.desktop.component;

import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.VBox;

public class SidebarPanel {

    private final BorderPane root;

    public SidebarPanel() {
        root = new BorderPane();
        root.getStyleClass().add("sidebar");

        // ---- 顶部标题 ----
        BorderPane header = new BorderPane();
        header.setPadding(new Insets(12, 16, 12, 16));
        header.getStyleClass().add("sidebar-header");

        Label titleLabel = new Label("AI 编程助手");
        titleLabel.getStyleClass().add("app-title");
        Label versionLabel = new Label("v0.1.0");
        versionLabel.getStyleClass().add("version-label");

        header.setLeft(titleLabel);
        header.setRight(versionLabel);

        // ---- 中间内容区域（文件树 + 会话列表） ----
        VBox contentBox = new VBox();
        contentBox.getStyleClass().add("sidebar-content");

        // 文件树区域
        VBox fileTreeSection = buildFileTreeSection();
        VBox sessionSection = buildSessionSection();

        SplitPane splitPane = new SplitPane(fileTreeSection, sessionSection);
        splitPane.setOrientation(javafx.geometry.Orientation.VERTICAL);
        splitPane.setDividerPositions(0.5);

        contentBox.getChildren().add(splitPane);

        root.setTop(header);
        root.setCenter(contentBox);
    }

    private VBox buildFileTreeSection() {
        VBox section = new VBox(4);
        section.getStyleClass().add("sidebar-section");

        BorderPane sectionHeader = new BorderPane();
        sectionHeader.setPadding(new Insets(8, 12, 4, 12));

        Label title = new Label("项目文件");
        title.getStyleClass().add("section-title");
        Button refreshBtn = new Button("R");
        refreshBtn.getStyleClass().add("small-button");
        refreshBtn.setTooltip(new Tooltip("刷新文件列表"));

        sectionHeader.setLeft(title);
        sectionHeader.setRight(refreshBtn);

        TreeView<String> fileTree = new TreeView<>();
        fileTree.getStyleClass().add("file-tree");
        TreeItem<String> rootItem = new TreeItem<>("项目");
        rootItem.setExpanded(true);
        fileTree.setRoot(rootItem);
        fileTree.setShowRoot(false);

        section.getChildren().addAll(sectionHeader, fileTree);
        VBox.setVgrow(fileTree, javafx.scene.layout.Priority.ALWAYS);

        return section;
    }

    private VBox buildSessionSection() {
        VBox section = new VBox(4);
        section.getStyleClass().add("sidebar-section");

        BorderPane sectionHeader = new BorderPane();
        sectionHeader.setPadding(new Insets(8, 12, 4, 12));

        Label title = new Label("会话");
        title.getStyleClass().add("section-title");
        Button newBtn = new Button("+");
        newBtn.getStyleClass().add("small-button-accent");
        newBtn.setTooltip(new Tooltip("新建会话"));

        sectionHeader.setLeft(title);
        sectionHeader.setRight(newBtn);

        ListView<String> sessionList = new ListView<>();
        sessionList.getStyleClass().add("session-list");

        section.getChildren().addAll(sectionHeader, sessionList);
        VBox.setVgrow(sessionList, javafx.scene.layout.Priority.ALWAYS);

        return section;
    }

    public BorderPane getRoot() {
        return root;
    }
}

/**
 * 侧边栏面板 - 包含文件树和会话列表
 * <p>
 * 分为上下两部分：
 * - 上部：项目文件树（占 50%）
 * - 下部：会话列表（占 50%）
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop.component;

import javafx.geometry.Insets;
import javafx.geometry.Orientation;
import javafx.scene.control.*;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.Priority;
import javafx.scene.layout.VBox;

public class SidebarPanel {

    /**
     * 侧边栏根容器（顶部标题 + 中部文件树/会话列表分栏）
     */
    private final BorderPane root;

    /**
     * 构建侧边栏：顶部应用标题/版本，中部用纵向 SplitPane 分隔文件树与会话列表。
     * 文件树与会话列表当前为占位展示，刷新/新建按钮事件尚未接线。
     */
    public SidebarPanel() {
        this.root = new BorderPane();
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
        splitPane.setOrientation(Orientation.VERTICAL);
        splitPane.setDividerPositions(0.5);

        contentBox.getChildren().add(splitPane);

        root.setTop(header);
        root.setCenter(contentBox);
    }

    /**
     * 构建文件树分区：标题 + 刷新按钮（占位）+ 可展开的 TreeView
     */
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
        VBox.setVgrow(fileTree, Priority.ALWAYS);

        return section;
    }

    /**
     * 构建会话列表分区：标题 + 新建按钮（占位）+ 会话 ListView
     */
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
        VBox.setVgrow(sessionList, Priority.ALWAYS);

        return section;
    }

    /**
     * @return 侧边栏根容器，供 MainWindow 加入分栏
     */
    public BorderPane getRoot() {
        return this.root;
    }
}

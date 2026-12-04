/**
 * 代码块渲染组件
 * <p>
 * 解析消息中的代码块（```...```），显示为带语言标签和行号的高亮代码。
 * 使用 WebView 渲染以获得更好的语法高亮效果。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
package com.moforge.desktop.component;

import javafx.geometry.Insets;
import javafx.scene.control.Button;
import javafx.scene.control.Label;
import javafx.scene.input.Clipboard;
import javafx.scene.input.ClipboardContent;
import javafx.scene.layout.HBox;
import javafx.scene.layout.Priority;
import javafx.scene.layout.VBox;
import javafx.scene.web.WebView;

public class CodeBlock {

    /**
     * 代码块根容器（头部 + WebView）
     */
    private final VBox root;
    /**
     * 代码语言标识（为空时回退显示为 "code"）
     */
    private final String language;
    /**
     * 原始代码内容（未转义）
     */
    private final String code;

    /**
     * 构建代码块：顶部显示语言标签与复制按钮，主体用 WebView 渲染高亮代码。
     *
     * @param language 代码语言（可为空）
     * @param code     原始代码文本
     */
    public CodeBlock(String language, String code) {
        this.language = language;
        this.code = code;

        this.root = new VBox();
        root.getStyleClass().add("code-block");

        HBox header = new HBox(8);
        header.setPadding(new Insets(6, 12, 6, 12));
        header.getStyleClass().add("code-header");

        Label langLabel = new Label(language.isEmpty() ? "code" : language);
        langLabel.getStyleClass().add("code-lang");

        Button copyBtn = new Button("复制");
        copyBtn.getStyleClass().add("copy-button");
        copyBtn.setOnAction(e -> copyToClipboard());

        HBox spacer = new HBox();
        HBox.setHgrow(spacer, Priority.ALWAYS);

        header.getChildren().addAll(langLabel, spacer, copyBtn);

        WebView webView = new WebView();
        // 按代码行数估算高度（封顶 400），避免超长代码撑爆布局
        webView.setPrefHeight(Math.min(code.lines().count() * 20 + 24, 400));
        webView.getEngine().loadContent(buildHtml(code, language));

        root.getChildren().addAll(header, webView);
    }

    /**
     * 将代码转义为安全 HTML 并套入含基础高亮样式的模板，供 WebView 渲染。
     *
     * @param code 原始代码
     * @param lang 语言标识（当前模板内联样式，未做语法级着色）
     * @return 完整 HTML 字符串
     */
    private String buildHtml(String code, String lang) {
        // 先转义特殊字符，防止代码中的 HTML 标签被浏览器误解析
        String escaped = code
                .replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;");

        return """
                <!DOCTYPE html>
                <html>
                <head>
                <style>
                  body {
                    margin: 0;
                    padding: 12px;
                    background: #181825;
                    color: #cdd6f4;
                    font-family: 'JetBrains Mono', 'Cascadia Code', monospace;
                    font-size: 13px;
                    line-height: 1.5;
                    white-space: pre-wrap;
                    word-break: break-word;
                  }
                  .kw { color: #cba6f7; }
                  .str { color: #a6e3a1; }
                  .cm { color: #6c7086; font-style: italic; }
                  .num { color: #fab387; }
                </style>
                </head>
                <body>%s</body>
                </html>
                """.formatted(escaped);
    }

    /**
     * 将当前代码复制到系统剪贴板
     */
    private void copyToClipboard() {
        ClipboardContent content = new ClipboardContent();
        content.putString(this.code);
        Clipboard.getSystemClipboard().setContent(content);
    }

    /**
     * @return 代码块根容器，供消息气泡嵌入
     */
    public VBox getRoot() {
        return this.root;
    }
}

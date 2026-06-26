/**
 * 代码块渲染组件
 *
 * 解析消息中的代码块（```...```），显示为带语言标签和行号的高亮代码。
 * 使用 WebView 渲染以获得更好的语法高亮效果。
 */
package com.aitool.desktop.component;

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

    private final VBox root;
    private final String language;
    private final String code;

    public CodeBlock(String language, String code) {
        this.language = language;
        this.code = code;

        root = new VBox();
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
        webView.setPrefHeight(Math.min(code.lines().count() * 20 + 24, 400));
        webView.getEngine().loadContent(buildHtml(code, language));

        root.getChildren().addAll(header, webView);
    }

    private String buildHtml(String code, String lang) {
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

    private void copyToClipboard() {
        ClipboardContent content = new ClipboardContent();
        content.putString(code);
        Clipboard.getSystemClipboard().setContent(content);
    }

    public VBox getRoot() {
        return root;
    }
}

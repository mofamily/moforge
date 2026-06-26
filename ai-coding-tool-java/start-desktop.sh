#!/bin/bash
# ============================================================
# AI Coding Tool (Java) - 桌面版 启动脚本 (Linux/macOS)
#
# 启动 JavaFX 桌面应用
# 依赖: JDK 17+, Maven, JavaFX SDK
# ============================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

while [[ $# -gt 0 ]]; do
    case "$1" in
        -h|--help)
            echo "AI Coding Tool (Java) - 桌面版启动脚本"
            echo ""
            echo "用法: ./start-desktop.sh"
            echo ""
            echo "启动 JavaFX 桌面应用窗口"
            echo ""
            echo "依赖: JDK 17+, Maven 3.8+, JavaFX 21 SDK"
            echo "JavaFX SDK 下载: https://gluonhq.com/products/javafx/"
            exit 0
            ;;
        *)
            echo "未知参数: $1"
            exit 1
            ;;
    esac
done

echo "============================================"
echo "  AI Coding Tool (Java) - 桌面版"
echo "============================================"

if ! command -v java &> /dev/null; then
    echo "错误: 未找到 Java，请安装 JDK 17+"
    exit 1
fi

if ! command -v mvn &> /dev/null; then
    echo "错误: 未找到 Maven，请安装 Maven 3.8+"
    exit 1
fi

echo "正在编译项目..."
mvn compile -q -pl ai-tool-desktop -am

echo "启动 JavaFX 桌面应用..."
echo "按 Ctrl+C 停止"
echo ""

mvn exec:java -pl ai-tool-desktop \
    -Dexec.mainClass=com.aitool.desktop.AIToolDesktopApp

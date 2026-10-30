#!/bin/bash
# ============================================================
# AI Coding Tool - 桌面版 启动脚本 (Linux/macOS)
#
# 启动 Vue 3 + Tauri 桌面应用开发服务器
# 依赖: Node.js >= 20
# ============================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

while [[ $# -gt 0 ]]; do
    case "$1" in
        -h|--help)
            echo "AI Coding Tool - 桌面版启动脚本"
            echo ""
            echo "用法: ./start-desktop.sh"
            echo ""
            echo "启动 Vite 开发服务器，浏览器访问 http://localhost:1420"
            echo ""
            echo "注意: 完整桌面包需要 Rust 环境编译 Tauri，"
            echo "      此脚本仅启动 Web 预览模式"
            exit 0
            ;;
        *)
            echo "未知参数: $1"
            exit 1
            ;;
    esac
done

echo "============================================"
echo "  AI Coding Tool - 桌面版 (Vite Preview)"
echo "============================================"

if ! command -v node &> /dev/null; then
    echo "错误: 未找到 Node.js，请安装 Node.js >= 20"
    exit 1
fi

if [ ! -d "node_modules" ]; then
    echo "正在安装依赖..."
    pnpm install
fi

echo "启动 Vite 开发服务器..."
echo "浏览器访问: http://localhost:1420"
echo "按 Ctrl+C 停止"
echo ""

pnpm run dev:desktop

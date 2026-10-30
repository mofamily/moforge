#!/bin/bash
# ============================================================
# AI Coding Tool - 浏览器版 启动脚本 (Linux/macOS)
#
# 用法：
#   ./start-web.sh                   # 构建并启动浏览器版
#   ./start-web.sh --build-only      # 仅构建，不启动
#   ./start-web.sh --port 8080       # 指定端口（默认 3001）
# ============================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

PORT="3001"
BUILD_ONLY=false

while [[ $# -gt 0 ]]; do
    case "$1" in
        --port)
            PORT="$2"; shift 2 ;;
        --build-only)
            BUILD_ONLY=true; shift ;;
        -h|--help)
            echo "AI Coding Tool - 浏览器版启动脚本"
            echo ""
            echo "用法: ./start-web.sh [选项]"
            echo ""
            echo "选项:"
            echo "  --port PORT       指定端口（默认 3001）"
            echo "  --build-only      仅构建前端，不启动服务"
            echo "  -h, --help        显示帮助"
            echo ""
            echo "启动后访问: http://localhost:$PORT"
            exit 0
            ;;
        *)
            echo "未知参数: $1"
            exit 1
            ;;
    esac
done

echo "============================================"
echo "  AI Coding Tool - 浏览器版"
echo "============================================"

# 检查 Node.js
if ! command -v node &> /dev/null; then
    echo "错误: 未找到 Node.js，请安装 Node.js >= 20"
    exit 1
fi

# 安装依赖
if [ ! -d "node_modules" ]; then
    echo "正在安装依赖..."
    pnpm install
fi

# 构建 Core
echo ""
echo "[1/3] 构建 Core 引擎..."
pnpm --filter @ai-tool/core run build

# 构建前端
echo ""
echo "[2/3] 构建 Web 前端..."
pnpm --filter @ai-tool/web run build

if [ "$BUILD_ONLY" = true ]; then
    echo ""
    echo "构建完成! 静态文件位于: packages/web/dist/"
    echo "启动: pnpm run dev:server"
    exit 0
fi

# 启动服务器
echo ""
echo "[3/3] 启动 Server (端口 $PORT)..."
echo "============================================"
echo "  浏览器访问: http://localhost:$PORT"
echo "  按 Ctrl+C 停止"
echo "============================================"
echo ""

PORT="$PORT" pnpm run dev:server

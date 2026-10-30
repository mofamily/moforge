#!/bin/bash
# ============================================================
# AI Coding Tool (TypeScript) - 启动脚本
#
# 用法：
#   ./start.sh                        # 自动检测 API Key（从环境变量）
#   ./start.sh -p deepseek            # 指定服务商
#   ./start.sh -p qwen -m qwen-plus   # 指定服务商和模型
#   ./start.sh -k sk-xxx              # 直接提供 API Key
# ============================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

# ---- 默认参数 ----
PROVIDER="qwen"
MODEL=""
API_KEY=""

# ---- 解析命令行参数 ----
while [[ $# -gt 0 ]]; do
    case "$1" in
        -p|--provider)
            PROVIDER="$2"; shift 2 ;;
        -m|--model)
            MODEL="$2"; shift 2 ;;
        -k|--key)
            API_KEY="$2"; shift 2 ;;
        -h|--help)
            echo "AI Coding Tool (TypeScript) - 启动脚本"
            echo ""
            echo "用法: ./start.sh [选项]"
            echo ""
            echo "选项:"
            echo "  -p, --provider   LLM 服务商 (qwen|deepseek|zhipu)  默认: qwen"
            echo "  -m, --model      模型名称（不传则使用默认模型）"
            echo "  -k, --key        API Key（也可通过环境变量设置；注意：-k 会暴露密钥到进程列表/Shell 历史，建议用环境变量 AI_TOOL_API_KEY）"
            echo "  -h, --help       显示此帮助信息"
            echo ""
            echo "环境变量:"
            echo "  QWEN_API_KEY      通义千问 API Key"
            echo "  DEEPSEEK_API_KEY  DeepSeek API Key"
            echo "  ZHIPU_API_KEY     智谱 GLM API Key"
            echo ""
            echo "示例:"
            echo "  export DEEPSEEK_API_KEY=sk-xxx"
            echo "  ./start.sh -p deepseek"
            exit 0
            ;;
        *)
            echo "未知参数: $1"
            echo "使用 -h 查看帮助"
            exit 1
            ;;
    esac
done

# ---- 检查依赖 ----
if ! command -v node &> /dev/null; then
    echo "错误: 未找到 Node.js，请安装 Node.js >= 20"
    echo "下载: https://nodejs.org/"
    exit 1
fi

# ---- 检查 node_modules ----
if [ ! -d "node_modules" ]; then
    echo "正在安装依赖..."
    pnpm install
fi

# ---- 构建参数 ----
ARGS="chat -p $PROVIDER"
if [ -n "$MODEL" ]; then
    ARGS="$ARGS -m $MODEL"
fi
if [ -n "$API_KEY" ]; then
    # 警告：通过 -k 传递 API Key 会暴露到进程列表与 Shell 历史；建议改用环境变量 AI_TOOL_API_KEY 或在交互模式输入
    ARGS="$ARGS -k $API_KEY"
fi

# ---- 启动 ----
echo "============================================"
echo "  AI Coding Tool (TypeScript)"
echo "  Provider: $PROVIDER"
[ -n "$MODEL" ] && echo "  Model: $MODEL"
echo "============================================"

npx tsx packages/cli/src/index.ts $ARGS

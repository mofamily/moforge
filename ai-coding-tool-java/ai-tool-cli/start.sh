#!/bin/bash
# AI Coding Tool (Java) 启动脚本
# 用法:
#   ./start.sh                           # 默认 qwen 服务商
#   ./start.sh -p deepseek -k sk-xxx     # 指定服务商和 API Key
#   ./start.sh -p ollama -m qwen2.5:7b  # 使用本地 Ollama

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
JAR_FILE="$SCRIPT_DIR/target/aitool.jar"

if [ ! -f "$JAR_FILE" ]; then
    echo "未找到 aitool.jar，正在构建..."
    cd "$(dirname "$SCRIPT_DIR")" && mvn package -pl ai-tool-cli -am -DskipTests -q
    if [ ! -f "$JAR_FILE" ]; then
        echo "错误: 构建失败"
        exit 1
    fi
fi

# 设置环境变量模板（请按需修改）
# export QWEN_API_KEY=sk-xxx
# export DEEPSEEK_API_KEY=sk-xxx

java -jar "$JAR_FILE" "$@"

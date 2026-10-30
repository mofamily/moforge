@echo off
chcp 65001 >nul
REM ============================================================
REM AI Coding Tool (TypeScript) - CLI 启动脚本 (Windows)
REM
REM 用法：
REM   start-cli.bat                       自动检测 API Key
REM   start-cli.bat -p deepseek           指定服务商
REM   start-cli.bat -p qwen -m qwen-plus  指定模型
REM   start-cli.bat -k sk-xxx             直接提供 API Key
REM ============================================================

setlocal enabledelayedexpansion

set PROVIDER=qwen
set MODEL=
set API_KEY=

:parse_args
if "%~1"=="" goto check_node
if "%~1"=="-p" (
    set PROVIDER=%~2
    shift
    shift
    goto parse_args
)
if "%~1"=="--provider" (
    set PROVIDER=%~2
    shift
    shift
    goto parse_args
)
if "%~1"=="-m" (
    set MODEL=%~2
    shift
    shift
    goto parse_args
)
if "%~1"=="--model" (
    set MODEL=%~2
    shift
    shift
    goto parse_args
)
if "%~1"=="-k" (
    set API_KEY=%~2
    shift
    shift
    goto parse_args
)
if "%~1"=="--key" (
    set API_KEY=%~2
    shift
    shift
    goto parse_args
)
if "%~1"=="-h" goto show_help
if "%~1"=="--help" goto show_help
echo 未知参数: %~1
echo 使用 -h 查看帮助
exit /b 1

:show_help
echo AI Coding Tool (TypeScript) - CLI 启动脚本
echo.
echo 用法: start-cli.bat [选项]
echo.
echo 选项:
echo   -p, --provider   LLM 服务商 (qwen^|deepseek^|zhipu)  默认: qwen
echo   -m, --model      模型名称（不传则使用默认模型）
echo   -k, --key        API Key（也可通过环境变量设置；注意：-k 会暴露密钥到进程列表/Shell 历史，建议用环境变量 AI_TOOL_API_KEY）
echo   -h, --help       显示帮助
echo.
echo 环境变量:
echo   QWEN_API_KEY      通义千问 API Key
echo   DEEPSEEK_API_KEY  DeepSeek API Key
echo   ZHIPU_API_KEY     智谱 GLM API Key
echo.
echo 示例:
echo   set DEEPSEEK_API_KEY=sk-xxx
echo   start-cli.bat -p deepseek
exit /b 0

:check_node
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo 错误: 未找到 Node.js，请安装 Node.js >= 20
    echo 下载: https://nodejs.org/
    exit /b 1
)

if not exist "node_modules" (
    echo 正在安装依赖...
    call pnpm install
)

REM 构建参数
set ARGS=chat -p %PROVIDER%
if not "%MODEL%"=="" set ARGS=%ARGS% -m %MODEL%
REM 警告：-k 会暴露密钥到进程列表/Shell 历史，建议改用环境变量 AI_TOOL_API_KEY
if not "%API_KEY%"=="" set ARGS=%ARGS% -k %API_KEY%

echo ============================================
echo   AI Coding Tool (TypeScript) - CLI
echo   Provider: %PROVIDER%
if not "%MODEL%"=="" echo   Model: %MODEL%
echo ============================================

call npx tsx packages\cli\src\index.ts %ARGS%

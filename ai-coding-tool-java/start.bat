@echo off
chcp 65001 >nul
REM ============================================================
REM AI Coding Tool (Java) - CLI 启动脚本 (Windows)
REM
REM 用法：
REM   start.bat                       自动检测 API Key
REM   start.bat -p deepseek           指定服务商
REM   start.bat -p qwen -m qwen-plus  指定模型
REM   start.bat -k sk-xxx             直接提供 API Key
REM ============================================================

setlocal enabledelayedexpansion

set PROVIDER=qwen
set MODEL=
set API_KEY=

:parse_args
if "%~1"=="" goto check_java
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
echo AI Coding Tool (Java) - CLI 启动脚本
echo.
echo 用法: start.bat [选项]
echo.
echo 选项:
echo   -p, --provider   LLM 服务商 (qwen^|deepseek^|zhipu)  默认: qwen
echo   -m, --model      模型名称（不传则使用默认模型）
echo   -k, --key        API Key（也可通过环境变量设置）
echo   -h, --help       显示帮助
echo.
echo 环境变量:
echo   QWEN_API_KEY      通义千问 API Key
echo   DEEPSEEK_API_KEY  DeepSeek API Key
echo   ZHIPU_API_KEY     智谱 GLM API Key
echo.
echo 示例:
echo   set DEEPSEEK_API_KEY=sk-xxx
echo   start.bat -p deepseek
exit /b 0

:check_java
where java >nul 2>&1
if %errorlevel% neq 0 (
    echo 错误: 未找到 Java，请安装 JDK 17+
    echo 下载: https://adoptium.net/
    exit /b 1
)

where mvn >nul 2>&1
if %errorlevel% neq 0 (
    echo 错误: 未找到 Maven，请安装 Maven 3.8+
    echo 下载: https://maven.apache.org/
    exit /b 1
)

REM 编译（如未编译）
if not exist "ai-tool-cli\target\classes\com\aitool\cli\AIToolCLI.class" (
    echo 正在编译项目...
    call mvn compile -q
    if %errorlevel% neq 0 (
        echo 编译失败!
        exit /b 1
    )
)

REM 构建参数
set ARGS=-p %PROVIDER%
if not "%MODEL%"=="" set ARGS=%ARGS% -m %MODEL%
if not "%API_KEY%"=="" set ARGS=%ARGS% -k %API_KEY%

echo ============================================
echo   AI Coding Tool (Java) - CLI
echo   Provider: %PROVIDER%
if not "%MODEL%"=="" echo   Model: %MODEL%
echo ============================================

call mvn exec:java -pl ai-tool-cli -Dexec.mainClass=com.aitool.cli.AIToolCLI -Dexec.args="%ARGS%" -q

@echo off
chcp 65001 >nul
REM ============================================================
REM AI Coding Tool (Java) - 桌面版 启动脚本 (Windows)
REM
REM 启动 JavaFX 桌面应用
REM 依赖: JDK 17+, Maven, JavaFX SDK
REM ============================================================

setlocal enabledelayedexpansion

if "%~1"=="-h" goto show_help
if "%~1"=="--help" goto show_help

echo ============================================
echo   AI Coding Tool (Java) - 桌面版
echo ============================================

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

echo 正在编译项目...
call mvn compile -q -pl ai-tool-desktop -am
if %errorlevel% neq 0 (
    echo 编译失败!
    exit /b 1
)

echo 启动 JavaFX 桌面应用...
echo 按 Ctrl+C 停止
echo.

call mvn exec:java -pl ai-tool-desktop -Dexec.mainClass=com.aitool.desktop.AIToolDesktopApp

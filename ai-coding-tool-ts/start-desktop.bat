@echo off
chcp 65001 >nul
REM ============================================================
REM AI Coding Tool - 桌面版 启动脚本 (Windows)
REM
REM 启动 Vue 3 + Tauri 桌面应用开发服务器
REM 依赖: Node.js >= 20
REM ============================================================

setlocal enabledelayedexpansion

if "%~1"=="-h" goto show_help
if "%~1"=="--help" goto show_help

echo ============================================
echo   AI Coding Tool - 桌面版 (Vite Preview)
echo ============================================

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

echo 启动 Vite 开发服务器...
echo 浏览器访问: http://localhost:1420
echo 按 Ctrl+C 停止
echo.

call pnpm run dev:desktop
exit /b %errorlevel%

:show_help
echo AI Coding Tool - 桌面版启动脚本
echo.
echo 用法: start-desktop.bat
echo.
echo 启动 Vite 开发服务器，浏览器访问 http://localhost:1420
echo.
echo 注意: 完整桌面包需要 Rust 环境编译 Tauri，
echo       此脚本仅启动 Web 预览模式
exit /b 0

@echo off
chcp 65001 >nul
REM ============================================================
REM AI Coding Tool - 浏览器版 启动脚本 (Windows)
REM
REM 用法：
REM   start-web.bat                  构建并启动浏览器版
REM   start-web.bat --build-only     仅构建，不启动
REM   start-web.bat --port 8080      指定端口（默认 3001）
REM ============================================================

setlocal enabledelayedexpansion

set PORT=3001
set BUILD_ONLY=0

:parse_args
if "%~1"=="" goto check_node
if "%~1"=="--port" (
    set PORT=%~2
    shift
    shift
    goto parse_args
)
if "%~1"=="--build-only" (
    set BUILD_ONLY=1
    shift
    goto parse_args
)
if "%~1"=="-h" goto show_help
if "%~1"=="--help" goto show_help
echo 未知参数: %~1
exit /b 1

:show_help
echo AI Coding Tool - 浏览器版启动脚本
echo.
echo 用法: start-web.bat [选项]
echo.
echo 选项:
echo   --port PORT       指定端口（默认 3001）
echo   --build-only      仅构建前端，不启动服务
echo   -h, --help        显示帮助
echo.
echo 启动后访问: http://localhost:%PORT%
exit /b 0

:check_node
echo ============================================
echo   AI Coding Tool - 浏览器版
echo ============================================

where node >nul 2>&1
if %errorlevel% neq 0 (
    echo 错误: 未找到 Node.js，请安装 Node.js >= 20
    echo 下载: https://nodejs.org/
    exit /b 1
)

REM 安装依赖
if not exist "node_modules" (
    echo 正在安装依赖...
    call pnpm install
)

REM 构建 Core
echo.
echo [1/3] 构建 Core 引擎...
call pnpm --filter @ai-tool/core run build
if %errorlevel% neq 0 (
    echo Core 构建失败!
    exit /b 1
)

REM 构建前端
echo.
echo [2/3] 构建 Web 前端...
call pnpm --filter @ai-tool/web run build
if %errorlevel% neq 0 (
    echo Web 前端构建失败!
    exit /b 1
)

if %BUILD_ONLY%==1 (
    echo.
    echo 构建完成! 静态文件位于: packages\web\dist\
    echo 启动: pnpm run dev:server
    exit /b 0
)

REM 启动服务器
echo.
echo [3/3] 启动 Server (端口 %PORT%)...
echo ============================================
echo   浏览器访问: http://localhost:%PORT%
echo   按 Ctrl+C 停止
echo ============================================
echo.

set PORT=%PORT%
call pnpm run dev:server

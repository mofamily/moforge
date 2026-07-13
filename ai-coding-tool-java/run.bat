@echo off
:: ============================================================
:: AI Coding Tool (Java) - Launcher Script (Windows)
::
:: Usage:
::   run.bat                        :: Auto-detect API Key from env
::   run.bat -p deepseek            :: Specify provider
::   run.bat -p qwen -m qwen-plus   :: Specify provider and model
::   run.bat -k sk-xxx              :: Provide API Key directly
:: ============================================================

setlocal enabledelayedexpansion

:: ---- Default parameters ----
set PROVIDER=qwen
set MODEL=
set API_KEY=

:: ---- Parse command-line arguments ----
:parse_args
if "%~1"=="" goto :args_done
if "%~1"=="-p" (
    set PROVIDER=%~2
    shift
    shift
    goto :parse_args
)
if "%~1"=="--provider" (
    set PROVIDER=%~2
    shift
    shift
    goto :parse_args
)
if "%~1"=="-m" (
    set MODEL=%~2
    shift
    shift
    goto :parse_args
)
if "%~1"=="--model" (
    set MODEL=%~2
    shift
    shift
    goto :parse_args
)
if "%~1"=="-k" (
    set API_KEY=%~2
    shift
    shift
    goto :parse_args
)
if "%~1"=="--key" (
    set API_KEY=%~2
    shift
    shift
    goto :parse_args
)
if "%~1"=="-h" goto :show_help
if "%~1"=="--help" goto :show_help
echo Unknown parameter: %~1
echo Use -h to see help
exit /b 1
:args_done

:: ---- Check Java ----
where java >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo Error: Java not found. Please install JDK 17+.
    echo Download: https://adoptium.net/
    exit /b 1
)

:: ---- Detect JDK version and set JAVA_HOME for Maven ----
:: Check if JAVA_HOME already points to JDK 17+
set JAVA_HOME_VALID=0
if defined JAVA_HOME (
    "%JAVA_HOME%\bin\java" -version 2>&1 | findstr /r "version" >nul
    if !ERRORLEVEL! equ 0 (
        for /f "tokens=3" %%v in ('"%JAVA_HOME%\bin\java" -version 2^>^&1 ^| findstr /r "version"') do set "JAVA_VER=%%v"
        set "JAVA_VER=!JAVA_VER:"=!"
        for /f "tokens=1 delims=." %%m in ("!JAVA_VER!") do set "JAVA_MAJOR=%%m"
        if !JAVA_MAJOR! geq 17 set JAVA_HOME_VALID=1
    )
)

if !JAVA_HOME_VALID! equ 0 (
    :: Check if java on PATH is 17+
    for /f "tokens=3" %%v in ('java -version 2^>^&1 ^| findstr /r "version"') do set "JAVA_VER=%%v"
    set "JAVA_VER=!JAVA_VER:"=!"
    for /f "tokens=1 delims=." %%m in ("!JAVA_VER!") do set "JAVA_MAJOR=%%m"
    if !JAVA_MAJOR! lss 17 (
        echo Error: JDK 17+ is required, but older version found ^(!JAVA_MAJOR!^).
        echo.
        echo Current JAVA_HOME=!JAVA_HOME!
        echo.
        echo Please set JAVA_HOME to a JDK 17+ installation, e.g.:
        echo   set JAVA_HOME=C:\Program Files\Java\jdk-17
        echo   run.bat -p deepseek
        echo.
        echo Or configure JDK 17 in IDEA, then copy its path from:
        echo   File ^> Project Structure ^> SDK Location
        exit /b 1
    )
    :: Derive JAVA_HOME from the java.home system property
    for /f "tokens=2 delims==" %%i in ('java -XshowSettings:properties -version 2^>^&1 ^| findstr /c:"java.home ="') do set "JAVA_HOME_RAW=%%i"
    if defined JAVA_HOME_RAW (
        :: Strip leading space
        for /f "tokens=*" %%i in ("!JAVA_HOME_RAW!") do set "JAVA_HOME=%%i"
        :: Convert to short path (8.3) to avoid space issues with Maven
        for %%i in ("!JAVA_HOME!") do set "JAVA_HOME=%%~si"
    )
    if not defined JAVA_HOME (
        echo Error: Failed to detect JDK path. Please set JAVA_HOME manually.
        exit /b 1
    )
    echo [Using JDK: !JAVA_HOME!]
)

:: ---- Check Maven ----
where mvn >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo Error: Maven not found. Please install Maven 3.8+.
    echo Download: https://maven.apache.org/
    exit /b 1
)

:: ---- Build project (install to local repo for dependency resolution) ----
echo Building project...
call mvn install -DskipTests -q
if !ERRORLEVEL! neq 0 (
    echo Build failed!
    exit /b 1
)

:: ---- Build args ----
set ARGS=-p %PROVIDER%
if not "%MODEL%"=="" (
    set ARGS=%ARGS% -m %MODEL%
)
if not "%API_KEY%"=="" (
    set ARGS=%ARGS% -k %API_KEY%
)

:: ---- Launch ----
echo ============================================
echo   AI Coding Tool (Java^)
echo   Provider: %PROVIDER%
if not "%MODEL%"=="" (
    echo   Model: %MODEL%
)
echo ============================================

call mvn exec:java -pl ai-tool-cli -Dexec.mainClass=com.aitool.cli.AIToolCLI -Dexec.args="%ARGS%" -q

endlocal
exit /b 0

:show_help
echo.
echo AI Coding Tool ^(Java^) - Launcher Script ^(Windows^)
echo.
echo Usage: run.bat [options]
echo.
echo Options:
echo   -p, --provider   LLM provider ^(qwen^|deepseek^|zhipu^)   default: qwen
echo   -m, --model      Model name ^(uses default if omitted^)
echo   -k, --key        API Key ^(can also be set via env var^)
echo   -h, --help       Show this help message
echo.
echo Environment variables:
echo   QWEN_API_KEY      Tongyi Qianwen API Key
echo   DEEPSEEK_API_KEY  DeepSeek API Key
echo   ZHIPU_API_KEY     Zhipu GLM API Key
echo.
echo Examples:
echo   set DEEPSEEK_API_KEY=sk-xxx
echo   run.bat -p deepseek
echo.
endlocal
exit /b 0

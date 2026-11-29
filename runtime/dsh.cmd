@echo off
rem DeepSeek Harness, portable launcher (Windows).
rem State lives next to this file: %H%\data (or %HERE%data when DSH_SHARED_DATA=1).
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
set "CARRIER=%HERE:~0,-1%"
set "H=%HERE%win-x64"
set "NODE=%H%\node\node.exe"

if not exist "%NODE%" goto :no_node

set "BIN=%H%\app\node_modules\@deepseek-ai\dsh\lib\bin.js"
if not exist "%BIN%" set "BIN=%HERE%app\node_modules\@deepseek-ai\dsh\lib\bin.js"
if not exist "%BIN%" goto :no_bin

rem DSH_SHARED_DATA=1 - одно хранилище на все платформы (история видна и на macOS/Linux).
set "DSH_HOME=%H%\data"
if "%DSH_SHARED_DATA%"=="1" set "DSH_HOME=%HERE%data"
set "DSH_AGENTS_HOME=%H%\agents"
if not defined DSH_CACHE_HOME set "DSH_CACHE_HOME=%LOCALAPPDATA%\dsh-portable\cache"
set "PATH=%H%\node;%PATH%"

set "LOGDIR=%DSH_HOME%\logs"
if defined DSH_LOG_HOME set "LOGDIR=%DSH_LOG_HOME%"
if not exist "%LOGDIR%" mkdir "%LOGDIR%" 2>nul
if not exist "%LOGDIR%" set "LOGDIR=%DSH_CACHE_HOME%\logs"
if not exist "%LOGDIR%" mkdir "%LOGDIR%" 2>nul
set "DSH_LOG_HOME=%LOGDIR%"
set "RUNLOG=%LOGDIR%\run.log"
echo === dsh portable %DATE% %TIME% === >>"%RUNLOG%" 2>nul
echo args: %* >>"%RUNLOG%" 2>nul
echo carrier=%CARRIER% home=%DSH_HOME% logs=%LOGDIR% cache=%DSH_CACHE_HOME% >>"%RUNLOG%" 2>nul

rem Ключ проекта на носителе считается относительно корня флешки. DSH_NO_CARRIER_PATCH=1 отключает.
set "PATCHES="
if "%DSH_NO_CARRIER_PATCH%"=="1" goto :relink
set "CARRIER_PATCH=%DSH_CACHE_HOME%\carrier.patch.yml"
if not exist "%DSH_CACHE_HOME%" mkdir "%DSH_CACHE_HOME%" 2>nul
set "SESS_YAML=%DSH_HOME%\sessions"
set "SESS_YAML=%SESS_YAML:'=''%"
set "CARR_YAML=%CARRIER%"
set "CARR_YAML=%CARR_YAML:'=''%"
>"%CARRIER_PATCH%" echo - id: session-persistence-jsonl
>>"%CARRIER_PATCH%" echo   config:
>>"%CARRIER_PATCH%" echo     root: '%SESS_YAML%'
>>"%CARRIER_PATCH%" echo     carrierRoot: '%CARR_YAML%'
set PATCHES=--patch "%CARRIER_PATCH%"

:relink
if "%DSH_NO_RELINK%"=="1" goto :dispatch
if not exist "%DSH_HOME%\sessions" goto :dispatch
"%NODE%" "%HERE%tools\relink.mjs" --sessions "%DSH_HOME%\sessions" --cwd "%CD%" --carrier "%CARRIER%" >>"%RUNLOG%" 2>&1

:dispatch
if "%~1"=="" goto :default_web
set "FIRST=%~1"
if /I "%FIRST%"=="--profile" goto :take_profile
if "%FIRST:~0,1%"=="-" goto :direct
if /I "%FIRST%"=="plugin" goto :direct

set "CMD_MODE=shorthand"
set "PROFILE=%~1"
shift
goto :collect

:take_profile
if "%~2"=="" goto :no_profile
set "CMD_MODE=profile"
set "PROFILE=%~2"
shift
shift
goto :collect

:collect
set "REST="
:collect_loop
if "%~1"=="" goto :collected
set "ONE=%~1"
call :append_one
shift
goto :collect_loop

:append_one
set "REST=%REST% "%ONE%""
goto :eof

:collected
if "%CMD_MODE%"=="profile" goto :run_profile
echo dsh: запуск: "%PROFILE%" %PATCHES% %REST% >>"%RUNLOG%" 2>nul
"%NODE%" "%BIN%" "%PROFILE%" %PATCHES% %REST%
set "CODE=%ERRORLEVEL%"
goto :finish

:run_profile
echo dsh: запуск: --profile "%PROFILE%" %PATCHES% %REST% >>"%RUNLOG%" 2>nul
"%NODE%" "%BIN%" --profile "%PROFILE%" %PATCHES% %REST%
set "CODE=%ERRORLEVEL%"
goto :finish

:default_web
echo dsh: аргументы не указаны — запускаю web (справка: dsh.cmd --help) >&2
echo dsh: запуск: web %PATCHES% >>"%RUNLOG%" 2>nul
"%NODE%" "%BIN%" web %PATCHES%
set "CODE=%ERRORLEVEL%"
goto :finish

:direct
echo dsh: запуск: %* >>"%RUNLOG%" 2>nul
"%NODE%" "%BIN%" %*
set "CODE=%ERRORLEVEL%"
goto :finish

:finish
echo dsh: завершено %DATE% %TIME% (код %CODE%) >>"%RUNLOG%" 2>nul
endlocal & exit /b %CODE%

:no_node
echo dsh: нет %NODE% >&2
endlocal & exit /b 1

:no_bin
echo dsh: нет @deepseek-ai/dsh\lib\bin.js ни в %H%\app, ни в %HERE%app >&2
endlocal & exit /b 1

:no_profile
echo dsh: после --profile нужно имя профиля >&2
endlocal & exit /b 2

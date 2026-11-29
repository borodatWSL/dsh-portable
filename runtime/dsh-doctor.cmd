@echo off
rem Self-check of this carrier (Windows): medium, runtime, app tree, native deps.
rem   dsh-doctor.cmd                     one line per check
rem   dsh-doctor.cmd --json --out report.json
rem   dsh-doctor.cmd --deep --cloud      also walk the app tree and probe the network
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
set "NODE=%HERE%win-x64\node\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" "%HERE%tools\portable-doctor.mjs" %*
endlocal & exit /b %ERRORLEVEL%

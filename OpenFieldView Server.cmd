@echo off
rem Double-click this file to run OpenFieldView on this computer: it starts the
rem server and opens the site in a browser. See docs\own-server.md.
setlocal
title OpenFieldView server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo OpenFieldView runs on Node.js, which isn't installed on this computer.
  echo.
  echo Install the LTS version from https://nodejs.org
  echo   or, in a terminal:  winget install OpenJS.NodeJS.LTS
  echo then double-click this file again.
  echo.
  pause
  exit /b 1
)

node server\start.mjs %*
if errorlevel 1 (
  echo.
  pause
)

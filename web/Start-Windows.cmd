@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Please install Node.js 20+ first. & pause & exit /b 1)
start "" "http://127.0.0.1:4173"
node preview.mjs
pause

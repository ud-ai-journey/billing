@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Please install Node.js 24 from nodejs.org first. & pause & exit /b 1)
if not exist node_modules call npm install || (pause & exit /b 1)
call npm run create-boutique -- --if-none || (pause & exit /b 1)
set OPEN_BROWSER=1
call npm start
pause

@echo off
title Vinchurkar Jewellers Billing Server
echo ===================================================
echo   Starting Vinchurkar Jewellers Billing Software
echo ===================================================
echo.

:: Start Node.js server in the background
start "Vinchurkar Server" /min cmd /c "node --experimental-sqlite --env-file-if-exists=.env server.js"

:: Give the server 2 seconds to bind to port 3000
timeout /t 2 /nobreak >nul

echo Server started at http://localhost:3000
echo Creating secure public link via Cloudflare...
echo.

:: Start Cloudflare tunnel using the installed executable
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://localhost:3000
pause

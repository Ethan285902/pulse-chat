@echo off
REM Start Pulse Chat (Windows). Then open http://localhost:8080/app
cd /d %~dp0
if "%PORT%"=="" set PORT=8080
echo Starting Pulse on http://localhost:%PORT%/app  (Ctrl+C to stop)
python server.py
pause

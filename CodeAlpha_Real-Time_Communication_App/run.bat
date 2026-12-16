@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    py -3 -m venv .venv
    if errorlevel 1 goto :failed
)
set "PYTHON=.venv\Scripts\python.exe"

if not exist ".env" (
    "%PYTHON%" -c "from pathlib import Path; import secrets; Path('.env').write_text('PORT=4000\nCLIENT_ORIGIN=http://localhost:4000\nJWT_SECRET='+secrets.token_urlsafe(48)+'\n', encoding='utf-8')"
    if errorlevel 1 goto :failed
)

"%PYTHON%" -c "import bcrypt, dotenv, fastapi, jwt, socketio, uvicorn" >nul 2>nul
if errorlevel 1 (
    "%PYTHON%" -m pip install -r requirements.txt
    if errorlevel 1 goto :failed
)

"%PYTHON%" app.py
if errorlevel 1 goto :failed
goto :eof

:failed
echo Convene could not start. Check the message above, then try run.bat again.
pause

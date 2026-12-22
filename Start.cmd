@echo off
cd /d "%~dp0"
python server\host.py
if errorlevel 1 pause

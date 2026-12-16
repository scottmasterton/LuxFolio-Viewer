@echo off
rem Double-click to rebuild "dist\LuxFolio Viewer.html" after changing anything in src.
cd /d "%~dp0"
where py >nul 2>nul && (py build.py) || (python build.py)
pause

@echo off
REM Serve this folder on http://localhost:1111 so Tableau can load the extension.
REM Just double-click this file, then leave the window open while you use Tableau.
cd /d "%~dp0"
set PORT=1111

where python >nul 2>nul && (
  echo Serving on http://localhost:%PORT%  --  close this window to stop.
  python -m http.server %PORT%
  goto :eof
)
where py >nul 2>nul && (
  echo Serving on http://localhost:%PORT%  --  close this window to stop.
  py -m http.server %PORT%
  goto :eof
)
where npx >nul 2>nul && (
  echo Serving on http://localhost:%PORT%  --  close this window to stop.
  npx --yes http-server -p %PORT%
  goto :eof
)

echo.
echo Could not find Python or Node on this machine.
echo Install Python from https://www.python.org/downloads/ (check "Add to PATH"),
echo then double-click this file again.
echo.
pause

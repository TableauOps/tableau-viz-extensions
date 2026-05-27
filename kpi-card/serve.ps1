# Serve this folder on http://localhost:1111 so Tableau can load the extension.
# Run from this folder:  powershell -ExecutionPolicy Bypass -File serve.ps1
Set-Location -Path $PSScriptRoot
$port = 1111

function Has($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

Write-Host "Serving on http://localhost:$port  --  press Ctrl+C to stop." -ForegroundColor Green

if     (Has python) { python -m http.server $port }
elseif (Has py)     { py -m http.server $port }
elseif (Has npx)    { npx --yes http-server -p $port }
else {
  Write-Host ""
  Write-Host "Could not find Python or Node on this machine." -ForegroundColor Yellow
  Write-Host "Install Python from https://www.python.org/downloads/ (check 'Add to PATH'),"
  Write-Host "then run this script again."
  Read-Host "Press Enter to close"
}

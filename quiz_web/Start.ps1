param([int]$Port = 8787, [string]$QuizFile = '', [switch]$Background)
$ErrorActionPreference = 'Stop'
$quizRoot = $PSScriptRoot
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$quizNode = if ($nodeCommand) { $nodeCommand.Source } else { throw 'Нужен Node.js 22 или новее в PATH.' }
if (-not (Test-Path -LiteralPath $quizNode)) { throw 'Нужен Node.js 22 или новее.' }
if (-not $QuizFile) { $QuizFile = Join-Path $quizRoot 'quizzes\blank\quiz.json' }
$quizPath = (Resolve-Path -LiteralPath $QuizFile).Path
$quizContent = Get-Content -LiteralPath $quizPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($quizContent.id -notmatch '^[a-zA-Z0-9_-]+$') { throw 'id квиза должен состоять из латинских букв, цифр, _ и -.' }
$env:QUIZ_FILE = $quizPath
$env:QUIZ_DATA_DIR = Join-Path $quizRoot ('data\' + $quizContent.id)
$env:PORT = [string]$Port
try {
  $quizExisting = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/info" -TimeoutSec 2
  if ($quizExisting.hostUrl -and $quizExisting.tvUrl) { Write-Output "На порту $Port уже работает квиз: $($quizExisting.title)"; return }
} catch {}
$quizLan = & $quizNode (Join-Path $quizRoot 'tools\print_lan.mjs') 2>$null
if ($LASTEXITCODE -eq 0 -and $quizLan) {
  $env:QUIZ_LAN_HOST = $quizLan.Trim()
}
if ($Background) {
  New-Item -ItemType Directory -Path $env:QUIZ_DATA_DIR -Force | Out-Null
  $quizProcess = Start-Process -FilePath $quizNode -ArgumentList @(('"' + (Join-Path $quizRoot 'server.mjs') + '"')) -WorkingDirectory $quizRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $env:QUIZ_DATA_DIR 'server.log') -RedirectStandardError (Join-Path $env:QUIZ_DATA_DIR 'error.log') -PassThru
  $quizProcess.Id | Set-Content -LiteralPath (Join-Path $env:QUIZ_DATA_DIR 'server.pid') -Encoding ascii
  $quizProcess.StartTime.ToUniversalTime().Ticks | Set-Content -LiteralPath (Join-Path $env:QUIZ_DATA_DIR 'server.started') -Encoding ascii
  Write-Output "PID: $($quizProcess.Id)"
} else { & $quizNode (Join-Path $quizRoot 'server.mjs') }

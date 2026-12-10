param([string]$QuizId = 'local-party-quiz')
$ErrorActionPreference = 'Stop'
if ($QuizId -notmatch '^[a-zA-Z0-9_-]+$') { throw 'Неверный id квиза.' }
$quizPidFile = Join-Path $PSScriptRoot "data\$QuizId\server.pid"
if (-not (Test-Path -LiteralPath $quizPidFile)) { throw 'Нет PID фонового сервера.' }
$quizProcessId = [int](Get-Content -LiteralPath $quizPidFile -Raw)
$quizProcess = Get-Process -Id $quizProcessId -ErrorAction SilentlyContinue
$quizStampFile = Join-Path $PSScriptRoot "data\$QuizId\server.started"
$quizStampMatches = (Test-Path -LiteralPath $quizStampFile) -and $quizProcess -and ([string]$quizProcess.StartTime.ToUniversalTime().Ticks -eq (Get-Content -LiteralPath $quizStampFile -Raw).Trim())
if ($quizProcess -and $quizProcess.ProcessName -eq 'node' -and $quizStampMatches) {
  Stop-Process -Id $quizProcessId
  Write-Output 'Сервер квиза остановлен.'
} elseif ($quizProcess) { throw 'Время запуска не совпало: процесс не остановлен. Проверьте журнал запуска.' }
else { Write-Output 'Сервер уже остановлен.' }

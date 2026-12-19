# Сборка и релизы

GitHub Actions запускает проверки Linux и Windows на PR и main. После проверок Windows собирает портативный EXE, тестирует запуск, редактор, остановку и обновляющий модуль. Успешная сборка main публикует ZIP и SHA-256 в Releases с тегом build-N-attempt. PR не публикует релиз. Для проверки в Actions на 7 дней сохраняется переносимый Windows ZIP с SHA-256.

```powershell
node --test quiz_web/test/*.test.mjs
node quiz_web/tools/validate_quiz.mjs quiz_web/quizzes/blank/quiz.json
python -m unittest discover -s quiz_web/launcher -p test_build.py
# Только Windows x64:
python quiz_web/launcher/build.py
python quiz_web/launcher/test_lifecycle.py
python quiz_web/launcher/test_layout.py
```

Node 22+ x64 (рекомендуется 24), Python 3.12, .NET Framework C# compiler. Сборка использует встроенный Node, не требует npm install. Версия обновления берётся из GITHUB_RUN_NUMBER и GITHUB_RUN_ATTEMPT. Не меняйте адрес репозитория без согласованного перехода. CI сохраняет снимки настоящего WinForms-окна в нескольких размерах с моделированием размеров и шрифта при 125–150%. Проверки CI не доказывают работу конкретного ТВ. Не переносите приватные исходники, старые релизы и историю.

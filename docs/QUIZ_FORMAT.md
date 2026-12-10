# Формат игры

Редактор хранит черновик version:1: title, rounds[{id,title,prices,topics[{id,title,questions}]}]. Пустые ячейки — null. Подготовленная игра version:2 содержит rounds, topics, questions; стабильные идентификаторы, topicId, price, prompt, answerType choice/text/oral, answer, seconds, acceptedAnswers или options/correctOptionId. Медиа: questionImage, revealImage, video, questionVideo, revealVideo, audio (ключи — длительности в секундах), audioLabel. Источники можно указывать в sources. Не размещайте реальные частные наборы в Git.

Архив .quiz v2: ASCII LPQUIZ2 и LF, длина JSON-манифеста uint32 LE, UTF-8 JSON {format:"local-party-quiz",version:2,draft,files:[{src,size}]}, затем файлы последовательно и по 32 байта SHA-256 после каждого. Лимит 1 ГиБ включая манифест. Старый .quiz.gz v1 поддерживается для импорта. Оформление, фон, сессия и токены не входят в экспорт вопросов. Используйте интерфейс редактора вместо ручной сборки архива.

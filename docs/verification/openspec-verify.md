# OpenSpec verify: build-retail-simulator-mvp

Дата: 07.12.2026. Итоговая проверка по openspec-verify-change: spec-driven, repo-local. Фактические команды и ручные маршруты — [acceptance.md](acceptance.md).

## Completeness / Correctness / Coherence

Проверены 30 требований шести спецификаций и их сценарии по автоматическим тестам и ручным маршрутам. 102 теста проходят в чистой установке, typecheck/build успешны. Реализация сохраняет разделение domain/application/adapters/UI, целочисленные деньги, атомарные команды и независимый replay. Подключение localStorage только в main.tsx; таймер пачки в application, домен без I/O.

| Спецификация | Покрытие сценариев и реализация |
|---|---|
| retail-ledger (7) | game.ts/accounting.ts/validation.ts, game.test.ts: начальные данные, поставка/продажа, деньги/место, числа, изъятия, периоды и повреждённый снимок; A01/A04: детали истории и сверка |
| business-progression (4) | game.ts, progression.test.ts: точные пороги, отказ, оба перехода, запрет повторного расширения, три атомарные записи, независимая вторая точка; A02 |
| day-simulation (4) | game.ts/management.ts, management.test.ts и batch.test.ts: порядок, отказ/границы правила, отсутствие лишних событий, 101-е событие, эквивалентность, остановка/отказ записи, неверная длина; A01/A03 и batch.md |
| demand-adaptation (4) | management.ts/managementValidation.ts, management.test.ts: два дня накопления, рост, 25/75%, пределы, объяснение, независимый сброс; A03 и management.md |
| game-persistence (5) | saveFormat.ts/gameSession.ts/localStorageSaveStorage.ts, storage.test.ts: round-trip, quota/access, битый JSON/версия, null/пустая строка, границы 10000/2000000, атомарность, сброс; A05 и batch.test.ts |
| game-interface (6) | App/Progression/Records/Management/BatchSimulation, CSS Modules: сцена и вариант 2, поиск товаров, фильтры/страницы, независимая сверка, узкий экран/клавиатура/reduced-motion; game.test.ts T09, A01–A05, design-qa.md и снимки |

## Findings

CRITICAL: не обнаружено в проверенном объёме. WARNING: проверка доступности ограничена перечисленными в acceptance.md сценариями; нет отдельного screen reader/кроссбраузерного аудита. Ошибки реальной квоты проверяются подставным Storage. Это ограничения свидетельств, а не обещание полной WCAG-совместимости.

Дополнительных функций или зависимостей для закрытия MVP не требуется. Публикация исключена пользователем; исходники и репозиторий передаются локально. 07.12.2026 по подтверждению пользователя синхронизированы все шесть основных спецификаций (30 требований); Purpose и сценарии сохранены. Строгая валидация: 6/6. Все 26 задач завершены; изменение перенесено в openspec/changes/archive/2026-12-07-build-retail-simulator-mvp. Валидация OpenSpec проверяет документы, а не заменяет тесты приложения.

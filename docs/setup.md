# Окружение и OpenSpec

Проверено 07.12.2026 в `<project>`.

## Проверка окружения

- Node.js: 26.0.0; npm: 11.12.1.
- На старте каталог пуст; Git-репозитория, приложения, package.json и тестов нет.
- OpenSpec: 2.3.0, глобальный npm-пакет `@fission-ai/openspec`.
- CLI доступен как `/opt/homebrew/bin/openspec`.
- Установлен только запрошенный инструмент OpenSpec с его собственными транзитивными зависимостями. Пакеты приложения и дополнительные сторонние skills не устанавливались.

Использована официальная инструкция: [репозиторий OpenSpec](https://github.com/Fission-AI/OpenSpec), [настройка проекта](https://openspec.dev/docs/setup), [интеграции](https://openspec.dev/docs/supported-tools). npm — один из официальных способов установки; указанное документацией требование Node.js ≥22.20.0 выполнено.

Выполненные команды:

```sh
npm install -g @fission-ai/openspec@latest
OPENSPEC_TELEMETRY=0 openspec init --tools codex --scope project --profile core --language Russian --no-animation
```

Первая попытка установки в ограниченном окружении завершилась ENOTFOUND; повтор с разрешённым доступом к сети и глобальному npm-каталогу завершился успешно. Инициализация также выполнена с доступом к защищённому `.agents/skills`. Глобальные настройки других инструментов не менялись. Переменная OPENSPEC_TELEMETRY=0 отключала телеметрию в выполненных командах CLI, но не устанавливалась глобально.

## Проверка доступности skills

Созданы и прочитаны семь `SKILL.md` в `.agents/skills/`; метаданные name/description присутствуют. `.agents/skills/.openspec-target` содержит `codex`.

- `openspec`
- `openspec-propose`
- `openspec-explore`
- `openspec-update-change`
- `openspec-apply-change`
- `openspec-sync-specs`
- `openspec-archive-change`

Для планирования прочитан и использован [openspec-propose](../.agents/skills/openspec-propose/SKILL.md). Код приложения через apply не запускался. По документации Codex читает `.agents/skills/` напрямую; локальная интеграция не требует дополнительных ссылок или стороннего установщика skills.

Проверена доступность файлов агенту, но не обновление списка Skills в уже открытом UI Codex. Если новые skills не появились, официальный setup рекомендует перезапустить IDE. Для Codex CLI/IDE установщик указывает вызов `$openspec-propose`, для desktop — выбор openspec-propose в разделе Skills. Это вывод самого установщика, а не результат проверки UI.

## Проверка спецификации

Изменение: `build-retail-simulator-mvp`, схема `spec-driven`.

```sh
OPENSPEC_TELEMETRY=0 openspec validate build-retail-simulator-mvp --strict
OPENSPEC_TELEMETRY=0 openspec doctor --json
OPENSPEC_TELEMETRY=0 openspec status --change build-retail-simulator-mvp
```

Результат: строгая валидация успешна; doctor сообщает `healthy: true`; четыре группы артефактов подготовлены. Шесть функциональных спецификаций содержат 29 требований и 50 сценариев. Все 26 задач приложения остаются незавершёнными. Локальные ссылки в документах проверены, отсутствующих целей не обнаружено.

Статус CLI `isComplete` здесь относится к наличию документов. Приложение не реализовано, бизнес-тесты и сборка не запускались. Требуется обсуждение и согласование пользователем, как прямо предусмотрено его запросом.

## Документы для обсуждения

- [Правила проекта](../AGENTS.md)
- [Анализ исходного задания и матрица соответствия](requirements.md)
- [Предложение MVP](../openspec/changes/archive/2026-12-07-build-retail-simulator-mvp/proposal.md)
- [Архитектура и игровые правила](../openspec/changes/archive/2026-12-07-build-retail-simulator-mvp/design.md)
- [Задачи реализации](../openspec/changes/archive/2026-12-07-build-retail-simulator-mvp/tasks.md)
- [План тестирования и ручной приёмки](testing-plan.md)

История этого чата пока остаётся в самом инструменте. Этот файл — протокол настройки, не замена требуемому экспорту сообщений и ответов AI. Подготовка фактической истории к сдаче включена в tasks.md.

## Подключение skills к рабочему процессу

Обновлено 07.12.2026 по разрешению пользователя установить предложенные skills и задействовать дизайн. Исходный протокол выше описывает первую установку; после этого расширения локальных OpenSpec skills стало **8**.

Установлен `openspec-verify-change` из уже установленного официального OpenSpec 2.3.0. Существующие apply, explore, update и archive сохранены. План обновления показывал ровно одно добавление: `.agents/skills/openspec-verify-change/SKILL.md`.

Выполнено:

```sh
OPENSPEC_TELEMETRY=0 openspec config set workflows '["propose","explore","apply","update","sync","archive","verify"]'
OPENSPEC_TELEMETRY=0 openspec config set profile custom
OPENSPEC_TELEMETRY=0 openspec update --dry-run --json
OPENSPEC_TELEMETRY=0 openspec update
```

Профиль CLI **глобальный**: он влияет на будущие init/update в других проектах, но файлы других проектов в этой сессии не обновлялись. В текущем проекте skills остаются в `.agents/skills/`. Новые skills должны подхватиться на следующем ходе; наличие пункта в меню UI отдельно не проверялось.

Product Design уже установлен как плагин Codex. Для проекта выбраны `product-design:index`, `product-design:ideate` и `product-design:audit`; повторно скачивать или копировать их в репозиторий не нужно. Они используют связанные инструкции/ресурсы плагина. Проверены доступность index/ideate/audit, правила плагина и контекст через user-context preflight; сохранённого глобального контекста дизайна нет. Источник контекста этого проекта — текущие спецификации, а не глобальная память плагина.

### Порядок использования

| Этап | Skill и результат |
|---|---|
| Уточнение решения при необходимости | openspec-explore: разобрать вопрос без изменения кода |
| Изменение требований/архитектуры | openspec-update-change: согласованные proposal/design/specs/tasks |
| Визуальное направление | Product Design index → контекст → ideate: три визуальных варианта по текущему заданию, затем выбор пользователя |
| Реализация после разрешения | openspec-apply-change: задачи, код и проверки; дизайн реализуется в выбранном стеке |
| Проверка интерфейса | product-design:audit: реальный путь игрока, скриншоты и замечания; не выдавать макеты за работающий UI |
| Проверка соответствия | openspec-verify-change плюс Vitest/typecheck/build и матрица R01–R18 |
| Завершение | openspec-archive-change после выполнения задач и проверок |

Подготовка контекста дизайна опирается на «торговую улицу», цикл закупка → день → результат → развитие, русский интерфейс, экраны 360/1280 px и вторичную роль таблиц. Концепции не добавляют новые игровые функции. Skills не разрешают устанавливать дополнительные зависимости, менять архитектуру или публиковать проект без соответствующего запроса.

На данном этапе выполнено подключение и настройка использования skills. Дизайн-варианты ещё не генерировались; UI-аудит и проверка реализации не запускались, поскольку приложения пока нет. Изменены правила AGENTS.md, operation guidance OpenSpec и формулировки задач 1.1, 6.1, 6.4, 7.1. Код приложения и зависимости не созданы.

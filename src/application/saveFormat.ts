import { failure, initialManagement, success, type GameState, type Result } from '../domain/model';
import { validateGame } from '../domain/validation';
export const MAX_SAVE_LENGTH = 2_000_000;
export function serialize(game: GameState): Result<string> {
  try {
    const error = validateGame(game);
    if (error) return failure(error);
    const text = JSON.stringify({ schemaVersion: 1, game });
    if (text.length > MAX_SAVE_LENGTH) return failure('Сохранение превышает лимит 2 000 000 символов UTF-16. Действие не выполнено, история не удалена.');
    return success(text);
  } catch { return failure('Не удалось подготовить сохранение.'); }
}
export function deserialize(text: string): Result<GameState> {
  if (text.length > MAX_SAVE_LENGTH) return failure('Сохранение превышает допустимый размер.');
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== 'object' || data === null || !('schemaVersion' in data)) return failure('Некорректный формат сохранения.');
    if (data.schemaVersion !== 1) return failure('Версия сохранения не поддерживается. Исходные данные не изменены.');
    if (!('game' in data)) return failure('В сохранении отсутствует игра.');
    // Compatibility with the two intermediate prototypes: no management fields existed.
    // Add only new defaults; never reconstruct or change financial history.
    const legacy = data.game as Record<string, unknown> | null;
    if (legacy && typeof legacy === 'object' && Array.isArray(legacy.stores) && legacy.stores.length > 0 &&
      !('automationEvents' in legacy) && !('nextEventId' in legacy) &&
      Number.isSafeInteger(legacy.nextDay) && Number(legacy.nextDay) > 0 &&
      legacy.stores.every(s => s && typeof s === 'object' && !('rules' in s) && !('demand' in s))) {
      legacy.stores = legacy.stores.map(s => ({ ...s, ...initialManagement(Number(legacy.nextDay)) }));
      legacy.automationEvents = []; legacy.nextEventId = 1;
    }
    const error = validateGame(data.game);
    return error ? failure(error) : success(data.game as GameState);
  } catch { return failure('Сохранение повреждено: не удалось прочитать JSON. Исходные данные не изменены.'); }
}

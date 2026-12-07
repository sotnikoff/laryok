import { newGame, runDay } from '../domain/game';
import { isPositive, type GameState, type Result } from '../domain/model';
import type { SaveStorage, StorageError } from './ports/saveStorage';
import { deserialize, serialize } from './saveFormat';
export interface BatchProgress { total: number; completed: number; startDay: number; status: 'running' | 'completed' | 'stopped' | 'failed'; stopRequested: boolean }
export interface SessionSnapshot { batch: BatchProgress | null; game: GameState | null; busy: boolean; error: string | null; message: string; saveLength: number }
const storageMessage = (error: StorageError) => error.code === 'quota-exceeded'
  ? 'Не хватает места в хранилище браузера. Действие не выполнено. Освободите место и повторите.'
  : error.code === 'unavailable' ? 'Браузер запретил доступ к сохранению. Разрешите локальное хранилище и повторите.'
  : 'Не удалось прочитать или записать сохранение. Действие не выполнено; можно повторить.';
export function createGameSession(storage: SaveStorage, yieldToBrowser: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 0))) {
  let stopRequested = false;
  let snapshot: SessionSnapshot = { batch: null, game: null, busy: false, error: null, message: '', saveLength: 0 };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<SessionSnapshot>) => { snapshot = { ...snapshot, ...patch }; listeners.forEach(fn => fn()); };
  async function commit(game: GameState, message: string) {
    const encoded = serialize(game);
    if (!encoded.ok) { publish({ error: encoded.error }); return false; }
    const written = await storage.write(encoded.value);
    if (!written.ok) { publish({ error: storageMessage(written.error) }); return false; }
    publish({ game, error: null, message, saveLength: encoded.value.length }); return true;
  }
  async function locked(action: () => Promise<boolean>) {
    if (snapshot.busy) return false;
    publish({ busy: true, error: null, message: '', batch: null });
    try { return await action(); }
    catch { publish({ error: 'Неожиданная ошибка сохранения. Действие не выполнено; повторите попытку.' }); return false; }
    finally { publish({ busy: false }); }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    initialize: () => {
      if (snapshot.game) return Promise.resolve(true);
      return locked(async () => {
        const result = await storage.read();
        if (!result.ok) { publish({ error: storageMessage(result.error) }); return false; }
        if (result.value === null) return commit(newGame(), 'Новая игра сохранена. Закажите первую партию.');
        const decoded = deserialize(result.value);
        if (!decoded.ok) { publish({ error: decoded.error }); return false; }
        publish({ game: decoded.value, message: 'Прогресс восстановлен.', saveLength: result.value.length }); return true;
      });
    },
    execute: (command: (game: GameState) => Result<GameState>, message: string) => locked(async () => {
      if (!snapshot.game) { publish({ error: 'Сначала загрузите игру или подтвердите сброс.' }); return false; }
      const result = command(snapshot.game);
      if (!result.ok) { publish({ error: result.error }); return false; }
      return commit(result.value, message);
    }),
    runBatch: (total: number) => locked(async () => {
      if (!snapshot.game) { publish({ error: 'Сначала загрузите игру или подтвердите сброс.' }); return false; }
      if (!isPositive(total) || total > 30) { publish({ error: 'Укажите целое число дней от 1 до 30.' }); return false; }
      stopRequested = false;
      const startDay = snapshot.game.nextDay;
      let completed = 0;
      const finish = (status: 'completed' | 'stopped' | 'failed', error: string | null = null) => {
        const summary = `Сохранено дней: ${completed} из ${total}. Следующий игровой день: ${snapshot.game!.nextDay}.`;
        publish({ batch: { total, completed, startDay, status, stopRequested },
          message: `${status === 'completed' ? 'Пачка завершена.' : status === 'stopped' ? 'Остановлено по вашему запросу.' : 'Симуляция прервана.'} ${summary}`,
          error: error ? `${summary} ${error}` : null });
        return status === 'completed';
      };
      publish({ batch: { total, completed, startDay, status: 'running', stopRequested: false } });
      try {
        // Yield before every day, including the first: controls render and Stop can run.
        while (completed < total) {
          await yieldToBrowser();
          if (stopRequested) return finish('stopped');
          const result = runDay(snapshot.game!);
          if (!result.ok) return finish('failed', result.error);
          if (!await commit(result.value, `День ${result.value.nextDay - 1} сохранён.`)) return finish('failed', snapshot.error);
          completed++;
          publish({ batch: { total, completed, startDay, status: 'running', stopRequested } });
        }
        return finish('completed');
      } catch {
        return finish('failed', 'Не удалось завершить следующий день. Последнее подтверждённое состояние сохранено; можно повторить запуск.');
      }
    }),
    stopBatch: () => {
      if (snapshot.batch?.status !== 'running' || stopRequested) return false;
      stopRequested = true;
      publish({ batch: { ...snapshot.batch, stopRequested: true }, message: 'Остановка запрошена. Текущий день будет сохранён, следующий не начнётся.' });
      return true;
    },
    reset: (confirmed: boolean) => confirmed ? locked(() => commit(newGame(), 'Новая игра сохранена.')) : Promise.resolve(false),
  };
}
export type GameSession = ReturnType<typeof createGameSession>;

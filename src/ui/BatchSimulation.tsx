import { useState, type FormEvent } from 'react';
import type { GameSession, SessionSnapshot } from '../application/gameSession';
import s from './App.module.css';
export function BatchSimulation({ session, state }: { session: GameSession; state: SessionSnapshot }) {
  const [days, setDays] = useState('7');
  const batch = state.batch, running = batch?.status === 'running';
  function submit(event: FormEvent) { event.preventDefault(); void session.runBatch(Number(days)); }
  return <section className={s.batch} aria-label="Несколько торговых дней">
    <div><h2>Несколько дней вперёд</h2><p>Все магазины работают по тем же правилам. Каждый завершённый день сохраняется отдельно.</p></div>
    <form onSubmit={submit} className={s.batchForm}><label>Количество дней<input type="number" min="1" max="30" step="1" required value={days} disabled={state.busy} onChange={e => setDays(e.target.value)} /></label><button type="submit" disabled={state.busy}>Запустить дни</button></form>
    {batch && <div className={s.batchProgress} role="status" aria-live="polite"><label htmlFor="batch-progress">{running ? 'Симуляция идёт' : batch.status === 'completed' ? 'Пачка завершена' : batch.status === 'stopped' ? 'Остановлено по запросу' : 'Пачка прервана'}: сохранено {batch.completed} из {batch.total} дней</label><progress id="batch-progress" max={batch.total} value={batch.completed} /><p>Начало: день {batch.startDay}. {batch.completed > 0 ? `Последний сохранённый: день ${batch.startDay + batch.completed - 1}.` : 'В этой пачке ещё нет сохранённых дней.'}</p>{running && <><button type="button" disabled={batch.stopRequested} onClick={() => session.stopBatch()}>{batch.stopRequested ? 'Остановка запрошена…' : 'Остановить после текущего дня'}</button><p>Остановка не отменяет завершённые дни. Пока идёт пачка, изменения игры заблокированы.</p></>}</div>}
    <small>От 1 до 30 дней. Запас может закончиться — проверьте товары и автозаказы. После остановки или ошибки новый запуск начнётся с первого ещё не завершённого дня.</small>
  </section>;
}

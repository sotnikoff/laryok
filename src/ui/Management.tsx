import { useRef, useState, type FormEvent } from 'react';
import type { GameSession } from '../application/gameSession';
import { catalog, type AutoRule, type GameState, type ProductId, type Store } from '../domain/model';
import { resetDemand, setRule } from '../domain/management';
import s from './App.module.css';

const reasons = { increase: 'Обслужено ≥75% запросов: рост на 1.', decrease: 'Обслужено ≤25% запросов: снижение на 1.', stable: 'Обслужено между 25% и 75%: без изменения.', maximum: 'Обслужено ≥75%, но достигнут максимум 8.', minimum: 'Обслужено ≤25%, но достигнут минимум 1.' };
function RuleForm({ store, productId, session, busy, locked }: { store: Store; productId: ProductId; session: GameSession; busy: boolean; locked: boolean }) {
  const rule = store.rules[productId];
  const [enabled, setEnabled] = useState(rule.enabled), [threshold, setThreshold] = useState(String(rule.threshold)), [target, setTarget] = useState(String(rule.target));
  const [error, setError] = useState(''), [saved, setSaved] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setSaved(false);
    const next: AutoRule = { enabled, threshold: Number(threshold), target: Number(target) };
    const ok = await session.execute(g => setRule(g, store.id, productId, next), 'Правило автозаказа сохранено. Оно применяется со следующего торгового дня.');
    if (!ok) setError(session.getSnapshot().error ?? 'Не удалось сохранить правило.'); else setSaved(true);
  }
  return <form className={s.managementCard} onSubmit={submit} aria-label={`Автозаказ: ${catalog.find(p => p.id === productId)!.name}`}><h3>{catalog.find(p => p.id === productId)!.name}</h3><p>На складе: {store.inventory[productId]} шт.</p><fieldset disabled={busy || locked}>
    <label className={s.checkLabel}><input type="checkbox" checked={enabled} onChange={e => { setEnabled(e.target.checked); setSaved(false); }} /> Включить автозаказ</label>
    <label>Порог, шт.<input type="number" min="0" max={store.capacity - 1} step="1" required value={threshold} onChange={e => { setThreshold(e.target.value); setSaved(false); }} /></label>
    <label>Целевой запас, шт.<input type="number" min="1" max={store.capacity} step="1" required value={target} onChange={e => { setTarget(e.target.value); setSaved(false); }} /></label>
    <button type="submit">Сохранить правило</button></fieldset><p className={s.muted}>Сохранено: {rule.enabled ? `при остатке ≤${rule.threshold} пополнить до ${rule.target}` : 'выключено'}. Заказ оплачивается из кассы этой точки.</p>{error && <p role="alert" className={s.error}>{error}</p>}{saved && <p role="status">Правило сохранено.</p>}</form>;
}
export function Management({ game, store, panel, session, busy, error }: { game: GameState; store: Store; panel: 'automation' | 'demand'; session: GameSession; busy: boolean; error: string | null }) {
  const reset = useRef<HTMLDialogElement>(null);
  if (panel === 'automation') {
    const events = game.automationEvents.filter(e => e.storeId === store.id).slice().reverse();
    return <><h2>Автозаказ · {store.name}</h2><p>В начале дня, до покупателей: магазины по ID, затем вода → хлеб → фрукты. Каждое правило пробует один раз заказать всю партию. При нехватке денег или места — отказ без частичной поставки; продажи продолжаются.</p>{game.stage === 'kiosk' && <p className={s.notice}>Автозаказы доступны после превращения ларька в магазин.</p>}<div className={s.managementGrid}>{catalog.map(p => <RuleForm key={`${store.id}-${p.id}`} store={store} productId={p.id} session={session} busy={busy} locked={game.stage === 'kiosk'} />)}</div>
      <h3>Срабатывания и отказы · {store.name}</h3><p className={s.muted}>Хранятся последние 100 событий всей сети; здесь показаны события выбранной точки. Полная история покупок не обрезается.{game.nextEventId > 101 && ` Ранних событий скрыто: ${game.nextEventId - 101}.`}</p>
      {!events.length && <p>Пока нет срабатываний. Сохраните правило и запустите торговый день. Остаток выше порога не создаёт событие.</p>}
      <ol className={s.eventList}>{events.map(e => <li key={e.id}><strong>День {e.day} · {catalog.find(p => p.id === e.productId)!.name} · {e.requestedQuantity} шт.</strong><p>{e.status === 'success' ? `Поставка принята. Покупка #${e.operationId} в полном журнале, источник «Автозаказ».` : `Заказ отклонён. ${e.reason}`}</p></li>)}</ol></>;
  }
  return <><h2>Спрос · {store.name}</h2><p>Число покупателей на следующий день меняется по обслуживанию за последние три дня: ≥75% — +1, ≤25% — −1, иначе без изменения. Диапазон 1–8. Это игровое правило: пустые полки постепенно снижают поток.</p><div className={s.managementGrid}>{catalog.map(p => {
    const demand = store.demand[p.id], a = demand.window.reduce((n,w) => n+w.requested,0), sold = demand.window.reduce((n,w) => n+w.sold,0), last = demand.lastAdjustment;
    return <article className={s.managementCard} key={p.id}><h3>{p.name}</h3><p className={s.demandNumber}>{demand.current} <small>покупателей / день</small></p><p>Базовый спрос: {p.baseDemand}. Начало наблюдений: день {demand.resetDay}.</p><ul>{demand.window.map(w => <li key={w.day}>День {w.day}: запросов {w.requested}, продано {w.sold}</li>)}</ul><p>Запросы A: <b>{a}</b> · Продажи S: <b>{sold}</b>{a > 0 && ` · Обслужено ${Math.round(100*sold/a)}%`}</p>{last ? <><p><strong>{last.before} → {last.after}</strong> · Расчёт после дня {last.day}, действует с дня {last.day + 1}.</p><p>{reasons[last.reason]}</p></> : <p>Накоплено {demand.window.length} из 3 дней. Для первого расчёта осталось {3-demand.window.length}.</p>}</article>;
  })}</div><p>Сброс вернёт спрос 4/3/2 только в выбранном магазине и начнёт новое окно. Деньги, товары, история, этап и автозаказы сохранятся.</p><button disabled={busy} onClick={() => reset.current?.showModal()}>Сбросить адаптацию</button>
    <dialog ref={reset} className={s.dialog} aria-labelledby="demand-reset-title"><h2 id="demand-reset-title">Сбросить спрос · {store.name}?</h2><p>Будут очищены только наблюдения и объяснения спроса этой точки. Новое изменение возможно после трёх новых дней.</p><div className={s.formActions}><button autoFocus disabled={busy} onClick={() => reset.current?.close()}>Отмена</button><button disabled={busy} onClick={async () => { if (await session.execute(g => resetDemand(g, store.id), `Спрос ${store.name} сброшен к 4/3/2. История и автозаказы сохранены.`)) reset.current?.close(); }}>Подтвердить сброс спроса</button></div>{error && <p role="alert" className={s.error}>{error}</p>}</dialog></>;
}

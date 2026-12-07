import { useRef } from 'react';
import type { GameSession } from '../application/gameSession';
import type { GameState } from '../domain/model';
import { expand, expansionStatus } from '../domain/game';
import { summarize } from '../domain/accounting';
import { money } from './format';
import s from './App.module.css';

export function Progression({ game, session, busy, error }: { game: GameState; session: GameSession; busy: boolean; error: string | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const status = expansionStatus(game), next = status.next;
  return <section className={s.progress} aria-label="Развитие бизнеса">
    <ol>{(['kiosk', 'shop', 'network'] as const).map((stage, i) => <li key={stage} aria-current={game.stage === stage ? 'step' : undefined}>{['Ларёк', 'Магазин', 'Сеть'][i]}</li>)}</ol>
    {next ? <>
      <div className={s.goal}>
        <span>{next.stage === 'shop' ? 'До магазина' : 'До сети'}: выручка первой точки <b>{money(status.revenue)} / {money(next.revenue)}</b></span>
        <progress max={next.revenue} value={Math.min(next.revenue, status.revenue)} aria-label="Выручка до расширения" />
        <span>Касса первой точки: <b>{money(status.cash)} / {money(next.cash)}</b></span>
        <small>{status.ready ? 'Все условия выполнены' : `Не хватает: ${status.revenue < next.revenue ? `${money(next.revenue - status.revenue)} выручки` : ''}${status.revenue < next.revenue && status.cash < next.cash ? ' и ' : ''}${status.cash < next.cash ? `${money(next.cash - status.cash)} в кассе` : ''}`}</small>
      </div>
      <div className={s.nextStage}><button disabled={busy || !status.ready} onClick={() => dialog.current?.showModal()}>{next.stage === 'shop' ? 'Открыть магазин' : 'Открыть сеть'}</button><small>{next.stage === 'shop' ? '300 ₽ · вместимость 300 единиц' : '600 ₽ открытие + 300 ₽ во вторую кассу'}</small><small>{next.stage === 'shop' ? 'Откроются автозаказы товаров' : 'Два магазина с отдельными складами и кассами'}</small></div>
      <dialog ref={dialog} className={s.dialog} aria-labelledby="expansion-title"><h2 id="expansion-title">{next.stage === 'shop' ? 'Превратить ларёк в магазин?' : 'Открыть второй магазин?'}</h2>
        <p>Из кассы первой точки: <strong>{money(next.cost + next.transfer)}</strong>.</p>
        <p>{next.stage === 'shop' ? 'Расход на расширение — 300 ₽. Вместимость увеличится со 100 до 300 единиц. Товары и история сохранятся.' : 'Расход на открытие — 600 ₽. Ещё 300 ₽ перейдут в отдельную кассу магазина 2: это внутренний перевод, а не расход. Новая точка начнёт с пустым складом.'}</p>
        <p>Первая касса после действия: <strong>{money(status.cash - next.cost - next.transfer)}</strong>.</p>
        <div className={s.formActions}><button autoFocus onClick={() => dialog.current?.close()} disabled={busy}>Пока не расширяться</button><button className={s.primary} disabled={busy} onClick={async () => { const ok = await session.execute(expand, next.stage === 'shop' ? 'Магазин открыт. Теперь на складе 300 мест.' : 'Сеть открыта: второй магазин получил 300 ₽. Выберите его и закажите первую партию.'); if (ok) dialog.current?.close(); }}>Подтвердить расширение</button></div>
        {error && <p role="alert" className={s.error}>{error}</p>}
      </dialog>
    </> : <div className={s.networkTotals}><strong>Ваша сеть: 2 магазина</strong><span>Общая касса {money(summarize(game.operations).closingCash)} · Вместимость по 300 единиц</span><small>Выберите здание или карточку магазина. День проходит во всех точках.</small></div>}
  </section>;
}

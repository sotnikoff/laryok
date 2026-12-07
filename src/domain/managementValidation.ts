import { catalog, isNatural, isPositive, type GameState, type AutoRule } from './model';
import { adjustment, validRule } from './management';
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export function validateManagement(game: GameState): string | null {
  const sales = new Map<string, number>();
  for (const op of game.operations) if (op.type === 'sale') {
    const key = `${op.storeId}/${op.lines[0].productId}/${op.day}`;
    sales.set(key, (sales.get(key) ?? 0) + 1);
  }
  for (const store of game.stores) {
    const opened = store.id === 'store-1' ? 1 : game.operations.find(o => o.type === 'transfer-in' && o.storeId === store.id)!.day;
    if (!object(store.rules) || Object.keys(store.rules).length !== 3 || !object(store.demand) || Object.keys(store.demand).length !== 3) return 'Отсутствуют правила или спрос магазина.';
    for (const product of catalog) {
      const rule = store.rules[product.id], demand = store.demand[product.id];
      if (!object(rule) || !validRule(rule as unknown as AutoRule, store.capacity) || (game.stage === 'kiosk' && rule.enabled)) return 'Некорректное правило автозаказа.';
      if (!object(demand) || !isPositive(demand.current) || demand.current > 8 || !isPositive(demand.resetDay) || demand.resetDay < opened || demand.resetDay > game.nextDay || !Array.isArray(demand.window) || demand.window.length !== Math.min(3, game.nextDay - demand.resetDay)) return 'Некорректные параметры спроса.';
      for (let i = 0; i < demand.window.length; i++) {
        const row = demand.window[i];
        if (!object(row) || row.day !== game.nextDay - demand.window.length + i || !isPositive(row.requested) || row.requested > 8 || !isNatural(row.sold) || row.sold > row.requested || row.sold !== (sales.get(`${store.id}/${product.id}/${row.day}`) ?? 0)) return 'Окно спроса не соответствует дням или продажам.';
      }
      if (demand.window.length < 3) {
        if (demand.current !== product.baseDemand || demand.lastAdjustment !== null || demand.window.some(w => w.requested !== product.baseDemand)) return 'Спрос изменён до накопления трёх дней.';
      } else {
        const expected = adjustment(demand.window.at(-1)!.requested, demand.window);
        if (!object(demand.lastAdjustment) || demand.current !== expected.after || Object.entries(expected).some(([key, value]) => (demand.lastAdjustment as unknown as Record<string, unknown>)[key] !== value)) return 'Объяснение спроса не соответствует наблюдениям.';
      }
    }
  }
  if (!isPositive(game.nextEventId) || !Array.isArray(game.automationEvents) || game.automationEvents.length !== Math.min(100, game.nextEventId - 1)) return 'Некорректный счётчик или список событий.';
  const operations = new Map(game.operations.map(o => [o.id, o]));
  const keys = new Set<string>(); let previousDay = 0;
  for (let i = 0; i < game.automationEvents.length; i++) {
    const e = game.automationEvents[i];
    if (!object(e) || e.id !== game.nextEventId - game.automationEvents.length + i || !isPositive(e.day) || e.day >= game.nextDay || e.day < previousDay || !game.stores.some(s => s.id === e.storeId) || !catalog.some(p => p.id === e.productId) || !isPositive(e.requestedQuantity) || e.requestedQuantity > 300) return 'Некорректное событие автозаказа.';
    const shop = game.operations.find(o => o.type === 'expansion' && (e.storeId === 'store-1' ? o.stageAfter === 'shop' : o.stageAfter === 'network'));
    if (!shop || shop.day > e.day) return 'Автозаказ до открытия магазина.';
    const key = `${e.day}/${e.storeId}/${e.productId}`;
    if (keys.has(key)) return 'Повторный автозаказ в тот же день.';
    keys.add(key); previousDay = e.day;
    if (e.status === 'success') {
      const op = operations.get(e.operationId!);
      if (e.reason !== null || !op || op.type !== 'purchase' || op.source !== 'automation' || op.day !== e.day || op.storeId !== e.storeId || op.lines[0].productId !== e.productId || op.lines[0].quantity !== e.requestedQuantity) return 'Событие не совпадает с автоматической покупкой.';
    } else if (e.status !== 'rejected' || typeof e.reason !== 'string' || !e.reason.trim() || e.operationId !== null) return 'У отказа автозаказа нет корректной причины.';
  }
  return null;
}

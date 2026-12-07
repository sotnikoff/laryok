import { catalog, failure, initialManagement, isNatural, isPositive, MAX_OPERATIONS, success, type Adjustment, type AutoRule, type Demand, type GameState, type Observation, type ProductId, type Result } from './model';

export function validRule(rule: AutoRule, capacity: number): boolean {
  return typeof rule.enabled === 'boolean' && isNatural(rule.threshold) && isPositive(rule.target) && rule.threshold < rule.target && rule.target <= capacity;
}
export function setRule(game: GameState, storeId: string, productId: ProductId, rule: AutoRule): Result<GameState> {
  const store = game.stores.find(s => s.id === storeId);
  if (!store || !catalog.some(p => p.id === productId)) return failure('Неизвестный магазин или товар.');
  if (game.stage === 'kiosk') return failure('Автозаказ станет доступен после открытия магазина.');
  if (!validRule(rule, store.capacity)) return failure('Укажите целые значения: 0 ≤ порог < цель ≤ вместимость магазина.');
  return success({ ...game, stores: game.stores.map(s => s.id === storeId ? { ...s, rules: { ...s.rules, [productId]: { ...rule } } } : s) });
}
export function adjustment(before: number, window: Observation[]): Adjustment {
  const requested = window.reduce((sum, row) => sum + row.requested, 0), sold = window.reduce((sum, row) => sum + row.sold, 0);
  const direction = 4 * sold >= 3 * requested ? 1 : 4 * sold <= requested ? -1 : 0;
  const after = Math.max(1, Math.min(8, before + direction));
  return { day: window.at(-1)!.day, requested, sold, before, after,
    reason: direction > 0 ? (before === 8 ? 'maximum' : 'increase') : direction < 0 ? (before === 1 ? 'minimum' : 'decrease') : 'stable' };
}
export function advanceDemand(demand: Demand, observation: Observation): Demand {
  const window = [...demand.window, observation].slice(-3);
  const lastAdjustment = window.length === 3 ? adjustment(demand.current, window) : null;
  return { ...demand, window, current: lastAdjustment?.after ?? demand.current, lastAdjustment };
}
export function resetDemand(game: GameState, storeId: string): Result<GameState> {
  if (!game.stores.some(s => s.id === storeId)) return failure('Неизвестный магазин.');
  return success({ ...game, stores: game.stores.map(s => s.id === storeId ? { ...s, demand: initialManagement(game.nextDay).demand } : s) });
}
// Purchase is passed in to keep orchestration independent of the trade implementation.
type Purchase = (game: GameState, storeId: string, productId: string, quantity: number, source: 'automation') => Result<GameState>;
export function runAutomation(game: GameState, purchase: Purchase): Result<GameState> {
  if (game.stage === 'kiosk') return success(game);
  let candidate = game;
  for (const original of [...game.stores].sort((a,b) => a.id.localeCompare(b.id))) for (const product of catalog) {
    const store = candidate.stores.find(s => s.id === original.id)!, rule = store.rules[product.id], stock = store.inventory[product.id];
    if (!rule.enabled || stock > rule.threshold) continue;
    if (!Number.isSafeInteger(candidate.nextEventId + 1)) return failure('Достигнут предел счётчика событий.');
    const requestedQuantity = rule.target - stock;
    const cost = requestedQuantity * product.purchasePrice, free = store.capacity - Object.values(store.inventory).reduce((a,b) => a+b,0);
    // Business refusal is an event; an operation limit must reject the entire day.
    let reason: string | null = cost > store.cash ? `Недостаточно денег: нужно ${cost / 100} ₽, в кассе ${store.cash / 100} ₽.` : requestedQuantity > free ? `Недостаточно места: нужно ${requestedQuantity}, свободно ${free}.` : null;
    let operationId: number | null = null;
    if (!reason) {
      if (candidate.operations.length >= MAX_OPERATIONS) return failure('Достигнут лимит 10 000 операций. День не выполнен.');
      const bought = purchase(candidate, store.id, product.id, requestedQuantity, 'automation');
      if (!bought.ok) return bought;
      operationId = candidate.nextOperationId; candidate = bought.value;
    }
    candidate = { ...candidate, nextEventId: candidate.nextEventId + 1, automationEvents: [...candidate.automationEvents, {
      id: candidate.nextEventId, day: game.nextDay, storeId: store.id, productId: product.id, requestedQuantity,
      status: reason ? 'rejected' as const : 'success' as const, reason, operationId,
    }].slice(-100) };
  }
  return success(candidate);
}

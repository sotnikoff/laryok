import { catalog, initialManagement, emptyInventory, failure, isPositive, MAX_OPERATIONS, success, type DayReport, type GameState, type Operation, type Result } from './model';
import { advanceDemand, runAutomation } from './management';
import { summarize, withdrawalLimit } from './accounting';
export function newGame(): GameState {
  return { nextDay: 1, nextOperationId: 2, nextEventId: 1, automationEvents: [], stage: 'kiosk', catalog,
    stores: [{ ...initialManagement(1), id: 'store-1', name: 'Ларёк', capacity: 100, cash: 100000, inventory: emptyInventory() }],
    operations: [{ id: 1, day: 1, type: 'capital', storeId: 'store-1', source: 'system', lines: [], cashDelta: 100000, cashBefore: 0, cashAfter: 100000 }], lastDayReport: null };
}
function append(game: GameState, op: Operation): Result<GameState> {
  if (game.operations.length >= MAX_OPERATIONS) return failure('Достигнут лимит 10 000 операций. История сохранена; для продолжения нужна новая игра.');
  if (!Number.isSafeInteger(op.cashAfter) || op.cashAfter < 0 || !Number.isSafeInteger(op.id + 1)) return failure('Расчёт выходит за безопасный целочисленный диапазон.');
  const store = game.stores.find(s => s.id === op.storeId);
  if (!store) return failure('Неизвестный магазин.');
  const inventory = { ...store.inventory };
  for (const line of op.lines) inventory[line.productId] = line.stockAfter;
  return success({ ...game, nextOperationId: op.id + 1, stores: game.stores.map(s => s.id === store.id ? { ...store, cash: op.cashAfter, inventory } : s), operations: [...game.operations, op] });
}
function trade(game: GameState, storeId: string, productId: string, quantity: number, sale: boolean, source: 'manual' | 'automation' = 'manual'): Result<GameState> {
  const store = game.stores.find(s => s.id === storeId), product = catalog.find(p => p.id === productId);
  if (!store || !product) return failure('Неизвестный магазин или товар.');
  if (!isPositive(quantity)) return failure('Количество должно быть положительным целым числом.');
  const price = sale ? product.salePrice : product.purchasePrice, amount = quantity * price;
  if (!Number.isSafeInteger(amount)) return failure('Сумма превышает безопасный целочисленный диапазон.');
  const before = store.inventory[product.id], stockDelta = sale ? -quantity : quantity;
  if (sale && before < quantity) return failure('Товар закончился: покупатель ушёл без покупки.');
  if (!sale && amount > store.cash) return failure(`Недостаточно денег: нужно ${amount / 100} ₽, в кассе ${store.cash / 100} ₽. Партия не заказана.`);
  const free = store.capacity - Object.values(store.inventory).reduce((a, b) => a + b, 0);
  if (!sale && quantity > free) return failure(`Недостаточно места: свободно ${free}, требуется ${quantity}. Партия не заказана.`);
  const cashDelta = sale ? amount : -amount;
  return append(game, { id: game.nextOperationId, day: game.nextDay, storeId, type: sale ? 'sale' : 'purchase', source: sale ? 'customer' : source, cashBefore: store.cash, cashDelta, cashAfter: store.cash + cashDelta,
    lines: [{ productId: product.id, quantity, unitPrice: price, amount, stockDelta, stockBefore: before, stockAfter: before + stockDelta }] });
}
export const purchase = (g: GameState, storeId: string, productId: string, quantity: number, source: 'manual' | 'automation' = 'manual') => trade(g, storeId, productId, quantity, false, source);
export const sell = (g: GameState, storeId: string, productId: string) => trade(g, storeId, productId, 1, true);
export function withdraw(game: GameState, amount: number, storeId = 'store-1'): Result<GameState> {
  if (!isPositive(amount)) return failure('Сумма должна быть положительным целым числом копеек.');
  const store = game.stores.find(s => s.id === storeId);
  if (!store) return failure('Неизвестный магазин.');
  const limit = withdrawalLimit(game, storeId);
  if (amount > limit) return failure(`Можно забрать не больше ${limit / 100} ₽ заработанных денег. Стартовый капитал не входит в заработок.`);
  return append(game, { id: game.nextOperationId, day: game.nextDay, storeId: store.id, type: 'withdrawal', source: 'manual', lines: [], cashBefore: store.cash, cashDelta: -amount, cashAfter: store.cash - amount });
}
export function expansionStatus(game: GameState) {
  const revenue = summarize(game.operations, 1, Number.MAX_SAFE_INTEGER, 'store-1').revenue;
  const next = game.stage === 'kiosk' ? { stage: 'shop' as const, revenue: 60000, cash: 30000, cost: 30000, transfer: 0 }
    : game.stage === 'shop' ? { stage: 'network' as const, revenue: 180000, cash: 90000, cost: 60000, transfer: 30000 } : null;
  return { next, revenue, cash: game.stores[0].cash, ready: next !== null && revenue >= next.revenue && game.stores[0].cash >= next.cash };
}
export function expand(game: GameState): Result<GameState> {
  const status = expansionStatus(game), next = status.next;
  if (!next) return failure('Сеть уже открыта. Третий магазин не предусмотрен.');
  if (!status.ready) return failure(`Для расширения нужны выручка первого магазина ${next.revenue / 100} ₽ и касса ${next.cash / 100} ₽. Сейчас: ${status.revenue / 100} ₽ и ${status.cash / 100} ₽.`);
  const store = game.stores[0];
  const expense = append(game, { id: game.nextOperationId, day: game.nextDay, storeId: store.id,
    type: 'expansion', source: 'manual', lines: [], cashBefore: store.cash, cashDelta: -next.cost,
    cashAfter: store.cash - next.cost, stageBefore: game.stage, stageAfter: next.stage });
  if (!expense.ok) return expense;
  let candidate: GameState = { ...expense.value, stage: next.stage,
    stores: expense.value.stores.map(s => ({ ...s, name: 'Магазин 1', capacity: 300 })) };
  if (next.stage === 'network') {
    candidate = { ...candidate, stores: [...candidate.stores, { ...initialManagement(game.nextDay), id: 'store-2', name: 'Магазин 2', capacity: 300, cash: 0, inventory: emptyInventory() }] };
    const transferId = `transfer-${game.nextOperationId}`;
    for (const [storeId, cashDelta] of [['store-1', -30000], ['store-2', 30000]] as const) {
      const target = candidate.stores.find(s => s.id === storeId)!;
      const result = append(candidate, { id: candidate.nextOperationId, day: game.nextDay, storeId,
        type: cashDelta < 0 ? 'transfer-out' : 'transfer-in', source: 'system', lines: [], transferId,
        cashBefore: target.cash, cashDelta, cashAfter: target.cash + cashDelta });
      if (!result.ok) return result;
      candidate = result.value;
    }
  }
  return success(candidate);
}
export function runDay(game: GameState): Result<GameState> {
  if (!Number.isSafeInteger(game.nextDay + 1)) return failure('Достигнут предел номера дня.');
  const automated = runAutomation(game, purchase);
  if (!automated.ok) return automated;
  let candidate = automated.value, revenue = 0;
  const products: DayReport['products'] = [];
  for (const store of [...game.stores].sort((a, b) => a.id.localeCompare(b.id))) {
    for (const product of catalog) {
      const requested = store.demand[product.id].current;
      let sold = 0;
      for (let i = 0; i < requested; i++) {
        if (candidate.stores.find(s => s.id === store.id)!.inventory[product.id] === 0) continue;
        const result = sell(candidate, store.id, product.id);
        if (!result.ok) return result;
        candidate = result.value; sold++; revenue += product.salePrice;
      }
      products.push({ storeId: store.id, productId: product.id, requested, sold, lost: requested - sold });
    }
  }
  const sold = products.reduce((sum, p) => sum + p.sold, 0), requested = products.reduce((sum, p) => sum + p.requested, 0);
  candidate = { ...candidate, stores: candidate.stores.map(store => ({ ...store, demand: Object.fromEntries(catalog.map(p => {
    const row = products.find(r => r.storeId === store.id && r.productId === p.id)!;
    return [p.id, advanceDemand(store.demand[p.id], { day: game.nextDay, requested: row.requested, sold: row.sold })];
  })) as typeof store.demand })) };
  const dayOperations = candidate.operations.filter(o => o.id >= game.nextOperationId);
  return success({ ...candidate, nextDay: game.nextDay + 1, lastDayReport: { day: game.nextDay, requested, sold, lost: requested - sold, revenue, products,
    firstOperationId: dayOperations[0]?.id ?? null, lastOperationId: dayOperations.at(-1)?.id ?? null } });
}

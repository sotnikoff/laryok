import { catalog, emptyInventory, type GameState, type Inventory, type Operation, type Stage } from './model';

export function summarize(operations: readonly Operation[], from = 1, to = Number.MAX_SAFE_INTEGER, storeId = '') {
  let openingCash = 0, capital = 0, revenue = 0, purchases = 0, withdrawals = 0, expansion = 0, transferIn = 0, transferOut = 0;
  const openingInventory = emptyInventory(), closingInventory = emptyInventory();
  for (const op of operations) {
    if (op.day > to || (storeId && op.storeId !== storeId)) continue;
    for (const line of op.lines) {
      closingInventory[line.productId] += line.stockDelta;
      if (op.day < from) openingInventory[line.productId] += line.stockDelta;
    }
    if (op.day < from) { openingCash += op.cashDelta; continue; }
    if (op.type === 'capital') capital += op.cashDelta;
    if (op.type === 'sale') revenue += op.cashDelta;
    if (op.type === 'purchase') purchases -= op.cashDelta;
    if (op.type === 'withdrawal') withdrawals -= op.cashDelta;
    if (op.type === 'expansion') expansion -= op.cashDelta;
    if (op.type === 'transfer-in') transferIn += op.cashDelta;
    if (op.type === 'transfer-out') transferOut -= op.cashDelta;
  }
  return { openingCash, closingCash: openingCash + capital + revenue - purchases - expansion - withdrawals + transferIn - transferOut,
    capital, revenue, purchases, expansion, expenses: purchases + expansion, result: revenue - purchases - expansion,
    transferIn, transferOut, withdrawals, openingInventory, closingInventory,
    inventoryValue: catalog.reduce((sum, p) => sum + closingInventory[p.id] * p.purchasePrice, 0) };
}
export function withdrawalLimit(game: GameState, storeId = 'store-1') {
  const store = game.stores.find(s => s.id === storeId);
  if (!store) return 0;
  const totals = summarize(game.operations, 1, Number.MAX_SAFE_INTEGER, storeId);
  return Math.min(store.cash, Math.max(0, totals.result - totals.withdrawals));
}
// Reconstruct each store independently; expansion and paired transfers are also part of the ledger.
export function reconcile(game: GameState): string[] {
  const errors: string[] = [];
  type Balance = { cash: number; stock: Inventory; capacity: number; earned: number; revenue: number };
  const fresh = (capacity: number): Balance => ({ cash: 0, stock: emptyInventory(), capacity, earned: 0, revenue: 0 });
  const balances = new Map<string, Balance>([['store-1', fresh(100)]]);
  let previousId = 0, previousDay = 1, stage: Stage = 'kiosk';
  for (let index = 0; index < game.operations.length; index++) {
    const op = game.operations[index], prefix = `Операция ${op.id} (${op.storeId}): `;
    if (op.id !== previousId + 1 || op.day < previousDay || op.day > game.nextDay) errors.push(prefix + 'нарушен порядок ID или дней.');
    previousId = op.id; previousDay = op.day;
    const balance = balances.get(op.storeId);
    if (!balance) { errors.push(prefix + 'магазин ещё не открыт.'); continue; }
    if (op.cashBefore !== balance.cash) errors.push(prefix + 'касса до операции не совпадает.');
    if (op.type !== 'expansion' && (op.stageBefore !== undefined || op.stageAfter !== undefined)) errors.push(prefix + 'посторонние параметры расширения.');
    if (!op.type.startsWith('transfer-') && op.transferId !== undefined) errors.push(prefix + 'посторонний идентификатор перевода.');
    let delta = 0;
    if (op.type === 'purchase' || op.type === 'sale') {
      const sale = op.type === 'sale';
      if (op.source === 'automation' && stage === 'kiosk') errors.push(prefix + 'автозаказ недоступен в ларьке.');
      if (op.lines.length !== 1 || (sale ? op.source !== 'customer' : !['manual', 'automation'].includes(op.source))) errors.push(prefix + 'неверные строки или источник.');
      for (const line of op.lines) {
        const product = catalog.find(p => p.id === line.productId);
        if (!product) { errors.push(prefix + 'неизвестный товар.'); continue; }
        const quantity = sale ? -line.quantity : line.quantity;
        const price = sale ? product.salePrice : product.purchasePrice, amount = line.quantity * price;
        if (!Number.isSafeInteger(amount) || (sale && line.quantity !== 1) || line.unitPrice !== price || line.amount !== amount || line.stockDelta !== quantity) errors.push(prefix + 'неверная сумма, цена или количество.');
        if (line.stockBefore !== balance.stock[line.productId]) errors.push(prefix + 'остаток до операции не совпадает.');
        balance.stock[line.productId] += quantity;
        if (balance.stock[line.productId] < 0 || line.stockAfter !== balance.stock[line.productId]) errors.push(prefix + 'остаток после операции не совпадает.');
        delta += sale ? amount : -amount;
      }
      balance.earned += delta;
      if (sale) balance.revenue += delta;
    } else {
      if (op.lines.length) errors.push(prefix + 'нетоварная операция содержит товары.');
      if (op.type === 'capital') {
        if (op.id !== 1 || op.day !== 1 || op.storeId !== 'store-1' || op.source !== 'system') errors.push(prefix + 'неверный начальный капитал.');
        delta = 100000;
      } else if (op.type === 'withdrawal') {
        if (op.cashDelta >= 0 || op.source !== 'manual' || -op.cashDelta > Math.min(balance.cash, Math.max(0, balance.earned))) errors.push(prefix + 'изъятие превышает заработок или имеет неверный источник.');
        delta = op.cashDelta; balance.earned += delta;
      } else if (op.type === 'expansion') {
        const shop: boolean = stage === 'kiosk';
        const target: Stage = shop ? 'shop' : 'network';
        const price = shop ? 30000 : 60000;
        if (stage === 'network' || op.storeId !== 'store-1' || op.source !== 'manual' || op.stageBefore !== stage || op.stageAfter !== target || balance.revenue < (shop ? 60000 : 180000) || balance.cash < (shop ? 30000 : 90000)) errors.push(prefix + 'нарушены условия расширения.');
        delta = -price; balance.earned -= price; balance.capacity = 300; stage = target;
        if (!shop) {
          balances.set('store-2', fresh(300));
          const out = game.operations[index + 1], incoming = game.operations[index + 2];
          if (!out || !incoming || out.type !== 'transfer-out' || incoming.type !== 'transfer-in' || out.day !== op.day || incoming.day !== op.day || out.transferId !== `transfer-${op.id}` || incoming.transferId !== out.transferId) errors.push(prefix + 'открытие сети не содержит целый парный перевод.');
        }
      } else {
        const out = op.type === 'transfer-out', expense = game.operations[index - (out ? 1 : 2)];
        if (!expense || expense.type !== 'expansion' || expense.stageAfter !== 'network' || expense.day !== op.day || op.transferId !== `transfer-${expense.id}` || op.source !== 'system' || op.storeId !== (out ? 'store-1' : 'store-2')) errors.push(prefix + 'неверный или непарный перевод.');
        delta = out ? -30000 : 30000;
      }
    }
    if (op.cashDelta !== delta) errors.push(prefix + 'неверная дельта денег.');
    balance.cash += delta;
    if (!Number.isSafeInteger(balance.cash) || balance.cash < 0 || op.cashAfter !== balance.cash) errors.push(prefix + 'неверная касса после операции.');
    if (Object.values(balance.stock).reduce((a, b) => a + b, 0) > balance.capacity) errors.push(prefix + 'превышена вместимость.');
  }
  if (!game.operations.length || game.operations[0].type !== 'capital') errors.push('Нет начального капитала.');
  if (game.nextOperationId !== previousId + 1) errors.push('Неверный следующий ID операции.');
  if (stage !== game.stage || balances.size !== game.stores.length) errors.push('Этап или число магазинов не совпадают с историей.');
  for (const store of game.stores) {
    const balance = balances.get(store.id);
    if (!balance) { errors.push(`${store.id}: магазин отсутствует в истории.`); continue; }
    if (store.cash !== balance.cash) errors.push(`${store.id}: ожидаемая касса ${balance.cash} коп., фактическая ${store.cash} коп.`);
    if (store.capacity !== balance.capacity) errors.push(`${store.id}: вместимость не соответствует этапу.`);
    for (const p of catalog) if (store.inventory[p.id] !== balance.stock[p.id]) errors.push(`${store.id}, ${p.name}: ожидаемый остаток ${balance.stock[p.id]}, фактический ${store.inventory[p.id]}.`);
  }
  return errors;
}

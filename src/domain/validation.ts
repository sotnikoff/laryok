import { catalog, isNatural, isPositive, MAX_OPERATIONS, type GameState } from './model';
import { validateManagement } from './managementValidation';
import { reconcile } from './accounting';
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const signed = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const stages = ['kiosk', 'shop', 'network'];
const operationTypes = ['capital', 'purchase', 'sale', 'withdrawal', 'expansion', 'transfer-out', 'transfer-in'];
export function validateGame(value: unknown): string | null {
  if (!object(value)) return 'Состояние должно быть объектом.';
  if (!isPositive(value.nextDay) || !isPositive(value.nextOperationId) || typeof value.stage !== 'string' || !stages.includes(value.stage)) return 'Некорректный день, счётчик или этап.';
  if (JSON.stringify(value.catalog) !== JSON.stringify(catalog)) return 'Каталог не соответствует фиксированным ценам игры.';
  if (!Array.isArray(value.stores) || value.stores.length !== (value.stage === 'network' ? 2 : 1)) return 'Некорректный список магазинов.';
  for (let index = 0; index < value.stores.length; index++) {
    const store = value.stores[index], kiosk = value.stage === 'kiosk';
    if (!object(store) || store.id !== `store-${index + 1}` || store.name !== (kiosk ? 'Ларёк' : `Магазин ${index + 1}`) || store.capacity !== (kiosk ? 100 : 300) || !isNatural(store.cash) || !object(store.inventory)) return 'Некорректный магазин.';
    if (Object.keys(store.inventory).length !== 3 || !catalog.every(p => isNatural((store.inventory as Record<string, unknown>)[p.id]))) return 'Некорректные остатки.';
  }
  if (!Array.isArray(value.operations) || !value.operations.length || value.operations.length > MAX_OPERATIONS) return 'Лимит истории: от 1 до 10 000 операций.';
  for (const op of value.operations) {
    if (!object(op) || !isPositive(op.id) || !isPositive(op.day) || typeof op.type !== 'string' || !operationTypes.includes(op.type) || typeof op.source !== 'string' || !['manual', 'customer', 'automation', 'system'].includes(op.source) || !isNatural(op.cashBefore) || !isNatural(op.cashAfter) || !signed(op.cashDelta) || !Array.isArray(op.lines)) return 'Некорректная структура операции.';
    for (const line of op.lines) {
      if (!object(line) || !catalog.some(p => p.id === line.productId) || !isPositive(line.quantity) || !isPositive(line.unitPrice) || !isPositive(line.amount) || !signed(line.stockDelta) || !isNatural(line.stockBefore) || !isNatural(line.stockAfter)) return 'Некорректная строка товара.';
    }
  }
  const game = value as unknown as GameState;
  const issues = reconcile(game);
  if (issues.length) return issues[0];
  const managementError = validateManagement(game);
  if (managementError) return managementError;
  const report = value.lastDayReport;
  if (value.nextDay === 1) {
    if (report !== null) return 'До первого дня отчёт отсутствует.';
  } else {
    if (!object(report) || report.day !== value.nextDay - 1 || !isNatural(report.requested) || !isNatural(report.sold) || !isNatural(report.lost) || report.sold + report.lost !== report.requested || !isNatural(report.revenue) || !Array.isArray(report.products)) return 'Некорректный отчёт дня.';
    const opening = game.operations.find(o => o.type === 'transfer-in');
    const stores = opening && opening.day <= Number(report.day) ? ['store-1', 'store-2'] : ['store-1'];
    if (report.products.length !== stores.length * 3) return 'В отчёте неверное число магазинов или запросов.';
    const sales = game.operations.filter(o => o.day === report.day && o.type === 'sale');
    const dayOperations = game.operations.filter(o => o.day === report.day && (o.source === 'customer' || o.source === 'automation'));
    if (report.requested !== report.products.reduce((sum: number, row: unknown) => sum + (object(row) && isPositive(row.requested) ? row.requested : 0), 0)) return 'Не сходится число запросов отчёта.';
    if (report.sold !== sales.length || report.revenue !== sales.reduce((a, o) => a + o.cashDelta, 0) || report.firstOperationId !== (dayOperations[0]?.id ?? null) || report.lastOperationId !== (dayOperations.at(-1)?.id ?? null)) return 'Отчёт не совпадает с продажами.';
    for (let storeIndex = 0; storeIndex < stores.length; storeIndex++) {
      for (let i = 0; i < catalog.length; i++) {
        const p = catalog[i], row = report.products[storeIndex * 3 + i], storeId = stores[storeIndex];
        const sold = sales.filter(o => o.storeId === storeId && o.lines[0].productId === p.id).length;
        // First-cycle saves omitted storeId in report rows; they refer to the only store.
        if (!object(row) || (row.storeId ?? 'store-1') !== storeId || row.productId !== p.id || !isPositive(row.requested) || row.requested > 8 || row.sold !== sold || row.lost !== row.requested - sold) return 'Некорректный отчёт по товару/магазину.';
        const observation = game.stores[storeIndex].demand[p.id].window.find(w => w.day === report.day);
        if (observation && (row.requested !== observation.requested || row.sold !== observation.sold)) return 'Отчёт не совпадает с окном спроса.';
      }
    }
  }
  return null;
}

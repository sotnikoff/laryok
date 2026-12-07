import { catalog, emptyInventory, isPositive, type Operation } from './model';
export interface HistoryFilter { query: string; type: string; source: string; from: number; to: number; storeId?: string }
export function selectHistory(operations: readonly Operation[], filter: HistoryFilter, page: number) {
  if (!isPositive(filter.from) || !isPositive(filter.to) || filter.from > filter.to) return { error: 'Укажите целые положительные дни: начало не позже конца.' } as const;
  const query = filter.query.trim().toLocaleLowerCase('ru');
  const matches = operations.filter(op => (!filter.storeId || op.storeId === filter.storeId) && op.day >= filter.from && op.day <= filter.to && (!filter.type || op.type === filter.type) && (!filter.source || op.source === filter.source) &&
    (!query || String(op.id).includes(query) || op.lines.some(l => l.productId.includes(query) || catalog.find(p => p.id === l.productId)!.name.toLocaleLowerCase('ru').includes(query)))).slice().sort((a, b) => b.id - a.id);
  const pages = Math.max(1, Math.ceil(matches.length / 50)), currentPage = Math.max(1, Math.min(pages, page));
  const stockDelta = emptyInventory();
  let cashDelta = 0;
  for (const op of matches) { cashDelta += op.cashDelta; for (const line of op.lines) stockDelta[line.productId] += line.stockDelta; }
  return { error: null, rows: matches.slice((currentPage - 1) * 50, currentPage * 50), count: matches.length, pages, page: currentPage, cashDelta, stockDelta };
}

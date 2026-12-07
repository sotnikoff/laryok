export const catalog = [
  { id: 'water', name: 'Вода', purchasePrice: 1000, salePrice: 1500, baseDemand: 4 },
  { id: 'bread', name: 'Хлеб', purchasePrice: 2000, salePrice: 3000, baseDemand: 3 },
  { id: 'fruit', name: 'Фрукты', purchasePrice: 3000, salePrice: 4500, baseDemand: 2 },
] as const;
export type ProductId = typeof catalog[number]['id'];
export type Inventory = Record<ProductId, number>;
export const emptyInventory = (): Inventory => ({ water: 0, bread: 0, fruit: 0 });
export type Stage = 'kiosk' | 'shop' | 'network';
export type OperationType = 'capital' | 'purchase' | 'sale' | 'withdrawal' | 'expansion' | 'transfer-out' | 'transfer-in';
export interface Line {
  productId: ProductId; quantity: number; unitPrice: number; amount: number;
  stockDelta: number; stockBefore: number; stockAfter: number;
}
export interface Operation {
  id: number; day: number; type: OperationType; storeId: string;
  source: 'manual' | 'customer' | 'automation' | 'system'; lines: Line[];
  cashDelta: number; cashBefore: number; cashAfter: number;
  transferId?: string; stageBefore?: Stage; stageAfter?: Stage;
}
export interface AutoRule { enabled: boolean; threshold: number; target: number }
export interface Observation { day: number; requested: number; sold: number }
export type AdjustmentReason = 'increase' | 'decrease' | 'stable' | 'maximum' | 'minimum';
export interface Adjustment { day: number; requested: number; sold: number; before: number; after: number; reason: AdjustmentReason }
export interface Demand { current: number; window: Observation[]; lastAdjustment: Adjustment | null; resetDay: number }
export interface AutomationEvent { id: number; day: number; storeId: string; productId: ProductId; requestedQuantity: number; status: 'success' | 'rejected'; reason: string | null; operationId: number | null }
export interface Store { rules: Record<ProductId, AutoRule>; demand: Record<ProductId, Demand>; id: string; name: string; cash: number; capacity: number; inventory: Inventory }
export interface DayReport {
  day: number; requested: number; sold: number; lost: number; revenue: number;
  products: { storeId?: string; productId: ProductId; requested: number; sold: number; lost: number }[];
  firstOperationId: number | null; lastOperationId: number | null;
}
export interface GameState {
  nextDay: number; nextOperationId: number; nextEventId: number; automationEvents: AutomationEvent[]; stage: Stage;
  catalog: typeof catalog; stores: Store[]; operations: Operation[]; lastDayReport: DayReport | null;
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export const success = <T>(value: T): Result<T> => ({ ok: true, value });
export const failure = (error: string): Result<never> => ({ ok: false, error });
export const isNatural = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
export const isPositive = (n: unknown): n is number => isNatural(n) && n > 0;
export const MAX_OPERATIONS = 10_000;

export function initialManagement(day: number) {
  const rules = Object.fromEntries(catalog.map(p => [p.id, { enabled: false, threshold: 3, target: 15 }])) as Record<ProductId, AutoRule>;
  const demand = Object.fromEntries(catalog.map(p => [p.id, { current: p.baseDemand, window: [], lastAdjustment: null, resetDay: day }])) as unknown as Record<ProductId, Demand>;
  return { rules, demand };
}

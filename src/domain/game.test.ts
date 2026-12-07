import { describe, expect, it } from 'vitest';
import { newGame, purchase, sell, withdraw, runDay } from './game';
import { reconcile, summarize, withdrawalLimit } from './accounting';
import { catalog, type GameState, type Result } from './model';
import { validateGame } from './validation';
import { selectHistory } from './history';
const unwrap = <T>(r: Result<T>): T => { if (!r.ok) throw new Error(r.error); return r.value; };
function freeze<T>(value: T): T { if (typeof value === 'object' && value !== null) { Object.freeze(value); for (const child of Object.values(value)) freeze(child); } return value; }
describe('T01–T04: trade and accounting', () => {
  it('starts with capital and fixed prices, not revenue', () => {
    const game = newGame(); expect(game.stores[0].cash).toBe(100000); expect(game.stores[0].inventory).toEqual({ water: 0, bread: 0, fruit: 0 });
    expect(catalog.map(p => [p.purchasePrice, p.salePrice])).toEqual([[1000,1500],[2000,3000],[3000,4500]]);
    expect(summarize(game.operations).revenue).toBe(0); expect(validateGame(game)).toBeNull();
  });
  it('buys and sells without modifying frozen state or old history', () => {
    const initial = freeze(newGame()); const bought = unwrap(purchase(initial, 'store-1', 'water', 10));
    expect(bought.stores[0].cash).toBe(90000); expect(bought.stores[0].inventory.water).toBe(10);
    expect(bought.operations[1]).toMatchObject({ cashDelta: -10000, cashBefore: 100000, cashAfter: 90000, lines: [{ quantity:10, unitPrice:1000, amount:10000, stockDelta:10, stockBefore:0, stockAfter:10 }] });
    const sold = unwrap(sell(freeze(bought), 'store-1', 'water'));
    expect(sold.stores[0].cash).toBe(91500); expect(sold.stores[0].inventory.water).toBe(9); expect(sold.operations[1]).toBe(bought.operations[1]); expect(reconcile(sold)).toEqual([]);
  });
  it.each([0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER])('rejects invalid quantity %s atomically', quantity => {
    const game = freeze(newGame()); expect(purchase(game, 'store-1', 'water', quantity).ok).toBe(false); expect(game.operations).toHaveLength(1);
  });
  it('rejects unknown IDs, insufficient money and capacity with exact boundaries', () => {
    const game = newGame(); expect(purchase(game,'unknown','water',1).ok).toBe(false); expect(purchase(game,'store-1','unknown',1).ok).toBe(false);
    const full = unwrap(purchase(game,'store-1','water',100)); expect(full.stores[0].cash).toBe(0); expect(reconcile(full)).toEqual([]);
    const bought = unwrap(purchase(game,'store-1','water',10)); expect(purchase(bought,'store-1','water',91)).toMatchObject({ok:false});
    const withMoney = { ...full, stores:[{...full.stores[0], cash:100000}] }; expect(purchase(withMoney,'store-1','water',1)).toMatchObject({ok:false,error:expect.stringContaining('свободно 0')});
    expect(sell(game,'store-1','water').ok).toBe(false);
    const last = unwrap(sell(unwrap(purchase(game,'store-1','water',1)),'store-1','water')); expect(last.stores[0].inventory.water).toBe(0); expect(sell(last,'store-1','water').ok).toBe(false);
  });
  it('matches the first day and full A01 cycle, keeps withdrawal out of expenses', () => {
    let game = unwrap(purchase(newGame(),'store-1','water',10)); game = unwrap(runDay(freeze(game)));
    expect(game.stores[0]).toMatchObject({cash:96000,inventory:{water:6,bread:0,fruit:0}}); expect(game.nextDay).toBe(2);
    expect(game.lastDayReport).toMatchObject({day:1,requested:9,sold:4,lost:5,revenue:6000}); expect(validateGame(game)).toBeNull();
    game = unwrap(runDay(game)); game = unwrap(runDay(game)); expect(game.stores[0].cash).toBe(105000); expect(withdrawalLimit(game)).toBe(5000);
    game = unwrap(withdraw(game,2000)); expect(summarize(game.operations)).toMatchObject({revenue:15000,purchases:10000,expenses:10000,result:5000,withdrawals:2000,closingCash:103000,closingInventory:{water:0,bread:0,fruit:0}});
    expect(withdrawalLimit(game)).toBe(3000); expect(reconcile(game)).toEqual([]); expect(withdraw(game,3001).ok).toBe(false); expect(withdraw(newGame(),1).ok).toBe(false);
  });
  it('replays before/after, snapshots, sources and withdrawals independently', () => {
    const game = unwrap(runDay(unwrap(purchase(newGame(),'store-1','water',10))));
    const corruptions = [
      (g:GameState) => {g.stores[0].cash++}, (g:GameState) => {g.operations[1].lines[0].amount++},
      (g:GameState) => {g.operations[1].lines[0].stockBefore++}, (g:GameState) => {g.operations[1].id=1},
      (g:GameState) => {g.operations[2].source='system'}, (g:GameState) => {g.operations[2].cashDelta++},
      (g:GameState) => {g.nextOperationId++}, (g:GameState) => {g.stores[0].inventory.water++},
    ];
    for (const corrupt of corruptions) { const g = structuredClone(game); corrupt(g); expect(reconcile(g).length).toBeGreaterThan(0); }
  });
  it('accounts for opening balances and inclusive period', () => {
    let game = unwrap(purchase(newGame(),'store-1','water',10)); game = {...game,nextDay:2}; game = unwrap(runDay(game));
    expect(summarize(game.operations,2,2)).toMatchObject({openingCash:90000,closingCash:96000,purchases:0,revenue:6000,result:6000,openingInventory:{water:10,bread:0,fruit:0},closingInventory:{water:6,bread:0,fruit:0}});
  });
  it('keeps long legal sequences balanced and rejects whole day at operation limit', () => {
    let game = newGame(); for(let i=0;i<150;i++){ game=unwrap(purchase(game,'store-1','water',4)); game=unwrap(runDay(game)); expect(reconcile(game)).toEqual([]); }
    const near = {...game,operations:Array(9999).fill(game.operations[0])};
    const stocked = {...near,stores:[{...near.stores[0],inventory:{water:4,bread:0,fruit:0}}]};
    expect(runDay(freeze(stocked)).ok).toBe(false); expect(stocked.operations.length).toBe(9999);
    const single=unwrap(sell(stocked,'store-1','water'));expect(single.operations.length).toBe(10000);expect(sell(single,'store-1','water').ok).toBe(false);
  });
});
describe('T09: history selection', () => {
  it('filters AND, trims search, sums all 123 matches with pages 50/50/23', () => {
    const template=unwrap(purchase(newGame(),'store-1','water',1)).operations[1];
    const ops=Array.from({length:10000},(_,i)=>({...template,id:i+1,day:i<123?2:1}));
    const filter={query:' ВОДА ',type:'purchase',source:'manual',from:2,to:2};
    const a=selectHistory(ops,filter,1),b=selectHistory(ops,filter,2),c=selectHistory(ops,filter,3);
    expect(a).toMatchObject({count:123,pages:3,cashDelta:-123000,stockDelta:{water:123,bread:0,fruit:0}});expect(a.rows?.length).toBe(50);expect(b.rows?.length).toBe(50);expect(c.rows?.length).toBe(23);expect(a.rows?.[0].id).toBe(123);expect(c.rows?.at(-1)?.id).toBe(1);
    expect(selectHistory(ops,{...filter,type:'sale'},1).count).toBe(0);expect(selectHistory(ops,{...filter,from:3},1).error).toBeTruthy();
  });
});

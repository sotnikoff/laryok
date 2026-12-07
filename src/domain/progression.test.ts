import { describe, expect, it } from 'vitest';
import { expand, expansionStatus, newGame, purchase, runDay, withdraw } from './game';
import { reconcile, summarize, withdrawalLimit } from './accounting';
import { validateGame } from './validation';
import { selectHistory } from './history';
import { type GameState, type Result } from './model';
import { deserialize, serialize } from '../application/saveFormat';
import { createGameSession } from '../application/gameSession';
import type { SaveStorage } from '../application/ports/saveStorage';

const ok = <T>(result: Result<T>): T => { if (!result.ok) throw Error(result.error); return result.value; };
function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
}
function stockedDay(game: GameState, storeId = 'store-1') {
  let candidate = game;
  for (const [product, quantity] of [['water', 4], ['bread', 3], ['fruit', 2]] as const) candidate = ok(purchase(candidate, storeId, product, quantity));
  return ok(runDay(candidate));
}
function reachShop() {
  let game = newGame();
  for (let i = 0; i < 3; i++) game = stockedDay(game);
  return ok(expand(game));
}
function readyForNetwork() {
  let game = reachShop();
  for (let i = 0; i < 5; i++) game = stockedDay(game);
  return game;
}
function threshold(stage: 'kiosk' | 'shop', revenue: number, cash: number): GameState {
  const game = stage === 'kiosk' ? newGame() : reachShop();
  // Isolated guard tests; full replay validation uses only the legal command sequence below.
  return { ...game, stores: [{ ...game.stores[0], cash }], operations: [{ ...game.operations[0], type: 'sale', cashDelta: revenue }] };
}
describe('T05: progression and separate stores', () => {
  it.each([
    ['kiosk', 59999, 30000, false], ['kiosk', 60000, 29999, false], ['kiosk', 60000, 30000, true], ['kiosk', 60001, 30001, true],
    ['shop', 179999, 90000, false], ['shop', 180000, 89999, false], ['shop', 180000, 90000, true], ['shop', 180001, 90001, true],
  ] as const)('checks both independent boundaries: %s %s %s', (stage, revenue, cash, allowed) => {
    const game = freeze(threshold(stage, revenue, cash));
    expect(expansionStatus(game).ready).toBe(allowed); expect(expand(game).ok).toBe(allowed);
    if (allowed) expect(ok(expand(game)).stores[0].cash).toBe(cash - (stage === 'kiosk' ? 30000 : 90000));
  });
  it('reaches shop after 3 days and network after 8 without editing state', () => {
    let game = newGame();
    for (let day = 0; day < 8; day++) {
      game = stockedDay(freeze(game));
      expect(validateGame(game)).toBeNull(); expect(reconcile(game)).toEqual([]);
      if (day === 2) { game = ok(expand(freeze(game))); expect(game.stage).toBe('shop'); expect(game.stores[0].cash).toBe(94000); }
    }
    expect(game.stores[0].cash).toBe(134000); expect(summarize(game.operations).revenue).toBe(192000);
    const before = game; game = ok(expand(freeze(game)));
    expect(game.stage).toBe('network'); expect(game.stores.map(s => s.cash)).toEqual([44000, 30000]);
    expect(game.stores.map(s => s.capacity)).toEqual([300,300]); expect(game.operations.slice(0,-3)).toEqual(before.operations);
    expect(game.operations.slice(-3).map(o => [o.type,o.storeId,o.cashDelta])).toEqual([['expansion','store-1',-60000],['transfer-out','store-1',-30000],['transfer-in','store-2',30000]]);
    expect(game.operations.at(-1)?.transferId).toBe(game.operations.at(-2)?.transferId); expect(validateGame(game)).toBeNull(); expect(reconcile(game)).toEqual([]);
    expect(expand(game).ok).toBe(false); expect(game.stores.length).toBe(2);
  });
  it('preserves unsold inventory and historical operations when the kiosk grows', () => {
    let game = newGame(); for(let i=0;i<3;i++)game=stockedDay(game);
    game = ok(purchase(game,'store-1','bread',10)); const before=freeze(game);
    const after=ok(expand(before));expect(after.stores[0].inventory.bread).toBe(10);expect(after.operations.slice(0,-1)).toEqual(before.operations);expect(validateGame(after)).toBeNull();
  });
  it('matches network example and excludes transfers from revenue, result and withdrawal limit', () => {
    const game=ok(expand(threshold('shop',180000,100000)));
    expect(game.stores.map(s=>s.cash)).toEqual([10000,30000]);
    const opening=game.operations.slice(-3);expect(summarize(opening)).toMatchObject({revenue:0,capital:0,expenses:60000,result:-60000,transferIn:30000,transferOut:30000,closingCash:-60000});
    expect(withdrawalLimit(game,'store-2')).toBe(0);expect(withdraw(game,1,'store-2').ok).toBe(false);expect(withdraw(game,1,'missing').ok).toBe(false);
  });
  it('trades and withdraws independently in store 2; a day runs both stores in order', () => {
    let game=ok(expand(readyForNetwork()));const first=game.stores[0];
    game=ok(purchase(game,'store-2','water',4));expect(game.stores[0]).toBe(first);expect(game.stores[1].cash).toBe(26000);
    game=ok(purchase(game,'store-1','bread',3));const marker=game.nextOperationId;game=ok(runDay(game));
    expect(game.operations.filter(o=>o.id>=marker).map(o=>o.storeId)).toEqual(['store-1','store-1','store-1','store-2','store-2','store-2','store-2']);
    expect(game.lastDayReport).toMatchObject({requested:26,sold:7,lost:19,revenue:15000});expect(game.stores[1].cash).toBe(32000);
    const firstCash=game.stores[0].cash;game=ok(withdraw(game,1000,'store-2'));expect(game.stores[0].cash).toBe(firstCash);expect(game.stores[1].cash).toBe(31000);expect(withdrawalLimit(game,'store-2')).toBe(1000);
    expect(validateGame(game)).toBeNull();expect(reconcile(game)).toEqual([]);
    expect(summarize(game.operations,1,game.nextDay,'store-2')).toMatchObject({capital:0,revenue:6000,purchases:4000,transferIn:30000,transferOut:0,result:2000,withdrawals:1000,closingCash:31000});
  });
  it('counts balances before an inclusive period and filters history by store', () => {
    let game=ok(expand(readyForNetwork()));const day=game.nextDay;game=stockedDay(game,'store-2');
    const summary=summarize(game.operations,day+1,day+1,'store-2');expect(summary.openingCash).toBe(38000);expect(summary.closingCash).toBe(38000);expect(summary.revenue).toBe(0);
    const selection=selectHistory(game.operations,{query:'',type:'transfer-in',source:'system',storeId:'store-2',from:1,to:game.nextDay},1);expect(selection.count).toBe(1);expect(selection.cashDelta).toBe(30000);
    expect(selectHistory(game.operations,{query:'',type:'transfer-in',source:'system',storeId:'store-1',from:1,to:game.nextDay},1).count).toBe(0);
  });
  it('opens the network as one command at the 10000 operation boundary', () => {
    const ready=readyForNetwork();
    const state=(length:number)=>({...ready,operations:[...ready.operations,...Array(length-ready.operations.length).fill(ready.operations[0])]});
    expect(ok(expand(state(9997))).operations.length).toBe(10000);
    for(const n of [9998,9999,10000]){const before=freeze(state(n));expect(expand(before).ok).toBe(false);expect(before.stage).toBe('shop');expect(before.stores.length).toBe(1);expect(before.stores[0].cash).toBe(134000)}
  });
});
describe('T10–T13: network saves and independent replay', () => {
  it('loads previous first-cycle report rows unchanged and round-trips network', () => {
    const old=stockedDay(newGame());old.lastDayReport!.products.forEach(row=>{delete row.storeId});
    const text=JSON.stringify({schemaVersion:1,game:old});expect(ok(deserialize(text))).toEqual(old);
    const network=ok(expand(readyForNetwork()));expect(ok(deserialize(ok(serialize(network))))).toEqual(network);
    const traded=stockedDay(network,'store-2');expect(ok(deserialize(ok(serialize(traded))))).toEqual(traded);
  });
  it.each(['missing-pair','wrong-pair','transfer-money','transfer-store','stage','capacity','duplicate-store','early-store','fake-expansion'])( 'rejects %s instead of repairing history', kind => {
    const game=structuredClone(ok(expand(readyForNetwork())));
    if(kind==='missing-pair')game.operations.pop();
    if(kind==='wrong-pair')game.operations.at(-1)!.transferId='other';
    if(kind==='transfer-money')game.operations.at(-1)!.cashDelta=30001;
    if(kind==='transfer-store')game.operations.at(-1)!.storeId='store-1';
    if(kind==='stage')game.stage='shop';
    if(kind==='capacity')game.stores[1].capacity=100;
    if(kind==='duplicate-store')game.stores[1].id='store-1';
    if(kind==='early-store')game.operations[1].storeId='store-2';
    if(kind==='fake-expansion')game.operations.find(o=>o.type==='expansion')!.stageBefore='network';
    expect(deserialize(JSON.stringify({schemaVersion:1,game})).ok).toBe(false);
  });
  it('does not publish any part of an opening if persistence fails; retry applies exactly 3 entries', async () => {
    let saved=ok(serialize(readyForNetwork())),fail=true;
    const storage:SaveStorage={async read(){return{ok:true,value:saved}},async write(text){if(fail)return{ok:false,error:{code:'quota-exceeded'}};saved=text;return{ok:true,value:undefined}}};
    const session=createGameSession(storage);await session.initialize();const original=session.getSnapshot().game;const old=saved;
    expect(await session.execute(expand,'open')).toBe(false);expect(session.getSnapshot().game).toBe(original);expect(saved).toBe(old);
    fail=false;expect(await session.execute(expand,'open')).toBe(true);expect(session.getSnapshot().game!.operations.length).toBe(original!.operations.length+3);expect(ok(deserialize(saved)).stage).toBe('network');
  });
});

import { describe, expect, it } from 'vitest';
import { newGame, purchase, runDay, expand } from './game';
import { adjustment, advanceDemand, resetDemand, setRule } from './management';
import { initialManagement, type GameState, type Result } from './model';
import { reconcile } from './accounting';
import { validateGame } from './validation';
import { deserialize, serialize } from '../application/saveFormat';
import { createGameSession } from '../application/gameSession';
import type { SaveStorage } from '../application/ports/saveStorage';
const ok = <T>(r: Result<T>): T => { if (!r.ok) throw Error(r.error); return r.value; };
function freeze<T>(value: T): T { if (typeof value === 'object' && value !== null) { Object.freeze(value); Object.values(value).forEach(freeze); } return value; }
function stockDay(game: GameState) {
  for (const [id, quantity] of [['water',4],['bread',3],['fruit',2]] as const) game = ok(purchase(game,'store-1',id,quantity));
  return ok(runDay(game));
}
function shop() { let game = newGame(); for(let i=0;i<3;i++) game = stockDay(game); return ok(resetDemand(ok(expand(game)),'store-1')); }
function rule(game: GameState, product: 'water' | 'bread' | 'fruit', threshold = 3, target = 15) { return ok(setRule(game,'store-1',product,{enabled:true,threshold,target})); }
// Synthetic balances are used only for isolated rules. Full persistence tests use legal commands.
function isolated(cash: number, inventory = {water:0,bread:0,fruit:0}) { const game=shop(); return {...game,stores:[{...game.stores[0],cash,inventory}]}; }

describe('T07: automatic replenishment', () => {
  it('starts disabled and rejects settings in a kiosk', () => {
    const game=freeze(newGame()); expect(game.stores[0].rules.water).toEqual({enabled:false,threshold:3,target:15});
    expect(setRule(game,'store-1','water',{enabled:true,threshold:3,target:15}).ok).toBe(false);
  });
  it.each([[3,3],[-1,15],[3,15.5],[3,301],[NaN,15],[0,Infinity],[0,0]])('rejects invalid bounds %s/%s', (threshold,target) => {
    const game=freeze(shop());expect(setRule(game,'store-1','water',{enabled:true,threshold,target}).ok).toBe(false);
  });
  it('allows boundary 0/300 and disabling; settings never purchase immediately', () => {
    const before=freeze(shop()), after=ok(setRule(before,'store-1','water',{enabled:true,threshold:0,target:300}));
    expect(after.operations).toBe(before.operations);expect(after.stores[0].cash).toBe(before.stores[0].cash);
    expect(ok(setRule(after,'store-1','water',{enabled:false,threshold:0,target:300})).stores[0].rules.water.enabled).toBe(false);
  });
  it('buys 13 before four sales, preserving the original state', () => {
    const before=freeze(rule(isolated(50000,{water:2,bread:0,fruit:0}),'water')), after=ok(runDay(before));
    expect(after.stores[0]).toMatchObject({cash:43000,inventory:{water:11}});
    expect(after.operations[before.operations.length]).toMatchObject({type:'purchase',source:'automation',cashDelta:-13000,lines:[{quantity:13}]});
    expect(after.automationEvents).toMatchObject([{requestedQuantity:13,status:'success',operationId:before.nextOperationId}]);
    expect(after.lastDayReport?.firstOperationId).toBe(before.nextOperationId);
  });
  it('runs competing money rules in water/bread order; refuses entire bread batch and continues sales', () => {
    const before=freeze(rule(rule(isolated(10000),'bread',1,5),'water',1,5)), after=ok(runDay(before));
    expect(after.automationEvents.map(e=>[e.productId,e.status])).toEqual([['water','success'],['bread','rejected']]);
    expect(after.automationEvents[1].reason).toContain('Недостаточно денег');
    expect(after.stores[0].cash).toBe(11000);expect(after.stores[0].inventory).toEqual({water:1,bread:0,fruit:0});
  });
  it('shares warehouse space, does not retry after buyers free space', () => {
    const before=freeze(rule(rule(isolated(100000,{water:0,bread:0,fruit:295}),'bread',1,5),'water',1,5)), after=ok(runDay(before));
    expect(after.automationEvents.map(e=>e.status)).toEqual(['success','rejected']);expect(after.automationEvents[1].reason).toContain('места');
    expect(after.stores[0].inventory.bread).toBe(0);expect(after.automationEvents.length).toBe(2);
  });
  it('creates no event above threshold or when disabled', () => {
    const game=rule(isolated(100000,{water:4,bread:0,fruit:0}),'water');expect(ok(runDay(game)).automationEvents).toEqual([]);
    expect(ok(runDay(shop())).automationEvents).toEqual([]);
  });
  it('keeps only 100 events but all 101 purchases, with no gaps in financial IDs', () => {
    let game=rule(shop(),'water',14,15);
    for(let i=0;i<101;i++) game=ok(runDay(game));
    expect(game.nextEventId).toBe(102);expect(game.automationEvents).toHaveLength(100);expect(game.automationEvents[0].id).toBe(2);
    expect(game.operations.filter(o=>o.source==='automation')).toHaveLength(101);
    expect(reconcile(game)).toEqual([]);expect(validateGame(game)).toBeNull();
  });
  it('rejects the whole day if a later sale hits the operation limit', () => {
    const base=rule(shop(),'water'), before=freeze({...base,operations:[...base.operations,...Array(9998-base.operations.length).fill(base.operations[0])]});
    expect(runDay(before).ok).toBe(false);expect(before.automationEvents).toEqual([]);expect(before.operations).toHaveLength(9998);
  });
});
describe('T08: demand windows and reset', () => {
  it('waits two days, then increases 4→5 without editing the 12 previous sales', () => {
    let game=ok(purchase(newGame(),'store-1','water',20));
    game=ok(runDay(game));game=ok(runDay(game));expect(game.stores[0].demand.water).toMatchObject({current:4,lastAdjustment:null,window:[{day:1},{day:2}]});
    const history=JSON.stringify(game.operations);game=ok(runDay(freeze(game)));
    expect(JSON.stringify(game.operations.slice(0,-4))).toBe(history);expect(game.stores[0].demand.water).toMatchObject({current:5,lastAdjustment:{requested:12,sold:12,before:4,after:5,day:3,reason:'increase'}});
    expect(game.lastDayReport?.products[0].requested).toBe(4);
    const next=ok(runDay(game));expect(next.lastDayReport?.products[0].requested).toBe(5);expect(next.stores[0].demand.water.window.map(w=>w.day)).toEqual([2,3,4]);
    expect(validateGame(next)).toBeNull();
  });
  it.each([[9,5,'increase'],[3,3,'decrease'],[6,4,'stable'],[8,4,'stable'],[4,4,'stable']] as const)('uses exact integer thresholds: S=%s', (sold,after,reason) => {
    const window=[{day:1,requested:4,sold:Math.min(4,sold)},{day:2,requested:4,sold:Math.min(4,Math.max(0,sold-4))},{day:3,requested:4,sold:Math.max(0,sold-8)}];
    expect(adjustment(4,window)).toMatchObject({after,reason,requested:12,sold});
  });
  it('explains both limits', () => {
    expect(adjustment(8,[1,2,3].map(day=>({day,requested:8,sold:8})))).toMatchObject({after:8,reason:'maximum'});
    expect(adjustment(1,[1,2,3].map(day=>({day,requested:1,sold:0})))).toMatchObject({after:1,reason:'minimum'});
  });
  it('drops demand after stockouts and can recover with successful service', () => {
    let demand=initialManagement(1).demand.water;
    for(let day=1;day<=8;day++) demand=advanceDemand(demand,{day,requested:demand.current,sold:0});
    expect(demand.current).toBe(1);
    for(let day=9;day<=20;day++) demand=advanceDemand(demand,{day,requested:demand.current,sold:demand.current});
    expect(demand.current).toBe(8);expect(demand.lastAdjustment?.reason).toBe('maximum');
  });
  it('resets one store only and excludes old observations while preserving money/history/rules', () => {
    let game=shop();for(let i=0;i<5;i++)game=stockDay(game);game=rule(ok(expand(game)),'water');
    for(let i=0;i<6;i++)game=ok(runDay(game));
    const before=freeze(game),after=ok(resetDemand(before,'store-1'));
    expect(after.operations).toBe(before.operations);expect(after.stores[1]).toBe(before.stores[1]);expect(after.stores[0].rules).toBe(before.stores[0].rules);
    expect(after.stores[0].cash).toBe(before.stores[0].cash);expect(after.stores[0].inventory).toBe(before.stores[0].inventory);expect(after.stage).toBe(before.stage);
    expect(after.stores[0].demand).toEqual(initialManagement(game.nextDay).demand);expect(validateGame(after)).toBeNull();
    const two=ok(runDay(ok(runDay(after))));expect(two.stores[0].demand.water.current).toBe(4);expect(two.stores[0].demand.water.window[0].day).toBe(before.nextDay);
    expect(resetDemand(game,'missing').ok).toBe(false);
  });
});
describe('T10–T13: management persistence', () => {
  it('round-trips rules, observations, explanations and events', () => {
    let game=rule(shop(),'water');for(let i=0;i<4;i++)game=ok(runDay(game));
    expect(ok(deserialize(ok(serialize(game))))).toEqual(game);
  });
  it('upgrades a legacy prototype without rewriting journal or running a day', () => {
    const game=stockDay(newGame());const legacy=JSON.parse(JSON.stringify(game));
    delete legacy.nextEventId;delete legacy.automationEvents;for(const store of legacy.stores){delete store.rules;delete store.demand;}
    const loaded=ok(deserialize(JSON.stringify({schemaVersion:1,game:legacy})));
    expect(loaded.nextDay).toBe(game.nextDay);expect(loaded.operations).toEqual(game.operations);expect(loaded.stores[0].cash).toBe(game.stores[0].cash);expect(loaded.stores[0].demand.water.resetDay).toBe(game.nextDay);expect(loaded.stores[0].demand.water.window).toEqual([]);
  });
  it.each(['rule','window','sales','reason','current','event-link','event-count','missing-demand'])('rejects corrupted %s', kind => {
    let game=rule(shop(),'water');for(let i=0;i<3;i++)game=ok(runDay(game));game=structuredClone(game);
    if(kind==='rule')game.stores[0].rules.water.target=3;
    if(kind==='window')game.stores[0].demand.water.window[0].day++;
    if(kind==='sales')game.stores[0].demand.water.window[0].sold--;
    if(kind==='reason')game.stores[0].demand.water.lastAdjustment!.reason='minimum';
    if(kind==='current')game.stores[0].demand.water.current=8;
    if(kind==='event-link')game.automationEvents[0].operationId=1;
    if(kind==='event-count')game.nextEventId++;
    if(kind==='missing-demand')delete (game.stores[0] as Partial<typeof game.stores[0]>).demand;
    expect(deserialize(JSON.stringify({schemaVersion:1,game})).ok).toBe(false);
  });
  it('rolls back rules, reset and day on write failure; retry does not duplicate purchases', async () => {
    let game=rule(shop(),'water');for(let i=0;i<3;i++)game=ok(runDay(game));
    let saved=ok(serialize(game)),fail=true;
    const storage:SaveStorage={async read(){return{ok:true,value:saved}},async write(text){if(fail)return{ok:false,error:{code:'quota-exceeded'}};saved=text;return{ok:true,value:undefined}}};
    const session=createGameSession(storage);await session.initialize();const original=session.getSnapshot().game,text=saved;
    for(const command of [runDay,(g:GameState)=>resetDemand(g,'store-1'),(g:GameState)=>setRule(g,'store-1','water',{enabled:false,threshold:0,target:10})]) {
      expect(await session.execute(command,'test')).toBe(false);expect(session.getSnapshot().game).toBe(original);expect(saved).toBe(text);
    }
    const expected=ok(runDay(original!));fail=false;expect(await session.execute(runDay,'test')).toBe(true);expect(ok(deserialize(saved))).toEqual(expected);
  });
});

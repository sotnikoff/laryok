import { describe, expect, it, vi } from 'vitest';
import { createGameSession } from './gameSession';
import { deserialize, MAX_SAVE_LENGTH, serialize } from './saveFormat';
import { newGame, purchase, runDay, expand } from '../domain/game';
import { resetDemand, setRule } from '../domain/management';
import { catalog, type GameState, type Result } from '../domain/model';
import type { SaveStorage } from './ports/saveStorage';
const ok = <T>(r: Result<T>): T => { if (!r.ok) throw Error(r.error); return r.value; };
function seeded() {
  let game = newGame();
  for(let day=0;day<8;day++) {
    for(const p of catalog)game=ok(purchase(game,'store-1',p.id,p.baseDemand));
    game=ok(runDay(game));if(day===2)game=ok(expand(game));
  }
  game=ok(expand(game));
  for(const store of game.stores)for(const p of catalog)game=ok(setRule(game,store.id,p.id,{enabled:true,threshold:3,target:8}));
  return game;
}
function memory(game = seeded()) {
  let text=ok(serialize(game)); const write=vi.fn(async(value:string)=>{text=value;return{ok:true,value:undefined} as const;});
  const storage:SaveStorage={read:async()=>({ok:true,value:text}),write};
  return {storage,write,saved:()=>text};
}
function gates() {
  const pending: (()=>void)[]=[];
  return {yield:()=>new Promise<void>(resolve=>pending.push(resolve)),async next(){expect(pending.length).toBe(1);pending.shift()!();for(let i=0;i<12;i++)await Promise.resolve();}};
}
describe('T06: sequential day batches',()=>{
  it('matches 30 single days including both stores, journal, demand, events and IDs',async()=>{
    const initial=seeded(); let expected=initial;for(let i=0;i<30;i++)expected=ok(runDay(expected));
    const m=memory(initial),yieldToBrowser=vi.fn(async()=>{}),session=createGameSession(m.storage,yieldToBrowser);await session.initialize();
    const completed:number[]=[];session.subscribe(()=>{const b=session.getSnapshot().batch;if(b)completed.push(b.completed)});
    expect(await session.runBatch(30)).toBe(true);expect(session.getSnapshot().game).toEqual(expected);expect(ok(deserialize(m.saved()))).toEqual(expected);
    expect(m.write).toHaveBeenCalledTimes(30);expect(yieldToBrowser).toHaveBeenCalledTimes(30);expect(new Set(completed)).toEqual(new Set(Array.from({length:31},(_,i)=>i)));
    expect(session.getSnapshot()).toMatchObject({busy:false,error:null,batch:{total:30,completed:30,status:'completed',startDay:initial.nextDay}});
  });
  it.each([0,31,1.5,-1,NaN,Infinity,Number.MAX_SAFE_INTEGER])('rejects invalid length %s before writing',async n=>{
    const m=memory(),session=createGameSession(m.storage);await session.initialize();const original=session.getSnapshot().game;
    expect(await session.runBatch(n)).toBe(false);expect(session.getSnapshot().game).toBe(original);expect(m.write).not.toHaveBeenCalled();expect(session.getSnapshot().error).toContain('от 1 до 30');
  });
  it('holds one lock across yields and writes; Stop after seven saves prevents day eight',async()=>{
    const m=memory(),g=gates(),session=createGameSession(m.storage,g.yield);await session.initialize();const initial=session.getSnapshot().game!;
    const running=session.runBatch(30);expect(session.getSnapshot()).toMatchObject({busy:true,batch:{completed:0,status:'running'}});
    for(let i=0;i<7;i++)await g.next();
    const afterSeven=session.getSnapshot().game!;expect(afterSeven.nextDay).toBe(initial.nextDay+7);
    for(const command of [runDay,(game:GameState)=>purchase(game,'store-1','water',1),(game:GameState)=>resetDemand(game,'store-1'),(game:GameState)=>setRule(game,'store-1','water',{enabled:false,threshold:0,target:5})])expect(await session.execute(command,'blocked')).toBe(false);
    expect(await session.runBatch(1)).toBe(false);expect(await session.reset(true)).toBe(false);expect(m.write).toHaveBeenCalledTimes(7);
    expect(session.stopBatch()).toBe(true);expect(session.stopBatch()).toBe(false);await g.next();expect(await running).toBe(false);
    expect(session.getSnapshot()).toMatchObject({busy:false,error:null,batch:{completed:7,status:'stopped'}});expect(session.getSnapshot().game).toBe(afterSeven);
    const resumed=session.runBatch(1);await g.next();expect(await resumed).toBe(true);expect(session.getSnapshot().game).toEqual(ok(runDay(afterSeven)));
  });
  it('can stop before the first day without writing',async()=>{
    const m=memory(),g=gates(),session=createGameSession(m.storage,g.yield);await session.initialize();const before=m.saved();
    const running=session.runBatch(30);session.stopBatch();await g.next();await running;
    expect(m.saved()).toBe(before);expect(m.write).not.toHaveBeenCalled();expect(session.getSnapshot().batch).toMatchObject({completed:0,status:'stopped'});
  });
  it.each(['quota','rejection'] as const)('preserves seven successful days when eighth write fails: %s',async kind=>{
    const m=memory();const originalWrite=m.write.getMockImplementation()!;let calls=0;
    m.write.mockImplementation(async text=>{if(++calls===8){if(kind==='rejection')throw Error('offline');return {ok:false,error:{code:'quota-exceeded'}} as never;}return originalWrite(text)});
    const session=createGameSession(m.storage,async()=>{});await session.initialize();let expected=session.getSnapshot().game!;for(let i=0;i<7;i++)expected=ok(runDay(expected));
    expect(await session.runBatch(30)).toBe(false);expect(session.getSnapshot()).toMatchObject({busy:false,batch:{completed:7,status:'failed'}});expect(session.getSnapshot().error).toContain('7 из 30');
    expect(session.getSnapshot().game).toEqual(expected);expect(ok(deserialize(m.saved()))).toEqual(expected);expect(m.write).toHaveBeenCalledTimes(8);
    expect(await session.runBatch(1)).toBe(true);expect(session.getSnapshot().game).toEqual(ok(runDay(expected)));expect(m.write).toHaveBeenCalledTimes(9);
  });
  it('Stop during pending write waits for its result and publishes only the whole day',async()=>{
    const m=memory(),g=gates();let release!:()=>void;const originalWrite=m.write.getMockImplementation()!;
    m.write.mockImplementation(text=>new Promise(resolve=>{release=async()=>resolve(await originalWrite(text))}));
    const session=createGameSession(m.storage,g.yield);await session.initialize();const initial=session.getSnapshot().game!;
    const running=session.runBatch(30);await g.next();expect(session.getSnapshot().game).toBe(initial);expect(session.getSnapshot().batch?.completed).toBe(0);
    session.stopBatch();release();for(let i=0;i<12;i++)await Promise.resolve();await g.next();await running;
    expect(session.getSnapshot().game).toEqual(ok(runDay(initial)));expect(session.getSnapshot().batch).toMatchObject({completed:1,status:'stopped'});expect(m.write).toHaveBeenCalledTimes(1);
  });
  it('stops at the JSON limit without partial state or a storage write',async()=>{
    const game={...ok(purchase(newGame(),'store-1','water',10)),padding:''};game.padding='x'.repeat(MAX_SAVE_LENGTH-ok(serialize(game)).length);
    const m=memory(game),session=createGameSession(m.storage,async()=>{});await session.initialize();const original=session.getSnapshot().game,saved=m.saved();
    expect(await session.runBatch(30)).toBe(false);expect(session.getSnapshot()).toMatchObject({batch:{status:'failed',completed:0}});expect(session.getSnapshot().error).toContain('2 000 000');expect(session.getSnapshot().game).toBe(original);expect(m.saved()).toBe(saved);expect(m.write).not.toHaveBeenCalled();
  });
  it('uses browser timers by default and restores no pending batch after reload',async()=>{
    vi.useFakeTimers();
    try {
      const m=memory(),session=createGameSession(m.storage);await session.initialize();const running=session.runBatch(2);
      expect(m.write).not.toHaveBeenCalled();expect(session.getSnapshot().batch?.completed).toBe(0);
      await vi.runAllTimersAsync();expect(await running).toBe(true);expect(m.write).toHaveBeenCalledTimes(2);
      const reloaded=createGameSession(m.storage);await reloaded.initialize();expect(reloaded.getSnapshot().batch).toBeNull();expect(reloaded.getSnapshot().game).toEqual(session.getSnapshot().game);expect(reloaded.stopBatch()).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});

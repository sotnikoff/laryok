import { describe, it, expect, vi } from 'vitest';
import { createLocalStorageSaveStorage, SAVE_KEY } from '../adapters/localStorageSaveStorage';
import { createGameSession } from './gameSession';
import { deserialize, serialize, MAX_SAVE_LENGTH } from './saveFormat';
import type { SaveStorage, StorageResult } from './ports/saveStorage';
import { newGame, purchase, runDay } from '../domain/game';
import { parseMoney } from '../ui/format';
function memory(): SaveStorage { let text:string|null=null; return { async read(){ return {ok:true,value:text} as const }, async write(value:string){text=value;return {ok:true,value:undefined} as const} }; }
function encoded() { const result=serialize(newGame()); if(!result.ok)throw Error(result.error);return result.value; }
describe('T10–T13: snapshot format and storage contract', () => {
  for(const name of ['memory','localStorage']) it(`${name}: null, exact string, empty string and full replacement`,async()=>{
    const map=new Map<string,string>(); const storage=name==='memory'?memory():createLocalStorageSaveStorage(()=>({getItem:key=>map.get(key)??null,setItem:(key,value)=>{map.set(key,value)}}));
    expect(await storage.read()).toEqual({ok:true,value:null});await storage.write('one');expect(await storage.read()).toEqual({ok:true,value:'one'});await storage.write('');expect(await storage.read()).toEqual({ok:true,value:''});await storage.write('two');expect(await storage.read()).toEqual({ok:true,value:'two'});
  });
  it.each(['SecurityError','QuotaExceededError','Error'])('normalizes %s and preserves old string on failed write',async name=>{
    let text='old';const storage=createLocalStorageSaveStorage(()=>({getItem:()=>text,setItem:()=>{throw {name}}}));
    expect((await storage.write('new')).ok).toBe(false);expect((await storage.read())).toEqual({ok:true,value:'old'});expect(text).toBe('old');
    expect((await createLocalStorageSaveStorage(()=>{throw {name}}).read()).ok).toBe(false);expect(SAVE_KEY).toBe('laryok.save');
  });
  it('round-trips the day with prices and reports, rejects corrupt data',()=>{
    const bought=purchase(newGame(),'store-1','water',10);if(!bought.ok)throw Error();const day=runDay(bought.value);if(!day.ok)throw Error();const text=serialize(day.value);if(!text.ok)throw Error();expect(deserialize(text.value)).toEqual({ok:true,value:day.value});
    for(const text of ['', '{', 'null','{"schemaVersion":2}', '{"schemaVersion":1}'])expect(deserialize(text).ok).toBe(false);
    const mutations=[(d:any)=>{d.game.stores[0].cash++},(d:any)=>{d.game.stores[0].inventory.water=-1},(d:any)=>{d.game.catalog[0].purchasePrice=1},(d:any)=>{d.game.operations[0].id=0},(d:any)=>{d.game.nextDay=1.5},(d:any)=>{d.game.lastDayReport.sold=99},(d:any)=>{d.game.operations[1].lines[0].productId='unknown'},(d:any)=>{d.game.operations[1].type=['purchase']}];
    for(const mutate of mutations){const d=JSON.parse(text.value);mutate(d);expect(deserialize(JSON.stringify(d)).ok).toBe(false)}
  });
  it('distinguishes length and operation limits without trimming history',()=>{
    const text=encoded();expect(deserialize(text+' '.repeat(MAX_SAVE_LENGTH-text.length)).ok).toBe(true);expect(deserialize(text+' '.repeat(MAX_SAVE_LENGTH-text.length+1)).ok).toBe(false);
    const game={...newGame(),padding:'x'.repeat(MAX_SAVE_LENGTH)};expect(serialize(game).ok).toBe(false);
    expect(serialize({...newGame(),operations:Array(10001).fill(newGame().operations[0])}).ok).toBe(false);
  });
  it('does not replace corrupted input, handles retry and confirmed reset',async()=>{
    const storage=memory();await storage.write('{');const spy=vi.spyOn(storage,'write');const session=createGameSession(storage);
    expect(await session.initialize()).toBe(false);expect(spy).not.toHaveBeenCalled();expect(session.getSnapshot().game).toBeNull();expect(await session.reset(false)).toBe(false);expect((await storage.read())).toEqual({ok:true,value:'{'});
    expect(await session.reset(true)).toBe(true);expect(session.getSnapshot().game?.stores[0].cash).toBe(100000);expect(spy).toHaveBeenCalledTimes(1);await session.initialize();expect(spy).toHaveBeenCalledTimes(1);
  });
  it('locks initialization and commands; publishes only after awaited write',async()=>{
    const storage=memory();await storage.write(encoded());const session=createGameSession(storage);await session.initialize();const original=session.getSnapshot().game;
    let release!:(r:StorageResult<void>)=>void;vi.spyOn(storage,'write').mockImplementation(()=>new Promise(resolve=>{release=resolve}));
    const pending=session.execute(g=>purchase(g,'store-1','water',10),'done');expect(session.getSnapshot().busy).toBe(true);expect(session.getSnapshot().game).toBe(original);
    expect(await session.execute(runDay,'day')).toBe(false);expect(await session.reset(true)).toBe(false);release({ok:true,value:undefined});expect(await pending).toBe(true);expect(session.getSnapshot().game?.stores[0].cash).toBe(90000);
  });
  it('failed and rejected writes preserve state and allow safe retry',async()=>{
    const storage=memory();const session=createGameSession(storage);await session.initialize();const before=session.getSnapshot().game;const old=await storage.read();
    const spy=vi.spyOn(storage,'write').mockResolvedValueOnce({ok:false,error:{code:'quota-exceeded'}}).mockRejectedValueOnce(Error('failed'));
    for(let i=0;i<2;i++){expect(await session.execute(g=>purchase(g,'store-1','water',10),'done')).toBe(false);expect(session.getSnapshot().game).toBe(before);expect(await storage.read()).toEqual(old);expect(session.getSnapshot().busy).toBe(false)}
    spy.mockRestore();expect(await session.execute(g=>purchase(g,'store-1','water',10),'done')).toBe(true);expect(session.getSnapshot().game?.operations.length).toBe(2);
  });
  it('failed reset preserves the previous saved game',async()=>{
    const storage=memory();const session=createGameSession(storage);await session.initialize();await session.execute(g=>purchase(g,'store-1','water',10),'purchase');const before=session.getSnapshot().game;const old=await storage.read();vi.spyOn(storage,'write').mockResolvedValueOnce({ok:false,error:{code:'quota-exceeded'}});expect(await session.reset(true)).toBe(false);expect(session.getSnapshot().game).toBe(before);expect(await storage.read()).toEqual(old);
  });
  it('blocks startup on read/first-write failure, idempotent concurrent initialize',async()=>{
    for(const storage of [{read:async()=>({ok:false,error:{code:'unavailable'}}),write:vi.fn()}, {read:async()=>({ok:true,value:null}),write:async()=>({ok:false,error:{code:'unavailable'}})}] as SaveStorage[]){const session=createGameSession(storage);expect(await session.initialize()).toBe(false);expect(session.getSnapshot().game).toBeNull()}
    const storage=memory();const spy=vi.spyOn(storage,'write');const session=createGameSession(storage);await Promise.all([session.initialize(),session.initialize()]);expect(spy).toHaveBeenCalledTimes(1);
  });
  it('parses rubles to integer kopecks without float multiplication rounding',()=>{expect(parseMoney('20,01')).toBe(2001);expect(parseMoney('0.29')).toBe(29);for(const s of ['0','-1','1.001','NaN','1e3','99999999999999999'])expect(parseMoney(s)).toBeNull()});
});

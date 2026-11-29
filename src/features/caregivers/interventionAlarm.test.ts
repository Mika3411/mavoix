import {it,expect,vi} from 'vitest';
import {InterventionAlarm} from './interventionAlarm';
it('starts, finishes the same call, and blocks every press for three full seconds',async()=>{
 let now=1000;const state=new InterventionAlarm(()=>now);
 const start=vi.fn(async()=> 'call-1'),finish=vi.fn(async()=>{});
 await state.click('patient-a',start,finish);expect(state.active.get('patient-a')).toBe('call-1');
 await state.click('patient-a',start,finish);expect(finish).toHaveBeenCalledWith('call-1');expect(state.active.has('patient-a')).toBe(false);
 now=3999;await state.click('patient-a',start,finish);await state.click('patient-b',start,finish);expect(start).toHaveBeenCalledTimes(1);
 now=4000;await state.click('patient-a',start,finish);expect(start).toHaveBeenCalledTimes(2);
});
it('blocks double taps while the request is in flight and retains state if finishing fails',async()=>{
 const state=new InterventionAlarm();let resolve!:(id:string)=>void;
 const start=vi.fn(()=>new Promise<string>(r=>{resolve=r;}));const finish=vi.fn(async()=>{throw Error('offline');});
 const first=state.click('a',start,finish);await state.click('a',start,finish);expect(start).toHaveBeenCalledTimes(1);
 resolve('id-a');await first;
 await expect(state.click('a',start,finish)).rejects.toThrow('offline');expect(state.active.get('a')).toBe('id-a');expect(state.blockedUntil).toBe(0);
});
it('keeps different auxiliary calls separate',async()=>{
 const state=new InterventionAlarm();const finish=vi.fn(async()=>{});
 await state.click('a',async()=> 'id-a',finish);await state.click('b',async()=> 'id-b',finish);
 await state.click('a',async()=> 'unused',finish);expect(finish).toHaveBeenCalledWith('id-a');expect(state.active.get('b')).toBe('id-b');
});

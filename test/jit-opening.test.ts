import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import type {ServerResponse} from 'node:http';
import {JitOpening} from '../src/jit-opening.js';
import {JitRequestQueue} from '../src/jit-request-queue.js';

function response(parts:Buffer[]=[]){
 const events=new EventEmitter();return Object.assign(events,{destroyed:false,
  write(b:Buffer){parts.push(b);return true},
  destroy(){this.destroyed=true;events.emit('close');return this}
 }) as unknown as ServerResponse;
}
const block={mediaSeconds:0.2,bytes:Buffer.from('opening')};
test('one origin replay reuses the current slot, preserves order and cannot be claimed twice',async()=>{
 const requests=new JitRequestQueue(),o=new JitOpening(1,'client/source'),a=response(),parts:Buffer[]=[],b=response(parts);
 const lease=requests.begin('client',1,'first',a,1)!;
 await lease.ready();lease.onReplace(()=>o.cancel());
 o.remember(block);o.remember({...block,bytes:Buffer.from(' next')});
 a.destroy();assert(o.hold(()=>{}));
 assert.equal(requests.adopt('another',1,2,b,()=>o.attach(b)),undefined);
 assert.equal(requests.adopt('client',1,0,b,()=>o.attach(b)),undefined);
 const done=requests.adopt('client',1,2,b,()=>o.attach(b));
 assert(done);assert(!o.attach(response()));
 assert.equal(await o.resume(),b);
 await o.replay(b,1100);
 assert.equal(Buffer.concat(parts).toString(),'opening next');
 assert(!o.hold(()=>{}));
 const next=requests.begin('client',3,'seek',response())!;
 assert(b.destroyed);lease.finish();await done;await next.ready();next.finish();
});
test('expired or over-budget opening cannot be replayed',async()=>{
 const o=new JitOpening(1,'source',10);
 let stopped=0;
 o.remember(block);assert(o.hold(()=>stopped++));
 await new Promise(r=>setTimeout(r,25));
 assert.equal(stopped,1);assert(!o.attach(response()));
 await assert.rejects(o.resume());
 for(const b of [{...block,mediaSeconds:3.1},{...block,bytes:Buffer.alloc(5*1024*1024)}]){
  const x=new JitOpening(2,'source');x.remember(block);x.remember(b);assert(!x.hold(()=>{}));
 }
});
test('replacement interrupts grace period without waiting for its timer',async()=>{
 const o=new JitOpening(1,'source');o.remember(block);assert(o.hold(()=>{}));
 const r=o.resume();o.cancel();await assert.rejects(r);assert(!o.waiting);
});

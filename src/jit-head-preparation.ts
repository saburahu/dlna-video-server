import type {ServerResponse} from 'node:http';
/** Independent bounded HEAD budget; HEAD never cancels or reserves a playback slot.
 * Release only after awaited preparation has unwound, not on socket close. */
export class JitHeadPreparation {
 private active=0;
 get busy(){return this.active>0;}
 constructor(private limit=2){}
 acquire(res:ServerResponse){
  if(this.active>=this.limit){res.writeHead(409,{'Content-Length':0,'Retry-After':'1'});res.end();return;}
  this.active++;const controller=new AbortController();const abort=()=>controller.abort(new Error('HEAD disconnected'));
  res.once('close',abort);if(res.destroyed)abort();let released=false;
  return {signal:controller.signal,check:()=>{controller.signal.throwIfAborted();},finish:()=>{if(released)return;released=true;res.off('close',abort);this.active--;}};
 }
}

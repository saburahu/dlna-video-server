// Local only. Never follow an advertised URL or write received media to disk.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {inspectRecordingTimeContract} from '../../dist/src/recording-time-contract.js';
const port=Number(process.env.PORT||19091);
assert(Number.isInteger(port)&&port>0&&port<=65535);
async function request(route,options={}){
 const r=await fetch('http://127.0.0.1:'+port+route,{...options,redirect:'error',signal:AbortSignal.timeout(30000)});
 assert.equal(r.status,200);
 return r;
}
const programs=(await (await request('/api/programs')).json()).filter(p=>p.published);
const p=process.argv[2]?programs.find(p=>p.id===process.argv[2]):programs.length===1?programs[0]:null;
assert(p&&/^[0-9a-f]+$/.test(p.id),'公開録画が複数ある場合は録画IDを指定してください');
const route='/media/'+p.id+'/test.ts?encapsulation=arib-content-packet&seek=pcr';
const head=await request(route,{method:'HEAD'});
const {npt,issues}=inspectRecordingTimeContract({headers:Object.fromEntries(head.headers),method:'HEAD'});
assert.deepEqual(issues,[]);assert(npt?.duration>20);
console.log('duration',npt.duration,'bytes',npt.totalBytes);
for(const fraction of [0,.92,.12]){
 const start=Math.floor(npt.duration*fraction);
 const r=await request(route,{headers:{'TimeSeekRange.dlna.org':'npt='+start+'-'+(start+4)}});
 const size=Number(r.headers.get('content-length'));
 if(!(size>0&&size<=64*1024*1024)){await r.body.cancel();throw Error('Unexpected response size')}
 const data=Buffer.from(await r.arrayBuffer());
 const check=inspectRecordingTimeContract({headers:Object.fromEntries(r.headers),receivedBytes:data.length});
 assert.deepEqual(check.issues,[]);
 const s=check.npt;
 assert(s&&s.duration===npt.duration&&s.totalBytes===npt.totalBytes);
 assert(Math.abs(s.start-start)<1&&Math.abs(s.end-start-4)<1);
 const parts=[];
 for(let i=0;i<data.length;){
  const len=data.readUInt32BE(i+10);i+=14;
  assert(len&&len%192===0&&i+len<=data.length);
  parts.push(data.subarray(i,i+len));i+=len;
 }
 const input=Buffer.concat(parts);
 const info=JSON.parse(execFileSync('ffprobe',['-v','quiet','-count_frames','-show_entries','stream=codec_type,codec_name,nb_read_frames','-of','json','pipe:0'],{input,timeout:20000}));
 console.log({requested:start,actual:s.start,end:s.end,firstByte:s.firstByte,streams:info.streams});
 for(const type of ['video','audio'])assert(info.streams.some(x=>x.codec_type===type&&Number(x.nb_read_frames)>0));
}

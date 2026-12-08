import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const [source,out,runtime,build]=process.argv.slice(2);
assert(build,'Usage: node reclock-null-packets.mjs source.ts NEW_DIRECTORY FFmpeg_DIR BUILD_SRC');
await fs.mkdir(out);
const {readPcr}=await import(pathToFileURL(path.resolve(build,'core.js')).href);
const sourceRate=12_500_000, length=188, ticksPerSecond=27_000_000;
const bytes=await fs.readFile(source);
assert.equal(bytes.length%length,0);
const packet=(i)=>bytes.subarray(i*length,(i+1)*length);
const count=bytes.length/length;
const pid=p=>((p[1]&31)<<8)|p[2];
const round=(n,d)=>Math.floor(n/d+.5);
const media=[];
let anchor, maxSourcePcrError=0;
for(let i=0;i<count;i++){
    const p=packet(i);
    assert.equal(p[0],0x47);
    if(pid(p)===8191)continue;
    const pcr=readPcr(p,0);
    if(pcr!==null){
        anchor??={i,pcr};
        const wanted=anchor.pcr+(i-anchor.i)*length*8*ticksPerSecond/sourceRate;
        maxSourcePcrError=Math.max(maxSourcePcrError,Math.abs(pcr-wanted));
    }
    media.push({i,p,pcr});
}
assert(anchor&&maxSourcePcrError<=13.5,'Source requires a single CBR PCR clock within 500ns');
const nullPacket=Buffer.alloc(length,0xff);
nullPacket.set([0x47,0x1f,0xff,0x10]);
function writePcr(ts,ticks) {
    assert(Number.isSafeInteger(ticks)&&ticks>=0&&ticks<2**33*300);
    const base=Math.floor(ticks/300), ext=ticks%300;
    ts.writeUInt32BE(Math.floor(base/2),6);
    ts[10]=((base%2)<<7)|0x7e|(ext>>8);
    ts[11]=ext&255;
    assert.equal(readPcr(ts,0),ticks);
}
function ff(tool,args) {
    const r=spawnSync(path.join(runtime,tool+'.exe'),args,{encoding:'utf8',windowsHide:true,maxBuffer:16<<20,timeout:30000});
    assert.equal(r.status,0,String(r.error??r.stderr));
    return r.stdout.trim();
}
function fingerprint(file) {
    const streams=JSON.parse(ff('ffprobe',['-v','error','-show_packets','-show_entries','packet=stream_index,pts,dts,duration,size,flags','-of','json',file]));
    return {packetCount:streams.packets.length, clock:createHash('sha256').update(JSON.stringify(streams.packets)).digest('hex'),
        es:['v','a'].map(kind=>ff('ffmpeg',['-v','error','-xerror','-nostdin','-i',file,'-map','0:'+kind+':0','-c','copy','-f','hash','-']))};
}
const expected=fingerprint(source), runs=[], evidence=[];
for(const rate of [sourceRate,12_000_000]){
    const parts=[];
    let slot=-1,maxRetimedMs=0,maxPcrStepMs=0,lastPcr,retimedPackets=0;
    for(const {i,p,pcr} of media){
        const ideal=round(i*rate,sourceRate);
        const next=Math.max(ideal,slot+1);
        for(let n=slot+1;n<next;n++)parts.push(nullPacket);
        slot=next;
        const delay=Math.abs(slot/rate-i/sourceRate)*length*8*1e3;
        maxRetimedMs=Math.max(maxRetimedMs,delay);
        retimedPackets+=+(next!==ideal);
        const written=Buffer.from(p);
        if(pcr!==null){
            // Preserve the PCR clock origin at byte 10, then align subsequent
            // PCR fields to the newly assigned CBR slots. PES bytes stay intact.
            const at=(slot*length+10)*8;
            const initial=(anchor.i*length+10)*8;
            const ticks=Math.round(anchor.pcr+(at/rate-initial/sourceRate)*ticksPerSecond);
            writePcr(written,ticks);
            if(lastPcr!==undefined)maxPcrStepMs=Math.max(maxPcrStepMs,(ticks-lastPcr)/27000);
            lastPcr=ticks;
            assert(p.subarray(0,6).equals(written.subarray(0,6))&&p.subarray(12).equals(written.subarray(12)));
        }else assert(p.equals(written));
        parts.push(written);
    }
    while(parts.length<round(count*rate,sourceRate))parts.push(nullPacket);
    const route=String(rate);
    const dest=path.join(out,'avc-main-'+route+'.ts');
    await fs.writeFile(dest,Buffer.concat(parts));
    const actual=fingerprint(dest);
    assert.deepEqual(actual,expected,'Media ES or demuxed packet times changed');
    evidence.push({rate,packets:parts.length,nonNull:media.length,retimedPackets,maxRetimedMs,maxPcrStepMs,
        firstPcrAtSourcePacket:anchor.i,nominalTransportMilliseconds:parts.length*length*8/rate*1e3,actual});
    runs.push({label:'avc-main',route,output:{}});
}
await fs.writeFile(path.join(out,'runs.json'),JSON.stringify(runs,null,2));
await fs.writeFile(path.join(out,'same-es.json'),JSON.stringify({maxSourcePcrError,expected,evidence},null,2));

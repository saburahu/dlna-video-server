import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const [ffmpeg, output, ...sources] = process.argv.slice(2);
assert(ffmpeg && output && sources.length > 0);
const reports = [];
for (const [index, source] of sources.entries()) {
  const before = fs.statSync(source);
  for (const start of [2, 17]) {
    for (const mode of ['send_frame', 'send_field']) {
      const command = ['-nostdin','-hide_banner','-nostats','-loglevel','info','-ss',String(start),'-t','4',
        '-i',source,'-an','-vf',
        `idet,bwdif=mode=${mode}:parity=auto:deint=all,scale=320:180:flags=area,format=gray,showinfo=checksum=0`,
        '-fps_mode','passthrough','-c:v','rawvideo','-f','rawvideo','pipe:1'];
      const result = spawnSync(ffmpeg,command,{windowsHide:true,timeout:30_000,maxBuffer:24*2**20});
      assert.equal(result.status,0,result.stderr.toString().slice(-800));
      const log = result.stderr.toString(), frameSize = 320*180, count = result.stdout.length/frameSize;
      assert(Number.isInteger(count));
      const timing = [...log.matchAll(/\bn:\s*\d+\s+pts:\s*(-?\d+)\s+pts_time:\s*(-?[\d.e+-]+)/g)].map(m=>Number(m[2]));
      assert.equal(timing.length,count);
      const distances = [[],[]];
      for (let n=3;n<count-3;n++) {
        const offset=n*frameSize;
        let total=0;
        for (let i=0;i<frameSize;i++) total += Math.abs(result.stdout[offset+i]-result.stdout[offset-frameSize+i]);
        distances[n%2].push(total/frameSize);
      }
      const average = values => values.reduce((sum,n)=>sum+n,0)/values.length;
      reports.push({sourceIndex:index,start,mode,count,meanFrameStep:(timing.at(-1)-timing[0])/(count-1),
        topFieldFirstEvidence:[...log.matchAll(/Multi frame detection:\s*TFF:\s*(\d+)\s*BFF:\s*(\d+)\s*Progressive:\s*(\d+)\s*Undetermined:\s*(\d+)/g)].at(-1)?.slice(1).map(Number),
        pairTransitionMean:distances.map(average)});
    }
  }
  const after = fs.statSync(source);
  assert.equal(after.size,before.size);
  assert.equal(after.mtimeMs,before.mtimeMs);
}
fs.writeFileSync(output,JSON.stringify(reports,null,2),{flag:'wx'});
console.log(JSON.stringify(reports));

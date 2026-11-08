import {promises as fs} from 'node:fs';
import {inspectTs} from './core.js';
import {SectionAssembler} from './psi-scanner.js';
import {sectionCrc} from './arib-metadata.js';
export interface TsSourceClassification {
 version:1;kind:'broadcast-ts'|'avchd-candidate'|'unknown-ts';reason:string;
 scope:'bounded-prefix';packetSize?:number;streamTypes?:number[];playbackIssue?:'recording-profile-codecs-unverified';
}
export const TS_CLASSIFICATION_BYTES=256*1024;
/** CRC-checked PAT/PMT + matching actual SDT. Absence of SI never proves a camera. */
export function classifyTsSource(data:Buffer,file:string):TsSourceClassification {
 const result=(kind:TsSourceClassification['kind'],reason:string,extra:Partial<TsSourceClassification>={}):TsSourceClassification=>({version:1,kind,reason,scope:'bounded-prefix',...extra});
 const ts=inspectTs(data);if(!ts.packetSize||ts.syncOffset===null)return result('unknown-ts','ts-framing-unverified');
 const sections=new Map<number,Buffer[]>(),assemblers=new Map<number,SectionAssembler>();
 // Only collect PSI/SI, capped to avoid retaining a repeated table per packet.
 for(let pos=ts.syncOffset;pos+188<=data.length;pos+=ts.packetSize){
  const packet=data.subarray(pos,pos+188);if(packet[0]!==0x47)continue;
  const pid=((packet[1]&31)<<8)|packet[2];if(![0,0x11,ts.pmtPid].includes(pid))continue;
  let assembler=assemblers.get(pid);if(!assembler){assembler=new SectionAssembler();assemblers.set(pid,assembler);}
  for(const s of assembler.feed(packet))if(s.length>=12&&s.length===3+((s[1]&15)<<8)+s[2]&&(s[1]&128)&&(s[5]&1)&&sectionCrc(s)===0){
   const list=sections.get(pid)??[];if(list.length<16)list.push(s);sections.set(pid,list);
  }
 }
 const pat=sections.get(0)?.find(s=>s[0]===0),pmt=ts.pmtPid===null?undefined:sections.get(ts.pmtPid)?.find(s=>s[0]===2);
 if(!pat||!pmt)return result('unknown-ts','pat-pmt-crc-or-completeness-unverified',{packetSize:ts.packetSize});
 const service=pmt.readUInt16BE(3),tsid=pat.readUInt16BE(3);let matched=false;
 for(let i=8;i+4<=pat.length-4;i+=4)if(pat.readUInt16BE(i)===service&&(((pat[i+2]&31)<<8)|pat[i+3])===ts.pmtPid)matched=true;
 const types:number[]=[];let valid=pmt.length>=16;
 for(let i=12+(((pmt[10]&15)<<8)|pmt[11]);i<pmt.length-4;){
  if(i+5>pmt.length-4){valid=false;break;}const end=i+5+(((pmt[i+3]&15)<<8)|pmt[i+4]);if(end>pmt.length-4){valid=false;break;}types.push(pmt[i]);i=end;
 }
 if(!matched||!valid||!types.length)return result('unknown-ts','program-map-inconsistent',{packetSize:ts.packetSize});
 const cameraLayout=/(?:^|[\\/])(?:PRIVATE[\\/])?AVCHD[\\/]BDMV[\\/]STREAM[\\/]/i.test(file);
 const sdt=sections.get(0x11)?.some(s=>{
  if(s[0]!==0x42||s.readUInt16BE(3)!==tsid||s.length<15)return false;
  for(let i=11;i+5<=s.length-4;){const end=i+5+(((s[i+3]&15)<<8)|s[i+4]);if(end>s.length-4)return false;
   if(s.readUInt16BE(i)===service){for(let d=i+5;d+2<=end;){const next=d+2+s[d+1];if(next>end)return false;if(s[d]===0x48&&s[d+1]>=3)return true;d=next;}}i=end;
  }return false;
 });
 const extra={packetSize:ts.packetSize,streamTypes:types};
 if(sdt&&!cameraLayout){
  const video=types.filter(t=>[1,2,0x10,0x1b,0x24].includes(t)),audio=types.filter(t=>[3,4,0x0f,0x11,0x81,0x87].includes(t));
  const compatible=video.length>0&&video.every(t=>t===2)&&audio.length>0&&audio.every(t=>t===0x0f);
  return result('broadcast-ts','matching-pat-pmt-sdt-service',{...extra,...(!compatible?{playbackIssue:'recording-profile-codecs-unverified' as const}:{})});
 }
 if(sdt&&cameraLayout)return result('unknown-ts','conflicting-camera-layout-and-broadcast-si',extra);
 if(cameraLayout&&types.includes(0x1b)&&types.some(t=>[0x81,0x80].includes(t)))return result('avchd-candidate','avchd-layout-and-avc-audio-program',extra);
 return result('unknown-ts','no-positive-broadcast-or-camera-evidence',extra);
}
export async function inspectTsSource(file:string,expected?:{size:number;mtimeMs:number}):Promise<TsSourceClassification>{
 const handle=await fs.open(file,'r');try{const before=await handle.stat();if(!before.isFile()||expected&&(before.size!==expected.size||before.mtimeMs!==expected.mtimeMs))throw Error('TS source changed before classification');const b=Buffer.alloc(TS_CLASSIFICATION_BYTES),read=await handle.read(b,0,b.length,0),after=await fs.stat(file);if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ino!==before.ino||after.dev!==before.dev)throw Error('TS source changed during classification');return classifyTsSource(b.subarray(0,read.bytesRead),file);}finally{await handle.close();}
}

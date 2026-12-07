import assert from 'node:assert/strict';
import {test} from 'node:test';
import {avcSpsColour,HdrOutputColourAudit} from '../src/hdr-output-colour.js';

function sps(matrix=1,description=true){
 const bits:number[]=[];
 const n=(value:number,count:number)=>{for(let i=count-1;i>=0;i--)bits.push((value>>i)&1);};
 const ue=(value:number)=>{const width=Math.floor(Math.log2(value+1));n(0,width);n(value+1,width+1);};
 n(77,8);n(0,8);n(40,8);ue(0);ue(0);ue(0);ue(0);ue(1);n(0,1);ue(119);ue(67);
 n(1,1);n(1,1);n(0,1);n(1,1);n(0,1);n(0,1);n(1,1);n(5,3);n(0,1);n(+description,1);
 if(description){n(1,8);n(1,8);n(matrix,8);}
 n(1,1);
 while(bits.length%8)n(0,1);
 const raw=bits.reduce<number[]>((bytes,bit,i)=>{const offset=i>>>3;bytes[offset]=(bytes[offset]??0)*2+bit;return bytes;},[]);
 return Buffer.from([0x67,...raw]);
}
const prefix=Buffer.from([0,0,1]);
const pes=Buffer.from([0,0,1,0xe0,0,0,0x80,0,0]);
function ts(data:Buffer,start:boolean){
 const b=Buffer.alloc(188,0xff);b[0]=0x47;b[1]=start?0x41:1;b[2]=0;b[3]=0x30;b[4]=183-data.length;b[5]=0;
 data.copy(b,188-data.length);return b;
}
function put(audit:HdrOutputColourAudit,spsData?:Buffer){
 const bytes=Buffer.concat([pes,prefix,Buffer.from([9,0xf0]),...(spsData?[prefix,spsData]:[]),prefix,Buffer.from([0x65,0x80])]);
 audit.feed(ts(bytes.subarray(0,11),true));
 audit.feed(ts(bytes.subarray(11),false));
}
test('HDR output verifies BT.709 Limited directly through split Annex B start codes and every changed SPS',()=>{
 assert.deepEqual(avcSpsColour(sps()),{fullRange:false,primaries:1,transfer:1,matrix:1});
 assert.equal(avcSpsColour(sps(1,false)),undefined);
 const audit=new HdrOutputColourAudit();
 put(audit,sps());audit.ready();put(audit);put(audit,sps());
 assert.deepEqual(audit.finish(),{verifiedSps:2});
 assert.throws(()=>put(audit,sps(9)),/must declare BT.709 Limited/);
 assert.throws(()=>put(new HdrOutputColourAudit(),sps(1,false)),/description missing/);
 const absent=new HdrOutputColourAudit();put(absent);
 assert.throws(()=>absent.ready(),/not available at startup/);
});

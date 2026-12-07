import assert from 'node:assert/strict';

class SpsBits {
 private at=0;
 constructor(private readonly bytes:Buffer){}
 read(bits:number){
  assert(this.at+bits<=8*this.bytes.length,'Truncated AVC SPS');
  let value=0;
  while(bits-->0){value=value*2+((this.bytes[this.at>>>3]>>>(7-(this.at&7)))&1);this.at++;}
  return value;
 }
 ue(){
  let zeros=0;
  while(!this.read(1))assert(++zeros<=24,'AVC SPS code too long');
  return 2**zeros-1+this.read(zeros);
 }
 se(){const n=this.ue();return n&1?(n+1)/2:-n/2;}
}

export function avcSpsColour(sps:Buffer){
 assert.equal(sps[0]&31,7);
 const data=Buffer.allocUnsafe(sps.length);
 let length=0,zeros=0;
 for(const byte of sps.subarray(1)){
  if(zeros===2&&byte===3){zeros=0;continue;}
  data[length++]=byte;
  zeros=byte===0?zeros+1:0;
 }
 const b=new SpsBits(data.subarray(0,length));
 const profile=b.read(8);b.read(16);b.ue();
 assert([66,77,100].includes(profile),'Unexpected HDR output AVC profile');
 if(profile===100){
  const chroma=b.ue();
  assert.equal(chroma,1,'HDR output must be AVC 4:2:0');
  assert.equal(b.ue(),0,'HDR output must be 8-bit AVC');
  assert.equal(b.ue(),0,'HDR output must be 8-bit AVC');
  b.read(1);
  if(b.read(1))for(let i=0;i<8;i++)if(b.read(1)){
   let last=8,next=8;
   for(let j=0;j<(i<6?16:64);j++){
    if(next)next=(last+b.se()+256)%256;
    last=next||last;
   }
  }
 }
 b.ue(); // log2_max_frame_num_minus4
 const poc=b.ue();
 if(poc===0)b.ue();
 else if(poc===1){
  b.read(1);b.se();b.se();
  const cycles=b.ue();
  assert(cycles<=255,'AVC SPS picture order cycle out of bounds');
  for(let i=0;i<cycles;i++)b.se();
 }else assert.equal(poc,2);
 b.ue();b.read(1);b.ue();b.ue();
 if(!b.read(1))b.read(1);
 b.read(1);
 if(b.read(1))for(let i=0;i<4;i++)b.ue();
 if(!b.read(1))return; // VUI
 if(b.read(1)&&b.read(8)===255)b.read(32);
 if(b.read(1))b.read(1);
 if(!b.read(1))return; // video_signal_type_present_flag
 b.read(3);
 const fullRange=b.read(1)===1;
 if(!b.read(1))return; // colour_description_present_flag
 return {fullRange,primaries:b.read(8),transfer:b.read(8),matrix:b.read(8)};
}

const startCode=Buffer.from([0,0,1]);
const PREFIX_LIMIT=65536;
const VIDEO_PID=256;

/** Inspect only the Annex B prefix up to the first VCL of each product video PES.
 * Read every emitted SPS directly from the TS already passing through the server. */
export class HdrOutputColourAudit {
 private prefix=Buffer.alloc(0);
 private search=0;
 private nal=-1;
 private waiting=false;
 private lastVerified?:Buffer;
 private headers=0;

 feed(ts:Buffer){
  if((((ts[1]&31)<<8)|ts[2])!==VIDEO_PID||!(ts[3]&16))return;
  let at=ts[3]&32?5+ts[4]:4;
  if(at>=ts.length)return;
  if(ts[1]&64){
   assert(!this.waiting,'Incomplete HDR output AVC access-unit prefix');
   assert(ts.length-at>=9&&ts.readUIntBE(at,3)===1,'HDR output video PES header is unavailable');
   at+=9+ts[at+8];
   assert(at<=ts.length,'Unexpected fragmented HDR output PES header');
   this.waiting=true;
   this.prefix=Buffer.alloc(0);
   this.search=0;
   this.nal=-1;
  }
  if(!this.waiting)return;
  this.prefix=Buffer.concat([this.prefix,ts.subarray(at)]);
  assert(this.prefix.length<=PREFIX_LIMIT,'HDR output AVC prefix exceeds audit bound');
  while(true){
   const boundary=this.prefix.indexOf(startCode,this.search);
   if(boundary<0||boundary+3>=this.prefix.length){
    this.search=Math.max(this.search,this.prefix.length-3);
    return;
   }
   if(this.nal>=0&&(this.prefix[this.nal]&31)===7){
    let end=boundary;
    while(end>this.nal+1&&this.prefix[end-1]===0)end--;
    this.verify(this.prefix.subarray(this.nal,end));
   }
   this.nal=boundary+3;
   this.search=this.nal+1;
   const type=this.prefix[this.nal]&31;
   if(type>=1&&type<=5){
    this.waiting=false;
    this.prefix=Buffer.alloc(0);
    return;
   }
  }
 }

 private verify(sps:Buffer){
  if(!this.lastVerified?.equals(sps)){
   const colour=avcSpsColour(sps);
   assert(colour,'HDR output AVC SPS colour description missing');
   assert.deepEqual(colour,{fullRange:false,primaries:1,transfer:1,matrix:1},'HDR output AVC SPS must declare BT.709 Limited');
   this.lastVerified=Buffer.from(sps);
  }
  this.headers++;
 }

 ready(){assert(this.headers>0,'HDR output AVC SPS not available at startup');}
 finish(){
  this.ready();
  assert(!this.waiting,'Incomplete HDR output AVC access-unit prefix at EOF');
  return {verifiedSps:this.headers};
 }
}

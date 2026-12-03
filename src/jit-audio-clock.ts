import assert from 'node:assert/strict';

/** Container timestamp quantization is not an audio sample-rate change.
 * Reject real gaps/drift before placing continuous decoded samples on their clock. */
export class JitAudioClock {
  private first?:number;
  samples=0;frames=0;maxErrorSeconds=0;
  constructor(readonly sampleRate:number,readonly toleranceSeconds:number){assert.ok(sampleRate>0&&toleranceSeconds>0&&toleranceSeconds<=.003);}
  push(seconds:number,samples:number,rate:number){
    assert.ok(Number.isFinite(seconds)&&Number.isSafeInteger(samples)&&samples>0&&rate===this.sampleRate,'Invalid source audio clock');
    this.first??=seconds;
    const error=Math.abs(seconds-(this.first+this.samples/this.sampleRate));
    this.maxErrorSeconds=Math.max(this.maxErrorSeconds,error);
    assert.ok(error<=this.toleranceSeconds+1e-6,'Source audio gap/drift exceeds timestamp quantization tolerance');
    this.samples+=samples;this.frames++;
  }
}

/** Check the AAC-LC metadata recovery case without trusting packet duration
 * to describe decoded samples. This opening sample can reject a known gap;
 * successful samples still require the streaming clock audit. */
export function inspectAacOpeningClock(csv:string,sampleRate:number,timeBase:string){
 const [num,den]=timeBase.split('/').map(Number),secondsPerTick=num/den;
 if(!(secondsPerTick>0))return 'AAC opening time base unavailable';
 const clock=new JitAudioClock(sampleRate,Math.max(2/sampleRate,Math.min(.003,2*secondsPerTick)));
 try{
  for(const line of csv.trim().split(/\r?\n/)){
   const fields=/^(-?\d+),(\d+)$/.exec(line);
   if(!fields)return 'AAC opening PTS or decoded sample count unavailable';
   clock.push(Number(fields[1])*secondsPerTick,Number(fields[2]),sampleRate);
  }
 }catch(error){return error instanceof Error?error.message:String(error);}
 if(clock.frames<2)return 'AAC opening clock observation incomplete';
}

/** Bound a single clock discontinuity to the range handled by live A/V
 * alignment. Apply the same limit before swresample can allocate silence. */
export const AVC_AUDIO_REPAIR_WINDOW_SECONDS=.25;
export function avcAudioNormalization(toleranceSeconds:number){
 assert.ok(toleranceSeconds>0&&toleranceSeconds<=.003);
 const repairLimit=''+AVC_AUDIO_REPAIR_WINDOW_SECONDS+'*SR';
 return `aformat=sample_fmts=fltp,asettb=1/sr,ashowinfo@input_avc_clock,asetpts='st(0,ld(1));st(1,NB_SAMPLES);st(2,PTS-PREV_INPTS-ld(0));if(eq(N,0),PTS,PREV_OUTPTS+ld(0)+if(lte(abs(ld(2)),${repairLimit}),ld(2),0))',aresample=48000:async=1:min_comp=${toleranceSeconds}:min_hard_comp=${toleranceSeconds}:max_soft_comp=0,aformat=sample_fmts=flt:channel_layouts=stereo`;
}
export class AvcInputAudioAudit {
 private previous?:{pts:number;samples:number;rate:number};
 frames=0; gaps=0; overlaps=0; maxGapSeconds=0;maxOverlapSeconds=0;
 constructor(readonly toleranceSeconds:number){}
 push(ordinal:number,pts:number,rate:number,samples:number){
  assert.ok(ordinal===this.frames&&Number.isSafeInteger(pts)&&samples>0&&rate>0,'Invalid native input audio clock');
  if(this.previous){
   assert.ok(rate===this.previous.rate&&pts>this.previous.pts,'Input audio clock restarted or reversed');
   const gap=(pts-this.previous.pts-this.previous.samples)/rate;
   assert.ok(Math.abs(gap)<=AVC_AUDIO_REPAIR_WINDOW_SECONDS,'Audio clock discontinuity exceeds the live repair window');
   if(gap>this.toleranceSeconds){this.gaps++;this.maxGapSeconds=Math.max(gap,this.maxGapSeconds);}
   if(gap < -this.toleranceSeconds){this.overlaps++;this.maxOverlapSeconds=Math.max(-gap,this.maxOverlapSeconds);}
  }
  this.frames++;
  this.previous={pts,rate,samples};
 }
}

/** A bounded decoder sample can establish that an AAC clock warning is
 * reparable. All decoded frames are still checked when serving the media. */
export function recoverableAudioOpening(csv:string,sampleRate:number,timeBase:string){
 const [num,den]=timeBase.split('/').map(Number);
 const secondsPerTick=num/den;
 if(!(secondsPerTick>0&&sampleRate>0))return false;
 const audit=new AvcInputAudioAudit(Math.max(2/48000,Math.min(.003,2*secondsPerTick)));
 try{
  for(const line of csv.trim().split(/\r?\n/)){
   const fields=/^(-?\d+),(\d+)$/.exec(line);
   if(!fields)return false;
   audit.push(audit.frames,Math.round(Number(fields[1])*secondsPerTick*sampleRate),sampleRate,Number(fields[2]));
  }
 }catch{return false;}
 return audit.frames>=2;
}

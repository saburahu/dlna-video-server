import assert from 'node:assert/strict';

export type VideoFrameSurface = 'vulkan' | 'amf' | 'cuda' | 'qsv' | 'd3d11';
export type ResizedYuvSurface = 'p010le' | 'nv12';

export type HardwareVideoInput =
 | {surface:'vulkan'|'cuda'; device:string}
 | {surface:'amf'}
 | {surface:'qsv'|'d3d11'; device:string};

export function hardwareVideoInputArguments(input:HardwareVideoInput):string[] {
 const {surface}=input;
 if(surface==='amf')return ['-hwaccel',surface,'-hwaccel_output_format',surface];
 if(surface==='d3d11')return ['-init_hw_device',`d3d11va=${input.device}:0`,
  '-hwaccel','d3d11va','-hwaccel_device',input.device,'-hwaccel_output_format',surface];
 return ['-init_hw_device',
  surface==='qsv'?`qsv=${input.device}:hw,child_device_type=d3d11va`:`${surface}=${input.device}:0`,
  '-filter_hw_device',input.device,'-hwaccel',surface,'-hwaccel_device',input.device,'-hwaccel_output_format',surface];
}

export function amfResize(width:number,height:number,surface:ResizedYuvSurface):string {
 assert.ok(Number.isSafeInteger(width)&&width>0&&width%2===0&&Number.isSafeInteger(height)&&height>0&&height%2===0);
 return `vpp_amf=w=${width}:h=${height}:format=${surface}`;
}

/** Decorate only the video input and graph. Clock, audio and mux arguments stay with the existing recipe. */
export function withHardwareVideoStage(base:readonly string[],input:HardwareVideoInput,graph:(original:string)=>string):string[] {
 const args=[...base],inputOffset=args.indexOf('-copyts'),filterOffset=args.indexOf('-vf')+1;
 assert.ok(inputOffset>=0&&filterOffset>inputOffset&&filterOffset<args.length);
 args[filterOffset]=graph(args[filterOffset]);
 args.splice(inputOffset,0,...hardwareVideoInputArguments(input));
 return args.includes('-nostats')?args:['-nostats',...args];
}

/** Bounded SDR comparison envelope. Codec capability is proved separately on the host. */
export function sdrResizeTrialSurface(facts:{codec:string;profile:string;pixelFormat:string;width:number;height:number;progressive:boolean;limitedBt709:boolean;squarePixels:boolean;rotated:boolean}):ResizedYuvSurface|undefined {
 if(!facts.progressive||!facts.limitedBt709||!facts.squarePixels||facts.rotated||facts.width!==3840||facts.height!==2160)return;
 if(facts.codec==='hevc'&&facts.profile==='Main 10'&&facts.pixelFormat==='yuv420p10le')return 'p010le';
 if(facts.pixelFormat==='yuv420p'&&(facts.codec==='hevc'&&facts.profile==='Main'||facts.codec==='h264'&&['Baseline','Constrained Baseline','Main','High'].includes(facts.profile)))return 'nv12';
}

/** Explicit lab invocation. Product admission and automatic selection are independent. */
export function sdrHardwareArguments(base:readonly string[],input:HardwareVideoInput,surface:ResizedYuvSurface):string[] {
 const cpuScale='scale=1920:1080:flags=lanczos';
 return withHardwareVideoStage(base,input,filter=>{
  assert.ok(filter.includes(cpuScale),'Trial requires the ordinary fit-to-1080 SDR filter');
  assert.ok(!/libplacebo=|transpose=|flip|bwdif=|in_range=/.test(filter),'Trial does not replace geometry or colour normalization');
  if(input.surface==='d3d11'){
   const audit='showinfo=checksum=0,';
   assert.ok(filter.startsWith(audit),'D3D11VA trial requires one input cadence audit');
   return audit+'hwdownload,format='+surface+','+filter.slice(audit.length);
  }
  let scale:string;
  let download:string;
  switch(input.surface){
   case 'amf':
    scale=amfResize(1920,1080,surface);
    download=surface;
    break;
   case 'cuda':
    scale='scale_cuda=w=1920:h=1080:format=nv12:interp_algo=lanczos';
    download='nv12';
    break;
   case 'qsv':
    scale='vpp_qsv=w=1920:h=1080:format=nv12';
    download='nv12';
    break;
   case 'vulkan':
    scale='libplacebo=w=1920:h=1080:format=yuv420p:upscaler=lanczos:downscaler=lanczos:peak_detect=0:dither_temporal=0';
    download='yuv420p';
    break;
  }
  return filter.replace(cpuScale,scale+',hwdownload,format='+download);
 });
}

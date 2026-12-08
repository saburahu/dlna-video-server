import type {JitVideoExecution} from './jit-video-arguments.js';

export class JitHardwareInitializationError extends Error {
 constructor(readonly backend:string,cause:Error){
  super(cause.message,{cause});
  this.name='JitHardwareInitializationError';
 }
}

/** Require positive device-initialization evidence for the selected route.
 * Unsupported inputs, bad options and output audits must keep their errors. */
export function sdrHardwareInitializationFailure(execution:JitVideoExecution,args:readonly string[],stderr:string):string|undefined {
 if(execution.kind!=='sdr')return;
 const device=args[args.indexOf('-init_hw_device')+1];
 if(execution.decode && args.includes('-init_hw_device') && device &&
    stderr.includes(`Failed to set value '${device}' for option 'init_hw_device'`) &&
    /Device creation failed: -\d+/.test(stderr))return execution.decode.input.surface;
 if(execution.encode==='nvenc-b1' && /\[h264_nvenc @ [^\]]+\][^\r\n]*(?:Cannot load (?:nvcuda\.dll|libcuda\.so)|No capable devices found|OpenEncodeSessionEx failed)/i.test(stderr))return 'nvenc';
}

export async function runJitVideoAttempts<T>(
 execution:JitVideoExecution, response:{headersSent:boolean;destroyed:boolean},
 run:(selected:JitVideoExecution,attempt:number)=>Promise<T>,
 onFallback:(error:JitHardwareInitializationError)=>void
):Promise<T>{
 try{return await run(execution,1);}
 catch(error){
  if(!(error instanceof JitHardwareInitializationError)||response.headersSent||response.destroyed)throw error;
  onFallback(error);
  return await run({kind:'software'},2);
 }
}

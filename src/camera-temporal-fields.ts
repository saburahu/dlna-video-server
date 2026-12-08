import {execute,ffmpeg} from './prepare-executor.js';
import type {Fingerprint} from './playback-shadow.js';

export type CameraFieldObservation={state:'observed';order:'tff'|'bff';pictures:number}|
    {state:'unconfirmed';reason:'log'|'timing'|'order-or-repeats'|'motion'|'decode'};

const fieldSeconds=1001/60000;
const samplePixels=160*90;

export function assessCameraFields(log:string,gray:Buffer):CameraFieldObservation {
    const pictures=gray.length/samplePixels;
    const times=[...log.matchAll(/\bn:\s*(\d+)\s+pts:\s*-?\d+\s+pts_time:\s*(-?[\d.e+-]+)\b/g)];
    const orders=[...log.matchAll(/Multi frame detection:\s*TFF:\s*(\d+)\s*BFF:\s*(\d+)\s*Progressive:\s*(\d+)\s*Undetermined:\s*(\d+)/g)].at(-1);
    const repeated=[...log.matchAll(/Repeated Fields:\s*Neither:\s*(\d+)\s*Top:\s*(\d+)\s*Bottom:\s*(\d+)/g)].at(-1);
    if(!orders||!repeated||!Number.isInteger(pictures)||pictures<120||pictures>190||
        times.length!==pictures||times.some((row,index)=>Number(row[1])!==index)){
        return {state:'unconfirmed',reason:'log'};
    }
    const stamps=times.map(row=>Number(row[2]));
    if(stamps.some((time,index)=>!Number.isFinite(time)||index>0&&
        Math.abs(time-stamps[index-1]-fieldSeconds)>.001)){
        return {state:'unconfirmed',reason:'timing'};
    }
    const [tff,bff,progressive,undetermined]=orders.slice(1).map(Number);
    const [neither,top,bottom]=repeated.slice(1).map(Number);
    const count=tff+bff+progressive+undetermined;
    if(Math.abs(pictures-2*count)>4||Math.max(tff,bff)<.97*count||
        Math.abs(count-neither-top-bottom)>2||top+bottom>.02*count){
        return {state:'unconfirmed',reason:'order-or-repeats'};
    }
    // Compare consecutive bobbed luma at a reduced resolution to attenuate
    // differences caused just by interpolation of the other field's lines.
    const transitions:[number[],number[]]=[[],[]];
    for(let n=3;n<pictures-3;n++){
        let sum=0;
        const offset=n*samplePixels,previous=offset-samplePixels;
        for(let i=0;i<samplePixels;i++)sum+=Math.abs(gray[offset+i]-gray[previous+i]);
        transitions[n%2].push(sum/samplePixels);
    }
    const median=([a,b]:[number[],number[]])=>[a,b].map(row=>row.sort((x,y)=>x-y)[Math.floor(row.length/2)]);
    const [within,across]=median(transitions);
    if(Math.min(within,across)<1||Math.min(within,across)<.65*Math.max(within,across)){
        return {state:'unconfirmed',reason:'motion'};
    }
    return {state:'observed',order:tff>bff?'tff':'bff',pictures};
}

export function createCameraFieldObserver(){
    const cache=new Map<string,CameraFieldObservation>();
    return async (source:Fingerprint,signal?:AbortSignal):Promise<CameraFieldObservation>=>{
        const key=JSON.stringify(source);
        const previous=cache.get(key);
        if(previous)return previous;
        try{
            const result=await execute(ffmpeg(),[
                '-hide_banner','-nostdin','-nostats','-xerror','-threads','4','-t','3','-i',source.path,
                '-map','0:v:0','-an','-sn','-dn','-filter_threads','1',
                '-vf','idet,bwdif=mode=send_field:parity=auto:deint=all,scale=160:90:flags=area,format=gray,showinfo=checksum=0',
                '-fps_mode','passthrough','-c:v','rawvideo','-f','rawvideo','pipe:1',
            ],{encoding:'buffer',timeout:6000,maxBuffer:4*1024*1024,windowsHide:true,signal});
            const evidence=assessCameraFields(result.stderr.toString('utf8'),result.stdout);
            if(cache.size>=128)cache.delete(cache.keys().next().value!);
            cache.set(key,evidence);
            return evidence;
        }catch{
            signal?.throwIfAborted();
            return {state:'unconfirmed',reason:'decode'};
        }
    };
}

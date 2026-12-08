import assert from 'node:assert/strict';
import {HDR_AMF_RECIPE, HDR_VULKAN_RECIPE, hdrAmfArguments, hdrVulkanArguments, type HdrAcceleration} from './hdr-jit-pipeline.js';
import {sdrHardwareArguments, type HardwareVideoInput, type ResizedYuvSurface} from './video-processing-stage.js';

export type JitVideoExecution =
    | {kind:'software'}
    | {kind:'hdr'; acceleration:HdrAcceleration; encode?:'nvenc-b1'}
    | {kind:'sdr'; decode?:{input:HardwareVideoInput; surface:ResizedYuvSurface}; encode?:'nvenc-b1'};

export function sdrEncoderSelection(preference:string|undefined, options:{
    avc5994:boolean;
    sdr:boolean;
    nvencAvailable:boolean;
}):{encoder:'libx264'|'h264_nvenc'; reason:string} {
    if(preference!=='nvenc') return {encoder:'libx264',reason:'software default'};
    if(!options.sdr||!options.avc5994) return {encoder:'libx264',reason:'current output contract is outside the SDR AVC 59.94p configuration'};
    if(!options.nvencAvailable) return {encoder:'libx264',reason:'NVENC initialization check failed or encoder unavailable'};
    return {encoder:'h264_nvenc',reason:'explicit host preference for the SDR AVC 59.94p configuration'};
}

export function jitEncoderArguments(base:readonly string[], execution:JitVideoExecution):string[] {
    const result=execution.kind==='hdr'
        ? execution.acceleration===HDR_AMF_RECIPE?hdrAmfArguments(base):hdrVulkanArguments(base)
        : execution.kind==='sdr'&&execution.decode
            ?sdrHardwareArguments(base,execution.decode.input,execution.decode.surface):[...base];
    if(execution.kind!=='software'&&execution.encode==='nvenc-b1'){
        assert.ok(execution.kind==='sdr'||execution.acceleration===HDR_VULKAN_RECIPE,'NVENC HDR comparison requires the direct Vulkan stage');
        const expect=(flag:string,value:string)=>{
            const i=result.indexOf(flag);
            assert.ok(i>=0&&result[i+1]===value,`NVENC trial requires ${flag} ${value}`);
            return i+1;
        };
        const codec=expect('-c:v','libx264');
        const preset=expect('-preset','veryfast');
        expect('-profile:v','high');
        expect('-level:v','4.2');
        expect('-bf','1');
        expect('-refs','2');
        expect('-g','120');
        expect('-enc_time_base:v','1001/60000');
        const parameters=result.indexOf('-x264-params');
        assert.ok(parameters>=0&&result[parameters+1]?.includes('nal-hrd=vbr'),'NVENC requires the AVC B1 rate-control recipe');
        result[codec]='h264_nvenc';
        result[preset]='p5';
        result.splice(parameters,2,'-dpb_size','2','-rc','vbr','-rc-lookahead','12','-b_adapt','0','-no-scenecut','1',
            '-b_ref_mode','disabled','-aud','1','-forced-idr','1');
    }
    return result.includes('-nostats')?result:['-nostats',...result];
}

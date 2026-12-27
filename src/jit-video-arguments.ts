import {AVC_5994_JIT} from './avc-5994-jit.js';
import assert from 'node:assert/strict';
import {hdrExecutionRoute,type HdrHostCapability,type HdrNormalizationPlan} from './hdr-normalization.js';
import {HDR_VT_RECIPE,hdrVideoToolboxArguments,HDR_AMF_RECIPE, HDR_VULKAN_RECIPE, hdrAmfArguments, hdrVulkanArguments, hdrCpuVulkanArguments, type HdrAcceleration} from './hdr-jit-pipeline.js';
import {sdrHardwareArguments, type HardwareVideoInput, type ResizedYuvSurface} from './video-processing-stage.js';

export type JitVideoExecution =
    | {kind:'software'}
    | {kind:'hdr-pipe'|'hdr-single'}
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

/** Resolve the render/encode stages once for the request. Delivery and
 * startup recovery consume the same selected execution plan. */
export function selectJitVideoExecution(options:{
    hdr?:HdrNormalizationPlan;
    hdrHost?:HdrHostCapability;
    avcFrameRate?:string;
    mpeg2:boolean;
    sdrExecution?:Extract<JitVideoExecution,{kind:'sdr'}>;
    encoderPreference?:string;
    nvencAvailable:boolean;
}) {
    const sdr=!options.hdr&&!options.mpeg2;
    assert.ok(!options.sdrExecution||sdr,'Explicit SDR rendering only applies to AVC SDR');
    const hdrRoute=hdrExecutionRoute(options.hdrHost,options.hdr,options.avcFrameRate);
    const encoderSelection=sdrEncoderSelection(options.encoderPreference,{
        avc5994:options.avcFrameRate==='60000/1001',sdr,nvencAvailable:options.nvencAvailable
    });
    const execution:JitVideoExecution=hdrRoute
        ?hdrRoute.acceleration?{kind:'hdr',acceleration:hdrRoute.acceleration}:{kind:hdrRoute.recipe==='vulkan-cpu-single-process'?'hdr-single':'hdr-pipe'}
        :encoderSelection.encoder==='h264_nvenc'?{...options.sdrExecution,kind:'sdr',encode:'nvenc-b1'}
        :options.sdrExecution??{kind:'software'};
    return {execution,hdrRoute,encoderSelection};
}

export function jitEncoderArguments(base:readonly string[], execution:JitVideoExecution):string[] {
    const result=execution.kind==='hdr'
        ? execution.acceleration===HDR_VT_RECIPE?hdrVideoToolboxArguments(base)
        : execution.acceleration===HDR_AMF_RECIPE?hdrAmfArguments(base):hdrVulkanArguments(base)
        : execution.kind==='hdr-single'?hdrCpuVulkanArguments(base)
        : execution.kind==='sdr'&&execution.decode
            ?sdrHardwareArguments(base,execution.decode.input,execution.decode.surface):[...base];
    if((execution.kind==='sdr'||execution.kind==='hdr')&&execution.encode==='nvenc-b1'){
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
        // NVENC keeps its original IDR cadence. PIR and the opening IDR are x264-only.
        result[expect('-g',String(AVC_5994_JIT.gop))]='120';
        if(result.includes('-force_key_frames')){
            result.splice(expect('-force_key_frames',`expr:eq(n,${AVC_5994_JIT.openingIdrFrame})`)-1,2);
            result.splice(expect('-forced-idr','1')-1,2);
        }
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

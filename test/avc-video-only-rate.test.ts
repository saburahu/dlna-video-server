import {test} from 'node:test';
import assert from 'node:assert/strict';
import {avcHighRateCandidate,avcHighRateEligible} from '../src/compatible-container-cfr.js';
import {classifyDisplayCadence} from '../src/display-cadence.js';

test('high-rate AVC uses video cadence independently of the number of available audio tracks',()=>{
    const video={codec_type:'video',codec_name:'hevc',pix_fmt:'yuv420p10le',width:3840,height:2160,
        color_range:'tv',color_space:'bt709',color_primaries:'bt709',color_transfer:'bt709',
        field_order:'progressive',r_frame_rate:'60000/1001',avg_frame_rate:'60000/1001'};
    const audio={codec_type:'audio',codec_name:'aac'};
    for(const format_name of ['mov,mp4,m4a,3gp,3g2,mj2','matroska,webm']){
        const format={format_name};
        assert(avcHighRateCandidate({format,streams:[video]}));
        assert(avcHighRateCandidate({format,streams:[video,audio]}));
        const secondAudio={codec_type:'audio',codec_name:'opus'};
        const multiple={format,streams:[video,audio,secondAudio]};
        assert(avcHighRateCandidate(multiple));
        assert(!avcHighRateEligible(multiple));
        const displayCadence=classifyDisplayCadence(Array.from({length:96},(_,i)=>({pts:i*1001/60000,progressive:true})));
        assert(avcHighRateEligible({...multiple,displayCadence}));
        assert(avcHighRateEligible({format,streams:[video],displayCadence}));
        assert(!avcHighRateCandidate({format,streams:[{...video,field_order:'tt'}]}));
    }
});

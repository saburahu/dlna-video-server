import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sdrHardwareArguments, hardwareVideoInputArguments} from '../src/video-processing-stage.js';

test('D3D11VA changes only decode and frame delivery to the existing SDR graph', () => {
    const decoder = {surface:'d3d11',device:'decode'} as const;
    const audit = 'showinfo=checksum=0,';
    const graph = audit+'fps=60000/1001:round=near,scale=1920:1080:flags=lanczos,format=yuv420p';
    const base = ['-nostats','-copyts','-ss','4','-i','test.mp4','-vf',graph,
        '-c:v','libx264','-c:a','aac','-muxrate','12000000','pipe:1'];
    for (const surface of ['p010le','nv12'] as const) {
        const result = sdrHardwareArguments(base,decoder,surface);
        const hardware = hardwareVideoInputArguments(decoder);
        assert.deepEqual(hardware,['-init_hw_device','d3d11va=decode:0','-hwaccel','d3d11va',
            '-hwaccel_device','decode','-hwaccel_output_format','d3d11']);
        assert.equal(result[result.indexOf('-vf')+1],audit+'hwdownload,format='+surface+','+graph.slice(audit.length));
        result[result.indexOf('-vf')+1]=graph;
        result.splice(1,hardware.length);
        assert.deepEqual(result,base);
    }
    assert.throws(() => sdrHardwareArguments(base.map(a=>a===graph?graph.slice(audit.length):a),decoder,'p010le'),
        /one input cadence audit/);
});

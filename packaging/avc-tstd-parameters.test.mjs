import assert from 'node:assert/strict';
import {test} from 'node:test';
import {avcTransportParameters, TransportScopeError} from './avc-tstd-parameters.mjs';

test('derives Annex A leak parameters from the signalled level without a High-only guard', () => {
    const nalHrd = {rate: 10_000_000, capacity: 10_000_000};
    const main = avcTransportParameters({profile:77, level:40, nalHrd});
    const high = avcTransportParameters({profile:100, level:42, nalHrd});
    assert.deepEqual([main.leakRate, main.maxTransportCpb, main.mbBytes], [24_000_000, 30_000_000, 2_516_000]);
    assert.deepEqual([high.leakRate, high.maxTransportCpb, high.mbBytes], [60_000_000, 75_000_000, 8_165_000]);
    assert.equal(main.rate, high.rate);
});

test('inferred NAL rate and transport CPB remain distinguishable from signalled HRD', () => {
    const main = avcTransportParameters({profile:77,level:40});
    const high = avcTransportParameters({profile:100,level:42});
    assert.deepEqual([main.rate, main.capacity, main.hrdSignalled], [24_000_000, 30_000_000, false]);
    assert.deepEqual([high.rate, high.capacity, high.hrdSignalled], [75_000_000, 75_000_000, false]);
    assert.throws(() => avcTransportParameters({profile:110,level:42}), TransportScopeError);
    assert.throws(() => avcTransportParameters({profile:77,level:40,nalHrd:{rate:1,capacity:NaN}}), TransportScopeError);
});

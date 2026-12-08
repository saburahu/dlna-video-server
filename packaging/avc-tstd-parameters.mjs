// H.222.0 (08/2018) 2.14.3.1, AVC Annex A leak model.
// H.264 Tables A-1/A-2 supply the level limits and implicit NAL bit rate.
const levels = {40: [20000, 25000], 42: [50000, 62500]};
const nalFactors = {66: 1200, 77: 1200, 88: 1200, 100: 1500};

export class TransportScopeError extends Error {}

export function avcTransportParameters({profile, level, nalHrd}) {
    const limits = levels[level], nalFactor = nalFactors[profile];
    if (!limits || !nalFactor) throw new TransportScopeError(`AVC profile ${profile} level ${level} outside this leak model`);
    const [maxBr, maxCpb] = limits;
    const leakRate = 1200 * maxBr;
    const maxTransportCpb = 1200 * maxCpb;
    const rate = nalHrd?.rate ?? nalFactor * maxBr;
    const capacity = nalHrd?.capacity ?? maxTransportCpb;
    if (!Number.isSafeInteger(rate) || rate <= 0 || !Number.isSafeInteger(capacity) || capacity <= 0) {
        throw new TransportScopeError('Cannot establish NAL bitrate and CPB size');
    }
    // Report an out-of-scope transport CPB rather than running negative MB capacity.
    if (capacity > maxTransportCpb) throw new TransportScopeError(`NAL CPB ${capacity} exceeds transport model bound ${maxTransportCpb}`);
    return {profile, level, rate, capacity, hrdSignalled: Boolean(nalHrd), leakRate, maxTransportCpb,
        mbBytes: (Math.max(leakRate, 2_000_000) * (0.004 + 1 / 750) + maxTransportCpb - capacity) / 8};
}

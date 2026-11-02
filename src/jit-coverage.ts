/** Diagnostic coverage only: packet endpoints do not prove source content preservation.
 * Unknown frame duration, legitimate short tracks and VFR remain unverified. */
export function streamCoverage(stream:{kind:'video'|'audio';first?:number;last?:number;count:number;unitDuration?:number},start:number,end:number){
 const finite=Number.isFinite(stream.first)&&Number.isFinite(stream.last);
 const invalid=!Number.isFinite(start)||!Number.isFinite(end)||end<=start||!Number.isSafeInteger(stream.count)||stream.count<0||stream.count>0&&(!finite||stream.last!<stream.first!);
 const observedEnd=finite&&stream.unitDuration!==undefined?stream.last!+stream.unitDuration:undefined;
 return {...stream,requested:{start,end},observedEnd,status:invalid?'invalid' as const:'unverified' as const,contentPreservation:'not-proven' as const,missingEvidence:stream.kind==='video'?['source presentation coverage','last picture duration','source/output picture correspondence']:['independent source sample correspondence'],scope:'shadow observation; existing endpoint and clock gates remain authoritative'};
}

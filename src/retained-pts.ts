import {headerFrameRate,singleVideo} from './display-cadence.js';

/** Half a corroborated input tick is the largest rounding uncertainty that
 * can be assigned to a frame. Millisecond or finer timestamps were verified. */
export function retainedPtsCorrection(probe:any):number {
 const video=singleVideo(probe);
 if(video?.field_order!=='progressive'||video.time_base!==probe?.displayCadence?.decodedTimeBase)return 0;
 const tick=headerFrameRate(video.time_base);
 return tick!==undefined&&tick<=.001 ? Math.floor(tick*45000) : 0;
}

export function retainedPresentationTimestamp(pts:number,previous:number|undefined,minimum:number,correction:number){
 const output=previous===undefined?pts:Math.max(pts,previous+minimum);
 return output-pts<=correction?output:undefined;
}

/** Both filters use the same state and projection. select drops a picture
 * only when its bounded output timestamp cannot fit the removal interval. */
export function retainedPtsProjectionFilter(minimum:number,correction:number,endTicks:number,anchor?:{pts:number;lastRetainedTimestamp?:number}){
 const seed=anchor?.lastRetainedTimestamp;
 const initial=seed===undefined?'pts':`max(pts,${seed}+${minimum})`;
 const projected=`if(ld(0),max(pts,ld(1)+${minimum}),${initial})`;
 const gate=anchor?`gte(pts,${anchor.pts})*`:'';
 const select=`st(2,${projected});if(${gate}lte(ld(2)-pts,${correction})*lt(ld(2),${endTicks}),st(1,ld(2));st(0,1),0)`;
 const first=seed===undefined?'PTS':`max(PTS,${seed}+${minimum})`;
 const setpts=`if(isnan(PREV_OUTPTS),${first},max(PTS,PREV_OUTPTS+${minimum}))`;
 return `settb=1/90000,select='${select}',setpts='${setpts}'`;
}

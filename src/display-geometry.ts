import type {MovDisplayHeader} from './mov-display-header.js';
/** Bounded metadata facts. Only verified right-angle rotations, never reflection/perspective/crop. */
export interface DisplayGeometry {
 version:'right-angle-display-v1'; rotation:0|90|180|270; filters:string[]; explicitCrop?:true;
 codedWidth?:number; codedHeight?:number; imageWidth:number;imageHeight:number; sar:[number,number]; displayWidth:number; displayHeight:number; displayDar:number;
 matrix:number[]; scope:'header geometry; no cadence/color/receiver proof';
}
export function displayGeometry(video:any,header?:MovDisplayHeader):{plan?:DisplayGeometry;issue?:string}{
 const list=video?.side_data_list?.filter((s:any)=>s.side_data_type==='Display Matrix')??[],tag=video?.tags?.rotate;
 if(!list.length)return tag!==undefined&&Number(tag)!==0?{issue:'rotation-without-display-matrix'}:{};
 if(list.length!==1)return {issue:'multiple-display-matrices'};
 const side=list[0],rows=String(side.displaymatrix??'').trim().split(/\r?\n/),matrix:number[]=[];
 for(const line of rows){const match=/^\s*[0-9a-fA-F]{8}:\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*$/.exec(line);if(!match)return {issue:'display-matrix-incomplete'};matrix.push(...match.slice(1).map(Number));}
 if(matrix.length!==9||!matrix.every(Number.isSafeInteger))return {issue:'display-matrix-incomplete'};
 const[a,b,u,c,d,v,x,y,w]=matrix;
 if(u!==0||v!==0||w!==1073741824)return {issue:'perspective-or-matrix-scale-unverified'};
 const patterns:[[number,number,number,number],0|90|180|270,string[]][]=[[[65536,0,0,65536],0,[]],[[0,65536,-65536,0],90,['transpose=clock']],[[0,-65536,65536,0],270,['transpose=cclock']],[[-65536,0,0,-65536],180,['hflip','vflip']]];
 const pattern=patterns.find(([p])=>p.every((value,i)=>value===[a,b,c,d][i]));if(!pattern)return {issue:'reflection-or-nonorthogonal-matrix-unverified'};
 const rotation=pattern[1],mod=(n:number)=>(n%360+360)%360;
 if(!Number.isFinite(side.rotation)||mod(-Number(side.rotation))!==rotation||tag!==undefined&&(!Number.isFinite(Number(tag))||mod(-Number(tag))!==rotation))return {issue:'rotation-matrix-metadata-conflict'};
 const width=video.width,height=video.height;if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<2||height<2)return {issue:'coded-geometry-unverified'};
 let sar:string[]|null=/^(\d+):(\d+)$/.exec(video.sample_aspect_ratio??'');if(header){if(header.issue||header.version!==1||header.width!==width||header.height!==height||!header.matrix||header.matrix.length!==9||header.matrix.some((n,i)=>n!==matrix[i]))return {issue:'container-display-header-conflict'};if(header.sar){if(sar&&Math.abs(Number(sar[1])/Number(sar[2])-header.sar[0]/header.sar[1])>1e-4)return {issue:'stream-container-sar-conflict'};if(!sar)sar=['',String(header.sar[0]),String(header.sar[1])];}}if(!sar||!(Number(sar[1])>0&&Number(sar[2])>0))return {issue:'sample-aspect-ratio-unverified'};
 const ratio=Number(sar[1])/Number(sar[2]);if(!Number.isFinite(ratio)||ratio<1/16||ratio>16)return {issue:'sample-aspect-ratio-unverified'};
 const dar=video.display_aspect_ratio&&/^(\d+):(\d+)$/.exec(video.display_aspect_ratio);if(dar&&Math.abs(Number(dar[1])/Number(dar[2])-width*ratio/height)>1e-4)return {issue:'sar-dar-conflict'};
 // tkhd translations are expressed in track coordinates, before rotation.
 const scaled=header?.uniformTrackScale===true;
 const trackW=scaled?header.trackWidth!:width,trackH=scaled?header.trackHeight!:height;
 if(scaled&&(!Number.isSafeInteger(trackW)||!Number.isSafeInteger(trackH)||trackW<=0||trackH<=0||trackW*height!==trackH*width||
    header.cleanAperture!=='full-sample-zero-offset'||ratio!==1))return {issue:'track-scale-unverified'};
 const tx=[0,a*trackW,c*trackH,a*trackW+c*trackH],ty=[0,b*trackW,d*trackH,b*trackW+d*trackH];
 if(!((x===0&&y===0)||(x===-Math.min(...tx)&&y===-Math.min(...ty))))return {issue:'matrix-translation-or-crop-unverified'};
 const crop=header?.centerCrop;
 if(crop){
  const reports=video.side_data_list.filter((s:any)=>s.side_data_type==='Frame Cropping');
  const dx=(width-crop.width)/2,dy=(height-crop.height)/2;
  if(reports.length!==1||reports[0].crop_left!==dx||reports[0].crop_right!==dx||
     reports[0].crop_top!==dy||reports[0].crop_bottom!==dy||ratio!==1||video.pix_fmt!=='yuvj420p'||
     video.codec_name!=='h264'||video.field_order!=='progressive')return {issue:'clean-aperture-stream-conflict'};
 }
 const sourceWidth=crop?.width??width,sourceHeight=crop?.height??height;
 const swap=rotation===90||rotation===270,displayWidth=swap?sourceHeight:sourceWidth*ratio,displayHeight=swap?sourceWidth*ratio:sourceHeight;
 const cropFilters=crop?['crop='+crop.width+':'+crop.height+':'+((width-crop.width)/2)+':'+((height-crop.height)/2)]:[];
 return {plan:{version:'right-angle-display-v1',rotation,...(crop?{explicitCrop:true as const}:{}),filters:[...cropFilters,`setsar=${sar[1]}/${sar[2]}`,...pattern[2]],codedWidth:video.coded_width,codedHeight:video.coded_height,imageWidth:width,imageHeight:height,sar:[Number(sar[1]),Number(sar[2])],displayWidth,displayHeight,displayDar:displayWidth/displayHeight,matrix,scope:'header geometry; no cadence/color/receiver proof'}};
}





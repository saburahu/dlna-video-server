import {spawnSync} from 'node:child_process';

// One HLG calibration image in memory. Decode through the same hardware
// surface and transfer used for playback before checking the tone response.
export function probeHlg(binary,spatial){
 const frame=Buffer.alloc(256*144*3);
 for(let i=0;i<frame.length/2;i++)
  frame.writeUInt16LE(i<256*144?64+Math.round(876*Math.floor(i%256/4)/63):512,2*i);
 const flags=['-hide_banner','-nostdin','-v','error'];
 const hevc=spawnSync(binary,[...flags,'-f','rawvideo','-pix_fmt','yuv420p10le','-s','256x144',
  '-colorspace','bt2020nc','-color_primaries','bt2020','-color_trc','arib-std-b67','-color_range','tv',
  '-i','pipe:0','-frames:v','1','-c:v','libx265','-profile:v','main10','-preset','ultrafast',
  '-x265-params','pools=none:frame-threads=1:qp=8:log-level=error','-f','hevc','pipe:1'],
  {timeout:5000,input:frame,maxBuffer:1024*1024});
 if(hevc.status!==0||!hevc.stdout.length)throw Error('HLG calibration unavailable');
 const args=[...flags,'-init_hw_device','vulkan=hdr:0','-filter_hw_device','hdr',
  '-hwaccel','videotoolbox','-hwaccel_output_format','videotoolbox_vld','-f','hevc','-i','pipe:0',
  '-vf','hwdownload,format=p010le,'+spatial,'-frames:v','1','-pix_fmt','yuv420p','-f','rawvideo','pipe:1'];
 const r=spawnSync(binary,args,{timeout:15000,input:hevc.stdout,maxBuffer:4*1024*1024});
 if(r.status!==0||r.stdout.length!==1920*1080*1.5)throw Error('HLG conversion unavailable: '+r.stderr?.toString().slice(0,300));
 const y=[0,16,32,48,63].map(x=>r.stdout[540*1920+x*30+15]);
 const neutral=r.stdout.subarray(1920*1080).every(v=>Math.abs(v-128)<=3);
 const [black,dark,mid,light,white]=y;
 if(!neutral||black<13||black>20||white<230||white>239||!(black<dark&&dark<mid&&mid<light&&light<white)||Math.abs(mid-127)<6)
  throw Error('HLG ramp outside expected SDR response');
 return {y,neutral};
}

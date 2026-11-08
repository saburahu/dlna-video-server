import {syntheticTs} from './ts-fixture.js';
import {sectionCrc} from '../src/arib-metadata.js';
/** Existing PCR fixture plus valid broadcast PSI, for tests that register NEW recordings. */
export function broadcastSyntheticTs(count=50000,rate=5000){
 const b=syntheticTs(count,rate);if(count<4)throw Error('Broadcast fixture needs four packets');
 for(const offset of [5,193]){const length=3+((b[offset+1]&15)<<8)+b[offset+2];b.writeUInt32BE(sectionCrc(b.subarray(offset,offset+length-4)),offset+length-4);}
 const pmt=Buffer.from([2,0xb0,23,0,1,0xc1,0,0,0xe1,0,0xf0,0,2,0xe1,0x11,0xf0,0,15,0xe1,0x12,0xf0,0,0,0,0,0]);pmt.writeUInt32BE(sectionCrc(pmt.subarray(0,-4)),pmt.length-4);b.fill(255,193,376);pmt.copy(b,193);
 const s=Buffer.from([0x42,0xb0,22,0,1,0xc1,0,0,0,4,255,0,1,0,0x80,5,0x48,3,1,0,0,0,0,0,0]);s.writeUInt32BE(sectionCrc(s.subarray(0,-4)),s.length-4);
 const p=b.subarray(3*188,4*188);p.fill(255);p[0]=71;p[1]=64;p[2]=17;p[3]=16;p[4]=0;s.copy(p,5);return b;
}

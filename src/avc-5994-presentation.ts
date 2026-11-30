import assert from 'node:assert/strict';
import {modularDelta} from './full-clocks.js';

const MODULUS = 2 ** 33;
const TICKS_PER_TWO_FRAMES = 3003;

/** Checks decode order and a bounded, contiguous display order on 90 kHz PES clocks. */
export class Avc5994Presentation {
  private decodeIndex = 0;
  private decodeTicks = 0;
  private lastDts?: number;
  private firstPts?: number;
  private firstOffset = 0;
  private nextDisplay = 0;
  private pending?: number;
  private lastDisplayTicks = 0;

  add(pts: number, dts: number) {
    const offset = modularDelta(pts, dts, MODULUS);
    assert.ok(offset <= 3004, 'AVC B1 presentation delay exceeds contract');
    if (this.lastDts === undefined) {
      this.firstPts = pts;
      this.firstOffset = offset;
    } else {
      this.decodeIndex++;
      const step = modularDelta(dts, this.lastDts, MODULUS);
      assert.ok(step === 1501 || step === 1502, 'AVC B1 DTS outside the 60000/1001 grid');
      this.decodeTicks += step;
      // Independently rounded encoder/mux clock origins can differ by one tick.
      assert.ok(Math.abs(2 * this.decodeTicks - TICKS_PER_TWO_FRAMES * this.decodeIndex) <= 2,
        'AVC B1 DTS outside the 60000/1001 grid');
    }
    this.lastDts = dts;

    // This remains relative to the first presented image across PES clock wrap.
    const displayTicks = this.decodeTicks + offset - this.firstOffset;
    const index = Math.round(2 * displayTicks / TICKS_PER_TWO_FRAMES);
    assert.ok(Math.abs(2 * displayTicks - TICKS_PER_TWO_FRAMES * index) <= 2,
      'AVC B1 PTS outside the 60000/1001 grid');
    assert.ok(index >= this.nextDisplay && index !== this.pending, 'Duplicate or late AVC B1 picture');
    assert.ok(index <= this.nextDisplay + 1, 'Missing picture or excessive AVC B1 reordering');
    if (index === this.nextDisplay) {
      this.nextDisplay++;
      if (this.pending === this.nextDisplay) {
        this.pending = undefined;
        this.nextDisplay++;
      }
    } else {
      this.pending = index;
    }

    this.lastDisplayTicks = Math.max(this.lastDisplayTicks, displayTicks);
    return this.firstPts! + this.lastDisplayTicks;
  }

  finish() {
    assert.ok(this.firstPts !== undefined && this.pending === undefined &&
      this.nextDisplay === this.decodeIndex + 1, 'Unfilled AVC B1 presentation slots at EOF');
  }
}

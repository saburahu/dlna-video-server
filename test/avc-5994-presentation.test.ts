import test from 'node:test';
import assert from 'node:assert/strict';
import {Avc5994Presentation} from '../src/avc-5994-presentation.js';

const wrap = 2 ** 33;
const grid = (n:number) => Math.round(n * 3003 / 2);
const tick = (origin:number,index:number) => (origin + grid(index)) % wrap;

test('B1 accepts decode-order PTS inversion and retains the last presentation clock across wrap', () => {
  const audit = new Avc5994Presentation();
  const origin = wrap - 2000;
  const last = [1,3,2,5,4].map((pts,dts) => audit.add(tick(origin,pts),tick(origin,dts))).at(-1);
  assert.equal(last, origin + grid(5));
  audit.finish();
});

test('B1 rejects malformed grids, repeated pictures, excessive delay and incomplete EOF', () => {
  const audit = () => {
    const result = new Avc5994Presentation();
    result.add(grid(1),0);
    return result;
  };
  assert.throws(() => audit().add(grid(2),1500), /DTS outside/);
  assert.throws(() => audit().add(grid(2)+3,grid(1)), /PTS outside/);
  assert.throws(() => audit().add(grid(1),grid(1)), /Duplicate/);
  assert.throws(() => audit().add(grid(4),grid(1)), /delay exceeds/);
  const incomplete = audit();
  incomplete.add(grid(3),grid(1));
  assert.throws(() => incomplete.finish(), /Unfilled/);
  const width = new Avc5994Presentation();
  width.add(0,0);
  assert.throws(() => width.add(grid(3),grid(1)), /excessive AVC B1 reordering/);
});

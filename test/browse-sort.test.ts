import test from 'node:test';
import assert from 'node:assert/strict';
import {soapResponse} from '../src/upnp.js';
import {profiles} from '../src/core.js';
import {virtualId} from '../src/virtual-folders.js';
import type {Program} from '../src/store.js';
const row=(id:string,title:string,modified:string)=>({id,title,modified,published:true,size:188} as Program);
const rows=[row('a','第10','2020-01-01T00:00:00Z'),row('c','第2','2021-01-01T09:00:00+09:00'),row('b','第2','2021-01-01T00:00:00Z'),row('d','第2',''),row('e','第10','bad')];
function page(sort:string,start=0,count=0,list=rows,id='all'){
 const xml=soapResponse('Browse','<ObjectID>'+id+'</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><StartingIndex>'+start+'</StartingIndex><RequestedCount>'+count+'</RequestedCount><SortCriteria>'+sort+'</SortCriteria>','http://localhost',list,profiles.standard);
 return {xml,ids:Array.from(xml.matchAll(/item id=&quot;item:([\w]+)/g),m=>m[1])};
}
test('recording order uses DIDL values and stable IDs',()=>{
 for(const [key,ids] of [['','bcade'],['-dc:date','bcade'],['+dc:date','abcde'],['+dc:title','bcdae'],['-dc:title','aebcd'],['+dc:title,-dc:date','bcdae'],['-dc:date,+dc:title','bcade']]){
  assert.equal(page(key).ids.join(''),ids,key);
 }
 for(const bad of ['dc:title','+foo','-dc:date,','+dc:title,-upnp:class','+dc:date;DROP'])assert.match(page(bad).xml,/<errorCode>709<\/errorCode>/);
});
test('virtual membership fixed before paging',()=>{
 const list=Array.from({length:1002},(_,i)=>row(String(i),String(i),new Date(i*1000).toISOString()));
 const id=virtualId('all','media',0,1000);
 for(const sort of ['','+dc:date','-dc:date','+dc:title','-dc:title','+dc:title,-dc:date','-dc:date,+dc:title']){
  const expected=list.slice(2).map(p=>p.id);
  if(!sort.startsWith('+'))expected.reverse();
  const seen:string[]=[];const updates=new Set<string>();
  for(const start of [0,5,10,210,410,610,810,995,1000]){
   const count=start<10||start>=995?5:start===810?185:0;
   const {ids,xml}=page(sort,start,count,list,id);
   assert.deepEqual(ids,expected.slice(start,start+(count||200)));
   assert.ok(xml.includes('<TotalMatches>1000</TotalMatches>')&&xml.includes('<NumberReturned>'+ids.length+'</NumberReturned>'));
   updates.add(xml.match(/<UpdateID>\d+/)![0]);seen.push(...ids);
  }
  assert.deepEqual(seen,expected);assert.equal(updates.size,1);
 }
});
test('each secondary key changes tie order; metadata and menu ignore order',()=>{
 const list=[row('a','第10','2022-01-01T00:00:00Z'),row('b','第2','2022-01-01T09:00:00+09:00'),row('c','第2','2023-01-01T00:00:00Z')];
 assert.deepEqual(page('+dc:title,-dc:date',0,0,list).ids,['c','b','a']);
 assert.deepEqual(page('-dc:date,+dc:title',0,0,list).ids,['c','b','a']);
 assert.deepEqual(page('-dc:date',0,0,list).ids,['c','a','b']);
 assert.equal(page('',0,0,list,'rec').xml,page('+dc:title',0,0,list,'rec').xml);
 const metadata=(key:string)=>soapResponse('Browse','<ObjectID>item:a</ObjectID><BrowseFlag>BrowseMetadata</BrowseFlag><SortCriteria>'+key+'</SortCriteria>','http://localhost',list,profiles.standard);
 assert.equal(metadata(''),metadata('-bad'));
 assert.match(soapResponse('GetSortCapabilities','','',list,profiles.standard),/<SortCaps>dc:title,dc:date<\/SortCaps>/);
});

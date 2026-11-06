import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import vm from 'node:vm';import ts from 'typescript';
test('scan completion refreshes visible program rows once; empty-root removal clears them without another scan',async()=>{
 const text=await fs.readFile('public/app.js','utf8'),ast=ts.createSourceFile('app.js',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),fn=ast.statements.find((s):s is ts.FunctionDeclaration=>ts.isFunctionDeclaration(s)&&s.name?.text==='refreshScan');assert.ok(fn);
 const elements=new Map<string,any>();let scanned=0,rendered=0;const state:any={scanState:'complete',metadataState:'complete',mediaTotal:0,tsCount:0,otherVideoCount:0,imageCount:0,queued:0,active:0,metadataFailed:0,scanIntervalMs:1800000,lastScanCompletedAt:'2026-01-01T00:00:00Z'};let rows:any[]=[];
 const ctx=vm.createContext({document:{activeElement:null},Date,$:(id:string)=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);},api:async(url:string)=>{if(url==='/api/media-scan')return {...state};assert.equal(url,'/api/programs');scanned++;return rows;},renderPrograms:()=>rendered++});vm.runInContext('let programs=[],displayedScanAt;'+fn.getText(ast),ctx);
 await vm.runInContext('refreshScan()',ctx);assert.equal(scanned,1);rows=[{id:'synthetic-ts'}];state.mediaTotal=1;state.lastScanCompletedAt='2026-01-01T00:00:01Z';await vm.runInContext('refreshScan()',ctx);assert.equal(vm.runInContext('programs[0].id',ctx),'synthetic-ts');await vm.runInContext('refreshScan()',ctx);assert.equal(scanned,2);
 rows=[];state.mediaTotal=0;state.lastScanCompletedAt='2026-01-01T00:00:02Z';await vm.runInContext('refreshScan()',ctx);assert.equal(vm.runInContext('programs.length',ctx),0);assert.equal(rendered,3);assert.equal(scanned,3);
});

test('video analysis renders progress and errors without a write request',async()=>{
 const html=await fs.readFile('public/index.html','utf8');
 assert.match(html,/data-tab="videoAnalysis"/);assert.match(html,/<progress id="videoAnalysisProgress"/);
 const text=await fs.readFile('public/app.js','utf8'),ast=ts.createSourceFile('app.js',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 const fn=ast.statements.find((s):s is ts.FunctionDeclaration=>ts.isFunctionDeclaration(s)&&s.name?.text==='refreshVideoAnalysis');assert.ok(fn);
 const elements=new Map<string,{textContent?:string;value?:number}>();
 const state={total:8,completed:2,pending:4,processing:1,excluded:1,image:1,ineligible:0,low:1,high:0,unknown:1,error:0,timeout:1,updatedAt:'2026-01-01T00:00:00Z',provisional:true,priorityActive:true,lastCadenceFailure:'timeout'};
 let requests=0,failed=false;
 const ctx=vm.createContext({Date,$:(id:string)=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);},api:async(url:string,options?:unknown)=>{assert.equal(url,'/api/video-analysis');assert.equal(options,undefined);requests++;if(failed)throw Error('unavailable');return state;}});
 vm.runInContext('let videoAnalysisLoading=false;'+fn.getText(ast),ctx);
 await vm.runInContext('Promise.all([refreshVideoAnalysis(),refreshVideoAnalysis()])',ctx);
 assert.equal(requests,1);assert.equal(elements.get('#videoAnalysisProgress')?.value,25);
 assert.match(elements.get('#videoAnalysisSummary')?.textContent??'',/暫定/);
 assert.match(elements.get('#videoAnalysisDetails')?.textContent??'',/タイムアウト 1件/);
 Object.assign(state,{completed:3,low:2,processing:0,provisional:false,priorityActive:false});
 await vm.runInContext('refreshVideoAnalysis()',ctx);
 assert.equal(elements.get('#videoAnalysisProgress')?.value,37.5);
 failed=true;await vm.runInContext('refreshVideoAnalysis()',ctx);
 assert.match(elements.get('#videoAnalysisDetails')?.textContent??'',/次の更新/);
});

import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import vm from 'node:vm';
const app=await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
const functions=app.slice(app.indexOf('function avcOutputForm(row){'),app.indexOf("$('#clientRefresh')"));
test('existing clients UI renders preference, escapes labels and posts selected receiver revision',async()=>{
 const rendered={innerHTML:''},button={disabled:false},form:any={dataset:{id:'synthetic-receiver',revision:'synthetic-revision'},elements:{mode:{value:'prefer-5994'}},querySelector:()=>button};
 const calls:any[]=[],context=vm.createContext({$:()=>rendered,$$:()=>[form],esc:(s:any)=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]!)),toast:()=>{},api:async(url:string,options:any)=>{calls.push({url,options});if(options?.method==='POST')return {};if(url==='/api/clients')return {clients:[{deviceId:'uuid:synthetic',remoteIp:'192.0.2.20',description:{friendlyName:'<untrusted>'},fresh:true}]};return {clients:[{id:'synthetic-receiver',revision:'synthetic-revision',deviceId:'uuid:synthetic',remoteIp:'192.0.2.20',eligible:true,configuredMode:'established'}]};}});
 vm.runInContext(functions,context);await vm.runInContext('refreshClients()',context);assert.match(rendered.innerHTML,/入力に合わせる（既定）/);assert.match(rendered.innerHTML,/従来出力に固定/);assert.match(rendered.innerHTML,/&lt;untrusted&gt;/);assert(!rendered.innerHTML.includes('<untrusted>'));
 await form.onsubmit({preventDefault(){}});const post=calls.find(c=>c.options?.method==='POST');assert.equal(post.url,'/api/clients/avc-frame-rate');assert.deepEqual(JSON.parse(post.options.body),{id:'synthetic-receiver',revision:'synthetic-revision',mode:'prefer-5994'});assert.equal(button.disabled,false);
});
test('offline settings can be reset to the ordinary cadence policy',()=>{
 const context=vm.createContext({esc:(s:any)=>String(s)});vm.runInContext(functions,context);const html=vm.runInContext("avcOutputForm({id:'saved',revision:'r',eligible:false,configured:true,configuredMode:'established'})",context);
 assert.match(html,/入力に合わせる（既定）/);assert.match(html,/value="established" selected/);assert.match(html,/<button >保存/);
});

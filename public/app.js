let status, programs=[], displayedScanAt;
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const api=async(url,opt={})=>{const r=await fetch(url,{headers:{"Content-Type":"application/json","X-PT3-Management":"1"},...opt});if(!r.ok)throw Error((await r.json()).error);return r.json()};
const toast=t=>{const e=$("#toast");e.textContent=t;e.classList.add("show");setTimeout(()=>e.classList.remove("show"),2200)};
const size=n=>n>1e9?(n/1e9).toFixed(1)+" GB":(n/1e6).toFixed(1)+" MB";
const duration=s=>s?`${Math.floor(s/3600)}:${String(Math.floor(s/60)%60).padStart(2,"0")}:${String(Math.floor(s)%60).padStart(2,"0")}`:"—";
const metadataLabels={pending:"未解析",confirmed:"主番組確定（EIT推定）",uncertain:"主番組未確定",'no-eit':"EITなし",error:"解析エラー"};
function renderPrograms(){const q=$("#search").value.toLowerCase();$("#programRows").innerHTML=programs.filter(p=>[p.title,p.displayTitle,p.originalFilename].some(t=>t?.toLowerCase().includes(q))).map(p=>{const m=p.metadata?.state==='confirmed'?p.metadata:undefined;return `<tr><td>${esc(p.displayTitle||p.title)}${m?.description?`<div><small>${esc(m.description)}</small></div>`:''}<details><summary>番組情報</summary><div>元ファイル: ${esc(p.originalFilename||p.title)}</div><div>EITタイトル: ${esc(p.metadata?.title||'—')}</div><div>service_id: ${esc(p.metadata?.serviceId??'—')} / event_id: ${esc(p.metadata?.eventId??'—')}</div><div>状態: ${esc(metadataLabels[p.metadata?.state]||'未解析')} / ${esc(p.metadata?.reason||'')}</div><div>ffprobe: ${esc(p.analysis)}</div></details></td><td>${esc(new Date(m?.startTime||p.modified).toLocaleString())}</td><td>${duration(m?.durationSeconds??p.duration)}</td><td>${size(p.size)}</td><td>${esc(metadataLabels[p.metadata?.state]||'未解析')}</td><td><a href="/media/${p.id}/${encodeURIComponent(p.title)}.ts">配信テスト</a> <button class="diagnose" data-id="${p.id}">詳細診断</button></td></tr>`}).join("")||'<tr><td colspan="6">番組がありません。設定で録画フォルダーを登録してください。</td></tr>';$$(".diagnose").forEach(b=>b.onclick=()=>diagnose(b.dataset.id))}

async function diagnose(id){const out=$("#mediaDiagnostic");out.textContent="診断中…";try{const r=await api(`/api/programs/${id}/diagnostic`,{method:"POST"});out.textContent=JSON.stringify(r,null,2);toast("詳細診断が完了しました")}catch(e){out.textContent=`診断失敗: ${e.message}`}}
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
async function load(){status=await api("/api/status");const h=status.hdrRuntime;$("#hdrRuntime").textContent=h?(h.ready?`HDR利用可能：通常変換と同じFFmpeg 8.1.2 fullを使用します。${h.legacySettingIgnored?"旧HDR専用パスは無視されています。":""}`:`HDR利用不可：${h.reason} ${h.help}`):"HDR実行環境は配布ランチャーの診断で確認できます。";programs=await api("/api/programs");$("#noFolders").hidden=status.settings.folders.length!==0;$("#state").textContent="稼働中";$("#state").className="badge ok";$("#baseUrl").textContent=status.baseUrl;await refreshScan();$("#profile").textContent=status.settings.profile;$("#errors").textContent=status.logs.filter(x=>x.level==="error").length;$("#recent").innerHTML=status.logs.slice().reverse().map(x=>`<div class="logline"><small>${new Date(x.at).toLocaleTimeString()} ${x.category}</small>${esc(x.message)}</div>`).join("");const f=$("#settingsForm");f.friendlyName.value=status.settings.friendlyName;f.port.value=status.settings.port;f.interfaceAddress.value=status.settings.interfaceAddress;f.folders.value=status.settings.folders.join("\n");f.profile.value=status.settings.profile;renderPrograms();$("#logs").textContent=JSON.stringify(await api("/api/logs"),null,2)}
$$("nav button").forEach(b=>b.onclick=()=>{$$("nav button,.tab").forEach(x=>x.classList.remove("active"));b.classList.add("active");$("#"+b.dataset.tab).classList.add("active")});
$("#addFolders").onclick=()=>{$('nav button[data-tab="settings"]').click();$('#settingsForm textarea[name="folders"]').focus()};
$("#search").oninput=renderPrograms;
$("#refreshMetadata").onclick=async()=>{try{programs=await api("/api/metadata/refresh",{method:"POST"});renderPrograms();toast("保存済みメタデータを更新しました")}catch(e){toast(e.message)}};
$("#scan").onclick=async()=>{const b=$("#scan");b.disabled=true;toast("全メディアをスキャン中…");try{programs=await api("/api/scan",{method:"POST"});renderPrograms();const s=await refreshScan();toast(s.scanState==="partial"?"一部の保存先を確認できません。既存登録を保護しました":(s.queued||s.active?"一覧更新完了。動画の詳細解析は処理待ち／処理中です":s.metadataFailed?"一覧更新完了。詳細解析エラーを確認してください":"一覧・メタデータ処理が完了しました"))}catch(e){toast(e.message);await refreshScan().catch(()=>{})}finally{b.disabled=false}};
$("#settingsForm").onsubmit=async e=>{e.preventDefault();try{const f=e.currentTarget;const requested=f.profile.value;const saved=await api("/api/settings",{method:"POST",body:JSON.stringify({friendlyName:f.friendlyName.value,port:Number(f.port.value),interfaceAddress:f.interfaceAddress.value.trim(),folders:f.folders.value.split("\n").map(x=>x.trim()).filter(Boolean),profile:requested})});if(saved.profile!==requested)throw Error(`プロファイル保存不一致: ${requested} → ${saved.profile}`);await loadTrial();toast(`保存しました: ${f.profile.options[f.profile.selectedIndex].text}`)}catch(e){toast(e.message)}};
$("#selfTest").onclick=async()=>{$("#testResults").innerHTML=(await api("/api/self-test",{method:"POST"})).map(x=>`<div class="logline">${x.ok?"✅":"⚠️"} ${esc(x.name)} ${esc(x.detail||"")}</div>`).join("")};
$("#copyLogs").onclick=async()=>{const text=$("#logs").textContent.replace(/([A-Z]:\\|\/Users\/|\/home\/)[^\s"]+/g,"[PATH]");await navigator.clipboard.writeText(text);toast("コピーしました")};
async function loadTrial(){const previous=status?.trial?.id;await load();if(previous&&previous!==status.trial.id){$("#observedVideo").value="null";$("#observedAudio").value="null";$("#observationNote").value=""}const selected=$("#trialProgram").value;$("#trialProgram").innerHTML='<option value="">番組未指定</option>'+programs.map(p=>`<option value="${p.id}">${esc(p.title)}</option>`).join("");$("#trialProgram").value=selected;$("#trialInfo").textContent=`試行ID: ${status.trial.id} ／ 保存済みプロファイル: ${status.trial.profile}`;$("#logStorage").textContent=`ログ保存先: ${status.logStorage.directory}${status.logStorage.error?" ／ 保存エラー: "+status.logStorage.error:""}`}
$("#startTrial").onclick=async()=>{try{await api("/api/trials",{method:"POST",body:JSON.stringify({programId:$("#trialProgram").value||undefined,note:$("#trialNote").value})});$("#observedVideo").value="null";$("#observedAudio").value="null";$("#observationNote").value="";await loadTrial();toast("新しい試行を開始しました")}catch(e){toast(e.message)}};
$("#saveObservation").onclick=async()=>{try{const trialId=status.trial.id;await api(`/api/trials/${trialId}/observation`,{method:"POST",body:JSON.stringify({video:JSON.parse($("#observedVideo").value),audio:JSON.parse($("#observedAudio").value),note:$("#observationNote").value})});await loadTrial();toast("確認結果を保存しました")}catch(e){toast(e.message)}};
$("#refreshLogs").onclick=()=>loadTrial().catch(e=>toast(e.message));
loadTrial().catch(e=>{$("#state").textContent="エラー";toast(e.message)});

let pcrState;
async function refreshPcr(fill=false){
 pcrState=await api('/api/pcr-cache');const p=pcrState,c=Object.fromEntries(p.counts.map(x=>[x.state,x.count]));const total=['pending','building','ready','failed','unsupported'].reduce((n,k)=>n+(c[k]||0),0),done=(c.ready||0)+(c.unsupported||0);
 $('#pcrSummary').textContent='対象TS '+total+' ／ 生成済み '+(c.ready||0)+' ／ 待ち '+(c.pending||0)+' ／ 失敗 '+(c.failed||0)+' ／ PCRなし '+(c.unsupported||0)+' ／ '+(total?Math.round(done/total*100):0)+'%';
 $('#pcrProgress').value=total?done/total*100:0;
 $('#pcrDetails').textContent='状態: '+p.reason+' ／ 清掃保留: '+(p.cleanupHold||'なし')+'\n現在: '+(p.work.active?.source||'なし')+'\nキャッシュ: '+size(p.usage?.bytes||0)+' / '+(p.policy.maxDiskBytes===null?'無制限':size(p.policy.maxDiskBytes))+' ／ '+(p.usage?.files||0)+'ファイル\nディスク空き: '+(p.freeBytes===null?'未測定':size(p.freeBytes))+'\n今回の生成成功: '+p.success+' ／ 失敗: '+p.failed+' ／ 中断・保留: '+p.deferred+'\n清掃候補: '+(c.missing||0)+' ／ 清掃済み: '+p.cleaned+' ／ 除外ルート: '+(c.detached||0)+'\n'+(p.lastError||'')+'\n保存先の保留: '+JSON.stringify(p.rootHolds)+'\n直近の保留・失敗: '+JSON.stringify(p.recentErrors);
 $('#pcrPause').textContent=p.policy.paused?'再開':'一時停止';
 if(fill){const f=$('#pcrForm');f.enabled.checked=p.policy.enabled;f.rate.value=p.policy.readBytesPerSecond/1048576;f.free.value=p.policy.minFreeBytes/1073741824;f.capacity.value=p.policy.maxDiskBytes===null?'':p.policy.maxDiskBytes/1073741824;}
}
$('#pcrRefresh').onclick=()=>refreshPcr(true).catch(e=>toast(e.message));
$('#pcrPause').onclick=async()=>{try{await api('/api/pcr-cache',{method:'POST',body:JSON.stringify({paused:!pcrState.policy.paused})});await refreshPcr();}catch(e){toast(e.message)}};
$('#pcrForm').onsubmit=async e=>{e.preventDefault();try{const f=e.currentTarget;await api('/api/pcr-cache',{method:'POST',body:JSON.stringify({enabled:f.enabled.checked,readBytesPerSecond:Math.round(Number(f.rate.value)*1048576),minFreeBytes:Math.round(Number(f.free.value)*1073741824),maxDiskBytes:f.capacity.value===''?null:Math.round(Number(f.capacity.value)*1073741824)})});await refreshPcr(true);toast('PCR設定を保存しました');}catch(e){toast(e.message)}};
refreshPcr(true).catch(()=>{});setInterval(()=>{if($('#pcr').classList.contains('active'))refreshPcr().catch(e=>toast(e.message));},5000);


function avcOutputForm(row){
 if(!row)return '<p>この受信機の出力契約は従来どおりです。</p>';
 const high=row.configuredMode==='prefer-5994';
 return `<form class="avcRateForm" data-id="${esc(row.id)}" data-revision="${esc(row.revision)}"><label>高fps動画の出力 <select name="mode"><option value="established" ${high?'':'selected'}>従来出力（既定）</option><option value="prefer-5994" ${high?'selected':''} ${row.eligible?'':'disabled'}>1080p59.94を優先（互換性）</option></select></label> <button ${row.eligible||high?'':'disabled'}>保存</button><p>${row.eligible?(high?(row.effectiveMode==='prefer-5994'?'保存済みの互換出力を使用できます。':'受信機情報が変わっています。再保存して確認するか、従来出力に戻してください。'):'従来出力を使用します。'):'受信機の再確認が必要です。端末で番組一覧を開き、この一覧を更新してください。保存済みの設定は従来出力へ戻せます。'}</p></form>`;
}
async function refreshClients(){
 const [{clients},output]=await Promise.all([api('/api/clients'),api('/api/clients/avc-frame-rate')]);
 const saved=output.clients.filter(r=>!clients.some(c=>c.deviceId===r.deviceId&&(!r.remoteIp||c.remoteIp===r.remoteIp)));
 $('#clientRows').innerHTML=clients.map(c=>`<div class="logline"><strong>${esc(c.description?.friendlyName||c.description?.modelName||c.deviceId)}</strong><div>${esc([c.description?.manufacturer,c.description?.modelName,c.remoteIp,c.family].filter(Boolean).join(' / '))}</div><details><summary>個体識別</summary>${esc(c.deviceId)}</details><p>${c.fresh?'確認済み':'再確認待ち'}</p>${avcOutputForm(output.clients.find(r=>r.deviceId===c.deviceId&&r.remoteIp===c.remoteIp))}</div>`).join('')+saved.map(r=>`<div class="logline"><strong>保存済み受信機</strong><details><summary>個体識別</summary>${esc(r.deviceId)}</details>${avcOutputForm(r)}</div>`).join('')||'<p>認識済みクライアントはありません。</p>';
 $$('.avcRateForm').forEach(form=>form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button');button.disabled=true;try{await api('/api/clients/avc-frame-rate',{method:'POST',body:JSON.stringify({id:form.dataset.id,revision:form.dataset.revision,mode:form.elements.mode.value})});await refreshClients();toast('出力設定を保存しました。テレビの番組一覧を再取得してください。');}catch(e){toast(e.message);}finally{button.disabled=false;}});
}
$('#clientRefresh').onclick=()=>refreshClients().catch(e=>toast(e.message));
$('nav [data-tab="clients"]').addEventListener('click',()=>refreshClients().catch(e=>toast(e.message)));

async function refreshScan(){const s=await api('/api/media-scan');$('#count').textContent=s.mediaTotal;$('#scanCounts').textContent='TS '+s.tsCount+'件 ／ その他動画 '+s.otherVideoCount+'件 ／ 画像 '+s.imageCount+'件 ／ メタデータ処理待ち '+s.queued+'件';const labels={idle:'未開始',scanning:'スキャン中',superseded:'保存先変更により再確認中',complete:'完了',partial:'一部失敗・既存項目を保護',failed:'失敗',stopped:'停止'};const last=s.lastScan;$('#scanStatus').textContent='ファイル探索: '+(labels[s.scanState]||s.scanState)+'\ncodec解析: '+({analyzing:'解析中',pending:'解析待ち',paused:'保留（自動処理が無効）',deferred:'保留（再生を優先）',failed:'エラーあり',complete:'完了'}[s.metadataState]||s.metadataState)+' ／ 処理中 '+s.active+'件 ／ 解析失敗 '+s.metadataFailed+'件\n全処理: '+(s.scanState==='complete'&&s.metadataState==='complete'?'完了':'未完了／要確認')+' ／ 自動: '+(s.automaticEnabled?'有効':'無効')+' ／ 間隔 '+(s.scanIntervalMs/60000)+'分\n最終完了: '+(s.lastScanCompletedAt?new Date(s.lastScanCompletedAt).toLocaleString():'未完了')+(last?'\n新規 '+last.added+' ／ 更新 '+last.updated+' ／ 削除 '+last.deleted+' ／ 未変更 '+last.unchanged+' ／ 所要 '+(last.elapsedMs/1000).toFixed(2)+'秒':'')+(s.deferredReason?'\n待機理由: '+s.deferredReason:'')+(s.lastError?'\nエラー: '+s.lastError:'')+(last?.failedPaths.length?'\n確認できなかった保存先: '+last.failedPaths.join(', '):'');if(document.activeElement!==$('#scanIntervalMinutes'))$('#scanIntervalMinutes').value=s.scanIntervalMs/60000;if(s.lastScanCompletedAt&&(!displayedScanAt||s.lastScanCompletedAt>displayedScanAt)){const rows=await api('/api/programs');if(!displayedScanAt||s.lastScanCompletedAt>displayedScanAt){programs=rows;renderPrograms();displayedScanAt=s.lastScanCompletedAt;}}return s;}
$('#scanIntervalForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/media-scan',{method:'POST',body:JSON.stringify({scanIntervalSeconds:Number($('#scanIntervalMinutes').value)*60})});await refreshScan();toast('スキャン間隔を保存しました')}catch(e){toast(e.message)}};
setInterval(()=>{if(!document.hidden)refreshScan().catch(()=>{});},2000);

let videoAnalysisLoading=false;
async function refreshVideoAnalysis(){
 if(videoAnalysisLoading)return;
 videoAnalysisLoading=true;
 try{
  const s=await api('/api/video-analysis'),percent=s.total?100*s.completed/s.total:0;
  $('#videoAnalysisProgress').value=percent;
  $('#videoAnalysisSummary').textContent=`解析完了 ${s.completed.toLocaleString()} / ${s.total.toLocaleString()}件（${percent.toFixed(1)}%）${s.provisional?' ／ 総数は暫定':''}`;
  $('#videoAnalysisDetails').textContent=[
   `未処理 ${s.pending}件 ／ 処理中 ${s.processing}件 ／ 対象外 ${s.excluded}件（画像 ${s.image}件 ／ 映像条件外 ${s.ineligible}件）`,
   `低fps ${s.low}件 ／ 高fps ${s.high}件 ／ 判定不能 ${s.unknown}件`,
   `エラー ${s.error}件 ／ タイムアウト ${s.timeout}件`,
   `バックグラウンド ${s.backgroundActive?'実行中':s.backgroundEnabled?(s.pausedForPlayback?'再生優先で待機':'待機'):'無効'} ／ 優先観測 ${s.priorityActive?'実行中':s.priorityWaiting?'待機':'なし'}`,
   s.lastCadenceFailure?'直近の問題 ' +(s.lastCadenceFailure==='timeout'?'時間上限に到達':'観測に失敗'):'直近の問題 なし',
   `最終更新 ${new Date(s.updatedAt).toLocaleString()}`,
  ].join('\n');
 }catch{ $('#videoAnalysisDetails').textContent='進捗を取得できませんでした。次の更新を待っています。'; }
 finally{videoAnalysisLoading=false;}
}
$('[data-tab="videoAnalysis"]').addEventListener('click',()=>void refreshVideoAnalysis());
setInterval(()=>{if(!document.hidden&&$('#videoAnalysis').classList.contains('active'))void refreshVideoAnalysis();},3000);

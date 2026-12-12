const $=s=>document.querySelector(s);
const config=await(await fetch("./config.json",{cache:"no-store"})).json(),base=config.apiBase.replace(/\/$/,"");
const authKey="creative-library-phase0:auth";
let session=null,assets=[],files=new Map(),revision=0,imageObject=null,currentTicket=null,pendingSave=null,refreshing=null;
let epoch=0,abort=new AbortController(),poll=null,report=null,retrying=false;
let driveConnected=false;const imageCards=new Map();
const messages={session_required:"请先登录。",session_invalid:"登录会话已过期。",owner_required:"这不是指定 owner。",
 active_session_required:"会话已结束，请重新登录。",drive_authorization_required:"请完成本网站的云端 Google 授权。",
 google_client_not_configured:"服务端尚未配置 Google 客户端。",drive_reauthorization_required:"Google 授权已失效，请重新同意。",
 revision_conflict:"版本冲突，输入保留，请先比较服务器版本。",capability_expired_or_revoked:"媒体凭证已到期或撤销。"};
const status=(id,text,error=false)=>{$(id).textContent=text;$(id).classList.toggle("error",error);};
function store(s){if(!s.expires_at)s.expires_at=Math.floor(Date.now()/1000)+s.expires_in;session=s;sessionStorage.setItem(authKey,JSON.stringify(s));}
async function authCall(path,body){
 const r=await fetch(config.supabaseUrl+"/auth/v1/"+path,{method:"POST",headers:{apikey:config.supabaseKey,"Content-Type":"application/json"},
 body:JSON.stringify(body),signal:abort.signal});const p=await r.json();if(!r.ok)throw Error("登录失败："+r.status);return p;
}
async function fresh(){
 if(!session)throw Error("请先登录。");
 if(session.expires_at*1000<Date.now()+60000){
  if(!refreshing)refreshing=authCall("token?grant_type=refresh_token",{refresh_token:session.refresh_token}).then(store).finally(()=>refreshing=null);
  await refreshing;
 }
}
async function api(path,body){
 const generation=epoch;await fresh();if(generation!==epoch)throw Error("session_changed");
 const r=await fetch(base+"/api/"+path,{method:body===undefined?"GET":"POST",cache:"no-store",signal:abort.signal,
 headers:{Authorization:"Bearer "+session.access_token,...(body===undefined?{}:{"Content-Type":"application/json"})},
 ...(body===undefined?{}:{body:JSON.stringify(body)})});
 const p=await r.json();if(generation!==epoch)throw Error("session_changed");
 if(!r.ok){const e=Error(messages[p.error]??p.error??"request_failed");e.code=p.error;throw e;}return p;
}
async function readMedia(url,init={}){
 const r=await fetch(url,{cache:"no-store",signal:abort.signal,...init});
 if(!r.ok){const p=await r.json().catch(()=>({}));const e=Error(messages[p.error]??p.error??("http_"+r.status));e.code=p.error;throw e;}return r;
}
function wipe(){
 $("#video").pause();$("#video").removeAttribute("src");$("#video").load();$("#video").hidden=true;
 $("#image").removeAttribute("src");$("#image").hidden=true;
 if(imageObject)URL.revokeObjectURL(imageObject);imageObject=null;currentTicket=null;
}
function clear(){
 epoch++;abort.abort();abort=new AbortController();clearInterval(poll);poll=null;session=null;sessionStorage.removeItem(authKey);
 wipe();assets=[];files=new Map();driveConnected=false;for(const card of imageCards.values())if(card.url)URL.revokeObjectURL(card.url);imageCards.clear();$("#image-list").replaceChildren();$("#private").hidden=true;$("#login").hidden=false;$("#logout").hidden=true;
 for(const id of ["#diagnostics","#probe-report","#media-status"])$(id).textContent="";
 $("#note").value="";$("#media-select").replaceChildren();status("#auth-status","当前页面私人状态已清理。");
}
function fillAssets(next){
 const old=$("#media-select").value;
 assets=next;files=new Map();const options=[];
 for(const a of assets)for(const f of [...(a.files??[])].sort((x,y)=>(x.representation==="original"?-1:1)-(y.representation==="original"?-1:1))){
  files.set(f.id,{...f,asset:a});const o=document.createElement("option");o.value=f.id;
  o.textContent=a.label+" · "+(f.representation==="original"?"原件":"兼容性对照")+" · "+f.mime+" · "+(f.bytes/1048576).toFixed(2)+" MiB";options.push(o);
 }
 const before=Array.from($("#media-select").options,o=>o.value).join(",");
 if(before!==options.map(o=>o.value).join(",")){
  $("#media-select").replaceChildren(...options);if(files.has(old))$("#media-select").value=old;
 }
 status("#asset-status","数据库可见："+assets.length+" 个媒体身份，"+files.size+" 个文件表示。每 15 秒自动检查新增登记。");
 if(driveConnected)for(const f of files.values())if(f.asset.kind==="image"&&f.representation==="original"&&!imageCards.has(f.id)){
  const card=document.createElement("div"),label=document.createElement("p"),img=document.createElement("img");label.textContent=f.asset.label;img.alt="数据库登记的私人测试图像";card.append(label,img);$("#image-list").append(card);
  const entry={node:card,url:null};imageCards.set(f.id,entry);const generation=epoch;
  (async()=>{try{const t=await api("media-ticket",{file_id:f.id}),r=await readMedia(t.url),blob=await r.blob();if(generation!==epoch)return;
   entry.url=URL.createObjectURL(blob);img.src=entry.url;await img.decode();if(generation!==epoch)return;
   await api("report",{environment:navigator.userAgent,checks:[{name:"database_image_render",result:"pass",file_id:f.id,bytes:blob.size}]});
  }catch(e){if(generation===epoch)label.textContent=f.asset.label+"："+e.message;}})();
 }
}
async function refreshAssets(){const p=await api("assets");fillAssets(p.assets);}
async function state(){
 const p=await api("state");driveConnected=p.driveConnected;fillAssets(p.assets);revision=p.note.revision;$("#note").value=p.note.body;
 $("#private").hidden=false;$("#login").hidden=true;$("#logout").hidden=false;status("#auth-status","已通过指定 owner 与有效 session 检查。");
 status("#drive-status",p.driveConnected?"云端 Drive 已授权；凭证由 Vault 恢复。":"云端 Drive 尚未授权。");
 $("#diagnostics").textContent=JSON.stringify({guide:p.guide,deployment:p.deployment,assets:p.assets.map(a=>({id:a.id,kind:a.kind,files:a.files.length}))},null,2);
 if(!poll)poll=setInterval(()=>{if(session&&!document.hidden)refreshAssets().catch(()=>{});},15000);
}
function mediaEvent(el,event,run,timeout=20000){
 return new Promise((resolve,reject)=>{
  let timer;const cleanup=()=>{clearTimeout(timer);el.removeEventListener(event,ok);el.removeEventListener("error",bad);abort.signal.removeEventListener("abort",cancel);};
  const ok=()=>{cleanup();resolve();},bad=()=>{const code=el.error?.code??0;cleanup();reject(Error("video_decode_failed_"+code));},cancel=()=>{cleanup();reject(Error("session_changed"));};
  el.addEventListener(event,ok,{once:true});el.addEventListener("error",bad,{once:true});abort.signal.addEventListener("abort",cancel,{once:true});
  timer=setTimeout(()=>{cleanup();reject(Error("video_metadata_or_seek_timeout"));},timeout);run();
 });
}
async function loadFile(id,{resume=false}={}){
 const f=files.get(id);if(!f)throw Error("选择的数据库文件不存在。");
 const generation=epoch,v=$("#video"),time=resume?v.currentTime||0:0,playing=resume&&!v.paused;
 wipe();const t=await api("media-ticket",{file_id:id});if(generation!==epoch)return;currentTicket={...t,fileId:id};
 if(f.asset.kind==="image"){
  const r=await readMedia(t.url),blob=await r.blob();if(generation!==epoch)return;
  imageObject=URL.createObjectURL(blob);const img=$("#image");img.src=imageObject;await img.decode();if(generation===epoch)img.hidden=false;
 }else{
  v.hidden=false;await mediaEvent(v,"loadedmetadata",()=>{v.src=t.url;v.load();});
  if(resume&&time>0)await mediaEvent(v,"seeked",()=>v.currentTime=Math.min(time,v.duration-.01),10000);
  if(playing)await v.play();
 }
 status("#media-status","已加载 "+f.mime+" · "+f.representation+"；媒体仍为私人。");
}
$("#login").onsubmit=async e=>{e.preventDefault();e.submitter.disabled=true;try{store(await authCall("token?grant_type=password",
 {email:$("#email").value,password:$("#password").value}));$("#password").value="";await state();}
 catch(e){clear();status("#auth-status",e.message,true);}finally{e.submitter.disabled=false;}};
$("#logout").onclick=async()=>{const t=session?.access_token;clear();if(t)await fetch(config.supabaseUrl+"/auth/v1/logout",
 {method:"POST",headers:{apikey:config.supabaseKey,Authorization:"Bearer "+t}}).catch(()=>{});};
$("#connect").onclick=async()=>{try{const p=await api("oauth/start",{return_url:location.origin+location.pathname});location.assign(p.url);}
 catch(e){status("#drive-status",e.message,true);}};
$("#disconnect").onclick=async()=>{try{const p=await api("disconnect",{});wipe();status("#drive-status",p.providerRevoked?"Google 授权已撤销。":"服务端已清除凭证，Google 提供者撤销仍需核实。");}catch(e){status("#drive-status",e.message,true);}};
$("#refresh-assets").onclick=()=>refreshAssets().catch(e=>status("#asset-status",e.message,true));
$("#load-media").onclick=()=>loadFile($("#media-select").value).catch(e=>status("#media-status",e.message,true));
$("#renew").onclick=()=>loadFile(currentTicket?.fileId??$("#media-select").value,{resume:true}).catch(e=>status("#media-status",e.message,true));
$("#revoke").onclick=async()=>{try{if(!currentTicket)throw Error("尚无当前凭证。");await api("revoke",{cap:new URL(currentTicket.url).searchParams.get("cap")});$("#video").pause();status("#media-status","凭证已撤销；已缓冲字节不能收回。");}catch(e){status("#media-status",e.message,true);}};
$("#video").addEventListener("error",async()=>{if(retrying||!currentTicket||Date.now()/1000<currentTicket.expires_at)return;
 retrying=true;try{await loadFile(currentTicket.fileId,{resume:true});}catch(e){status("#media-status",e.message,true);}finally{retrying=false;}});
$("#save-note").onclick=async()=>{const button=$("#save-note");button.disabled=true;try{const text=$("#note").value;
 if(!pendingSave||pendingSave.note!==text)pendingSave={note:text,expected_revision:revision,operation_id:crypto.randomUUID()};
 const p=await api("note",pendingSave);if(p.readback.note.body!==text||p.result.revision!==p.readback.note.revision)throw Error("readback_conflict");
 revision=p.readback.note.revision;pendingSave=null;status("#save-status","已保存并回读 revision "+revision);
 }catch(e){status("#save-status",e.message,true);}finally{button.disabled=false;}};
$("#theme").onclick=()=>{const dark=document.documentElement.dataset.theme!=="dark";document.documentElement.dataset.theme=dark?"dark":"light";$("#theme").textContent=dark?"切换浅色":"切换深色";};
function beginReport(){report={environment:navigator.userAgent,at:new Date().toISOString(),checks:[]};}
function add(name,result,detail={}){report.checks.push({name,result,...detail});$("#probe-report").textContent=JSON.stringify(report,null,2);}
async function check(name,f,fn){const start=performance.now();try{const detail=await fn();add(name,"pass",{file_id:f?.id,duration_ms:performance.now()-start,...detail});}
 catch(e){const code=typeof e.code==="string"&&/^[a-z0-9_]+$/.test(e.code)?e.code:e.name==="NotAllowedError"?"browser_gesture_required":e.name==="NotSupportedError"?"browser_source_not_supported":/^[a-z0-9_]+$/.test(e.message)?e.message:"probe_failed";
  add(name,["browser_backgrounded","browser_gesture_required"].includes(code)?"blocked":"fail",{file_id:f?.id,duration_ms:performance.now()-start,error:code});}}
async function saveReport(){await api("report",report);status("#probe-status","探针结束，报告已保存到私人测试数据库。失败与未验证项保留在下方。");}
$("#run-probe").onclick=async()=>{
 const button=$("#run-probe");button.disabled=true;beginReport();
 try{
 await refreshAssets();
 for(const f of Array.from(files.values())){
  status("#probe-status","正在验证 "+f.asset.label+" / "+f.representation);
  const t=await api("media-ticket",{file_id:f.id});
  await check("range_head",f,async()=>{const r=await readMedia(t.url,{method:"HEAD",headers:{Range:"bytes=0-1"}});
   if(r.status!==206||r.headers.get("Content-Range")!=="bytes 0-1/"+f.bytes||r.headers.get("Content-Length")!=="2")throw Error("head_mismatch");return {status:r.status};});
  await check("range_prefix",f,async()=>{const end=Math.min(65535,f.bytes-1),r=await readMedia(t.url,{headers:{Range:"bytes=0-"+end}});
   const b=await r.arrayBuffer();if(r.status!==206||b.byteLength!==end+1)throw Error("range_mismatch");return {status:r.status,bytes:b.byteLength};});
  await check("range_suffix",f,async()=>{const n=Math.min(32768,f.bytes),r=await readMedia(t.url,{headers:{Range:"bytes=-"+n}});
   const b=await r.arrayBuffer();if(r.status!==206||b.byteLength!==n)throw Error("range_mismatch");return {status:r.status,bytes:b.byteLength};});
  if(f.bytes<=512000)await check("small_original_hash",f,async()=>{const r=await readMedia(t.url),bytes=await r.arrayBuffer();
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
   if(hash!==f.sha256)throw Error("hash_mismatch");return {bytes:bytes.byteLength,status:r.status};});
  else add("large_full_hash_skipped","blocked",{file_id:f.id,bytes:f.bytes});
  await check("range_416",f,async()=>{const r=await fetch(t.url,{headers:{Range:"bytes="+f.bytes+"-"},cache:"no-store",signal:abort.signal});
   if(r.status!==416)throw Error("expected_416");return {status:r.status};});
  await check("media_revoke",f,async()=>{await api("revoke",{cap:new URL(t.url).searchParams.get("cap")});
   const r=await fetch(t.url,{cache:"no-store",signal:abort.signal});if(r.status!==403)throw Error("revoke_failed");return {status:r.status};});
  if(f.asset.kind==="image")await check("image_decode",f,async()=>{await loadFile(f.id);return {};});
  else{
   await check("video_metadata",f,async()=>{await loadFile(f.id);return {duration:$("#video").duration,can_play_type:$("#video").canPlayType(f.mime)};});
   if(currentTicket?.fileId===f.id&&$("#video").readyState>=1){
    const v=$("#video");v.muted=true;v.scrollIntoView({block:"center",behavior:"instant"});
    await check("video_decode_play",f,async()=>{if(document.hidden)throw Error("browser_backgrounded");const start=v.currentTime;
     let presented=0;const supportsFrame=typeof v.requestVideoFrameCallback==="function";
     const callback=supportsFrame?v.requestVideoFrameCallback((_,m)=>presented=m.presentedFrames??1):null;
     try{await v.play();const deadline=performance.now()+10000;
      while(performance.now()<deadline){await new Promise(r=>setTimeout(r,150));if(document.hidden)throw Error("browser_backgrounded");
       if(v.currentTime>start+.05&&(!supportsFrame||presented>0))break;if(v.error)throw Error("video_decode_failed_"+v.error.code);}
      const time=v.currentTime,paused=v.paused;
      if(time<=start+.05)throw Error(paused?"browser_autopaused":"playback_did_not_advance");
      if(supportsFrame&&presented===0)throw Error("no_video_frame_presented");
      return {current_time:time,duration:v.duration,presented_frames:presented};
     }finally{v.pause();if(callback!==null)v.cancelVideoFrameCallback?.(callback);}});
    await check("video_seek",f,async()=>{const target=v.duration*.65;await mediaEvent(v,"seeked",()=>v.currentTime=target,15000);
     if(Math.abs(v.currentTime-target)>.5)throw Error("seek_mismatch");return {current_time:v.currentTime,seek_target:target};});
    v.pause();v.muted=false;
   }
  }
 }
 await check("anonymous_rejection",null,async()=>{const r=await fetch(base+"/api/assets");if(r.status!==401)throw Error("anonymous_allowed");return {status:r.status};});
 await check("unsigned_media_rejection",null,async()=>{const r=await fetch(base+"/api/media");if(r.status!==403)throw Error("unsigned_allowed");return {status:r.status};});
 await saveReport();
 }catch(e){status("#probe-status",e.message,true);if(report)await api("report",report).catch(()=>{});}finally{button.disabled=false;}
};
$("#expiry").onclick=async()=>{const button=$("#expiry");button.disabled=true;beginReport();try{
 const f=files.get($("#media-select").value);if(!f)throw Error("请选择文件");
 const t=await api("media-ticket",{file_id:f.id}),wait=Math.max(0,t.expires_at*1000-Date.now()+1500);
 status("#probe-status","等待媒体凭证到期，约 61 秒…");await new Promise(r=>setTimeout(r,wait));
 await check("actual_expiry_rejection",f,async()=>{const r=await fetch(t.url,{headers:{Range:"bytes=0-1"},cache:"no-store"});if(r.status!==403)throw Error("expiry_not_enforced");return {status:r.status};});
 await check("new_capability_after_expiry",f,async()=>{const next=await api("media-ticket",{file_id:f.id});const r=await readMedia(next.url,{headers:{Range:"bytes=0-1"}});await r.arrayBuffer();return {status:r.status};});
 await saveReport();}catch(e){status("#probe-status",e.message,true);}finally{button.disabled=false;}};
$("#refresh-check").onclick=async()=>{beginReport();try{await check("actual_google_refresh",null,async()=>{const p=await api("refresh-check",{});if(!p.refreshed||!p.accountVerified)throw Error("refresh_failed");return {};});await saveReport();}catch(e){status("#probe-status",e.message,true);}};
try{const p=await(await fetch(base+"/api/health",{cache:"no-store"})).json();status("#health","API："+p.runtime+" · 数据库媒体目录 · Google 客户端 "+(p.clientConfigured?"已配置":"待配置"));}
catch{status("#health","云端 API 暂不可用。",true);}
try{const saved=sessionStorage.getItem(authKey);if(saved){store(JSON.parse(saved));await state();}}catch(e){clear();status("#auth-status",e.message,true);}
if(location.search)history.replaceState(null,"",location.pathname);

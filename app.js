"use strict";
const $=id=>document.getElementById(id), dbName="offline-memo-web:v1", maxFile=15*1024*1024;
let db, note, mode="type", strokes=[], current=null, history=[], step=0, urls=[], revision=0, saved=0, timer=0, queue=Promise.resolve(), installPrompt, ready=false;
const title=$("title"),body=$("body"),ink=$("ink"),context=ink.getContext("2d");
const icons={pen:'<path d="m4 20 5-1L20 8l-4-4L5 15l-1 5Zm10-14 4 4"/>',erase:'<path d="m4 14 9-9a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-8 8H8l-4-4a1.4 1.4 0 0 1 0-2Zm4-4 8 8m-4 2h8"/>'};
for(const id of Object.keys(icons)) $(id).innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">'+icons[id]+'</svg>';
const showError=msg=>{$("problem").hidden=!msg;$("problem").textContent=msg||""};
function openDB(){return new Promise((res,rej)=>{const req=indexedDB.open(dbName,1);req.onupgradeneeded=()=>req.result.createObjectStore("notes",{keyPath:"id"});req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error);req.onblocked=()=>rej(Error("blocked"));});}
function readAll(){return new Promise((resolve,reject)=>{const req=db.transaction("notes").objectStore("notes").getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function put(rec){return new Promise((resolve,reject)=>{const tx=db.transaction("notes","readwrite");tx.objectStore("notes").put(rec);tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);});}
function normalize(s){return s.normalize("NFKC").toLocaleLowerCase("ja");}
async function renderList(){
 const all=await readAll(), terms=normalize($("search").value).trim().split(/\s+/).filter(Boolean);
 const matches=all.sort((a,b)=>b.t-a.t).filter(n=>{const hay=normalize(n.title+" "+n.body);return terms.every(x=>hay.includes(x));});
 const root=$("items");root.replaceChildren();
 for(const n of matches){const btn=document.createElement("button"), h=document.createElement("strong"), sub=document.createElement("span");btn.className="row";h.textContent=n.title.trim()||n.body.trim().split("\n")[0].slice(0,45)||"タイトルなし";sub.textContent=new Date(n.t).toLocaleString("ja-JP")+(n.body ? "　"+n.body.trim().slice(0,75):"");btn.append(h,sub);btn.onclick=()=>edit(n);root.append(btn);}
 if(!matches.length){const empty=document.createElement("p");empty.className="hint";empty.textContent=terms.length?"一致するメモはありません。":"まだメモはありません。";root.append(empty);}
}
function redraw(){
 const w=ink.clientWidth,h=ink.clientHeight;if(!w||!h)return;
 const dpr=Math.min(2,devicePixelRatio||1);if(ink.width!==Math.round(w*dpr)||ink.height!==Math.round(h*dpr)){ink.width=Math.round(w*dpr);ink.height=Math.round(h*dpr);}
 context.setTransform(ink.width/w,0,0,ink.height/h,0,0);context.clearRect(0,0,w,h);
 for(const s of current?[...strokes,current]:strokes){
  context.globalCompositeOperation=s.erase?"destination-out":"source-over";context.strokeStyle=context.fillStyle=s.color;context.lineWidth=s.width;context.lineJoin=context.lineCap="round";
  const [first,...rest]=s.points;context.beginPath();
  if(rest.length){context.moveTo(first[0]*w,first[1]*h);for(const p of rest)context.lineTo(p[0]*w,p[1]*h);context.stroke();}
  else {context.arc(first[0]*w,first[1]*h,s.width/2,0,Math.PI*2);context.fill();}
 }
 context.globalCompositeOperation="source-over";
}
new ResizeObserver(redraw).observe($("surface"));
function setMode(next,toggle=false){
 for(const [tool,panel] of [["pen","settings"],["erase","eraser-settings"]]) {
  const el=$(panel);
  el.hidden=next!==tool||!toggle||(mode===tool&&!el.hidden);
  $(tool).setAttribute("aria-expanded",String(!el.hidden));
  $(tool).setAttribute("aria-controls",panel);
 }
 mode=next;
 for(const id of ["type","pen","erase"]) $(id).setAttribute("aria-pressed",String(id===next));
 ink.classList.toggle("active",next!=="type");body.readOnly=next!=="type";
 if(next!=="type")document.activeElement.blur();
}
function toolbar(){ $("undo").disabled=step===0;$("redo").disabled=step===history.length-1;$("clear").disabled=!strokes.some(s=>!s.erase);}
function addHistory(next){history.splice(step+1);history.push(next);if(history.length>70)history.shift();step=history.length-1;strokes=next;toolbar();redraw();changed();}
function moveHistory(delta){if(step+delta<0||step+delta>=history.length)return;step+=delta;strokes=history[step];toolbar();redraw();changed();}
function pos(e){const r=ink.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];}
ink.addEventListener("pointerdown",e=>{if(mode==="type"||current||e.button!==0)return;e.preventDefault();ink.setPointerCapture(e.pointerId);current={ptr:e.pointerId,erase:mode==="erase",color:$("color").value,width:mode==="erase"?Number($("eraser-width").value):Number($("width").value),points:[pos(e)]};redraw();});
ink.addEventListener("pointermove",e=>{if(current?.ptr!==e.pointerId)return;const events=e.getCoalescedEvents?.();for(const v of events?.length?events:[e])current.points.push(pos(v));redraw();});
for (const event of ["pointerup","pointercancel","lostpointercapture"]) ink.addEventListener(event,e=>{if(current?.ptr!==e.pointerId)return;const s=current;current=null;delete s.ptr;addHistory([...strokes,s]);});
function releaseURLs(){for(const url of urls)URL.revokeObjectURL(url);urls=[];}
function renderFiles(){releaseURLs();const a=$("attachments");a.replaceChildren();for(const file of note.files){const wrap=document.createElement("span"), link=document.createElement("a"),del=document.createElement("button");
 wrap.className="file"; const url=URL.createObjectURL(file.blob);urls.push(url);link.href=url;link.textContent="📎 "+file.name;link.target="_blank";link.rel="noopener noreferrer";del.type="button";del.textContent="×";del.setAttribute("aria-label",file.name+"を外す");del.onclick=()=>{note.files=note.files.filter(x=>x.id!==file.id);renderFiles();changed();};wrap.append(link,del);a.append(wrap);
}}
function edit(existing){note=existing||{id:crypto.randomUUID(),title:"",body:"",strokes:[],files:[]};revision=saved=0;title.value=note.title;body.value=note.body;strokes=note.strokes;history=[strokes];step=0;current=null;setMode("type");toolbar();renderFiles();showError("");$("status").textContent="";$("list").hidden=true;$("editor").hidden=false;redraw();window.scrollTo(0,0);}
function changed(){revision++;$("status").textContent="保存中…";clearTimeout(timer);timer=setTimeout(()=>{void persist();},300);}
function persist(){
 clearTimeout(timer);if(!note||revision===saved)return queue;
 const ver=revision, id=note.id, rec={...note,t:Date.now(),title:title.value,body:body.value,strokes,files:[...note.files]};
 if(!rec.title.trim()&&!rec.body.trim()&&!rec.strokes.length&&!rec.files.length&&!note.t){$("status").textContent="";return queue;}
 queue=queue.catch(()=>{}).then(()=>put(rec)).then(()=>{if(note?.id===id){note.t=rec.t;saved=ver;if(revision===ver){$("status").textContent="端末に保存済み";showError("");}}}).catch(()=>{$("status").textContent="未保存";showError("メモを保存できません。ブラウザのストレージを確認し、もう一度保存してください。");throw Error("unsaved");});
 queue.catch(()=>{});return queue;
}
async function closeEditor(){try{await persist();await renderList();note=null;releaseURLs();$("editor").hidden=true;$("list").hidden=false;window.scrollTo(0,0);}catch{}}
$("new").onclick=()=>{if(ready)edit()};$("search").oninput=()=>{if(ready)renderList().catch(()=>showError("メモを読み込めません。"));};
$("save").onclick=closeEditor;$("back").onclick=closeEditor;
for(const event of ["visibilitychange","pagehide"]) addEventListener(event,()=>{if(note&&document.visibilityState==="hidden")void persist();},true);
title.oninput=body.oninput=changed;
$("type").onclick=()=>{setMode("type");body.focus();};$("pen").onclick=()=>setMode("pen",true);$("erase").onclick=()=>setMode("erase",true);
$("undo").onclick=()=>moveHistory(-1);$("redo").onclick=()=>moveHistory(1);
$("clear").onclick=()=>$("dialog").showModal();$("cancel").onclick=()=>$("dialog").close();$("confirm").onclick=()=>{$("dialog").close();addHistory([]);};
$("attach").onclick=()=>$("files").click();
$("files").onchange=async()=>{
 const target=note, incoming=[...$("files").files];$("files").value="";let rejected=0, added=0;
 if(!target)return;
 for(const f of incoming){
  if(!/^(image\/(jpeg|png|webp|gif|avif)|application\/pdf)$/.test(f.type)||!f.size||f.size>maxFile){rejected++;continue;}
  const b=new Uint8Array(await f.slice(0,12).arrayBuffer()), magic=new TextDecoder().decode(b);
  const okay={ "image/jpeg":b[0]===255&&b[1]===216&&b[2]===255,"image/png":b[0]===137&&magic.slice(1,4)==="PNG","image/webp":magic.startsWith("RIFF")&&magic.slice(8)==="WEBP","image/gif":magic.startsWith("GIF8"),"image/avif":magic.slice(4).startsWith("ftypavif"),"application/pdf":magic.startsWith("%PDF-")}[f.type];
  if(!okay){rejected++;continue;}
  if(note!==target)return;
  target.files.push({blob:f,name:f.name,id:crypto.randomUUID()});added++;
 }
 if(note!==target)return;
 if(added){renderFiles();changed();await persist().catch(()=>{});}
 if(rejected)showError("形式が一致しないか、15MBを超えたファイルは追加できません。写真またはPDFを選んでください。");
};
addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;$("install").hidden=false;});
$("install").onclick=async()=>{if(installPrompt){await installPrompt.prompt();installPrompt=null;$("install").hidden=true;}};
addEventListener("appinstalled",()=>{$("install").hidden=true;});
openDB().then(async value=>{db=value;await renderList();ready=true;}).catch(()=>showError("保存領域を開けません。このブラウザの保存設定を確認してください。"));
if("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(()=>{});

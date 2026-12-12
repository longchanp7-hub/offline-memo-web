"use strict";
const $=id=>document.getElementById(id), dbName="offline-memo-web:v1", maxFile=15*1024*1024;
let labels=[], activeLabel=null, selectedLabel=null, selectedNote=null, pendingDeletion=null, filterFlags=false, listGeneration=0, listMessageTimer=0;
let db, note, mode="place-text", strokes=[], current=null, history=[], step=0, urls=[], revision=0, saved=0, timer=0, queue=Promise.resolve(), installPrompt, ready=false;
const title=$("title"),body=$("body"),ink=$("ink"),context=ink.getContext("2d"),textLayer=$("text-layer");
const textSizes=[8,12,16,20,24,32,48,64], defaultTextSize=16, textSizeKey="offline-memo-web:text-size";
// Keep sizes saved by 0.5.2, including those no longer offered in the picker.
const validTextSize=size=>Number.isInteger(size)&&size>=7&&size<=64;
let lastTextSize=defaultTextSize,sizeSelection=null;
try{const savedSize=Number(localStorage.getItem(textSizeKey));if(validTextSize(savedSize))lastTextSize=savedSize;}catch{}
const labelSize=label=>validTextSize(label?.fontSize)?label.fontSize:defaultTextSize;
const sizeButton=$("text-size"),sizeMenu=$("text-size-menu");
function refreshTextSize(){
 const target=selectedLabel||(!sizeMenu.hidden?sizeSelection?.label:null);
 const size=target?labelSize(target):lastTextSize;
 sizeButton.textContent=size+" ▾";
 sizeButton.setAttribute("aria-label","文字サイズ "+size+" px");
 for(const option of $("text-size-options").children)option.setAttribute("aria-pressed",String(Number(option.dataset.size)===size));
}
function rememberTextTarget(){
 sizeSelection=selectedLabel&&labels.includes(selectedLabel)?{label:selectedLabel,editing:!!activeLabel,offset:activeLabel?.selectionStart??null}:null;
}
function positionTextSizes(){
 if(sizeMenu.hidden)return;
 const v=window.visualViewport,x=v?.offsetLeft??0,y=v?.offsetTop??0,w=v?.width??document.documentElement.clientWidth,h=v?.height??window.innerHeight;
 const inset=6,gap=4,r=sizeButton.getBoundingClientRect();
 const width=Math.min(88,Math.max(1,w-2*inset)),limit=Math.max(1,h-2*inset);
 sizeMenu.style.width=width+"px";sizeMenu.style.maxHeight=limit+"px";
 const desired=Math.min(sizeMenu.scrollHeight+2,limit);
 const above=Math.max(0,Math.min(r.top,y+h-inset)-gap-y-inset);
 const below=Math.max(0,y+h-inset-Math.max(r.bottom,y+inset)-gap);
 const up=above>=desired||(below<desired&&above>=below);
 const room=up?above:below;
 const height=room>=Math.min(96,desired)?Math.min(room,desired):desired;
 const left=Math.max(x+inset,Math.min(r.left+(r.width-width)/2,x+w-inset-width));
 const proposed=up?Math.min(r.top,y+h-inset)-gap-height:Math.max(r.bottom,y+inset)+gap;
 const top=Math.max(y+inset,Math.min(proposed,y+h-inset-height));
 sizeMenu.style.maxHeight=height+"px";sizeMenu.style.left=left+"px";sizeMenu.style.top=top+"px";
}
function closeTextSizes(restoreFocus=false){
 if(!sizeMenu.hidden){
  if(restoreFocus&&sizeMenu.contains(document.activeElement))sizeButton.focus({preventScroll:true});
  sizeMenu.hidden=true;sizeButton.setAttribute("aria-expanded","false");
 }
 sizeSelection=null;
}
function applyTextSize(size){
 if(mode!=="place-text"||!textSizes.includes(size))return;
 const selection=sizeSelection,target=selection?.label??selectedLabel;
 const resume=!!(selection?.editing&&!activeLabel&&target&&(labels.includes(target)||!target.text.trim()));
 lastTextSize=size;
 try{localStorage.setItem(textSizeKey,String(size));}catch{}
 if(target&&(labels.includes(target)||resume)){
  const modified=labelSize(target)!==size;
  target.fontSize=size;selectedLabel=target;
  if(activeLabel){positionLabel(activeLabel,target);resizeLabelInput(activeLabel);}
  else if(!resume)renderLabels();
  if(modified&&target.text.trim())changed();
 }
 closeTextSizes(true);
 if(resume)startLabel(target,selection.offset);
 else if(activeLabel&&document.activeElement!==activeLabel)activeLabel.focus({preventScroll:true});
 refreshTextSize();
}
for(const size of textSizes){
 const option=document.createElement("button");option.type="button";option.dataset.size=String(size);option.textContent=String(size);
 option.setAttribute("aria-label",size+" px");option.onclick=()=>applyTextSize(size);
 $("text-size-options").append(option);
}
// Prevent mouse focus loss without cancelling touch pointer events or vertical scrolling.
for(const el of [sizeButton,sizeMenu])el.addEventListener("mousedown",e=>{
 if(activeLabel&&e.button===0)e.preventDefault();
});
sizeButton.onclick=e=>{
 if(mode!=="place-text")return;
 if(!sizeMenu.hidden){closeTextSizes(true);refreshTextSize();return;}
 if(!sizeSelection)rememberTextTarget();
 sizeMenu.hidden=false;sizeButton.setAttribute("aria-expanded","true");refreshTextSize();positionTextSizes();
 if(e.detail===0&&!activeLabel){
  const selected=[...$("text-size-options").children].find(el=>el.getAttribute("aria-pressed")==="true");
  (selected||$("text-size-options").firstElementChild)?.focus({preventScroll:true});
 }
};
document.addEventListener("pointerdown",e=>{
 if(sizeButton.contains(e.target)){
  if(sizeMenu.hidden)rememberTextTarget();
 }else if(!sizeMenu.contains(e.target))closeTextSizes();
},true);
document.addEventListener("keydown",e=>{
 if(e.key==="Escape"&&!sizeMenu.hidden){e.preventDefault();closeTextSizes(true);refreshTextSize();}
});
const editorEl=$("editor"),paperScroll=$("paper-scroll"),toolsDock=editorEl.querySelector(".android-tools");
const paperNav=$("paper-nav"),paperUp=$("paper-up"),paperDown=$("paper-down");
function paperScrollStep(top,max,height,direction){
 return Math.max(0,Math.min(max,top+direction*Math.max(32,Math.floor(height*.72))));
}
function updatePaperNav(){
 const max=Math.max(0,paperScroll.scrollHeight-paperScroll.clientHeight);
 paperUp.setAttribute("aria-disabled",String(paperScroll.scrollTop<=1));
 paperDown.setAttribute("aria-disabled",String(paperScroll.scrollTop>=max-1));
}
for(const [button,direction] of [[paperUp,-1],[paperDown,1]]){
 // Keep the active text field and its keyboard while moving only the paper.
 for(const event of ["pointerdown","mousedown"])button.addEventListener(event,e=>e.preventDefault());
 button.onclick=()=>{
  if(button.getAttribute("aria-disabled")==="true")return;
  paperScroll.scrollTop=paperScrollStep(paperScroll.scrollTop,paperScroll.scrollHeight-paperScroll.clientHeight,paperScroll.clientHeight,direction);
  updatePaperNav();keepLabelInView();
 };
}
let viewportFrame=0,referenceHeight=0,referenceWidth=0,surfaceHeight=0;
function editorGeometry(view,layoutHeight){
 const width=Math.max(1,Math.min(1000,view.width)),height=Math.max(1,view.height);
 const zoomed=Math.abs(view.scale-1)>=.01;
 // At normal zoom keep the editor anchored to the layout viewport; only its
 // lower edge follows the keyboard. Preserve normal viewport tracking for zoom.
 const top=zoomed?view.y:0;
 return {left:(zoomed?view.x:0)+(view.width-width)/2,top,width,height:Math.max(1,height+view.y-top),
  viewportHeight:height,keyboard:!zoomed&&layoutHeight-height>80};
}
function labelShift(clip,rect,pad=6){
 const min=clip.top+pad,max=Math.max(min,clip.bottom-pad-rect.height);
 return Math.min(max,Math.max(min,rect.top))-rect.top;
}
function keepLabelInView(){
 if(!activeLabel?.isConnected)return;
 const field=activeLabel;
 field.style.transform="";
 if(field!==document.activeElement)return;
 const clip=paperScroll.getBoundingClientRect(),rect=field.getBoundingClientRect();
 if(clip.height<=0)return;
 const shift=labelShift(clip,rect);
 if(shift)field.style.transform="translateY("+shift+"px)";
}
function syncEditorViewport(){
 if(editorEl.hidden)return;
 const v=window.visualViewport,root=document.documentElement;
 const g=editorGeometry({x:v?.offsetLeft??0,y:v?.offsetTop??0,width:v?.width??root.clientWidth,height:v?.height??window.innerHeight,scale:v?.scale??1},Math.max(root.clientHeight,window.innerHeight));
 const widthChanged=Math.abs(g.width-referenceWidth)>24;
 const keyboard=g.keyboard||(!widthChanged&&referenceHeight-g.viewportHeight>80);
 editorEl.style.left=g.left+"px";editorEl.style.top=g.top+"px";editorEl.style.width=g.width+"px";editorEl.style.height=g.height+"px";
 editorEl.style.right="auto";editorEl.style.bottom="auto";editorEl.style.setProperty("--editor-height",g.viewportHeight+"px");
 paperNav.hidden=!(keyboard&&mode==="place-text");
 if(!surfaceHeight||widthChanged||!keyboard){
  referenceWidth=g.width;
  if(!keyboard)referenceHeight=g.viewportHeight;
  surfaceHeight=Math.max(80,paperScroll.clientHeight-$("attachments").offsetHeight);
  paperScroll.style.setProperty("--surface-height",surfaceHeight+"px");
 }
 updatePaperNav();
 keepLabelInView();
 positionTextSizes();
}
function scheduleEditorViewport(){
 if(viewportFrame)return;
 viewportFrame=requestAnimationFrame(()=>{viewportFrame=0;syncEditorViewport();});
}
window.addEventListener("resize",()=>scheduleEditorViewport(true));
window.addEventListener("scroll",()=>scheduleEditorViewport());
window.visualViewport?.addEventListener("resize",()=>scheduleEditorViewport(true));
window.visualViewport?.addEventListener("scroll",()=>scheduleEditorViewport());
editorEl.addEventListener("focusin",()=>scheduleEditorViewport(true));
paperScroll.addEventListener("scroll",()=>{updatePaperNav();keepLabelInView();positionTextSizes();},{passive:true});
new ResizeObserver(()=>scheduleEditorViewport(true)).observe(toolsDock);
refreshTextSize();
const icons={pen:'<path d="m4 20 5-1L20 8l-4-4L5 15l-1 5Zm10-14 4 4"/>',erase:'<path d="m4 14 9-9a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-8 8H8l-4-4a1.4 1.4 0 0 1 0-2Zm4-4 8 8m-4 2h8"/>'};
for(const id of Object.keys(icons)) $(id).innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">'+icons[id]+'</svg>';
const showError=msg=>{$("problem").hidden=!msg;$("problem").textContent=msg||""};
function openDB(){return new Promise((res,rej)=>{const req=indexedDB.open(dbName,1);req.onupgradeneeded=()=>req.result.createObjectStore("notes",{keyPath:"id"});req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error);req.onblocked=()=>rej(Error("blocked"));});}
function readAll(){return new Promise((resolve,reject)=>{const req=db.transaction("notes").objectStore("notes").getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function mutateNote(id, transform){return new Promise((resolve,reject)=>{
 const tx=db.transaction("notes","readwrite"), store=tx.objectStore("notes"), req=store.get(id);
 req.onsuccess=()=>{const next=transform(req.result);if(next===null)store.delete(id);else if(next)store.put(next);};
 tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);
});}
function put(rec){return mutateNote(rec.id, current=>({...rec,flagged:current?.flagged===true}));}
function refreshBrushSizes(){
 for(const id of ["width","eraser-width"]){
  const slider=$(id),preview=slider.parentElement.querySelector(".brush-preview");
  const val=Number(slider.value), ratio=(val-Number(slider.min))/(Number(slider.max)-Number(slider.min));
  preview.style.setProperty("--preview-size",(4+ratio*20)+"px");
  if(id==="width")preview.style.setProperty("--preview-color",$("color").value);
  $(id+"-value").value=val+" px";
 }
}
for(const id of ["width","eraser-width"]) $(id).addEventListener("input",refreshBrushSizes);
const swatches=[...document.querySelectorAll(".pen-swatch")];
for(const button of swatches){
 button.style.setProperty("--swatch",button.dataset.penColor);
 button.onclick=()=>{
  $("color").value=button.dataset.penColor;
  for(const option of swatches) option.setAttribute("aria-pressed",String(option===button));
  refreshBrushSizes();
 };
}
refreshBrushSizes();
function normalize(s){return s.normalize("NFKC").toLocaleLowerCase("ja");}
function noteText(n){return [n.title,n.body,...(n.labels||[]).map(x=>x.text)].filter(x=>x?.trim()).join("\n");}
function listMessage(message){$("list-message").textContent=message;clearTimeout(listMessageTimer);listMessageTimer=setTimeout(()=>{$("list-message").textContent="";},2800);}
function showNoteActions(n){selectedNote=n;$("note-flag").textContent=n.flagged?"フラグを外す":"フラグを付ける";const blank=!noteText(n);$("note-copy").disabled=blank;$("note-share").disabled=blank;if(!$("note-actions").open)$("note-actions").showModal();}
function wireNotePress(btn,n){
 let held=null, date=0, pointer=null, x=0,y=0;
 const stop=()=>{clearTimeout(held);held=null;pointer=null;};
 const invoke=()=>{date=Date.now()+1200;stop();showNoteActions(n);};
 btn.addEventListener("pointerdown",e=>{if(!e.isPrimary||e.button!==0)return;stop();pointer=e.pointerId;x=e.clientX;y=e.clientY;held=setTimeout(invoke,520);});
 btn.addEventListener("pointermove",e=>{if(e.pointerId===pointer&&Math.hypot(e.clientX-x,e.clientY-y)>10)stop();});
 for(const event of ["pointerup","pointercancel","pointerleave","lostpointercapture"])btn.addEventListener(event,stop);
 btn.addEventListener("contextmenu",e=>{e.preventDefault();invoke();});
 btn.addEventListener("keydown",e=>{if(e.key==="ContextMenu"||(e.shiftKey&&e.key==="F10")){e.preventDefault();invoke();}});
 btn.onclick=()=>{if(Date.now()<date||$("note-actions").open)return;edit(n);};
}
async function renderList(){
 const gen=++listGeneration, all=await readAll(), terms=normalize($("search").value).trim().split(/\s+/).filter(Boolean);
 if(gen!==listGeneration)return;
 const matches=all.sort((a,b)=>b.t-a.t).filter(n=>(!filterFlags||n.flagged===true)&&terms.every(x=>normalize(noteText(n)).includes(x)));
 const root=$("items");root.replaceChildren();
 for(const n of matches){
  const btn=document.createElement("button"),h=document.createElement("strong"),sub=document.createElement("span");
  btn.className="row";btn.type="button";btn.setAttribute("aria-haspopup","dialog");
  h.textContent=(n.flagged?"⚑ ":"")+(n.title.trim()||n.body.trim().split("\n")[0].slice(0,45)||n.labels?.[0]?.text.slice(0,45)||"タイトルなし");
  sub.textContent=new Date(n.t).toLocaleString("ja-JP")+(n.body?"　"+n.body.trim().slice(0,75):"");
  btn.append(h,sub);wireNotePress(btn,n);root.append(btn);
 }
 if(!matches.length){const empty=document.createElement("p");empty.className="hint";empty.textContent=terms.length?"一致するメモはありません。":filterFlags?"フラグ付きのメモはありません。":"まだメモはありません。";root.append(empty);}
}
function refreshList(){return renderList().catch(()=>showError("メモを読み込めません。"));}
$("flag-only").onclick=()=>{filterFlags=!filterFlags;$("flag-only").setAttribute("aria-pressed",String(filterFlags));void refreshList();};
$("actions-close").onclick=()=>$("note-actions").close();
$("note-flag").onclick=async()=>{const n=selectedNote;$("note-actions").close();if(!n)return;try{await mutateNote(n.id,current=>current?{...current,flagged:!n.flagged}:undefined);await refreshList();}catch{listMessage("フラグを変更できませんでした。");}};
function manualCopy(text){$("copy-value").value=text;$("manual-copy").showModal();$("copy-value").focus();$("copy-value").select();}
$("copy-close").onclick=()=>$("manual-copy").close();
$("note-copy").onclick=async()=>{const text=selectedNote?noteText(selectedNote):"";$("note-actions").close();if(!text)return;try{await navigator.clipboard.writeText(text);listMessage("すべての文字をコピーしました。");}catch{manualCopy(text);}};
$("note-share").onclick=async()=>{const text=selectedNote?noteText(selectedNote):"";$("note-actions").close();if(!text)return;try{if(navigator.share)await navigator.share({text});else manualCopy(text);}catch(e){if(e.name!=="AbortError")manualCopy(text);}};
$("note-remove").onclick=()=>{pendingDeletion=selectedNote?.id||null;$("note-actions").close();if(pendingDeletion)$("note-deletion").showModal();};
$("deletion-cancel").onclick=()=>$("note-deletion").close();
$("deletion-confirm").onclick=async()=>{const id=pendingDeletion;pendingDeletion=null;$("note-deletion").close();if(!id)return;try{await mutateNote(id,()=>null);await refreshList();}catch{listMessage("メモを削除できませんでした。");}};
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
 const panel=$("settings"), drawing=next==="pen"||next==="erase";
 const visible=drawing&&(!toggle||mode!==next||panel.hidden);
 if(activeLabel)activeLabel.blur();
 selectedLabel=null;closeTextSizes();
 mode=next;
 sizeButton.hidden=next!=="place-text";
 sizeButton.parentElement.classList.toggle("text-tools",next==="place-text");
 refreshTextSize();
 panel.hidden=!visible;
 for(const tool of ["pen","erase"]){
  $(tool).setAttribute("aria-expanded",String(visible));
  $(tool).setAttribute("aria-controls","settings");
 }
 for(const id of ["type","pen","erase","place-text"]) $(id).setAttribute("aria-pressed",String(id===next));
 ink.classList.toggle("active",drawing);body.readOnly=next!=="type";
 body.placeholder=next==="type"?"いま思ったことを…":"";
 textLayer.classList.toggle("placing",next==="place-text");
 if(next!=="type")document.activeElement?.blur();
 renderLabels();
}
function toolbar(){ $("undo").disabled=step===0;$("redo").disabled=step===history.length-1;$("clear").disabled=!strokes.some(s=>!s.erase);}
function addHistory(next){history.splice(step+1);history.push(next);if(history.length>70)history.shift();step=history.length-1;strokes=next;toolbar();redraw();changed();}
function moveHistory(delta){if(step+delta<0||step+delta>=history.length)return;step+=delta;strokes=history[step];toolbar();redraw();changed();}
function pos(e){const r=ink.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];}
ink.addEventListener("pointerdown",e=>{if((mode!=="pen"&&mode!=="erase")||current||e.button!==0)return;e.preventDefault();ink.setPointerCapture(e.pointerId);current={ptr:e.pointerId,erase:mode==="erase",color:$("color").value,width:mode==="erase"?Number($("eraser-width").value):Number($("width").value),points:[pos(e)]};redraw();});
ink.addEventListener("pointermove",e=>{if(current?.ptr!==e.pointerId)return;const events=e.getCoalescedEvents?.();for(const v of events?.length?events:[e])current.points.push(pos(v));redraw();});
for (const event of ["pointerup","pointercancel","lostpointercapture"]) ink.addEventListener(event,e=>{if(current?.ptr!==e.pointerId)return;const s=current;current=null;delete s.ptr;addHistory([...strokes,s]);});
function positionLabel(el,label){
 const size=labelSize(label),minWidth=Math.max(28,Math.ceil(size+4)),minHeight=Math.max(24,Math.ceil(size*1.4));
 el.style.fontSize=size+"px";
 el.style.left="min("+label.x*100+"%, calc(100% - "+minWidth+"px))";
 el.style.top="min("+label.y*100+"%, calc(100% - "+minHeight+"px))";
 el.style.maxWidth="max("+minWidth+"px, min(240px, "+(100-label.x*100)+"%))";
}
function renderLabels(){
 const list=[];
 for(const label of labels){
  const el=document.createElement("button");el.type="button";el.className="paper-label";el.textContent=label.text;el.tabIndex=mode==="place-text"?0:-1;
  positionLabel(el,label);
  el.classList.toggle("selected",mode==="place-text"&&label===selectedLabel);
  el.onclick=e=>{
   if(mode!=="place-text")return;
   e.stopPropagation();
   let offset=null;
   if(e.detail>0){
    const caret=document.caretPositionFromPoint?.(e.clientX,e.clientY);
    const range=caret?null:document.caretRangeFromPoint?.(e.clientX,e.clientY);
    const node=caret?.offsetNode||range?.startContainer;
    if(node?.nodeType===3&&el.contains(node))offset=caret?.offset??range.startOffset;
   }
   startLabel(label,offset);
  };
  list.push(el);
 }
 activeLabel=null;
 textLayer.replaceChildren(...list);
}
function finishLabel(input,label){
 if(activeLabel!==input)return;
 activeLabel=null;
 if(!label.text.trim()){
  labels=labels.filter(l=>l!==label);
  if(selectedLabel===label)selectedLabel=null;
 }
 renderLabels();refreshTextSize();
}
function resizeLabelInput(input){
 const units=Math.max(0,...input.value.split("\n").map(line=>Array.from(line).reduce((sum,c)=>sum+(/[\u0000-\u00ff]/.test(c)?1:2),0)));
 input.style.width=Math.min(32,Math.max(3,units+2))+"ch";
 input.style.height="auto";
 input.style.height=Math.max(24,input.scrollHeight+1)+"px";
}
function startLabel(label,offset=null){
 if(activeLabel){
  activeLabel.blur();
  // Removing the old field can redraw the labels. Resolve the new target afterward.
 }
 const existing=labels.indexOf(label);
 if(existing<0)labels.push(label);
 else textLayer.children[existing]?.remove();
 selectedLabel=label;closeTextSizes();refreshTextSize();
 for(const el of textLayer.children)el.classList.remove("selected");
 const input=document.createElement("textarea");input.rows=1;input.autocomplete="off";input.className="paper-label-input";input.maxLength=200;input.value=label.text;input.setAttribute("aria-label","配置する文字");positionLabel(input,label);resizeLabelInput(input);
 activeLabel=input;
 input.oninput=()=>{label.text=input.value;resizeLabelInput(input);changed();};
 input.onblur=()=>finishLabel(input,label);
 textLayer.append(input);resizeLabelInput(input);
 // Focus inside the same tap gesture so Android can open the keyboard.
 input.focus({preventScroll:true});
 const end=Math.min(input.value.length,Math.max(0,offset??input.value.length));
 input.setSelectionRange(end,end);
}
// Keep the old input alive until the click selects the new target. Otherwise blur
// replaces the clicked label button before click can fire, losing the tap.
textLayer.addEventListener("pointerdown",e=>{
 if(mode==="place-text"&&e.isPrimary&&e.button===0&&e.target!==activeLabel)e.preventDefault();
});
textLayer.addEventListener("click",e=>{
 if(mode!=="place-text"||e.target!==textLayer||labels.filter(l=>l.text.trim()).length>=32)return;
 const [x,y]=pos(e);startLabel({x,y,text:"",fontSize:lastTextSize});
});
function releaseURLs(){for(const url of urls)URL.revokeObjectURL(url);urls=[];}
function renderFiles(){releaseURLs();const a=$("attachments");a.replaceChildren();for(const file of note.files){const wrap=document.createElement("span"), link=document.createElement("a"),del=document.createElement("button");
 wrap.className="file"; const url=URL.createObjectURL(file.blob);urls.push(url);link.href=url;link.textContent="📎 "+file.name;link.target="_blank";link.rel="noopener noreferrer";del.type="button";del.textContent="×";del.setAttribute("aria-label",file.name+"を外す");del.onclick=()=>{note.files=note.files.filter(x=>x.id!==file.id);renderFiles();changed();};wrap.append(link,del);a.append(wrap);
}}
function edit(existing){note=existing||{id:crypto.randomUUID(),title:"",body:"",strokes:[],files:[]};revision=saved=0;title.value=note.title;body.value=note.body;labels=(note.labels||[]).map(l=>({...l}));strokes=note.strokes;history=[strokes];step=0;current=null;setMode(existing&&body.value.trim()&&!labels.length&&!strokes.length?"type":"place-text");toolbar();renderFiles();showError("");$("status").textContent="";$("list").hidden=true;$("editor").hidden=false;referenceHeight=referenceWidth=surfaceHeight=0;paperScroll.style.removeProperty("--surface-height");paperScroll.scrollTop=0;window.scrollTo(0,0);syncEditorViewport();redraw();scheduleEditorViewport();}
function changed(){revision++;$("status").textContent="保存中…";clearTimeout(timer);timer=setTimeout(()=>{void persist();},300);}
function persist(){
 clearTimeout(timer);if(!note||revision===saved)return queue;
 const ver=revision, id=note.id, rec={...note,t:Date.now(),title:title.value,body:body.value,strokes,labels:labels.filter(l=>l.text.trim()).map(l=>({...l})),files:[...note.files]};
 if(!rec.title.trim()&&!rec.body.trim()&&!rec.strokes.length&&!rec.labels.length&&!rec.files.length&&!note.t){$("status").textContent="";return queue;}
 queue=queue.catch(()=>{}).then(()=>put(rec)).then(()=>{if(note?.id===id){note.t=rec.t;saved=ver;if(revision===ver){$("status").textContent="端末に保存済み";showError("");}}}).catch(()=>{$("status").textContent="未保存";showError("メモを保存できません。ブラウザのストレージを確認し、もう一度保存してください。");throw Error("unsaved");});
 queue.catch(()=>{});return queue;
}
async function closeEditor(){try{if(activeLabel)activeLabel.blur();await persist();await renderList();note=null;releaseURLs();$("editor").hidden=true;$("list").hidden=false;window.scrollTo(0,0);}catch{}}
$("new").onclick=()=>{if(!ready)return;edit();setMode("type");body.focus({preventScroll:true});body.setSelectionRange(0,0);};$("search").oninput=()=>{if(ready)renderList().catch(()=>showError("メモを読み込めません。"));};
$("save").onclick=closeEditor;$("back").onclick=closeEditor;
for(const event of ["visibilitychange","pagehide"]) addEventListener(event,()=>{if(note&&document.visibilityState==="hidden")void persist();},true);
title.oninput=body.oninput=changed;
$("type").onclick=()=>{setMode("type");body.focus();};$("pen").onclick=()=>setMode("pen",true);$("erase").onclick=()=>setMode("erase",true);
$("undo").onclick=()=>moveHistory(-1);$("redo").onclick=()=>moveHistory(1);
$("clear").onclick=()=>$("dialog").showModal();$("cancel").onclick=()=>$("dialog").close();$("confirm").onclick=()=>{$("dialog").close();addHistory([]);};
$("place-text").onclick=()=>{if(mode!=="place-text")setMode("place-text");};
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

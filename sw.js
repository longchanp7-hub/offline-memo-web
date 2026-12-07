"use strict";
const prefix="offline-memo-web:", version=prefix+"020", root=new URL("./",self.registration.scope);
const entry=new URL("index.html",root).href;
const assets=["index.html","style.css","app.js","manifest.webmanifest","icon.svg","icon-192.png","icon-512.png"].map(name=>new URL(name,root).href);
self.addEventListener("install",e=>e.waitUntil(caches.open(version).then(c=>c.addAll(assets.map(url=>new Request(url,{cache:"reload"})))).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(prefix)&&k!==version).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=="GET"||u.origin!==root.origin||!u.pathname.startsWith(root.pathname))return;
 const navigate=e.request.mode==="navigate"&&(u.pathname===root.pathname||u.pathname===new URL(entry).pathname);
 u.search="";u.hash="";const key=navigate?entry:u.href;
 if(!navigate&&!assets.includes(key))return;
 e.respondWith((async()=>{
  try{const res=await fetch(e.request,{cache:"no-cache"});if(res.ok)return res;}
  catch{}
  return (await (await caches.open(version)).match(key))||new Response("オフラインです。", {status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});
 })());
});
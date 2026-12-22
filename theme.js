// Run before styles and splash to restore a manual choice on first paint.
(()=>{
 'use strict';
 const root=document.documentElement,meta=document.querySelector('meta[name="theme-color"]');
 const key='df-appearance-v1',media=window.matchMedia('(prefers-color-scheme: dark)');
 let mode='system',nativeDark,stored=true;
 try{
  const value=localStorage.getItem(key);
  if(['dark','light'].includes(value))mode=value;
 }catch{stored=false;}
 function apply(){
  const dark=mode==='system'?(nativeDark??media.matches):mode==='dark';
  root.dataset.theme=dark?'dark':'light';
  root.style.colorScheme=root.dataset.theme;
  meta.content=dark?'#0b201c':'#00380e';
  const status=document.getElementById('appearance-status');
  if(status)status.textContent=(mode==='system'?'Following device · ':'')+(dark?'Dark':'Light')+(stored?'':' · Setting available for this session only');
 }
 apply();
 media.addEventListener('change',apply);
 window.addEventListener('df-device-theme',event=>{
  if(typeof event.detail==='boolean'){nativeDark=event.detail;root.dataset.deviceTheme=nativeDark?'dark':'light';apply();}
 });
 document.addEventListener('DOMContentLoaded',()=>{
  const form=document.getElementById('appearance');
  form.querySelector('input[value="'+mode+'"]').checked=true;
  form.addEventListener('change',event=>{
   mode=event.target.value;
   try{localStorage.setItem(key,mode);stored=true;}catch{stored=false;}
   apply();
  });
  apply();
 });
})();

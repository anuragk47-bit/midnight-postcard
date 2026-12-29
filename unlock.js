'use strict';
(()=>{
  const $=s=>document.querySelector(s);
  const note=$('.lock-note'), hint=$('#lock-hint'), keys=$('#keys');
  const slots=[...document.querySelectorAll('.digits span')];
  const initial=hint.textContent, utf=new TextEncoder();
  let typed='', checking=false;
  const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
  async function request(url,options={}){
    const ctl=new AbortController();
    const timer=setTimeout(()=>ctl.abort(),35000);
    try{
      const cache=url.startsWith('postcard.bin?v=')?'force-cache':'no-store';
      const response=await fetch(url,{...options,signal:ctl.signal,cache,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'});
      if(response.status===403)return {message:'Nope, try once more :)'};
      if(response.status===429){
        const seconds=Number((await response.json()).retry)||60;
        return {message:'Too many tries. Wait '+Math.ceil(seconds/60)+' min.'};
      }
      if(!response.ok)throw Error('unavailable');
      return options.method==='POST'||url.endsWith('.json')?await response.json():await response.arrayBuffer();
    }finally{clearTimeout(timer)}
  }
  function draw(){
    slots.forEach((el,i)=>el.textContent=typed[i]||'');
    $('.digits').setAttribute('aria-label',typed.length+' of 4 digits entered');
  }
  function retry(message){
    typed='';draw();note.classList.add('wrong');
    hint.textContent=message;checking=false;
  }
  // Small, optional read-ahead after successful unlock. Failures fall back
  // to the album's normal fetches, and never block the scrapbook itself.
  async function prepareAlbum(key,envelope){
    if(!envelope)return null;
    const packed=Uint8Array.from(atob(envelope),c=>c.charCodeAt(0));
    const proof=hex(await crypto.subtle.decrypt({
      name:'AES-GCM',iv:packed.subarray(0,12),additionalData:utf.encode('Midnight album request v1')
    },key,packed.subarray(12)));
    const read=async(op,args)=>{
      const ctl=new AbortController();
      const timer=setTimeout(()=>ctl.abort(),4500);
      try{
        const body=new FormData();
        for(const [k,v] of Object.entries({proof,op,...args}))body.set(k,v);
        const r=await fetch('https://pocket-prints-sync.hatchable.site/api/album',{
          method:'POST',body,signal:ctl.signal,cache:'no-store',
          credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'
        });
        return r.ok?await r.json():null;
      }catch{return null}finally{clearTimeout(timer)}
    };
    const first=await read('list',{after:'0'});
    if(!Array.isArray(first?.items))return null;
    const batches=new Map();
    let cached=false;
    try{cached=localStorage.getItem('album-previews-ready')==='yes'}catch{}
    if(!cached&&first.items.length<300){
      const newest=first.items.filter(r=>!r.gone&&r.has_preview).slice(-12).reverse();
      for(let i=0;i<newest.length;i+=4){
        const items=newest.slice(i,i+4).map(r=>r.item).join(',');
        batches.set(items,read('previews',{items}));
      }
    }
    return {first,batches,at:Date.now()};
  }
  async function open(code){
    const metadata=request('postcard.json').catch(()=>null);
    const proof=hex(await crypto.subtle.digest('SHA-256',utf.encode('postcard-v2/'+code)));
    const result=await request('https://pocket-prints-sync.hatchable.site/api/postcard',{method:'POST',body:new URLSearchParams({proof})});
    if(result.message)return retry(result.message);
    if(!/^[a-f0-9]{64}$/.test(result.factor))throw Error('service');
    const salt=Uint8Array.from(result.factor.match(/../g),s=>parseInt(s,16));
    const base=await crypto.subtle.importKey('raw',utf.encode(code),'PBKDF2',false,['deriveKey']);
    const key=crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},base,{name:'AES-GCM',length:256},false,['decrypt']);
    hint.textContent='Opening your scrapbook…';
    const {version,album}=await metadata||{};
    if(!version)throw Error('download');
    const warm=key.then(k=>prepareAlbum(k,album)).catch(()=>null);
    const data=new Uint8Array(await request('postcard.bin?v='+encodeURIComponent(version)));
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12),additionalData:utf.encode('Midnight Postcard v2')},await key,data.subarray(12));
    hint.textContent='You got it!';
    note.classList.add('unlocked');
    $('.padlock use').setAttribute('href','#mail');
    if(!matchMedia('(prefers-reduced-motion:reduce)').matches)await new Promise(r=>setTimeout(r,430));
    document.open();
    window.postcardPreload=warm;
    document.write(new TextDecoder().decode(bytes));
    document.close();
    window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  }
  function press(key){
    if(checking)return;
    note.classList.remove('wrong');
    hint.textContent=initial;
    if(key==='clear')typed='';
    else if(key==='erase')typed=typed.slice(0,-1);
    else typed+=key;
    draw();
    if(typed.length!==4)return;
    checking=true;
    hint.textContent='One little second…';
    const code=typed;typed='';
    slots.forEach(el=>el.textContent='•');
    open(code).catch(()=>retry('Couldn’t connect. Try again in a moment.'));
  }
  for(const key of ['1','2','3','4','5','6','7','8','9','clear','0','erase']){
    const button=document.createElement('button');
    if(key==='erase'){
      button.id='erase';button.setAttribute('aria-label','Delete last digit');
      button.innerHTML='<svg viewBox="0 0 34 24"><path d="M2 12 10 2 32 2 32 22 10 22ZM16 7l10 10m-10 0L26 7"/></svg>';
    }else if(key==='clear'){button.id='clear';button.textContent='Clear'}
    else button.textContent=key;
    button.onclick=()=>press(key);keys.append(button);
  }
  document.addEventListener('keydown',e=>{
    if(e.repeat||e.altKey||e.metaKey||e.ctrlKey)return;
    if(/^[0-9]$/.test(e.key))press(e.key);
    else if(e.key==='Backspace'){e.preventDefault();press('erase')}
    else if(e.key==='Delete')press('clear');
  });
})();

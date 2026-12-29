'use strict';
(async function(){
  const launch=window.postcardFragment||'';
  delete window.postcardFragment;
  const $=id=>document.getElementById(id);
  const hint=$('hint'), status=$('status'), button=$('open'), other=$('other'), form=$('invite'), shared=$('shared-pass'), sharedCode=$('shared-code');
  const utf=new TextEncoder();
  const random=size=>crypto.getRandomValues(new Uint8Array(size));
  const encode=src=>btoa(String.fromCharCode(...new Uint8Array(src))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const digest=async data=>encode(await crypto.subtle.digest('SHA-256',data));
  const aad=utf.encode('Midnight Postcard v1');
  const encryptionKey=(raw,usages)=>crypto.subtle.importKey('raw',raw,'AES-GCM',false,usages);
  const params=iv=>({name:'AES-GCM',iv,additionalData:aad});
  const label='Midnight Postcard';
  let manifest,storageId,invitation,device,mode,codeUnlocked=false;

  function action(name,caption,explanation){
    mode=name;
    hint.textContent=explanation;
    status.textContent='';
    form.hidden=name!=='invite';
    shared.hidden=true;
    button.hidden=!form.hidden;
    button.querySelector('span').textContent=caption;
    other.hidden=!(name==='unlock'||name==='finish');
    other.textContent=name==='finish'?'Start setup again':'Use a new invitation';
  }
  function askForSharedCode(){
    shared.hidden=false;
    form.hidden=true;
    button.hidden=true;
    other.hidden=true;
    hint.textContent='A little code only you two know, then your device lock.';
    sharedCode.focus();
  }
  function askForLink(){
    action('invite','','Open the private link you received to set up this device. You can also paste it here.');
  }
  function display(){
    if(device&&(device.wrapped||invitation)){
      action('unlock','Unlock postcard','Use your device’s face recognition, fingerprint or PIN.');
    }else if(invitation){
      action('register','Set up passkey','Use your device lock to open this little surprise. Your face stays private.');
    }else{
      askForLink();
      if(device)hint.textContent='This device needs the private invitation link each time. Open it or paste it below.';
    }
  }
  async function readInvitation(fragment){
    if(!/^#open=[a-zA-Z0-9_-]{86}$/.test(fragment))return null;
    const key=decode(fragment.slice(6));
    return key.length===64&&await digest(key)===manifest.invite?key:null;
  }
  function persist(){
    try{localStorage.setItem(storageId,JSON.stringify(device));return true}
    catch{return false}
  }
  function verified(credential){
    if(!credential)throw Error('cancelled');
    const data=credential.response.authenticatorData||credential.response.getAuthenticatorData?.();
    if(!data||(new Uint8Array(data)[32]&5)!==5)throw Error('verification');
    return credential.getClientExtensionResults().prf?.results?.first;
  }
  async function wrap(result){
    const iv=random(12);
    const key=await encryptionKey(result,['encrypt']);
    device.iv=encode(iv);
    device.wrapped=encode(await crypto.subtle.encrypt(params(iv),key,invitation));
    persist();
  }
  async function create(){
    const salt=random(32);
    const credential=await navigator.credentials.create({publicKey:{
      rp:{name:label,id:location.hostname},
      user:{id:random(32),name:label,displayName:label},
      challenge:random(32),
      pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
      authenticatorSelection:{userVerification:'required',residentKey:'preferred'},
      hints:['client-device'],timeout:90000,attestation:'none',
      extensions:{prf:{eval:{first:salt}}}
    }});
    const secret=verified(credential);
    device={id:encode(credential.rawId),salt:encode(salt)};
    persist();
    if(secret)await wrap(secret);
    else if(credential.getClientExtensionResults().prf?.enabled){
      action('finish','Confirm passkey','Confirm once more so you can use the regular website link next time.');
      return;
    }
    display();
    await reveal();
  }
  async function use(){
    const credential=await navigator.credentials.get({publicKey:{
      rpId:location.hostname,challenge:random(32),timeout:90000,
      userVerification:'required',hints:['client-device'],
      allowCredentials:[{type:'public-key',id:decode(device.id)}],
      extensions:{prf:{eval:{first:decode(device.salt)}}}
    }});
    if(!credential||encode(credential.rawId)!==device.id)throw Error('verification');
    const secret=verified(credential);
    if(device.wrapped){
      if(!secret)throw Error('missing-secret');
      const key=await encryptionKey(secret,['decrypt']);
      invitation=new Uint8Array(await crypto.subtle.decrypt(params(decode(device.iv)),key,decode(device.wrapped)));
    }else if(secret&&invitation)await wrap(secret);
    await reveal();
  }
  async function reveal(){
    if(!invitation||await digest(invitation)!==manifest.invite)throw Error('verification');
    status.textContent='Opening your postcard…';
    const response=await fetch('postcard.bin?v='+encodeURIComponent(manifest.version),{referrerPolicy:'no-referrer'});
    if(!response.ok)throw Error('download');
    const data=new Uint8Array(await response.arrayBuffer());
    const key=await encryptionKey(invitation.subarray(0,32),['decrypt']);
    const bytes=await crypto.subtle.decrypt(params(data.subarray(0,12)),key,data.subarray(12));
    const page=new TextDecoder().decode(bytes);
    const pairing='pp1-'+encode(invitation.subarray(32));
    invitation.fill(0);
    invitation=null;
    document.open();
    window.postcardAlbum=pairing;
    document.write(page);
    document.close();
    window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  }
  button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=other.disabled=true;
    status.textContent='';
    try{
      if(mode==='register')await create();
      else await use();
    }catch(e){
      if(e.name==='NotAllowedError'||e.name==='AbortError')status.textContent='Still locked. Try again when you’re ready.';
      else if(e.message==='download'||e.name==='TypeError')status.textContent='Check your connection and try again.';
      else if(e.name==='NotSupportedError'||e.name==='SecurityError')status.textContent='Open the invitation in Safari, Chrome or Edge with a device lock enabled.';
      else status.textContent='Couldn’t unlock. Try again or open the original invitation in your regular browser.';
    }finally{button.disabled=other.disabled=false}
  };
  other.onclick=()=>{
    if(mode==='finish'&&invitation){
      device=null;display();
    }else{askForLink();$('link').focus()}
  };
  shared.onsubmit=e=>{
    e.preventDefault();
    if(sharedCode.value==='0130'){
      codeUnlocked=true;
      sharedCode.value='';
      if(invitation||device)display();else askForLink();
    }else{
      status.textContent='That code is not quite right.';
      sharedCode.select();
    }
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    const raw=$('link').value.trim();
    $('link').value='';
    try{
      const url=new URL(raw);
      if(url.origin!==location.origin||url.pathname!==location.pathname.replace(/index\.html$/,''))throw Error();
      const seed=await readInvitation(url.hash);
      if(!seed)throw Error();
      invitation=seed;
      device=null;
      display();
    }catch{status.textContent='That link didn’t match. Paste the full private link.'}
  };
  if(!crypto.subtle){
    hint.textContent='Open your invitation in a modern browser with JavaScript enabled.';
    return;
  }
  try{
    const response=await fetch('postcard.json',{cache:'no-store'});
    if(!response.ok)throw Error();
    manifest=await response.json();
    storageId='midnight-postcard-v1/'+manifest.invite;
    try{device=JSON.parse(localStorage.getItem(storageId))}catch{}
    invitation=await readInvitation(launch);
    if(codeUnlocked){
      if(launch&&!invitation)status.textContent='That invitation didn’t match. Check the full link.';
      display();
    }else askForSharedCode();
    if(launch&&!invitation)status.textContent='That invitation didn’t match. Check the full link.';
  }catch{
    hint.textContent='Can’t reach the postcard. Reopen the original link when you’re online.';
  }
})();

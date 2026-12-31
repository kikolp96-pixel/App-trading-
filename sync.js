// Alpha FX: início de sessão e sincronização com o Supabase
(()=>{
const URL_='https://fptncyrchzfdzbqaanan.supabase.co',KEY='sb_publishable_O9BPWdDD1UhFv0YaFrM8tQ_-8E1hLIe';
const q=id=>document.getElementById(id);
const COLS=['trades','events','extra'];
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch(e){return d}};
const write=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
let okAt=0,ses=read('sessao',null),busy=false,again=false,last=0,seen='';
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v);
const hash=s=>{let a=0xdeadbeef,b=0x41c6ce57;for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);a=Math.imul(a^c,2654435761);b=Math.imul(b^c,1597334677)}return(a>>>0).toString(36)+(b>>>0).toString(36)+s.length};
const status=t=>{q('syncmsg').textContent=t};
const gate=on=>{document.body.classList.toggle('locked',on);q('gate').hidden=!on};

async function auth(type,body){const r=await fetch(URL_+'/auth/v1/token?grant_type='+type,{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(d.error_description||d.msg||''),{status:r.status});
 ses={access:d.access_token,refresh:d.refresh_token,exp:Date.now()+d.expires_in*1000,uid:d.user.id,email:d.user.email};write('sessao',ses)}
function drop(msg){ses=null;localStorage.removeItem('sessao');gate(true);q('loginmsg').textContent=msg||''}
async function token(){if(!ses)throw new Error('sem sessão');
 if(Date.now()>ses.exp-60000){try{await auth('refresh_token',{refresh_token:ses.refresh})}catch(e){if(e.status>=400&&e.status<500&&e.status!==429)drop('A sessão terminou. Entre outra vez.');throw e}}
 return ses.access}
async function api(path,opt={}){const r=await fetch(URL_+path,{...opt,headers:{apikey:KEY,Authorization:'Bearer '+await token(),...opt.headers}});
 if(!r.ok)throw Object.assign(new Error('erro '+r.status),{status:r.status});return r}
const json=(method,body,h)=>({method,headers:{'Content-Type':'application/json',...h},body:JSON.stringify(body)});

// registos: compara aparelho, base de dados e o que foi sincronizado da última vez
async function records(uid){
 const remote=[];for(let o=0;;o+=1000){const page=await(await api('/rest/v1/records?select=collection,id,data,deleted&order=collection,id&limit=1000&offset='+o)).json();remote.push(...page);if(page.length<1000)break}
 const base=read('sync-base',{}),push=[],gone=[];let changed=false;
 for(const c of COLS){
  const raw=localStorage.getItem(c);let list=[];
  if(raw!==null){list=JSON.parse(raw);if(!Array.isArray(list))throw new Error('dados locais ilegíveis')}
  const L=new Map(list.map(x=>[String(x.id),x])),R=new Map(remote.filter(x=>x.collection===c).map(x=>[x.id,x]));
  const ids=new Set([...L.keys(),...R.keys(),...Object.keys(base).filter(k=>k.startsWith(c+'/')).map(k=>k.slice(c.length+1))]);
  let edited=false;
  for(const id of ids){const k=c+'/'+id,l=L.get(id),r=R.get(id),lv=l&&{...l,id:undefined},rv=r&&!r.deleted?{...r.data,id:undefined}:undefined;
   const lh=l?hash(stable(lv)):null,rh=rv?hash(stable(rv)):null,b=base[k]??null;
   if(lh===rh){if(lh)base[k]=lh;else delete base[k];continue}
   const lchg=lh!==b&&!(raw===null&&!l),rchg=r?rh!==b:false;
   if(l&&(!r||(lchg&&!(rchg&&lh===b))||(!rchg&&lh===b))){
     // o aparelho tem a versão mais recente (ou a base de dados não a tem)
     push.push({k,h:lh,row:{user_id:uid,collection:c,id,data:lv,deleted:false,updated_at:new Date().toISOString()}})}
   else if(!l&&lchg&&!rchg&&r&&!r.deleted){push.push({k,h:null,row:{user_id:uid,collection:c,id,data:{},deleted:true,updated_at:new Date().toISOString()}});if(c==='trades')gone.push(id)}
   else if(r&&!r.deleted){L.set(id,{...r.data,id});base[k]=rh;edited=true}
   else if(r&&r.deleted){if(l){L.delete(id);edited=true}delete base[k]}
  }
  if(edited){write(c,[...L.values()]);changed=true}
 }
 for(let i=0;i<push.length;i+=200){const part=push.slice(i,i+200);
  await api('/rest/v1/records?on_conflict=user_id,collection,id',json('POST',part.map(p=>p.row),{Prefer:'resolution=merge-duplicates,return=minimal'}));
  for(const p of part)if(p.h)base[p.k]=p.h;else delete base[p.k];write('sync-base',base)}
 write('sync-base',base);
 return{changed,gone}}

// fotos: espaço privado, uma pasta por utilizador
async function photos(uid,gone){
 const listed=await(await api('/storage/v1/object/list/fotos',json('POST',{prefix:uid,limit:1000}))).json();
 const R=new Map(listed.map(o=>[o.name,o.updated_at])),map=read('sync-fotos',{});let got=false;
 for(const t of read('trades',[]))for(const[has,key,name]of[[t.photo,t.id,t.id+'_1'],[t.photo2,t.id+':2',t.id+'_2']]){if(!has)continue;
  const local=await getPhoto(key),h=local?hash(local):null,m=map[name],file='/storage/v1/object/fotos/'+uid+'/'+encodeURIComponent(name);
  if(local&&(!R.has(name)||(m&&h!==m.h))){const blob=await(await fetchData(local));
   await api(file,{method:'POST',headers:{'Content-Type':blob.type,'x-upsert':'true'},body:blob});map[name]={h,r:null}}
  else if(R.has(name)&&(!local||(m&&m.r&&m.r!==R.get(name)))){const blob=await(await api(file)).blob();
   const url=await new Promise((ok,ko)=>{const f=new FileReader();f.onload=()=>ok(f.result);f.onerror=ko;f.readAsDataURL(blob)});
   await putPhoto(key,url);map[name]={h:hash(url),r:R.get(name)};got=true}
  else if(local&&R.has(name))map[name]={h,r:R.get(name)};
 }
 const del=gone.flatMap(id=>[id+'_1',id+'_2']).filter(n=>R.has(n)).map(n=>uid+'/'+n);
 if(del.length)await api('/storage/v1/object/fotos',json('DELETE',{prefixes:del}));
 write('sync-fotos',map);return got}
function fetchData(u){const[head,b64]=u.split(','),bin=atob(b64),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return new Blob([a],{type:head.slice(5,head.indexOf(';'))})}

const fingerprint=()=>COLS.map(c=>localStorage.getItem(c)||'').join('\u0001');
function refresh(){offline();q('status').textContent='Guardado neste aparelho e na sua conta.';
 if(view!=='nova'&&!(document.activeElement&&/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)))render()}
async function sync(){
 if(!ses)return;if(busy){again=true;return}
 if(!navigator.onLine){status('Sem internet. Sincroniza quando houver ligação.');return}
 busy=true;status('A sincronizar…');
 try{await token();const uid=ses.uid;
  const owner=read('sync-owner',null);if(owner&&owner!==uid){status('Este aparelho tem dados de outra conta. Não sincronizei.');return}
  write('sync-owner',uid);
  const{changed,gone}=await records(uid);if(changed)refresh();
  if(await photos(uid,gone))refresh();
  seen=fingerprint();last=Date.now();okAt=last;q('status').textContent='Guardado neste aparelho e na sua conta.';status('Sincronizado às '+new Date().toLocaleTimeString('pt-PT',{hour:'2-digit',minute:'2-digit'}))}
 catch(e){last=Date.now();status('Não foi possível sincronizar. Volto a tentar.'+(e.status?' ('+e.status+')':''))}
 finally{busy=false;if(again){again=false;setTimeout(sync,500)}}}

// no Mac e em ecrãs deitados, o ecrã de entrada cabe inteiro
const fit=()=>q('gatesvg').setAttribute('preserveAspectRatio',innerWidth/innerHeight>.67?'xMidYMid meet':'xMidYMid slice');
addEventListener('resize',fit);fit();
q('gmail').onclick=e=>{e.preventDefault();q('emailbox').hidden=false;q('em').focus()};
q('ggoogle').onclick=async e=>{e.preventDefault();q('gatemsg').textContent='A abrir o Google…';
 const b64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 try{const ver=b64(crypto.getRandomValues(new Uint8Array(48))),ch=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ver))));
  const st=await(await fetch(URL_+'/auth/v1/settings',{headers:{apikey:KEY}})).json();
  if(!st.external?.google){q('gatemsg').textContent='O Google ainda não está ativado no Supabase. Use o e-mail.';return}
  localStorage.setItem('google-ver',ver);
  location.assign(URL_+'/auth/v1/authorize?'+new URLSearchParams({provider:'google',redirect_to:location.origin+location.pathname,code_challenge:ch,code_challenge_method:'s256'}))}
 catch(err){q('gatemsg').textContent='Não foi possível ligar. Verifique a internet.'}};
function entered(fresh){q('gatemsg').textContent='';gate(false);
 if(fresh){scrollTo(0,0);document.body.classList.add('entrar');setTimeout(()=>document.body.classList.remove('entrar'),1800)}q('who').textContent=ses.email;sync()}
// regresso do Google
async function back(){const u=new URL(location.href),code=u.searchParams.get('code'),h=new URLSearchParams(u.hash.slice(1)),bad=u.searchParams.get('error_description')||h.get('error_description');
 if(!code&&!bad)return;history.replaceState(null,'',u.pathname);const ver=localStorage.getItem('google-ver');localStorage.removeItem('google-ver');
 if(bad){q('gatemsg').textContent=/sign ?ups? not allowed/i.test(bad)?'Essa conta Google não tem acesso.':'O Google não concluiu o login. Tente outra vez ou use o e-mail.';return}
 if(!ver){q('gatemsg').textContent='O login começou noutro navegador. Use o e-mail nesta app.';return}
 try{await auth('pkce',{auth_code:code,code_verifier:ver});entered(true)}catch(err){q('gatemsg').textContent='O Google não concluiu o login. Tente outra vez ou use o e-mail.'}}
q('emailclose').onclick=()=>{q('emailbox').hidden=true};
q('emailbox').onsubmit=async e=>{e.preventDefault();const b=q('enter');b.disabled=true;q('loginmsg').textContent='A entrar…';
 try{await auth('password',{email:q('em').value.trim(),password:q('pw').value});q('pw').value='';q('loginmsg').textContent='';q('emailbox').hidden=true;entered(true)}
 catch(err){q('loginmsg').textContent=err.status===400?'Email ou palavra-passe errados.':err.status===429?'Demasiadas tentativas. Aguarde um pouco.':'Não foi possível ligar. Verifique a internet.'}
 b.disabled=false};
// sincroniza já e diz se ficou tudo enviado
async function now(){const from=Date.now();while(busy)await new Promise(r=>setTimeout(r,200));await sync();return okAt>=from}
q('syncnow').onclick=async()=>{const b=q('syncnow');b.disabled=true;await now();b.disabled=false};
q('logout').onclick=async()=>{if(!confirm('Terminar sessão neste aparelho?'))return;
 if(!await now()&&!confirm('Não consegui sincronizar. O que falta fica guardado neste aparelho e sobe quando voltar a entrar. Terminar mesmo assim?'))return;
 try{await api('/auth/v1/logout?scope=local',{method:'POST'})}catch(e){}drop('')};
addEventListener('online',sync);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});
setInterval(()=>{if(ses&&!document.hidden&&(fingerprint()!==seen&&Date.now()-last>3000||Date.now()-last>60000))sync()},4000);
if(ses)entered();else{gate(true);back()}
})();

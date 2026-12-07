// 관리 페이지: 로그인, 공고 저장(Supabase), 이미지 업로드(Storage), 순서 변경, 백업·가져오기
const jobStates=['추천 가능','일시중단','마감'];
const MAX_POSTER_BYTES=10*1024*1024;
let signedIn=false, dirty=false, draft={file:null,src:''}, fileToken=0, busy=false;

function report(s){el('status').textContent=s}
const failMessage=(error,fallback)=>{
  const msg=error?.message||'';
  if(/JWT|auth|session/i.test(msg))return '로그인이 만료되었습니다. 새로고침 후 다시 로그인해 주세요.';
  if(/row-level security|permission|42501|권한/i.test(msg))return '저장 권한이 없습니다. 관리자 계정인지 확인해 주세요.';
  return fallback+(msg?'\n('+msg+')':'');
};

// ---------- 로그인 ----------
function showLogin(message=''){
  signedIn=false;
  document.body.classList.remove('signed-in','editing');
  el('loginError').textContent=message;el('loginError').hidden=!message;
}
async function enter(session){
  if(!session)return showLogin();
  const {data:isAdmin,error}=await db.rpc('is_portal_admin');
  if(error)return showLogin('권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  if(!isAdmin){await db.auth.signOut();return showLogin('관리 권한이 없는 계정입니다.')}
  signedIn=true;
  el('who').textContent=session.user.email;
  document.body.classList.add('signed-in');
  await reload();
  route();
}
el('loginForm').onsubmit=async e=>{
  e.preventDefault();
  el('loginButton').disabled=true;el('loginError').hidden=true;
  const {data:result,error}=await db.auth.signInWithPassword({email:el('loginEmail').value.trim().toLowerCase(),password:el('loginPassword').value});
  el('loginButton').disabled=false;
  if(error)return showLogin('이메일 또는 비밀번호가 올바르지 않습니다.');
  el('loginPassword').value='';
  await enter(result.session);
};
el('logout').onclick=async()=>{await db.auth.signOut();history.replaceState(null,'',location.pathname);showLogin()};
el('passwordForm').onsubmit=async e=>{
  e.preventDefault();
  const a=el('newPassword').value,b=el('newPassword2').value;
  if(a.length<8)return alert('비밀번호는 8자 이상으로 입력해 주세요.');
  if(a!==b)return alert('새 비밀번호가 서로 다릅니다.');
  const {error}=await db.auth.updateUser({password:a});
  if(error)return alert(failMessage(error,'비밀번호를 바꾸지 못했습니다.'));
  el('newPassword').value=el('newPassword2').value='';
  report('비밀번호를 변경했습니다.');
};

// ---------- 불러오기 ----------
const openJobIds=()=>new Set(jobCards().filter(card=>card.open).map(card=>jobForCard.get(card)?.id));
async function reload({keepOpen=false}={}){
  const opened=keepOpen?openJobIds():new Set(), keepForms=dirty;
  try{data=await loadData();loadState='ready'}catch{loadState='error'}
  render();
  for(const card of jobCards())card.open=opened.has(jobForCard.get(card)?.id);
  if(keepForms)return;
  refresh(el('pick').value);
  fillSettings();
}
async function syncList(){
  if(!signedIn||dirty||busy||pendingOrderSave||document.body.classList.contains('editing'))return;
  await reload({keepOpen:true});
}
window.addEventListener('focus',()=>syncList().catch(()=>{}));
el('admin').addEventListener('input',event=>{if(event.target.closest('form'))dirty=true});

// ---------- 화면 전환 ----------
function route(){if(pendingOrderSave){pendingOrderSave.then(route);return}const match=location.hash.match(/^#job\/(new|[0-9a-f-]{36})$/);const id=match?match[1]:'';const editing=signedIn&&!!match&&(id==='new'||data.jobs.some(j=>j.id===id));document.body.classList.toggle('editing',editing);if(editing){refresh(id);el('editorTitle').textContent=id==='new'?'새 공고 등록':'공고 수정';window.scrollTo(0,0);inputs.title.focus({preventScroll:true})}else syncList().catch(()=>{})}
function showEditor(id){history.pushState(null,'','#job/'+(id||'new'));route()}
function returnToList(){history.replaceState(null,'',location.href.split('#')[0]);route()}
el('backList').onclick=returnToList;window.addEventListener('hashchange',route);
el('addJob').onclick=async()=>{await pendingOrderSave;showEditor('new')};

// ---------- 순서 변경 (원본 드래그 로직 유지, 저장만 Supabase로) ----------
const jobForCard=new WeakMap();
const jobCards=()=>Array.from(el('jobs').querySelectorAll(':scope > .job'));
const visibleCardFor=job=>jobCards().find(card=>jobForCard.get(card)?.id===job?.id);
let orderDrag=null;

function moveVisibleJob(card,target){
  if(orderDrag||pendingOrderSave)return;
  const cards=jobCards(), from=cards.indexOf(card);
  if(from<0||target===from||target<0||target>=cards.length)return;
  const visible=cards.map(card=>jobForCard.get(card)), reordered=[...visible];
  const [moved]=reordered.splice(from,1);
  reordered.splice(target,0,moved);
  const visibleJobs=new Set(visible);
  let slot=0;
  const jobs=data.jobs.map(job=>visibleJobs.has(job)?reordered[slot++]:job);
  const feedback=el('orderFeedback');
  feedback.textContent='순서 저장 중…';
  pendingOrderSave=(async()=>{
    const {error}=await db.rpc('reorder_jobs',{ids:jobs.map(j=>j.id)});
    if(error){alert(failMessage(error,'순서를 저장하지 못했습니다.'));return false}
    const restoreGrip=card.contains(document.activeElement);
    const opened=openJobIds();
    data={...data,jobs,date:todayKST()};
    render();
    for(const c of jobCards())c.open=opened.has(jobForCard.get(c)?.id);
    if(restoreGrip)visibleCardFor(moved)?.querySelector('.order-grip')?.focus({preventScroll:true});
    return true;
  })().then(saved=>{
    if(saved&&!document.body.classList.contains('editing'))refresh(el('pick').value);
    feedback.textContent=saved?'순서를 저장했습니다.':'';
  }).finally(()=>{pendingOrderSave=null});
}

function markOrderDrop(drag){
  const next=drag.cards.findIndex(card=>{
    const {top,height}=card.firstElementChild.getBoundingClientRect();
    return drag.y<top+height/2;
  });
  const slot=next<0?drag.cards.length:next;
  const down=slot>drag.from;
  drag.target=down?slot-1:slot;
  const marker=drag.target===drag.from?null:drag.cards[drag.target];
  if(marker===drag.marker)return;
  drag.marker?.classList.remove('order-drop-before','order-drop-after');
  marker?.classList.add(down?'order-drop-after':'order-drop-before');
  drag.marker=marker;
}
function scrollOrderDrag(){
  const drag=orderDrag;
  if(!drag?.active)return;
  const edge=60, bottom=window.innerHeight-drag.y;
  if(drag.y<edge||bottom<edge){
    const distance=drag.y<edge?drag.y:bottom;
    window.scrollBy(0,Math.min(16,Math.ceil((edge-distance)/4))*(drag.y<edge?-1:1));
    markOrderDrop(drag);
  }
  drag.frame=requestAnimationFrame(scrollOrderDrag);
}
function finishOrderDrag(event){
  const drag=orderDrag;
  if(!drag||(event&&event.pointerId!==drag.pointer))return;
  orderDrag=null;
  cancelAnimationFrame(drag.frame);
  drag.card.classList.remove('order-dragging');
  drag.marker?.classList.remove('order-drop-before','order-drop-after');
  if(drag.grip.hasPointerCapture(drag.pointer))drag.grip.releasePointerCapture(drag.pointer);
  return drag;
}
cancelOrderDrag=finishOrderDrag;
attachOrderGrip=(job,card,summary,canReorder)=>{
  jobForCard.set(card,job);
  if(!canReorder)return;
  const grip=node('button','','order-grip');
  grip.type='button';
  grip.title='끌어서 순서 변경';
  grip.setAttribute('aria-label',job.title+' 순서 이동');
  grip.setAttribute('aria-description','위쪽 또는 아래쪽 화살표 키로 이동');
  grip.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown');
  grip.onclick=event=>{event.preventDefault();event.stopPropagation()};
  grip.onkeydown=event=>{
    if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
    event.preventDefault();
    moveVisibleJob(card,jobCards().indexOf(card)+(event.key==='ArrowUp'?-1:1));
  };
  grip.onpointerdown=event=>{
    if(!event.isPrimary||event.button!==0||orderDrag||pendingOrderSave)return;
    const cards=jobCards();
    orderDrag={card,grip,cards,from:cards.indexOf(card),pointer:event.pointerId,startY:event.clientY,y:event.clientY};
    grip.setPointerCapture(event.pointerId);
  };
  grip.onpointermove=event=>{
    const drag=orderDrag;
    if(!drag||event.pointerId!==drag.pointer)return;
    drag.y=event.clientY;
    if(!drag.active){
      if(Math.abs(drag.y-drag.startY)<5)return;
      drag.active=true;
      drag.card.classList.add('order-dragging');
      drag.frame=requestAnimationFrame(scrollOrderDrag);
    }
    markOrderDrop(drag);
  };
  grip.onpointerup=event=>{
    const drag=finishOrderDrag(event);
    if(!drag?.active)return;
    const {left,right}=el('jobs').getBoundingClientRect();
    if(event.clientX>=left&&event.clientX<=right)moveVisibleJob(card,drag.target);
  };
  grip.onpointercancel=grip.onlostpointercapture=finishOrderDrag;
  card.classList.add('has-order-grip');
  summary.prepend(grip);
};
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&orderDrag){event.preventDefault();finishOrderDrag()}
});
window.addEventListener('blur',()=>finishOrderDrag());

// ---------- 설정 · 공지 · FAQ ----------
async function saveSettings(patch,done){
  busy=true;
  try{
    const {data:rows,error}=await db.from('portal_settings').update(patch).eq('id',1).select('id');
    if(error||!rows?.length){alert(failMessage(error,'저장하지 못했습니다.'));return false}
    dirty=false;
    await reload({keepOpen:true});
    report(done);return true;
  }finally{busy=false}
}
el('settings').onsubmit=async event=>{
  event.preventDefault();
  const portalTitle=el('portalTitle').value.trim(),greeting=el('greeting').value.trim();
  if(!portalTitle||!greeting){
    el(portalTitle?'greeting':'portalTitle').focus();
    return alert('저장할 수 없습니다. 제목과 본문을 모두 입력해 주세요.');
  }
  await saveSettings({portal_title:portalTitle,greeting},'파트너 페이지 제목과 본문을 저장했습니다.');
};
el('noticeSettings').onsubmit=async e=>{
  e.preventDefault();
  const faq=[];
  for(const line of el('questions').value.split('\n').filter(s=>s.trim())){const i=line.indexOf('|'),q=line.slice(0,i).trim(),a=line.slice(i+1).trim();if(i<1||!q||!a)return alert('FAQ의 각 줄을 질문 | 답변 형식으로 입력해 주세요.');faq.push([q,a])}
  await saveSettings({notice:el('memo').value.trim(),faq},'공지와 FAQ를 저장했습니다.');
};
function fillSettings(){el('portalTitle').value=data.portalTitle??defaultTitle;
el('greeting').value=data.greeting??'';el('memo').value=data.notice;el('questions').value=data.faq.map(p=>p.join(' | ')).join('\n')}

// ---------- 파트너 공유 · 메일 초안 ----------
const partnerUrl=new URL('./',location.href).href;
el('partnerUrl').value=partnerUrl;el('openPartner').href=partnerUrl;
async function copyText(input,label){
  if(!input.value.trim())return alert('복사할 내용이 없습니다.');
  try{await navigator.clipboard.writeText(input.value)}
  catch{
    input.focus();input.select();
    try{if(!document.execCommand('copy'))throw Error()}
    catch{report('선택된 '+label+'을 Ctrl+C로 복사해 주세요.');return}
  }
  report(label+'을 복사했습니다.');
}
el('copyUrl').onclick=()=>copyText(el('partnerUrl'),'파트너 페이지 링크');
el('copySubject').onclick=()=>copyText(el('mailSubject'),'메일 제목');
el('copyMessage').onclick=()=>copyText(el('message'),'메일 본문');
el('weekly').onclick=async()=>{
  await reload({keepOpen:true});
  if(loadState!=='ready')return alert('공고를 불러오지 못했습니다. 다시 시도해 주세요.');
  const open=data.jobs.filter(j=>j.state==='추천 가능');
  el('mailSubject').value='[신성통상] 헤드헌팅 포지션 안내 ('+todayKST()+')';
  const lines=['안녕하세요, 신성통상 채용담당자입니다.','항상 좋은 인재를 추천해 주셔서 감사합니다.',''];
  if(open.length){lines.push('이번 주 추천을 부탁드리는 포지션을 공유드립니다.',...open.map(j=>'• '+j.title),'','아래 링크의 공고에서 주요 업무와 자격요건을 확인하시고, 해당 역할에 잘 맞는 분이 계시면 공고 내 지원 링크로 추천 부탁드립니다.',partnerUrl)}
  else{lines.push('이번 주에는 신규 추천을 받는 포지션이 없습니다. 추천이 재개되면 다시 안내드리겠습니다.')}
  if(data.notice)lines.push('','이번 주 공지',data.notice);
  lines.push('','검토 중 궁금하신 점은 편하게 회신해 주세요. 감사합니다.');
  el('message').value=lines.join('\n');el('messagebox').hidden=false;
};

// ---------- 공고 편집 ----------
function previewImage(src){el('preview').hidden=!src;el('removePoster').hidden=!src;if(src)el('preview').src=src;else el('preview').removeAttribute('src')}
el('removePoster').onclick=()=>{fileToken++;el('poster').value='';draft={file:null,src:''};previewImage('');el('imgStatus').textContent='';el('saveJob').disabled=false;dirty=true};
el('poster').onchange=async()=>{
  const file=el('poster').files[0];if(!file)return;const token=++fileToken;
  el('saveJob').disabled=true;el('imgStatus').textContent='이미지를 확인하고 있습니다…';
  try{
    if(!['image/png','image/webp','image/jpeg'].includes(file.type))throw Error('PNG, JPG 또는 WebP 파일을 선택해 주세요.');
    if(file.size>MAX_POSTER_BYTES)throw Error('이미지는 10MB 이하로 올려 주세요.');
    const src=URL.createObjectURL(file);
    const check=new Image();check.src=src;await check.decode();if(token!==fileToken)return URL.revokeObjectURL(src);
    if(draft.file)URL.revokeObjectURL(draft.src);
    draft={file,src};previewImage(src);
    el('imgStatus').textContent='이미지가 등록되었습니다. 공고를 저장하면 업로드됩니다.';
  }catch(e){if(token===fileToken)el('imgStatus').textContent=e.message||'이미지를 열 수 없습니다.'}finally{if(token===fileToken)el('saveJob').disabled=false}
};

const defs={title:'공고명 (필수)',state:'추천 상태',url:'후보자 지원 링크 (HTTPS, 필수)'},inputs={};for(const [k,label] of Object.entries(defs)){const wrap=node('label',label,'field'),input=document.createElement(k==='state'?'select':'input');if(k==='state')for(const v of jobStates)input.add(new Option(v,v));if(k==='url'){input.type='url';wrap.classList.add('wide')}if(k==='title'||k==='url')input.required=true;inputs[k]=input;wrap.append(input);el('fields').append(wrap)}
const currentJob=()=>data.jobs.find(j=>j.id===el('pick').value);
function edit(){const j=currentJob()||{};for(const [k,n] of Object.entries(inputs))n.value=j[k]||(k==='state'?'일시중단':'');++fileToken;if(draft.file)URL.revokeObjectURL(draft.src);draft={file:null,src:j.image||''};previewImage(draft.src);el('poster').value='';el('imgStatus').textContent='';el('saveJob').disabled=false;el('del').disabled=!j.id;dirty=false}
function refresh(id){const pick=el('pick');pick.replaceChildren(new Option('＋ 새 공고','new'));data.jobs.forEach(j=>pick.add(new Option(j.title,j.id)));pick.value=data.jobs.some(j=>j.id===id)?id:(id==='new'||!data.jobs.length?'new':data.jobs[0].id);edit()}
el('pick').onchange=()=>{history.replaceState(null,'','#job/'+el('pick').value);route()};

async function uploadPoster(blob){
  const type=blob.type,ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[type];
  if(!ext)throw Error('PNG, JPG 또는 WebP 이미지만 올릴 수 있습니다.');
  const path='posters/'+crypto.randomUUID()+'.'+ext;
  // 큰 이미지에서 일시적인 5xx(예: 520)가 날 수 있어 최대 3번 시도합니다.
  for(let attempt=1;;attempt++){
    const {error}=await db.storage.from(POSTER_BUCKET).upload(path,blob,{contentType:type,cacheControl:'31536000',upsert:true});
    if(!error)return path;
    const status=Number(error.statusCode||error.status||0);
    if(attempt>=3||(status&&status<500))throw error;
    await new Promise(r=>setTimeout(r,1000*attempt));
  }
}
async function removePosters(paths){
  const list=[...new Set(paths.filter(Boolean))];
  if(list.length)await db.storage.from(POSTER_BUCKET).remove(list).catch(()=>{});
}

el('jobform').onsubmit=async e=>{
  e.preventDefault();
  const j=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value.trim()]));
  if(!j.title)return alert('공고명을 입력해 주세요.');
  if(el('saveJob').disabled)return;
  if(!draft.src)return alert('공고 이미지를 등록해 주세요.');
  if(!j.url||!safe(j.url))return alert('유효한 HTTPS 지원 링크를 입력해 주세요.');
  const old=currentJob();
  let uploaded='';
  el('saveJob').disabled=true;busy=true;report('저장 중…');
  try{
    if(draft.file)uploaded=await uploadPoster(draft.file);
    const row={title:j.title,state:j.state,url:j.url,image_path:uploaded||old?.imagePath||null};
    let id=old?.id;
    if(old){
      const {data:rows,error}=await db.from('jobs').update(row).eq('id',old.id).select('id');
      if(error||!rows?.length)throw error||Error('저장 권한이 없거나 이미 삭제된 공고입니다.');
    }else{
      row.sort_order=Math.max(0,...data.jobs.map(job=>job.sortOrder))+1;
      const {data:inserted,error}=await db.from('jobs').insert(row).select('id').single();
      if(error)throw error;
      id=inserted.id;
    }
    if(uploaded&&old?.imagePath)await removePosters([old.imagePath]);
    dirty=false;
    returnToList();
    await reload();
    el('search').value='';el('filter').value=j.state==='마감'?'마감':'전체 상태';render();
    refresh(id);
    const card=visibleCardFor({id});
    if(card){card.open=true;card.scrollIntoView({block:'start'})}
    report('저장했습니다.');
  }catch(error){
    if(uploaded)await removePosters([uploaded]);
    report('');alert(failMessage(error,'공고를 저장하지 못했습니다.'));
  }finally{busy=false;el('saveJob').disabled=false}
};
el('del').onclick=async()=>{
  const job=currentJob();if(!job)return;
  if(!confirm('선택한 공고를 삭제할까요?'))return;
  busy=true;
  try{
    const {data:rows,error}=await db.from('jobs').delete().eq('id',job.id).select('id');
    if(error||!rows?.length)return alert(failMessage(error,'공고를 삭제하지 못했습니다.'));
    await removePosters([job.imagePath]);
    dirty=false;returnToList();await reload();report('삭제했습니다.');
  }finally{busy=false}
};

// ---------- 백업 · 가져오기 ----------
const transferStamp=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'}).format(new Date()).replace(/\D/g,'');
const backupV1='shinsung-portal-backup-v1', backupV2='shinsung-portal-backup-v2';
const transferFileHint='백업 JSON 또는 이전 관리용 HTML 파일을 선택해 주세요.';
const detailFields=['team',...Object.keys(facts)];
const posterData=/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const posterPath=/^posters\/[A-Za-z0-9_-]+\.(?:png|jpg|webp)$/;
const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const optionalStrings=(object,fields)=>fields.every(key=>object[key]==null||typeof object[key]==='string');
function reportTransfer(message){const status=el('transferStatus');status.hidden=false;status.textContent=message}

function transferSnapshot(source){
  if(source.startsWith('<')){
    const seed=source.match(/<script id="seed" type="application\/json">([\s\S]*?)<\/script>/);
    if(!seed)throw Error(transferFileHint);
    return JSON.parse(seed[1]);
  }
  const backup=JSON.parse(source);
  if(backup?.format!==backupV1&&backup?.format!==backupV2)throw Error(transferFileHint);
  return backup.data;
}
function validateTransfer(snapshot){
  if(!isRecord(snapshot)||!optionalStrings(snapshot,['notice','portalTitle','greeting'])||!Array.isArray(snapshot.jobs)){
    throw Error('공고 목록 또는 설정의 형식이 올바르지 않습니다.');
  }
  for(const job of snapshot.jobs){
    const okImage=job?.image==null||job.image===''||(typeof job.image==='string'&&posterData.test(job.image));
    const okPath=job?.imagePath==null||job.imagePath===''||(typeof job.imagePath==='string'&&posterPath.test(job.imagePath));
    if(!isRecord(job)||typeof job.title!=='string'||!job.title.trim()||!jobStates.includes(job.state)
      ||!optionalStrings(job,['url',...detailFields])||(job.url&&!safe(job.url))||!okImage||!okPath){
      throw Error('파일에 형식이 올바르지 않은 공고 또는 이미지가 있습니다.');
    }
  }
  const faq=snapshot.faq??[];
  if(!Array.isArray(faq)||!faq.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(text=>typeof text==='string'))){
    throw Error('파일의 FAQ 형식이 올바르지 않습니다.');
  }
  return {...snapshot,faq,notice:snapshot.notice??''};
}
el('exportData').onclick=async()=>{
  await reload({keepOpen:true});
  if(loadState!=='ready')return reportTransfer('데이터를 불러오지 못해 내보낼 수 없습니다. 다시 시도해 주세요.');
  const jobs=data.jobs.map(({id,image,sortOrder,...rest})=>rest);
  const contents={date:data.date,notice:data.notice,faq:data.faq,portalTitle:data.portalTitle,greeting:data.greeting,jobs};
  const url=URL.createObjectURL(new Blob([JSON.stringify({format:backupV2,data:contents},null,2)],{type:'application/json;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='headhunting-backup-'+transferStamp()+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
  reportTransfer('공고 '+jobs.length+'건과 설정을 내보냈습니다. (이미지는 Supabase 저장소에 그대로 보관됩니다)');
};
el('chooseImport').onclick=()=>el('importData').click();
el('importData').onchange=async event=>{
  const input=event.target,file=input.files[0];
  if(!file)return;
  const button=el('chooseImport');
  button.disabled=input.disabled=true;busy=true;
  reportTransfer('파일을 확인하고 있습니다.');
  const uploaded=[];
  try{
    const incoming=validateTransfer(transferSnapshot((await file.text()).trimStart()));
    await reload();
    if(loadState!=='ready')throw Error('현재 데이터를 불러오지 못했습니다. 다시 시도해 주세요.');
    if(!confirm('파일의 공고 '+incoming.jobs.length+'건과 설정을 가져올까요?\n현재 공고 '+data.jobs.length+'건과 설정은 이 파일의 내용으로 바뀝니다.')){
      return reportTransfer('가져오기를 취소했습니다.');
    }
    const previous=data.jobs;
    const rows=[];
    for(const [n,job] of incoming.jobs.entries()){
      reportTransfer('공고 '+(n+1)+'/'+incoming.jobs.length+' 저장 준비 중…');
      let path=job.imagePath||null;
      if(job.image){path=await uploadPoster(await (await fetch(job.image)).blob());uploaded.push(path)}
      const details=Object.fromEntries(detailFields.filter(k=>job[k]).map(k=>[k,job[k]]));
      rows.push({title:job.title.trim(),state:job.state,url:job.url||'',image_path:path,details,sort_order:n+1});
    }
    if(rows.length){const {error}=await db.from('jobs').insert(rows);if(error)throw error}
    if(previous.length){
      const {error}=await db.from('jobs').delete().in('id',previous.map(j=>j.id));
      if(error)throw Error('새 공고는 저장했지만 기존 공고를 지우지 못했습니다. 목록에서 중복 공고를 직접 삭제해 주세요.');
    }
    const kept=new Set(rows.map(r=>r.image_path));
    await removePosters(previous.map(j=>j.imagePath).filter(p=>!kept.has(p)));
    uploaded.length=0;
    const patch={notice:incoming.notice,faq:incoming.faq};
    if(incoming.portalTitle)patch.portal_title=incoming.portalTitle;
    if(incoming.greeting)patch.greeting=incoming.greeting;
    const {error}=await db.from('portal_settings').update(patch).eq('id',1);
    if(error)throw Error('공고는 가져왔지만 공지·FAQ를 저장하지 못했습니다. 다시 저장해 주세요.');
    dirty=false;el('search').value='';el('filter').selectedIndex=0;
    await reload();
    reportTransfer('공고 '+rows.length+'건과 설정을 가져왔습니다.');
  }catch(error){
    await removePosters(uploaded);
    reportTransfer(error instanceof SyntaxError?transferFileHint:failMessage(error,'가져오지 못했습니다.'));
  }finally{
    input.value='';input.disabled=button.disabled=false;busy=false;
  }
};

// ---------- 시작 ----------
render();
db.auth.getSession().then(({data:{session}})=>enter(session)).catch(()=>showLogin('로그인 상태를 확인하지 못했습니다.'));
db.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')showLogin()});

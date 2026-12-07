// 파트너 페이지와 관리 페이지가 함께 쓰는 공고 목록 화면 (원본 HTML의 render 로직을 옮김)
const el=id=>document.getElementById(id), node=(tag,value,cls)=>{const n=document.createElement(tag);n.textContent=value;if(cls)n.className=cls;return n}, safe=url=>{try{return new URL(url).protocol==='https:'}catch{return false}};
const facts={role:'주요 업무',must:'필수 요건',prefer:'우대 사항',process:'전형 절차',docs:'제출 서류',contact:'문의',avoid:'추천 전 확인',terms:'근무 조건',qa:'포지션 FAQ'};
const defaultTitle='헤드헌팅 채용 공고';
const POSTER_BUCKET='job-posters';
const todayKST=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());

const db=window.supabase.createClient(window.PORTAL_CONFIG.supabaseUrl,window.PORTAL_CONFIG.supabaseKey);
let data={date:'',notice:'',faq:[],jobs:[]}, loadState='loading', attachOrderGrip, cancelOrderDrag, pendingOrderSave;

const posterUrl=path=>path?db.storage.from(POSTER_BUCKET).getPublicUrl(path).data.publicUrl:'';
function toJob(row){
  return {...(row.details||{}),id:row.id,sortOrder:row.sort_order??0,title:row.title,state:row.state,url:row.url||'',imagePath:row.image_path||'',image:posterUrl(row.image_path)};
}
async function loadData(){
  const [settings,jobs]=await Promise.all([
    db.from('portal_settings').select('*').eq('id',1).maybeSingle(),
    db.from('jobs').select('*').order('sort_order').order('created_at')
  ]);
  if(settings.error)throw settings.error;
  if(jobs.error)throw jobs.error;
  const s=settings.data||{};
  return {
    date:s.updated_on||'',notice:s.notice||'',faq:Array.isArray(s.faq)?s.faq:[],
    portalTitle:s.portal_title??defaultTitle,greeting:s.greeting??'',
    jobs:jobs.data.map(toJob)
  };
}

function render(){cancelOrderDrag?.();el('stamp').textContent=data.date?'최근 업데이트 · '+data.date:'';el('notice').textContent=data.notice;el('notice').hidden=!!el('admin')||!data.notice;el('faq').replaceChildren();for(const [q,a] of data.faq){const d=node('details','','panel');d.append(node('summary',q),node('p',a));el('faq').append(d)}el('jobs').replaceChildren();
if(loadState!=='ready'){el('count').textContent='';el('jobs').append(loadState==='loading'?node('p','공고를 불러오고 있습니다…','box loading'):node('p','공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.','box error'));return}
const query=el('search').value.trim().toLowerCase(),filter=el('filter');
const items=data.jobs.filter(j=>(filter.selectedIndex===0?j.state!=='마감':j.state===filter.value)&&j.title.toLowerCase().includes(query));
el('count').textContent=items.length+'건';for(const j of items){const card=node('details','','card job'),sum=node('summary',''),list=node('dl','','facts');sum.append(node('span',j.state,'tag '+(j.state==='추천 가능'?'open':j.state==='일시중단'?'hold':'')),node('span',j.title));const accepting=j.state==='추천 가능'&&safe(j.url);
function referral(){const label=el('admin')?'지원 링크 확인':'후보자 추천하기';const a=node('a',label+' ↗','cta');a.href=j.url;a.target='_blank';a.rel='noopener noreferrer';a.setAttribute('aria-label',j.title+' '+label);return a}
if(accepting)sum.append(referral());card.append(sum);
if(j.image){const pic=document.createElement('img');pic.className='poster';pic.src=j.image;pic.alt=j.title+' 채용 공고';pic.loading='lazy';card.append(pic)}
for(const [k,label] of Object.entries(facts)){if(j[k]&&(!j.image||['avoid','qa','contact'].includes(k)))list.append(node('dt',label),node('dd',j[k]))}
if(list.children.length)card.append(list);
const footer=node('div','','job-footer');if(accepting)footer.append(referral());else footer.append(node('p',j.state==='추천 가능'?'접수 링크 확인 중':'현재 신규 추천을 받지 않습니다.','muted'));
card.append(footer);if(el('admin')){attachOrderGrip?.(j,card,sum,items.length>1);const change=node('button','이 공고 수정');change.type='button';change.dataset.admin='';change.onclick=async()=>{await pendingOrderSave;showEditor(j.id)};footer.prepend(change)}el('jobs').append(card)}if(!items.length)el('jobs').append(node('p','조건에 맞는 공고가 없습니다.','box'))}
el('search').oninput=render;el('filter').onchange=render;

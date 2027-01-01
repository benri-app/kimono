'use strict';
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const norm=s=>s.normalize('NFKC').toLowerCase();
const uid=()=>Date.now().toString(36)+[...crypto.getRandomValues(new Uint8Array(6))].map(b=>b.toString(36).padStart(2,'0')).join('');

// ---- 選択肢（増やすときはここに足す） ----
const CATS={
  kimono:{label:'着物',kinds:['留袖','振袖','訪問着','付け下げ','色無地','小紋','紬','浴衣','その他'],size:'body'},
  obi:{label:'帯',kinds:['袋帯','名古屋帯','半幅帯','その他'],size:'obi'},
  haori:{label:'羽織もの',kinds:['羽織','コート','長襦袢'],size:'body'},
  komono:{label:'小物',kinds:['帯揚げ','帯締め','帯留め','半衿','草履・バッグ','その他'],size:''}
};
const SEASONS=['袷の時期','単衣の時期','盛夏','通年'];
const SIZES={body:[['mitake','身丈'],['yuki','裄'],['sodetake','袖丈'],['maehaba','前幅'],['ushirohaba','後幅']],obi:[['nagasa','長さ'],['haba','幅']]};
const PRE=['正絹','木綿','麻','洗える','紋付き','礼装','お茶会','普段着','母から'];
const SHAKU=2500/66; // 鯨尺1尺をcmで表した値（約37.88cm）

// ---- iPhoneの中への保存 ----
let db=null;
const open=()=>new Promise((ok,no)=>{const r=indexedDB.open('kimono-cho',2);
  r.onupgradeneeded=()=>{const d=r.result;for(const s of ['items','wears','dels'])if(!d.objectStoreNames.contains(s))d.createObjectStore(s,{keyPath:'id'});for(const s of ['full','thumb'])if(!d.objectStoreNames.contains(s))d.createObjectStore(s)};
  r.onsuccess=()=>{db=r.result;db.onclose=()=>{db=null};db.onversionchange=()=>{db.close();db=null};ok()};r.onerror=()=>no(r.error)});
async function tx(names,fn,mode='readwrite'){
  if(!db)await open();
  return new Promise((ok,no)=>{const t=db.transaction(names,mode);let out;t.oncomplete=()=>ok(out instanceof IDBRequest?out.result:undefined);t.onabort=t.onerror=()=>no(t.error||new Error('tx'));out=fn(n=>t.objectStore(n))});
}
const read=(s,k)=>tx([s],t=>t(s).get(k),'readonly');
const ls={get:k=>{try{return localStorage.getItem('kimono-'+k)}catch{return null}},set:(k,v)=>{try{localStorage.setItem('kimono-'+k,v)}catch{}},del:k=>{try{localStorage.removeItem('kimono-'+k)}catch{}}};

const strs=v=>[...new Set((Array.isArray(v)?v:[]).map(String))];
const isDate=s=>/^\d{4}-\d\d-\d\d$/.test(s||'')?s:'';
function cleanItem(v){
  const cat=Object.hasOwn(CATS,v.cat)?v.cat:'kimono',size={};
  for(const [k] of SIZES[CATS[cat].size]||[]){const n=+v.size?.[k];if(n>0&&n<10000)size[k]=n}
  return{id:String(v.id),no:Number.isInteger(+v.no)&&+v.no>0&&+v.no<1e6?+v.no:0,name:String(v.name??'').trim().slice(0,100),cat,kind:String(v.kind||'その他'),seasons:strs(v.seasons),tags:strs(v.tags),size,shop:String(v.shop||'').slice(0,100),bought:isDate(v.bought),price:v.price!=null&&v.price!==''&&+v.price>=0?+v.price:null,memo:String(v.memo||'').slice(0,20000),photos:strs(v.photos),gone:!!v.gone,createdAt:+v.createdAt||0,updatedAt:+v.updatedAt||0};
}
// noPhotos: 写真の欄がない前の版の記録。「写真なし」と区別し、シートの写真と合わせるまで印を残す
const cleanWear=v=>({noPhotos:!!v.noPhotos||!Array.isArray(v.photos),id:String(v.id),date:isDate(v.date),place:String(v.place||'').slice(0,100),note:String(v.note||'').slice(0,5000),items:strs(v.items),photos:strs(v.photos),createdAt:+v.createdAt||0,updatedAt:+v.updatedAt||0});

let items=[],wears=[],dels=new Map,wornBy=new Map,loaded=false;
const get=id=>items.find(x=>x.id===id);
async function reload(){
  const [a,b,c]=await Promise.all(['items','wears','dels'].map(s=>tx([s],t=>t(s).getAll(),'readonly')));
  dels=new Map(c.map(d=>[d.id,d]));items=a.map(cleanItem);wears=b.map(cleanWear).sort((x,y)=>y.date.localeCompare(x.date)||y.createdAt-x.createdAt);
  wornBy=new Map;for(const w of wears)for(const i of w.items)wornBy.has(i)?wornBy.get(i).push(w):wornBy.set(i,[w]);
  loaded=true;render();
}
// 管理番号（No.0001〜）。名前とは別に自動で付き、名前を変えても変わらない。削除した番号は使い回さない。
const noText=x=>x.no?'No.'+String(x.no).padStart(4,'0'):'番号なし';
const label=x=>x.name||`${x.kind} ${noText(x)}`;
const lastNo=()=>Math.max(+ls.get('lastno')||0,...items.map(x=>x.no));
// 番号が付いただけでは更新時刻を変えない（変えると、まだ受け取っていない新しい内容に勝ってしまう）。
// 番号が重なったときは first に入っている品（シートにある品）を優先する。
async function numbering(first=new Set){
  let max=lastNo();const used=new Set,todo=[];
  for(const x of [...items].sort((a,b)=>first.has(b.id)-first.has(a.id)||a.createdAt-b.createdAt||(a.id<b.id?-1:1)))x.no&&!used.has(x.no)?used.add(x.no):todo.push(x);
  for(const x of todo){const no=++max;await tx(['items'],t=>t('items').put({...x,no}))}
  ls.set('lastno',String(max));if(todo.length)await reload();
}
const last=x=>wornBy.get(x.id)?.[0]?.date||'';
let edits=0;const touch=()=>{edits++;ls.set('dirty',ls.get('dirty')||String(Date.now()));queueSync()};
const full=x=>x?.name==='QuotaExceededError';
const NOSPACE='iPhoneの空き容量が足りません。空きを増やしてから、もう一度お試しください。';

// ---- 写真の表示 ----
const urls=new Map;let fulls=[];
const freeFull=()=>{fulls.forEach(u=>URL.revokeObjectURL(u));fulls=[]};
const jpeg=b=>URL.createObjectURL(new Blob([b],{type:'image/jpeg'}));
async function thumbUrl(id){if(!urls.has(id)){const b=await read('thumb',id);if(!b)return '';if(!urls.has(id))urls.set(id,jpeg(b))}return urls.get(id)}
function paint(el,bag=fulls){
  for(const i of el.querySelectorAll('img[data-p]'))thumbUrl(i.dataset.p).then(u=>{if(u)i.src=u}).catch(()=>{});
  for(const i of el.querySelectorAll('img[data-f]'))read('full',i.dataset.f).then(b=>{if(b&&i.isConnected){const u=jpeg(b);bag.push(u);i.src=u}}).catch(()=>{});
}
const cover=x=>`<span class="ph${x.gone?' gone':''}">${x.photos[0]?`<img alt="" loading="lazy" decoding="async" data-p="${esc(x.photos[0])}">`:'写真なし'}${x.gone?'<i>手放した</i>':''}</span>`;
async function drop(ids){
  if(!ids.length)return;
  try{await tx(['full','thumb'],t=>{for(const i of ids){t('full').delete(i);t('thumb').delete(i)}})}catch{}
  for(const i of ids)if(urls.has(i)){URL.revokeObjectURL(urls.get(i));urls.delete(i)}
}

// ---- 表記 ----
const jdate=s=>{if(!s)return '日付なし';const [y,m,d]=s.split('-');return `${y}年${+m}月${+d}日`};
const today=()=>{const d=new Date,p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`};
const trim=(n,k)=>String(+n.toFixed(k));
function shakuText(cm){const b=Math.round(cm/SHAKU*100),s=Math.floor(b/100),n=Math.floor(b/10)%10,f=b%10;return (s?s+'尺':'')+(n?n+'寸':'')+(f?f+'分':'')||'0分'}
const sizeText=cm=>`${trim(cm,1)}cm（${shakuText(cm)}）`;
const press=(l,on,key)=>l.map(([v,t])=>`<button type="button" class="tag" data-${key}="${esc(v)}" aria-pressed="${on(v)}">${esc(t)}</button>`).join('');

// ---- 一覧 ----
let cat='',kinds=new Set,seasons=new Set,tags=new Set,shown=120;
const live=()=>items.filter(x=>(!cat||x.cat===cat)&&($('showgone').checked||!x.gone));
const countBy=(l,f)=>{const m=new Map;l.forEach(x=>f(x).forEach(k=>m.set(k,(m.get(k)||0)+1)));return m};
const tagRank=l=>[...countBy(l,x=>x.tags)].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ja'));
const flip=(s,v)=>s.has(v)?s.delete(v):s.add(v);
function render(){
  if(!loaded)return;
  const base=live(),kc=countBy(base,x=>[x.cat+'/'+x.kind]),tc=tagRank(base);
  for(const k of kinds)if(!kc.has(k))kinds.delete(k);for(const t of tags)if(!tc.some(x=>x[0]===t))tags.delete(t);
  const w=norm($('q').value).split(/\s+/).filter(Boolean),s=$('sort').value;
  const list=base.filter(x=>(!kinds.size||kinds.has(x.cat+'/'+x.kind))&&(!seasons.size||x.seasons.includes('通年')||x.seasons.some(v=>seasons.has(v)))&&[...tags].every(t=>x.tags.includes(t))&&w.every(k=>norm([x.name,noText(x),x.kind,x.memo,x.shop,...x.tags].join(' ')).includes(k)));
  const byNew=(a,b)=>b.createdAt-a.createdAt;
  list.sort(s==='name'?(a,b)=>!a.name-!b.name||a.name.localeCompare(b.name,'ja')||a.no-b.no:s==='no'?(a,b)=>a.no-b.no:s==='recent'?(a,b)=>last(b).localeCompare(last(a))||byNew(a,b):s==='unworn'?(a,b)=>last(a).localeCompare(last(b))||byNew(a,b):byNew);
  const n=kinds.size+seasons.size+tags.size,have=items.filter(x=>!x.gone).length;
  $('count').textContent=!items.length?'まだ登録がありません':n||w.length||cat?`${list.length}点を表示（全${have}点）`:`${have}点を登録`;
  $('bar').hidden=!items.length;$('empty').hidden=!!items.length;$('add').hidden=false;
  $('tabs').innerHTML=[['','すべて'],...Object.entries(CATS).map(([k,c])=>[k,c.label])].map(([k,l])=>`<button data-c="${k}" aria-pressed="${cat===k}">${l}</button>`).join('');
  $('fopen').textContent=n?`絞り込み ${n}`:'絞り込み';$('fopen').classList.toggle('main',n>0);
  const ko=Object.entries(CATS).flatMap(([c,o])=>o.kinds.map(k=>[c+'/'+k,(k==='その他'?o.label+'その他':k)])).filter(([v])=>kc.has(v)).map(([v,l])=>[v,`${l} ${kc.get(v)}`]);
  $('gk').hidden=!ko.length;$('fk').innerHTML=press(ko,v=>kinds.has(v),'v');
  $('fs').innerHTML=press(SEASONS.filter(v=>v!=='通年').map(v=>[v,v]),v=>seasons.has(v),'v');
  $('gt').hidden=!tc.length;$('ft').innerHTML=press(tc.map(([t,c])=>[t,`${t} ${c}`]),v=>tags.has(v),'v');
  $('grid').innerHTML=list.slice(0,shown).map(x=>`<button class="card" data-id="${esc(x.id)}">${cover(x)}<b>${esc(label(x))}</b><small>${esc(s==='recent'||s==='unworn'?(last(x)?'最後: '+jdate(last(x)):'着た記録なし'):[...(x.name?[noText(x),x.kind]:[]),...x.tags].join('・'))}</small></button>`).join('');
  paint($('grid'));$('more').hidden=list.length<=shown;
  $('msg').textContent=items.length&&!list.length?'条件に合うものがありません。':'';
  remind();
}
function remind(){const d=+ls.get('dirty'),on=linked(),old=d&&Date.now()-d>(on?3:14)*864e5,v=on?old:d&&items.length>=3&&(!ls.get('backup')||old);$('remind').hidden=!v;$('remind').textContent=on?'3日以上、Googleに保存できていない変更があります。「保存と同期」を確認してください。':'データはこの端末の中だけにあります。「保存と同期」からGoogleに接続するか、手動バックアップを取ってください。'}
const again=()=>{shown=120;render()};
$('q').oninput=again;$('showgone').onchange=again;
$('sort').onchange=()=>{ls.set('sort',$('sort').value);again()};
$('more').onclick=()=>{shown+=120;render()};
$('tabs').onclick=e=>{const b=e.target.closest('button');if(b){cat=b.dataset.c;kinds.clear();again();$('tabs').querySelector('[aria-pressed=true]').focus({preventScroll:true})}};
for(const [i,s] of [['fk',()=>kinds],['fs',()=>seasons],['ft',()=>tags]])$(i).onclick=e=>{const b=e.target.closest('button');if(b){flip(s(),b.dataset.v);again()}};
const panel=v=>{$('panel').hidden=!v;$('fopen').setAttribute('aria-expanded',v)};
$('fopen').onclick=()=>panel($('panel').hidden);$('fclose').onclick=()=>{panel(false);scrollTo({top:$('bar').offsetTop})};
$('fclear').onclick=()=>{kinds.clear();seasons.clear();tags.clear();$('q').value='';$('showgone').checked=false;again()};
$('grid').onclick=e=>{const b=e.target.closest('.card');if(b)openView(b.dataset.id)};

// ---- 1点の詳細 ----
let cur=null,delArm=false,trail=[];
const pairs=(w,me)=>{const l=w.items.filter(i=>i!==me).map(get).filter(Boolean);return l.length?`<div class="with">${l.map(x=>`<button data-id="${esc(x.id)}">${cover(x)}${esc(label(x))}</button>`).join('')}</div>`:''};
const wearHtml=(w,me)=>`<div class="wear"><div class="wh"><b>${jdate(w.date)}${w.place?'　'+esc(w.place):''}</b><button data-w="${esc(w.id)}" aria-label="${jdate(w.date)}の記録を編集">編集</button></div>${w.photos.length?`<div class="wph">${w.photos.map((p,i)=>`<button data-ph="${esc(w.id)}" data-i="${i}" aria-label="写真${i+1}を大きく見る"><span class="ph"><img alt="" loading="lazy" decoding="async" data-p="${esc(p)}"></span></button>`).join('')}</div>`:''}${w.note?`<p>${esc(w.note)}</p>`:''}${pairs(w,me)}</div>`;
function openView(id,stay){
  const x=get(id);if(!x)return $('view').close();cur=id;arm(false);$('delmsg').textContent='';
  if(!stay){freeFull();$('shots').innerHTML=x.photos.map((p,i)=>`<img data-f="${esc(p)}" alt="${esc(label(x))}の写真${i+1}">`).join('');$('shots').hidden=!x.photos.length;$('shots').scrollLeft=0;paint($('shots'))}
  $('snum').textContent=x.photos.length>1?`写真${x.photos.length}枚（横にスワイプ）`:'';
  $('dname').textContent=label(x);$('dkind').textContent=[noText(x),CATS[x.cat].label+(x.kind===CATS[x.cat].label?'':'／'+x.kind),...x.seasons,...(x.gone?['手放した']:[])].join('・');
  $('dtags').innerHTML=x.tags.map(t=>`<button class="tag" data-t="${esc(t)}" aria-label="${esc(t)}で絞り込む">${esc(t)}</button>`).join('');$('dtags').hidden=!x.tags.length;
  $('dmemo').textContent=x.memo;$('dmemo').hidden=!x.memo;
  const info=[...(SIZES[CATS[x.cat].size]||[]).filter(([k])=>x.size[k]).map(([k,l])=>[l,sizeText(x.size[k])]),['購入先',x.shop],['購入日',x.bought&&jdate(x.bought)],['価格',x.price==null?'':x.price.toLocaleString('ja-JP')+'円'],['登録日',x.createdAt?new Date(x.createdAt).toLocaleDateString('ja-JP',{dateStyle:'long'}):'']].filter(r=>r[1]);
  $('dinfo').innerHTML=info.map(([a,b])=>`<dt>${a}</dt><dd>${esc(b)}</dd>`).join('');
  const l=wornBy.get(id)||[];$('dwn').textContent=l.length?`これまで${l.length}回`:'まだ記録がありません';$('dwears').innerHTML=l.map(w=>wearHtml(w,id)).join('');paint($('dwears'));
  $('gone').textContent=x.gone?'手持ちに戻す':'「手放した」にする';
  trail=trail.filter(get);$('vback').hidden=!trail.length;$('vsp').hidden=!!trail.length;
  if(!$('view').open)$('view').showModal();if(!stay)$('view').scrollTop=0;
}
function arm(v){delArm=v;$('del').textContent=v?'本当に削除する（元に戻せません）':'削除する'}
$('vclose').onclick=()=>$('view').close();
$('view').addEventListener('close',()=>{freeFull();$('shots').innerHTML='';cur=null;trail=[]});
$('vback').onclick=()=>{const id=trail.pop();if(id)openView(id)};
// タグを押したら、ほかの条件を外してそのタグの一覧へ
$('dtags').onclick=e=>{const b=e.target.closest('button');if(!b)return;
  if(get(cur)?.gone)$('showgone').checked=true;cat='';kinds.clear();seasons.clear();tags=new Set([b.dataset.t]);$('q').value='';
  $('view').close();if($('wears').open)$('wears').close();panel(false);again();scrollTo({top:$('bar').offsetTop})};
$('edit').onclick=()=>{const x=get(cur);if(x)openForm({...structuredClone(x),isNew:false,added:[],removed:[]})};
$('dwears').onclick=wearClick;$('wadd2').onclick=()=>openWear(newWear([cur]));
$('gone').onclick=async()=>{const x=get(cur);try{await tx(['items'],t=>t('items').put({...x,gone:!x.gone,updatedAt:Date.now()}));touch();await reload();openView(x.id,true);$('delmsg').textContent=x.gone?'手持ちに戻しました。':'普段の一覧から外しました。「絞り込み」でいつでも表示できます。'}catch{$('delmsg').textContent='変更できませんでした。もう一度お試しください。'}};
$('del').onclick=async()=>{
  const x=get(cur),l=wornBy.get(cur)||[];if(!x)return;
  if(!delArm){arm(true);$('delmsg').textContent=l.length?`着た日の記録${l.length}件からも、この品が消えます。記録を残すなら「手放した」を選んでください。`:'';return}
  $('del').disabled=true;
  try{await tx(['items','wears','full','thumb','dels'],t=>{t('items').delete(x.id);t('dels').put({id:x.id,at:Date.now()});for(const p of x.photos){t('full').delete(p);t('thumb').delete(p)}for(const w of l)t('wears').put({...w,items:w.items.filter(i=>i!==x.id),updatedAt:Date.now()})});$('view').close();touch();await reload();if($('wears').open)drawWears()}
  catch{$('delmsg').textContent='削除できませんでした。もう一度お試しください。'}
  $('del').disabled=false;arm(false);
};

// ---- 登録・編集 ----
let draft=null,before='',busy=0,saving=false,unit=ls.get('unit')==='shaku'?'shaku':'cm',quit=false;
const plain=d=>JSON.stringify({...d,added:0,removed:0});
function keep(){draft?ls.set('draft',JSON.stringify(draft)):ls.del('draft')}
$('kind').innerHTML='<option value="">選んでください</option>'+Object.entries(CATS).map(([c,o])=>`<optgroup label="${o.label}">${o.kinds.map(k=>`<option value="${c}/${k}">${k}</option>`).join('')}</optgroup>`).join('');
function openForm(d,resumed){
  draft=d;before=resumed?'':plain(d);askQuit(false);$('ftitle').textContent=d.isNew?'新しく登録':noText(d)+'を編集';$('ferr').textContent='';
  for(const k of ['name','shop','bought','memo'])$(k).value=d[k];$('price').value=d.price??'';$('tag').value='';
  const v=d.kind?d.cat+'/'+d.kind:'';$('kind').value=v;
  if(v&&$('kind').value!==v){$('kind').add(new Option(d.kind,v));$('kind').value=v}
  drawPics();drawSeasons();drawTags();drawSizes();keep();if(!$('form').open)$('form').showModal();$('form').scrollTop=0;
}
$('add').onclick=()=>openForm({id:uid(),isNew:true,name:'',cat:cat||'kimono',kind:'',seasons:[],tags:[],size:{},shop:'',bought:'',price:null,memo:'',photos:[],gone:false,createdAt:0,added:[],removed:[]});
for(const k of ['name','shop','bought','memo'])$(k).oninput=()=>{draft[k]=$(k).value;keep()};
$('price').oninput=()=>{const n=$('price').value.normalize('NFKC').replace(/[^\d]/g,'');draft.price=n===''?null:+n;keep()};
$('kind').onchange=()=>{const v=$('kind').value;if(v)[draft.cat,draft.kind]=v.split('/');else draft.kind='';drawSizes();keep()};
function drawSeasons(){$('seasons').innerHTML=press(SEASONS.map(v=>[v,v]),v=>draft.seasons.includes(v),'v')}
$('seasons').onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=b.dataset.v;draft.seasons=draft.seasons.includes(v)?draft.seasons.filter(s=>s!==v):v==='通年'?['通年']:[...draft.seasons.filter(s=>s!=='通年'),v];drawSeasons();keep()};

const other=cm=>cm?(unit==='cm'?shakuText(cm):`${shakuText(cm)}・${trim(cm,1)}cm`):'';
function drawSizes(){
  const l=draft.kind?SIZES[CATS[draft.cat].size]:null;$('sizebox').hidden=!l;if(!l)return;
  for(const b of $('unit').children)b.setAttribute('aria-pressed',b.dataset.u===unit);
  $('unote').textContent=unit==='cm'?'尺寸は自動で表示します。':'鯨尺です。4尺3寸5分は「4.35」と入力してください。';
  $('sizes').innerHTML=l.map(([k,t])=>{const cm=draft.size[k];return `<div class="f"><label for="z-${k}">${t}</label><input id="z-${k}" data-k="${k}" inputmode="decimal" autocomplete="off" placeholder="${unit==='cm'?'cm':'尺'}" value="${cm?trim(unit==='cm'?cm:cm/SHAKU,unit==='cm'?1:3):''}"><small>${other(cm)}</small></div>`}).join('');
}
$('unit').onclick=e=>{const b=e.target.closest('button');if(b){unit=b.dataset.u;ls.set('unit',unit);drawSizes()}};
$('sizes').oninput=e=>{const i=e.target,t=i.value.normalize('NFKC').trim().replace(',','.'),n=/^\d*\.?\d*$/.test(t)?+t:NaN,o=i.nextElementSibling;
  if(n>0){draft.size[i.dataset.k]=Math.round((unit==='cm'?n:n*SHAKU)*100)/100;o.textContent=other(draft.size[i.dataset.k])}else{delete draft.size[i.dataset.k];o.textContent=t&&!(n===0)?'数字で入力してください':''}keep()};

// 写真欄（品物の登録と、着た日の記録で共用）
function picsHtml(d,fid){return d.photos.map((p,i)=>`<div class="pic"><button type="button" class="ph" data-c="${i}" aria-label="写真${i+1}を表紙にする"><img alt="" data-p="${esc(p)}"></button>${i?'':'<span>表紙</span>'}<button type="button" class="x" data-x="${i}" aria-label="写真${i+1}を外す">×</button></div>`).join('')+`<label class="pick"><input id="${fid}" class="file" type="file" accept="image/*" multiple><span>${busy?'写真を<br>保存中…':'＋<br>写真を撮る<br>・選ぶ'}</span></label>`}
function drawPics(){$('pics').innerHTML=picsHtml(draft,'file');paint($('pics'));$('save').disabled=busy>0||saving}
function drawWPics(){$('wpics').innerHTML=picsHtml(wd,'wfile');paint($('wpics'));$('wsave').disabled=busy>0||saving}
const loadImg=f=>new Promise((ok,no)=>{const i=new Image;i.onload=()=>ok(i);i.onerror=()=>{URL.revokeObjectURL(i.src);no({code:'decode'})};i.src=URL.createObjectURL(f)});
const shrink=(img,max,q)=>new Promise((ok,no)=>{const k=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k));const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);c.toBlob(b=>{c.width=c.height=0;b?ok(b.arrayBuffer()):no({code:'decode'})},'image/jpeg',q)});
function bindPics(box,now,draw,store,err){
  box.onclick=e=>{const b=e.target.closest('button'),d=now();if(!b||!d||saving)return;
    if(b.dataset.x)d.removed.push(...d.photos.splice(+b.dataset.x,1));else d.photos.unshift(...d.photos.splice(+b.dataset.c,1));
    draw();store()};
  box.onchange=async e=>{
    if(e.target.type!=='file')return;const files=[...e.target.files],d=now();if(!files.length||!d)return;
    err.textContent='';busy++;draw();let fail='';
    for(const f of files){
      if(now()!==d)break;
      try{
        const img=await loadImg(f),a=await shrink(img,1800,.85),b=await shrink(img,640,.82),id=uid();URL.revokeObjectURL(img.src);
        await tx(['full','thumb'],t=>{t('full').put(a,id);t('thumb').put(b,id)});
        if(now()!==d){drop([id]);break}
        d.photos.push(id);d.added.push(id);store();draw();
      }catch(x){fail=full(x)?NOSPACE:x?.code==='decode'?'読み込めない写真がありました。別の写真でお試しください。':'写真を保存できませんでした。もう一度選んでください。'}
    }
    busy--;if(draft)drawPics();if(wd)drawWPics();if(now()===d)err.textContent=fail
  };
}
bindPics($('pics'),()=>draft,drawPics,keep,$('ferr'));

function drawTags(){
  $('ftags').innerHTML=draft.tags.map(t=>`<button type="button" class="tag" aria-pressed="true" data-t="${esc(t)}" aria-label="${esc(t)}を外す">${esc(t)} ×</button>`).join('');
  $('sugg').innerHTML=[...new Set([...tagRank(items).map(x=>x[0]),...PRE])].filter(t=>!draft.tags.includes(t)).map(t=>`<button type="button" class="tag" data-t="${esc(t)}">${esc(t)}</button>`).join('');
}
function putTag(){for(const t of $('tag').value.split(/[、,，]/).map(s=>s.trim().replace(/^[#＃]/,'')).filter(Boolean))if(!draft.tags.includes(t))draft.tags.push(t);$('tag').value='';drawTags();keep()}
$('addtag').onclick=putTag;
$('tag').onkeydown=e=>{if(e.key==='Enter'){if(e.isComposing||e.keyCode===229)return;e.preventDefault();putTag()}};
$('ftags').onclick=e=>{const b=e.target.closest('button');if(b){draft.tags=draft.tags.filter(t=>t!==b.dataset.t);drawTags();keep()}};
$('sugg').onclick=e=>{const b=e.target.closest('button');if(b){draft.tags.push(b.dataset.t);drawTags();keep()}};

function askQuit(v){quit=v;$('cancel').textContent=v?'破棄する':'やめる';$('cancel').classList.toggle('bad',v)}
$('cancel').onclick=()=>{
  if(saving)return;
  if(!quit&&plain(draft)!==before){askQuit(true);$('ferr').textContent='入力した内容は保存されていません。やめるなら、もう一度「破棄する」を押してください。';$('form').scrollTop=0;return}
  const a=draft.added;draft=null;keep();$('form').close();drop(a);
};
$('form').addEventListener('cancel',e=>e.preventDefault());
$('f').onsubmit=async e=>{
  e.preventDefault();if(saving||busy||!draft)return;putTag();const d=draft;askQuit(false);
  const bad=!d.kind?['kind','種類を選んでください。']:null;
  if(bad){$('ferr').textContent=bad[1];$(bad[0]).focus();return}
  saving=true;$('save').disabled=true;$('ferr').textContent='';const now=Date.now();
  try{
    await tx(['items'],t=>t('items').put(cleanItem({...d,no:get(d.id)?.no||d.no||lastNo()+1,createdAt:d.createdAt||now,updatedAt:now})));
    draft=null;keep();$('form').close();await drop(d.removed);touch();await reload();ls.set('lastno',String(lastNo()));if($('view').open&&cur===d.id)openView(d.id);navigator.storage?.persist?.().catch(()=>{});
  }catch(x){$('ferr').textContent=full(x)?NOSPACE:'保存できませんでした。入力は残っています。もう一度「保存」を押してください。';$('form').scrollTop=0}
  saving=false;$('save').disabled=false;
};

// ---- 着た日の記録 ----
let wd=null,wbefore='',wquit=false,picked=new Set,wArm=false;
const wearText=w=>{const [y,m,d]=(w.date||'--').split('-');return norm([jdate(w.date),w.date,`${y}/${+m}/${+d}`,w.place,w.note,...w.items.map(get).filter(Boolean).flatMap(x=>[x.name,noText(x),x.kind,...x.tags])].join(' '))};
function drawWears(){
  const q=norm($('wq').value).split(/\s+/).filter(Boolean),l=wears.filter(w=>{const t=wearText(w);return q.every(k=>t.includes(k))});
  $('wq').hidden=!wears.length;$('wnone').textContent=wears.length?q.length?l.length?`${l.length}件（全${wears.length}件）`:'条件に合う記録がありません。':`${wears.length}件`:items.length?'まだ記録がありません。「＋ 記録」から、着た日と使ったものを残せます。':'先に着物や帯を登録すると、着た日を記録できます。';$('wadd').hidden=!items.length;$('wlist').innerHTML=l.slice(0,200).map(w=>wearHtml(w)).join('');paint($('wlist'))}
$('wq').oninput=drawWears;
$('wopen').onclick=()=>{$('wq').value='';drawWears();$('wears').showModal();$('wears').scrollTop=0};
$('wclose').onclick=()=>$('wears').close();$('wadd').onclick=()=>openWear(newWear([]));
$('wlist').onclick=wearClick;
function wearClick(e){const b=e.target.closest('button');if(!b)return;const w=wears.find(w=>w.id===(b.dataset.w||b.dataset.ph));if(b.dataset.ph)openPhotos(w,+b.dataset.i);else if(b.dataset.w)openWear(editWear(w));else{if($('view').open)trail.push(cur);openView(b.dataset.id)}}
const keepW=()=>{wd?ls.set('wdraft',JSON.stringify(wd)):ls.del('wdraft')};
const newWear=ids=>({id:uid(),isNew:true,date:today(),place:'',note:'',items:ids,photos:[],createdAt:0,added:[],removed:[]});
const editWear=w=>({...structuredClone(w),items:w.items.filter(get),isNew:false,added:[],removed:[]});
function askQuitW(v){wquit=v;$('wcancel').textContent=v?'破棄する':'やめる';$('wcancel').classList.toggle('bad',v)}
function openWear(d,resumed){
  wd=d;picked=new Set(d.items);wbefore=resumed?'':plain(d);askQuitW(false);$('wftitle').textContent=d.isNew?'着た日を記録':'記録を編集';$('wferr').textContent='';
  $('wdate').value=d.date;$('wplace').value=d.place;$('wnote').value=d.note;$('pq').value='';$('wdel').hidden=d.isNew;wArm=false;$('wdel').textContent='この記録を削除する';
  drawWPics();drawPick();keepW();$('wform').showModal();$('wform').scrollTop=0;
}
for(const [i,k] of [['wdate','date'],['wplace','place'],['wnote','note']])$(i).oninput=()=>{wd[k]=$(i).value;keepW()};
bindPics($('wpics'),()=>wd,drawWPics,keepW,$('wferr'));
function drawPick(){
  const w=norm($('pq').value).split(/\s+/).filter(Boolean),o=Object.keys(CATS);$('pn').textContent=picked.size;
  const l=items.filter(x=>picked.has(x.id)||!x.gone&&w.every(k=>norm([x.name,noText(x),CATS[x.cat].label,x.kind,...x.tags].join(' ')).includes(k))).sort((a,b)=>picked.has(b.id)-picked.has(a.id)||o.indexOf(a.cat)-o.indexOf(b.cat)||b.createdAt-a.createdAt);const all=l.length;l.length=Math.min(all,200);$('pmore').textContent=all>200?`${all}点のうち200点を表示しています。名前や番号で探してください。`:'';
  $('pgrid').innerHTML=l.map(x=>`<button type="button" data-id="${esc(x.id)}" aria-pressed="${picked.has(x.id)}">${cover(x)}${esc(label(x))}</button>`).join('');paint($('pgrid'));
}
$('pq').oninput=drawPick;
// キーボードの「改行」「検索」で、入力途中の内容が保存されないようにする
for(const f of ['f','wf'])$(f).addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('input')&&!e.isComposing&&e.keyCode!==229){e.preventDefault();if(e.target.id!=='tag')e.target.blur()}});
$('pgrid').onclick=e=>{const b=e.target.closest('button');if(b){flip(picked,b.dataset.id);wd.items=[...picked];keepW();b.setAttribute('aria-pressed',picked.has(b.dataset.id));$('pn').textContent=picked.size}};
function closeWear(){wd=null;keepW();$('wpics').innerHTML='';$('wform').close()}
$('wcancel').onclick=()=>{
  if(saving)return;
  if(!wquit&&plain(wd)!==wbefore){askQuitW(true);$('wferr').textContent='入力した内容は保存されていません。やめるなら、もう一度「破棄する」を押してください。';$('wform').scrollTop=0;return}
  const a=wd.added;closeWear();drop(a);
};
$('wform').addEventListener('cancel',e=>e.preventDefault());
async function afterWear(ids){closeWear();await drop(ids);touch();await reload();if($('wears').open)drawWears();if($('view').open)openView(cur,true)}
$('wf').onsubmit=async e=>{
  e.preventDefault();if(saving||busy||!wd)return;askQuitW(false);const d=wd,err=m=>{$('wferr').textContent=m;$('wform').scrollTop=0};
  if(!d.date)return err('着た日を入力してください。');if(!d.items.length&&!d.photos.length)return err('使ったものを選ぶか、写真を登録してください。');
  saving=true;$('wsave').disabled=true;const now=Date.now();
  try{await tx(['wears'],t=>t('wears').put(cleanWear({...d,place:d.place.trim(),note:d.note.trim(),createdAt:d.createdAt||now,updatedAt:now})));await afterWear(d.removed);navigator.storage?.persist?.().catch(()=>{})}catch(x){err(full(x)?NOSPACE:'保存できませんでした。もう一度お試しください。')}
  saving=false;$('wsave').disabled=false;
};
$('wdel').onclick=async()=>{if(saving||busy)return;if(!wArm){wArm=true;$('wdel').textContent='本当に削除する（元に戻せません）';return}
  const d=wd;try{await tx(['wears','dels'],t=>{t('wears').delete(d.id);t('dels').put({id:d.id,at:Date.now()})});await afterWear([...new Set([...d.photos,...d.added,...d.removed])])}catch{$('wferr').textContent='削除できませんでした。もう一度お試しください。'}};
// 着た日の写真を大きく見る
let pvb=[];
function openPhotos(w,i){$('pvt').textContent=jdate(w.date);$('pvs').innerHTML=w.photos.map((p,n)=>`<img data-f="${esc(p)}" alt="${jdate(w.date)}の写真${n+1}">`).join('');paint($('pvs'),pvb);$('pv').showModal();$('pvs').scrollLeft=i*$('pvs').clientWidth}
$('pvc').onclick=()=>$('pv').close();
$('pv').addEventListener('close',()=>{$('pvs').innerHTML='';pvb.forEach(u=>URL.revokeObjectURL(u));pvb=[]});

// ---- 手動バックアップ（無圧縮ZIP。写真はPCでもそのまま開ける） ----
const CT=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xEDB88320^(n>>>1):n>>>1;return n>>>0});
const crc=u=>{let c=~0;for(let i=0;i<u.length;i++)c=CT[(c^u[i])&255]^(c>>>8);return ~c>>>0};
function head(sig,size,f){const b=new ArrayBuffer(size),v=new DataView(b);v.setUint32(0,sig,true);for(const [o,n,l] of f)l===4?v.setUint32(o,n,true):v.setUint16(o,n,true);return b}
async function makeZip(names,getData){
  const te=new TextEncoder,parts=[],cd=[];let off=0,cs=0;
  for(const n of names){const data=await getData(n);if(!data)continue;const u=new Uint8Array(data),nm=te.encode(n),c=crc(u),z=u.length;
    parts.push(head(0x04034b50,30,[[4,20],[6,2048],[12,33],[14,c,4],[18,z,4],[22,z,4],[26,nm.length]]),nm,new Blob([u]));
    cd.push(head(0x02014b50,46,[[4,20],[6,20],[8,2048],[14,33],[16,c,4],[20,z,4],[24,z,4],[28,nm.length],[42,off,4]]),nm);off+=30+nm.length+z;cs+=46+nm.length}
  const k=cd.length/2;return new Blob([...parts,...cd,head(0x06054b50,22,[[8,k],[10,k],[12,cs,4],[16,off,4]])],{type:'application/zip'});
}
async function readZip(file){
  const tl=await file.slice(Math.max(0,file.size-65557)).arrayBuffer(),v=new DataView(tl);let e=-1;
  for(let i=tl.byteLength-22;i>=0;i--)if(v.getUint32(i,true)===0x06054b50){e=i;break}
  if(e<0)throw new Error('zip');const n=v.getUint16(e+10,true),cs=v.getUint32(e+12,true),co=v.getUint32(e+16,true),d=new DataView(await file.slice(co,co+cs).arrayBuffer()),m=new Map,td=new TextDecoder;
  for(let i=0,p=0;i<n;i++){const nl=d.getUint16(p+28,true),name=td.decode(new Uint8Array(d.buffer,p+46,nl));m.set(name,{method:d.getUint16(p+10,true),crc:d.getUint32(p+16,true),size:d.getUint32(p+20,true),off:d.getUint32(p+42,true)});p+=46+nl+d.getUint16(p+30,true)+d.getUint16(p+32,true)}
  return async name=>{const x=m.get(name);if(!x)return null;if(x.method)throw new Error('zip');const h=new DataView(await file.slice(x.off,x.off+30).arrayBuffer()),s=x.off+30+h.getUint16(26,true)+h.getUint16(28,true),b=await file.slice(s,s+x.size).arrayBuffer();if(crc(new Uint8Array(b))!==x.crc)throw new Error('crc');return b};
}
let bfile=null,burl='';
async function binfo(){
  const b=+ls.get('backup'),p=await navigator.storage?.persisted?.().catch(()=>null);
  $('binfo').textContent=`${b?'前回: '+new Date(b).toLocaleString('ja-JP',{dateStyle:'medium',timeStyle:'short'}):'まだバックアップがありません'}／登録${items.length}点・着た日${wears.length}件`+(p==null?'':p?'／保存の保護: オン':'／保存の保護: オフ（こまめにバックアップしてください）');
}
const say=t=>{$('bmsg').textContent=t};
$('set').onclick=()=>{say('');drawConn();$('share').hidden=$('dl').hidden=true;binfo();$('cfg').showModal();$('cfg').scrollTop=0};
$('cclose').onclick=()=>$('cfg').close();
$('cfg').addEventListener('close',()=>{const u=burl;burl='';bfile=null;if(u)setTimeout(()=>URL.revokeObjectURL(u),60000)});
$('mk').onclick=async()=>{
  $('mk').disabled=true;$('share').hidden=$('dl').hidden=true;say('作成しています…');
  try{
    const ids=[...items,...wears].flatMap(x=>x.photos),meta=new TextEncoder().encode(JSON.stringify({app:'kimono-cho',version:1,items,wears},null,1)).buffer;let k=0,lost=0;
    const blob=await makeZip(['data.json',...ids.flatMap(i=>[`photos/${i}.jpg`,`thumbs/${i}.jpg`])],async n=>{if(n==='data.json')return meta;if(++k%10===0)say(`作成しています… ${Math.round(k/ids.length*50)}%`);const b=await read(n[0]==='p'?'full':'thumb',n.slice(7,-4));if(!b)lost++;return b});
    const name=`kimono-${today().replace(/-/g,'')}.zip`;bfile=new File([blob],name,{type:'application/zip'});if(burl)URL.revokeObjectURL(burl);burl=URL.createObjectURL(bfile);
    $('dl').href=burl;$('dl').download=name;const can=!!navigator.canShare?.({files:[bfile]});$('share').hidden=!can;$('dl').hidden=can;
    say(`できました（${(blob.size/1048576).toFixed(1)}MB）。まだ保存されていません。続けて保存先を選んでください。`+(lost?'読み出せない写真がありました。':''));
  }catch{say('作成できませんでした。もう一度お試しください。')}
  $('mk').disabled=false;
};
function saved(){ls.set('backup',String(Date.now()));if(!linked())ls.del('dirty');binfo();render()}
$('share').onclick=async()=>{try{await navigator.share({files:[bfile]});saved();say('保存先に渡しました。「ファイル」アプリに入っているか確認してください。')}catch(e){if(e?.name==='AbortError')say('保存をやめました。');else{say('保存先を選べませんでした。「ファイルとして保存」をお試しください。');$('dl').hidden=false}}};
$('dl').onclick=()=>{saved();say('保存を始めました。「ファイル」アプリに入っているか確認してください。')};
$('imp').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;say('読み込んでいます…');let add=0,upd=0,wn=0,miss=0;
  try{
    const g=await readZip(f),j=JSON.parse(new TextDecoder().decode(await g('data.json')));if(j.app!=='kimono-cho'||j.version!==1||!Array.isArray(j.items))throw new Error('zip');
    const pick=async l=>{const ph=[];for(const id of l){const a=await g(`photos/${id}.jpg`),b=await g(`thumbs/${id}.jpg`);if(a&&b)ph.push([id,a,b]);else miss++}return ph};
    for(const v of j.items){if(!v?.id)continue;const x=cleanItem(v),o=get(x.id);if(o&&o.updatedAt>=x.updatedAt)continue;const ph=await pick(x.photos);
      if(dels.has(x.id))x.updatedAt=Date.now();await tx(['items','full','thumb','dels'],t=>{t('dels').delete(x.id);for(const [id,a,b] of ph){t('full').put(a,id);t('thumb').put(b,id)}t('items').put(x)});o?upd++:add++;say(`読み込んでいます… ${add+upd}点`)}
    for(const v of Array.isArray(j.wears)?j.wears:[]){if(!v?.id)continue;const w=cleanWear(v),o=wears.find(y=>y.id===w.id);if(o&&o.updatedAt>=w.updatedAt)continue;const ph=await pick(w.photos);if(dels.has(w.id))w.updatedAt=Date.now();await tx(['wears','dels','full','thumb'],t=>{for(const [id,a,b] of ph){t('full').put(a,id);t('thumb').put(b,id)}t('wears').put(w);t('dels').delete(w.id)});wn++}
    say(`戻しました。追加${add}点、更新${upd}点、着た日${wn}件。`+(miss?`見つからない写真が${miss}枚ありました。`:''));if(add+upd+wn)touch();
  }catch(x){say((full(x)?NOSPACE:'このファイルは読み込めませんでした。着物帳で作ったバックアップか確認してください。')+(add+upd?`（${add+upd}点までは戻しました）`:''))}
  await reload();await numbering();binfo();
};

// ---- Googleとの同期（記録はスプレッドシート、写真はドライブ） ----
// 新しい更新時刻のほうを残す。写真を先に送り、品物の行はそのあとに書く。
const linked=()=>!!(ls.get('url')&&ls.get('key'));
let syncing=false,rerun=false,timer=0;
function status(t,ng){$('sync').textContent=t;$('sync').classList.toggle('ng',!!ng);$('smsg').textContent=linked()?t:'まだ接続していません。'}
function idle(){const s=+ls.get('synced');status(!linked()?'保存先: この端末の中だけ':s?`Googleに保存済み（${new Date(s).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'})}）`:'まだ同期していません')}
async function remote(action,data={},c={url:ls.get('url'),key:ls.get('key')}){
  const a=new AbortController,t=setTimeout(()=>a.abort(),90000);let s,j=null;
  try{s=await(await fetch(c.url,{method:'POST',body:JSON.stringify({key:c.key,action,...data}),signal:a.signal,credentials:'omit'})).text()}catch{throw{code:'net'}}finally{clearTimeout(t)}
  try{j=JSON.parse(s)}catch{throw{code:'html'}}
  if(!j.ok)throw{code:String(j.error||'')};return j;
}
function why(e){
  const c=String(e?.code||'');
  if(full(e))return NOSPACE;
  if(c==='net')return navigator.onLine?'Googleにつながりません。URLと通信状態を確認してください。':'圏外です。つながったら自動で保存します。';
  if(c==='html')return '接続先の公開設定が違うようです。「アクセスできるユーザー」が「全員」か確認してください。';
  if(c==='auth')return '合言葉が違います。入力し直してください。';
  if(c==='setup')return 'スプレッドシート側で setup を実行してください。';
  if(c==='busy')return '混み合っています。少し待ってからお試しください。';
  if(c.startsWith('sheet:'))return `シート「${c.slice(6)}」が見つかりません。名前を元に戻してください。`;
  if(c.startsWith('column:'))return `「${c.slice(7)}」の列が見つかりません。見出しを元に戻してください。`;
  return '同期できませんでした。'+(c?`（${c.slice(0,120)}）`:'');
}
const toB64=b=>new Promise((ok,no)=>{const r=new FileReader;r.onload=()=>ok(r.result.split(',')[1]);r.onerror=()=>no({code:'read'});r.readAsDataURL(new Blob([b]))});
const fromB64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer;
const queueSync=(ms=1500)=>{if(!linked())return;clearTimeout(timer);timer=setTimeout(sync,ms)};
async function sync(){
  if(!linked())return;if(syncing){rerun=true;return}if(draft||wd){queueSync(5000);return}
  syncing=true;rerun=false;status('Googleと同期しています…');const start=edits,tried=new Set;let miss=0,n=0;
  try{
    const R=await remote('pull'),have=new Set(R.photos),ri=new Map(R.items.map(v=>[v.id,v])),rw=new Map(R.wears.map(v=>[v.id,v]));
    const fetchPhoto=async id=>{
      tried.add(id);
      try{if(!have.has(id))throw{code:'nophoto'};const a=fromB64((await remote('getPhoto',{id})).data),img=await loadImg(new Blob([a],{type:'image/jpeg'})),b=await shrink(img,640,.82);URL.revokeObjectURL(img.src);return[id,a,b]}
      catch(e){if(e?.code!=='nophoto'&&e?.code!=='decode')throw e;miss++;return null}
    };
    // 受け取る
    const newer=(o,v)=>{const d=dels.get(v.id);return !(o&&o.updatedAt>=v.updatedAt)&&!(d&&d.at>=v.updatedAt)};
    const inn=R.items.filter(v=>newer(get(v.id),v));
    for(const v of inn){
      const x=cleanItem(v),o=get(x.id);if(draft?.id===x.id)continue;
      if(v.deleted){await tx(['items','dels'],t=>{t('items').delete(x.id);t('dels').put({id:x.id,at:x.updatedAt})});if(o)await drop(o.photos);n++;continue}
      const got=[];
      for(const id of x.photos)if(!await read('thumb',id)){const p=await fetchPhoto(id);if(p)got.push(p)}
      // 読めなかった写真も記録からは外さない（外すと、次の保存でドライブの写真まで消える）
      if(!x.no&&o)x.no=o.no;const c=get(x.id);if(draft?.id===x.id||!newer(c,x))continue;
      await tx(['items','full','thumb','dels'],t=>{for(const [id,a,b] of got){t('full').put(a,id);t('thumb').put(b,id)}t('items').put(x);t('dels').delete(x.id)});
      if(o)await drop(o.photos.filter(i=>!x.photos.includes(i)));
      n++;status(`受け取っています… ${n}/${inn.length}点`);if(n%5===0)await reload();
    }
    const gw=id=>wears.find(w=>w.id===id),wp=R.version>=3; // 着た日の写真は、中継プログラムが新しいときだけやり取りする
    for(const v of R.wears){
      const o=gw(v.id);if(!newer(o,v)||wd?.id===v.id)continue;const w=cleanWear(v);
      if(v.deleted){await tx(['wears','dels'],t=>{t('wears').delete(w.id);t('dels').put({id:w.id,at:w.updatedAt})});if(o)await drop(o.photos);n++;continue}
      if(!wp&&o){w.photos=o.photos;w.noPhotos=o.noPhotos}
      const got=[];for(const id of w.photos)if(!await read('thumb',id)){const p=await fetchPhoto(id);if(p)got.push(p)}
      if(wd?.id===w.id||!newer(gw(w.id),w))continue;
      await tx(['wears','dels','full','thumb'],t=>{for(const [id,a,b] of got){t('full').put(a,id);t('thumb').put(b,id)}t('wears').put(w);t('dels').delete(w.id)});
      if(o)await drop(o.photos.filter(i=>!w.photos.includes(i)));n++;
    }
    // 前に受け取れなかった写真を取り直す
    const local=new Set(await tx(['thumb'],t=>t('thumb').getAllKeys(),'readonly'));
    for(const x of [...items,...wears])for(const id of x.photos)if(!local.has(id)&&!tried.has(id)&&have.has(id)){const p=await fetchPhoto(id);if(p){await tx(['full','thumb'],t=>{t('full').put(p[1],id);t('thumb').put(p[2],id)});n++}}
    // 着た日の写真をシートと合わせる。端末側に情報がないだけのときは、消さずにシートの写真を受け取る
    if(wp)for(const v of R.wears){
      const o=gw(v.id),rp=strs(v.photos);if(!o||v.deleted||wd?.id===o.id||!(o.noPhotos||o.updatedAt===+v.updatedAt))continue;
      const photos=o.noPhotos?strs([...rp,...o.photos]):rp.length?rp:o.photos,back=photos.join()!==rp.join();
      if(!o.noPhotos&&!back&&photos.join()===o.photos.join())continue;
      const got=[];for(const id of photos)if(!await read('thumb',id)){const p=await fetchPhoto(id);if(p)got.push(p)}
      if(wd?.id===o.id||gw(o.id)!==o)continue;
      await tx(['wears','full','thumb'],t=>{for(const [id,a,b] of got){t('full').put(a,id);t('thumb').put(b,id)}t('wears').put({...o,photos,noPhotos:false,updatedAt:back?Math.max(Date.now(),+v.updatedAt+1):o.updatedAt})});n++;
    }
    if(n)await reload();
    // 管理番号はシートを正とし、シートと違う品だけ書き戻す
    if(R.version>=2){
      const fix=items.filter(x=>{const r=ri.get(x.id);return r&&!r.deleted&&+r.no>0&&+r.no!==x.no});
      for(const x of fix)await tx(['items'],t=>t('items').put({...x,no:+ri.get(x.id).no}));if(fix.length)await reload();
    }
    ls.set('lastno',String(Math.max(lastNo(),...R.items.map(v=>+v.no||0))));await numbering(new Set(ri.keys()));
    if(R.version>=2){
      const back=items.filter(x=>{const r=ri.get(x.id);return r&&!r.deleted&&+r.no!==x.no&&x.updatedAt<=+r.updatedAt});
      for(const x of back)await tx(['items'],t=>t('items').put({...x,updatedAt:Math.max(Date.now(),+ri.get(x.id).updatedAt+1)}));if(back.length)await reload();
    }
    // 送る
    let out=[],k=0;const mine=items.filter(x=>{const r=ri.get(x.id);return !r||x.updatedAt>+r.updatedAt||x.photos.some(p=>!have.has(p))});
    const flush=async()=>{if(out.length)await remote('push',{items:out});out=[]};
    for(const {id} of mine){
      const x=get(id);if(!x)continue;let sent=0;status(`送っています… ${++k}/${mine.length}点`);
      for(const p of x.photos)if(!have.has(p)){const b=await read('full',p);if(!b)continue;await remote('putPhoto',{id:p,name:`${noText(x)}_${label(x)}`,data:await toB64(b)});have.add(p);sent++}
      const r=ri.get(id);if(sent||!r||x.updatedAt>+r.updatedAt)out.push(x);if(out.length>=10)await flush();
    }
    await flush();
    const gone=m=>[...dels.values()].filter(d=>{const r=m.get(d.id);return r&&!r.deleted&&d.at>=r.updatedAt}).map(d=>({id:d.id,deleted:true,updatedAt:d.at}));
    const di=gone(ri),dw=gone(rw),uw=[];
    if(di.length)await remote('push',{items:di});
    for(const {id} of [...wears]){
      const w=gw(id),r=rw.get(id);if(!w||wd?.id===id)continue;if(wp&&w.noPhotos&&r&&!r.deleted){rerun=true;continue}let sent=0;
      if(wp)for(const p of w.photos)if(!have.has(p)){const b=await read('full',p);if(!b)continue;status('着た日の写真を送っています…');await remote('putPhoto',{id:p,name:`${w.date}_${w.place||'着た日'}`,data:await toB64(b)});have.add(p);sent++}
      if(sent||!r||w.updatedAt>+r.updatedAt)uw.push(w);
    }
    for(let i=0,l=[...uw,...dw];i<l.length;i+=50)await remote('push',{wears:l.slice(i,i+50)});
    ls.set('synced',String(Date.now()));if(edits===start)ls.del('dirty');else rerun=true;
    idle();if(miss)status(`同期しましたが、ドライブに見つからない写真が${miss}枚ありました。`,true);else if(!wp)status('保存済み。着た日の写真もGoogleに残すには、中継プログラムを新しくしてください。',true);remind();
  }catch(e){try{await reload()}catch{}status(why(e),true)}
  syncing=false;if($('cfg').open)binfo();if(rerun)queueSync();
}
function drawConn(){const on=linked();$('cf').hidden=on;$('on').hidden=!on;$('url').value='';$('key').value='';if(!syncing&&!$('sync').classList.contains('ng'))idle();else $('smsg').textContent=on?$('sync').textContent:'まだ接続していません。'}
$('cf').onsubmit=async e=>{
  e.preventDefault();const c={url:$('url').value.trim(),key:$('key').value.trim()},m=t=>{$('smsg').textContent=t};
  if(!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(c.url))return m('URLは https://script.google.com/ で始まり /exec で終わるものを入力してください。');
  if(!c.key)return m('合言葉を入力してください。');
  m('確認しています…');
  try{await remote('ping',{},c)}catch(x){return m(why(x))}
  ls.set('url',c.url);ls.set('key',c.key);ls.del('synced');drawConn();sync();
};
$('now').onclick=()=>sync();
$('off').onclick=()=>{ls.del('url');ls.del('key');ls.del('synced');$('sync').classList.remove('ng');idle();drawConn();render()};
addEventListener('online',()=>queueSync());
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&(ls.get('dirty')||Date.now()-(+ls.get('synced')||0)>3e5))queueSync()});

// ---- 起動 ----
(async()=>{
  const ios=/iPhone|iPad/.test(navigator.userAgent);$('install').hidden=!(ios&&!navigator.standalone&&!matchMedia('(display-mode: standalone)').matches);
  navigator.serviceWorker?.register('sw.js').catch(()=>{});
  const s=ls.get('sort');if(s)$('sort').value=s;if(!$('sort').value)$('sort').value='new';
  try{await reload();await numbering()}catch{$('count').textContent='開けませんでした';$('msg').textContent='この端末に保存できません。プライベートブラウズを解除して、開き直してください。';return}
  idle();queueSync(500);
  let d=null;try{d=JSON.parse(ls.get('draft'))}catch{}
  if(d?.id&&[d.photos,d.tags,d.seasons,d.added,d.removed].every(Array.isArray)&&d.size&&Object.hasOwn(CATS,d.cat)){openForm(d,true);$('ferr').textContent='前回の書きかけを開きました。'}
  else{
    let w=null;try{w=JSON.parse(ls.get('wdraft'))}catch{}
    if(w?.id&&[w.items,w.photos,w.added,w.removed].every(Array.isArray)){openWear(w,true);$('wferr').textContent='前回の書きかけを開きました。';return}
    const used=new Set([...items,...wears].flatMap(x=>x.photos)),all=await tx(['thumb'],t=>t('thumb').getAllKeys(),'readonly').catch(()=>[]);if(!draft&&!wd)drop(all.filter(i=>!used.has(i)))}
})();

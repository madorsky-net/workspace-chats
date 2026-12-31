'use strict';
const $ = id => document.getElementById(id);
const paths = {
  'All sessions':'M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z',
  'Needs you':'M18 9a6 6 0 0 0-12 0c0 5-2 6-2 8h16c0-2-2-3-2-8M10 21h4',
  Working:'M2 12h5l3-8 4 16 3-8h5',
  Unread:'M3 5h18v14H3z M3 6l9 7 9-7',
  Archived:'M3 4h18v4H3z M5 8v12h14V8 M10 12h4',
  folder:'M2 6q0-1 1-1h6l3 3h9q1 0 1 1v10H2z',
  refresh:'M21 4v6h-6 M3 20v-6h6 M3.6 9a9 9 0 0 1 14.8-3.35L21 10 M20.4 15a9 9 0 0 1-14.8 3.35L3 14',
  check:'M5 12l4 4L19 6',
  search:'M16 16l5 5M18 10.5a7.5 7.5 0 1 0-15 0 7.5 7.5 0 1 0 15 0',
  hide:'M3 3l18 18 M8 5.8A12 12 0 0 1 12 5c6 0 10 7 10 7s-1 2-3 4M5 7c-2 2-3 5-3 5s4 7 10 7c1 0 2 0 4-1M9 9a4 4 0 0 0 6 6',
  history:'M3 5v5h5 M3.4 10a9 9 0 1 1 1.5 7.6 M12 7v5l3 2',
  more:'M5 10l7 7 7-7'
};
function icon(name,size=17) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [key,value] of Object.entries({width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(key,value);
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]);svg.append(path);return svg;
}
function el(tag,cls='',text=''){const n=document.createElement(tag);n.className=cls;n.textContent=text;return n}

function button(label,action,cls=''){const n=el('button',cls);n.setAttribute('aria-label',label);n.onclick=action;return n}
// Use the same menu in browsers with and without customizable native selects.
// Keep the select as the source of options and dispatch its usual change events.
let openMenu=null;
function dropdown(select){
 const id=select.id, label=select.labels?.[0];
 const name=select.getAttribute('aria-label')||label?.textContent||'Choose';
 const trigger=button(name,()=>openMenu?.trigger===trigger?close():open(),'dropdown');
 trigger.id=id+'Button';trigger.type='button';
 trigger.setAttribute('role','combobox');
 trigger.setAttribute('aria-haspopup','listbox');
 trigger.setAttribute('aria-expanded','false');
 if(label)label.htmlFor=trigger.id;
 if(select.hasAttribute('aria-describedby'))trigger.setAttribute('aria-describedby',select.getAttribute('aria-describedby'));
 const value=el('span','clip');
 if(select.dataset.caption){
   const copy=el('span','filterCopy');
   copy.append(el('span','filterLabel',select.dataset.caption),value);
   trigger.append(copy);
 }else trigger.append(value);
 trigger.append(icon('more',16));
 select.hidden=true;select.after(trigger);
 function sync(){
   value.textContent=select.selectedOptions[0]?.textContent||'';
   trigger.title=select.title||value.textContent;
   trigger.disabled=select.disabled||!select.options.length;
 }
 sync();
 select.addEventListener('change',sync);
 new MutationObserver(sync).observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['title','disabled']});
 const menu=el('div','choiceMenu');menu.id=id+'List';
 menu.setAttribute('role','listbox');menu.setAttribute('aria-label',name);
 let active=-1,items=[],prefix='',lastKey=0;
 function close(){
   if(openMenu?.trigger!==trigger)return;
   menu.remove();openMenu=null;
   trigger.removeAttribute('aria-controls');
   trigger.removeAttribute('aria-activedescendant');
   trigger.removeAttribute('data-side');
   trigger.setAttribute('aria-expanded','false');
   items=[];prefix='';
 }
 function highlight(index){
   if(!items[index])return;
   items[active]?.classList.remove('highlight');
   active=index;
   const item=items[index];
   item.classList.add('highlight');
   trigger.setAttribute('aria-activedescendant',item.id);
   const box=menu.getBoundingClientRect(),row=item.getBoundingClientRect();
   if(row.top<box.top+5)menu.scrollTop-=box.top+5-row.top;
   else if(row.bottom>box.bottom-5)menu.scrollTop+=row.bottom-box.bottom+5;
 }
 function chooseIndex(index){
   close();
   trigger.focus({preventScroll:true});
   if(select.selectedIndex===index)return;
   select.selectedIndex=index;
   select.dispatchEvent(new Event('input',{bubbles:true}));
   select.dispatchEvent(new Event('change',{bubbles:true}));
 }
 function open(){
   openMenu?.close();
   trigger.focus({preventScroll:true});
   openMenu={trigger,menu,close};
   menu.replaceChildren();menu.classList.remove("keyboard");
   let parent=menu,previous=null;
   for(const opt of select.options){
     if(opt.parentElement!==previous){
       previous=opt.parentElement;parent=menu;
       if(previous.tagName==='OPTGROUP'){
         parent=el('div','choiceGroup');parent.setAttribute('role','group');
         parent.setAttribute('aria-label',previous.label);
         parent.append(el('div','choiceLabel',previous.label));menu.append(parent);
       }
     }
     const item=el('div','choice'),index=opt.index;
     item.id=menu.id+'-'+index;item.setAttribute('role','option');
     item.setAttribute('aria-selected',String(opt.selected));
     item.append(el('span','',opt.textContent),icon('check',15));
     item.onclick=()=>chooseIndex(index);
     items.push(item);parent.append(item);
   }
   trigger.setAttribute('aria-controls',menu.id);
   trigger.setAttribute('aria-expanded','true');
   const rect=trigger.getBoundingClientRect();
   menu.style.width=rect.width+'px';menu.style.left=rect.left+'px';
   const host=trigger.closest('dialog')||document.body;
   host.append(menu);
   const below=innerHeight-rect.bottom-10,above=rect.top-10;
   const up=below<Math.min(menu.scrollHeight+2,308)&&above>below;
   menu.dataset.side=trigger.dataset.side=up?'up':'down';
   menu.style.maxHeight=Math.min(308,up?above:below)+'px';
   menu.style.top=up?'auto':(rect.bottom-1)+'px';
   menu.style.bottom=up?(innerHeight-rect.top-1)+'px':'auto';
   // Start a long list on whole rows, even when the selected path wraps.
   const index=Math.max(0,select.selectedIndex);
   if(menu.scrollHeight>menu.clientHeight&&items.length){
     const end=items[index].offsetTop+items[index].offsetHeight;
     let first=index,last=index;
     while(first>0&&end-items[first-1].offsetTop+12<=menu.clientHeight)first--;
     const start=first?items[first].offsetTop:5;
     while(last+1<items.length&&items[last+1].offsetTop+items[last+1].offsetHeight-start+12<=menu.clientHeight)last++;
     const height=items[last].offsetTop+items[last].offsetHeight-start+12;
     if(height>=140)menu.style.maxHeight=height+'px';
     menu.scrollTop=start-5;
   }
   highlight(index);
 }
 menu.onmousedown=e=>e.preventDefault();
 menu.onpointermove=()=>menu.classList.remove('keyboard');
 trigger.onkeydown=e=>{
   const expanded=openMenu?.trigger===trigger;
   if(e.key==='Tab'){close();return}
   if(e.ctrlKey||e.metaKey||e.isComposing)return;
   if(e.key==='Escape'&&!expanded)return;
   const typing=e.key.length===1&&!e.altKey&&(e.key!==' '||(prefix&&Date.now()-lastKey<750));
   if(!typing&&!['Escape','ArrowDown','ArrowUp','Enter',' ','Home','End','PageDown','PageUp'].includes(e.key))return;
   e.preventDefault();e.stopPropagation();
   if(e.key==='Escape'||(e.altKey&&e.key==='ArrowUp')){close();return}
   if(!expanded)open();
   menu.classList.add('keyboard');
   if(!typing&&(e.key==='Enter'||e.key===' ')){if(expanded)chooseIndex(active);return}
   if(typing){
     const now=Date.now();
     prefix=(now-lastKey<750?prefix:'')+e.key.toLowerCase();lastKey=now;
     if([...prefix].every(c=>c===prefix[0]))prefix=prefix[0];
     const start=active+(prefix.length===1?1:0);
     for(let i=0;i<items.length;i++){
       const idx=(start+i)%items.length;
       if(items[idx].textContent.toLowerCase().startsWith(prefix)){highlight(idx);break}
     }
     return;
   }
   const step={ArrowDown:1,ArrowUp:-1,PageDown:6,PageUp:-6,Home:-items.length,End:items.length};
   if(!expanded&&e.key.startsWith('Arrow'))return;
   highlight(Math.max(0,Math.min(items.length-1,active+step[e.key])));
 };
}
function dismissMenu(e){
 if(openMenu&&!openMenu.trigger.contains(e.target)&&!openMenu.menu.contains(e.target))openMenu.close();
}
document.addEventListener('pointerdown',dismissMenu,true);
document.addEventListener('focusin',dismissMenu,true);
document.addEventListener('close',()=>openMenu?.close(),true);
document.addEventListener('scroll',e=>{
 if(openMenu&&(e.target===document||e.target.contains(openMenu.trigger)))openMenu.close();
},true);
window.addEventListener('resize',()=>openMenu?.close());
window.addEventListener('blur',()=>openMenu?.close());

function age(t){const s=Math.max(0,Date.now()/1000-t);return s<60?'now':s<3600?Math.floor(s/60)+'m ago':s<86400?Math.floor(s/3600)+'h ago':s<604800?Math.floor(s/86400)+'d ago':new Date(t*1000).toLocaleDateString('en-AU',{month:'short',day:'numeric'})}
function base(s){return s.split(/[\\/]/).filter(Boolean).pop()||s||'No folder'}
const archived=r=>r.status==='Archived', needs=r=>['Needs input','Approval','Failed'].includes(r.status);
const views={'All sessions':r=>!archived(r),'Needs you':needs,Working:r=>r.status==='Working',Unread:r=>r.unread&&!archived(r),Archived:archived};
let generation=0,saving=false,data,view='All sessions',folder='',pending=false,busy=false,timer,lastRender='';
// The browser never sends the fragment to the HTTP server. Remove it before rendering.
if(/^#[a-f0-9]{48}$/.test(location.hash)){
 sessionStorage.setItem('orchestratorKey',location.hash.slice(1));
 history.replaceState(null,'','/');
}
async function api(path,body={}) {
 const key=sessionStorage.getItem('orchestratorKey');
 const denied=()=>Object.assign(Error('Choose Open Orchestrator in Workspace Chats to connect this tab.'),{status:403});
 if(!key)throw denied();
 const res=await fetch('/api/'+path,{method:'POST',redirect:'error',headers:{'X-Deck':key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(path==='open'?65000:20000)});
 if(res.status===403)throw denied();
 const result=await res.json();
 if(!res.ok)throw Object.assign(Error(result.error||'Reload the page to reconnect.'),{status:res.status});
 return result;
}
function toast(message,error=false,delay=5500){clearTimeout(timer);$('toast').hidden=false;$('toast').className=error?'error':'';$('toast').textContent=message;if(delay)timer=setTimeout(()=>$('toast').hidden=true,delay)}
async function update(manual=false){
 if(busy||saving||drag)return;
 const version=generation;
 let received=false;
 busy=true;
 try{
   const next=await api(manual?'refresh':'list');
   if(version!==generation||drag)return;
   received=true;
   data=next;
   if(!$('offline').hidden)lastRender='';
   $('offline').hidden=true;
   document.body.classList.remove('disconnected');
   $('sync').textContent='Updated '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
   const signature=JSON.stringify(data)+Math.floor(Date.now()/60000);
   if(lastRender!==signature){render();lastRender=signature}
   if(manual)toast('Session list refreshed');
 }catch(e){
   lastRender='';
   if(received||(e.status&&e.status!==403)){
     $('notice').hidden=false;
     $('notice').textContent='Could not refresh · '+e.message;
     $('sync').textContent='Update failed';
     return;
   }
   $('sync').textContent='Disconnected';
   $('offline').hidden=false;
   $('connection').textContent='Disconnected';
   document.body.classList.add('disconnected');
   document.title='Offline · Workspace Chat Orchestrator';
   if(manual||!data)toast(e.message,true);
 }
 finally{busy=false}
}
// The chat list and the key share these original 16 px images. Empty images
// reserve the same icon column for closed sessions without painting a marker.
function markerImages(modern, light, highContrast) {
  const unread = modern && light ? '#c6613f' : '#d97757';
  const working = modern ? unread : '#89d185';
  const waiting = modern ? (light ? '#246bdd' : '#609dff') : '#3b82f6';
  const idle = !modern || highContrast ? (light ? '#717171' : '#8c8c8c') : (light ? '#606060' : '#9a9a9b');
  const circle = (x, y, radius, color, opacity = 1) =>
    `<circle cx="${x}" cy="${y}" r="${radius}" fill="${color}" opacity="${opacity}"/>`;
  const dot = (radius, color, opacity) => circle(8, 8, radius, color, opacity);
  const ring = (radius, width, color) =>
    `<circle cx="8" cy="8" r="${radius}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  const outsideWork = Array.from({ length: 6 }, (_, i) => {
    const angle = (i + 0.5) * Math.PI / 3;
    return circle((8 + 4 * Math.cos(angle)).toFixed(2), (8 + 4 * Math.sin(angle)).toFixed(2), 1.2, working);
  }).join('');
  const halo = highContrast ? ring(6, 1, waiting) : dot(6.5, waiting, 0.35);
  return {
    failed: '<path d="M8 2 15 14H1Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 6v4m0 1v1" stroke="currentColor" stroke-width="1.5"/>',
    disconnected: '<path d="m2 2 12 12M2 10a7 7 0 0 1 3-3m3-1a7 7 0 0 1 6 4M5 13a4 4 0 0 1 4-2" fill="none" stroke="currentColor" stroke-width="1.5"/>',
    open: dot(modern ? 3 : 4, idle, modern ? 0.9 : 0.4), closed: '', unread: dot(4, unread),
    working: modern ? circle(3.3, 8, 1.2, working) + dot(2.5, working) + circle(12.7, 8, 1.2, working) : dot(4, working),
    waiting: (modern ? halo : '') + dot(4, waiting),
    workingElsewhere: modern ? outsideWork : ring(3, 2, working), waitingElsewhere: ring(3, 2, waiting),
  };
}

function logo(provider){
 const n=el('img','logo '+provider);
 n.src='/icons/'+provider.toLowerCase()+'.svg';n.alt='';n.width=n.height=19;
 n.onerror=()=>n.hidden=true;
 return n;
}
const media=matchMedia('(prefers-color-scheme: dark)');
function theme(){
 const choice=$('theme').value;
 document.documentElement.classList.toggle('dark',choice==='dark'||choice==='system'&&media.matches);
 if(data)render();
 if($('info').open&&$('infoTitle').textContent==='Status key')legend();
}
const markNames={failed:'Failed',open:'Open',closed:'Closed',disconnected:'Disconnected',working:'Working',waiting:'Needs input',unread:'Unread',workingElsewhere:'Working elsewhere',waitingElsewhere:'Needs input elsewhere'};
function marker(mark){
 const n=el('span','marker');
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('aria-hidden','true');
 const shapes=markerImages(data.modern!==false,!document.documentElement.classList.contains('dark'),matchMedia('(forced-colors: active)').matches);
 svg.innerHTML=Object.hasOwn(shapes,mark)?shapes[mark]:'';
 n.append(svg);n.title=markNames[mark];return n;
}
function info(title,...items){
 $('infoTitle').textContent=title;
 $('details').replaceChildren(...items);
 if(!$('info').open)$('info').showModal();
}
function legend(){
 const list=el('div');
 for(const [key,label] of Object.entries(markNames)){
   const line=el('div','keyline');line.append(marker(key),label);list.append(line);
 }
 list.append(el('p','','Closed chats have no dot. An outlined marker means Codex is active outside the connected chat tabs.'));
 list.append(el('p','','Disconnected means the workspace appears open but its bridge is not reporting tabs. Run Developer: Reload Window there to reconnect.'));
 info('Status key',list);
}
const num=n=>n.toLocaleString(undefined,{maximumFractionDigits:2});
const date=t=>new Date(t*1000).toLocaleString([],{dateStyle:'medium',timeStyle:'short'});
const clock=t=>new Date(t*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
function countdown(t){
 const minutes=Math.max(0,Math.ceil((t-Date.now()/1000)/60));
 const h=Math.floor(minutes/60);
 return !minutes?'Reset due':'in '+(h>=24?Math.floor(h/24)+'d '+h%24+'h':(h?h+'h ':'')+minutes%60+'m');
}
function fact(label,value){
 const line=el('div','fact');line.append(el('span','',label),el('strong','',value));return line;
}
// The extension's renderers escape text, format prices and draw the token charts.
// Pass only the read-only fields used by those renderers.
function usageMarkup(html){
 const section=el('div','usageReport');
 section.innerHTML=html;
 for(const time of section.querySelectorAll('time[aria-description]'))time.title=time.getAttribute('aria-description');
 for(const node of section.querySelectorAll('svg [data-tooltip]')){
   const title=document.createElementNS('http://www.w3.org/2000/svg','title');
   title.textContent=node.dataset.tooltip;node.append(title);
 }
 return section;
}
function codexReport(m,period){
 const windows=m.rows.map(r=>({usedPercent:r.used,resetsAt:r.reset,windowDurationMins:
   r.label==='Weekly limit'?10080:r.label==='5-hour limit'?300:r.minutes}));
 const credits=m.credits!=null?{hasCredits:true,balance:m.credits}:undefined;
 // The server has already checked the account and removed expired credits.
 const limits={accountId:'current',rateLimits:{primary:windows[0],secondary:windows[1],credits},
   rateLimitResetCredits:{availableCount:m.resets,credits:m.expires?[{id:'next',status:'available',resetType:'codexRateLimits',expiresAt:m.expires}]:[]}};
 const tracked=m.rows.find(r=>r.since);
 const baseline=tracked&&{account:'current',label:tracked.label,reset:tracked.reset*1000,at:tracked.since*1000,percent:tracked.used-tracked.today};
 const activity={summary:{lifetimeTokens:m.lifetime,peakDailyTokens:m.peak},
   dailyUsageBuckets:m.days&&Object.keys(m.days).length?Object.entries(m.days).map(([startDate,tokens])=>({startDate,tokens})):undefined};
 const report=usageMarkup(WC.detailsHtml({limits,activity,period,checked:m.checked*1000,baseline,autoReset:data.auto}));
 const picker=report.querySelector('#usage-period');
 if(picker){
   picker.id='period';picker.setAttribute('aria-label','Activity period');
   picker.onchange=()=>{
     const next=codexReport(m,picker.value);
     report.replaceWith(next);next.querySelector('.dropdown')?.focus({preventScroll:true});
   };
   dropdown(picker);
 }
 return report;
}
function details(provider,m){
 const block=el('section');
 if(m.account)block.append(el('p','clip',m.account));
 if(!m.checked)block.append(el('p','',m.busy?'Checking account usage…':'Usage unavailable. Check sign-in and refresh.'));
 else if(provider==='Codex')block.append(codexReport(m,'recent'));
 else{
   block.append(usageMarkup(WC.meters(m.rows.map(row=>({...row,reset:row.reset*1000})))));
   block.append(el('p','','Checked '+date(m.checked)));
 }
 const chats=data.rows.filter(r=>r.provider===provider&&!archived(r)&&(!folder||same(r.cwd,folder)));
 const totals=chats.filter(r=>r.tokens);
 if(totals.length){
   block.append(el('h3','',folder?base(folder):'Visible workspaces'),
     fact('Recorded tokens',WC.compactTokens.format(totals.reduce((s,r)=>s+r.tokens,0))),
     el('small','',totals.length+' of '+chats.length+' non-archived chats with token data'));
 }
 info(provider+' usage',block);
}
function renderMeters(){
 $('meters').replaceChildren();
 for(const [provider,m] of Object.entries(data.meters).sort(([a],[b])=>Number(b.toLowerCase()===data.first)-Number(a.toLowerCase()===data.first))){
   const card=el('article','card'),head=el('div','cardHead');
   const more=button(provider+' usage details',()=>details(provider,m),'link');
   more.dataset.focus='meter:'+provider;
   more.textContent='View details';
   head.append(logo(provider),provider+' usage',more);card.append(head);
   if(!m.rows.length)card.append(el('p','',m.busy?'Checking subscription usage…':'Usage unavailable. Check sign-in and refresh.'));
   for(const row of m.rows){
     const line=el('div','meter'+(row.amount?' credit':'')),bar=el('progress',row.used>=90?'high':'');bar.max=100;bar.value=row.used;
     bar.setAttribute('aria-label',provider+' '+row.label+' usage');
     const time=el('time','',row.reset?countdown(row.reset):'');time.title=row.reset?'Resets '+date(row.reset):'';
     line.append(el('span','',row.label),bar,el('strong','',row.amount||num(row.used)+'%'),time);card.append(line);
   }
   if(m.expires&&m.expires-Date.now()/1000<86400)card.append(el('small','warning','Reset credit expires '+countdown(m.expires)+(data.auto?' (auto)':'')));
   const footer=el('div','checked');
   const last=m.busy?'Checking…':m.checked?((m.failed||Date.now()/1000-m.checked>180)?'Last known · '+date(m.checked):'Checked '+clock(m.checked)):'No reading';
   footer.append(el('small','clip',m.account||''),el('small','',last));card.append(footer);
   $('meters').append(card);
 }
}
function chatUsage(r){
 const usage=r.samples?.length?WC.summarize(r.samples):undefined;
 return WC.chatHover({usage},data.currency,data.rates);
}
let pendingUsage='';
function showChatUsage(r,hover=chatUsage(r)){
 const block=el('section','chatUsage');
 const summary=[statusLabel(r),r.open?'Open':r.disconnected?'Disconnected':'Closed'];
 block.append(el('strong','',r.title),el('p','',[...new Set(summary)].join(' · ')));
 if(hover.html){
   block.append(usageMarkup(hover.html));
   if(hover.price)block.append(el('p','','Estimated API cost. Subscription charges are separate.'));
 }else{
   block.append(fact('Total tokens',num(r.tokens)),el('p','',r.calculating?'Reading the local token breakdown…':
     'No matching model breakdown was recorded for this total.'));
 }
 block.append(el('div','chat-footer',r.cwd),el('small','','Last activity · '+date(r.updated)));
 pendingUsage=r.calculating?r.key:'';
 info(r.provider+' chat usage',block);
}
$('info').addEventListener('close',()=>{pendingUsage=''});
function usageButton(r){
 if(!r.tokens)return el('span','muted','—');
 const hover=chatUsage(r);
 const b=button('Usage for '+r.title,()=>showChatUsage(r,hover),'tokens');
 b.append(WC.compactTokens.format(r.tokens));
 if(hover.price)b.append(el('small','',hover.price));
 else if(r.calculating&&WC.conversion(data.currency,data.rates?.quotes))b.append(el('small','','Calculating…'));
 b.title=num(r.tokens)+' tokens · '+(hover.text||'View usage');return b;
}
const workspaceKey=s=>data?.caseSensitive?s:s.toLowerCase();
const same=(a,b)=>workspaceKey(a)===workspaceKey(b);
const kinds={test:'Workspace Chats tests',codex:'Dated Codex folders',scratch:'Claude scratch workspaces',temporary:'Temporary folders',local:'Other workspaces'};
function source(w){
 return [w.source,...w.clients.map(c=>c==='codex_vscode'?'VS Code':c),...Object.keys(w.providers)].join(' · ');
}
const maximizeNew=$('maximizeNew');
maximizeNew.onchange=async()=>{
 if(saving){maximizeNew.checked=data.maximizeNew!==false;return}
 saving=true;generation++;maximizeNew.disabled=true;$('manageError').textContent='';
 try{
   const result=await api('window',{maximize:maximizeNew.checked?'on':'off'});
   data.maximizeNew=result.maximizeNew;
 }catch(e){
   if($('manager').open)$('manageError').textContent=e.message;else toast(e.message,true);
 }finally{
   maximizeNew.checked=data.maximizeNew!==false;
   maximizeNew.disabled=false;saving=false;
 }
};
let previewRevision=0;
const previewChanges=new Map();
function resetPreview(){
 previewRevision++;
 if(previewChanges.size){previewChanges.clear();manageList()}
 $('saveRules').disabled=true;
 $('ruleResult').textContent='';
}
$('patterns').oninput=resetPreview;
$('previewRules').onclick=async()=>{
 resetPreview();
 const revision=previewRevision;
 try{
   const result=await api('visibility',{action:'preview',patterns:$('patterns').value});
   if(revision!==previewRevision)return;
   const before=new Map(data.workspaces.map(w=>[workspaceKey(w.path),w.hidden]));
   const changed=result.workspaces.filter(w=>before.get(workspaceKey(w.path))!==w.hidden);
   const count=changed.reduce((n,w)=>n+w.count+w.archived,0);
   for(const w of changed)previewChanges.set(workspaceKey(w.path),w.hidden?'Will hide':'Will show');
   manageList();
   const hide=changed.filter(w=>w.hidden).length;
   $('ruleResult').textContent='Hide '+hide+' · Show '+(changed.length-hide)+' · '+count+' chats affected';
   $('saveRules').disabled=false;
 }catch(e){if(revision===previewRevision)$('ruleResult').textContent=e.message}
};
$('saveRules').onclick=()=>visibility('patterns',{patterns:$('patterns').value});
async function visibility(action,scope){
 if(saving)return;
 saving=true;generation++;$('manageError').textContent='';
 try{
   data=await api('visibility',{action,...scope});
   resetPreview();
   if(action==='patterns')$('ruleResult').textContent='Patterns saved';
   if(folder&&!data.rows.some(r=>same(r.cwd,folder)))folder='';
   render();
   if($('manager').open)manageList();
   else if(action==='hide'){
     toast('Workspace hidden');
     const undo=button('Undo',()=>{ $('toast').hidden=true;visibility('show',scope) },'undo');
     undo.textContent='Undo';$('toast').append(undo);
   }
 }catch(e){
   if($('manager').open)$('manageError').textContent=e.message;else toast(e.message,true);
 }finally{saving=false}
}
function manageEntry(w,ordered){
 const row=el('div','entry'),desc=el('div','description');
 const providers=Object.entries(w.providers).map(([p,n])=>p+' '+n);
 const clients=w.clients.map(c=>c==='codex_vscode'?'VS Code':c);
 if(ordered){
   if(workspaceSort==='custom')reorderable(row,w.path);
   desc.append(el('strong','',base(w.path)));
 }
 if(!ordered||w.path!=='No folder')desc.append(el('div','',w.path));
 const change=previewChanges.get(workspaceKey(w.path));
 desc.append(el('small',change?'ruleChange':'',[change||(w.hidden?'Hidden':'Visible'),...clients,...providers].join(' · ')));
 const toggle=button((w.hidden?'Show ':'Hide ')+w.path,()=>visibility(w.hidden?'show':'hide',{path:w.path}));
 toggle.textContent=w.hidden?'Show':'Hide';
 row.append(desc,toggle);
 return row;
}
function manageList(){
 endDrag(false);
 const list=$('manageList'),scroll=list.scrollTop;
 list.replaceChildren();
 const q=$('lookup').value.trim().toLowerCase(),filter=$('visibilityFilter').value;
 const matches=data.workspaces.filter(w=>(filter==='all'||w.hidden===(filter==='hidden'))&&
   (w.path+' '+source(w)).toLowerCase().includes(q));
 const bySource=$('manager').classList.contains('bySource');
 $('manageHint').textContent=bySource
   ?'Hiding affects dashboard views only. Group changes apply to all matching folders, including future ones.'
   :workspaceSort==='custom'
     ?'Drag a handle or press Alt + ↑ / ↓ on a handle to reorder workspaces.'
     :'Choose Custom order to rearrange workspaces. Your saved order is preserved while sorting alphabetically.';
 if(!bySource){
   const compare=workspaceCompare();
   matches.sort((a,b)=>compare(workspaceKey(a.path),workspaceKey(b.path)));
   for(const w of matches)list.append(manageEntry(w,true));
 }else for(const [kind,name] of Object.entries(kinds)){
   const all=data.workspaces.filter(w=>w.kind===kind);
   const hidden=all.filter(w=>w.hidden).length;
   const entries=matches.filter(w=>w.kind===kind);
   const grouped=data.hiddenGroups.includes(kind);
   if(!entries.length&&!(grouped&&!all.length&&!q&&filter!=='visible'))continue;
   const head=el('div','group');
   head.append(el('strong','',name),el('small','',hidden+' of '+all.length+' hidden'));
   if(kind!=='local'){
     const toggle=button((grouped?'Show ':'Hide ')+name,()=>visibility(grouped?'show':'hide',{group:kind}),'link');
     toggle.textContent=grouped?'Show group':'Hide group';head.append(toggle);
   }
   list.append(head);
   for(const w of entries)list.append(manageEntry(w,false));
 }
 if(!list.childElementCount)list.append(el('p','','No matching workspaces.'));
 list.scrollTop=scroll;
}
function manageView(bySource){
 $('manager').classList.toggle('bySource',bySource);
 $('orderedView').setAttribute('aria-pressed',String(!bySource));
 $('sourceView').setAttribute('aria-pressed',String(bySource));
 manageList();
 $('manageList').scrollTop=0;
}
// Reuse the sidebar controls so selections survive resizing or rotating the display.
const topLayout=matchMedia('(orientation: portrait), (max-width: 1150px)');
const picker=$('workspacePicker'),workspaceFilter=$('workspaceFilter');
workspaceFilter.prepend(icon('folder',16));
workspaceFilter.append(icon('more',16));
function closePicker(restoreFocus=false){
 if(workspaceFilter.getAttribute('aria-expanded')!=='true')return;
 workspaceFilter.setAttribute('aria-expanded','false');
 if(restoreFocus)workspaceFilter.focus({preventScroll:true});
}
function layoutFilters(){
 closePicker();
 const brand=document.querySelector('.brand');
 if(topLayout.matches){
   $('heading').before(brand,$('connection'));
   document.querySelector('.bar').before($('filters'));
 }else{
   document.querySelector('aside').append(brand,$('filters'),$('connection'));
 }
}
layoutFilters();
topLayout.addEventListener('change',layoutFilters);
workspaceFilter.onclick=()=>{
 if(workspaceFilter.getAttribute('aria-expanded')==='true')return closePicker();
 if($('find').value){$('find').value='';render()}
 workspaceFilter.setAttribute('aria-expanded','true');
 $('workspaces').scrollTop=0;
 $('find').focus();
};
for(const event of ['pointerdown','focusin'])document.addEventListener(event,e=>{
 if(!picker.contains(e.target))closePicker();
});
picker.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!drag)closePicker(true);
});
function selectWorkspace(cwd){
 folder=cwd;
 if(topLayout.matches){$('find').value='';closePicker(true)}
 render();
}
$('allWorkspaces').onclick=()=>selectWorkspace('');
$('manage').onclick=()=>{
 closePicker(true);
 $('lookup').value='';$('manageError').textContent='';
 $('rules').open=false;
 $('patterns').value=data.patterns||'';
 resetPreview();
 manageView(false);
 $('manager').showModal();
};
$('orderedView').onclick=()=>manageView(false);
$('sourceView').onclick=()=>manageView(true);
$('lookup').oninput=manageList;
try{
 const saved=localStorage.getItem('manageVisibility');
 if(['visible','all','hidden'].includes(saved))$('visibilityFilter').value=saved;
}catch{}
$('visibilityFilter').onchange=()=>{
 try{localStorage.setItem('manageVisibility',$('visibilityFilter').value)}catch{}
 manageList();
 $('manageList').scrollTop=0;
};
function workspaceName(cwd){
 const name=base(cwd),node=el('span','clip',name);
 const duplicates=data.workspaces.filter(w=>!w.hidden&&same(base(w.path),name));
 if(duplicates.length>1){
   const parent=cwd.split(/[\\/]/).at(-2)||'';
   node.append(el('small','clip',parent.replace(/^workspace-chats-live-(.{6}).*/,'Test $1')));
 }
 node.title=cwd;return node;
}

const statusOrder=['Needs input','Approval','Failed','Working','Unread','Open','Unconfirmed','Stopped','Disconnected','Closed','Archived'];
function statusLabel(r){
 if(archived(r))return 'Archived';
 if(r.status==='Failed')return 'Failed';
 if(r.mark==='unread')return 'Unread';
 if(['Failed','Stopped','Approval','Unconfirmed'].includes(r.status))return r.status;
 return markNames[r.mark.replace('Elsewhere','')];
}
function rank(r){return statusOrder.indexOf(statusLabel(r))}
const workspaceSorts={az:'A–Z',za:'Z–A',custom:'Custom order'};
let workspaceSort='az',workspaceOrder=[];
try{
 const saved=JSON.parse(localStorage.getItem('workspaceOrder')||'{}');
 if(Object.hasOwn(workspaceSorts,saved.sort))workspaceSort=saved.sort;
 if(Array.isArray(saved.paths))workspaceOrder=[...new Set(saved.paths.filter(p=>typeof p==='string'))];
}catch{}
function saveWorkspaceOrder(){
 try{localStorage.setItem('workspaceOrder',JSON.stringify({sort:workspaceSort,paths:workspaceOrder}))}
 catch{toast('The order changed for this tab only. Browser storage is unavailable.',true)}
}
function workspaceCompare(){
 const positions=new Map(workspaceOrder.map((path,i)=>[path,i]));
 const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
 return (a,b)=>{
   if(workspaceSort==='custom'){
     const diff=(positions.get(a)??positions.size)-(positions.get(b)??positions.size);
     if(diff)return diff;
   }
   const diff=collator.compare(base(a),base(b))||collator.compare(a,b)||a.localeCompare(b);
   return workspaceSort==='za'?-diff:diff;
 };
}
function moveWorkspace(source,target,after,keyboard=false){
 if(workspaceSort!=='custom')return;
 const host=$('manageList');
 const visible=[...host.querySelectorAll('[data-workspace]')].map(n=>n.dataset.workspace);
 const key=source.dataset.workspace,to=target.dataset.workspace;
 const next=visible.filter(k=>k!==key);
 next.splice(next.indexOf(to)+Number(after),0,key);
 if(visible.every((k,i)=>k===next[i]))return;
 // Replace only the displayed slots. A filter or a hidden folder must not lose its place.
 const all=new Set(data.workspaces.map(w=>workspaceKey(w.path)));
 const order=[...all].sort(workspaceCompare());
 const included=new Set(visible);
 let i=0;
 workspaceOrder=order.map(k=>included.has(k)?next[i++]:k);
 saveWorkspaceOrder();
 render();manageList();
 const moved=[...host.querySelectorAll('[data-workspace]')].find(n=>n.dataset.workspace===key);
 if(moved){
   if(keyboard)moved.focus({preventScroll:true});
   moved.scrollIntoView({block:'nearest',inline:'nearest'});
 }
}
function reorderable(row,path){
 const node=el('span','grip');
 node.tabIndex=0;
 node.dataset.workspace=workspaceKey(path);
 node.setAttribute('role','group');
 node.setAttribute('aria-label','Move '+path);
 node.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
 node.title='Drag to reorder or press Alt + ↑ / ↓';
 row.append(node);
 node.onkeydown=e=>{
   if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;
   e.preventDefault();
   const down=e.key==='ArrowDown';
   const entries=[...$('manageList').querySelectorAll('[data-workspace]')];
   const target=entries[entries.indexOf(node)+(down?1:-1)];
   if(target)moveWorkspace(node,target,down,true);
 };
}
let drag=null;
function dragFrame(){
 const {source,host,x,y,ghost}=drag;
 const rect=host.getBoundingClientRect();
 const speed=y<rect.top+35?-10:y>rect.bottom-35?10:0;
 if(speed)host.scrollBy(0,speed);
 ghost.style.left=Math.max(6,Math.min(innerWidth-ghost.offsetWidth-6,x+12))+'px';
 ghost.style.top=Math.max(6,Math.min(innerHeight-ghost.offsetHeight-6,y+12))+'px';
 const block=document.elementFromPoint(x,y)?.closest('#manageList .entry');
 const target=block?.querySelector('[data-workspace]');
 drag.block?.removeAttribute('data-drop');
 drag.target=null;
 if(target&&target!==source){
   const box=block.getBoundingClientRect();
   const fraction=(y-box.top)/box.height;
   const down=!!(source.compareDocumentPosition(target)&Node.DOCUMENT_POSITION_FOLLOWING);
   const after=fraction>(down ? .4 : .6);
   block.dataset.drop=after?'after':'before';
   Object.assign(drag,{target,block,after});
 }
 drag.frame=requestAnimationFrame(dragFrame);
}
function endDrag(commit){
 if(!drag)return;
 const {source,ghost,frame,block,target,after,pointer}=drag;
 drag=null;
 if(!ghost)return;
 cancelAnimationFrame(frame);ghost.remove();block?.removeAttribute('data-drop');
 source.classList.remove('moving');
 document.body.classList.remove('reordering');
 if(source.hasPointerCapture(pointer))source.releasePointerCapture(pointer);
 if(commit&&target)moveWorkspace(source,target,after);
}
$('manageList').addEventListener('pointerdown',e=>{
 const source=e.target.closest('[data-workspace]');
 if(!source||!e.isPrimary||e.button!==0||drag)return;
 drag={source,host:$('manageList'),pointer:e.pointerId,x:e.clientX,y:e.clientY};
});
document.addEventListener('pointermove',e=>{
 if(!drag||drag.pointer!==e.pointerId)return;
 if(!drag.ghost){
   if(Math.hypot(drag.x-e.clientX,drag.y-e.clientY)<5)return;
   drag.source.setPointerCapture(e.pointerId);
   drag.source.classList.add('moving');
   document.body.classList.add('reordering');
   drag.ghost=el('div','workspaceGhost');
   drag.ghost.append(icon('folder',16),el('span','clip',drag.source.closest('.entry').querySelector('strong').textContent));
   $('manager').append(drag.ghost);
 }
 drag.x=e.clientX;drag.y=e.clientY;
 cancelAnimationFrame(drag.frame);dragFrame();
});
document.addEventListener('pointerup',e=>{if(drag?.pointer===e.pointerId)endDrag(true)});
document.addEventListener('pointercancel',()=>endDrag(false));
$('manager').addEventListener('keydown',e=>{if(e.key==='Escape'&&drag){e.preventDefault();endDrag(false)}});
$('manager').addEventListener('close',()=>endDrag(false));
window.addEventListener('blur',()=>endDrag(false));

const collapsed=new Set();
function sections(rows,mode,sort){
 const groups=new Map();
 for(const r of rows){
   let key='',name='';
   if(mode==='status')key=name=statusLabel(r);
   if(mode==='workspace'){key=workspaceKey(r.cwd);name=base(r.cwd)}
   if(mode==='group'){key=r.group?.id||'';name=r.group?.label||'Ungrouped'}
   if(!groups.has(key))groups.set(key,{key,name,items:[]});
   groups.get(key).items.push(r);
 }
 const result=[...groups.values()];
 for(const section of result){
   section.items.sort((a,b)=>{
     if(sort==='priority'){
       const delta=rank(a)-rank(b);
       if(delta)return delta;
     }
     return sort==='name'?a.title.localeCompare(b.title):b.updated-a.updated;
   });
 }
 if(mode==='status')result.sort((a,b)=>statusOrder.indexOf(a.name)-statusOrder.indexOf(b.name));
 if(mode==='workspace'){
   const compare=workspaceCompare();
   result.sort((a,b)=>compare(a.key,b.key));
 }
 if(mode==='group'){
   result.sort((a,b)=>{
     if(!a.key||!b.key)return Number(!a.key)-Number(!b.key);
     if(sort==='priority'){
       const delta=rank(a.items[0])-rank(b.items[0]);
       if(delta)return delta;
     }
     return a.name.localeCompare(b.name,undefined,{numeric:true});
   });
 }
 return result;
}
function sectionHeader(section,mode,duplicate){
 const {key,name,items}=section;
 const id=mode+'|'+key,body=el('div','sectionRows');
 const toggle=button(name+' · '+items.length,()=>{
   if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);
   sync();
 },'sectionHead');
 function sync(){
   body.hidden=collapsed.has(id);
   toggle.setAttribute('aria-expanded',String(!body.hidden));
 }
 sync();
 toggle.append(icon('more',14));
 if(mode==='workspace')toggle.append(icon('folder',16));
 if(mode==='status')toggle.append(marker(name==='Failed'?'failed':items[0].mark.replace('Elsewhere','')));
 toggle.append(el('strong','clip',name),el('span','count',items.length));
 if(mode==='workspace'||duplicate){
   const paths=[...new Set(items.map(r=>r.cwd))].join(' · ');
   toggle.title=paths;
   toggle.append(el('small','clip',paths));
 }
 const requests=items.filter(needs).length;
 if(requests)toggle.append(el('span','pendingCount','Needs you · '+requests));
 toggle.dataset.focus='section:'+id;
 const block=el('section','chatSection');
 block.append(toggle,body);return {block,body};
}
function chatLine(r,mode){
 const line=el('div','row line'),first=button('Open '+r.title+' in '+r.provider,()=>launch(r),'first'),txt=el('span','txt');
 first.title=r.provider+' · '+r.title+' · '+r.cwd;first.disabled=archived(r);
 const title=el('strong','clip',r.title);
 if(data.emoji&&data.emojiRules!==''){
   const rules=typeof data.emojiRules==='string'?data.emojiRules:undefined;
   const emoji=WC.dashboardEmoji(r.title,r.topic||'',rules);
   if(emoji)title.dataset.emoji=emoji;
 }
 const groupName=r.group?.label||'';
 const meta=[mode!=='workspace'&&base(r.cwd),mode!=='group'&&groupName].filter(Boolean);
 txt.append(title);
 if(meta.length){
   const narrow=el('span','narrow clip',meta.join(' · '));
   narrow.title=meta.join(' · ');txt.append(narrow);
 }
 const messages=r.preview||[];
 for(const message of messages){
   const preview=el('small','preview clip'+(messages.length===1?' single':''));
   if(message.role==='user')preview.append(el('span','speaker','You · '));
   preview.append(message.text);
   preview.title=(message.role==='user'?'You':r.provider)+' · '+message.text;
   txt.append(preview);
 }
 if(r.overlap){
   const warn=el('small','attention clip','Also editing '+r.overlap.file+' · '+r.overlap.title);
   warn.title='Possible overlap from reported edits · '+warn.textContent;
   txt.append(warn);
 }
 if(r.limited)txt.append(el('small','attention clip',limitText(r)));
 const img=logo(r.provider);img.title=r.provider;
 img.onerror=()=>img.replaceWith(el('span','fallback',r.provider));
 first.append(img,txt);
 const workspace=workspaceName(r.cwd);
 workspace.classList.add('workspaceCell');
 const group=el('span','groupCell clip',groupName||'—');
 group.title=groupName||'Ungrouped';
 const label=statusLabel(r);
 const badge=el('span','state');
 first.dataset.focus='chat:'+r.key;
 first.setAttribute('aria-description',[label,r.cwd,groupName].filter(Boolean).join(' · '));
 if(r.status==='Failed')badge.classList.add('attention');
 badge.append(marker(r.status==='Failed'?'failed':r.mark),el('span','',label));badge.title=markNames[r.mark]+' · '+r.status;
 const updated=el('time','updatedCell',age(r.updated));updated.title=new Date(r.updated*1000).toLocaleString();
 if(archived(r))first.title='Restore in '+r.provider+' before opening';
 const usage=usageButton(r);usage.classList.add('usageCell');
 usage.dataset.focus='usage:'+r.key;
 line.append(first,workspace,group,badge,usage,updated);
 if(canClear(r)){
   const cleared=isCleared(r);
   const action=button((cleared?'Restore ':'Clear until updated ')+r.title,()=>toggleClear(r),'clearChat');
   action.title=cleared?'Restore to list':'Clear until updated (E)';
   action.dataset.focus='clear:'+r.key;
   action.append(icon(cleared?'refresh':'check',15));
   line.append(action);
 }
 line.onclick=e=>{if(!archived(r)&&!e.target.closest('button'))launch(r)};
 return line;
}
// Track each group's history independently, even when two groups share a name.
const expandedHistory=new Set();
let historyScope;
function olderSection(rows,mode,key){
 const block=el('section','olderChats'),body=el('div','olderRows');
 const name=$('search').value.trim()?'Older matches · 7+ days':'Older than 7 days';
 const toggle=button(name+' · '+rows.length,()=>{
   if(expandedHistory.has(key))expandedHistory.delete(key);
   else expandedHistory.add(key);
   sync();
 },'sectionHead');
 toggle.dataset.focus='older:'+mode+':'+key;
 toggle.append(icon('more',14),icon('history',16),el('strong','clip',name),el('span','count',rows.length));
 const pending=rows.filter(needs).length;
 if(pending){
   toggle.append(el('span','pendingCount','Needs you · '+pending));
   toggle.setAttribute('aria-label',name+' · '+rows.length+' · Needs you · '+pending);
 }
 function sync(){
   body.hidden=!expandedHistory.has(key);
   toggle.setAttribute('aria-expanded',String(!body.hidden));
   // Avoid constructing chat previews and usage controls until history is opened.
   if(!body.hidden&&!body.childElementCount){
     for(const row of rows)body.append(chatLine(row,mode));
   }
 }
 sync();
 block.append(toggle,body);
 return block;
}
function renderRows(rows){
 const mode=$('grouping').value;
 document.querySelector('.list').dataset.grouping=mode;
 const frag=document.createDocumentFragment();
 const scope=JSON.stringify([mode,view,folder,quick,$('provider').value,!!$('search').value.trim()]);
 if(historyScope!==scope){
   expandedHistory.clear();
   historyScope=scope;
 }
 const cutoff=Date.now()/1000-7*86400;
 const groups=sections(rows,mode,$('sort').value);
 const counts=new Map();
 for(const g of groups)counts.set(g.name,(counts.get(g.name)||0)+1);
 const activeKeys=new Set();
 for(const group of groups){
   let container=frag;
   if(mode){
     const {block,body}=sectionHeader(group,mode,counts.get(group.name)>1);
     frag.append(block);container=body;
   }
   const older=[];
   for(const row of group.items){
     if(row.updated<cutoff)older.push(row);
     else container.append(chatLine(row,mode));
   }
   if(older.length){
     activeKeys.add(group.key);
     container.append(olderSection(older,mode,group.key));
   }
 }
 for(const key of expandedHistory)if(!activeKeys.has(key))expandedHistory.delete(key);
 if(!rows.length)frag.append(el('div','empty',view==='Needs you'?'No pending requests in this view.':'No matching sessions.'));
 $('rows').replaceChildren(frag);
}

function preference(key,fallback){
 try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}
}
function remember(key,value){
 try{localStorage.setItem(key,JSON.stringify(value))}catch{}
}
const clearedChats=new Map(Object.entries(preference('clearedChats',{})));
// Group short returns and reloads into the same visit. Background polling
// never moves the baseline or marks a conversation read.
const absence=15*60000;
let baseline=null,quick='',lastNext='',nextRows=[],lastVisible=0;
const revision=r=>[r.updated,needs(r)?r.status:''].join('/');
const canClear=r=>!archived(r)&&!needs(r)&&!['Working','Unconfirmed'].includes(r.status)&&!r.limited;
const isCleared=r=>canClear(r)&&clearedChats.get(r.key)===revision(r);

function toggleClear(r){
 if(!canClear(r))return;
 const restore=isCleared(r);
 if(restore)clearedChats.delete(r.key);else clearedChats.set(r.key,revision(r));
 remember('clearedChats',Object.fromEntries(clearedChats));
 render();
 toast(restore?'Chat restored':'Cleared until updated');
 const undo=button('Undo',()=>{
   if(restore)clearedChats.set(r.key,revision(r));else clearedChats.delete(r.key);
   remember('clearedChats',Object.fromEntries(clearedChats));
   $('toast').hidden=true;render();
 },'undo');
 undo.textContent='Undo';$('toast').append(undo);
}
function limitText(r){
 const rows=data.meters[r.provider]?.rows||[];
 const end=Math.max(0,...rows.filter(x=>x.used>=100&&x.reset).map(x=>x.reset));
 const id='limit:'+r.key;
 if(end>r.updated)remember(id,{end,updated:r.updated});
 const previous=preference(id,null);
 if(end>Date.now()/1000)return 'Stopped by limit · Resets '+countdown(end);
 if(previous?.updated===r.updated&&previous.end<=Date.now()/1000&&rows.length&&data.meters[r.provider].checked>=previous.end)
   return 'Quota reset · Open to resume';
 return 'Stopped by limit · Check usage before resuming';
}
function trackVisit(rows){
 const current=Object.fromEntries(rows.map(r=>[r.key,revision(r)]));
 const now=Date.now();
 if(!baseline||(!document.hidden&&now-lastVisible>=absence)){
   const previous=preference('lastVisit',null);
   baseline=previous&&(now-previous.at<absence?previous.baseline:previous.current)||current;
 }
 if(!document.hidden){
   lastVisible=now;
   remember('lastVisit',{at:now,current,baseline});
 }
}
function refreshClearedChats(rows){
 let changed=false;
 for(const r of rows)if(clearedChats.has(r.key)&&!isCleared(r)){
   clearedChats.delete(r.key);changed=true;
 }
 if(changed)remember('clearedChats',Object.fromEntries(clearedChats));
}
const modes={
 limits:{title:'Limit stops',match:r=>r.limited},
 cleared:{title:'Cleared',match:isCleared}
};
if($('since')){
 modes.since={title:'Since last visit',match:r=>baseline[r.key]!==revision(r)&&!isCleared(r)};
 $('since').title='Activity since your last visit. A new visit starts after 15 minutes away.';
}
for(const key of Object.keys(modes))$(key).onclick=()=>{
 quick=quick===key?'':key;render();
};
$('nextChat').onclick=()=>{
 if(!nextRows.length||pending)return;
 const r=nextRows[(nextRows.findIndex(r=>r.key===lastNext)+1)%nextRows.length];
 lastNext=r.key;
 void launch(r);
};
document.addEventListener('keydown',e=>{
 if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.repeat||openMenu||
    e.target.matches('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]'))return;
 if(e.key.toLowerCase()==='n')$('nextChat').click();
 if(e.key.toLowerCase()==='e')e.target.closest('.row')?.querySelector('.clearChat')?.click();
});
function render(){
 if(!data)return;
 const focused=document.activeElement;
 const key=focused?.dataset.focus;
 const index=key?[...document.querySelectorAll('.row')].indexOf(focused.closest('.row')):-1;
 renderDashboard();
 if(key&&!focused.isConnected){
   const exact=[...document.querySelectorAll('[data-focus]')].find(n=>n.dataset.focus===key&&n.getClientRects().length);
   const choices=[...document.querySelectorAll('.row .first:enabled')].filter(n=>n.getClientRects().length);
   const next=exact||(index>=0&&choices[Math.min(index,choices.length-1)])||$('search');
   next.focus({preventScroll:true});
 }
}
function renderDashboard(){
 endDrag(false);
 renderMeters();
 if(pendingUsage&&$('info').open){
   const chat=data.rows.find(r=>r.key===pendingUsage);
   if(!chat)$('info').close();
   else if(!chat.calculating)showChatUsage(chat);
 }
 if($('since'))trackVisit(data.rows);
 refreshClearedChats(data.rows);
 const totalPending=data.rows.filter(needs).length;
 document.title=(!$('offline').hidden?'Offline · ':totalPending?'('+totalPending+') ':'')+'Workspace Chat Orchestrator';
 const live=$('offline').hidden?data.connected:0;
 $('manage').title=data.workspaces.filter(w=>w.hidden).length+' hidden workspaces';
 const dot=el('i','dot'+(live?' on':''));
 $('connection').replaceChildren(dot,live?live+' connected window'+(live===1?'':'s'):'No connected windows');
 maximizeNew.checked=data.maximizeNew!==false;
 maximizeNew.disabled=false;
 const alerts=[...data.warnings];
 const missing=[...new Set(data.rows.filter(r=>r.disconnected&&(!folder||same(folder,r.cwd))).map(r=>base(r.cwd)))];
 if(missing.length)alerts.push('Bridge disconnected in '+missing.join(', ')+'. Check Enable Local Bridge and run Developer: Reload Window in the affected VS Code window.');

 $('notice').textContent=alerts.join(' ');$('notice').hidden=!alerts.length;
 $('heading').textContent=view;
 $('workspaceLabel').textContent=folder?base(folder):'All workspaces';
 workspaceFilter.title=folder||'Filter by workspace';
 $('allWorkspaces').classList.toggle('selected',!folder);
 const q=$('search').value.toLowerCase().trim(),provider=$('provider').value;
 const matches=data.rows.filter(r=>(!provider||provider===r.provider)&&(!q||[r.title,r.cwd,r.id,r.group?.label||'',...(r.preview||[]).map(m=>m.text)].some(v=>v.toLowerCase().includes(q))));
 const pool=matches.filter(r=>!folder||same(folder,r.cwd)).filter(views[view]);
 for(const [key,mode] of Object.entries(modes)){
   const count=pool.filter(mode.match).length;
   if(quick===key&&key!=='since'&&!count)quick='';
   $(key).hidden=key!=='since'&&!count;
   $(key).textContent=mode.title+' · '+count;
   $(key).setAttribute('aria-pressed',String(quick===key));
 }
 const filtered=matches.filter(r=>quick?modes[quick].match(r):!isCleared(r));
 const scoped=filtered.filter(r=>!folder||same(folder,r.cwd));
 $('views').replaceChildren();
 for(const [name,filter] of Object.entries(views)){
   const b=button(name,()=>{view=name;render()},name===view?'selected':'');
   b.dataset.focus='view:'+name;
   b.setAttribute('aria-pressed',String(name===view));
   if(name==='Needs you'){
     b.classList.toggle('attention',scoped.some(needs));
     b.title=totalPending+' across visible workspaces';
   }
   b.append(icon(name),name,el('b','',scoped.filter(filter).length));$('views').append(b);
 }
 $('scope').replaceChildren();
 if(folder){const clear=button('Clear workspace',()=>{folder='';render()});clear.textContent='Clear ×';$('scope').append(folder,clear)}
 const folders=new Map(),find=$('find').value.toLowerCase();
 for(const r of filtered.filter(views[view])){
   const k=workspaceKey(r.cwd);
   if(!folders.has(k))folders.set(k,{cwd:r.cwd,count:0});
   folders.get(k).count++;
 }
 const list=$('workspaces'),scroll=list.scrollTop,left=list.scrollLeft;list.replaceChildren();
 const byWorkspace=$('grouping').value==='workspace';
 const keys=[...folders.keys()];
 if(byWorkspace)keys.sort(workspaceCompare());
 for(const key of keys){
   const {cwd,count}=folders.get(key);
   if(!cwd.toLowerCase().includes(find))continue;
   const w=data.workspaces.find(w=>same(w.path,cwd));
   const item=el('div','folderItem');
   const b=button(cwd,()=>selectWorkspace(same(folder,cwd)?'':cwd),same(cwd,folder)?'selected':'');
   b.dataset.focus='workspace:'+key;
   b.title=cwd+(w?'\n'+source(w):'');b.append(icon('folder',16),workspaceName(cwd),el('b','',count));
   const hide=button('Hide '+cwd,()=>visibility('hide',{path:cwd}),'hide');
   hide.title='Hide workspace';hide.append(icon('hide',16));item.append(b,hide);list.append(item);
 }
 list.scrollTop=scroll;list.scrollLeft=left;
 const rows=scoped.filter(views[view]);
 nextRows=rows.filter(needs).sort((a,b)=>Number(a.status==='Failed')-Number(b.status==='Failed')||a.updated-b.updated||a.key.localeCompare(b.key));
 $('nextChat').hidden=!nextRows.length;
 $('triage').hidden=![...$('triage').children].some(button=>!button.hidden);
 renderRows(rows);
 $('summary').textContent=rows.length+' sessions · '+(folder?1:folders.size)+' workspaces'+(view==='Archived'?' · Restore in the provider before opening.':' · Select a chat to open it in VS Code.');
}
async function launch(r){
 if(pending){toast('Another chat is still opening. Please wait.');return false}
 if(!$('offline').hidden){toast('Reconnect before opening a chat.',true);return false}
 pending=true;toast((r.window?'Focusing chat · ':'Opening workspace · ')+base(r.cwd)+'…',false,0);
 try{const result=await api('open',{key:r.key});toast(result.focused===false?'Chat selected. Switch to VS Code to see it.':'Opened in VS Code');update();return true}
 catch(e){toast(e.message,true,9500)}
 finally{pending=false}
}
$('glass').append(icon('search'));$('refresh').append(icon('refresh',18));$('refresh').onclick=()=>update(true);
$('workspaceSort').replaceChildren(...Object.entries(workspaceSorts).map(([key,label])=>new Option(label,key)));
$('workspaceSort').value=workspaceSort;
$('workspaceSort').onchange=()=>{
 workspaceSort=$('workspaceSort').value;
 saveWorkspaceOrder();
 render();manageList();
};
$('sort').oninput=render;
try{
 const value=localStorage.getItem('grouping');
 if([...$('grouping').options].some(o=>o.value===value))$('grouping').value=value;
}catch{}
$('grouping').onchange=()=>{
 try{localStorage.setItem('grouping',$('grouping').value)}catch{}
 render();
};
for(const key of ['search','provider','find'])$(key).oninput=render;
document.addEventListener('keydown',e=>{if(e.key==='/'&&!document.querySelector('dialog[open]')&&e.target.tagName!=='INPUT'){e.preventDefault();$('search').focus()}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){lastRender='';update()}});
$('legend').onclick=legend;
try{$('theme').value=localStorage.getItem('theme')||'system'}catch{}
$('theme').onchange=()=>{try{localStorage.setItem('theme',$('theme').value)}catch{}theme()};
media.addEventListener('change',theme);theme();
document.querySelectorAll('select').forEach(dropdown);
update();setInterval(()=>{if(!document.hidden)update()},5000);
setInterval(()=>{if(document.hidden)update()},20000);

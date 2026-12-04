import {pending,enqueue,forget,dataURL} from './queue.mjs';
import {pdf} from './report.mjs';

const stages = {draft:'In progress',review:'In review',returned:'Correction requested',approved:'Approved'};
const rooms = ['Kitchen','Bathroom','Bedroom','Hallway','Living room','Exterior'];
const unitName = u => u.propertyName+' · Unit '+u.unitName;

function element(tag,text,klass) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (klass) el.className = klass;
  return el;
}

export function mount(host) {
  const root = element('section',undefined,'window-content turnover');
  const scroll = element('div',undefined,'turn-scroll');
  const page = element('main',undefined,'turn-page');
  const status = element('p','Opening assigned turnovers…','turn-status');
  status.setAttribute('role','status');
  const content = element('div',undefined,'turn-page');
  page.append(status,content); scroll.append(page); root.append(scroll);
  const subject = host.storage.signedInSubject();
  let list = [], choices = [], outbox = [], report = null, draftRoom = '', busy = false, dead = false;
  const valid = () => !dead && !host.signal.aborted && subject && subject === host.storage.signedInSubject();
  function message(text,error=false) {
    if (!valid()) return;
    status.setAttribute('role',error?'alert':'status'); status.textContent = text;
  }
  async function request(operation,fields={},resource='turnover') {
    const c = await host.storage.accountFileContext();
    if (!valid() || !c.valid()) throw Error('Sign in again.');
    const result = await c.files.request(operation,{resource,...fields});
    if (!valid() || !c.valid()) throw Error('This session ended.');
    return result;
  }
  async function run(fn) {
    if (!valid() || busy) return;
    busy = true; content.inert = true;
    try { await fn(); }
    catch(err) { message(err.message || 'This action could not finish.',true); }
    finally { busy = false; content.inert = false; }
  }
  function button(text,fn,primary=false) {
    const b = element('button',text,primary?'turn-primary':''); b.type='button';
    b.addEventListener('click',()=>run(fn)); return b;
  }
  function controls(...children) {
    const el = element('div',undefined,'turn-controls'); el.append(...children); return el;
  }
  function block(...children) {
    const el = element('section',undefined,'turn-block');el.append(...children);return el;
  }
  function field(title,input) {
    const l=element('label',title);l.append(input);return l;
  }
  function textField(value='',max=2000,multiline=true) {
    const el=element(multiline?'textarea':'input');el.value=value;el.maxLength=max;return el;
  }
  function select(values,label,value) {
    const el=element('select');el.setAttribute('aria-label',label);
    for (const [key,title] of values) el.add(new Option(title,key));
    if(value!==undefined)el.value=value;return el;
  }
  async function open(id) {
    const result = await request('open',{assignment:id});
    if (!valid()) return;
    if (report?.id!==id) draftRoom='';
    report=result; renderReport();
  }
  async function refresh(selected=report?.id) {
    outbox = await pending(subject);
    try {
      const [mine,assignments] = await Promise.all([request('list'),request('assignments')]);
      list=mine.entries; choices=assignments.entries.filter(a=>!list.some(r=>r.id===a.id));
    } catch(err) {
      if (!outbox.length) throw err;
      report=null; renderList(); message('Queued on this phone. Reconnect to submit your photo.'); return;
    }
    if (selected && list.some(r=>r.id===selected)) await open(selected);
    else if (list.length===1 && !choices.length) await open(list[0].id);
    else {report=null;renderList();}
  }
  async function refreshAction() {message('');await refresh();}
  function renderList() {
    content.replaceChildren(element('h1','Turnovers'));
    for(const row of list) content.append(block(element('h2',unitName(row.unit)),element('p',row.visit.title),
      element('p',stages[row.stage],'turn-label'),button('Open turnover',()=>open(row.id),true)));
    if(choices.length) content.append(button('Set up a turnover',setup,true));
    if(!list.length&&!choices.length&&!outbox.length)content.append(element('p','No assigned turnovers.'));
    queuedControls();
    content.append(button('Refresh',refreshAction));
  }

  async function setup() {
    const projects=[];let after=null;
    do {const page=await request('project-list',{after},'property-management');projects.push(...page.projects);after=page.next;} while(after);
    if(!projects.length)throw Error('Save a Property Management portfolio to choose a unit.');
    const visits=select(choices.map(x=>[x.id,x.title]),'Assigned Field Service visit');
    const portfolios=select(projects.map(x=>[x.id,x.title]),'Property Management portfolio');
    const units=select([],'Property and unit');let available=[],generation=0;
    const save=button('Assign unit to visit',async()=>{
      const u=available[Number(units.value)];
      if(!u)throw Error('Choose a unit.');
      const reply=await request('bind',{assignment:visits.value,portfolio:u.portfolio,edition:u.revision,book:u.book,unit:u.unit});
      await refresh(reply.id);message('Unit linked to the assigned visit.');
    },true);
    async function updateUnits() {
      const current=++generation;save.disabled=true;units.replaceChildren();
      const p=projects.find(p=>p.id===portfolios.value);
      const reply=await request('units',{portfolio:p.id,edition:p.acceptedRevision});
      if(current!==generation)return;
      available=reply.entries;available.forEach((u,i)=>units.add(new Option(unitName(u),String(i))));save.disabled=!available.length;
    }
    portfolios.addEventListener('change',()=>updateUnits().catch(err=>message(err.message,true)));
    content.replaceChildren(block(element('h1','Set up a turnover'),field('Assigned Field Service visit',visits),
      field('Property Management portfolio',portfolios),field('Property and unit',units),controls(save,button('Cancel',renderList))));
    await updateUnits();
  }

  function queuedControls() {
    for (const row of outbox.filter(x=>!report||x.assignment===report.id)) {
      content.append(block(element('h2','Queued on this phone'),element('p',row.destination+' · '+row.room),
        element('p','Your original stays here until the server confirms receipt.'),
        button('Retry photo',()=>send(row,true),true)));
    }
  }

  async function send(row,checkReceipt=false) {
    if(row.subject!==subject)throw Error('Sign in as the assigned worker.');
    message('Submitting photo…');
    try {
      // A disconnected phone may have missed an acknowledgement for an accepted original.
      let accepted;
      if(checkReceipt) {
        const latest=await request('open',{assignment:row.assignment});
        accepted=latest.photos.find(p=>p.id===row.id);
        if(accepted) {
          const digest=await crypto.subtle.digest('SHA-256',await row.blob.arrayBuffer());
          const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
          if(accepted.digest!==hex||accepted.item!==row.command.item||accepted.kind!==row.command.kind)
            throw Error('Original photo does not match its receipt.');
        }
      }
      if(!accepted) {
        const data=(await dataURL(row.blob)).split(',')[1];
        await request('change',{assignment:row.assignment,requestId:row.id,expected:row.expected,command:row.command,data});
      }
    } catch(err) {
      message('Queued on this phone. '+(err.status===409?'The report changed. Refresh and review this item before retrying.':'Retry when connected.'),true);
      outbox=await pending(subject);if(report)renderReport();else renderList();
      if(err.status===409&&report?.id===row.assignment) {
        const reconcile=button('Retry against latest report',async()=>{
          await open(row.assignment);
          if(!['draft','returned'].includes(report.stage))throw Error('This report is under review. The photo is still on this phone.');
          await send({...row,expected:report.revision},true);
        });content.append(reconcile);
      }
      return;
    }
    await forget(row.id);outbox=await pending(subject);await refresh(row.assignment);message('Photo submitted.');
  }

  function camera(kind,context) {
    const area=element('span');const picker=element('input',undefined,'turn-camera');
    picker.type='file';picker.accept='image/*';picker.setAttribute('capture','environment');
    picker.tabIndex=-1;picker.setAttribute('aria-label',kind+' photo file');
    const label='Take '+kind+' photo';
    const b=element('button',label,'turn-primary');b.type='button';
    let selected;
    b.addEventListener('click',()=>{
      if(busy||!valid())return;
      try{selected=context();picker.click();}catch(err){message(err.message,true);}
    });
    picker.addEventListener('change',()=>{
      const blob=picker.files[0];if(!blob||!selected)return;
      void run(async()=>{
        if(blob.size>16777216||!['image/jpeg','image/png','image/webp'].includes(blob.type))throw Error('Choose a JPEG, PNG or WebP photo under 16 MiB.');
        const row={id:crypto.randomUUID(),subject,assignment:report.id,expected:report.revision,blob,
          destination:unitName(report.unit),room:selected.room,
          command:{action:'photo',item:selected.item,kind,mime:blob.type,...(selected.create?{room:selected.room,note:selected.note}:{})}};
        await enqueue(row);outbox=await pending(subject);message('Queued on this phone.');renderReport();await send(row);
      });
    });
    area.append(b,picker);return area;
  }
  async function change(command) {
    await request('change',{assignment:report.id,requestId:crypto.randomUUID(),expected:report.revision,command,data:null});
    await open(report.id);
  }
  function captureBlock() {
    const group=element('div',undefined,'turn-controls');
    const roomInput=textField(draftRoom,80,false);roomInput.placeholder='Room name';
    const note=textField();note.placeholder='Describe the condition';
    const sync=()=>{for(const b of group.children)b.dataset.selected=String(b.textContent===draftRoom);};
    for(const name of rooms) {
      const b=element('button',name);b.type='button';b.addEventListener('click',()=>{draftRoom=name;roomInput.value=name;sync();});group.append(b);
    }
    roomInput.addEventListener('input',()=>{draftRoom=roomInput.value.trim();sync();});sync();
    function current(){const room=roomInput.value.trim();if(!room)throw Error('Choose a room first.');return {room,note:note.value.trim(),item:crypto.randomUUID(),create:true};}
    return block(element('h2','Record an item'),group,field('Room',roomInput),field('Condition or issue',note),
      controls(camera('before',current),button('Add open issue',async()=>{
        const it=current();if(!it.note)throw Error('Describe the issue first.');
        await change({action:'issue',item:it.item,room:it.room,note:it.note});message('Open issue saved.');
      })));
  }

  function editItem(it) {
    const room=textField(it.room,80,false),note=textField(it.note),completion=textField(it.completion);
    const closed=element('input');closed.type='checkbox';closed.checked=it.closed;
    const check=field('Work complete',closed);check.className='turn-check';check.prepend(closed);
    content.replaceChildren(block(element('h1','Edit item'),element('p',unitName(report.unit)),field('Room',room),
      field('Condition or issue',note),field('Completion note',completion),check,controls(
        button('Save item',async()=>{
          if(!room.value.trim()||(closed.checked&&!completion.value.trim()))throw Error('Enter a room and a completion note for completed work.');
          await change({action:'edit',item:it.id,room:room.value.trim(),note:note.value.trim(),completion:completion.value.trim(),closed:closed.checked});
          message('Item updated.');
        },true),button('Cancel',renderReport))));
  }
  async function showPhoto(p,it,box) {
    const source=await request('photo',{assignment:report.id,photo:p.id});
    const img=element('img',undefined,'turn-photo');img.src='data:'+source.mime+';base64,'+source.data;img.alt=p.kind+' photo · '+it.room;
    await img.decode();box.replaceChildren(img,element('p',p.by+' · '+new Date(p.at).toLocaleString(),'turn-label'),
      button('Close photo',()=>box.replaceChildren()));
  }
  function returnItem(it,box) {
    const reason=textField('',1000);
    box.replaceChildren(field('Correction requested',reason),controls(button('Send back to worker',async()=>{
      if(!reason.value.trim())throw Error('Tell the worker what to correct.');
      await change({action:'return',item:it.id,reason:reason.value.trim()});message('Item returned to the worker.');
    },true),button('Cancel',()=>box.replaceChildren())));reason.focus();
  }
  function itemCard(it,editable) {
    const box=block(element('h2',it.room),element('p',it.closed?'Complete':'Open','turn-status'),
      element('p',it.note||'Condition photo'),element('p','Recorded by '+it.by,'turn-label'));
    if(it.completion)box.append(element('p','Completion note · '+it.completion));
    const target=element('div',undefined,'turn-page');const actions=controls();
    for(const p of report.photos.filter(p=>p.item===it.id)) actions.append(button('View '+p.kind+' photo',()=>showPhoto(p,it,target)));
    if(editable)actions.append(button('Edit item',()=>editItem(it)),camera('after',()=>({item:it.id,room:it.room})));
    if(report.role==='manager'&&report.stage==='review')actions.append(button('Return item',()=>returnItem(it,target)));
    box.append(actions,target);box.dataset.item=it.id;return box;
  }
  async function exportPdf() {
    message('Preparing the approved PDF…');
    const current=report;
    const bytes=await pdf(current,id=>request('photo',{assignment:current.id,photo:id}));
    const c=await host.storage.accountFileContext();if(!valid()||!c.valid())throw Error('Sign in again.');
    const safe = s=>s.replace(/[^\p{L}\p{N} _-]/gu,' ').trim().slice(0,52)||'Unit';
    const path='Documents/'+safe(current.unit.propertyName)+' - Unit '+safe(current.unit.unitName)+' - Turnover '+current.id.slice(0,8)+' r'+current.revision+'.pdf';
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    const home=await c.files.list('');
    if (!home.entries?.some(row=>row.name==='Documents' && row.directory)) {
      try {await c.files.mkdir('Documents');}
      catch(error){await c.files.list('Documents').catch(()=>{throw error;});}
    }
    try {await c.files.write(path,bytes,null,{signal:host.signal});}
    catch(err){
      const existing=await c.files.read(path).catch(()=>null);
      if(!existing||existing.sha256!==sha)throw err;
    }
    if(valid()&&c.valid())message('Saved to Files · '+path);
  }
  function renderReport() {
    const r=report,worker=r.role==='worker';
    const hasPending=outbox.some(q=>q.assignment===r.id);
    const editable=worker&&['draft','returned'].includes(r.stage)&&!hasPending;
    const nav=controls(button('Refresh',refreshAction));
    if(list.length+choices.length>1)nav.append(button('All turnovers',()=>{report=null;message('');renderList();}));
    content.replaceChildren(block(element('h1',unitName(r.unit)),element('p',r.visit.title),element('p',stages[r.stage],'turn-status'),nav));
    const returned=r.history.filter(x=>x.action==='return').at(-1);
    if(r.stage==='returned'&&returned)content.append(block(element('h2','Correction requested','turn-return'),
      element('p',(r.items.find(it=>it.id===returned.item)?.room||'Item')+' · '+returned.note)));
    queuedControls();
    if(editable)content.append(captureBlock());
    for(const it of r.items)content.append(itemCard(it,editable));
    if(editable&&r.photos.length)content.append(button('Submit for review',async()=>{await change({action:'submit'});message('Sent to the manager.');},true));
    if(!worker&&r.stage==='review')content.append(button('Approve report',async()=>{await change({action:'approve'});message('Report approved.');},true));
    if(!worker&&r.stage==='approved')content.append(button('Save PDF to Files',exportPdf,true));
  }
  const online=()=>{if(valid()&&outbox.length)message('Back online. Retry your queued photo.');};
  window.addEventListener('online',online);
  const ready=run(async()=>{await refresh();if(valid()&&status.textContent.startsWith('Opening'))message('');});
  return {element:root,ready,dispose(){dead=true;window.removeEventListener('online',online);content.replaceChildren();}};
}

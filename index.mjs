import {pending,enqueue,forget,dataURL} from './queue.mjs';
import {pdf} from './report.mjs';
import {moveInView} from './move-in.mjs';
import {cleaningView} from './cleaning.mjs';
import {restorationView} from './restoration.mjs';

const stages = {draft:'In progress',review:'In review',returned:'Correction requested',approved:'Approved'};
const rooms = ['Kitchen','Bathroom','Bedroom','Hallway','Living room','Exterior'];
const unitName = u => u.kind==='contract-cleaning' ? u.propertyName : u.propertyName+' · Unit '+u.unitName;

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
  let list = [], choices = [], handoffs = [], outbox = [], report = null, draftRoom = '', busy = false, dead = false;
  let lastCommand = null;
  const valid = () => !dead && !host.signal.aborted && subject && subject === host.storage.signedInSubject();
  const reconnect='Queued on this phone. Retry when connected.';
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
  // Only the worker's current item is an unsaved draft. A successfully queued
  // photo belongs to the account outbox and survives closing this window.
  const initial=new WeakMap();
  const value=field=>field.type==='checkbox'?field.checked:field.value;
  function trackItem(...fields) {
    const state=element('span',undefined,'turn-draft');state.setAttribute('role','status');
    function update() {
      const text=fields.some(field=>initial.get(field)!==value(field))?'Unsaved item':'';
      if(text===state.textContent)return;
      state.textContent=text;
      if(text&&status.getAttribute('role')==='status')message('');
    }
    for(const field of fields) {
      initial.set(field,value(field));field.addEventListener('input',update);field.addEventListener('change',update);
    }
    return {state,update};
  }
  function itemHeading(tag,title,state) {
    const row=element('div',undefined,'turn-heading');row.append(element(tag,title),state);return row;
  }
  function changes() {
    return [...content.querySelectorAll('input,textarea')]
      .filter(field=>initial.has(field)&&initial.get(field)!==value(field))
      .map(field=>[field,value(field)]);
  }
  let deciding=false,queueing=false;
  async function requestClose() {
    if(!valid()||deciding)return false;
    const before=changes();
    if(queueing||(busy&&before.length)) {
      message('Wait until the item finishes saving before leaving.',true);return false;
    }
    if(!before.length)return true;
    deciding=true;
    try {
      const approved=await host.ui.confirm('Discard unsaved changes to this item?',{
        title:'Unsaved item',cancelLabel:'Keep editing',confirmLabel:'Discard changes',danger:true,signal:host.signal
      });
      if(approved!==true||!valid())return false;
      const after=changes();
      return after.length===before.length&&before.every(([field,v],i)=>after[i][0]===field&&after[i][1]===v);
    } finally {deciding=false;}
  }
  function beforeUnload(event) {
    if(valid()&&(queueing||changes().length)){event.preventDefault();event.returnValue='';}
  }
  async function run(fn) {
    if (!valid() || busy || deciding) return;
    busy = true; content.inert = true;
    try { await fn(); }
    catch(err) { message(err.message || 'This action could not finish.',true); }
    finally { busy = false; content.inert = false; }
  }
  function button(text,fn,primary=false,leaving=false) {
    const b = element('button',text,primary?'turn-primary':''); b.type='button';
    b.addEventListener('click',async()=>{
      if(leaving&&(busy||!await requestClose()||!root.contains(b)))return;
      await run(fn);
    }); return b;
  }
  const navigation=(text,fn)=>button(text,fn,false,true);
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
  const moveIn=moveInView({host,content,element,block,controls,field,select,textField,button,message,request,valid,
    back:async()=>{message('');await refresh();}});
  const cleaning=cleaningView({content,element,block,controls,field,select,textField,button,message,request,refresh,open});
  const restoration=restorationView({content,element,block,controls,field,select,textField,button,message,request,
    back:async()=>{message('');await refresh();}});
  page.prepend(controls(navigation('Move-in condition',async()=>{message('');await moveIn.list();}),
    navigation('Restoration',async()=>{message('');await restoration.list();})));
  async function open(id) {
    const result = await request('open',{assignment:id});
    if (!valid()) return;
    if (report?.id!==id) draftRoom='';
    report=result; renderReport();
  }
  async function refresh(selected=report?.id) {
    outbox = await pending(subject);
    try {
      const [mine,assignments,delegated] = await Promise.all([request('list'),request('assignments'),request('handoffs')]);
      list=mine.entries; choices=assignments.entries.filter(a=>!list.some(r=>r.id===a.id));handoffs=delegated.entries;
    } catch(err) {
      if (!outbox.length) throw err;
      report=null; renderList(); message('Queued on this phone. Reconnect to submit your photo.'); return;
    }
    if (selected && list.some(r=>r.id===selected)) await open(selected);
    else if (list.length===1 && !choices.length && !handoffs.length) await open(list[0].id);
    else {report=null;renderList();}
  }
  async function refreshAction() {message('');await refresh();}
  function renderList() {
    content.replaceChildren(element('h1','Turnovers'));
    for(const row of list) content.append(block(element('h2',unitName(row.unit)),element('p',row.visit.title),
      element('p',stages[row.stage],'turn-label'),button(row.unit.kind==='contract-cleaning'?'Open cleaning report':'Open turnover',()=>open(row.id),true)));
    for(const handoff of handoffs) content.append(handoffCard(handoff));
    if(choices.length) content.append(controls(button('Set up a turnover',setup,true),
      button('Set up contract cleaning',()=>cleaning.setup(choices,renderList))));
    if(!list.length&&!choices.length&&!handoffs.length&&!outbox.length)content.append(element('p','No assigned turnovers.'),
      element('p','Expecting a visit? Ask your manager to check your Field Service assignment and link the unit or cleaning contract in Turnover. Then choose Refresh.'));
    queuedControls();
    content.append(button('Refresh',refreshAction));
  }

  async function setup() {
    const projects=[];let after=null;
    do {const page=await request('project-list',{after},'property-management');projects.push(...page.projects);after=page.next;} while(after);
    if(!projects.length)throw Error('Save a Property Management portfolio to choose a unit.');
    const visits=select(choices.map(x=>[x.id,[x.title,x.date,x.start,x.workerName].filter(Boolean).join(' · ')]),'Assigned Field Service visit');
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
    const mismatch=Error('The photo receipt does not match your original. Check the report with your manager before retrying.');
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
            throw mismatch;
        }
      }
      if(!accepted) {
        const data=(await dataURL(row.blob)).split(',')[1];
        await request('change',{assignment:row.assignment,requestId:row.id,expected:row.expected,command:row.command,data});
      }
    } catch(err) {
      if(err===mismatch)message('Queued on this phone. '+mismatch.message,true);
      else if(err.status===409)message('Queued on this phone. The report changed. Refresh and review this item before retrying.',true);
      else message(reconnect,true);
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
      if(busy||deciding||!valid())return;
      if(kind==='after'&&changes().length){message('Finish the new item or refresh to discard it before taking an after photo.',true);return;}
      try{selected=context();picker.click();}catch(err){message(err.message,true);}
    });
    picker.addEventListener('change',()=>{
      const blob=picker.files[0];if(!blob||!selected)return;
      void run(async()=>{
        if(blob.size>16777216||!['image/jpeg','image/png','image/webp'].includes(blob.type))throw Error('Choose a JPEG, PNG or WebP photo under 16 MiB.');
        const row={id:crypto.randomUUID(),subject,assignment:report.id,expected:report.revision,blob,
          destination:unitName(report.unit),room:selected.room,
          command:{action:'photo',item:selected.item,kind,mime:blob.type,...(selected.create?{room:selected.room,note:selected.note}:{})}};
        queueing=true;
        try {await enqueue(row);} finally {queueing=false;}
        outbox=await pending(subject);message('Queued on this phone.');renderReport();await send(row);
      });
    });
    area.append(b,picker);return area;
  }
  async function commit(id,revision,command) {
    const key=JSON.stringify([id,revision,command]);
    if(lastCommand?.key!==key)lastCommand={key,id:crypto.randomUUID()};
    await request('change',{assignment:id,requestId:lastCommand.id,expected:revision,command,data:null});
    lastCommand=null;
  }
  async function change(command) {
    await commit(report.id,report.revision,command);
    await open(report.id);
  }
  function captureBlock() {
    const group=element('div',undefined,'turn-controls');
    const roomInput=textField(draftRoom,80,false);roomInput.placeholder='Room name';
    const note=textField();note.placeholder='Describe the condition';
    const draft=trackItem(roomInput,note);
    const sync=()=>{for(const b of group.children)b.dataset.selected=String(b.textContent===draftRoom);};
    for(const name of rooms) {
      const b=element('button',name);b.type='button';b.addEventListener('click',()=>{draftRoom=name;roomInput.value=name;sync();draft.update();});group.append(b);
    }
    roomInput.addEventListener('input',()=>{draftRoom=roomInput.value.trim();sync();});sync();
    function current(){const room=roomInput.value.trim();if(!room)throw Error('Choose a room first.');return {room,note:note.value.trim(),item:crypto.randomUUID(),create:true};}
    return block(itemHeading('h2','Record an item',draft.state),group,field('Room',roomInput),field('Condition or issue',note),
      controls(camera('before',current),button('Add open issue',async()=>{
        const it=current();if(!it.note)throw Error('Describe the issue first.');
        await change({action:'issue',item:it.item,room:it.room,note:it.note});message('Open issue saved.');
      })));
  }

  function editItem(it) {
    message('');
    const room=textField(it.room,80,false),note=textField(it.note),completion=textField(it.completion);
    const closed=element('input');closed.type='checkbox';closed.checked=it.closed;
    const draft=trackItem(room,note,completion,closed);
    const check=field('Work complete',closed);check.className='turn-check';check.prepend(closed);
    content.replaceChildren(block(itemHeading('h1','Edit item',draft.state),element('p',unitName(report.unit)),field('Room',room),
      field('Condition or issue',note),field('Completion note',completion),check,controls(
        button('Save item',async()=>{
          if(!room.value.trim()||(closed.checked&&!completion.value.trim()))throw Error('Enter a room and a completion note for completed work.');
          await change({action:'edit',item:it.id,room:room.value.trim(),note:note.value.trim(),completion:completion.value.trim(),closed:closed.checked});
          message('Item updated.');
        },true),button('Cancel',()=>{message('');renderReport();}))));
  }
  // The content is inert until the current action finishes.
  function focusPhotoControl(control,area=control) {
    requestAnimationFrame(()=>{
      if(!valid()||busy||!content.contains(control))return;
      area.scrollIntoView({block:'nearest',inline:'nearest'});
      control.focus({preventScroll:true});
    });
  }
  async function showPhoto(p,it,box,opener) {
    const source=await request('photo',{assignment:report.id,photo:p.id});
    const img=element('img',undefined,'turn-photo');img.src='data:'+source.mime+';base64,'+source.data;img.alt=p.kind+' photo · '+it.room;
    await img.decode();
    if(!valid()||!content.contains(box))return;
    const area=element('div',undefined,'turn-photo-area');area.append(img);
    area.setAttribute('role','region');area.setAttribute('aria-label','Photo area');
    const close=button('Close photo',()=>{
      box.classList.remove('turn-photo-open');box.replaceChildren();focusPhotoControl(opener);
    });
    const zoom=button('Full size',()=>{
      const full=area.dataset.full!=='true';
      area.dataset.full=String(full);area.tabIndex=full?0:-1;
      zoom.textContent=full?'Fit photo':'Full size';
      area.scrollTop=area.scrollLeft=0;
      focusPhotoControl(full?area:zoom,box);
    });
    box.classList.add('turn-photo-open');
    box.replaceChildren(controls(close,zoom),area,element('p',p.by+' · '+new Date(p.at).toLocaleString(),'turn-label'));
    focusPhotoControl(close,box);
  }
  function returnItem(it,box) {
    const reason=textField('',1000);
    box.replaceChildren(field('Correction requested',reason),controls(button('Send back to worker',async()=>{
      if(!reason.value.trim())throw Error('Tell the worker what to correct.');
      await change({action:'return',item:it.id,reason:reason.value.trim()});message('Item returned to the worker.');
    },true),button('Cancel',()=>box.replaceChildren())));reason.focus();
  }
  function explain(box,prompt,confirm,fn) {
    const note=textField('',1000);
    box.replaceChildren(field(prompt,note),controls(button(confirm,async()=>{
      if(!note.value.trim())throw Error(prompt+'.');
      await fn(note.value.trim());
    },true),button('Cancel',()=>box.replaceChildren())));note.focus();
  }
  async function chooseRevisit(it,box) {
    const {entries}=await request('revisit-options',{assignment:report.id});
    if(!entries.length){
      box.replaceChildren(element('p',report.cleaning?'Assign a second visit on this job in Field Service.':
        'Assign a second visit on this job to another worker in Field Service.'));
      return;
    }
    const picker=select(entries.map(x=>[x.id,[x.date,x.start,x.username,x.title].filter(Boolean).join(' · ')]),'Assigned second visit');
    box.replaceChildren(field('Assigned second visit',picker),controls(button('Assign this visit',async()=>{
      await change({action:'assign-revisit',item:it.id,visit:picker.value});
      message('Correction assigned to the contractor.');
    },true),button('Cancel',()=>box.replaceChildren())));
  }
  function leasingStatus(lease,stage) {
    const holds=lease.holds.filter(h=>!h.clearedAt);
    const card=block(element('h2','Leasing status'));
    if(lease.release)card.append(element('p','Released for leasing by '+lease.release.by+' · '+new Date(lease.release.at).toLocaleString()));
    else if(holds.length)card.append(element('p','Release on hold','turn-return'));
    else card.append(element('p',stage==='approved'?'Ready for the leasing decision':'Awaiting inspection approval'));
    for(const h of holds)card.append(element('p',h.room+' · '+h.reason));
    for(const h of lease.holds.filter(x=>x.clearedAt))card.append(element('p','Cleared · '+h.room+' · '+h.resolution,'turn-label'));
    return card;
  }
  function handoffCard(row) {
    const card=block(element('h2',unitName(row.unit)),element('p',row.title));
    if(row.role==='leasing'){
      card.append(leasingStatus(row.leasing,row.stage));
      if(!row.leasing.release){
        const release=button('Release unit for leasing',async()=>{
          await commit(row.id,row.revision,{action:'release'});await refresh(null);message('Unit released for leasing.');
        },true);
        release.disabled=row.stage!=='approved'||row.leasing.holds.some(h=>!h.clearedAt);
        card.append(release);
      }
      return card;
    }
    const v=row.detail;
    card.append(element('h3','Contractor revisit'),element('p',v.date+' · '+v.room),
      element('p',v.issue),element('p',v.instruction));
    if(v.completedAt){
      card.append(element('p',v.completion),element('p','Completed by '+v.completedBy+' · '+new Date(v.completedAt).toLocaleString(),'turn-label'));
    }else{
      const note=textField();
      card.append(field('Work completed on this visit',note),button('Complete visit and send for review',async()=>{
        if(!note.value.trim())throw Error('Describe what you completed on this visit.');
        await commit(row.id,row.revision,{action:'complete-revisit',item:v.item,visit:v.visit,fieldRevision:row.fieldRevision,completion:note.value.trim()});
        await refresh(null);message('Field Service visit completed and correction sent to the manager.');
      },true));
    }
    return card;
  }
  function managerLeasing(r){
    const card=leasingStatus(r.leasing,r.stage);
    const grant=r.reviewers.filter(u=>!u.assigned);
    if(grant.length){
      const reviewer=select(grant.map(u=>[u.name,u.name]),'Leasing reviewer');
      card.append(field('Leasing reviewer',reviewer),button('Assign leasing reviewer',async()=>{
        await change({action:'set-reviewer',username:reviewer.value,active:true});message('Leasing reviewer assigned to this unit.');
      }));
    }
    for(const u of r.reviewers.filter(x=>x.assigned))card.append(controls(element('span','Leasing reviewer · '+u.name),button('Remove '+u.name,async()=>{
      await change({action:'set-reviewer',username:u.name,active:false});message('Leasing access removed.');
    })));
    return card;
  }
  function itemCard(it,editable) {
    const box=block(element('h2',it.room),element('p',it.closed?'Complete':'Open','turn-status'),
      element('p',it.note||'Condition photo'),element('p','Recorded by '+it.by,'turn-label'));
    if(it.completion)box.append(element('p','Completion note · '+it.completion));
    const target=element('div',undefined,'turn-page');const actions=controls();
    const visits=report.revisits.filter(v=>v.item===it.id);
    for(const v of visits){
      box.append(element('p','Contractor revisit · '+v.date+' · '+v.contractor));
      if(v.cancelledAt)box.append(element('p','Cancelled · '+v.cancellation,'turn-label'));
      else if(v.completedAt)box.append(element('p','Visit completed by '+v.completedBy+' · '+new Date(v.completedAt).toLocaleString(),'turn-label'));
      else if(report.role==='manager')actions.append(button('Cancel contractor revisit',()=>explain(target,'Reason for cancelling','Cancel this visit assignment',async reason=>{
        await change({action:'cancel-revisit',item:it.id,visit:v.visit,reason});message('Contractor revisit cancelled.');
      })));
    }
    for(const p of report.photos.filter(p=>p.item===it.id)) {
      const opener=button('View '+p.kind+' photo',()=>showPhoto(p,it,target,opener));actions.append(opener);
    }
    if(editable)actions.append(navigation('Edit item',()=>editItem(it)),camera('after',()=>({item:it.id,room:it.room})));
    if(report.role==='manager'&&report.stage==='review')actions.append(button('Return item',()=>returnItem(it,target)));
    if(report.role==='manager'&&report.stage==='returned'&&report.history.findLast(h=>h.action==='return')?.item===it.id&&
        !visits.some(v=>!v.completedAt&&!v.cancelledAt))actions.append(button('Assign contractor revisit',()=>chooseRevisit(it,target)));
    if(report.role==='manager'&&!report.cleaning){
      const held=report.leasing.holds.some(h=>h.item===it.id&&!h.clearedAt);
      if(!report.leasing.release&&(held||!it.closed)){
        const title=held?'Clear leasing hold':'Hold leasing for this issue';
        actions.append(button(title,()=>explain(target,held?'Resolution of leasing hold':'Why this prevents leasing',title,async reason=>{
          await change({action:'set-hold',item:it.id,active:!held,reason});message(held?'Leasing hold cleared.':'Leasing hold recorded.');
        })));
      }
    }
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
    await request('register-approved-pdf',{assignment:current.id,revision:current.revision,path,sha256:sha});
    if(valid()&&c.valid())message('Saved to Files · '+path);
  }
  function renderReport() {
    const r=report,worker=r.role==='worker';
    const hasPending=outbox.some(q=>q.assignment===r.id);
    const editable=worker&&(r.stage==='draft'||r.stage==='returned'&&!r.cleaning)&&!hasPending;
    const nav=controls(navigation('Refresh',refreshAction));
    if(list.length+choices.length+handoffs.length>1)nav.append(navigation('All turnovers',async()=>{report=null;message('');await refresh(null);}));
    content.replaceChildren(block(element('h1',unitName(r.unit)),element('p',r.visit.title),element('p',stages[r.stage],'turn-status'),nav));
    const returned=r.history.filter(x=>x.action==='return').at(-1);
    if(r.stage==='returned'&&returned)content.append(block(element('h2','Correction requested','turn-return'),
      element('p',(r.items.find(it=>it.id===returned.item)?.room||'Item')+' · '+returned.note)));
    queuedControls();
    if(editable)content.append(captureBlock());
    for(const it of r.items)content.append(itemCard(it,editable));
    if(editable&&r.photos.length&&!r.revisits.some(v=>!v.completedAt&&!v.cancelledAt))content.append(button('Submit for review',async()=>{
      if(changes().length)throw Error('Finish the new item or refresh to discard it before submitting for review.');
      await change({action:'submit'});message('Sent to the manager.');
    },true));
    if(r.cleaning)content.append(cleaning.review(r));
    else if(!worker){
      if(r.stage==='review')content.append(button('Approve report',async()=>{await change({action:'approve'});message('Report approved.');},true));
      if(r.stage==='approved')content.append(controls(button('Save PDF to Files',exportPdf,true),
        button('Prepare move-in condition',()=>moveIn.prepare(r,async()=>open(r.id)))));
      content.append(managerLeasing(r));
    }
  }
  const online=()=>{
    if(valid()&&outbox.length&&(status.getAttribute('role')!=='alert'||status.textContent===reconnect))
      message('Back online. Retry your queued photo.');
  };
  window.addEventListener('online',online);
  window.addEventListener('beforeunload',beforeUnload);
  const ready=run(async()=>{
    try {await refresh();}
    catch(err){
      if(valid()&&!content.childElementCount)content.append(element('h1','Turnovers'),button('Retry',refreshAction,true));
      throw err;
    }
    if(valid()&&status.textContent.startsWith('Opening'))message('');
  });
  return {element:root,ready,requestClose,dispose(){
    dead=true;window.removeEventListener('online',online);window.removeEventListener('beforeunload',beforeUnload);content.replaceChildren();
  }};
}

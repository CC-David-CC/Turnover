import {dataURL} from './queue.mjs';

const stages = {
  'resident-review':'Resident review', 'manager-review':'Manager review',
  'ready-to-sign':'Ready for the resident to sign', agreed:'Agreed',
};
const unitName = u => u.propertyName + ' · Unit ' + u.unitName;
const when = value => new Date(value).toLocaleString();
const bytesFrom = value => Uint8Array.from(atob(value), byte => byte.charCodeAt(0));
const sha256 = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  value=>value.toString(16).padStart(2,'0')).join('');

export function moveInView({host, content, element, block, controls, field, select, textField, button, message, request, valid, back}) {
  let pendingCommand, pendingStart;

  async function list(after=null) {
    const page=await request('move-in-list',{after});
    if (!after) content.replaceChildren(block(element('h1','Move-in condition'),button('Back to turnovers',back)));
    content.querySelector('[data-move-in-more]')?.remove();
    for (const row of page.entries) {
      const title=unitName(row.unit);
      content.append(block(element('h2',title),element('p','Lease '+row.lease.number+' · '+stages[row.stage]),
        button('Open move-in record',()=>open(row.id),true)));
    }
    if (!after&&!page.entries.length) content.append(element('p','No move-in condition records.'));
    if (page.next) {
      const more=button('Load more move-in records',()=>list(page.next));
      more.dataset.moveInMore='';content.append(more);
    }
  }

  async function prepare(report, cancel) {
    const options=await request('move-in-options',{assignment:report.id});
    const lease=select(options.leases.map(l=>[l.id,l.number+' · '+l.start+(l.end?' to '+l.end:'')]),'Lease');
    const resident=select(options.residents.map(r=>[r.id,r.name]),'Resident');
    if (options.leases.length>1) lease.prepend(new Option('Choose the lease','',true,true));
    if (options.residents.length>1) resident.prepend(new Option('Choose the resident','',true,true));
    const start=button('Share condition with resident',async()=>{
      if (!lease.value||!resident.value) throw Error('Choose the lease and resident.');
      const values={assignment:report.id,expected:report.revision,propertyRevision:options.revision,lease:lease.value,resident:resident.value};
      const signature=JSON.stringify(values);
      if (pendingStart?.signature!==signature) pendingStart={signature,id:crypto.randomUUID()};
      const reply=await request('move-in-start',{...values,record:pendingStart.id});
      pendingStart=null;
      await open(reply.id);
      message('Condition record shared with the resident.');
    },true);
    start.disabled=!options.leases.length||!options.residents.length;
    content.replaceChildren(block(element('h1','Prepare move-in condition'),element('p',unitName(report.unit)),
      element('p','The resident will see the approved room notes and inspection photos for this unit.'),
      options.leases.length?field('Lease',lease):element('p','Save a lease for this unit in Property Management.'),
      options.residents.length?field('Resident',resident):element('p','Invite the resident in Account Management and have them accept.'),
      controls(start,button('Cancel',cancel))));
  }

  async function open(id) {
    const record=await request('move-in-open',{record:id});
    render(record);
  }

  async function change(record, command, file=null, status='') {
    if (file && (file.size>16*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))) {
      throw Error('Choose a JPEG, PNG or WebP photo under 16 MiB.');
    }
    const proof=file?await sha256(await file.arrayBuffer()):null;
    const signature=JSON.stringify([record.id,record.revision,command,proof]);
    if (pendingCommand?.signature!==signature) pendingCommand={signature,id:crypto.randomUUID()};
    const data=file?(await dataURL(file)).split(',')[1]:null;
    await request('move-in-change',{record:record.id,expected:record.revision,requestId:pendingCommand.id,command,data});
    pendingCommand=null;
    await open(record.id);
    message(status);
  }

  function photo(record,id,digest,label) {
    const area=element('div',undefined,'turn-page');
    const show=button(label,async()=>{
      const response=await request('move-in-photo',{record:record.id,photo:id});
      const data=bytesFrom(response.data);
      if (await sha256(data)!==digest) throw Error('The photo did not match its recorded original.');
      const img=element('img',undefined,'turn-photo');img.alt=label;img.src=`data:${response.mime};base64,${response.data}`;
      area.replaceChildren(img,button('Hide photo',async()=>area.replaceChildren()));
    });
    return controls(show,area);
  }

  function inspection(record) {
    const base=record.baseline;
    const section=block(element('h2','Approved inspection'));
    if (base.approval) section.append(element('p','Approved by '+base.approval.by+' · '+when(base.approval.at)));
    for (const item of base.items) {
      const card=element('section');
      card.append(element('h3',item.room),element('p',item.note||'Condition photo'));
      if (item.completion) card.append(element('p',item.completion));
      for (const image of base.photos.filter(p=>p.item===item.id)) {
        card.append(photo(record,image.id,image.digest,'View '+image.kind+' inspection photo'));
      }
      section.append(card);
    }
    return section;
  }

  function flag(record) {
    const room=textField('',80,false), note=textField('',2000), upload=element('input');
    room.placeholder='e.g. Hallway';
    upload.type='file';upload.accept='image/jpeg,image/png,image/webp';upload.setAttribute('capture','environment');
    return block(element('h2','Flag pre-existing damage'),field('Room',room),field('Damage description',note),field('Damage photo (optional)',upload),
      controls(button('Add damage exception',async()=>{
        if (!room.value.trim()||!note.value.trim()) throw Error('Enter the room and describe the damage.');
        const file=upload.files[0]||null;
        await change(record,{action:'flag',room:room.value.trim(),note:note.value.trim(),mime:file?.type??null},file,'Damage exception added.');
      },true)));
  }

  function exception(record,item) {
    const card=block(element('h3',item.room),element('p',item.note));
    if (item.photo) card.append(photo(record,item.id,item.photo,'View resident damage photo'));
    if (item.accepted!==null) card.append(element('p',item.accepted?'Accepted as pre-existing damage':'Declined','turn-status'),element('p',item.reason));
    if (record.role==='manager'&&record.stage==='manager-review'&&item.accepted===null) {
      const reason=textField('',1000);
      const decide=accepted=>async()=>{
        if (!reason.value.trim()) throw Error('Record the reason for this decision.');
        await change(record,{action:'decide',exception:item.id,accepted,reason:reason.value.trim()},null,'Exception decision recorded.');
      };
      card.append(field('Decision reason',reason),controls(button('Accept as pre-existing',decide(true),true),button('Decline exception',decide(false))));
    }
    return card;
  }

  async function saveOriginal(record) {
    const file=await request('move-in-original',{record:record.id});
    const bytes=bytesFrom(file.data);
    if (file.sha256!==record.recordSHA256||await sha256(bytes)!==record.recordSHA256) {
      throw Error('The file did not match the agreed condition record.');
    }
    const c=await host.storage.accountFileContext();
    if (!valid()||!c.valid()) throw Error('Sign in again.');
    const path='Documents/'+file.name;
    if (!(await c.files.list('')).entries?.some(f=>f.directory&&f.name==='Documents')) {
      try {await c.files.mkdir('Documents');}
      catch(error) {await c.files.list('Documents').catch(()=>{throw error;});}
    }
    try {await c.files.write(path,bytes,null,{signal:host.signal});}
    catch(error){
      if ((await c.files.read(path).catch(()=>null))?.sha256!==file.sha256) throw error;
    }
    message('Saved to Files · '+path);
  }

  function render(record) {
    const resident=record.role==='resident';
    const lease=record.baseline.lease;
    const summary=block(element('h1','Move-in condition'),element('p',unitName(record.baseline.unit)+' · Lease '+lease.number),
      element('p',stages[record.stage],'turn-status'),element('p','Resident '+record.resident+' · Manager '+record.manager),
      controls(button('All move-in records',()=>list()),button('Refresh',()=>open(record.id))));
    if (record.managerSignedAt) summary.append(element('p','Manager signed · '+when(record.managerSignedAt)));
    if (record.residentSignedAt) summary.append(element('p','Resident signed · '+when(record.residentSignedAt)));
    if (record.termsSHA256) summary.append(element('p','Signed terms SHA-256 '+record.termsSHA256,'turn-label'));
    if (record.recordSHA256) summary.append(element('p','Original SHA-256 '+record.recordSHA256,'turn-label'));
    content.replaceChildren(summary,inspection(record));
    if (record.exceptions.length) content.append(element('h2','Resident exceptions'),...record.exceptions.map(item=>exception(record,item)));
    if (resident&&record.stage==='resident-review') {
      content.append(flag(record),button('Send condition for manager review',
        ()=>change(record,{action:'submit'},null,'Sent for manager review.'),true));
    } else if (!resident&&record.stage==='manager-review') {
      const sign=button('Sign condition for resident',()=>change(record,{action:'manager-sign'},null,'Signed and ready for the resident.'),true);
      sign.disabled=record.exceptions.some(e=>e.accepted===null);content.append(sign);
    } else if (resident&&record.stage==='ready-to-sign') {
      content.append(button('Agree to this condition record',
        ()=>change(record,{action:'resident-sign',sha256:record.termsSHA256},null,'Both parties agreed.'),true));
    } else if (record.stage==='agreed') {
      const actions=controls(button('Save agreed record to Files',()=>saveOriginal(record),true));
      if (!resident&&!record.delivery) actions.append(button('Send original through Records',async()=>{
        await request('move-in-offer',{record:record.id});await open(record.id);message('Original sent through Records.');
      }));
      if (record.delivery) actions.append(element('p','Original available in Records under Document exchange.'));
      content.append(actions);
    }
  }

  return {list,prepare};
}

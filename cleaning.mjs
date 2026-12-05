export function cleaningView({content, element, block, controls, field, select, textField, button, message, request, refresh, open}) {
  let pendingReview;

  async function setup(choices, back) {
    const projects=[]; let after=null;
    do {
      const page=await request('project-list',{after},'contracts');
      projects.push(...page.projects); after=page.next;
    } while(after);
    if (!projects.length) throw Error('Save a service contract with its PDF in Contracts first.');
    const visits=select(choices.map(v=>[v.id,[v.title,v.date,v.start,v.workerName].filter(Boolean).join(' · ')]),'Initial cleaning visit');
    const books=select(projects.map(p=>[p.id,p.title]),'Contracts project');
    const document=select([],'Service contract PDF');
    const client=select([],'Client');
    const site=textField('',100,false);
    const issues=element('p');
    const start=button('Link contract to cleaning visit',async()=>{
      if (!site.value.trim()) throw Error('Enter the site name.');
      const book=projects.find(p=>p.id===books.value);
      const original=document.value?documents[Number(document.value)]:null;
      if (!original||!client.value||!loaded||loaded.assignment!==visits.value||loaded.project!==book.id) {
        throw Error('Choose a saved contract PDF and client for this visit.');
      }
      const result=await request('cleaning-bind',{...loaded,contract:original.contract,document:original.document,
        site:site.value.trim(),client:client.value});
      await refresh(result.id); message('Service contract linked to the cleaning visit.');
    },true);
    let generation=0,documents=[],loaded=null;
    async function load() {
      const current=++generation;
      start.disabled=true;loaded=null;
      document.replaceChildren();client.replaceChildren();issues.textContent='';
      const book=projects.find(p=>p.id===books.value);
      const source={assignment:visits.value,project:book.id,revision:book.acceptedRevision};
      const options=await request('cleaning-options',source);
      if (current!==generation) return;
      loaded=source;documents=options.documents;
      documents.forEach((d,index)=>document.add(new Option(d.title+' · '+d.name,String(index))));
      options.clients.forEach(c=>client.add(new Option(c.name,c.id)));
      if (options.clients.length>1) client.prepend(new Option('Choose the client','',true,true));
      if (documents.length>1) document.prepend(new Option('Choose the scope document','',true,true));
      start.disabled=!documents.length||!options.clients.length;
      if (!documents.length) issues.textContent='Add a PDF to an active service contract in this project.';
      else if (!options.clients.length) issues.textContent='Invite the client as a customer and have them accept in Account Management.';
    }
    const update=()=>void load().catch(err=>message(err.message,true));
    visits.addEventListener('change',update);books.addEventListener('change',update);
    content.replaceChildren(block(element('h1','Set up contract cleaning'),field('Initial cleaning visit',visits),field('Contracts project',books),
      field('Service contract PDF',document),field('Client',client),field('Cleaning site',site),issues,controls(start,button('Cancel',back))));
    await load();
  }

  function review(report) {
    const info=report.cleaning;
    const card=block(element('h2','Service contract'),element('p',info.title+' · '+info.document));
    if (report.role==='manager'&&report.stage==='review') {
      const note=textField('',2000);
      card.append(element('h2','Reinspection'),field('Reinspection result',note),button('Accept cleaning after reinspection',async()=>{
        if (!note.value.trim()) throw Error('Record what passed the reinspection.');
        const fields={assignment:report.id,expected:report.revision,note:note.value.trim()};
        const signature=JSON.stringify(fields);
        if(pendingReview?.signature!==signature) pendingReview={signature,id:crypto.randomUUID()};
        await request('cleaning-accept',{...fields,requestId:pendingReview.id});
        pendingReview=null;
        await open(report.id);message('Cleaning accepted after reinspection.');
      },true));
    }
    if (info.reviewNote) card.append(element('h2','Reinspection accepted'),element('p',info.reviewNote));
    if (report.role==='manager'&&report.stage==='approved') {
      if (info.delivery) card.append(element('p','Reviewed report offered to the client in Records.'));
      else card.append(button('Send reviewed report to client',async()=>{
        await request('cleaning-offer',{assignment:report.id});
        await open(report.id);message('Report and contract sent through Records.');
      },true));
    }
    return card;
  }
  return {setup,review};
}

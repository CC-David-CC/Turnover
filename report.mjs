let engine;
function loadScript(name) {
  return new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = new URL(name,import.meta.url).href;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Could not load the PDF writer.'));
    document.head.append(script);
  });
}

async function printPhoto(photo) {
  const image = new Image();
  image.src = 'data:'+photo.mime+';base64,'+photo.data;
  await image.decode();
  const scale = Math.min(1,1400/Math.max(image.naturalWidth,image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
  canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/jpeg',.84);
}

const time = stamp => new Date(stamp).toLocaleString();
export async function pdf(report,readPhoto) {
  if (report.role !== 'manager' || report.stage !== 'approved') throw new Error('Approve this report first.');
  engine ||= loadScript('pdfmake.min.js').then(()=>loadScript('vfs_fonts.js')).catch(err=>{engine=null;throw err;});
  await engine;
  const unit = report.unit;
  const approval = report.history.findLast(event=>event.action==='approve');
  const open = report.items.filter(it=>!it.closed);
  const header = unit.propertyName+' · Unit '+unit.unitName;
  const content = [
    {text:'Property turnover report',fontSize:25,bold:true,color:'#153d37'},
    {text:header,fontSize:17,margin:[0,4,0,8]},report.visit.title,
    {text:'Approved by '+approval.by+' · '+time(approval.at),margin:[0,5,0,5]},
    {text:report.items.length+' items · '+open.length+' open',bold:true,margin:[0,0,0,9]},
  ];
  const leasing=report.leasing;
  if(leasing){
    const holds=leasing.holds.filter(h=>!h.clearedAt);
    const disposition=leasing.release?'Released by '+leasing.release.by+' · '+time(leasing.release.at):
      holds.length?'Release on hold':'Awaiting leasing decision';
    content.push({text:'Leasing status',bold:true},disposition);
    for(const h of holds)content.push(h.room+' · '+h.reason);
    for(const h of leasing.holds.filter(h=>h.clearedAt))content.push('Cleared · '+h.room+' · '+h.resolution);
  }
  if (open.length) content.push({text:'Open issues',bold:true}, {ul:open.map(it=>it.room+' — '+(it.note||'Condition recorded')),margin:[0,2,0,8]});
  const rooms = new Map();
  for (const item of report.items) {
    if (!rooms.has(item.room)) rooms.set(item.room,[]);
    rooms.get(item.room).push(item);
  }
  for (const [room,items] of rooms) {
    content.push({text:room,fontSize:18,bold:true,color:'#153d37',margin:[0,14,0,3],headlineLevel:1});
    for (const item of items) {
      content.push({text:(item.closed?'Complete':'Open')+' · '+(item.note||'Condition recorded'),bold:true,margin:[0,5,0,2]},
        {text:'Recorded by '+item.by+' · '+time(item.at),fontSize:9,color:'#414e50'});
      if (item.completion) content.push({text:'Completion note — '+item.completion,margin:[0,4,0,3]});
      for(const v of (report.revisits||[]).filter(v=>v.item===item.id&&v.completedAt)){
        content.push({text:'Contractor revisit · '+v.date+' · '+v.completedBy+' · '+time(v.completedAt),fontSize:10},
          {text:'Field Service revision '+v.acceptedRevision,fontSize:9});
      }
      const pictures = report.photos.filter(p=>p.item===item.id).sort((a,b)=>(a.kind==='after')-(b.kind==='after'));
      for (let i=0;i<pictures.length;i+=2) {
        const columns = [];
        for (const p of pictures.slice(i,i+2)) {
          columns.push({width:230,stack:[{image:await printPhoto(await readPhoto(p.id)),fit:[226,187]},
            {text:(p.kind==='before'?'Before':'After')+' · '+room,bold:true,fontSize:10,margin:[0,3,0,1]},
            {text:p.by+' · '+time(p.at),fontSize:8,color:'#414e50'}]});
        }
        content.push({columns,columnGap:14,unbreakable:true,margin:[0,5,0,6]});
      }
    }
  }
  const doc = {pageSize:'LETTER',pageMargins:[42,40,42,44],content,defaultStyle:{font:'Roboto',fontSize:11},
    info:{title:header+' turnover report',subject:report.visit.title,author:approval.by,creationDate:new Date(approval.at),modDate:new Date(approval.at)},
    footer:(page,count)=>({text:header+'   ·   '+page+' / '+count,alignment:'right',margin:[36,12],fontSize:9}),
    pageBreakBefore:(node,following)=>node.headlineLevel===1&&following.length===0};
  const buffer = await new Promise((resolve,reject) => {
    try { globalThis.pdfMake.createPdf(doc).getBuffer(resolve); } catch(error) { reject(error); }
  });
  return new Uint8Array(buffer);
}

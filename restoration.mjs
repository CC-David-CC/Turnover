import {dataURL} from './queue.mjs';

export function restorationView({content,element,block,controls,field,select,textField,button,message,request,back}) {
  const call = (operation, fields = {}) => request('restoration-' + operation, fields);
  const draftIds = new Map();
  function idFor(fields) {
    const key = JSON.stringify(fields);
    if (!draftIds.has(key)) draftIds.set(key,crypto.randomUUID());
    return draftIds.get(key);
  }
  const visitName = choice => [choice.date,choice.title,choice.workerName].filter(Boolean).join(' · ');

  async function list() {
    const {canManage,losses} = await call('list');
    content.replaceChildren(element('h1','Restoration'));
    if (canManage) content.append(button('Start restoration from a work order',setup,true));
    if (!losses.length) content.append(element('p','No restoration losses are assigned to you.'));
    for (const loss of losses) content.append(block(element('h2',loss.title),element('p',loss.place),
      element('p',loss.closed ? 'Closeout signed' : 'Restoration open'),button('Open loss',() => open(loss.id),true)));
    content.append(button('Back to Turnover',back));
  }

  async function setup() {
    const projects = [];
    let after = null;
    do {
      const page = await request('project-list',{after},'property-management');
      projects.push(...page.projects);
      after = page.next;
    } while (after);
    if (!projects.length) throw Error('Create a work order in a saved Property Management project.');
    const book = select(projects.map(p => [p.id,p.title]),'Property Management project');
    const team = select([],'Business');
    const job = select([],'Open work order');
    const owner = textField('',41,false);
    owner.setAttribute('aria-label','Property owner’s WebOS account ID');
    owner.autocomplete = 'off';
    let choices = [], selected = null, generation = 0;
    const start = button('Open restoration loss',async () => {
      const chosen = choices[Number(job.value)];
      if (!chosen || book.value!==selected?.id || !team.value || !owner.value.trim()) {
        throw Error('Choose a saved work order and the owner’s WebOS account.');
      }
      const payload = {business:team.value,project:selected.id,revision:selected.acceptedRevision,
        book:chosen.book,job:chosen.job,owner:owner.value.trim()};
      const result = await call('start',{...payload,loss:idFor(payload)});
      await open(result.id);
      message('Restoration loss opened.');
    },true);
    const status = element('p');
    async function load() {
      const last = ++generation;
      start.disabled = true;
      const project = projects.find(p => p.id===book.value);
      selected = null;
      const options = await call('options',{project:project.id,revision:project.acceptedRevision});
      if (last!==generation) return;
      selected = project;
      choices = options.sources;
      const priorTeam = team.value;
      job.replaceChildren(...choices.map((entry,i) => new Option(
        [entry.place,'WO-' + entry.number,entry.title].join(' · '),String(i))));
      team.replaceChildren(...options.businesses.map(b => new Option(b.name,b.id)));
      if (options.businesses.some(b => b.id===priorTeam)) team.value=priorTeam;
      start.disabled = !job.options.length || !team.options.length;
      status.textContent = choices.length ? '' : 'There are no open work orders available in this project.';
    }
    book.addEventListener('change',() => void load().catch(error => message(error.message,true)));
    content.replaceChildren(block(element('h1','Start restoration'),field('Property Management project',book),
      field('Open work order',job),field('Business',team),field('Property owner’s WebOS account ID',owner),status,
      controls(start,button('Back to restoration',list))));
    await load();
  }

  async function assignReport(loss) {
    const choices = await call('choices',{loss:loss.id});
    if (!choices.length) throw Error('Assign the next crew’s visit in Field Service, then return here.');
    const pick = select(choices.map(row => [row.id,visitName(row)]),'Assigned Field Service visit');
    const scope = textField('',200,false);
    scope.setAttribute('aria-label','Work for this crew');
    content.replaceChildren(block(element('h1','Assign a restoration visit'),element('p',loss.place),
      field('Assigned Field Service visit',pick),field('Work for this crew',scope),
      controls(button('Link crew visit',async () => {
        if (!scope.value.trim()) throw Error('Describe the work for this crew.');
        await call('assign',{loss:loss.id,visit:pick.value,scope:scope.value.trim()});
        await open(loss.id);
        message('Crew visit linked.');
      },true),button('Back to loss',() => open(loss.id)))));
  }

  function visitCard(loss,visit) {
    const card = block(element('h3',visit.scope),element('p',[
      visit.date,visit.worker,visit.signedAt?'Signed':visit.retired?'Assignment ended':'Scheduled'
    ].join(' · ')));
    if (visit.actions) card.append(element('p',visit.actions),element('p','Field Service revision ' + visit.fieldRevision));
    if (visit.readings?.length) {
      const readings = element('ul');
      for (const row of visit.readings) readings.append(element('li',row.area + ' · ' + row.material + ' · ' + row.percent + '%'));
      card.append(readings);
    }
    for (const photo of visit.photos) {
      const view = button('View original photo: ' + photo.caption,async () => {
        const data = await call('photo',{loss:loss.id,photo:photo.id});
        const img = element('img');
        img.alt = photo.caption;
        img.src = 'data:' + data.mime + ';base64,' + data.data;
        img.style.maxWidth = '100%';
        view.replaceWith(img);
      });
      card.append(view);
    }
    if (visit.ownRevision && !loss.review) card.append(button('Record visit',() => editVisit(loss,visit),true));
    return card;
  }

  function editVisit(loss,visit) {
    const actions = textField('',4000);
    actions.setAttribute('aria-label','Actions taken');
    const outstanding = textField('',3000);
    outstanding.setAttribute('aria-label','New outstanding work');
    const readings = element('section');
    const forms = [];
    function addReading() {
      const area = textField('',100,false);
      const material = textField('',100,false);
      const moisture = element('input');
      moisture.type='number'; moisture.min='0'; moisture.max='100'; moisture.step='any'; moisture.inputMode='decimal';
      const row = block(field('Area',area),field('Material',material),field('Moisture reading (%)',moisture));
      area.setAttribute('aria-label','Area');
      material.setAttribute('aria-label','Material');
      moisture.setAttribute('aria-label','Moisture reading (%)');
      forms.push({area,material,moisture,row});
      if (forms.length>1) row.append(button('Remove reading',() => {
        forms.splice(forms.findIndex(x => x.row===row),1);
        row.remove();
      }));
      readings.append(row);
    }
    addReading();
    const taskRows = loss.tasks.filter(row => !row.resolved).map(row => {
      const box = element('input'); box.type='checkbox';
      box.setAttribute('aria-label','Completed: ' + row.description);
      return {id:row.id,box,node:field('Completed: ' + row.description,box)};
    });
    const photos = element('ul');
    for (const original of visit.photos) photos.append(element('li',original.caption));
    const caption = textField('',200,false);
    caption.setAttribute('aria-label','Photo caption');
    const picker = element('input',undefined,'turn-camera');
    picker.type='file';
    picker.accept='image/*';
    picker.setAttribute('capture','environment');
    picker.setAttribute('aria-label','Restoration photo file');
    picker.tabIndex=-1;
    const take = element('button','Take restoration photo','turn-primary');
    take.type='button';
    take.onclick = () => {
      if (!caption.value.trim()) {message('Enter a photo caption first.',true); return;}
      picker.click();
    };
    let pending = null;
    const upload = button('Upload selected photo',async () => {
      if (!pending || !caption.value.trim()) throw Error('Choose an original photo and enter its caption.');
      const {file,id} = pending;
      const description = caption.value.trim();
      if (file.size>16777216 || !['image/jpeg','image/png','image/webp'].includes(file.type)) {
        throw Error('Choose a JPEG, PNG or WebP photo of at most 16 MiB.');
      }
      const data = (await dataURL(file)).split(',')[1];
      await call('capture',{loss:loss.id,visit:visit.id,photo:id,mime:file.type,caption:description,data});
      pending = null;
      caption.value = ''; picker.value = ''; upload.disabled = true;
      photos.append(element('li',description));
      message('Original photo saved for this visit.');
    });
    upload.disabled = true;
    picker.onchange = () => {
      if (!picker.files.length) return;
      pending = {file:picker.files[0],id:crypto.randomUUID()};
      upload.disabled = false;
    };
    const submit = button('Sign restoration visit',async () => {
      if (pending) throw Error('Upload the selected photo before signing.');
      const values = forms.map(({area,material,moisture}) => {
        if (!area.value.trim() || !material.value.trim() || moisture.value==='' || !moisture.checkValidity()) {
          throw Error('Enter an area, material and valid moisture percentage for every reading.');
        }
        return {area:area.value.trim(),material:material.value.trim(),percent:moisture.valueAsNumber};
      });
      if (!actions.value.trim()) throw Error('Record the actions taken by this crew.');
      const payload = {loss:loss.id,visit:visit.id,expected:loss.revision,fieldRevision:visit.ownRevision,readings:values,
        actions:actions.value.trim(),resolved:taskRows.filter(row => row.box.checked).map(row => row.id),
        outstanding:outstanding.value.split('\n').map(line => line.trim()).filter(Boolean)};
      const accepted = await call('submit',{...payload,requestId:idFor(payload)});
      render(accepted);
      message('Visit signed. Readings, actions and originals are in the loss history.');
    },true);
    content.replaceChildren(element('h1',visit.scope),element('p',loss.place),element('h2','Moisture readings'),
      readings,button('Add reading',addReading),field('Actions taken',actions));
    if (taskRows.length) content.append(element('h2','Outstanding work'),...taskRows.map(row => row.node));
    content.append(field('New outstanding work',outstanding),element('p','Enter one item per line.'),
      field('Photo caption',caption),controls(take,picker,upload),photos,controls(submit,button('Back to loss',() => open(loss.id))));
  }

  function render(loss) {
    const pending = loss.tasks.filter(task => !task.resolved);
    const reviewArea = block(element('h2','Closeout'));
    if (loss.review) {
      reviewArea.append(element('p','Signed by ' + loss.review.by),element('p',loss.review.note));
      if (loss.role==='manager') {
        if (loss.deliveries.length) reviewArea.append(element('p','Closeout and originals sent through Records.'));
        else reviewArea.append(button('Send closeout to owner',async () => {
          await call('offer',{loss:loss.id});
          await open(loss.id);
          message('Owner delivery sent through Records.');
        },true));
      }
    } else if (loss.role==='manager') {
      const current = loss.visits.some(visit => !visit.signedAt && !visit.retired);
      if (pending.length || current || !loss.visits.some(visit => visit.signedAt)) {
        reviewArea.append(element('p','Closeout opens after all current visits and outstanding work are complete.'));
      } else {
        const note = textField('',4000);
        note.setAttribute('aria-label','Closeout decision');
        reviewArea.append(field('Closeout decision',note),button('Sign closeout',async () => {
          if (!note.value.trim()) throw Error('Record the closeout decision.');
          const payload = {loss:loss.id,expected:loss.revision,note:note.value.trim()};
          render(await call('close',{...payload,requestId:idFor(payload)}));
          message('Closeout signed.');
        },true));
      }
    }
    const outstanding = block(element('h2','Outstanding work'));
    if (!pending.length) outstanding.append(element('p','No outstanding work.'));
    for (const task of pending) outstanding.append(element('p',task.description));
    for (const task of loss.tasks.filter(row => row.resolved)) outstanding.append(element('p','Resolved: ' + task.description));
    content.replaceChildren(element('h1',loss.title),element('p',loss.place),
      element('p','Property Management work order WO-' + loss.source.number),element('p',loss.source.issue),outstanding,
      element('h2','Crew visits'),...loss.visits.map(visit => visitCard(loss,visit)));
    if (loss.role==='manager' && !loss.review) content.append(button('Assign a restoration visit',() => assignReport(loss)));
    content.append(reviewArea,button('Back to restoration',list));
  }

  async function open(id) {render(await call('open',{loss:id}));}
  return {list};
}

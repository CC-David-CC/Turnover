// node --test tests/turnover-workflow.test.mjs
// In-memory UI and queue only. No services, accounts, external images or dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {mount} from '../index.mjs';

class Element {
  constructor(tag) {
    this.tag=tag;this.children=[];this.dataset={};this.textContent='';this.listeners={};
    this.classList={add(){},remove(){}};
  }
  focus(){document.activeElement=this;}
  scrollIntoView(){this.scrolled=true;}
  async decode(){assert.match(this.src,/^data:image\/png;base64,/);}
  addEventListener(name,fn){
    const previous=this.listeners[name];this.listeners[name]=(...args)=>{previous?.(...args);return fn(...args);};
  }
  setAttribute(name,value){this[name]=value;}
  getAttribute(name){return this[name];}
  get childElementCount(){return this.children.length;}
  append(...nodes){this.children.push(...nodes);}
  prepend(...nodes){this.children=[...nodes,...this.children.filter(n=>!nodes.includes(n))];}
  replaceChildren(...nodes){this.children=nodes;}
  walk(){return [this,...this.children.flatMap(c=>c.walk())];}
  contains(n){return this.walk().includes(n);}
  querySelectorAll(tags){return this.walk().filter(n=>tags.split(',').includes(n.tag));}
}

let pending=[];
const database={transaction(){
  const tx={objectStore(){return {
    index(){return {getAll:subject=>({result:pending.filter(r=>r.subject===subject)})};},
    delete(id){pending=pending.filter(r=>r.id!==id);return {};},
  };}};
  queueMicrotask(()=>tx.oncomplete());return tx;
}};
globalThis.indexedDB={open(){const op={result:database};queueMicrotask(()=>op.onsuccess());return op;}};
globalThis.document={createElement:tag=>new Element(tag)};
globalThis.requestAnimationFrame=fn=>setImmediate(fn);

async function setup(t,{empty=false,failures=0,outbox=[],photos=[],allowImage=false}={}) {
  pending=outbox.slice();
  const events=new Map(),calls=[],prompts=[],controller=new AbortController();
  globalThis.window={
    addEventListener(key,fn){events.set(key,fn);},
    removeEventListener(key,fn){if(events.get(key)===fn)events.delete(key);},
  };
  let owner='example',confirm=()=>false;
  const sample={id:'one',unit:{propertyName:'Example',unitName:'Blue'},stage:'draft',revision:1,
    visit:{title:'Test'},role:'worker',history:[],revisits:[],photos,
    items:[{id:'item',room:'Kitchen',note:'Label',completion:'',closed:false,by:'Example'}]};
  async function request(op,data){
    calls.push(op);
    assert.equal(data.resource,'turnover');
    if(op==='list'&&failures-->0)throw Error('List unavailable');
    if(op==='list')return {entries:empty?[]:[sample]};
    if(op==='assignments'||op==='handoffs')return {entries:[]};
    if(op==='open'&&data.assignment===sample.id&&!empty)return sample;
    if(op==='photo'&&data.assignment===sample.id&&data.photo==='card'&&allowImage)
      return {mime:'image/png',data:'c2FtcGxl'};
    throw Error('Unexpected operation');
  }
  const view=mount({
    signal:controller.signal,
    storage:{signedInSubject:()=>owner,accountFileContext:async()=>({valid:()=>owner==='example',files:{request}})},
    ui:{confirm(text,options){prompts.push({text,options});return confirm();}},
  });
  await view.ready;
  function dispose(){controller.abort();view.dispose();}
  t.after(()=>{dispose();assert.equal(events.size,0);});
  const find=(tag,label)=>view.element.walk().find(n=>n.tag===tag&&n.textContent===label);
  const field=label=>find('label',label).children[0];
  const message=()=>view.element.walk().find(n=>n.role);
  async function click(label){const b=find('button',label);assert.ok(b,label);await b.listeners.click();}
  function unload(){
    let stopped=false;
    events.get('beforeunload')?.({preventDefault(){stopped=true;}});
    return stopped;
  }
  return {view,calls,prompts,events,find,field,click,unload,message,dispose,
    answer:fn=>{confirm=fn;},expire:()=>{owner='someone-else';}};
}

test('blank list explains the prerequisite, Refresh is clean',async t=>{
  const f=await setup(t,{empty:true});
  assert.ok(f.find('p','No assigned turnovers.'));
  assert.ok(f.view.element.walk().some(n=>/Field Service.*Refresh/.test(n.textContent)));
  await f.click('Refresh');
  assert.equal(f.calls.length,6);assert.equal(await f.view.requestClose(),true);
  assert.equal(f.unload(),false);assert.equal(f.prompts.length,0);
});

test('first list failure offers a direct retry, including a second failure',async t=>{
  const f=await setup(t,{failures:2});
  for(let i=0;i<2;i++){
    assert.equal(f.message().role,'alert');assert.equal(f.message().textContent,'List unavailable');
    assert.equal(f.find('p','No assigned turnovers.'),undefined);
    await f.click('Retry');
  }
  assert.equal(f.find('button','Retry'),undefined);
  assert.equal(f.message().textContent,'');assert.equal(f.field('Room').value,'');
  assert.deepEqual(f.calls,[...Array(3).fill(['list','assignments','handoffs']).flat(),'open']);
});

test('new free text, room shortcut and full reversion guard only changed fields',async t=>{
  const f=await setup(t);
  assert.equal(await f.view.requestClose(),true);
  await f.click('Kitchen');assert.equal(f.unload(),true);
  const count=f.calls.length;
  await f.click('Refresh');await f.click('Move-in condition');await f.click('Restoration');await f.click('Edit item');
  assert.equal(f.prompts.length,4);assert.equal(f.calls.length,count);
  f.field('Room').value='';f.field('Condition or issue').value='Draft';
  assert.equal(await f.view.requestClose({scope:'window'}),false);
  assert.equal(f.field('Condition or issue').value,'Draft');
  assert.equal(f.prompts.length,5);
  const {text,options}=f.prompts.at(-1);
  assert.equal(text,'Discard unsaved changes to this item?');
  assert.equal(options.cancelLabel,'Keep editing');assert.equal(options.confirmLabel,'Discard changes');
  assert.ok(options.danger);assert.equal(options.signal.aborted,false);
  f.field('Condition or issue').value='';
  assert.equal(f.unload(),false);assert.equal(await f.view.requestClose(),true);assert.equal(f.prompts.length,5);
});

test('room, note, work complete and completion inputs guard editing, explicit Cancel is clean',async t=>{
  const f=await setup(t);await f.click('Edit item');
  for(const name of ['Room','Condition or issue','Completion note','Work complete']){
    const field=f.field(name),key=name==='Work complete'?'checked':'value',before=field[key];
    field[key]=key==='checked'?!before:before+' draft';
    assert.equal(await f.view.requestClose({scope:'session'}),false);assert.equal(f.unload(),true);
    field[key]=before;assert.equal(await f.view.requestClose({scope:'session'}),true);
  }
  assert.equal(f.prompts.length,4);
  f.field('Work complete').checked=true;await f.click('Save item');
  assert.match(f.message().textContent,/completion note/);assert.equal(f.unload(),true);
  await f.click('Cancel');assert.equal(f.unload(),false);
  assert.equal(await f.view.requestClose(),true);assert.ok(f.find('p','Label'));
  assert.equal(f.prompts.length,4);assert.ok(!f.calls.includes('change'));
});

test('approval is scoped to unchanged field values and the same account',async t=>{
  const f=await setup(t);await f.click('Edit item');
  const note=f.field('Condition or issue');note.value='Draft';
  let finish;
  f.answer(()=>new Promise(resolve=>{finish=resolve;}));
  const decision=f.view.requestClose();
  assert.equal(await f.view.requestClose(),false);assert.equal(f.prompts.length,1);
  note.value='Another draft';finish(true);assert.equal(await decision,false);
  f.answer(()=>true);assert.equal(await f.view.requestClose(),true);
  assert.equal(note.value,'Another draft');
  f.answer(()=>{f.expire();return true;});assert.equal(await f.view.requestClose(),false);
  f.dispose();assert.equal(f.unload(),false);
});

test('confirmed Refresh never commits a draft',async t=>{
  const f=await setup(t);f.field('Condition or issue').value='Draft';
  f.answer(()=>true);await f.click('Refresh');
  assert.equal(f.prompts.length,1);assert.equal(f.field('Condition or issue').value,'');
  assert.equal(f.unload(),false);assert.ok(!f.calls.includes('change'));
});

test('the worker sees a live unsaved indicator, while validation errors remain available',async t=>{
  const f=await setup(t);
  const mark=()=>f.view.element.walk().find(n=>n.className==='turn-draft');
  const input=(name,v)=>{const field=f.field(name);field.value=v;field.listeners.input();};
  assert.equal(mark().textContent,'');assert.equal(mark().role,'status');
  f.message().textContent='Photo submitted.';
  await f.click('Kitchen');assert.equal(mark().textContent,'Unsaved item');
  assert.equal(f.message().textContent,'');
  input('Room','');assert.equal(mark().textContent,'');
  f.message().textContent='Open issue saved.';
  await f.click('Edit item');assert.equal(f.message().textContent,'');
  input('Condition or issue','Temporary change');assert.equal(mark().textContent,'Unsaved item');
  input('Condition or issue','Label');assert.equal(mark().textContent,'');
  f.field('Work complete').checked=true;f.field('Work complete').listeners.change();
  assert.equal(mark().textContent,'Unsaved item');
  await f.click('Save item');assert.match(f.message().textContent,/completion note/);
  input('Completion note','Example');assert.match(f.message().textContent,/completion note/);
  await f.click('Cancel');assert.equal(f.message().textContent,'');assert.equal(mark().textContent,'');
});

test('fit and full size reuse one fetched photo, then close returns focus to its opener',async t=>{
  const f=await setup(t,{allowImage:true,photos:[{id:'card',item:'item',kind:'before',at:'2026-01-02T00:00:00Z',by:'Example'}]});
  const opener=f.find('button','View before photo');
  await f.click('View before photo');await tick();
  const area=f.view.element.walk().find(n=>n.className==='turn-photo-area');
  assert.equal(document.activeElement,f.find('button','Close photo'));
  assert.equal(area.children[0].alt,'before photo · Kitchen');
  await f.click('Full size');await tick();assert.equal(area.dataset.full,'true');
  assert.equal(document.activeElement,area);assert.equal(area.tabIndex,0);
  await f.click('Fit photo');await tick();assert.equal(area.dataset.full,'false');
  assert.equal(document.activeElement,f.find('button','Full size'));
  await f.click('Close photo');await tick();
  assert.equal(document.activeElement,opener);assert.ok(!f.view.element.contains(area));
  assert.deepEqual(f.calls,['list','assignments','handoffs','open','photo']);
});

for(const key of ['digest','item','kind'])test('mismatched '+key+' stays queued without sending or deletion',async t=>{
  const blob=new Blob(['example']);
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())).toString('hex');
  const row={subject:'example',assignment:'one',id:'photo',blob,command:{item:'item',kind:'before'}};
  const info={id:'photo',item:'item',kind:'before',digest,[key]:'wrong'};
  const f=await setup(t,{outbox:[row],photos:[info]});
  await f.click('Retry photo');
  assert.deepEqual(pending,[row]);assert.equal(f.message().role,'alert');
  assert.match(f.message().textContent,/receipt does not match/);
  f.events.get('online')();assert.match(f.message().textContent,/receipt does not match/);
  assert.ok(!f.calls.includes('change'));assert.equal(await f.view.requestClose(),true);
  assert.equal(f.unload(),false);
  if(key==='digest'){
    info.digest=digest;await f.click('Retry photo');assert.equal(pending.length,0);
    assert.equal(f.message().textContent,'Photo submitted.');assert.ok(!f.calls.includes('change'));
  }
});

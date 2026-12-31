const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function mock() {
  const values = new Map([['ACCESS_CODE','demo'],['SONIOX_API_KEY','mock'],['SONIOX_FOLDER_ID','dir']]);
  const props = {deleteProperty:k=>values.delete(k),getProperty:k=>values.get(k), setProperty:(k,v)=>values.set(k,v), getKeys:()=>Array.from(values.keys())};
  const events = [];
  const ctx = vm.createContext({
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
    PropertiesService:{getScriptProperties:()=>props},
    CacheService:{getScriptCache:()=>({get:k=>values.get(k),put:(k,v)=>values.set(k,v)})},
    Utilities:{getUuid:()=> 'nonce',newBlob:text=>text},
    ScriptApp:{getService:()=>({getUrl:()=> 'https://example.org'})},
    DriveApp:{getFileById:()=>({getBlob:()=>({setName:()=> 'audio'})}),
      getFolderById:()=>({createFile:text=>{
        assert.match(text,/Bản chuẩn/);
        events.push('saved');
        return {getId:()=> 'txt'};
      }})}
  });
  for (const name of ['Core','Backend','Async'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..',name+'.js'),'utf8'),ctx);
  ctx.soniox = (url,method) => {
    events.push(method+' '+url);
    return {id:'remote',status:'completed',tokens:[{text:'OK',speaker:'1'}],api_key:'temporary'};
  };
  return {ctx,events};
}

test('access check and 20 requests per window',()=>{
  const {ctx,events} = mock();
  const call = accessCode => ctx.route({parameter:{},postData:{contents:JSON.stringify({action:'getTempKey',accessCode})}},true);
  assert.throws(()=>call('bad'),/DENIED/);
  for (let i=0;i<20;i++) assert.equal(call('demo').apiKey,'temporary');
  assert.throws(()=>call('demo'),/RATE_LIMIT/);
  assert.equal(events.length,20);
});

test('webhook validates token, saves first, cleans once',()=>{
  const {ctx,events} = mock();
  ctx.finalize({id:'meeting',audio:'audio',ext:'ogg',size:123,title:'Họp',startedAt:0},{});
  const hook = token => ctx.route({parameter:{action:'sonioxWebhook',sessionId:'meeting',token}},false);
  assert.throws(()=>hook('wrong'),/DENIED/);
  assert.equal(hook('nonce').status,'completed');
  ctx.checkPending();
  assert.deepEqual(events.slice(-3),['saved','delete /transcriptions/remote','delete /files/remote']);
  assert.throws(()=>hook('nonce'),/DENIED/);
});

test('timer retries cleanup after transient failure',()=>{
  const {ctx,events} = mock();
  ctx.save({id:'meeting',job:'job',remote:'file',standard:'txt',status:'cleanup'});
  const original = ctx.soniox;
  ctx.soniox = ()=>{throw Error('offline')};
  assert.throws(()=>ctx.poll(ctx.loadSession('meeting')),/offline/);
  ctx.soniox = original;
  ctx.checkPending();
  assert.equal(ctx.loadSession('meeting').status,'completed');
  assert.equal(events.length,2);
});
test('deleteSession protects active jobs, trashes only owned files and retires metadata',()=>{
  const {ctx,events} = mock();
  const base = '20261215 Demo';
  const trashed = [];
  const files = [' - live.txt','.txt','.ogg','.json',' - 2.txt'].map((suffix,i)=>({
    getId:()=>String(i), getName:()=>base+suffix, isTrashed:()=>trashed.includes(i),
    setTrashed:value=>{assert.equal(value,true);trashed.push(i)}
  }));
  ctx.folder = ()=>({getFiles:()=>{
    let n=0;
    return {hasNext:()=>n<files.length,next:()=>files[n++]};
  }});
  const s = {base,id:'a',live:'0',standard:'1',audio:'2',status:'pending',job:'job'};
  ctx.save(s);
  const remove = accessCode=>ctx.route({parameter:{},postData:{contents:JSON.stringify({
    action:'deleteSession',sessionId:'a',accessCode
  })}},true);
  assert.throws(()=>remove('wrong'),/DENIED/);
  for (const status of ['submitting','pending','cleanup']) {
    ctx.save({...s,status});
    assert.throws(()=>remove('demo'),/PROCESSING/);
  }
  assert.deepEqual(events,[]);
  assert.deepEqual(trashed,[]);
  ctx.save({...s,status:'failed'});
  assert.equal(remove('demo').deleted,true);
  assert.deepEqual(events,['delete /transcriptions/job']);
  assert.deepEqual(trashed,[0,1,2,3]);
  assert.equal(ctx.listSessions().length,1);
  assert.equal(ctx.listSessions()[0].base,base+' - 2');
  assert.throws(()=>ctx.loadSession('a'),/UNKNOWN_SESSION/);
});
test('balance checks access, caches only safe fields and handles permissions',()=>{
  const {ctx} = mock();
  const request = accessCode => ctx.doPost({parameter:{},postData:{contents:JSON.stringify({action:'getBalance',accessCode})}});
  ctx.ContentService = {MimeType:{JSON:1},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})};
  let status = 403, calls = 0;
  ctx.UrlFetchApp = {fetch:(url,options)=>{
    calls++;
    assert.equal(url,'https://api.soniox.com/v1/organization/balance');
    assert.equal(options.headers.Authorization,'Bearer mock');
    return {getResponseCode:()=>status,getContentText:()=>'{"available_balance_usd":"9.85","apiKey":"private"}'};
  }};
  assert.equal(request('bad').error,'DENIED');
  assert.match(request('demo').error,/console\.soniox\.com/);
  status = 200;
  const result = request('demo');
  assert.deepEqual(result,{ok:true,balanceUsd:9.85,hoursLeft:9.85/0.22,checkedAt:new Date(result.checkedAt).toISOString()});
  assert.deepEqual(request('demo'),result);
  assert.equal(calls,2);
});

function routine() {
  const {ctx} = mock();
  const props = ctx.PropertiesService.getScriptProperties();
  const file = {getId:()=> 'txt',getName:()=> '20261215 Họp.txt',getUrl:()=> 'link',
    getParents:()=>({next:()=>({getId:()=> 'dir'})}),isTrashed:()=>false,getLastUpdated:()=>2};
  const calls = [], delays = [], codes = [];
  ctx.DriveApp.getFolderById = ()=>({createFile:()=>file});
  ctx.Utilities.sleep = ms=>delays.push(ms);
  ctx.UrlFetchApp = {fetch:(url,options)=>{
    calls.push({url,options});
    return {getResponseCode:()=>codes.shift() || 200,getHeaders:()=>({'Retry-After':'8'}),
      getContentText:()=>JSON.stringify({claude_code_session_url:'session'})};
  }};
  props.setProperty('CLAUDE_TASK_URL','endpoint');
  props.setProperty('CLAUDE_TASK_TOKEN','mock');
  return {ctx,props,file,calls,delays,codes};
}

test('either missing property disables routine',()=>{
  for (const key of ['CLAUDE_TASK_URL','CLAUDE_TASK_TOKEN']) {
    const {ctx,file,props,calls} = routine();
    props.deleteProperty(key);
    ctx.notifyClaudeTask_(file);
    assert.equal(calls.length,0);
  }
});

test('standard save sends metadata once with routine headers',()=>{
  const {ctx,file,calls} = routine();
  const s = {id:'a',title:'Họp',base:'20261215 Họp',startedAt:'2026-12-15',durationMs:61000};
  ctx.writeText(s,[{text:'private',speaker:'1'}],false);
  ctx.notifyClaudeTask_(file);
  assert.equal(calls.length,1);
  const {url,options:o} = calls[0];
  assert.equal(url,'endpoint');
  assert.equal(o.method,'post');
  assert.equal(o.contentType,'application/json');
  assert.equal(o.muteHttpExceptions,true);
  assert.equal(o.headers.Authorization,'Bearer mock');
  assert.equal(o.headers['anthropic-version'],'2026-10-21');
  assert.equal(o.headers['anthropic-beta'],'experimental-cc-routine-2026-04-01');
  assert.deepEqual(JSON.parse(o.payload),{text:'Bản ghi mới từ GAH. Tên cuộc họp: Họp. Tệp: 20261215 Họp.txt. File ID: txt. Link: link. Thư mục Soniox ID: dir. Thời lượng: 1:01. Hãy đọc tệp này và viết biên bản nháp.'});
});

const fireUrl = 'https://api.anthropic.com/v1/claude_code/routines/trig_demo/fire';
const dummy = ['sk','ant','oat01','dummy'].join('-');

for (const diagnostic of [true,false]) {
  test('safe error logs, diagnostic=' + diagnostic,()=>{
    const {ctx,props,file} = routine();
    props.setProperty('CLAUDE_TASK_URL',' '+fireUrl+'\n');
    props.setProperty('CLAUDE_TASK_TOKEN','\nBearer  '+dummy+' \r');
    const logs = [], calls = [];
    ctx.console = {log:s=>logs.push(s)};
    ctx.UrlFetchApp.fetch = (url,o)=>{
      calls.push({url,o});
      return {getResponseCode:()=>diagnostic ? 503 : 403,
        getHeaders:()=>({Server:'edge','Content-Type':'json','CF-Ray':'ray','Request-ID':'id',
          'X-Request-ID':dummy,'Set-Cookie':'hidden'}),
        getContentText:()=>fireUrl+' '+dummy+' sk-ant-other '+'a'.repeat(900)};
    };
    if (diagnostic) ctx.diagnoseClaudeTask();
    else ctx.notifyClaudeTask_(file);
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,fireUrl);
    assert.equal(calls[0].o.headers.Authorization,'Bearer '+dummy);
    if (diagnostic) {
      assert.equal(calls[0].o.payload,'{"text":"Kiem tra ket noi GAH, khong can viet bien ban."}');
      assert.ok(logs.includes('Claude urlOK=true tokenOK=true tokenNormalized=true'));
    }
    assert.ok(!/sk-ant|hidden|https|dummy|other/.test(logs.join('')));
    for (const pair of ['server=edge','content-type=json','cf-ray=ray','request-id=id','x-request-id=[redacted]'])
      assert.ok(logs.includes('Claude '+pair));
    assert.equal(logs.find(s=>s.startsWith('Claude body=')).length,800+'Claude body='.length);
  });
}

test('diagnosis rejects malformed credentials before fetch',()=>{
  const {ctx,props,calls} = routine();
  for (const [url,token] of [[fireUrl+'?bad',dummy],[fireUrl,dummy+'\nmore'],[fireUrl,'invalid']]) {
    props.setProperty('CLAUDE_TASK_URL',url);
    props.setProperty('CLAUDE_TASK_TOKEN',token);
    ctx.diagnoseClaudeTask();
  }
  assert.equal(calls.length,0);
});

test('manual run ignores live and forces most recently updated standard',()=>{
  const {ctx,file,calls} = routine();
  const live = {...file,getName:()=> '20261215 Họp - live.txt',getLastUpdated:()=>3};
  ctx.notifyClaudeTask_(live,true);
  ctx.notifyClaudeTask_(file);
  const files = [file,live,{...file,getId:()=> 'old',getLastUpdated:()=>1}];
  ctx.DriveApp.getFolderById = ()=>({getFiles:()=>({hasNext:()=>files.length,next:()=>files.shift()})});
  ctx.testClaudeTask();
  assert.equal(calls.length,2);
  assert.equal(calls[0].options.payload,calls[1].options.payload);
});

test('bounded retries, only 200 recorded, network errors contained',()=>{
  const {ctx,file,codes,calls,delays,props} = routine();
  codes.push(429,503,500,401);
  ctx.notifyClaudeTask_(file);
  assert.deepEqual(delays,[8000,8000]);
  ctx.notifyClaudeTask_(file);
  assert.equal(calls.length,4);
  assert.equal(props.getProperty('CLAUDE_TASK_IDS'),undefined);
  ctx.UrlFetchApp.fetch = ()=>{throw Error('offline')};
  ctx.notifyClaudeTask_(file);
  assert.equal(props.getProperty('CLAUDE_TASK_IDS'),undefined);
});

test('uploaded audio uses standard pipeline and calls the routine once',()=>{
  const {ctx,file,calls} = routine();
  let text;
  ctx.DriveApp.getFolderById = ()=>({
    getId:()=> 'dir', getFiles:()=>({hasNext:()=>false}),
    createFile:body=>{ text = body; return file; }
  });
  ctx.ScriptApp.getOAuthToken = ()=> 'mock';
  const fetch = ctx.UrlFetchApp.fetch;
  ctx.UrlFetchApp.fetch = (url,options)=>{
    if (url.includes('/upload/')) return {getHeaders:()=>({Location:'mock'})};
    if (url.includes('/drive/')) return {getContentText:()=>JSON.stringify({
      parents:['dir'],name:'20261215 Họp.mp3',size:100,appProperties:{meeting:'nonce'}
    })};
    return fetch(url,options);
  };
  const send = body=>ctx.route({parameter:{},postData:{contents:JSON.stringify({...body,accessCode:'demo'})}},true);
  const start = {action:'startAudioUpload',type:'upload',title:'Họp',startedAt:'2026-12-14T18:00:00Z',durationMs:12000,size:100,ext:'mp3'};
  assert.throws(()=>send({...start,size:49000000}),/AUDIO_TOO_LARGE/);
  assert.throws(()=>send({...start,durationMs:18000001}),/INVALID_DURATION/);
  const {sessionId} = send(start);
  assert.equal(ctx.listSessions()[0].type,'upload');
  assert.throws(()=>send({sessionId,action:'saveTranscript'}),/INVALID_STATE/);
  send({sessionId,action:'finalizeSession',fileId:'audio'});
  ctx.checkPending();
  ctx.checkPending();
  assert.match(text,/Loại: Bản chuẩn Soniox async \(tệp tải lên\)/);
  assert.equal(ctx.loadSession(sessionId).live,undefined);
  assert.equal(ctx.loadSession(sessionId).status,'completed');
  assert.equal(calls.length,1);
});

function renameFixture(status = 'completed') {
  const {ctx} = mock();
  const base = '20261215 Cũ';
  const files = [' - live.txt','.txt','.ogg',' - Biên bản nháp.docx',' - 2 - Biên bản'].map((suffix,i)=>({
    name:base+suffix, text:'Tên cuộc họp: Cũ\r\nNội dung',
    getId:()=>String(i), getName(){return this.name}, isTrashed:()=>false,
    setName(name){this.name=name}, setContent(text){this.text=text},
    getBlob(){return {getDataAsString:()=>this.text}}
  }));
  ctx.DriveApp.getFolderById=id=>({getFiles(){
    const items = id==='dir' ? files.slice(0,3) : files.slice(3);
    return {hasNext:()=>items.length,next:()=>items.shift()};
  }});
  ctx.save({id:'m',base,title:'Cũ',status,ext:'ogg',live:'0',standard:status==='completed'?'1':undefined,
    audio:'2',startedAt:'2026-12-14T17:00:00.000Z'});
  const rename = newTitle=>ctx.route({parameter:{},postData:{contents:JSON.stringify({
    action:'renameSession',sessionId:'m',accessCode:'demo',newTitle
  })}},true);
  return {ctx,files,rename};
}

test('renameSession preserves IDs, day, transcript body and draft suffix',()=>{
  const {ctx,files,rename}=renameFixture();
  rename('Mới');
  assert.deepEqual(files.map(f=>f.name),['20261215 Mới - live.txt','20261215 Mới.txt',
    '20261215 Mới.ogg','20261215 Mới - Biên bản nháp.docx','20261215 Cũ - 2 - Biên bản']);
  for(const f of files.slice(0,2)) assert.equal(f.text,'Tên cuộc họp: Mới\r\nNội dung');
  assert.equal(ctx.listSessions()[0].base,'20261215 Mới');
  assert.equal(ctx.loadSession('m').audio,'2');
});
test('renameSession reserves other sessions even before upload',()=>{
  const {ctx,rename}=renameFixture();
  ctx.save({id:'other',base:'20261215 Mới'});
  assert.equal(rename('Mới').base,'20261215 Mới - 2');
  assert.throws(()=>rename('  /  '),/INVALID_TITLE/);
});
test('renameSession while pending supplies new name to writeText',()=>{
  const {ctx,files,rename}=renameFixture('pending');
  files.splice(1,1);
  rename('Sau họp');
  const s=ctx.loadSession('m');
  assert.equal(s.status,'pending');
  ctx.Utilities.newBlob=(text,type,name)=>({text,name});
  ctx.folder=()=>({createFile(blob){
    assert.equal(blob.name,'20261215 Sau họp.txt');
    assert.match(blob.text,/^Tên cuộc họp: Sau họp/);
    return {getId:()=> 'txt'};
  }});
  ctx.writeText(s,[],false);
});

test('acceptAudio verifies original upload identity and applies latest name',()=>{
  const {ctx,files,rename}=renameFixture('uploading');
  const s=ctx.loadSession('m');
  delete s.audio;
  files.splice(1,2);
  ctx.save({...s,uploadUrl:'mock',size:20});
  rename('Lần một');
  rename('Lần hai');
  let name='20261215 Cũ.ogg', owner='other';
  ctx.driveAuth=()=>({});
  ctx.folder=()=>({getId:()=> 'dir'});
  ctx.UrlFetchApp={fetch:()=>({getContentText:()=>JSON.stringify({
    parents:['dir'],name,size:20,appProperties:{meeting:owner}
  })})};
  ctx.DriveApp.getFileById=()=>({setName:value=>{name=value}});
  assert.throws(()=>ctx.acceptAudio(ctx.loadSession('m'),'a'),/INVALID_AUDIO/);
  owner='m';
  ctx.acceptAudio(ctx.loadSession('m'),'a');
  assert.equal(name,'20261215 Lần hai.ogg');
  assert.equal(ctx.loadSession('m').audio,'a');
});

test('summarize authenticates, bounds input and releases its own limiter before fetching',()=>{
  const {ctx}=mock();
  const request=fields=>ctx.route({parameter:{},postData:{contents:JSON.stringify({
    action:'summarize',accessCode:'demo',segment:'abc',...fields
  })}},true);
  assert.throws(()=>request({accessCode:'wrong'}),/DENIED/);
  assert.throws(()=>request(),/NOT_CONFIGURED/);
  ctx.HAIKU_CONFIG={url:'stub',secret:'test'};
  ctx.LockService.getScriptLock=()=>{throw Error('unexpected script lock')};
  let held=false;
  ctx.LockService.getUserLock=()=>({tryLock:()=>held=true,releaseLock:()=>held=false});
  ctx.UrlFetchApp={fetch:(url,options)=>{
    assert.equal(held,false);
    const data=JSON.parse(options.payload);
    if (data.mode) assert.deepEqual(data,{secret:'test',mode:'review',title:'demo',previous:null,transcript:'x'.repeat(125000)});
    else assert.equal(data.segment,'abc');
    assert.equal(data.secret,'test');
    assert.equal(data.accessCode,undefined);
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({ok:true,state:{},usd:0,ms:1})};
  }};
  assert.throws(()=>request({segment:'x'.repeat(25001)}),/INVALID_INPUT/);
  assert.throws(()=>request({context:'x'.repeat(2001)}),/INVALID_INPUT/);
  for(const transcript of ['',123,'x'.repeat(125001)])
    assert.throws(()=>request({review:true,transcript}),/INVALID_INPUT/);
  assert.equal(request({review:true,title:'demo',transcript:'x'.repeat(125000)}).ms,1);
  for(let i=1;i<60;i++)assert.equal(request().ms,1);
  assert.throws(()=>request(),/RATE_LIMIT/);
});

test('topics authenticates, validates and forwards only the topic fields',()=>{
  const {ctx}=mock();
  ctx.HAIKU_CONFIG={url:'stub',secret:'test'};
  ctx.LockService.getUserLock=()=>({tryLock:()=>true,releaseLock:()=>{}});
  const fields={title:'demo',previous:null,overlap:'',transcript:'x'};
  const request=extra=>ctx.route({parameter:{},postData:{contents:JSON.stringify({
    action:'summarize',accessCode:'demo',topics:true,...fields,...extra
  })}},true);
  assert.throws(()=>request({accessCode:'wrong'}),/DENIED/);
  for(const previous of [undefined,1,[],false,'x'])
    assert.throws(()=>request({previous}),/INVALID_INPUT/);
  for(const overlap of [null,1,'x'.repeat(6001)])
    assert.throws(()=>request({overlap}),/INVALID_INPUT/);
  for(const transcript of ['',1,'x'.repeat(125001)])
    assert.throws(()=>request({transcript}),/INVALID_INPUT/);
  const state={dang_ban:'',y:[]};
  let payload;
  ctx.UrlFetchApp={fetch:(_,options)=>{
    payload=JSON.parse(options.payload);
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({ok:true,s:state,usd:0,ms:2})};
  }};
  assert.deepEqual(JSON.parse(JSON.stringify(request({review:true}))),{s:state,usd:0,ms:2});
  assert.deepEqual(payload,{secret:'test',mode:'topics',...fields});
  const full={previous:state,overlap:'x'.repeat(6000),transcript:'x'.repeat(125000)};
  assert.equal(request(full).ms,2);
  assert.deepEqual(payload,{secret:'test',mode:'topics',...fields,...full});
  for(let i=2;i<60;i++) request({});
  assert.throws(()=>request({}),/RATE_LIMIT/);
});

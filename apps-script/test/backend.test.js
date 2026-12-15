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

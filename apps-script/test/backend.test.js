const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function mock() {
  const values = new Map([['ACCESS_CODE','demo'],['SONIOX_API_KEY','mock'],['SONIOX_FOLDER_ID','dir']]);
  const props = {getProperty:k=>values.get(k), setProperty:(k,v)=>values.set(k,v), getKeys:()=>Array.from(values.keys())};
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
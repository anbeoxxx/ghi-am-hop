const PROPS = PropertiesService.getScriptProperties();
const TERMS = 'SRC, foilstock, LME, CNPT, Stavian, SAP, Thantawan, CEDO, AA8011, AA8021, AA3003';
const TYPES = {webm:'audio/webm', ogg:'audio/ogg', m4a:'audio/mp4', mp4:'audio/mp4', mp3:'audio/mpeg', wav:'audio/wav',
  aac:'audio/aac', opus:'audio/ogg', amr:'audio/amr', flac:'audio/flac'};
const CHUNK = 5 * 1024 * 1024;

function check(ok, code) {
  if (!ok) throw Error(code);
}

function locked(fn) {
  const lock = LockService.getScriptLock();
  check(lock.tryLock(15000), 'BUSY');
  try { return fn(); } finally { lock.releaseLock(); }
}

function folder() {
  const id = PROPS.getProperty('SONIOX_FOLDER_ID');
  if (id) return DriveApp.getFolderById(id);
  const existing = DriveApp.getFoldersByName('Soniox');
  let dir;
  if (existing.hasNext()) {
    dir = existing.next();
    check(!existing.hasNext(), 'SET_FOLDER_ID');
  } else {
    const parents = DriveApp.getRootFolder().getFoldersByName('04. Ung dung');
    check(parents.hasNext(), 'SET_FOLDER_ID');
    dir = parents.next().createFolder('Soniox');
  }
  PROPS.setProperty('SONIOX_FOLDER_ID', dir.getId());
  return dir;
}

function save(s) {
  PROPS.setProperty('session:' + s.id, JSON.stringify(s));
}

function loadSession(id) {
  const s = JSON.parse(PROPS.getProperty('session:' + id) || 'null');
  check(s, 'UNKNOWN_SESSION');
  return s;
}

function sessions() {
  return PROPS.getKeys().filter(k => k.startsWith('session:')).map(k => loadSession(k.slice(8)));
}

function summary(s) {
  return {sessionId:s.id, base:s.base, type:s.type, status:s.status, live:s.live, standard:s.standard,
    audio:s.audio, offset:s.offset};
}

function listSessions() {
  const groups = new Map(sessions().map(s => [s.base, {sessionId:s.id, base:s.base, type:s.type, uploadExpires:s.uploadExpires, durationMs:s.durationMs, startedAt:s.startedAt, status:s.status}]));
  const files = folder().getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (f.isTrashed()) continue;
    const m = f.getName().match(/^(\d{8} .+)\.(txt|ogg|webm|m4a|mp4|mp3|wav|aac|opus|amr|flac)$/i);
    if (!m) continue;
    const txt = m[2].toLowerCase() === 'txt';
    const live = txt && m[1].endsWith(' - live') && !groups.has(m[1]);
    const base = live ? m[1].slice(0,-7) : m[1];
    const g = groups.get(base) || {base};
    g[txt ? (live ? 'live' : 'standard') : 'audio'] = f.getId();
    groups.set(base,g);
  }
  return Array.from(groups.values(), g => {
    if (g.type === 'upload' && g.status === 'uploading' && g.uploadExpires < Date.now()) g.status = 'failed';
    delete g.uploadExpires;
    if (!g.status) g.status = g.standard ? 'completed' : g.audio ? 'uploaded' : 'live';
    return g;
  });
}

function renameSession(id, newTitle) {
  check(typeof id === "string" && id, "UNKNOWN_SESSION");
  check(typeof newTitle === 'string', 'INVALID_TITLE');
  const title = cleanTitle(newTitle.trim()).trim();
  check(title.length <= 160 && !/ - live$/i.test(title), 'INVALID_TITLE');
  check(PROPS.getProperty('SONIOX_FOLDER_ID'), 'SET_FOLDER_ID');
  const list = listSessions();
  // Older Drive-only rows have no Script Properties entry. Resolve only IDs in this folder.
  let s;
  if (id.startsWith('drive:')) {
    const row = list.find(r => !r.sessionId && [r.live,r.standard,r.audio].includes(id.slice(6)));
    check(row, 'UNKNOWN_SESSION');
    id = Utilities.getUuid();
    s = Object.assign({id},row);
  } else s = loadSession(id);
  const old = s.base;
  const taken = new Set(list.filter(r => r.base !== old).map(r => r.base));
  const stem = old.slice(0,9) + title;
  let base = stem;
  for (let n = 2; taken.has(base) || taken.has(base+' - live'); n++) base = stem+' - '+n;
  const dir = folder();
  const parent = DriveApp.getFolderById('1hLhVuk3Wk-qsRDWPUMVckotc0eyPjlv_');
  const minutes = s.minutesFileId || s.minutesId || s.draftFileId || s.draftId || s.bienBanFileId || s.bienBanId;
  const sessionFiles = new Set(sessions().flatMap(r => [r.live,r.standard,r.audio]));
  const files = new Map();
  const drafts = [];
  for (const location of [dir,parent]) {
    const it = location.getFiles();
    while (it.hasNext()) {
      const file = it.next();
      if (file.isTrashed()) continue;
      const key = file.getId(), name = file.getName();
      if (location === dir) files.set(key,file);
      if (sessionFiles.has(key)) continue;
      const tail = name.slice(old.length);
      if (minutes ? key === minutes : name.startsWith(old) &&
          /^[\s_–—-]+bi[eê]n b[aả]n(?:$|[\s_.–—-])/i.test(tail)) {
        drafts.push([file, name.startsWith(old) ? tail : ' - Biên bản' + (name.match(/\.[^.]+$/) || [''])[0]]);
      }
    }
  }
  if (minutes) check(drafts.length, 'MINUTES_NOT_FOUND');
  const edits = [];
  for (const field of ['live','standard','audio']) {
    if (!s[field]) continue;
    const file = files.get(s[field]);
    check(file, 'FILE_NOT_FOUND');
    const suffix = field === 'audio' ? '.'+(s.ext || file.getName().split('.').pop()) :
      field === 'live' ? ' - live.txt' : '.txt';
    let content;
    if (field !== 'audio') {
      const text = file.getBlob().getDataAsString('UTF-8');
      check(/^\uFEFF?Tên cuộc họp:/i.test(text), 'INVALID_HEADER');
      content = text.replace(/^(\uFEFF?Tên cuộc họp:)[^\r\n]*/i, (_, label) => label+' '+title);
    }
    edits.push([file,suffix,content]);
  }
  for (const [file,suffix,content] of edits.concat(drafts)) {
    if (content !== undefined) file.setContent(content);
    file.setName(base+suffix);
  }
  if (s.uploadUrl && !s.audio && !s.uploadBase) s.uploadBase = old;
  Object.assign(s,{base,title});
  save(s);
  return {sessionId:id,base,title};
}

function deleteSession(id) {
  check(id,'UNKNOWN_SESSION');
  const s = loadSession(id);
  check(!['pending','cleanup','submitting'].includes(s.status),'PROCESSING');
  if (s.job || s.remote) cleanup(s);
  const ids = new Set([s.live,s.standard,s.audio,s.stateFileId].filter(Boolean));
  const files = folder().getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if ((!s.audio && s.ext && name === s.base+'.'+s.ext) || ids.has(file.getId()) || name === s.base+'.json' ||
        name === s.base+' - state.json') file.setTrashed(true);
  }
  PROPS.deleteProperty('session:'+id);
  return {deleted:true};
}

function createSession(b) {
  const upload = b.action === 'startAudioUpload' && b.type === 'upload';
  if (upload) {
    check(PROPS.getProperty('SONIOX_FOLDER_ID'), 'SET_FOLDER_ID');
    check(b.durationMs > 0, 'INVALID_DURATION');
  }
  const title = cleanTitle(b.title);
  if (upload && / - live$/i.test(title)) throw Error('INVALID_TITLE');
  const startedAt = new Date(b.startedAt || Date.now()).toISOString();
  const names = new Set();
  listSessions().forEach(g => {
    names.add(g.base);
    names.add(g.base + ' - live');
  });
  return {id:Utilities.getUuid(), type:upload ? 'upload' : undefined, title, startedAt, status:'new',
    base:uniqueBase(title,startedAt,names)};
}

function writeText(s, tokens, live) {
  const field = live ? 'live' : 'standard';
  const blob = Utilities.newBlob(transcript(s,tokens,live), 'text/plain',
    s.base + (live ? ' - live.txt' : '.txt'));
  const file = s[field] ? null : folder().createFile(blob);
  if (file) s[field] = file.getId();
  if (live && s.status === 'new') s.status = 'live';
  save(s);
  if (!live && file) notifyClaudeTask_(file, false, s);
  return summary(s);
}

function isStandardText_(name) {
  return /^\d{8} .+\.txt$/i.test(name) && !/ - live\.txt$/i.test(name);
}

// Both poll and the editor test run under locked().
function claudeConfig_() {
  const url = (PROPS.getProperty('CLAUDE_TASK_URL') || '').trim();
  const raw = PROPS.getProperty('CLAUDE_TASK_TOKEN') || '';
  const token = raw.trim().replace(/^Bearer(?:\s+|$)/i, '').trim();
  return {url, token, normalized:raw !== token};
}

function redactClaude_(value, token) {
  return String(value).split(token).join('[redacted]')
    .replace(/https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/(trig_[\w-]+)\/fire/g, '$1')
    .replace(/sk-ant[^\s"'<>]*/gi, '[redacted]');
}

function fireClaude_(url, token, text, diagnostic) {
  const response = UrlFetchApp.fetch(url, {
    method:'post', contentType:'application/json', muteHttpExceptions:true, followRedirects:false,
    headers:{Authorization:'Bearer ' + token, 'anthropic-version':'2026-10-21',
      'anthropic-beta':'experimental-cc-routine-2026-04-01'},
    payload:JSON.stringify({text})
  });
  const status = response.getResponseCode();
  console.log('Claude HTTP ' + status);
  if (diagnostic || status !== 200) {
    const headers = response.getHeaders();
    for (const key of Object.keys(headers)) {
      if (/^(server|content-type|cf-ray|request-id|x-request-id)$/i.test(key)) {
        console.log('Claude ' + key.toLowerCase() + '=' + redactClaude_(headers[key], token));
      }
    }
    console.log('Claude body=' + redactClaude_(response.getContentText(), token).slice(0,800));
  }
  return {response, status};
}

function diagnoseClaudeTask() {
  try {
    const {url, token, normalized} = claudeConfig_();
    const match = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/(trig_[A-Za-z0-9_-]+)\/fire$/.exec(url);
    const tokenOK = /^sk-ant-oat01-\S+$/.test(token);
    console.log('Claude urlOK=' + !!match + ' tokenOK=' + tokenOK + ' tokenNormalized=' + normalized);
    if (!match || !tokenOK) return;
    console.log('Claude routine=' + redactClaude_(match[1], token));
    fireClaude_(url, token, 'Kiem tra ket noi GAH, khong can viet bien ban.', true);
  } catch (_) {
    console.warn('Claude: lỗi khi kiểm tra kết nối');
  }
}

function notifyClaudeTask_(file, force, session) {
  try {
    const {url, token} = claudeConfig_();
    if (!url || !token) return console.log('Claude: chưa cấu hình');
    const name = file.getName();
    if (!isStandardText_(name)) return;
    const id = file.getId();
    const key = 'CLAUDE_TASK_IDS';
    const ids = JSON.parse(PROPS.getProperty(key) || '[]');
    if (!force && ids.includes(id)) return;
    const title = session && session.title || name.slice(9,-4);
    const duration = session && session.durationMs ? ' Thời lượng: ' + stamp(session.durationMs) + '.' : '';
    const text = 'Bản ghi mới từ GAH. Tên cuộc họp: ' + title + '. Tệp: ' + name +
      '. File ID: ' + id + '. Link: ' + file.getUrl() + '. Thư mục Soniox ID: ' +
      file.getParents().next().getId() + '.' + duration + ' Hãy đọc tệp này và viết biên bản nháp.';
    for (let attempt = 0; attempt < 3; attempt++) {
      const {response, status} = fireClaude_(url, token, text, false);
      if (status === 200) {
        const recent = ids.filter(x => x !== id).concat(id).slice(-200);
        // Drive IDs are ASCII. Stay below the per-property size limit.
        while (JSON.stringify(recent).length > 9000) recent.shift();
        PROPS.setProperty(key, JSON.stringify(recent));
        const link = JSON.parse(response.getContentText()).claude_code_session_url;
        if (link) console.log('Claude session_url ' + redactClaude_(link, token));
        return;
      }
      if (attempt === 2 || (status !== 429 && !(status >= 500 && status < 600))) return;
      const headers = response.getHeaders();
      const delay = Number(headers['Retry-After'] || headers['retry-after']) || 5;
      Utilities.sleep(1000 * Math.min(10, Math.max(5, delay)));
    }
  } catch (_) {
    console.warn('Claude: lỗi thông báo hoặc lưu kết quả');
  }
}

function testClaudeTask() {
  return locked(() => {
    const folderId = PROPS.getProperty('SONIOX_FOLDER_ID');
    const dirs = folderId ? null : DriveApp.getFoldersByName('Soniox');
    if (dirs && !dirs.hasNext()) return console.log('Không tìm thấy Soniox');
    const dir = dirs ? dirs.next() : DriveApp.getFolderById(folderId);
    if (dirs && dirs.hasNext()) return console.log('Cần đặt SONIOX_FOLDER_ID');
    const files = dir.getFiles();
    let latest;
    while (files.hasNext()) {
      const file = files.next();
      if (!file.isTrashed() && isStandardText_(file.getName()) &&
          (!latest || file.getLastUpdated() > latest.getLastUpdated())) latest = file;
    }
    if (!latest) return console.log('Không tìm thấy bản chính');
    notifyClaudeTask_(latest, true, sessions().find(s => s.standard === latest.getId()));
  });
}

function driveAuth() {
  return {Authorization:'Bearer ' + ScriptApp.getOAuthToken()};
}

function startUpload(s,b) {
  check(!s.audio && ['new','live','uploading'].includes(s.status), 'INVALID_STATE');
  check(Object.keys(TYPES).includes(b.ext) && Number.isSafeInteger(b.size) && b.size > 0, 'INVALID_AUDIO');
  if (s.type === 'upload') check(b.size < 49000000,'AUDIO_TOO_LARGE');
  if (!s.uploadUrl || b.restart === true) {
    const headers = driveAuth();
    headers['X-Upload-Content-Type'] = TYPES[b.ext];
    headers['X-Upload-Content-Length'] = String(b.size);
    const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', {
      method:'post', headers, contentType:'application/json', followRedirects:false,
      payload:JSON.stringify({name:s.base+'.'+b.ext, parents:[folder().getId()],
        mimeType:TYPES[b.ext], appProperties:{meeting:s.id}})
    });
    const h = r.getHeaders();
    delete s.uploadBase;
    s.uploadUrl = h.Location || h.location;
    check(s.uploadUrl, 'UPLOAD_FAILED');
    if (s.type === 'upload') s.uploadExpires = Date.now() + 3600000;
    Object.assign(s,{offset:0, size:b.size, ext:b.ext, status:'uploading'});
    save(s);
  }
  check(s.size === b.size && s.ext === b.ext,'UPLOAD_MISMATCH');
  return {sessionId:s.id, uploadUrl:s.uploadUrl, offset:s.offset};
}

function acceptAudio(s,id) {
  check(s.uploadUrl && /^[\w-]+$/.test(id), 'INVALID_AUDIO');
  const f = JSON.parse(UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+id+
    '?fields=parents,name,size,appProperties,trashed', {headers:driveAuth()}).getContentText());
  check(!f.trashed && f.parents.includes(folder().getId()) && (f.name === s.base+'.'+s.ext || (s.uploadBase && f.name === s.uploadBase+'.'+s.ext)) &&
    Number(f.size) === s.size && f.appProperties && f.appProperties.meeting === s.id,'INVALID_AUDIO');
  if (f.name !== s.base+'.'+s.ext) DriveApp.getFileById(id).setName(s.base+'.'+s.ext);
  delete s.uploadBase;
  delete s.uploadUrl;
  Object.assign(s,{audio:id,status:'uploaded',offset:s.size});
  save(s);
}

function uploadChunk(s,b) {
  check(s.uploadUrl && b.offset === s.offset && b.base64.length <= Math.ceil(CHUNK/3)*4,'INVALID_CHUNK');
  const bytes = Utilities.base64Decode(b.base64);
  check(bytes.length === Math.min(CHUNK,s.size-s.offset),'INVALID_CHUNK');
  const end = s.offset + bytes.length;
  const r = UrlFetchApp.fetch(s.uploadUrl,{method:'put',payload:bytes,contentType:TYPES[s.ext],
    headers:{'Content-Range':'bytes '+s.offset+'-'+(end-1)+'/'+s.size},
    followRedirects:false,muteHttpExceptions:true});
  if (r.getResponseCode() === 308) {
    const h = r.getHeaders();
    check((h.Range || h.range) === 'bytes=0-'+(end-1),'RESTART_UPLOAD');
    s.offset = end;
    save(s);
  } else {
    check([200,201].includes(r.getResponseCode()),'UPLOAD_FAILED');
    acceptAudio(s,JSON.parse(r.getContentText()).id);
  }
  return summary(s);
}

function tempKey() {
  const cache = CacheService.getScriptCache();
  const now = Date.now();
  const hits = JSON.parse(cache.get('keys') || '[]').filter(t => now-t < 600000);
  check(hits.length < 20,'RATE_LIMIT');
  cache.put('keys',JSON.stringify(hits.concat(now)),600);
  const result = soniox('/auth/temporary-api-key','post',
    {usage_type:'transcribe_websocket',expires_in_seconds:120,single_use:true});
  return {apiKey:result.api_key,expiresAt:result.expires_at,context:{terms:(PROPS.getProperty("CONTEXT_TERMS") ?? TERMS).split(",").map(t=>t.trim()).filter(Boolean)}};
}

const RECORDING_USD_PER_HOUR = 0.12 + 0.10;
const BALANCE_PERMISSION = 'API key chưa có quyền xem số dư - vào console.soniox.com cấp thêm quyền';

function getBalance() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('balance');
  if (cached) return JSON.parse(cached);
  const key = PROPS.getProperty('SONIOX_ORG_API_KEY') || PROPS.getProperty('SONIOX_API_KEY');
  check(key,'MISSING_API_KEY');
  const response = UrlFetchApp.fetch('https://api.soniox.com/v1/organization/balance', {
    method:'get', headers:{Authorization:'Bearer '+key}, muteHttpExceptions:true, followRedirects:false
  });
  const status = response.getResponseCode();
  check(status !== 403, BALANCE_PERMISSION);
  check(status !== 401, 'INVALID_API_KEY');
  check(status === 200, 'BALANCE_UNAVAILABLE');
  const raw = JSON.parse(response.getContentText()).available_balance_usd;
  const balanceUsd = Number(raw);
  check(typeof raw === 'string' && raw.trim() && Number.isFinite(balanceUsd),'INVALID_BALANCE');
  const result = {balanceUsd, hoursLeft:balanceUsd/RECORDING_USD_PER_HOUR, checkedAt:new Date().toISOString()};
  cache.put('balance',JSON.stringify(result),300);
  return result;
}

function summarize_(b) {
  check(typeof HAIKU_CONFIG !== 'undefined' && HAIKU_CONFIG.url && HAIKU_CONFIG.secret, 'NOT_CONFIGURED');
  const {title, state, segment, context = ''} = b;
  const {review, previous = null, transcript} = b;
  const {topics, overlap} = b;
  if (topics === true)
    check((b.previous === null || (previous && typeof previous === 'object' && !Array.isArray(previous))) &&
      typeof overlap === 'string' && overlap.length <= 6000 &&
      typeof transcript === 'string' && transcript.trim() && transcript.length <= 125000, 'INVALID_INPUT');
  else if (review === true)
    check(typeof transcript === 'string' && transcript.trim() && transcript.length <= 125000, 'INVALID_INPUT');
  else check(typeof segment === 'string' && segment.trim() && segment.length <= 25000 &&
    typeof context === 'string' && context.length <= 2000, 'INVALID_INPUT');
  const lock = LockService.getUserLock();
  check(lock.tryLock(100), 'BUSY');
  try {
    const cache = CacheService.getScriptCache();
    const now = Date.now();
    const hits = JSON.parse(cache.get('summaries') || '[]').filter(t => now-t < 600000);
    check(hits.length < 60, 'RATE_LIMIT');
    cache.put('summaries', JSON.stringify(hits.concat(now)), 600);
  } finally { lock.releaseLock(); }
  try {
    const response = UrlFetchApp.fetch(HAIKU_CONFIG.url, {
      method:'post', contentType:'application/json', muteHttpExceptions:true,
      payload:JSON.stringify(topics === true
        ? {secret:HAIKU_CONFIG.secret, mode:'topics', title, previous, overlap, transcript}
        : review === true
        ? {secret:HAIKU_CONFIG.secret, mode:'review', title, previous, transcript}
        : {secret:HAIKU_CONFIG.secret, title, state, context, segment})
    });
    const data = JSON.parse(response.getContentText());
    if (topics === true) {
      const summary = data.s || data.state;
      check(response.getResponseCode() === 200 && data.ok && summary, 'SUMMARY_FAILED');
      return {s:summary, usd:data.usd, ms:data.ms};
    }
    check(response.getResponseCode() === 200 && data.ok && data.state, 'SUMMARY_FAILED');
    return {state:data.state, usd:data.usd, ms:data.ms};
  } catch (_) { throw Error('SUMMARY_FAILED'); }
}

function route(e,post) {
  const q = e.parameter;
  if (q.action === 'sonioxWebhook') {
    return locked(() => {
      const s = loadSession(q.sessionId);
      check(s.secret && s.secret === q.token,'DENIED');
      return poll(s);
    });
  }
  check(post,'POST_REQUIRED');
  const b = JSON.parse(e.postData.contents);
  check(b.accessCode && b.accessCode === PROPS.getProperty('ACCESS_CODE'),'DENIED');
  if (b.action === 'summarize') return summarize_(b);
  return locked(() => routeLocked_(b));
}

function routeLocked_(b) {
  if (b.action === 'getTempKey') return tempKey();
  if (b.action === 'getBalance') return getBalance();
  if (b.action === 'listSessions') return {sessions:listSessions()};
  if (b.action === 'renameSession') return renameSession(b.sessionId,b.newTitle);
  if (b.action === 'deleteSession') return deleteSession(b.sessionId);
  const s = b.sessionId ? loadSession(b.sessionId) : createSession(b);
  if (b.durationMs != null) {
    check(Number.isFinite(b.durationMs) && b.durationMs >= 0 && b.durationMs <= 18000000,'INVALID_DURATION');
    s.durationMs = b.durationMs;
  }
  switch (b.action) {
    case 'saveTranscript': check(s.type !== 'upload','INVALID_STATE'); return writeText(s,b.tokens,true);
    case 'startAudioUpload': return startUpload(s,b);
    case 'uploadAudioChunk': return uploadChunk(s,b);
    case 'finalizeSession': return finalize(s,b);
    case 'getSessionStatus': check(b.sessionId,'UNKNOWN_SESSION'); return summary(s);
    default: throw Error('INVALID_ACTION');
  }
}

function respond(e,post) {
  let data;
  try { data = Object.assign({ok:true},route(e,post)); }
  catch (err) {
    data = {ok:false,error:err.message === BALANCE_PERMISSION || /^[A-Z_]+$/.test(err.message) ? err.message : 'REQUEST_FAILED'};
  }
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) { return respond(e,true); }
function doGet(e) { return respond(e,false); }

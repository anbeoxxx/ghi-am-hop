function soniox(path,method,body) {
  const key = PROPS.getProperty('SONIOX_API_KEY');
  check(key,'MISSING_KEY');
  const options = {method:method || 'get', headers:{Authorization:'Bearer '+key},
    muteHttpExceptions:true,followRedirects:false};
  if (body) {
    if (path === '/files') options.payload = body;
    else {
      options.contentType = 'application/json';
      options.payload = JSON.stringify(body);
    }
  }
  const r = UrlFetchApp.fetch('https://api.soniox.com/v1'+path,options);
  const code = r.getResponseCode();
  if (method === 'delete' && code === 404) return {};
  check(code >= 200 && code < 300,'SONIOX_FAILED');
  return JSON.parse(r.getContentText() || '{}');
}

function terms() {
  let value = PROPS.getProperty('CONTEXT_TERMS');
  if (value == null) {
    value = TERMS;
    PROPS.setProperty('CONTEXT_TERMS', value);
  }
  return value.split(',').map(t => t.trim()).filter(Boolean);
}

function finalize(s,b) {
  if (!s.audio) acceptAudio(s,b.fileId || '');
  if (s.job || s.standard || s.status === 'cleanup') return summary(s);
  const url = ScriptApp.getService().getUrl();
  check(url,'DEPLOY_REQUIRED');
  check(s.size < 49000000,'AUDIO_TOO_LARGE');
  if (!s.remote) {
    const blob = DriveApp.getFileById(s.audio).getBlob().setName(s.base+'.'+s.ext);
    s.remote = soniox('/files','post',{file:blob}).id;
    check(s.remote,'SONIOX_FAILED');
    s.status = 'submitting';
    save(s);
  }
  s.secret = Utilities.getUuid();
  const job = soniox('/transcriptions','post',{
    file_id:s.remote, model:'stt-async-v6',enable_speaker_diarization:true,
    language_hints:['vi','en'],context:{terms:terms()},
    webhook_url:url+'?action=sonioxWebhook&token='+s.secret+'&sessionId='+s.id
  });
  check(job.id,'SONIOX_FAILED');
  s.job = job.id;
  s.status = 'pending';
  save(s);
  return summary(s);
}

function cleanup(s) {
  if (s.job) {
    soniox('/transcriptions/'+s.job,'delete');
    delete s.job;
    save(s);
  }
  if (s.remote) soniox('/files/'+s.remote,'delete');
  delete s.remote;
  delete s.secret;
  s.status = s.standard ? 'completed' : 'failed';
  save(s);
}

function poll(s) {
  if (s.status === 'pending') {
    const path = '/transcriptions/'+s.job;
    const job = soniox(path);
    if (job.status === 'completed') {
      const result = soniox(path+'/transcript');
      check(Array.isArray(result.tokens),'NO_TRANSCRIPT');
      if (job.audio_duration_ms) s.durationMs = job.audio_duration_ms;
      writeText(s,result.tokens,false);
    } else if (job.status !== 'error' && job.status !== 'failed') return summary(s);
    s.status = 'cleanup';
    save(s);
  }
  if (s.status === 'cleanup') cleanup(s);
  return summary(s);
}

function checkPending() {
  for (const item of sessions()) {
    if (!['pending','cleanup','submitting'].includes(item.status)) continue;
    try {
      locked(() => {
        const s = loadSession(item.id);
        if (s.status === 'submitting') finalize(s,{});
        else poll(s);
      });
    } catch (err) { console.warn('Retry session ' + item.id); }
  }
}

function setupTriggers() {
  terms();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'checkPending'))
    ScriptApp.newTrigger('checkPending').timeBased().everyMinutes(5).create();
}
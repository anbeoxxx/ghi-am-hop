function cleanTitle(title) {
  const value = String(title || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '');
  if (!value.trim()) throw Error('INVALID_TITLE');
  return value;
}

function vietnam(instant) {
  const iso = new Date(new Date(instant).getTime() + 7 * 3600000).toISOString();
  return {day: iso.slice(0, 10).replace(/-/g, ''), time: iso.slice(11, 19)};
}

function uniqueBase(title, instant, taken) {
  const base = vietnam(instant).day + ' ' + cleanTitle(title);
  let name = base;
  for (let i = 2; taken.has(name) || taken.has(name + ' - live'); i++)
    name = base + ' - ' + i;
  return name;
}

function stamp(ms) {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function paragraphs(tokens) {
  const rows = [];
  for (const t of tokens) {
    if (t.is_final === false || !t.text || ['<end>', '<fin>'].includes(t.text)) continue;
    if (t.reconnect) { rows.push({reconnect:true,start:t.start_ms,text:t.text}); continue; }
    let row = rows[rows.length - 1];
    const speaker = String(t.speaker == null ? (row ? row.speaker : 1) : t.speaker);
    if (!row || row.reconnect || row.speaker !== speaker) {
      row = {speaker, start: t.start_ms || 0, text: ''};
      rows.push(row);
    }
    row.text += t.text;
  }
  return rows.filter(r => r.text.trim());
}

function transcript(session, tokens, live) {
  const rows = paragraphs(tokens);
  const when = vietnam(session.startedAt);
  const duration = session.durationMs || tokens.reduce((m,t) => Math.max(m,t.end_ms || 0),0);
  return [
    'Tên cuộc họp: ' + session.title,
    'Ngày: ' + when.day.replace(/(\d{4})(\d\d)(\d\d)/, '$3/$2/$1'),
    'Giờ bắt đầu: ' + when.time,
    'Thời lượng: ' + stamp(duration),
    'Số người nói: ' + new Set(rows.filter(r=>!r.reconnect).map(r => r.speaker)).size,
    'Loại: ' + (live ? 'Bản live' : 'Bản chuẩn Soniox async' + (session.type === 'upload' ? ' (tệp tải lên)' : '')), '',
    ...rows.map(r => r.reconnect ? '--- Nối lại lúc '+stamp(r.start)+' ---' : '[' + stamp(r.start) + '] Speaker ' + r.speaker + ': ' +
      r.text.trim().replace(/[\r\n]+/g, ' '))
  ].join('\n') + '\n';
}

if (typeof module !== 'undefined') module.exports = {vietnam, cleanTitle, uniqueBase, stamp, paragraphs, transcript};
const test = require('node:test');
const assert = require('node:assert/strict');
const {cleanTitle,uniqueBase,paragraphs,stamp,transcript} = require('../Core');
const date = '2026-12-15T18:30:00Z';
const tokens = [
  {text:'Chào',start_ms:0,end_ms:300,speaker:'1',is_final:true},
  {text:' An',start_ms:400,end_ms:600,speaker:'1',is_final:true},
  {text:' nháp',start_ms:700,end_ms:900,speaker:'1',is_final:false},
  {text:' Vâng',start_ms:7530000,end_ms:7530900,speaker:'2',is_final:true}
];
test('VN midnight',()=>assert.equal(uniqueBase('Họp',date,new Set()),'20261216 Họp'));
test('keep Unicode and spaces',()=>assert.equal(cleanTitle('A? B/  Đ:*'),'A B  Đ'));
test('collision',()=>assert.equal(uniqueBase('A',date,new Set(['20261216 A','20261216 A - 2'])),'20261216 A - 3'));
test('speaker turns',()=>assert.deepEqual(paragraphs(tokens).map(r=>r.text.trim()),['Chào An','Vâng']));
test('long minutes',()=>assert.equal(stamp(7530000),'125:30'));
test('header and transcript',()=>assert.equal(transcript({title:'Họp',startedAt:date},tokens,false),
  'Tên cuộc họp: Họp\nNgày: 16/12/2026\nGiờ bắt đầu: 01:30:00\nThời lượng: 125:30\nSố người nói: 2\nLoại: Bản chuẩn Soniox async\n\n[0:00] Speaker 1: Chào An\n[125:30] Speaker 2: Vâng\n'));
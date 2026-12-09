"use strict";
// Local-only Excel/CSV reader. No CDN, telemetry, or network requests.
window.masterFiles = (() => {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const string = v => String(v ?? '');
  const clean = v => string(v).trim();
  const key = v => clean(v).normalize('NFKC').toUpperCase();
  const utf = new TextDecoder('utf-8', {fatal:true});
  const children = (node,tag) => [...node.getElementsByTagNameNS(NS,tag)];
  function xml(bytes) {
    const doc = new DOMParser().parseFromString(utf.decode(bytes),'application/xml');
    if (doc.querySelector('parsererror') || doc.doctype) throw Error('Excel内のXMLを読み込めません。');
    return doc;
  }
  function archive(buffer) {
    const u = new Uint8Array(buffer), v = new DataView(buffer), files = new Map();
    let end = u.length-22;
    for (;end>=Math.max(0,u.length-65557);end--) if(v.getUint32(end,true)===0x06054b50 && end+22+v.getUint16(end+20,true)===u.length) break;
    if(end<Math.max(0,u.length-65557)) throw Error('正しい .xlsx ファイルを選択してください。');
    const count=v.getUint16(end+10,true); let p=v.getUint32(end+16,true), total=0;
    if(count>3000) throw Error('Excel内のファイル数が上限を超えています。');
    for(let i=0;i<count;i++) {
      if(p+46>u.length || v.getUint32(p,true)!==0x02014b50) throw Error('ExcelのZIP構造が不正です。');
      const method=v.getUint16(p+10,true), flags=v.getUint16(p+8,true), compressed=v.getUint32(p+20,true), size=v.getUint32(p+24,true), len=v.getUint16(p+28,true), extra=v.getUint16(p+30,true), comment=v.getUint16(p+32,true), offset=v.getUint32(p+42,true);
      if(p+46+len+extra+comment>u.length || flags&1 || size>100e6 || (total+=size)>150e6) throw Error('暗号化ファイルまたは展開サイズ上限を超えたExcelです。');
      const name=utf.decode(u.subarray(p+46,p+46+len));
      files.set(name,{method,compressed,size,offset}); p+=46+len+extra+comment;
    }
    return {names:[...files.keys()],async get(name) {
      const f=files.get(name); if(!f) return null;
      const o=f.offset; if(o+30>u.length||v.getUint32(o,true)!==0x04034b50) throw Error('ExcelのZIP構造が不正です。');
      const start=o+30+v.getUint16(o+26,true)+v.getUint16(o+28,true);
      if(start+f.compressed>u.length) throw Error('ExcelのZIPデータが不足しています。');
      const raw=u.subarray(start,start+f.compressed);
      if(f.method===0) {if(raw.length!==f.size) throw Error('Excelの展開サイズが一致しません。');return raw;}
      if(f.method!==8) throw Error('未対応のExcel圧縮方式です。');
      if(typeof DecompressionStream==='undefined') throw Error('このブラウザではExcelを展開できません。最新版のChrome/EdgeまたはCSVを使用してください。');
      const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      let length=0; const chunks=[];
      for(;;) {const {done,value}=await reader.read(); if(done) break;length+=value.length;if(length>f.size){await reader.cancel();throw Error('Excelの展開サイズが不正です。');}chunks.push(value);}
      if(length!==f.size) throw Error('Excelの展開サイズが一致しません。');
      const out=new Uint8Array(length);let n=0;for(const c of chunks){out.set(c,n);n+=c.length;}return out;
    }};
  }
  const colIndex = a => {let n=0;for(const ch of a) n=n*26+ch.charCodeAt(0)-64;return n-1;};
  function spreadsheetValue(c,shared,formats,date1904) {
    const type=c.getAttribute('t'), raw=children(c,'v')[0]?.textContent??'';
    if(type==='s') {const index=Number(raw);if(!Number.isInteger(index)||!shared[index]&&shared[index]!=='') throw Error('Excelの共有文字列が不正です。');return shared[index];}
    if(type==='inlineStr') return children(c,'t').map(x=>x.textContent).join('');
    if(type==='b') return raw==='1'?'TRUE':'FALSE';
    if(type==='e') return raw;
    if(!raw||type==='str'||type==='d') return raw;
    const style=formats[Number(c.getAttribute('s')||0)],n=Number(raw);
    if(Number.isFinite(n)&&style?.date) {
      const origin=date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,30);
      const millis=origin+Math.round(n*86400000), d=new Date(millis);
      if(Number.isFinite(d.valueOf())) {const s=d.toISOString();return style.time||n%1?s.slice(0,19).replace('T',' '):s.slice(0,10);}
    }
    if(style?.zeros && /^\d+$/.test(raw)) return raw.padStart(style.zeros,'0');
    return raw;
  }
  async function excel(file,kind) {
    const zip=archive(await file.arrayBuffer()),ss=await zip.get('xl/sharedStrings.xml'),st=await zip.get('xl/styles.xml'),wb=await zip.get('xl/workbook.xml');
    if(!wb) throw Error('Excelワークブックがありません。');
    const date1904=['1','true'].includes(children(xml(wb),'workbookPr')[0]?.getAttribute('date1904'));
    const shared=ss?children(xml(ss),'si').map(si=>children(si,'t').map(t=>t.textContent).join('')):[];
    const formats=[];
    if(st) {const doc=xml(st), custom=new Map(children(doc,'numFmt').map(x=>[Number(x.getAttribute('numFmtId')),x.getAttribute('formatCode')]));
      const xfs=children(doc,'cellXfs')[0];for(const xf of xfs?children(xfs,'xf'):[]) {const id=Number(xf.getAttribute('numFmtId')), code=custom.get(id)||'';
        const f=code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g,'');formats.push({date:(id>=14&&id<=22)||(id>=27&&id<=36)||(id>=45&&id<=47)||(id>=50&&id<=58)||/[ydhs]/i.test(f),time:[18,19,20,21,22,45,46,47].includes(id)||/[hs]/i.test(f),zeros:/^0+$/.test(code)?code.length:0});}}
    const paths=zip.names.filter(name=>/^xl\/worksheets\/[^/]+\.xml$/.test(name));
    const matched=[];
    for(const path of paths) {
      const bytes=await zip.get(path), doc=xml(bytes), source=children(doc,'row');
      let rows=[];
      for(const row of source) {
        const vals=[];for(const c of children(row,'c')) {const address=c.getAttribute('r')||'',match=address.match(/^([A-Z]+)\d+$/),i=match?colIndex(match[1]):vals.length;if(i>=256) throw Error('Excelの列数上限は256列です。');vals[i]=spreadsheetValue(c,shared,formats,date1904);}
        if(vals.some(v=>clean(v))) rows.push(Array.from({length:vals.length},(_,i)=>vals[i]??''));
        if(rows.length>20001) throw Error('1ファイルの上限は20,000件です。');
      }
      if(matches(rows[0],kind)) matched.push(rows);
    }
    if(matched.length!==1) throw Error(matched.length?'対象の見出しを含むシートが複数あります。1シートに分けてください。':'対象の見出しが見つかりません。顧客・法人ファイルの選択を確認してください。');
    return matched[0];
  }
  function matches(header,kind) {
    const h=(header||[]).map(clean);return kind==='customer'?h.includes('顧客名')&&h.includes('顧客コード'):h.includes('法人名')&&h.includes('法人コード')&&!h.includes('顧客名');
  }
  async function read(file,kind,encoding='auto') {
    if(!file||file.size>30e6) throw Error('30 MB以下のExcelまたはCSVを選択してください。');
    let rows;
    if(/\.xlsx$/i.test(file.name)) rows=await excel(file,kind);
    else if(/\.csv$/i.test(file.name)) {const bytes=await file.arrayBuffer();let csv; if(encoding==='sjis') csv=new TextDecoder('shift_jis',{fatal:true}).decode(bytes);else {try{csv=utf.decode(bytes);}catch(e){if(encoding==='utf8')throw Error('UTF-8として読み込めません。');csv=new TextDecoder('shift_jis',{fatal:true}).decode(bytes);}}rows=boardCsv.parse(csv);}
    else throw Error('.xlsx または .csv に対応しています。');
    const [header,...body]=rows;const headers=(header||[]).map(v=>clean(v).replace(/^\uFEFF/,''));
    if(!matches(headers,kind)) throw Error('顧客・法人ファイルの見出しを確認してください。');
    if(!body.length||body.length>20000||headers.length>256||headers.some(x=>!x)||new Set(headers).size!==headers.length) throw Error('見出しの空欄・重複、または明細数を確認してください（1〜20,000件）。');
    const idSet=new Set(),codes=new Set(), codeName=kind==='customer'?'顧客コード':'法人コード';
    const hasId=headers.includes('レコードID');
    const records=body.map((row,i)=>{
      if(row.length>headers.length&&row.slice(headers.length).some(clean)) throw Error(`${i+2}行目: 見出しより列数が多くなっています。`);
      const raw=Object.fromEntries(headers.map((h,j)=>[h,string(row[j]??'')]));const rid=clean(raw['レコードID']),code=clean(raw[codeName]);
      if(hasId){if(!rid||idSet.has(rid))throw Error(`${i+2}行目: レコードIDの空欄または重複があります。`);idSet.add(rid);}
      else {if(!code||codes.has(key(code)))throw Error(`${i+2}行目: レコードIDがない場合、コードは必須・重複不可です。`);codes.add(key(code));}
      return raw;
    });
    return {kind,headers,records};
  }
  function customerFields(raw) {
    const pick=(...names)=>names.find(x=>Object.hasOwn(raw,x))?clean(raw[names.find(x=>Object.hasOwn(raw,x))]):'';
    const rid=pick('レコードID');return {code:pick('顧客コード'),name:pick('顧客名')||`名称未設定（${rid||pick('顧客コード')}）`,group:pick('法人名','グループ'),corporationCode:pick('法人コード'),contact:pick('法人担当者','担当者'),email:pick('e-mail','メール'),phone:pick('電話番号','電話'),address:pick('住所')||['都道府県','市区郡','町名番地ビル名'].map(x=>pick(x)).join(''),carrier:pick('主な運送会社(▲運送／○○運輸　複数入力時は／で区分)','運送業者'),memo:pick('備考','注意事項'),sourceId:rid,raw};
  }
  const corpFields=raw=>({code:clean(raw['法人コード']),name:clean(raw['法人名'])||`名称未設定（${clean(raw['レコードID'])||clean(raw['法人コード'])}）`,sourceId:clean(raw['レコードID']),raw});
  function plan(existing,parsed) {
    const isCustomer=parsed.kind==='customer', map=isCustomer?customerFields:corpFields, fieldNames=isCustomer?['code','name','group','corporationCode','contact','email','phone','address','carrier','memo']:['code','name'];
    const items=existing.map(x=>({...x}));const byID=new Map(),byCode=new Map(), incomingCodes=new Map();
    for(const item of items){if(item.sourceId)byID.set(item.sourceId,item);if(item.code){const k=key(item.code);if(!byCode.has(k))byCode.set(k,[]);byCode.get(k).push(item);}}
    const incoming=parsed.records.map(map);for(const f of incoming)if(f.code)incomingCodes.set(key(f.code),(incomingCodes.get(key(f.code))||0)+1);
    let added=0,updated=0,unchanged=0;
    for(const f of incoming){const candidates=f.code?byCode.get(key(f.code))||[]:[];let old=f.sourceId?byID.get(f.sourceId):null;
      if(!old&&candidates.length===1&&incomingCodes.get(key(f.code))===1){const c=candidates[0];if(!f.sourceId||(!c.sourceId&&key(c.name)===key(f.name)))old=c;}
      if(!f.sourceId&&candidates.length>1)throw Error('既存マスターに重複コードがあります。レコードID付きのファイルで更新してください。');
      if(old){const next={...old,...f,sourceId:f.sourceId||old.sourceId||'',raw:{...(old.raw||{}),...f.raw}};
        // The original 9-column CSV must not erase source-only fields absent from the file.
        if(isCustomer&&!Object.hasOwn(f.raw,'法人コード'))next.corporationCode=old.corporationCode||'';
        if(isCustomer&&!Object.hasOwn(f.raw,'法人名')&&!Object.hasOwn(f.raw,'グループ'))next.group=old.group||'';
        if(fieldNames.every(k=>string(old[k])===string(next[k]))&&old.sourceId===next.sourceId&&JSON.stringify(old.raw)===JSON.stringify(next.raw)){unchanged++;}else {Object.assign(old,next);updated++;}
      } else {items.push({id:crypto.randomUUID(),...f});added++;}
    }
    return {items,added,updated,unchanged,missingCode:incoming.filter(x=>!x.code).length,duplicateCode:[...incomingCodes.values()].filter(v=>v>1).length,missingName:parsed.records.filter(x=>!clean(x[isCustomer?'顧客名':'法人名'])).length};
  }
  function links(customers,corporations) {
    const index=new Map();for(const c of corporations){if(!c.code)continue;const k=key(c.code);if(!index.has(k))index.set(k,[]);index.get(k).push(c);}
    let matched=0,missing=0,ambiguous=0,blank=0;
    for(const c of customers){const k=key(c.corporationCode),matches=index.get(k)||[];if(!k)blank++;else if(matches.length===1)matched++;else if(matches.length>1)ambiguous++;else missing++;}
    return {index,matched,missing,ambiguous,blank};
  }
  return {read,plan,links,key};
})();

"use strict";
(() => {
  const phases = ["見積作成中","見積回答待ち","受注","受付中","受付完了","入庫済","参考見積","失注"];
  const types = ["本体","盤面","枠","ゲージ","その他"];
  const activityTypes = ["電話","メール","訪問","出張報告","その他"];
  const lossReasons = ["価格差","競合に決定","条件・日程不一致","案件見送り","その他"];
  const yen = new Intl.NumberFormat("ja-JP",{style:"currency",currency:"JPY"});
  const number = new Intl.NumberFormat("ja-JP");
  const today = currentDay;
  const uid = () => crypto.randomUUID();
  const text = value => String(value ?? "").trim();
  const normalized = value => text(value).normalize("NFKC").toUpperCase();
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  const validMonth = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const amount = value => yen.format(value);
  let tab="pipeline";
  let month=today().slice(0,7);
  let inMonth=today().slice(0,7);
  let listMode=false;
  let role="sales";
  let carrierFilter="";
  let transportSearch="";
  let receiptDraft=null;
  let transportMonth=today().slice(0,7);
  let transportPeriod="pickup";
  let customerFilter="";
  let pipelineSearch="";
  let overdueOnly=false;
  let report="monthly";
  let caseMonth=today().slice(0,7);
  let reportPhase="",reportOwner="",reportCustomer="",reportFactory="";
  let lossMonth="",lossCustomer="",lossCompetitor="";
  let customerSearch="",corporationSearch="",customerCorpFilter="",customerPage=0,corporationPage=0;
  const pageSize=40;
  const selected = (items,key) => items.find(x=>x.id===key);
  const customer = (data,key) => selected(data.customers,key);
  const consultation = (data,key) => selected(data.cases,key);
  const customerName = (data,key) => customer(data,key)?.name ?? "顧客未登録";
  const received = (data,key) => data.receipts.filter(row=>row.caseId===key);
  const totalUnits = lines => lines.reduce((sum,row)=>sum+row.units,0);
  const quoteAmount = lines => lines.reduce((sum,row)=>sum+row.units*(row.rate+row.extra),0);
  const addedAmount = lines => lines.reduce((sum,row)=>sum+row.units*row.extra,0);
  const baseAmount = lines => quoteAmount(lines)-addedAmount(lines);
  const waiting = (row,d) => row.phase===phases[1] && row.quoted &&
    (!row.nextCheck||row.nextCheck<=today()) &&
    [row.quoted,row.moved,...(row.followups??[]).map(x=>formatter.format(new Date(x.at)))].sort().at(-1)<=shift(today(),-(d.settings?.followDays??14));
  const lossPhases = [phases[6],phases[7]];
  const checks = ["未確認","一致","要確認"];
  const operator = d => d.settings?.operator || "デモ担当";
  const isoMonth = value => value.slice(0,7);
  function data() {
    if (board.buyback) return prepareSettings(board.buyback);
    const day=today(), priceMonth=isoMonth(day);
    const customers=[
      {id:"bb-c1",code:"00101",name:"青葉ホール 東店",group:"青葉ホールグループ",contact:"営業窓口",email:"",phone:"",address:"架空市 東地区",carrier:"みなと運送（架空）",memo:"搬入口の利用時間を事前確認"},
      {id:"bb-c2",code:"00102",name:"青葉ホール 西店",group:"青葉ホールグループ",contact:"店舗窓口",email:"",phone:"",address:"架空市 西地区",carrier:"みなと運送（架空）",memo:""},
      {id:"bb-c3",code:"00201",name:"ひかりアミューズメント",group:"",contact:"営業窓口",email:"",phone:"",address:"見本市 中央地区",carrier:"",memo:""},
      {id:"bb-c4",code:"00301",name:"架空中央ホール",group:"",contact:"店舗窓口",email:"",phone:"",address:"見本市 北地区",carrier:"",memo:""},
      {id:"bb-c5",code:"00302",name:"架空南ホール",group:"",contact:"",email:"",phone:"",address:"",carrier:"",memo:""}
    ];
    const create=(index,site,title,phase,date,units,extra=0)=>({
      id:"bb-case-"+index,no:"B-"+(1000+index),customer:site,title,phase,created:date,moved:date,quoted:"",
      priceMonth,holder:"営業担当",memo:"",loss:"",competitor:"",gap:"",lossNote:"",
      lines:[{item:"デモ機種 A",type:types[0],units,rate:1800,extra}]
    });
    const cases=[
      {...create(1,"bb-c1","東店 本体の買取見積",phases[1],shift(day,-19),32,200),quoted:shift(day,-16)},
      create(2,"bb-c2","西店 撤去分の受付",phases[4],shift(day,-5),24,300),
      create(3,"bb-c3","中央倉庫 搬入分",phases[5],shift(day,-4),20,250),
      create(4,"bb-c1","東店 盤面の買取相談",phases[0],day,12),
      {...create(5,"bb-c4","過去の定期回収",phases[7],shift(day,-214),14),loss:lossReasons[3]}
    ];
    board.buyback={
      next:1006,customers,cases,
      prices:{[priceMonth]:{"本体":1800,"盤面":850,"その他":350}},
      activities:[
        {id:"bb-a1",customer:"bb-c1",caseId:cases[0].id,date:shift(day,-16),type:"メール",note:"見積を提出",nextDate:""},
        {id:"bb-a2",customer:"bb-c2",caseId:cases[1].id,date:shift(day,-2),type:"訪問",note:"搬入口を確認",nextDate:day},
        {id:"bb-a3",customer:"bb-c4",caseId:"",date:shift(day,-214),type:"訪問",note:"定期回収の確認",nextDate:""}
      ],
      receipts:[{caseId:cases[2].id,slip:"DEMO-101",line:"1",date:day,factory:"中央工場（架空）",item:"デモ機種 A",units:18}],
      transport:[{id:"bb-t1",caseId:cases[1].id,carrier:"みなと運送（架空）",pickup:shift(day,2),time:"10:00",address:"架空市 西地区",destination:"中央工場（架空）",load:"デモ機種 A・24台",fee:30000,driver:"",vehicle:"",phone:"",note:"搬入口で担当者に連絡"}]
    };
    persist();
    return prepareSettings(board.buyback);
  }
  function prepareSettings(d) {
    d.settings ??= {followDays:14,replyDays:7,operator:"デモ担当",from:"",office:"",acceptance:""};
    d.carriers ??= [...new Set([...d.customers.map(x=>x.carrier),...d.transport.map(x=>x.carrier)].filter(Boolean))]
      .map(name=>({id:uid(),name,fax:"",phone:"",contact:""}));
    d.notices ??= [];
    d.corporations ??= [];
    return d;
  }
  function button(label, action, className="") {
    const node=el("button",label,className);node.type="button";node.onclick=action;return node;
  }
  function caption(node,label) {node.setAttribute("aria-label",label);return node;}
  function container(className,...nodes) {const node=el("div",undefined,className);node.append(...nodes);return node;}
  function box(title,...nodes) {
    const section=el("section",undefined,"box bb-panel");section.append(el("h2",title),...nodes);return section;
  }
  function toolbar(title,...nodes) {return container("bb-toolbar",el("h2",title),container("bb-tools",...nodes));}
  function select(options,value) {
    const node=el("select");
    node.append(...options.map(([key,label])=>{const option=el("option",label);option.value=key;return option;}));
    node.value=value??"";
    return node;
  }
  function input(type,value="") {const node=el("input");node.type=type;node.value=value??"";return node;}
  const opts = list => list.map(x=>[x,x]);
  const customers = d => d.customers.map(x=>[x.id,x.code+"　"+x.name]);
  const cases = d => d.cases.map(x=>[x.id,x.no+"　"+x.title]);
  function table(labels,rows,empty="対象データはありません。") {
    const shell=caption(container("scroll"),"一覧表");shell.tabIndex=0;shell.setAttribute("role","region");
    const grid=el("table",undefined,"bb-table");
    const head=el("thead"), header=el("tr"), body=el("tbody");
    for (const title of labels) {const t=el("th",title);t.scope="col";header.append(t);}
    head.append(header);
    for (const cells of rows) {
      const row=el("tr");
      for (const cell of cells) {const td=el("td");if (cell && typeof cell==="object") td.append(cell);else td.textContent=cell??"";row.append(td);}
      body.append(row);
    }
    if (!rows.length) {const row=el("tr");const cell=el("td",empty,"bb-empty");cell.colSpan=labels.length;row.append(cell);body.append(row);}
    grid.append(head,body);shell.append(grid);return shell;
  }
  function save(message) {persist();renderBuyback();$("buyback-notice").textContent=message;}
  function changeTab(next) {
    if (next===tab) return;
    tab=next;$("buyback-notice").textContent="";renderBuyback();revealContent($("buyback-content"));
  }
  function showError(error,message) {error.textContent=message;}
  function integer(value,label,max=100000000) {
    if (!/^\d+$/.test(value) || Number(value)>max) throw new Error(label+"は0〜"+number.format(max)+"の整数を入力してください。");
    return Number(value);
  }
  function fields(specs) {
    const controls={};
    const grid=container("bb-fields");
    for (const [key,title,type,value,options,required] of specs) {
      const label=el("label",title);
      const field=type==="select"?select(options,value):type==="textarea"?el("textarea"):input(type,value);
      if (type==="textarea") field.value=value??"";
      if (type==="number") {field.min="0";field.step="1";}
      if (type==="text" || type==="textarea") field.maxLength=type==="text"?160:2000;
      field.required=Boolean(required);field.name=key;controls[key]=field;
      label.append(field);grid.append(label);
    }
    return {grid,controls,values:()=>Object.fromEntries(Object.entries(controls).map(([key,field])=>[key,text(field.value)]))};
  }
  function carrierSuggestions(d,field) {
    const list=el("datalist");list.id="buyback-carrier-names";
    list.append(...d.carriers.map(row=>{const option=el("option");option.value=row.name;return option;}));
    field.setAttribute("list",list.id);
    field.parentElement?.append(list);
  }
  function openForm(title,specs,commit,addContent) {
    const form=$("buyback-form"),dialog=$("buyback-editor");
    const heading=el("h2",title);heading.id="buyback-dialog-title";
    const {grid,controls,values}=fields(specs);
    const more=container("bb-stack");
    const error=caption(el("p",undefined,"sub"),"入力エラー");error.setAttribute("role","status");
    const submit=el("button","保存","primary");submit.type="submit";
    form.replaceChildren(heading,grid,more,error,container("actions",button("閉じる",()=>dialog.close()),submit));
    addContent?.(more,controls,submit);
    form.onsubmit=event=>{
      event.preventDefault();
      try {commit(values());dialog.close();}
      catch (issue) {showError(error,issue.message);}
    };
    if (!dialog.open) dialog.showModal();
  }
  const displayTime = value => value ? stamp.format(new Date(value)) : "記録なし";
  function caseHistory(record) {
    const section=container("bb-stack",el("h3","商談の変更履歴"));
    section.append(table(["更新日時","担当","変更項目"],(record.audit??[]).map(x=>[displayTime(x.at),x.operator,x.message])));
    if (record.quoteHistory?.length) section.append(table(["日時","担当","基準額","上乗せ","見積合計"],record.quoteHistory.map(x=>[
      displayTime(x.at),x.operator,amount(x.base),amount(x.extra),amount(x.total)
    ])));
    if (record.followups?.length) section.append(table(["催促メール送信日時","送信者","宛先"],record.followups.map(x=>[displayTime(x.at),x.operator,x.to])));
    return section;
  }
  async function withAttachmentStore(mode,request) {
    const db=await new Promise((resolve,reject)=>{
      const opening=indexedDB.open("buyback-attachments-v1",1);
      opening.onupgradeneeded=()=>{
        const store=opening.result.createObjectStore("files",{keyPath:"id"});
        store.createIndex("caseId","caseId");
      };
      opening.onsuccess=()=>resolve(opening.result);
      opening.onerror=()=>reject(opening.error);
    });
    try {
      return await new Promise((resolve,reject)=>{
        const transaction=db.transaction("files",mode);
        const result=request(transaction.objectStore("files"));
        transaction.oncomplete=()=>resolve(result.result);
        transaction.onabort=()=>reject(transaction.error);
        transaction.onerror=()=>reject(transaction.error);
      });
    } finally {db.close();}
  }
  function attachments(record,editable) {
    const status=el("p",undefined,"sub");
    status.setAttribute("role","status");
    const files=container("bb-tools");
    const section=container("bb-stack",el("h3","添付見積リスト"),files,status);
    if (!("indexedDB" in window)) {
      status.textContent="この環境ではブラウザ内の添付保存を利用できません。";
      return section;
    }
    const list=()=>withAttachmentStore("readonly",store=>store.index("caseId").getAll(record.id));
    const listFiles=async()=>{
      const entries=await list();
      files.replaceChildren(...entries.map(entry=>button(entry.name+" をダウンロード",()=>{
        const url=URL.createObjectURL(entry.file);
        const link=el("a");link.href=url;link.download=entry.name;link.click();
        setTimeout(()=>URL.revokeObjectURL(url),10000);
      })));
      status.textContent=entries.length?entries.length+"件をこのブラウザに保存しています。":"添付はまだありません。";
    };
    if (editable) {
      const picker=caption(input("file"),"添付する見積リスト");
      picker.accept=".xlsx,.xls,.csv,.pdf";
      const addFile=button("商談に添付",async()=>{
        const file=picker.files?.[0];
        if (!file || !/\.(xlsx?|csv|pdf)$/i.test(file.name) || file.size>10*1024*1024) {status.textContent="10 MB以下のExcel・CSV・PDFを選択してください。";return;}
        addFile.disabled=true;
        try {
          await withAttachmentStore("readwrite",store=>store.add({id:uid(),caseId:record.id,name:file.name,file}));
          picker.value="";
          await listFiles();
        } catch {status.textContent="添付を保存できませんでした。ブラウザの保存領域を確認してください。";}
        finally {addFile.disabled=false;}
      });
      section.append(container("bb-tools",picker,addFile));
    }
    listFiles().catch(()=>{status.textContent="添付を読み込めませんでした。";});
    return section;
  }
  function viewCase(d,record) {
    const account=customer(d,record.customer);
    const rows=received(d,record.id);
    const form=$("buyback-form"),dialog=$("buyback-editor");
    const heading=el("h2",record.no+"　"+record.title);heading.id="buyback-dialog-title";
    form.replaceChildren(heading,
      el("p",record.phase+"　"+(account?.code??"")+"　"+(account?.name??"")),
      el("p","顧客の注意事項　"+(account?.memo||"登録なし"),"bb-wrap"),
      el("p","予定 "+totalUnits(record.lines)+"台 ／ 累計入庫 "+totalUnits(rows)+"台　生番 "+(record.serialCheck??"未確認"),"sub"),
      table(["入庫日","工場","機種名","台数"],rows.map(x=>[x.date,x.factory,x.item,x.units])),
      attachments(record,false),button("閉じる",()=>dialog.close()));
    form.onsubmit=event=>event.preventDefault();
    if (!dialog.open) dialog.showModal();
  }
  function settings(d) {
    const draft=d.settings;
    const edit=()=>openForm("担当と通知の設定",[
      ["operator","操作担当名（デモ）","text",draft.operator,null,true],
      ["followDays","回答待ちの通知日数","number",draft.followDays,null,true],
      ["replyDays","催促メールの回答期限（暦日）","number",draft.replyDays,null,true],
      ["from","催促メールの送信元候補","email",draft.from],
      ["office","営業事務の共通宛先","email",draft.office],
      ["acceptance","受付通知の共通宛先","email",draft.acceptance],
      ["template","催促メール定型文","textarea",draft.template??mailTemplate]
    ],values=>{
      if (!values.operator) throw new Error("操作担当名を入力してください。");
      values.followDays=integer(values.followDays,"通知日数",365);
      values.replyDays=integer(values.replyDays,"回答期限",365);
      if (!values.followDays||!values.replyDays) throw new Error("日数は1日以上を指定してください。");
      Object.assign(draft,values);save("通知設定を保存しました。");
    },more=>more.append(el("p","差し込み項目　{{顧客名}} {{担当者}} {{商談名}} {{見積提出日}} {{回答期限}}","sub")));
    return container("bb-stack",toolbar("設定",button("通知設定を編集",edit,"primary")),
      box("設定内容",el("p","操作担当 "+draft.operator+" ／ 回答待ち "+draft.followDays+"日 ／ 回答期限 "+draft.replyDays+"日")),
      box("デモの通知",el("p","通知対象は画面に表示します。メールの自動配信と利用者認証は本番接続が必要です。","sub")));
  }
  function notices(d) {
    const overdue=d.cases.filter(x=>waiting(x,d));
    const dates=d.activities.filter(x=>x.nextDate===today());
    return container("bb-stack",
      box("見積アラート",table(["相談","担当／営業事務","操作"],overdue.map(x=>[x.no+"　"+x.title,[x.holderEmail,d.settings.office].filter(Boolean).join(" / ")||"宛先未設定",button("催促メールを作成",()=>emailDraft(d,x))]))),
      box("本日が次回予定日",table(["顧客","種別","内容"],dates.map(x=>[customerName(d,x.customer),x.type,x.note]))),
      box("受注・受付連絡",table(["日時","通知","操作"],d.notices.map(x=>[displayTime(x.at),x.message,button("連絡メールの下書き",()=>{
        const address=d.settings.acceptance;
        if (!address) {$("buyback-notice").textContent="設定で受付通知の共通宛先を登録してください。";return;}
        window.location.href="mailto:"+encodeURIComponent(address)+"?subject="+encodeURIComponent("受注・受付連絡")+"&body="+encodeURIComponent(x.message);
      })]))));
  }
  function editCustomer(d,record={}) {
    openForm(record.id?"顧客を編集":"顧客を登録",[
      ["code","顧客コード","text",record.code,null,!record.sourceId],["name","顧客名","text",record.name,null,true],
      ["group","親会社・グループ","text",record.group],["contact","ご担当者","text",record.contact],
      ["email","メール","email",record.email],["phone","電話","tel",record.phone],
      ["address","引取先住所","text",record.address],["carrier","既定の運送業者","text",record.carrier],
      ["memo","注意事項","textarea",record.memo]
    ],values=>{
      if ((!values.code&&!record.sourceId)||!values.name) throw new Error("顧客コードと顧客名を入力してください。");
      if (values.code && normalized(values.code)!==normalized(record.code) && d.customers.some(x=>x.id!==record.id&&normalized(x.code)===normalized(values.code))) throw new Error("その顧客コードは登録済みです。");
      if (record.id) Object.assign(record,values);
      else d.customers.push({id:uid(),...values});
      save("顧客を保存しました。");
    },(more,controls)=>carrierSuggestions(d,controls.carrier));
  }
  function editCase(d,record={},forCustomer="",copy=false) {
    if (role==="factory") {if(record.id) viewCase(d,record);return;}
    if (!d.customers.length) {editCustomer(d);return;}
    const saved=Boolean(record.id&&!copy);
    const current=copy?today():record.created??today();
    const initialCustomer=record.customer??(forCustomer||d.customers[0].id);
    const titleFor=(key,date)=>date.slice(2,7).replace("-",".")+" "+customerName(d,key);
    const previous=(key,filter)=>d.cases.filter(x=>x.id!==record.id && x.customer===key && filter(x)).sort((a,b)=>b.created.localeCompare(a.created)||b.no.localeCompare(a.no))[0];
    let readLines;
    let copyReviewed;
    const details=[
      ["customer","顧客","select",initialCustomer,customers(d),true],
      ["title","相談名","text",copy?record.title+"（複製）":record.title??titleFor(initialCustomer,current),null,true],
      ["phase","工程","select",copy?phases[0]:record.phase??phases[0],opts(phases),true],
      ["holder","担当営業","text",record.holder],["holderEmail","担当営業メール","email",record.holderEmail],
      ["factory","搬入先工場","text",record.factory],["carrier","運送業者（商談ごとに変更可）","text",record.carrier??customer(d,initialCustomer)?.carrier],
      ["created","相談日","date",current,null,true],
      ["quoted","見積提出日","date",copy?"":record.quoted],
      ["nextCheck","次回確認日（催促を延期）","date",copy?"":record.nextCheck],
      ["quoteCheck","見積通りの支払予定か","select",copy?"未確認":record.quoteCheck??"未確認",opts(checks)],
      ["serialCheck","生番チェック","select",copy?"未確認":record.serialCheck??"未確認",opts(checks)],
      ["priceMonth","単価適用月","month",record.priceMonth??isoMonth(today()),null,true],
      ["loss","失注理由","select",copy?"":record.loss??"",[["","選択なし"],...opts(lossReasons)]],
      ["competitor","競合名","text",copy?"":record.competitor],
      ["gap","金額差（円・任意）","number",copy?"":record.gap],
      ["lossNote","失注の補足","textarea",copy?"":record.lossNote],
      ["memo","相談メモ","textarea",record.memo]
    ];
    openForm(saved?record.no+"　買取相談を編集":copy?"買取相談を複製":"買取相談を登録",details,values=>{
      if (!values.title || !validDate(values.created) || !validMonth(values.priceMonth)) throw new Error("相談名・相談日・単価適用月を確認してください。");
      if (values.phase===phases[1] && !values.quoted) throw new Error("見積回答待ちにするには、見積提出日を入力してください。");
      if (values.quoted && (!validDate(values.quoted) || values.quoted<values.created || values.quoted>today())) throw new Error("見積提出日は相談日から今日の範囲で指定してください。");
      if (lossPhases.includes(values.phase) && !values.loss) throw new Error("失注・参考見積りの理由を選択してください。");
      if (values.nextCheck && (!validDate(values.nextCheck)||values.nextCheck<(values.quoted||values.created))) throw new Error("次回確認日は見積提出日または相談日以降に設定してください。");
      if (copy && !copyReviewed()) throw new Error("上乗せ額を確認し、確認欄にチェックを入れてください。");
      if (values.gap) values.gap=integer(values.gap,"金額差");
      if (saved && record.customer!==values.customer && (received(d,record.id).length || d.activities.some(x=>x.caseId===record.id) || d.transport.some(x=>x.caseId===record.id))) throw new Error("入庫・活動・運送依頼が紐づく相談は顧客を変更できません。");
      if (values.phase===phases[5] && (!saved || !received(d,record.id).length)) throw new Error("入庫済は「入庫・支払照合」のCSV取り込みで反映されます。");
      if (saved && received(d,record.id).length && values.phase!==phases[5]) throw new Error("入庫実績のある相談の工程は入庫済です。");
      const lines=readLines();
      const moved=!saved||record.phase!==values.phase?today():record.moved;
      const oldPhase=record.phase;
      const entry=saved?record:{id:uid(),no:"B-"+d.next++,author:operator(d)};
      const changed=!saved||JSON.stringify(record.lines)!==JSON.stringify(lines);
      const at=new Date().toISOString();
      if (changed) {
        entry.quoteHistory ??= [];
        entry.quoteHistory.unshift({at,operator:operator(d),base:baseAmount(lines),extra:addedAmount(lines),total:quoteAmount(lines)});
        if (saved) {values.quoteCheck="未確認";values.serialCheck="未確認";}
      }
      entry.audit ??= [];
      const changedLabels=details.filter(x=>values[x[0]]!==text(record[x[0]])).map(x=>x[1]);
      if (changed) changedLabels.push("見積明細");
      if (changedLabels.length) entry.audit.unshift({at,operator:operator(d),message:changedLabels.join("・")});
      if (oldPhase!==values.phase && [phases[2],phases[3]].includes(values.phase)) {
        d.notices.unshift({id:uid(),at,caseId:entry.id,operator:operator(d),type:"受注・受付連絡",message:values.title+" が「"+values.phase+"」になりました。"});
      }
      entry.updated=at;
      Object.assign(entry,values,{lines,moved});
      if (!saved) d.cases.unshift(entry);
      save(entry.no+" の買取相談を保存しました。");
    },(more,controls)=>{
      carrierSuggestions(d,controls.carrier);
      const heading=el("h3","見積明細");
      const totals=el("p");
      const rows=container("bb-lines");
      const active=[];
      let resetConfirmation=()=>{};
      const context=container("bb-stack");
      const quoteHints=el("p",undefined,"sub");
      const lossHint=el("p",undefined,"bb-wrap");
      const accountHint=el("p",undefined,"bb-wrap");
      const metadata=el("p",saved?"作成者 "+(record.author||"記録なし")+"　更新 "+displayTime(record.updated):"作成者 "+operator(d),"sub");
      context.append(accountHint,lossHint,quoteHints,metadata);
      more.append(context);
      function refreshHints() {
        const account=customer(d,controls.customer.value);
        accountHint.textContent="顧客の注意事項　"+(account?.memo||"登録なし");
        const lost=previous(controls.customer.value,x=>lossPhases.includes(x.phase));
        lossHint.hidden=!lost;
        lossHint.className="bb-wrap bb-alert";
        if (lost) lossHint.textContent="前回 "+lost.phase+"（"+lost.no+"）　"+(lost.loss||"理由未記入")+"　"+(lost.competitor||"")+(lost.gap!==""&&lost.gap!=null?"　金額差 "+amount(lost.gap):"");
        const prior=previous(controls.customer.value,x=>x.lines.length);
        quoteHints.textContent=prior?"前回単価の参照元　"+prior.no+"（機種名・形態を優先し、同じ形態も参照できます）":"前回単価がない形態には、月別基準単価を使います。";
      }
      const setDefaults=()=>{
        if (!saved&&!copy) controls.title.value=titleFor(controls.customer.value,controls.created.value||today());
        controls.carrier.value=customer(d,controls.customer.value)?.carrier??"";
        refreshHints();
        if (!saved&&!copy) for (const entry of active) refreshRate(entry);
      };
      controls.customer.onchange=setDefaults;
      controls.created.onchange=()=>{if(!saved&&!copy) controls.title.value=titleFor(controls.customer.value,controls.created.value||today());};
      refreshHints();
      const update=()=>{
        const lines=active.map(entry=>entry.values()).map(row=>({units:Number(row.units),rate:Number(row.rate),extra:Number(row.extra)}));
        totals.textContent="予定 "+number.format(totalUnits(lines))+"台　基準額 "+amount(baseAmount(lines))+"　上乗せ "+amount(addedAmount(lines))+"　見積合計 "+amount(quoteAmount(lines));
      };
      const monthRate=type=>d.prices[controls.priceMonth.value]?.[type];
      const rate=(type,item)=>{
        const prior=previous(controls.customer.value,x=>x.lines.some(line=>line.type===type));
        const matched=prior?.lines.find(line=>line.type===type&&normalized(line.item)===normalized(item))??prior?.lines.find(line=>line.type===type);
        return matched?.rate??monthRate(type);
      };
      function refreshRate(entry) {
        const next=rate(entry.controls.type.value,entry.controls.item.value);
        if (next!=null) entry.controls.rate.value=next;
        update();
      }
      const append=line=>{
        const entry=fields([
          ["item","機種名","text",line.item,null,true],["type","形態","select",line.type,opts(types),true],
          ["units","台数","number",line.units,null,true],["rate","単価（円）","number",line.rate??rate(line.type,line.item)??0,null,true],
          ["extra","上乗せ／台（円）","number",line.extra??0,null,true]
        ]);
        entry.grid.className="bb-line";
        entry.grid.append(button("削除",()=>{active.splice(active.indexOf(entry),1);entry.grid.remove();resetConfirmation();update();}));
        entry.controls.type.onchange=()=>refreshRate(entry);
        if (!saved&&!copy) entry.controls.item.onchange=()=>{
          const exact=previous(controls.customer.value,x=>x.lines.some(row=>row.type===entry.controls.type.value&&normalized(row.item)===normalized(entry.controls.item.value)));
          const matched=exact?.lines.find(row=>row.type===entry.controls.type.value&&normalized(row.item)===normalized(entry.controls.item.value));
          if (matched) {entry.controls.rate.value=matched.rate;update();}
        };
        entry.grid.oninput=update;
        active.push(entry);rows.append(entry.grid);update();
      };
      for (const line of (record.lines??[])) append(line);
      if (!active.length&&!saved) append({item:"",type:types[0],units:1});
      if (copy) {
        const keepLines=input("checkbox"),keepExtra=input("checkbox"),keepNotes=input("checkbox"),confirmed=input("checkbox");
        keepLines.checked=true;keepExtra.checked=true;keepNotes.checked=true;
        const tick=(label,field)=>{const node=el("label",label,"bb-check");node.prepend(field);return node;};
        const originalExtras=record.lines.map(x=>x.extra);
        const confirmation=container("bb-tools bb-alert",el("b","上乗せ額は要確認"),tick("上乗せ額を確認した",confirmed));
        copyReviewed=()=>confirmed.checked;
        resetConfirmation=()=>{confirmed.checked=false;};
        function reloadLines() {
          active.splice(0);rows.replaceChildren();
          if (keepLines.checked) for (const [index,line] of record.lines.entries()) append({...line,extra:keepExtra.checked?originalExtras[index]:0});
          if (!active.length) append({item:"",type:types[0],units:1});
          confirmed.checked=false;
        }
        keepLines.onchange=()=>{keepExtra.disabled=!keepLines.checked;reloadLines();};
        keepExtra.onchange=reloadLines;
        keepNotes.onchange=()=>{controls.memo.value=keepNotes.checked?record.memo??"":"";};
        rows.oninput=resetConfirmation;
        more.append(container("bb-tools",tick("明細・単価を複製",keepLines),tick("上乗せ額を複製",keepExtra),tick("相談メモを複製",keepNotes)),confirmation);
      }
      readLines=()=>active.map(entry=>{
        const row=entry.values();
        if (!row.item) throw new Error("機種名を入力してください。");
        const units=integer(row.units,"台数",100000);
        if (!units) throw new Error("台数は1以上を入力してください。");
        return {...row,units,rate:integer(row.rate,"単価",1000000),extra:integer(row.extra,"上乗せ",1000000)};
      });
      more.append(heading,el("p","試算は台数 ×（単価＋1台あたり上乗せ）です。保存した単価は、月別単価を変更しても維持します。","sub"),rows,
        container("bb-tools",button("＋ 明細行",()=>{append({item:"",type:types[0],units:1});resetConfirmation();}),button("選択月の単価を適用",()=>{
          for(const entry of active){const next=monthRate(entry.controls.type.value);if(next!=null) entry.controls.rate.value=next;}
          resetConfirmation();update();
        })),totals);
      if (saved) {
        more.append(container("bb-tools",button("この相談を複製",()=>editCase(d,record,"",true)),
          button("活動を記録",()=>editActivity(d,{},record.customer,record.id)),
          button("運送依頼を作成",()=>editTransport(d,{},record.id))));
        more.append(caseHistory(record),attachments(record,true));
        if (waiting(record,d)) more.append(button("催促メールを作成",()=>emailDraft(d,record),"primary"));
        if (record.quoted) more.append(button("催促メールの送信を記録",()=>logFollowup(d,record)));
        const activities=d.activities.filter(x=>x.caseId===record.id).sort((a,b)=>b.date.localeCompare(a.date));
        if (activities.length) more.append(el("h3","この相談の活動履歴"),table(["日付","種別","内容"],activities.map(a=>[a.date,a.type,a.note])));
      }
      update();
    });
  }
  const mailTemplate="{{顧客名}}\n{{担当者}} 様\n\nお世話になっております。\n{{見積提出日}}にお送りした「{{商談名}}」のお見積りについて、{{回答期限}}までにご確認状況をお知らせいただけますでしょうか。\nよろしくお願いいたします。";
  function emailDraft(d,record) {
    const account=customer(d,record.customer);
    const subject="【お見積りのご確認】"+record.title+"（"+record.no+"）";
    const template=d.settings.template||mailTemplate;
    const values={顧客名:account?.name??"",担当者:account?.contact||"ご担当者",見積提出日:record.quoted,商談名:record.title};
    const content=deadline=>template.replace(/{{([^}]+)}}/g,(match,key)=>key==="回答期限"?deadline:Object.hasOwn(values,key)?values[key]:match);
    const deadline=shift(today(),d.settings.replyDays);
    openForm("見積の催促メール",[
      ["to","宛先","email",account?.email,null,true],["subject","件名","text",subject,null,true],
      ["deadline","回答期限","date",deadline,null,true],["body","本文","textarea",content(deadline),null,true]
    ],draft=>{
      if (!draft.to||!draft.subject||!draft.body) throw new Error("宛先、件名、本文を入力してください。");
      window.location.href="mailto:"+encodeURIComponent(draft.to)+"?subject="+encodeURIComponent(draft.subject)+"&body="+encodeURIComponent(draft.body);
      $("buyback-notice").textContent="送信後は商談画面から送信記録を登録できます。";
    },(more,controls,submit)=>{
      controls.deadline.onchange=()=>{if(validDate(controls.deadline.value)) { controls.body.value=controls.body.value.replaceAll(controls.deadline.dataset.previous??deadline,controls.deadline.value);controls.deadline.dataset.previous=controls.deadline.value; }};
      submit.textContent="メールアプリで開く";
      more.append(el("p",(d.settings.from?"送信元候補 "+d.settings.from+"。":"")+"メールアプリで送信元を選び、宛先と本文を確認して送信してください。","sub"));
    });
  }
  function logFollowup(d,record) {
    const account=customer(d,record.customer);
    openForm(record.no+"　催促メールの送信記録",[
      ["to","実際の送信先","email",account?.email,null,true],
      ["operator","送信者","text",operator(d),null,true],
      ["sent","実際の送信日時","datetime-local",new Date(Date.now()+9*60*60*1000).toISOString().slice(0,16),null,true]
    ],values=>{
      if (!values.to||!values.operator||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(values.sent)) throw new Error("送信先、送信者、送信日時を入力してください。");
      const sent=new Date(values.sent+"+09:00");
      if (!Number.isFinite(sent.valueOf())||sent>Date.now()) throw new Error("送信日時が未来になっています。");
      record.followups ??= [];
      record.followups.unshift({at:sent.toISOString(),operator:values.operator,to:values.to});
      save("催促メールの送信記録を保存しました。");
    },more=>more.append(el("p","実際にメールを送信した後に登録してください。時刻は日本時間です。","sub")));
  }
  function editActivity(d,record={},customerId="",caseId="") {
    if (!d.customers.length) {editCustomer(d);return;}
    openForm(record.id?"活動を編集":"活動を記録",[
      ["customer","顧客","select",record.customer??(customerId||d.customers[0].id),customers(d),true],
      ["caseId","相談（任意）","select",record.caseId??caseId,[["","指定なし"],...cases(d)]],
      ["date","活動日","date",record.date??today(),null,true],["type","種別","select",record.type??activityTypes[0],opts(activityTypes),true],
      ["owner","担当","text",record.owner??operator(d)],["nextDate","次回予定日","date",record.nextDate],["note","活動内容","textarea",record.note,null,true]
    ],values=>{
      if (!values.note || !validDate(values.date) || values.date>today()) throw new Error("活動内容と、今日以前の活動日を入力してください。");
      if (values.nextDate&&(!validDate(values.nextDate)||values.nextDate<values.date)) throw new Error("次回予定日は活動日以降の日付を指定してください。");
      if (values.caseId && consultation(d,values.caseId)?.customer!==values.customer) throw new Error("相談の顧客と一致させてください。");
      if (record.id) Object.assign(record,values);
      else d.activities.push({id:uid(),...values});
      save("活動を保存しました。");
    });
  }
  function pipeline(d) {
    const stage=container("bb-stack");
    const query=caption(input("search",pipelineSearch),"相談番号・相談名で検索");
    query.placeholder="相談番号・相談名・顧客名";
    const scope=caption(select([["","全顧客"],...customers(d)],customerFilter),"顧客で絞り込み");
    const alertCount=d.cases.filter(row=>waiting(row,d)).length;
    const follow=button(d.settings.followDays+"日以上回答待ち "+alertCount+"件",()=>{overdueOnly=!overdueOnly;renderBuyback();},"bb-alert");
    follow.setAttribute("aria-pressed",String(overdueOnly));
    const switchMode=button(listMode?"ボード表示":"一覧表示",()=>{listMode=!listMode;renderBuyback();});
    stage.append(toolbar(listMode?"買取一覧":"買取ボード",switchMode,button("＋ 相談を登録",()=>editCase(d,{},customerFilter),"primary")),
      container("bb-tools bb-metrics",query,scope,follow));
    const body=caption(container("bb-board"),"工程別の買取相談");body.tabIndex=0;body.setAttribute("role","region");
    function fill() {
      const visible=d.cases.filter(row=>(!customerFilter||row.customer===customerFilter)&&(!overdueOnly||waiting(row,d))&&
        normalized([row.no,row.title,customerName(d,row.customer),customer(d,row.customer)?.code].join(" ")).includes(normalized(pipelineSearch)));
      if (listMode) {
        body.className="";
        body.replaceChildren(table(["相談番号・商談名","顧客","工程","台数","担当","搬入先工場"],visible.map(x=>[
          button(x.no+"　"+x.title,()=>editCase(d,x),"link"),customerName(d,x.customer),x.phase,totalUnits(x.lines),x.holder,x.factory
        ])));
        return;
      }
      body.replaceChildren(...(overdueOnly?[phases[1]]:phases).map(phase=>{
        const matching=visible.filter(row=>row.phase===phase);
        const lane=container("bb-lane",el("h3",phase+"　"+matching.length+"件"),el("p",number.format(matching.reduce((n,x)=>n+totalUnits(x.lines),0))+"台","sub"));
        for (const row of matching) {
          const card=container("box bb-card"+(waiting(row,d)?" bb-alert":""),
            button(row.title,()=>editCase(d,row),"link"),
            el("span",row.no+"　"+customerName(d,row.customer),"sub"),
            el("span",number.format(totalUnits(row.lines))+"台"),
            el("span",row.quoted?"提出 "+row.quoted:"相談 "+row.created,"sub"));
          if (waiting(row,d)) card.append(button("催促メールを作成",()=>emailDraft(d,row)));
          lane.append(card);
        }
        return lane;
      }));
    }
    query.oninput=()=>{pipelineSearch=query.value;fill();};
    scope.onchange=()=>{customerFilter=scope.value;fill();};
    fill();stage.append(body);return stage;
  }
  function rawDetails(record) {
    const details=el("details",undefined,"bb-source");details.append(el("summary","取込元の全項目（"+Object.keys(record.raw||{}).length+"項目）"));
    details.addEventListener("toggle",()=>{if(details.open&&details.children.length===1)details.append(table(["項目","取込元の値"],Object.entries(record.raw||{})));});return details;
  }
  function pageControls(total,page,onChange) {
    const pages=Math.max(1,Math.ceil(total/pageSize));const prev=button("前へ",()=>onChange(page-1)),next=button("次へ",()=>onChange(page+1));prev.disabled=page<=0;next.disabled=page>=pages-1;
    return container("bb-tools bb-pagination",el("span",number.format(total)+"件 ／ "+(page+1)+" / "+pages+"ページ","sub"),prev,next);
  }
  function customerMaster(d) {
    const search=caption(input("search",customerSearch),"顧客コード・顧客名・法人を検索");search.placeholder="コード・顧客名・法人名・住所・電話";
    const output=container("bb-stack");const linkData=masterFiles.links(d.customers,d.corporations);const codeCounts=new Map();for(const c of d.customers)if(c.code)codeCounts.set(normalized(c.code),(codeCounts.get(normalized(c.code))||0)+1);
    function fill() {
      const q=normalized(customerSearch);const accounts=d.customers.filter(x=>(!customerCorpFilter||masterFiles.key(x.corporationCode)===masterFiles.key(customerCorpFilter))&&normalized([x.code,x.name,x.group,x.corporationCode,x.address,x.phone,x.raw?.["営業担当"]].join(" ")).includes(q));
      customerPage=Math.min(customerPage,Math.max(0,Math.ceil(accounts.length/pageSize)-1));
      const pager=()=>pageControls(accounts.length,customerPage,p=>{customerPage=p;fill();});output.replaceChildren(pager());
      for (const record of accounts.slice(customerPage*pageSize,(customerPage+1)*pageSize)) {
        const details=el("details",undefined,"box bb-panel bb-master-card");const related=d.cases.filter(x=>x.customer===record.id);
        const corporations=linkData.index.get(masterFiles.key(record.corporationCode))||[],corp=corporations.length===1?corporations[0]:null;
        const issues=[!record.code?"顧客コード未入力":codeCounts.get(normalized(record.code))>1?"顧客コード重複":"",record.corporationCode&&!corp?corporations.length>1?"法人コード重複":"法人未登録":""].filter(Boolean);
        details.append(el("summary",[record.code||"コードなし",record.name,"相談 "+related.length+"件"].join("　")));
        const body=container("bb-stack");details.append(body);details.addEventListener("toggle",()=>{if(!details.open||body.children.length)return;
          const log=d.activities.filter(x=>x.customer===record.id).sort((a,b)=>b.date.localeCompare(a.date));
          body.append(el("p",[corp?"法人："+corp.name:record.group,record.corporationCode?"法人コード："+record.corporationCode:"",record.contact,record.phone,record.email,record.address,record.memo].filter(Boolean).join("　"),"sub"),
            ...(issues.length?[el("p",issues.join(" ／ "),"sub bb-alert")]:[]),container("bb-tools",button("顧客を編集",()=>editCustomer(d,record)),button("＋ 相談",()=>editCase(d,{},record.id)),button("＋ 活動",()=>editActivity(d,{},record.id)),...(corp?[button("法人の詳細",()=>{corporationSearch=corp.sourceId||corp.code;corporationPage=0;changeTab("corporations");})]:[])),
            ...(record.raw?[rawDetails(record)]:[]),table(["相談番号・相談名","工程"],related.map(x=>[button(x.no+"　"+x.title,()=>editCase(d,x),"link"),x.phase]),"相談はまだありません。"),
            table(["活動日","種別","内容","次回予定"],log.map(x=>[button(x.date,()=>editActivity(d,x),"link"),x.type,x.note,x.nextDate]),"活動履歴はまだありません。"),
            table(["入庫日","相談番号","工場","台数"],d.receipts.filter(x=>consultation(d,x.caseId)?.customer===record.id).map(x=>[x.date,consultation(d,x.caseId)?.no,x.factory,x.units]),"入庫実績はまだありません。"));
        });output.append(details);
      }
      if (!accounts.length) output.append(el("p","該当する顧客はありません。","sub"));else output.append(pager());
    }
    search.oninput=()=>{customerSearch=search.value;customerPage=0;fill();};
    fill();return container("bb-stack",toolbar("顧客マスター",button("Excel・CSV取込",()=>changeTab("masters")),button("＋ 顧客を登録",()=>editCustomer(d),"primary")),...(customerCorpFilter?[container("bb-tools",el("span","法人コード："+customerCorpFilter,"sub"),button("法人絞り込みを解除",()=>{customerCorpFilter="";customerPage=0;renderBuyback();}))]:[]),search,output);
  }
  function corporationMaster(d){
    const search=caption(input("search",corporationSearch),"法人コード・法人名で検索");search.placeholder="法人コード・法人名";const output=container("bb-stack");
    const counts=new Map();for(const c of d.customers)if(c.corporationCode){const k=masterFiles.key(c.corporationCode);counts.set(k,(counts.get(k)||0)+1);}
    const lookup=masterFiles.links(d.customers,d.corporations);
    const fill=()=>{const q=normalized(corporationSearch),rows=d.corporations.filter(x=>normalized([x.code,x.name,x.sourceId].join(" ")).includes(q));corporationPage=Math.min(corporationPage,Math.max(0,Math.ceil(rows.length/pageSize)-1));const pager=()=>pageControls(rows.length,corporationPage,p=>{corporationPage=p;fill();});output.replaceChildren(pager());
      for(const c of rows.slice(corporationPage*pageSize,(corporationPage+1)*pageSize)){const k=masterFiles.key(c.code),valid=k&&(lookup.index.get(k)||[]).length===1;const details=el("details",undefined,"box bb-panel bb-master-card");details.append(el("summary",[c.code||"コードなし",c.name,valid?"顧客 "+(counts.get(k)||0)+"件":c.code?"法人コード重複":"法人コード未入力"].join("　")),rawDetails(c));
        if(valid&&counts.get(k))details.append(button("関連顧客を表示",()=>{customerCorpFilter=c.code;customerSearch="";customerPage=0;changeTab("customers");}));output.append(details);}
      if(!rows.length)output.append(el("p","法人データがありません。Excel・CSV取込から登録できます。","sub"));else output.append(pager());};
    search.oninput=()=>{corporationSearch=search.value;corporationPage=0;fill();};fill();return container("bb-stack",toolbar("法人マスター",button("Excel・CSV取込",()=>changeTab("masters"),"primary")),search,output);
  }
  function masterImport(d){
    const file=(label)=>{const node=caption(input("file"),label);node.accept=".xlsx,.csv";const wrapper=el("label",label);wrapper.append(node);return {node,wrapper};};
    const co=file("法人マスター（.xlsx / .csv）"),cu=file("顧客マスター（.xlsx / .csv）"),encoding=caption(select([["auto","文字コード自動（UTF-8／Shift_JIS）"],["utf8","UTF-8"],["sjis","Shift_JIS"]],"auto"),"CSV文字コード");
    const status=el("p","ファイルを選択して、取り込み内容を確認してください。","sub");status.setAttribute("role","status");const preview=container("bb-stack");let staged=null,busy=false;
    const commit=button("確認した内容を保存",async()=>{if(!staged||busy)return;busy=true;commit.disabled=true;check.disabled=true;status.textContent="ブラウザ内に保存中…";
      document.querySelector(".shell").inert=true;
      try{if(!boardDB)throw Error("IndexedDBが使えません。ブラウザの保存設定を確認してください。");const updated={...d,customers:staged.customers,corporations:staged.corporations};await persistSnapshot({...board,buyback:updated});board.buyback=updated;customerPage=corporationPage=0;renderBuyback();$("buyback-notice").textContent="取り込み完了：顧客 "+staged.customerCount+"件／法人 "+staged.corporationCount+"件。ブラウザに保存しました。";}
      catch(e){status.textContent="保存できませんでした："+e.message;commit.disabled=false;check.disabled=false;}finally{busy=false;document.querySelector(".shell").inert=false;}
    },"primary");commit.disabled=true;
    const check=button("取り込み内容を確認",async()=>{
      if(busy)return;busy=true;staged=null;preview.replaceChildren();commit.disabled=true;check.disabled=true;status.textContent="Excel・CSVを読み込み中…";co.node.disabled=cu.node.disabled=encoding.disabled=true;document.querySelector(".shell").inert=true;
      try{if(!boardDB)throw Error("IndexedDBが使えません。ブラウザの保存設定を確認してください。");if(!co.node.files.length&&!cu.node.files.length)throw Error("法人または顧客ファイルを選んでください。");
        const [pCo,pCu]=await Promise.all([co.node.files.length?masterFiles.read(co.node.files[0],"corporation",encoding.value):null,cu.node.files.length?masterFiles.read(cu.node.files[0],"customer",encoding.value):null]);
        const a=pCo?masterFiles.plan(d.corporations,pCo):null,b=pCu?masterFiles.plan(d.customers,pCu):null;const corporations=a?a.items:d.corporations,customers=b?b.items:d.customers;const links=masterFiles.links(customers.filter(x=>x.sourceId||x.corporationCode),corporations);
        const rows=[["法人",pCo?.records.length??0,a?.added??0,a?.updated??0,a?.unchanged??0,a?.missingCode??0,a?.duplicateCode??0,a?.missingName??0],["顧客",pCu?.records.length??0,b?.added??0,b?.updated??0,b?.unchanged??0,b?.missingCode??0,b?.duplicateCode??0,b?.missingName??0]];
        preview.append(box("取込プレビュー",table(["種類","読込件数","新規","更新","変更なし","コード空欄","重複コード種類","名称空欄"],rows),el("p","取込後の法人紐付け（取込元IDまたは法人コードのある顧客）：一致 "+links.matched+"件 ／ 法人未登録 "+links.missing+"件 ／ 法人コードなし "+links.blank+"件 ／ 法人コード重複 "+links.ambiguous+"件。","sub"),el("p","未照合・コード空欄・重複データもレコードIDがあれば保持します。既存データは削除しません。","sub")));
        staged={corporations,customers,customerCount:pCu?.records.length??0,corporationCount:pCo?.records.length??0};status.textContent="内容を確認し、保存してください。";commit.disabled=false;
      }catch(e){status.textContent=e.message;}finally{busy=false;check.disabled=false;co.node.disabled=cu.node.disabled=encoding.disabled=false;document.querySelector(".shell").inert=false;}
    });
    for(const c of [co.node,cu.node,encoding])c.onchange=()=>{staged=null;commit.disabled=true;preview.replaceChildren();status.textContent="ファイルを選択して、取り込み内容を確認してください。";};
    return container("bb-stack",toolbar("マスターデータ取込"),box("Excel・CSVをそのまま読み込む",el("p","法人・顧客のいずれか、または両方を選択できます。1ファイル30 MB／20,000件まで。Excelの列名は変更不要。旧9項目CSVも利用可能です。","sub"),container("bb-fields",co.wrapper,cu.wrapper),encoding,container("bb-tools",check,commit,button("旧顧客CSVひな形",()=>boardCsv.download("顧客-ひな形.csv",[customerHeaders,["09001","架空店舗","","","","","","",""]]))),status),preview,box("データ管理",el("p","現在：顧客 "+number.format(d.customers.length)+"件 ／ 法人 "+number.format(d.corporations.length)+"件（既存デモデータを含む）。Excelの内容は外部へ送信せず、ブラウザ内に保存します。別端末とは同期しません。タブを複数開いて同時編集しないでください。","sub"),el("p","バックアップとして元Excelを安全な場所に保管してください。ブラウザデータの消去で保存情報が失われます。デモの役割切替は認証・アクセス制御ではありません。","sub")));
  }
  function priceMaster(d) {
    const picker=caption(input("month",month),"単価適用月");
    picker.onchange=()=>{if(validMonth(picker.value)){month=picker.value;renderBuyback();}};
    const rates=d.prices[month]??{};
    return container("bb-stack",toolbar("月別単価",picker,button("単価を設定",()=>openForm(month+" の単価",
      types.map(type=>[type,type+"（円／台）","number",rates[type]??0,null,true]),
      values=>{d.prices[month]=Object.fromEntries(types.map(type=>[type,integer(values[type],type,1000000)]));save("月別単価を保存しました。");}),"primary")),
      box("資産表の基準単価",el("p","見積に適用後、競合や台数に応じて明細の単価・上乗せを調整できます。","sub"),
        table(["形態","基準単価"],types.map(type=>[type,rates[type]==null?"未設定":amount(rates[type])]))));
  }

  const customerHeaders=["顧客コード","顧客名","グループ","担当者","メール","電話","住所","運送業者","注意事項"];
  const receiptHeaders=["顧客コード","相談番号","買取管理番号","明細番号","入庫日","工場","機種名","台数"];
  const activityHeaders=["顧客コード","相談番号","活動日","種別","活動内容","次回予定日"];
  function records(csv,headers,required) {
    const [header,...rows]=boardCsv.parse(csv);
    const names=header?.map(label=>text(label)==="商談番号"?"相談番号":text(label))??[];
    if (required.some(key=>!names.includes(key)) || new Set(names).size!==names.length) throw new Error("ひな形の列名を確認してください。");
    if (!rows.length || rows.length>5000) throw new Error("1回に取り込める明細は1〜5,000行です。");
    return rows.map((row,index)=>{
      if (row.length!==names.length) throw new Error((index+2)+"行目の列数が見出しと一致しません。");
      return Object.fromEntries(headers.map(key=>[key,text(row[names.indexOf(key)])]));
    });
  }
  function importReceipts(d,csv,validateOnly=false) {
    const rows=Array.isArray(csv)?csv:records(csv,receiptHeaders,receiptHeaders.filter(key=>key!=="相談番号"));
    const keys=new Map(d.receipts.map(x=>[normalized(x.slip)+"\0"+normalized(x.line),x]));
    const additions=[],direct=new Map(),errors=[];
    let next=d.next;
    for (const [index,row] of rows.entries()) {
      try {
      const error=message=>new Error((index+2)+"行目　"+message);
      const code=normalized(row["顧客コード"]);const matched=code?d.customers.filter(x=>normalized(x.code)===code):[];
      if(matched.length>1) throw new Error("顧客コードが重複しています。顧客マスターで確認してください。");
      const account=matched[0];
      if (!account) throw error("顧客コードが見つかりません。");
      const no=row["相談番号"],slip=row["買取管理番号"],line=row["明細番号"],date=row["入庫日"],factory=row["工場"],item=row["機種名"];
      if (!slip||!line||!factory||!item||!validDate(date)||date>today()) throw error("買取管理番号・明細番号・入庫日・工場・機種名を確認してください。");
      const units=integer(row["台数"],(index+2)+"行目の台数",100000);
      if (!units) throw error("台数は1以上にしてください。");
      const key=normalized(slip)+"\0"+normalized(line);
      const prior=keys.get(key);
      let deal;
      if (no) {
        deal=d.cases.find(x=>normalized(x.no)===normalized(no))??[...direct.values()].find(x=>normalized(x.no)===normalized(no));
        if (!deal||deal.customer!==account.id) throw error("顧客コードと相談番号の組み合わせが一致しません。");
        if (deal.phase===phases[7]) throw error("失注した相談には入庫を登録できません。");
      } else {
        const signature=account.id+"\0"+normalized(slip);
        const stored=d.cases.find(x=>x.directKey===signature);
        deal=stored??direct.get(signature);
        if (!deal && !prior) {
          deal={id:uid(),no:"B-"+next++,customer:account.id,title:"見積なし入庫 "+slip,phase:phases[5],created:date,moved:date,
            quoted:"",priceMonth:isoMonth(date),holder:"",memo:"入庫CSVから作成",lines:[],directKey:signature};
          direct.set(signature,deal);
        }
        if (!deal) throw error("取り込み済みの明細です。既存の相談番号を指定してください。");
      }
      const record={caseId:deal.id,slip,line,date,factory,item,units};
      if (prior) {
        if (prior.caseId!==record.caseId||["date","factory","item","units"].some(key=>prior[key]!==record[key])) throw error("同じ買取管理番号・明細番号の内容が既存データと異なります。");
        continue;
      }
      keys.set(key,record);additions.push({record,deal});
      } catch (issue) {errors.push({index,message:issue.message});}
    }
    if (validateOnly) return errors;
    if (errors.length) throw new Error(errors[0].message);
    d.next=next;
    d.cases.unshift(...direct.values());
    for (const {record,deal} of additions) {
      deal.phase=phases[5];
      deal.moved=today();
      deal.quoteCheck="未確認";
      deal.serialCheck="未確認";
      deal.updated=new Date().toISOString();
      deal.author ??=operator(d);
      deal.audit ??= [];
      deal.audit.unshift({at:deal.updated,operator:operator(d),message:"入庫CSV "+record.slip+" / "+record.line});
      d.receipts.push(record);
    }
    return {count:additions.length,skipped:rows.length-additions.length,direct:direct.size,month:additions[0]?isoMonth(additions[0].record.date):""};
  }
  function importActivities(d,csv) {
    const rows=records(csv,activityHeaders,activityHeaders.filter(x=>x!=="次回予定日"&&x!=="相談番号"));
    const added=[];
    for (const [index,row] of rows.entries()) {
      const code=normalized(row["顧客コード"]);const matched=code?d.customers.filter(x=>normalized(x.code)===code):[];
      if(matched.length>1) throw new Error("顧客コードが重複しています。顧客マスターで確認してください。");
      const account=matched[0];
      const deal=row["相談番号"]?d.cases.find(x=>normalized(x.no)===normalized(row["相談番号"])):null;
      const date=row["活動日"],nextDate=row["次回予定日"],type=row["種別"],note=row["活動内容"];
      if (!account || (row["相談番号"]&&deal?.customer!==account.id) || !validDate(date)||date>today()||!note||!activityTypes.includes(type)||(nextDate&&(!validDate(nextDate)||nextDate<date))) {
        throw new Error((index+2)+"行目の顧客・相談・活動内容・日付を確認してください。");
      }
      const item={id:uid(),customer:account.id,caseId:deal?.id??"",date,type,note,nextDate};
      if (![...d.activities,...added].some(prior=>Object.keys(item).filter(x=>x!=="id").every(x=>prior[x]===item[x]))) added.push(item);
    }
    d.activities.push(...added);return added.length;
  }
  function importer(title,headers,example,action) {
    const picker=caption(input("file"),title+"のCSV");
    picker.accept=".csv,text/csv";
    const notice=el("p",undefined,"sub");notice.setAttribute("role","status");
    const submit=button("CSVを取り込む",async()=>{
      const file=picker.files?.[0];
      if (!file||file.size>2e6){notice.textContent="2 MB以下のUTF-8 CSVを選んでください。";return;}
      submit.disabled=true;
      try {const message=action(data(),await file.text());save(message);}
      catch (error) {notice.textContent=error.message;submit.disabled=false;}
    },"primary");
    return box(title,container("bb-tools",button("CSVひな形",()=>boardCsv.download(title+"-ひな形.csv",[headers,example])),picker,submit),notice);
  }
  const paymentHeaders=["相談番号","顧客コード","顧客名","予定台数","入庫台数（当月）","累計入庫台数","差異（累計−予定）","基準額","上乗せ額","見積合計","見積通りの支払予定か","生番チェック"];
  function intakeRows(d,period) {
    const receipts=d.receipts.filter(x=>isoMonth(x.date)===period);
    const monthlyUnits=new Map();
    for (const row of receipts) monthlyUnits.set(row.caseId,(monthlyUnits.get(row.caseId)??0)+row.units);
    return [...monthlyUnits].map(([id,current])=>{
      const deal=consultation(d,id);
      const plan=totalUnits(deal.lines),actual=totalUnits(received(d,id));
      return {deal,plan,current,actual,diff:deal.lines.length?actual-plan:null,account:customer(d,deal.customer)};
    });
  }
  function paymentCsv(d,period) {
    const rows=intakeRows(d,period);
    boardCsv.download("支払照合-"+period+".csv",[paymentHeaders,...rows.map(({deal,plan,current,actual,diff,account})=>[
      deal.no,account?.code,account?.name,deal.lines.length?plan:"",current,actual,diff??"",deal.lines.length?baseAmount(deal.lines):"",
      deal.lines.length?addedAmount(deal.lines):"",deal.lines.length?quoteAmount(deal.lines):"",deal.quoteCheck??"未確認",deal.serialCheck??"未確認"
    ])]);
  }
  function checkPayment(d,row) {
    const {deal,diff,actual,plan}=row;
    openForm(deal.no+"　支払前チェック",[
      ["quoteCheck","見積通りの支払予定か","select",deal.quoteCheck??"未確認",opts(checks),true],
      ["serialCheck","生番チェック","select",deal.serialCheck??"未確認",opts(checks),true],
      ["checkNote","照合メモ","textarea",deal.checkNote]
    ],values=>{
      if (values.quoteCheck==="一致"&&(diff===null||diff!==0)&&!values.checkNote) throw new Error("予定なし・台数差異がある場合は照合メモを入力してください。");
      const at=new Date().toISOString();
      deal.audit ??= [];
      deal.audit.unshift({at,operator:operator(d),message:"支払前・生番チェック"});
      Object.assign(deal,values,{updated:at});save("支払前チェックを更新しました。");
    },more=>more.append(el("p","予定 "+(diff===null?"未登録":plan+"台")+" ／ 累計入庫 "+actual+"台　見積額 "+amount(quoteAmount(deal.lines)),"sub")));
  }
  function inboundUpload(d,example) {
    const picker=caption(input("file"),"入庫実績CSVを選ぶ");picker.accept=".csv,text/csv";
    const notice=el("p",undefined,"sub");notice.setAttribute("role","status");
    const load=button("CSVを確認",async()=>{
      const file=picker.files?.[0];
      if (!file||file.size>2e6) {notice.textContent="2 MB以下のCSVを選んでください。";return;}
      load.disabled=true;
      try {receiptDraft=records(await file.text(),receiptHeaders,receiptHeaders.filter(x=>x!=="相談番号"));renderBuyback();}
      catch(issue) {notice.textContent=issue.message;load.disabled=false;}
    },"primary");
    const section=box("入庫実績のCSV取り込み",container("bb-tools",
      button("CSVひな形",()=>boardCsv.download("入庫実績-ひな形.csv",[receiptHeaders,example])),picker,load),notice);
    if (!receiptDraft) return section;
    const errors=importReceipts(d,receiptDraft,true);
    const fix=(issue,row)=>{
      openForm((issue.index+2)+"行目を修正",receiptHeaders.map(key=>[key,key,key==="入庫日"?"date":"text",row[key]]),values=>{
        receiptDraft[issue.index]=values;renderBuyback();
      });
    };
    if (errors.length) section.append(table(["CSV行","顧客コード","相談番号","買取管理番号・明細","内容","操作"],errors.map(issue=>{
      const row=receiptDraft[issue.index];
      return [issue.index+2,row["顧客コード"],row["相談番号"],row["買取管理番号"]+" / "+row["明細番号"],issue.message,button("修正",()=>fix(issue,row))];
    })));
    const commit=button("確認済みのCSVを取り込む",()=>{
      try {
        const out=importReceipts(data(),receiptDraft);
        receiptDraft=null;
        if (out.month) inMonth=out.month;
        save("取り込み "+out.count+"明細、登録済み "+out.skipped+"明細、見積なし入庫 "+out.direct+"件。");
      } catch(issue){notice.textContent=issue.message;}
    },"primary");
    commit.disabled=errors.length>0;
    section.append(el("p",receiptDraft.length+"明細を読み込みました。要修正 "+errors.length+"明細。","sub"),
      container("bb-tools",commit,button("読み込みを取り消す",()=>{receiptDraft=null;renderBuyback();})));
    return section;
  }
  function intake(d) {
    const picker=caption(input("month",inMonth),"入庫月");
    picker.onchange=()=>{if(validMonth(picker.value)){inMonth=picker.value;renderBuyback();}};
    const existing=d.cases.find(x=>x.id==="bb-case-2"&&x.phase!==phases[7]);
    const acc=customer(d,existing?.customer)??d.customers[0];
    const rows=intakeRows(d,inMonth);
    const upload=inboundUpload(d,[acc?.code??"00102",existing?.no??"","DEMO-102","1",today(),"中央工場（架空）","デモ機種 A",24]);
    upload.append(el("p","顧客コード＋相談番号で照合します。相談番号が空欄なら、登録済み顧客に見積なし入庫を作成します。買取管理番号と明細番号で重複を照合します。","sub"));
    const details=d.receipts.filter(x=>isoMonth(x.date)===inMonth);
    return container("bb-stack",toolbar("入庫・支払照合",picker,button("支払照合CSV",()=>paymentCsv(d,inMonth))),upload,
      box("当月の入庫と支払照合",table(["相談","予定／累計","当月入庫","差異（累計）","見積／上乗せ","確認状況"],rows.map(row=>{
        const {deal,plan,current,actual,diff}=row;
        return [button(deal.no+"　"+row.account?.name,()=>editCase(d,deal),"link"),(diff===null?"未登録":plan)+" ／ "+actual+"台",current+"台",
          diff===null?"予定なし":el("span",(diff>0?"+":"")+diff+"台",diff?"pill over":"pill done"),
          deal.lines.length?amount(quoteAmount(deal.lines))+" ／ "+amount(deal.lines.reduce((sum,line)=>sum+line.extra*line.units,0)):"未登録",
          button((deal.quoteCheck??"未確認")+"／生番 "+(deal.serialCheck??"未確認"),()=>checkPayment(d,row))];
      }))),
      box("入庫明細",table(["入庫日","買取管理番号・明細","相談番号","工場","機種名","台数"],details.map(x=>[x.date,x.slip+" / "+x.line,consultation(d,x.caseId)?.no,x.factory,x.item,x.units]))));
  }
  function editTransport(d,record={},caseId="") {
    if (!d.cases.length) {editCase(d);return;}
    const initial=record.caseId??(caseId||d.cases[0].id);
    const deal=consultation(d,initial),acc=customer(d,deal?.customer);
    openForm(record.id?"運送依頼を編集":"運送依頼を登録",[
      ["caseId","相談","select",initial,cases(d),true],
      ["carrier","運送業者","text",record.carrier??deal?.carrier??acc?.carrier,null,true],
      ["pickup","引取日","date",record.pickup??today(),null,true],["time","時刻","time",record.time],
      ["address","引取先","text",record.address??acc?.address,null,true],
      ["destination","搬入先","text",record.destination??deal?.factory,null,true],["load","引取内容","text",record.load??(deal?.lines.length?number.format(totalUnits(deal.lines))+"台":""),null,true],
      ["fee","運賃（円）","number",record.fee??0,null,true],
      ["driver","ドライバー名","text",record.driver],["vehicle","車番","text",record.vehicle],["phone","ドライバー連絡先","tel",record.phone],
      ["note","連絡事項","textarea",record.note]
    ],values=>{
      if (!values.carrier||!values.address||!values.destination||!values.load||!validDate(values.pickup)) throw new Error("運送業者・引取日・引取先・搬入先・引取内容を入力してください。");
      values.fee=integer(values.fee,"運賃");
      if (record.id) Object.assign(record,values);
      else d.transport.push({id:uid(),...values});
      save("運送依頼を保存しました。");
    },(more,controls)=>{
      carrierSuggestions(d,controls.carrier);
      if (!record.id) controls.caseId.onchange=()=>{
        const next=consultation(d,controls.caseId.value),account=customer(d,next?.customer);
        controls.carrier.value=next?.carrier??account?.carrier??"";
        controls.destination.value=next?.factory??"";
        controls.address.value=account?.address??"";
        controls.load.value=next?.lines.length?number.format(totalUnits(next.lines))+"台":"";
      };
    });
  }
  function printTransport(d,record) {
    const deal=consultation(d,record.caseId);
    const sheet=$("buyback-print");
    const list=el("dl");
    for (const [label,value] of [
      ["宛先",record.carrier+" 御中"],["FAX",d.carriers.find(x=>normalized(x.name)===normalized(record.carrier))?.fax],["相談番号・顧客",deal.no+"　"+customerName(d,deal.customer)],["引取日時",record.pickup+" "+record.time],
      ["引取先",record.address],["搬入先",record.destination],["引取内容",record.load],["運賃",amount(record.fee)],
      ["ドライバー名",record.driver],["車番",record.vehicle],["連絡先",record.phone],["連絡事項",record.note]
    ]) list.append(el("dt",label),el("dd",value||"　　　　　　　　　　　　"));
    sheet.replaceChildren(el("h1","引取依頼書"),list);
    document.body.classList.add("bb-printing");
    try {window.print();} finally {document.body.classList.remove("bb-printing");}
  }
  function transport(d) {
    const picker=caption(input("month",transportMonth),"運送の集計月");
    picker.onchange=()=>{if(validMonth(picker.value)){transportMonth=picker.value;renderBuyback();}};
    const basis=caption(select([["pickup","引取月"],["inbound","入庫月"]],transportPeriod),"運送の集計基準");
    basis.onchange=()=>{transportPeriod=basis.value;renderBuyback();};
    const inCases=new Set(d.receipts.filter(x=>isoMonth(x.date)===transportMonth).map(x=>x.caseId));
    const carrier=caption(select([["","全運送業者"],...opts([...new Set([...d.carriers.map(x=>x.name),...d.transport.map(x=>x.carrier)])])],carrierFilter),"運送業者で絞り込む");
    carrier.onchange=()=>{carrierFilter=carrier.value;renderBuyback();};
    const query=caption(input("search",transportSearch),"引取を検索");
    query.placeholder="相談番号・顧客・引取先";
    query.onchange=()=>{transportSearch=query.value;renderBuyback();};
    const rows=d.transport.filter(x=>{
      const deal=consultation(d,x.caseId);
      const matches=normalized([deal?.no,deal?.title,customerName(d,deal?.customer),x.address,x.carrier].join(" ")).includes(normalized(transportSearch));
      return matches&&(!carrierFilter||x.carrier===carrierFilter)&&(transportPeriod==="inbound"?inCases.has(x.caseId):isoMonth(x.pickup)===transportMonth);
    });
    const exportFees=()=>boardCsv.download("運賃精算-"+transportMonth+".csv",[["引取日","相談番号","顧客","運送業者","引取先","搬入先","運賃"],
      ...rows.map(x=>[x.pickup,consultation(d,x.caseId)?.no,customerName(d,consultation(d,x.caseId)?.customer),x.carrier,x.address,x.destination,x.fee])]);
    return container("bb-stack",toolbar("運送依頼",picker,basis,carrier,query,button("CSVを出力",exportFees),button("＋ 運送依頼",()=>editTransport(d),"primary"),button("運送業者マスター",()=>changeTab("carriers"))),
      box("月別の運送依頼",...(transportPeriod==="inbound"?[el("p","入庫月の絞り込みは相談番号単位です。同じ相談に複数の依頼がある場合は精算対象を確認してください。","sub")]:[]),el("p",rows.length+"件　運賃合計 "+amount(rows.reduce((sum,x)=>sum+x.fee,0)),"sub"),
        table(["引取日","相談番号・顧客","運送業者","引取先・搬入先","運賃","操作"],rows.map(x=>[
          x.pickup+" "+x.time,consultation(d,x.caseId)?.no+"　"+customerName(d,consultation(d,x.caseId)?.customer),x.carrier,x.address+" → "+x.destination,amount(x.fee),
          container("bb-tools",button("編集",()=>editTransport(d,x)),button("依頼書を印刷",()=>printTransport(d,x)))
        ]))));
  }
  function editCarrier(d,record={}) {
    const previous=record.name;
    openForm(record.id?"運送業者を編集":"運送業者を登録",[
      ["name","社名","text",record.name,null,true],["fax","FAX","tel",record.fax],
      ["phone","電話","tel",record.phone],["contact","担当・連絡先","text",record.contact]
    ],values=>{
      if (!values.name||d.carriers.some(x=>x.id!==record.id&&normalized(x.name)===normalized(values.name))) throw new Error("社名を入力するか、重複を確認してください。");
      if (record.id) {
        Object.assign(record,values);
        for (const row of [...d.customers,...d.cases,...d.transport]) if (row.carrier===previous) row.carrier=values.name;
        if (carrierFilter===previous) carrierFilter=values.name;
      } else d.carriers.push({id:uid(),...values});
      save("運送業者を保存しました。");
    });
  }
  function carriers(d) {
    return container("bb-stack",toolbar("運送業者マスター",button("＋ 運送業者",()=>editCarrier(d),"primary")),box("運送業者",table(["社名","FAX","電話","担当・連絡先"],d.carriers.map(x=>[
      button(x.name,()=>editCarrier(d,x),"link"),x.fax,x.phone,x.contact
    ]))));
  }
  function monthsAgo(date,months) {
    const value=new Date(date+"T00:00:00Z");
    const day=value.getUTCDate();
    value.setUTCDate(1);value.setUTCMonth(value.getUTCMonth()-months);
    const end=new Date(Date.UTC(value.getUTCFullYear(),value.getUTCMonth()+1,0)).getUTCDate();
    value.setUTCDate(Math.min(day,end));return value.toISOString().slice(0,10);
  }
  function dormant(d,mode) {
    const cutoff=monthsAgo(today(),mode==="inactive"?6:3), touches=new Map();
    const record=(id,date)=>{if(date&&date>(touches.get(id)??"")) touches.set(id,date);};
    if (mode!=="noIntake") for (const log of d.activities) if (mode==="inactive"||log.type==="訪問"||log.type==="出張報告") record(log.customer,log.date);
    if (mode==="inactive") for (const deal of d.cases) {record(deal.customer,deal.created);record(deal.customer,deal.quoted);record(deal.customer,deal.moved);}
    if (mode!=="visits") for (const row of d.receipts) record(consultation(d,row.caseId)?.customer,row.date);
    return d.customers.map(account=>({account,last:touches.get(account.id)??""})).filter(({last})=>!last||last<=cutoff);
  }
  function caseReport(d,mode) {
    const picker=caption(input("month",caseMonth),"商談集計月");
    picker.onchange=()=>{if(validMonth(picker.value)){caseMonth=picker.value;renderBuyback();}};
    const pick=(label,options,value,assign)=>{
      const node=caption(select([["","すべて"],...options],value),label);
      node.onchange=()=>{assign(node.value);renderBuyback();};return node;
    };
    const owners=[...new Set(d.cases.map(x=>x.holder).filter(Boolean))].sort();
    const factoryNames=[...new Set([...d.cases.map(x=>x.factory),...d.receipts.map(x=>x.factory)].filter(Boolean))].sort();
    const tools=container("bb-tools",picker,
      pick("工程で絞り込む",opts(phases),reportPhase,v=>{reportPhase=v;}),
      pick("営業担当で絞り込む",opts(owners),reportOwner,v=>{reportOwner=v;}),
      pick("顧客で絞り込む",customers(d),reportCustomer,v=>{reportCustomer=v;}),
      pick("工場で絞り込む",opts(factoryNames),reportFactory,v=>{reportFactory=v;}));
    const visible=x=>(!reportPhase||x.phase===reportPhase)&&(!reportOwner||x.holder===reportOwner)&&
      (!reportCustomer||x.customer===reportCustomer)&&(!reportFactory||x.factory===reportFactory||received(d,x.id).some(y=>y.factory===reportFactory));
    const list=period=>d.cases.filter(x=>isoMonth(x.created)===period&&visible(x));
    const prior=monthsAgo(caseMonth+"-01",12).slice(0,7);
    const records=list(caseMonth), older=list(prior);
    if (mode==="uncollected") {
      const pending=records.filter(x=>[phases[2],phases[3],phases[4]].includes(x.phase)&&!received(d,x.id).length);
      const groups=new Map();
      for (const x of pending) {
        const name=x.factory||"工場未設定";
        const totals=groups.get(name)??[0,0,0];
        totals[0]++;totals[1]+=totalUnits(x.lines);totals[2]+=addedAmount(x.lines);groups.set(name,totals);
      }
      const labels=["搬入先工場","件数","予定台数","上乗せ額"];
      const rows=[...groups].map(([name,totals])=>[name,...totals]);
      return box("未入庫（工場別）",tools,el("p","相談日が選択月にあり、受注〜受付完了で入庫実績がない商談を集計します。","sub"),
        button("CSVを出力",()=>boardCsv.download("未入庫-"+caseMonth+".csv",[labels,...rows])),table(labels,rows));
    }
    const labels=["工程","当月件数","当月台数","前年同月件数","前年同月台数"];
    const totals=(rows,phase)=>{const matches=rows.filter(x=>x.phase===phase);return [matches.length,matches.reduce((sum,x)=>sum+totalUnits(x.lines),0)];};
    const rows=phases.map(phase=>[phase,...totals(records,phase),...totals(older,phase)]);
    const detailHeaders=["相談番号","商談名","顧客","工程","担当","工場","予定台数","相談日"];
    const details=records.map(x=>[x.no,x.title,customerName(d,x.customer),x.phase,x.holder,x.factory,totalUnits(x.lines),x.created]);
    return box("月別商談状況・前年同月比較",tools,el("p","相談日で集計し、現在の工程を表示します。前年の当時点を再現する集計は履歴移行後に確認します。","sub"),
      container("bb-tools",button("工程別集計CSV",()=>boardCsv.download("商談集計-"+caseMonth+".csv",[labels,...rows])),
        button("商談明細CSV",()=>boardCsv.download("商談明細-"+caseMonth+".csv",[detailHeaders,...details]))),
      table(labels,rows),table(detailHeaders,records.map((x,index)=>[button(x.no,()=>editCase(d,x),"link"),...details[index].slice(1)])));
  }
  function reports(d) {
    const modes=[["monthly","月別入庫・支払前照合"],["caseMonth","月別商談・前年同月"],["uncollected","未入庫・工場別"],["inactive","半年間動きなし"],["noIntake","3か月入庫なし"],["visits","3か月訪問なし"],["follow","見積の回答待ち超過"],["loss","失注分析"],["activities","活動・次回予定"],["customers","顧客・法人Excel／CSV取込"]];
    const pick=caption(select(modes,report),"レポートを切り替える");
    pick.onchange=()=>{report=pick.value;renderBuyback();};
    const presets=container("bb-tools",...modes.filter(([key])=>["monthly","caseMonth","inactive","noIntake","follow"].includes(key)).map(([key,label])=>
      button(label,()=>{report=key;renderBuyback();})));
    const section=container("bb-stack",toolbar("レポート",pick),presets);
    if (report==="monthly") {
      const picker=caption(input("month",inMonth),"入庫月");
      picker.onchange=()=>{if(validMonth(picker.value)){inMonth=picker.value;renderBuyback();}};
      const rows=intakeRows(d,inMonth);
      section.append(box(inMonth+" の入庫・支払前照合",container("bb-tools",picker,button("CSVを出力",()=>paymentCsv(d,inMonth))),
        el("p","入庫 "+rows.length+"件 ／ "+number.format(rows.reduce((sum,x)=>sum+x.current,0))+"台","sub"),
        table(["相談","顧客","当月入庫台数","照合状況"],rows.map(({deal,account,current})=>[button(deal.no+"　"+deal.title,()=>editCase(d,deal),"link"),account?.name,current,deal.quoteCheck??"未確認"]))));
    } else if (report==="caseMonth"||report==="uncollected") {
      section.append(caseReport(d,report));
    } else if (["inactive","visits","noIntake"].includes(report)) {
      const rows=dormant(d,report);
      const title=modes.find(([key])=>key===report)[1];
      const basis={inactive:"相談登録・工程変更・見積提出・入庫・活動",noIntake:"入庫実績",visits:"訪問・出張報告"}[report];
      const labels=["顧客コード","顧客名","グループ","最終日"];
      const values=rows.map(({account,last})=>[account.code,account.name,account.group,last||"記録なし"]);
      section.append(box(title,el("p",basis+"を対象に抽出します。記録のない顧客も含みます。","sub"),
        button("CSVを出力",()=>boardCsv.download(title+".csv",[labels,...values])),table(labels,values)));
    } else if (report==="follow") {
      const rows=d.cases.filter(row=>waiting(row,d)).sort((a,b)=>a.quoted.localeCompare(b.quoted));
      section.append(box(d.settings.followDays+"日以上回答待ち",table(["相談","顧客","提出日","操作"],rows.map(x=>[
        button(x.no+"　"+x.title,()=>editCase(d,x),"link"),customerName(d,x.customer),x.quoted,button("催促メールを作成",()=>emailDraft(d,x))
      ]))));
    } else if (report==="loss") {
      const candidates=d.cases.filter(x=>lossPhases.includes(x.phase));
      const period=caption(input("month",lossMonth),"失注・参考見積の集計月");
      period.onchange=()=>{lossMonth=period.value;renderBuyback();};
      const account=caption(select([["","全顧客"],...customers(d)],lossCustomer),"失注分析の顧客");
      account.onchange=()=>{lossCustomer=account.value;renderBuyback();};
      const competitors=[...new Set(candidates.map(x=>x.competitor).filter(Boolean))].sort();
      const competitor=caption(select([["","全競合"],...opts(competitors)],lossCompetitor),"競合で絞り込む");
      competitor.onchange=()=>{lossCompetitor=competitor.value;renderBuyback();};
      const rows=candidates.filter(x=>(!lossMonth||isoMonth(x.moved)===lossMonth)&&(!lossCustomer||x.customer===lossCustomer)&&(!lossCompetitor||x.competitor===lossCompetitor));
      const labels=["相談番号","工程","顧客","理由","競合名","金額差","補足"];
      const values=rows.map(x=>[x.no,x.phase,customerName(d,x.customer),x.loss,x.competitor,x.gap??"",x.lossNote]);
      section.append(box("失注・参考見積り",container("bb-tools",period,account,competitor,button("CSVを出力",()=>boardCsv.download("失注・参考見積り.csv",[labels,...values]))),
        table(["理由","件数"],lossReasons.map(reason=>[reason,rows.filter(x=>x.loss===reason).length]))),
        box("明細",table(labels,rows.map((x,index)=>[button(x.no+"　"+x.title,()=>editCase(d,x),"link"),...values[index].slice(1)]))));
    } else if (report==="customers") {
      section.append(masterImport(d));
    } else {
      const first=d.customers[0];
      section.append(importer("活動・出張報告のCSV取り込み",activityHeaders,[first?.code??"00101","",today(),"出張報告","架空例：次回の日程を相談",shift(today(),2)],
        (current,csv)=>"活動 "+importActivities(current,csv)+"件を取り込みました。"),
        box("次回予定",table(["次回予定日","顧客","種別","内容"],d.activities.filter(x=>x.nextDate).sort((a,b)=>a.nextDate.localeCompare(b.nextDate)).map(x=>[
          button(x.nextDate+(x.nextDate<today()?"（経過）":""),()=>editActivity(d,x),"link"),customerName(d,x.customer),x.type,x.note
        ]))));
    }
    return section;
  }
  function factoryDesk(d) {
    const filter=caption(input("search"),"商談番号・顧客名で検索");
    filter.placeholder="商談番号・顧客名で検索";
    const body=container("bb-stack");
    const fill=()=>{
      const query=normalized(filter.value);
      const matching=d.cases.filter(x=>normalized([x.no,x.title,customerName(d,x.customer),customer(d,x.customer)?.code].join(" ")).includes(query));
      body.replaceChildren(table(["商談番号・商談名","顧客","工程","予定／入庫台数","搬入先工場"],matching.map(x=>[
        button(x.no+"　"+x.title,()=>viewCase(d,x),"link"),customerName(d,x.customer),x.phase,totalUnits(x.lines)+" ／ "+totalUnits(received(d,x.id)),x.factory
      ])));
      body.append(table(["顧客コード","顧客名","グループ","注意事項"],d.customers.filter(x=>normalized(x.code+" "+x.name).includes(query))
        .map(x=>[x.code,x.name,x.group,x.memo])));
    };
    filter.oninput=fill;fill();
    return container("bb-stack",el("h2","工場事務の閲覧画面"),el("p","商談・顧客の閲覧範囲を確認するデモです。","sub"),filter,body);
  }
  const tabs={pipeline,customers:customerMaster,corporations:corporationMaster,masters:masterImport,prices:priceMaster,intake,transport,reports,carriers,settings,notices};
  const controls=$("buyback-tabs").querySelectorAll("[data-buyback]");
  function renderBuyback() {
    const current=data();
    if (customerFilter&&!customer(current,customerFilter)) customerFilter="";
    $("buyback-tabs").hidden=role==="factory";
    for (const control of controls) control.setAttribute("aria-pressed",String(control.dataset.buyback===tab || (control.dataset.buyback==="transport"&&tab==="carriers")));
    $("buyback-content").replaceChildren(role==="factory"?factoryDesk(current):tabs[tab](current));
  }
  for (const control of controls) control.onclick=()=>changeTab(control.dataset.buyback);
  $("buyback-role").onchange=event=>{role=event.target.value;$("buyback-notice").textContent="";renderBuyback();};
  buybackRefresh=renderBuyback;
})();

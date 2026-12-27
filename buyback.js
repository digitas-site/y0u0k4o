"use strict";
(() => {
  const phases = ["見積作成中","見積回答待ち","受注","受付中","受付完了","入庫済","参考見積","失注"];
  const factories = ["西","東","愛知"];
  const types = ["本体","盤面","枠","ゲージ","その他"];
  const activityTypes = ["電話","メール","訪問","出張報告","その他"];
  const lossReasons = ["価格差","競合に決定","条件・日程不一致","案件見送り","その他","不明"];
  const yen = new Intl.NumberFormat("ja-JP",{style:"currency",currency:"JPY"});
  const number = new Intl.NumberFormat("ja-JP");
  const today = currentDay;
  const uid = () => crypto.randomUUID();
  const text = value => String(value ?? "").trim();
  const normalized = value => text(value).normalize("NFKC").toUpperCase();
  const serialLabel = value => String(value ?? "").replaceAll("生番","製番");
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  const validMonth = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const amount = value => yen.format(value);
  let tab="pipeline";
  let month=today().slice(0,7);
  let inMonth=today().slice(0,7);
  let role="sales";
  let carrierFilter="";
  let transportSearch="";
  let receiptDraft=null;
  let receiptReviewPage=0;
  let transportMonth=today().slice(0,7);
  let transportPeriod="pickup";
  let customerFilter="";
  let pipelineSearch="";
  let overdueOnly=false;
  let report="monthly";
  let caseMonth=today().slice(0,7);
  let reportPhase="",reportOwner="",reportCustomer="",reportFactory="";
  let lossMonth="",lossCustomer="",lossCompetitor="";
  let customerSearch="";
  const selected = (items,key) => items.find(x=>x.id===key);
  const customer = (data,key) => selected(data.customers,key);
  const consultation = (data,key) => selected(data.cases,key);
  // Keep imported names intact for editing and matching. Split legacy notes only for display.
  function customerChoice(row) {
    const note=/^(.+?)\s*[(（]\s*(善都の窓口)?\s*顧客(?:コード|№|No\.?|番号)\s*(?:無し|なし)\s*[)）]?\s*$/i.exec(row.name);
    const code=text(row.code);
    return {id:row.id,label:note?note[1]:row.name,
      detail:[code,note?.[2],note&&!code?"顧客コードなし":""].filter(Boolean).join(" ・ ")};
  }
  const displayName = row => row ? customerChoice(row).label : "顧客未登録";
  const customerName = (data,key) => customer(data,key)?.name ?? "顧客未登録";
  const received = (data,key) => data.receipts.filter(row=>row.caseId===key);
  const totalUnits = lines => lines.reduce((sum,row)=>sum+row.units,0);
  const quoteAmount = lines => lines.reduce((sum,row)=>sum+row.units*(row.rate+row.extra),0);
  const addedAmount = lines => lines.reduce((sum,row)=>sum+row.units*row.extra,0);
  const baseAmount = lines => quoteAmount(lines)-addedAmount(lines);
  const estimateUnits = row => row.estimate?.quantities?.length
    ? row.estimate.quantities.reduce((sum,line)=>sum+(line.units??0),0):totalUnits(row.lines);
  const estimateAmount = row => row.estimate?.submitted??(row.lines.length?quoteAmount(row.lines):null);
  const hasEstimateUnits = row => Boolean(row.estimate?.quantities?.length||row.lines.length);
  const estimateBase = row => row.estimate?.submitted!=null||!row.lines.length?null:baseAmount(row.lines);
  const estimateExtra = row => row.estimate?.submitted!=null||!row.lines.length?null:addedAmount(row.lines);
  const estimateQuantity = (row,type) => row.estimate?.quantities?.length
    ? row.estimate.quantities.filter(line=>normalized(line.label)===normalized(type)).reduce((sum,line)=>sum+(line.units??0),0)
    : totalUnits(row.lines.filter(line=>line.type===type));
  const estimateSearch = row => [
    ...row.lines.flatMap(line=>[line.item,line.rate,line.extra]),
    ...(row.estimate?.models??[]).flatMap(line=>[line.item,...line.rates.map(rate=>rate.amount)])
  ].join(" ");
  const team = () => window.teamStore?.user;
  const profiles = () => window.teamStore?.profiles??[
    {id:"demo-01",label:"営業デモ 1"},{id:"demo-02",label:"営業デモ 2"},{id:"demo-03",label:"営業事務デモ 1"},{id:"demo-04",label:"営業事務デモ 2"}
  ];
  const assignees = () => [["","未割当"],...profiles().map(person=>[person.id,person.label])];
  const assignee = key => profiles().find(person=>person.id===key)?.label??"未割当";
  const activeUser = () => team()?.id??"demo-01";
  function followupDate(row,d) {
    if (row.phase!==phases[1]||!row.quoted) return "";
    return row.nextCheck||shift(row.quoted,customer(d,row.customer)?.followDays||d.settings?.followDays||14);
  }
  function waiting(row,d) {
    const due=followupDate(row,d);
    return Boolean(due && due<=today());
  }
  const lossPhases = [phases[6],phases[7]];
  const checks = ["未確認","一致","要確認"];
  const purchasePolicies = {
    quotePaymentPolicy:["見積通りの支払か","見積通り支払い",["する","しない（入庫が正）"]],
    serialCheckPolicy:["製番チェック","製造番号チェック",["有り","無し"]]
  };
  const monthlyPhases = new Set([phases[5],phases[6],phases[7]]);
  const operator = d => team()?.label || d.settings?.operator || "デモ担当";
  const isoMonth = value => value.slice(0,7);
  function data() {
    if (board.buyback) return prepareSettings(board.buyback);
    if (team()&&!window.teamStore.preview) {
      board.buyback={next:1001,customers:[],cases:[],prices:{},activities:[],receipts:[],transport:[],demoAssignments:true};
      return prepareSettings(board.buyback);
    }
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
      create(4,"bb-c1","東店 盤面の買取商談",phases[0],day,12),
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
    const initialized=prepareSettings(board.buyback);
    persist();
    return initialized;
  }
  function prepareSettings(d) {
    d.settings ??= {followDays:14,replyDays:7,operator:"デモ担当",from:"",office:"",acceptance:""};
    d.carriers ??= [...new Set([...d.customers.map(x=>x.carrier),...d.transport.map(x=>x.carrier)].filter(Boolean))]
      .map(name=>({id:uid(),name,fax:"",phone:"",contact:""}));
    d.notices ??= [];
    d.cycles ??= [];
    d.competitors ??= [];
    d.corporations ??= [];
    d.machines ??= [];
    if (!d.demoAssignments) {
      for (const [index,row] of d.cases.filter(x=>x.id.startsWith("bb-case-")).entries()) row.ownerId ??= (profiles()[index%4]?.id??activeUser());
      for (const [index,row] of d.customers.filter(x=>x.id.startsWith("bb-c")).entries()) row.ownerId ??= (profiles()[index%4]?.id??activeUser());
      d.demoAssignments=true;
    }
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
  function choiceMenu(field,label,choose,toggle) {
    const menu=el("div",undefined,"bb-choice-menu");
    menu.id="bb-choice-"+uid();
    menu.setAttribute("role","listbox");
    caption(menu,label);
    field.setAttribute("aria-autocomplete","list");
    field.setAttribute("aria-controls",menu.id);
    toggle?.setAttribute("aria-controls",menu.id);
    let options=[],active=-1;
    function expanded(value) {
      menu.hidden=!value;
      if(field.getAttribute("role")==="combobox") field.setAttribute("aria-expanded",String(value));
      toggle?.setAttribute("aria-expanded",String(value));
    }
    function close() {
      expanded(false);
      field.removeAttribute("aria-activedescendant");
    }
    function show(entries,hint="") {
      active=-1;
      field.removeAttribute("aria-activedescendant");
      options=entries.map((entry,index)=>{
        const option=button(entry.label,()=>pick(entry),"bb-choice");
        option.id=menu.id+"-"+index;
        option.tabIndex=-1;
        option.setAttribute("role","option");
        option.setAttribute("aria-selected","false");
        option.onpointerdown=event=>event.preventDefault();
        if(entry.detail) option.append(el("small",entry.detail));
        return option;
      });
      menu.replaceChildren(...options,...(hint?[el("p",hint,"bb-choice-hint")]:[]));
      const fieldBox=field.getBoundingClientRect();
      const dialogBox=field.closest("dialog")?.getBoundingClientRect();
      const below=Math.min(innerHeight,dialogBox?.bottom??innerHeight)-fieldBox.bottom-9;
      const above=fieldBox.top-Math.max(0,dialogBox?.top??0)-9;
      const preferAbove=below<190&&above>below;
      menu.toggleAttribute("data-above",preferAbove);
      menu.style.setProperty("--bb-choice-room",Math.max(72,preferAbove?above:below)+"px");
      menu.scrollTop=0;
      expanded(true);
    }
    function pick(entry) {choose(entry);close();}
    field.addEventListener("blur",close);
    field.addEventListener("keydown",event=>{
      if(menu.hidden||event.isComposing||event.keyCode===229) return;
      if(event.key==="Escape"){
        event.preventDefault();event.stopPropagation();close();return;
      }
      if(!options.length) return;
      if(event.key==="Enter"){
        event.preventDefault();options[Math.max(active,0)].click();return;
      }
      if(event.key!=="ArrowDown"&&event.key!=="ArrowUp") return;
      event.preventDefault();
      if(active>=0) options[active].setAttribute("aria-selected","false");
      const step=event.key==="ArrowDown"?1:-1;
      active=active<0?(step===1?0:options.length-1):(active+step+options.length)%options.length;
      const next=options[active];
      next.setAttribute("aria-selected","true");
      field.setAttribute("aria-activedescendant",next.id);
      if(next.offsetTop<menu.scrollTop) menu.scrollTop=next.offsetTop;
      if(next.offsetTop+next.offsetHeight>menu.scrollTop+menu.clientHeight) menu.scrollTop=next.offsetTop+next.offsetHeight-menu.clientHeight;
    });
    close();
    return {menu,show,close};
  }
  const opts = list => list.map(x=>[x,x]);
  const byCode = (a,b) => text(a.code).localeCompare(text(b.code),"ja",{numeric:true});
  const customers = d => [...d.customers].sort(byCode).map(x=>[x.id,[text(x.code),displayName(x)].filter(Boolean).join("　")]);
  const cases = d => d.cases.map(x=>[x.id,x.no+"　"+x.title]);
  function tableRow(cells) {
    const row=el("tr");
    for(const cell of cells){
      const td=el("td");
      if(cell&&typeof cell==="object") td.append(cell);
      else td.textContent=cell??"";
      row.append(td);
    }
    return row;
  }
  function table(labels,rows,empty="対象データはありません。",widths) {
    const shell=caption(container("scroll"),"一覧表");shell.tabIndex=0;shell.setAttribute("role","region");
    const grid=el("table",undefined,"bb-table");
    if(widths){
      const columns=el("colgroup");
      const minimum=widths.reduce((sum,width)=>sum+width,0);
      for(const width of widths){
        const column=el("col");column.style.width=100*width/minimum+"%";columns.append(column);
      }
      grid.classList.add("bb-table-fixed");
      grid.style.minWidth=minimum+"rem";
      grid.append(columns);
    }
    const head=el("thead"), header=el("tr"), body=el("tbody");
    for (const title of labels) {const t=el("th",title);t.scope="col";header.append(t);}
    head.append(header);
    for(const cells of rows) body.append(tableRow(cells));
    if (!rows.length) {const row=el("tr");const cell=el("td",empty,"bb-empty");cell.colSpan=labels.length;row.append(cell);body.append(row);}
    grid.append(head,body);shell.append(grid);return shell;
  }
  const taskNotice = () => $(view==="mission"?"mission-notice":"buyback-notice");
  function save(message,redraw=true) {
    persist();
    if(redraw){
      if(view==="mission") renderMission();
      else renderBuyback();
    }
    const notice=taskNotice();
    notice.textContent="保存中…";
    waitForBoardSave().then(()=>{if(notice.textContent==="保存中…") notice.textContent=message;},
      error=>{if(notice.textContent==="保存中…") notice.textContent=error.message;});
  }
  function changeTab(next) {
    if (next===tab||!leaveBuybackEditor()) return;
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
      label.dataset.fieldId=key;
      const field=type==="select"?select(options,value):type==="textarea"?el("textarea"):input(type,value);
      if (type==="textarea") field.value=value??"";
      if (type==="number") {field.min="0";field.step="1";}
      if (type==="text" || type==="textarea") field.maxLength=type==="text"?160:2000;
      field.required=Boolean(required);field.name=key;controls[key]=field;
      label.append(field);grid.append(label);
    }
    return {grid,controls,values:()=>Object.fromEntries(Object.entries(controls).map(([key,field])=>[key,text(field.value)]))};
  }
  function detailValues(entries){
    const list=el("dl",undefined,"bb-detail-values");
    for(const [label,value] of entries) list.append(container("bb-detail-value",el("dt",label),el("dd",populated(value)?String(value):"—","bb-wrap")));
    return list;
  }
  function orderControls(grid,order=[]){
    if(!order.length) return;
    const rank=new Map(order.map((id,index)=>[id,index]));
    const items=[...grid.children].sort((a,b)=>(rank.get(a.dataset.fieldId)??Infinity)-(rank.get(b.dataset.fieldId)??Infinity));
    grid.append(...items);
  }
  function carrierSuggestions(d,field) {
    const list=el("datalist");list.id="buyback-carrier-names";
    list.append(...d.carriers.map(row=>{const option=el("option");option.value=row.name;return option;}));
    field.setAttribute("list",list.id);
    field.parentElement?.append(list);
  }
  const optionalFields={
    customers:[["corporationId","親法人"],["group","親会社・グループ"],["contact","ご担当者"],["email","メール"],["phone","電話"],
      ["address","引取先住所"],["carrier","既定の運送業者"],["ownerId","担当アカウント"],["followDays","催促までの日数"],["payment","支払方法"],["paymentTiming","お支払いタイミング"],
      ["factory","既定の搬入先工場"],["quotePaymentPolicy","見積通りの支払か"],["serialCheckPolicy","製番チェック"],["memo","注意事項"]],
    cases:[["ownerId","担当営業"],["factory","搬入先工場"],["carrier","運送業者"],
      ["acceptPlan","受付予定の伝票数"],["acceptDone","受付済みの伝票数"],["quoted","見積提出日"],["quoteDue","見積提出期限日"],
      ["nextCheck","フォロー対象日"],["disposalMonth","廃棄予定月"],["quotePaymentPolicy","見積通りの支払か"],["serialCheckPolicy","製番チェック"],
      ["quoteCheck","入庫照合（支払）"],["serialCheck","入庫照合（製番）"],["loss","失注理由"],
      ["competitor","競合名"],["gap","金額差"],["sourceMail","元の見積依頼メールのURL"],["lossNote","失注の補足"],["memo","商談メモ"]]
  };
  const fixedFields={customers:[["code","顧客コード","自由入力（1行）"],["name","顧客名","自由入力（1行）"]],
    cases:[["title","商談名","自由入力（1行）"],["phase","商談状況","プルダウン（商談ボード連動）"],
      ["customer","顧客","検索して選択"],["created","商談日","日付"],["priceMonth","単価適用月","年月"]]};
  const caseMainFields=["customer","title","phase","ownerId","created","quoted","quoteDue","nextCheck","disposalMonth","priceMonth"];
  const formSections={
    cases:[["main","基本情報"],["terms","買取条件"],["extra","追加項目"]],
    customers:[["main","標準項目"],["extra","追加項目"]]
  };
  const standardDefinitions=scope=>[...(fixedFields[scope]??[]),...(optionalFields[scope]??[])];
  function settingFieldName(layout,id,label){return layout.labels?.[id]??label;}
  function fieldGroup(scope,layout,id){
    const configured=layout.groups?.[id];
    if(formSections[scope].some(([key])=>key===configured)) return configured;
    if(!standardDefinitions(scope).some(([key])=>key===id)) return "extra";
    return scope==="cases"&&!caseMainFields.includes(id)?"terms":"main";
  }
  function orderedFields(scope,layout){
    const standard=standardDefinitions(scope).map(([id])=>id);
    const defaults=(scope==="cases"?[...caseMainFields,...standard.filter(id=>!caseMainFields.includes(id))]:standard)
      .concat(layout.custom.filter(field=>!field.retired).map(({id})=>id));
    const active=new Set(defaults);
    return [...new Set([...(layout.order??[]),...defaults])].filter(id=>active.has(id));
  }
  const defaultPaymentOptions=["通常","先払","後払","支払日違い"];
  const standardMethods={customers:{corporationId:["search","select"],payment:["select","text"],memo:["textarea","text"]},
    cases:{memo:["textarea","text"],lossNote:["textarea","text"]}};
  const methodHints={corporationId:"検索して選択",ownerId:"検索して選択",factory:"プルダウン",quoteDue:"日付",quoted:"日付",
    nextCheck:"日付",disposalMonth:"年月",acceptPlan:"数値",acceptDone:"数値",followDays:"数値",phone:"電話番号",email:"メール",
    quotePaymentPolicy:"プルダウン",serialCheckPolicy:"プルダウン",quoteCheck:"プルダウン",serialCheck:"プルダウン",loss:"プルダウン",sourceMail:"URL",memo:"自由入力（複数行）",lossNote:"自由入力（複数行）"};
  const customTypes=[["text","自由入力（1行）"],["textarea","自由入力（複数行）"],["select","プルダウン（単一選択）"],
    ["search","検索して選択"],["check","チェックボックス（複数選択）"],["number","数値"],["date","日付"]];
  const typeLabel=new Map(customTypes);
  const receiptCountFields=["acceptPlan","acceptDone"];
  function fieldLayout(d,scope){
    const layout=d.fieldLayout?.[scope]??{hidden:[],custom:[]};
    return scope==="cases"&&!layout.receiptCountsCustomized?
      {...layout,hidden:[...new Set([...layout.hidden,...receiptCountFields])]}:layout;
  }
  const extraFields=(d,scope)=>fieldLayout(d,scope).custom.filter(field=>!field.retired);
  const datePeriodName={phaseDate:"工程別の基準日",created:"商談日",quoted:"見積提出日",quoteDue:"見積提出期限日",nextCheck:"フォロー対象日",moved:"商談状況の変更日",arrival:"入庫日"};
  const choiceTypes=new Set(["select","search","check"]);
  const masterSources=[["manual","手入力の選択肢"],["customers","顧客マスター"],["corporations","法人マスター"],
    ["people","登録アカウント"],["carriers","運送会社マスター"]];
  const masterRows={
    customers:d=>[...d.customers].sort(byCode).map(customerChoice),
    corporations:d=>[...d.corporations].sort(byCode).map(row=>({id:row.id,label:[row.code,row.name].filter(Boolean).join("　")})),
    people:()=>profiles().map(row=>({id:row.id,label:row.label,detail:row.id})),
    carriers:d=>d.carriers.map(row=>({id:row.id,label:row.name,detail:row.code}))
  };
  function fieldChoices(d,field) {
    return (field.type==="search"&&masterRows[field.source]?.(d))||field.options||[];
  }
  function fieldValueLabel(d,field,raw) {
    const labels=new Map(fieldChoices(d,field).map(option=>[option.id,option.label]));
    return (Array.isArray(raw)?raw:[raw]).map(value=>labels.get(value)??text(value)).filter(Boolean).join("、");
  }
  const populated = value => Array.isArray(value)?value.length>0:value!==undefined&&value!==null&&value!=="";
  function displayedExtras(d,scope,record) {
    const fields=extraFields(d,scope).filter(field=>!fieldLayout(d,scope).hidden.includes(field.id));
    const values=fields.flatMap(field=>{
      const value=fieldValueLabel(d,field,record.additional?.[field.id]);
      const history=record.additionalHistory?.[field.id]??[];
      return value||history.length?[[field.label,[value,...history.map(item=>"変更前の値　"+item)].filter(Boolean).join("\n")]]:[];
    });
    return values.length?[container("bb-stack",el("h3","追加項目"),container("bb-kv",table(["項目","内容"],values)))]:[];
  }
  function searchChoice(field,label,entries) {
    const parent=field.parentElement;
    const search=caption(input("text"),label);
    search.setAttribute("role","combobox");
    search.autocomplete="off";
    const anchor=container("bb-choice-anchor bb-reference");
    function refresh(value=field.value) {
      const match=entries.find(entry=>entry.id===value);
      search.value=match?.label??"";
      search.setCustomValidity("");
      const chosen=anchor.querySelector(".bb-reference-value");
      if(chosen){
        chosen.textContent=match?[match.label,match.detail].filter(Boolean).join("　"):"";
        chosen.hidden=!match;
      }
    }
    const choice=choiceMenu(search,label+"の候補",entry=>{
      field.value=entry.id;
      refresh();
      field.dispatchEvent(new Event("change",{bubbles:true}));
    });
    const show=()=>{
      const words=normalized(search.value).split(/\s+/).filter(Boolean);
      const matches=entries.filter(entry=>words.every(word=>normalized([entry.label,entry.detail].join(" ")).includes(word)));
      choice.show(matches.slice(0,40).map(entry=>({...entry,label:entry.label||"未選択"})),
        matches.length>40?"候補が多いため、文字や番号で絞り込んでください。":matches.length?"":"一致する候補がありません。");
    };
    search.onfocus=()=>{search.select();choice.show(entries.slice(0,40),"文字や番号で候補を絞り込めます。");};
    search.oninput=()=>{
      search.setCustomValidity("");
      show();
    };
    search.onblur=()=>{
      const match=entries.find(entry=>entry.id===field.value);
      search.setCustomValidity(search.value.trim()&&search.value!==match?.label?"入力後、候補から選択してください。":"");
      if(!search.value.trim()&&field.value){
        field.value="";
        refresh();
        field.dispatchEvent(new Event("change",{bubbles:true}));
      }
    };
    search.placeholder=label+"を検索";
    search.required=field.required;
    field.required=false;
    field.hidden=true;
    field.tabIndex=-1;
    const chooseLabel=el("span","","sub bb-reference-value");
    parent.replaceChild(anchor,field);
    anchor.append(search,choice.menu,chooseLabel,field);
    field.addEventListener("change",()=>{search.setCustomValidity("");refresh();});
    refresh();
    return {refresh};
  }
  function extraControls(d,scope,record){
    const layout=fieldLayout(d,scope);
    const grid=container("bb-fields");
    const readers=new Map();
    const set=n=>readers.set(n.id,n.read);
    for(const field of extraFields(d,scope)){
      if(layout.hidden.includes(field.id)) continue;
      const previous=record.additional?.[field.id];
      const raw=previous??(!record.id?field.initial:undefined);
      const choices=fieldChoices(d,field);
      if(field.type==="check"){
        const group=el("fieldset",undefined,"bb-custom-check");
        group.dataset.fieldId=field.id;
        group.append(el("legend",field.label));
        const values=Array.isArray(raw)?raw:populated(raw)?[raw]:[];
        const boxes=choices.map(option=>{
          const cb=input("checkbox");cb.value=option.id;cb.checked=values.includes(option.id);
          cb.dataset.caseDraftField=JSON.stringify([field.id,option.id]);
          const label=el("label",option.label);label.prepend(cb);group.append(label);
          return cb;
        });
        const other=values.filter(value=>!choices.some(choice=>choice.id===value));
        if(other.length) group.append(el("p","以前の選択　"+other.join("、"),"sub"));
        set({id:field.id,read:()=>[...boxes.filter(cb=>cb.checked).map(cb=>cb.value),...other]});
        grid.append(group);
        continue;
      }
      const list=[["","未選択"],...choices.map(option=>[option.id,option.label])];
      if(choiceTypes.has(field.type)&&populated(raw)&&!list.some(([id])=>id===raw)) list.push([raw,text(raw)]);
      const {grid:line,controls}=fields([[field.id,field.label,choiceTypes.has(field.type)?"select":field.type,raw,list]]);
      const control=controls[field.id];
      if(control.type==="number"){control.removeAttribute("min");control.step="any";}
      if(field.type==="search") searchChoice(control,field.label,[{id:"",label:"未選択"},...choices,...(list.at(-1)?.[0]===raw&&!choices.some(x=>x.id===raw)&&populated(raw)?[{id:raw,label:text(raw)}]:[])]);
      grid.append(line.firstElementChild);
      set({id:field.id,read:()=>text(control.value)});
    }
    return {grid,count:readers.size,values:()=>Object.fromEntries([...readers].map(([id,read])=>[id,read()]))};
  }
  let caseDraft=null;
  const draftTab=history.state?.purchaseEditor??uid();
  history.replaceState({...history.state,purchaseEditor:draftTab},"");
  const caseDraftKey=()=>[key,"purchase-editor",location.pathname,activeUser(),draftTab].join(":");
  let draftWriting=Promise.resolve();
  function saveDraft(storageKey,id,value){
    const writing=draftWriting.then(async()=>{
      const drafts=await boardSync.journal(storageKey)??{};
      if(value) drafts[id]=value;
      else delete drafts[id];
      await boardSync.journal(storageKey,Object.keys(drafts).length?drafts:null);
    });
    draftWriting=writing.catch(()=>{});
    return writing;
  }
  function draftNotice(d){
    const panel=container("bb-tools");
    panel.hidden=true;
    const storageKey=caseDraftKey();
    draftWriting.then(()=>boardSync.journal(storageKey)).then(drafts=>{
      if(!drafts||storageKey!==caseDraftKey()||!panel.isConnected) return;
      for(const [id,draft] of Object.entries(drafts)){
        const staged=draft.staged&&consultation(d,draft.staged.id);
        if(staged&&staged.updated===draft.staged.updated){
          waitForBoardSave().then(()=>saveDraft(storageKey,id,null)).catch(()=>{});
          continue;
        }
        const source=draft.id&&consultation(d,draft.id);
        if(draft.id&&!source) continue;
        panel.hidden=false;
        const entry=container("bb-tools",el("span",draft.fields.title||source?.title||"新規商談","sub"));
        entry.append(button("商談の下書きを再開",()=>{
          if(source&&!draft.copy&&draft.updated!==(source.updated??"")&&
            !confirm("編集中に共有先の商談が更新されました。下書きで変更した項目を最新版に重ねて確認しますか？")) return;
          editCase(d,source||{},draft.customer,draft.copy,draft);
        }),button("下書きを破棄",async()=>{
          if(!confirm("商談の下書きを破棄しますか？")) return;
          try{await saveDraft(storageKey,id,null);entry.remove();panel.hidden=!panel.childElementCount;}
          catch{entry.append(el("span","下書きを削除できませんでした。","sub"));}
        }));
        panel.append(entry);
      }
    }).catch(()=>{});
    return panel;
  }
  function watchCaseDraft(form,controls,estimateForm,draft,context){
    const storageKey=caseDraftKey();
    const id=JSON.stringify([context.copy?"copy":context.id?"edit":"new",context.id??context.customer]);
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    form.insertBefore(status,form.querySelector(".bb-dialog-actions"));
    const fields=new Map(Object.entries(controls));
    for(const field of form.querySelectorAll("input[name],textarea[name],select[name],[data-case-draft-field]"))
      fields.set(field.dataset.caseDraftField??field.name,field);
    const value=field=>field.type==="checkbox"?field.checked:field.value;
    const baseline=Object.fromEntries([...fields].map(([name,field])=>[name,value(field)]));
    const baselineEstimate=estimateForm.snapshot();
    if(draft){
      for(const [name,next] of Object.entries(draft.fields)){
        const field=fields.get(name);
        if(!field) continue;
        if(field.type==="checkbox") field.checked=next;
        else if(field.tagName!=="SELECT"||[...field.options].some(option=>option.value===next)) field.value=next;
      }
      estimateForm.restore(draft.estimate,draft.file,draft.manual);
      status.textContent="このタブに保存した下書きを復元しました。";
    }
    let latest=0;
    function write(data){
      const revision=++latest;
      saveDraft(storageKey,id,data).then(()=>{
        if(revision===latest) status.textContent=data?"下書き保存済み · このタブで再開できます":"";
      },()=>{
        if(revision===latest) status.textContent="下書きを保存できません。入力画面を開いたまま商談を保存してください。";
      });
    }
    function store(staged){
      const changes=Object.fromEntries([...fields].flatMap(([name,field])=>
        value(field)===baseline[name]?[]:[[name,value(field)]]));
      const {estimate,file,manual}=estimateForm.snapshot();
      const estimateChanged=JSON.stringify(estimate)!==JSON.stringify(baselineEstimate.estimate);
      const manualChanged=JSON.stringify(manual)!==JSON.stringify(baselineEstimate.manual);
      if(!staged&&!draft&&!file&&!Object.keys(changes).length&&!estimateChanged&&!manualChanged) return;
      write({...context,fields:changes,estimate:estimateChanged||file?estimate:undefined,file,manual:manualChanged?manual:undefined,staged});
    }
    form.addEventListener("input",()=>store());
    form.addEventListener("change",()=>store());
    form.addEventListener("case-draft-change",()=>store());
    return {store,clear:()=>write(null)};
  }
  function closeCasePage() {
    caseDraft=null;
    renderBuyback();
  }
  const archiveTypes={
    cases:{label:"商談",code:"no",name:"title"},
    customers:{label:"顧客",code:"code",name:"name"},
    corporations:{label:"法人",code:"code",name:"name"},
    carriers:{label:"運送会社",code:"code",name:"name"},
    transport:{label:"運送依頼",code:"requestNo",name:"carrier"},
    activities:{label:"活動履歴",code:"date",name:"note"},
    cycles:{label:"顧客周期",code:"",name:"title"},
    competitors:{label:"競合情報",code:"",name:"name"}
  };
  function archiveName(kind,record){
    const {label,code,name}=archiveTypes[kind];
    return [record[code],record[name]].filter(Boolean).join("　")||label;
  }
  const archivedOf=(d,kind)=>(d.archivedRecords??[]).filter(entry=>entry.kind===kind).map(entry=>entry.record);
  function archiveAction(kind,record){
    return button("削除",()=>confirmDeletion(archiveTypes[kind].label,archiveName(kind,record),()=>{
      const d=data();
      const current=selected(d[kind],record.id);
      if(!current) throw new Error("この項目は既に削除されています。");
      const attached=boardSync.archiveDependents(d,kind,current);
      if(attached.length) throw new Error(attached.join("・")+"が紐づいています。関連データを確認してから削除してください。");
      (d.archivedRecords??=[]).unshift({id:kind+":"+current.id,kind,record:current,at:new Date().toISOString(),by:activeUser(),operator:operator(d)});
      d[kind].splice(d[kind].indexOf(current),1);
      save(archiveTypes[kind].label+"を削除しました。「削除済み」から復元できます。");
    }),"bb-danger");
  }
  function confirmDeletion(labelText,name,action,recovery="「削除済み」から復元できます。",complete){
    const form=$("buyback-form"),dialog=$("buyback-editor");
    const heading=el("h2",labelText+"を削除");heading.id="buyback-dialog-title";
    const summary=el("p",name,"bb-wrap");
    const directions=el("p","削除を確定するには「削除」と入力してください。"+recovery,"sub");
    const phrase=input("text");phrase.autocomplete="off";phrase.maxLength=20;phrase.required=true;
    const label=el("label","確認用テキスト");label.append(phrase);
    const error=el("p",undefined,"bb-form-error");error.setAttribute("role","alert");
    const submit=el("button","削除を確定","bb-danger-solid");submit.type="submit";submit.disabled=true;
    phrase.oninput=()=>{submit.disabled=phrase.value!=="削除";};
    form.replaceChildren(heading,summary,directions,label,error,container("actions bb-dialog-actions",
      button("キャンセル",complete??(()=>dialog.close())),submit));
    form.onsubmit=handleBoardSave(form,submit,error,async()=>{
      if(phrase.value!=="削除") throw new Error("確認欄に「削除」と入力してください。");
      await action();
    },complete??(()=>dialog.close()));
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;phrase.focus();
  }
  async function restoreArchived(entry,control,status){
    if(!confirm("「"+archiveName(entry.kind,entry.record)+"」を復元しますか？")) return;
    control.disabled=true;
    try{
      await waitForBoardSave();
      const d=data();
      const stored=selected(d.archivedRecords??[],entry.id);
      if(!stored) throw new Error("この項目は既に復元されています。");
      const {kind,record}=stored;
      const missing=boardSync.archiveMissingParents(d,kind,record);
      if(missing.length) throw new Error("先に削除済みの"+missing.join("・")+"を復元してください。");
      const code=archiveTypes[kind].code;
      const unique=kind==="cases"||kind==="customers"||kind==="corporations";
      if(d[kind].some(row=>row.id===record.id||(record.sourceId&&row.sourceId===record.sourceId)||
        (unique&&text(record[code])&&normalized(row[code])===normalized(record[code])))){
        throw new Error("同じ番号・コードが登録済みです。先に登録内容を確認してください。");
      }
      (record.archiveHistory??=[]).push({deletedAt:stored.at,deletedBy:stored.by,restoredAt:new Date().toISOString(),restoredBy:activeUser()});
      d[kind].unshift(record);
      d.archivedRecords.splice(d.archivedRecords.indexOf(stored),1);
      save(archiveTypes[kind].label+"を復元しました。");
      await waitForBoardSave();
    }catch(issue){status.textContent=issue.message;}
    finally{control.disabled=false;}
  }
  function recycleBin(d){
    const status=el("p",undefined,"bb-form-error");status.setAttribute("role","alert");
    const entries=(d.archivedRecords??[]).filter(entry=>archiveTypes[entry.kind]);
    const results=container("bb-stack");
    function draw(page){
      const display=paged(entries,page,draw,"削除済み");
      results.replaceChildren(display.top,table(["種類","項目","削除日時","削除した人","操作"],display.rows.map(entry=>{
        const restore=button("復元",()=>restoreArchived(entry,restore,status));
        return [archiveTypes[entry.kind].label,archiveName(entry.kind,entry.record),displayTime(entry.at),entry.operator,restore];
      }),"削除済みの項目はありません。"),...display.bottom);
    }
    draw(0);
    return container("bb-stack",toolbar("削除済み"),results,status);
  }
  leaveBuybackEditor=()=>{
    if(!caseDraft) return true;
    if(caseDraft.form.inert||!confirmBoardBack()) return false;
    closeCasePage();
    return true;
  };
  function openForm(title,specs,commit,addContent,customize) {
    const page=Boolean(customize?.page);
    const dialog=$("buyback-editor");
    const form=page?el("form",undefined,"bb-stack bb-case-page"): $("buyback-form");
    const heading=el("h2",title);
    heading.id=page?"bb-case-page-title":"buyback-dialog-title";
    if(page) form.setAttribute("aria-labelledby",heading.id);
    const layout=customize?.scope?fieldLayout(customize.d,customize.scope):null;
    const {grid,controls,values}=fields(layout?specs.map(([id,label,...config])=>[id,settingFieldName(layout,id,label),...config]):specs);
    const more=container("bb-stack");
    const error=caption(el("p",undefined,"sub bb-form-error"),"入力エラー");error.setAttribute("role","alert");
    const submit=el("button",page?"商談を保存":"保存","primary");submit.type="submit";
    const close=()=>page?closeCasePage():dialog.close();
    const inputs=[grid];
    let additional;
    if(layout){
      const {d,scope,record}=customize;
      for(const name of layout.hidden){
        const field=controls[name];
        if(field&&!field.required) field.parentElement.hidden=true;
      }
      additional=extraControls(d,scope,record);
      const grouped=Object.fromEntries(formSections[scope].map(([id])=>[id,container(page?"bb-fields bb-case-grid":"bb-fields")]));
      for(const entry of [...grid.children,...additional.grid.children]) grouped[fieldGroup(scope,layout,entry.dataset.fieldId)].append(entry);
      for(const section of Object.values(grouped)) orderControls(section,layout.order);
      if(page){
        grid.className="bb-case-columns";
        grid.append(box("基本情報",grouped.main),box("買取条件",grouped.terms));
      }else grid.append(...grouped.main.children);
      if([...grouped.extra.children].some(entry=>!entry.hidden)) inputs.push(el("h3","追加項目"),grouped.extra);
    }
    const back=page?button("戻る",()=>{if(confirmBoardBack()) close();}):button("閉じる",close);
    const actions=container("actions bb-dialog-actions",back,submit);
    const history=page?el("aside",undefined,"box bb-panel bb-stack bb-case-past"):null;
    const sections=page?[container("bb-case-workspace",container("bb-stack",...inputs),history,more)]:[...inputs,more];
    form.replaceChildren(heading,...sections,error,actions);
    addContent?.(more,controls,submit,grid,history);
    form.onsubmit=handleBoardSave(form,submit,error,async()=>{
      const data=values();
      if(additional?.count) data.additional={...customize.record.additional,...additional.values()};
      await commit(data);
    },customize?.complete??close);
    if(page){
      if(dialog.open) dialog.close();
      if(view!=="buyback") document.querySelector('[data-view="buyback"]').click();
      caseDraft={form,state:board,user:activeUser()};
      renderBuyback();
      heading.tabIndex=-1;
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:"nearest"});
    }else{
      if(!dialog.open) dialog.showModal();
      dialog.scrollTop=0;
    }
  }
  const displayTime = value => value ? stamp.format(new Date(value)) : "記録なし";
  function caseHistory(record) {
    const section=container("bb-stack",el("h3","商談の変更履歴"));
    section.append(table(["更新日時","担当","変更項目"],(record.audit??[]).map(x=>[displayTime(x.at),x.operator,serialLabel(x.message)])));
    if (record.quoteHistory?.length) section.append(table(["日時","担当","基準額","上乗せ","提出金額"],record.quoteHistory.map(x=>[
      displayTime(x.at),x.operator,...[x.base,x.extra,x.total].map(value=>value==null?"—":amount(value))
    ])));
    if (record.followups?.length) section.append(table(["催促メール送信日時","送信者","宛先"],record.followups.map(x=>[displayTime(x.at),x.operator,x.to])));
    return section;
  }
  const originalTypes={
    xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",xls:"application/vnd.ms-excel",
    csv:"text/csv",pdf:"application/pdf",doc:"application/msword",
    docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  };
  const originalType=file=>originalTypes[file.name.toLowerCase().split(".").at(-1)];
  const validOriginal=file=>Boolean(originalType(file)&&file.size>0&&file.size<=10*1024*1024);
  const attachmentMetadata=(file,kind,id=uid())=>({id,name:file.name,kind,addedAt:new Date().toISOString(),by:activeUser()});
  async function uploadOriginal(session,entry,file){
    if(!validOriginal(file)) throw new Error("1ファイル10 MB以下のExcel・CSV・PDF・Wordを選択してください。");
    await session.uploadOriginal(entry.id,file,originalType(file));
    if(team()?.id!==entry.by) throw new Error("ログイン状態が変わりました。ファイルを確認してからもう一度お試しください。");
    return entry;
  }
  function mergeOriginals(record,entries){
    const originals=new Map((record.originals??[]).map(entry=>[entry.id,entry]));
    for(const entry of entries) originals.set(entry.id,entry);
    record.originals=[...originals.values()];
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
    const session=window.teamStore;
    const canShare=Boolean(session?.uploadOriginal);
    const author=session?.user?.id;
    const list=()=>withAttachmentStore("readonly",store=>store.index("caseId").getAll(record.id));
    const localActions=container("bb-tools");
    const activity=el("p",undefined,"sub");activity.setAttribute("role","status");
    const sharedUploads=new Map();
    const live=()=>consultation(data(),record.id);
    let busy=false;
    function removeOriginal(entry,shared){
      if(busy) return;
      const reopen=()=>{const current=data();openCase(current,consultation(current,record.id));};
      confirmDeletion("添付資料",entry.name,async()=>{
        const current=live();
        if(!current||role==="factory") throw new Error("対象の商談を開き直してください。");
        if(shared){
          current.originals=(current.originals??[]).filter(file=>file.id!==entry.id);
          (current.removedOriginalIds??=[]).push(entry.id);
        }else await withAttachmentStore("readwrite",store=>store.delete(entry.id));
        if(current.estimate?.attachmentId===entry.id){
          delete current.estimate.attachmentId;
          delete current.estimate.fileName;
        }
        const d=data(),at=new Date().toISOString();
        (current.audit??=[]).unshift({at,operator:operator(d),message:"添付資料を削除　"+entry.name});
        current.updated=at;
        save("添付資料を商談から削除しました。");
      },"添付一覧から外します。転記済みの見積内容は保持します。",reopen);
    }
    async function share(rows) {
      if(busy) return;
      busy=true;
      try{
        await waitForBoardSave();
        activity.textContent="添付原本をチームに共有中…";
        const pending=[];
        for(const {file,entry} of rows){
          if(!sharedUploads.has(entry.id)){
            await uploadOriginal(session,entry,file);
            sharedUploads.set(entry.id,entry);
          }
          pending.push(entry);
        }
        const current=live();
        if(!current||session.user?.id!==author) throw new Error("対象の商談を開き直して確認してください。");
        mergeOriginals(current,pending);
        save("添付原本を共有しました。");
        await waitForBoardSave();
        await listFiles();
        activity.textContent="登録メンバー全員がダウンロードできます。";
      }finally{busy=false;}
    }
    const listFiles=async()=>{
      const currentCase=live()??record;
      const removed=new Set(currentCase.removedOriginalIds??[]);
      const shared=(currentCase.originals??[]).filter(entry=>!removed.has(entry.id));
      const ids=new Set(shared.map(entry=>entry.id));
      const local=(await list().catch(()=>[])).filter(entry=>!ids.has(entry.id)&&!removed.has(entry.id));
      const entries=[...shared,...local].sort((a,b)=>(b.addedAt??"").localeCompare(a.addedAt??""));
      const current=entries.find(entry=>entry.id===record.estimate?.attachmentId);
      files.replaceChildren(...entries.map(entry=>{
        const download=button((entry===current?"最新の試算表　":entry.kind==="estimate"?"過去の試算表　":"")+entry.name+" をダウンロード",async()=>{
          download.disabled=true;
          activity.textContent="";
          try{
            const body=ids.has(entry.id)?await session.downloadOriginal(entry.id):entry.file;
            const url=URL.createObjectURL(body);
            const link=el("a");link.href=url;link.download=entry.name;link.click();
            setTimeout(()=>URL.revokeObjectURL(url),10000);
          }catch(issue){activity.textContent=issue.message;}
          finally{download.disabled=false;}
        });
        return container("bb-attachment-action",download,...(editable?[
          caption(button("削除",()=>removeOriginal(entry,ids.has(entry.id)),"bb-danger"),entry.name+"を削除")
        ]:[]));
      }));
      status.textContent=canShare?(shared.length?"チーム共有済み "+shared.length+"件。":"チーム共有済みの添付はありません。")+
        (local.length?" このブラウザーに保存された旧添付 "+local.length+"件。":""):
        (local.length?local.length+"件をこのブラウザーに保存しています。":"添付はまだありません。");
      localActions.replaceChildren();
      const eligible=local.filter(entry=>entry.file&&validOriginal(entry.file));
      if(editable&&canShare&&eligible.length){
        const promote=button("このブラウザーの添付をチームに共有",async()=>{
          promote.disabled=true;
          try{
            await share(eligible.map(old=>({file:old.file,entry:{...attachmentMetadata(old.file,
              old.id===record.estimate?.attachmentId?"estimate":old.kind??"reference",old.id),addedAt:old.addedAt??new Date().toISOString()}})));
          }catch(issue){activity.textContent=issue.message;}
          finally{promote.disabled=false;}
        });
        localActions.append(promote);
      }
    };
    if (editable) {
      const picker=caption(input("file"),"添付する見積リスト");
      picker.accept=".xlsx,.xls,.csv,.pdf,.doc,.docx";
      picker.multiple=true;
      let selection=[];
      picker.onchange=()=>{selection=[...picker.files].map(file=>({file,entry:attachmentMetadata(file,"reference")}));};
      const addFile=button("商談に添付",async()=>{
        if (busy||!selection.length || selection.some(({file})=>!validOriginal(file))) {
          activity.textContent="1ファイル10 MB以下のExcel・CSV・PDF・Wordを選択してください。";return;
        }
        addFile.disabled=true;picker.disabled=true;
        try {
          if(canShare) await share(selection);
          else await withAttachmentStore("readwrite",store=>{
            const addedAt=new Date().toISOString();
            let last;
            for(const {file,entry} of selection) last=store.add({...entry,caseId:record.id,file,addedAt});
            return last;
          });
          picker.value="";selection=[];
          if(!canShare) await listFiles();
        } catch(issue){activity.textContent=canShare?issue.message:"添付をブラウザーに保存できませんでした。";}
        finally {addFile.disabled=false;picker.disabled=false;}
      });
      section.append(container("bb-tools",picker,addFile),localActions);
    }
    section.append(activity);
    listFiles().catch(()=>{status.textContent="添付を読み込めませんでした。";});
    return section;
  }
  const mentionStart=/(?<![\w.+@＠-])[@＠]/gu;
  const mentionKey=value=>value.normalize("NFKC").toLowerCase();
  function mentionPeople() {
    const byName=new Map();
    for(const person of profiles()){
      const label=text(person.label);
      const key=mentionKey(label);
      if(key) byName.set(key,byName.has(key)?null:{id:person.id,label,key});
    }
    return [...byName.values()].filter(Boolean).sort((a,b)=>b.key.length-a.key.length);
  }
  function mentionedIds(message, people) {
    const value=mentionKey(message);
    const ids=new Set();
    for(const match of value.matchAll(mentionStart)){
      const tail=value.slice(match.index+1);
      const person=people.find(({key})=>tail.startsWith(key)&&(!tail[key.length]||/[\s\p{P}]/u.test(tail[key.length])));
      if(person) ids.add(person.id);
    }
    return [...ids];
  }
  function discussion(d,record) {
    const panel=container("bb-stack",el("h3","商談チャット"));
    panel.id="bb-case-chat";
    const user=team();
    const posts=[...(record.chat??[])].sort((a,b)=>a.at.localeCompare(b.at));
    const feed=container("bb-chat");
    const people=mentionPeople();
    feed.append(...posts.map(post=>{
      const inline=mentionedIds(post.message,people);
      const separate=(post.mentions??[]).filter(id=>!inline.includes(id));
      return container("bb-chat-item",el("strong",post.author),el("time",displayTime(post.at),"sub"),
        el("p",post.message,"bb-wrap"),
        ...(separate.length?[el("p",separate.map(id=>"@"+assignee(id)).join("　"),"sub")]:[]));
    }));
    if(!posts.length) feed.append(el("p","メッセージはまだありません。","sub"));
    panel.append(feed);
    if(!user||role==="factory") return panel;
    const message=caption(el("textarea"),"チャットメッセージ");
    message.maxLength=2000;message.placeholder="メッセージを入力";
    const available=people.filter(person=>person.id!==user.id);
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    let mentionAt=-1;
    const choices=choiceMenu(message,"メンション候補",({person})=>{
      const token="@"+person.label+" ";
      if(message.value.length-message.selectionEnd+mentionAt+token.length>message.maxLength){
        status.textContent="メンションを含めて2,000文字以内にしてください。";return;
      }
      message.setRangeText(token,mentionAt,message.selectionEnd,"end");
      message.focus();
      status.textContent="";
    });
    function updateMentions() {
      const before=message.value.slice(0,message.selectionStart);
      const trigger=[...before.matchAll(mentionStart)].at(-1);
      if(!trigger){choices.close();return;}
      mentionAt=trigger.index;
      const query=before.slice(mentionAt+1);
      if(/[@＠\r\n]/u.test(query)||query.length>80){choices.close();return;}
      const key=mentionKey(query.trimStart());
      const candidates=available.filter(person=>person.key.includes(key))
        .sort((a,b)=>Number(b.key.startsWith(key))-Number(a.key.startsWith(key))||a.label.localeCompare(b.label,"ja"));
      if(!candidates.length&&/\s/u.test(key)){choices.close();return;}
      choices.show(candidates.map(person=>({label:"@"+person.label,person})),candidates.length?"":"一致するユーザーがいません。");
    }
    message.addEventListener("input",event=>{if(!event.isComposing) updateMentions();});
    message.addEventListener("compositionend",updateMentions);
    message.addEventListener("click",updateMentions);
    let queued=false;
    const send=button("チャットを送信",async()=>{
      const row=consultation(data(),record.id);
      if(!row||team()?.id!==user.id||send.disabled) return;
      if(!text(message.value)){status.textContent="メッセージを入力してください。";return;}
      send.disabled=true;
      try{
        await waitForBoardSave(queued);
        if(!queued){
          row.chat??=[];
          row.chat.push({id:uid(),author:user.label,authorId:user.id,at:new Date().toISOString(),
            message:text(message.value),mentions:mentionedIds(message.value,available),readBy:[user.id]});
          queued=true;
          persist();
        }
        await waitForBoardSave();
        if(send.isConnected) openCase(data(),row,"bb-case-chat");
      }catch(error){
        status.textContent=error.message;
        if(queued){message.readOnly=true;send.textContent="保存を再試行";}
      }finally{send.disabled=false;}
    },"primary");
    panel.append(container("bb-chat-compose bb-choice-anchor",message,choices.menu),
      el("p","@ を入力して、通知するユーザーを選べます。","sub"),container("bb-tools",send),status);
    return panel;
  }
  function caseTimeline(d,record) {
    const panel=container("bb-stack",el("h3","商談履歴"));panel.id="bb-case-timeline";
    const order=caption(select([["desc","新しい順"],["asc","古い順"]],"desc"),"商談履歴の並び順");
    const entries=[
      ...(record.audit??[]).map(x=>[x.at,"変更",x.operator,serialLabel(x.message)]),
      ...(record.quoteHistory??[]).map(x=>[x.at,"見積",x.operator,[
        ["基準",x.base],["上乗せ",x.extra],["提出金額",x.total]
      ].filter(([,value])=>value!=null).map(([label,value])=>label+" "+amount(value)).join(" ／ ")]),
      ...(record.followups??[]).map(x=>[x.at,"フォロー",x.operator,"送信先 "+x.to]),
      ...d.activities.filter(x=>x.caseId===record.id).map(x=>[x.date,"活動",x.owner,x.note,role==="factory"?null:()=>editActivity(d,x)]),
      ...received(d,record.id).map(x=>[x.date,"入庫","",x.slip+" / "+x.line+"　"+x.item+"　"+x.units+"台",()=>viewReceipt(d,x)]),
      ...d.transport.filter(x=>x.caseId===record.id).map(x=>[x.pickup,"運送依頼",x.carrier,x.address+" → "+x.destination,
        role==="factory"?null:()=>openTransport(d,x)]),
      ...(record.chat??[]).map(x=>[x.at,"チャット",x.author,x.message])
    ];
    const result=container("bb-stack");
    function draw(){
      const visible=[...entries].sort((a,b)=>order.value==="asc"?a[0].localeCompare(b[0]):b[0].localeCompare(a[0]));
      result.replaceChildren(table(["日時","記録","担当","履歴詳細"],visible.map(([at,type,author,body,open])=>{
        const details=el("details");details.append(el("summary","詳細を開く"),el("p",body,"bb-wrap"));
        if(open) details.append(button("元の記録を開く",open,"link"));
        if(type==="チャット") details.append(button("チャットを開く",()=>document.getElementById("bb-case-chat")?.scrollIntoView({block:"start"}),"link"));
        return [at.length===10?at:displayTime(at),type,author,details];
      })));
    }
    order.onchange=draw;draw();panel.append(order,result);return panel;
  }
  function dealFieldValue(d,row,id,account=customer(d,row.customer)){
    switch(id){
      case "customer": return displayName(account);
      case "phase": return stageLabel(d,row.phase);
      case "ownerId": return row.ownerId?assignee(row.ownerId):row.holder;
      case "nextCheck": return row.nextCheck||followupDate(row,d);
      case "quotePaymentPolicy": case "serialCheckPolicy": return purchasePolicy(row,id);
      case "gap": return typeof row.gap==="number"?amount(row.gap):row.gap;
      default: return row[id];
    }
  }
  function customerContext(account,deal){
    return [
      ["customerCode","顧客コード",account?.code],["customerMemo","顧客の注意事項",account?.memo],
      ["payment","支払方法",customerPayment(account,"payment")],["paymentTiming","お支払いタイミング",customerPayment(account,"paymentTiming")],
      ["checkNote","照合メモ",deal.checkNote]
    ];
  }
  function dealExtraValue(d,row,field){
    const value=fieldValueLabel(d,field,row.additional?.[field.id]);
    return [value,...(row.additionalHistory?.[field.id]??[]).map(item=>"変更前の値　"+item)].filter(Boolean).join("\n");
  }
  function caseDetailFields(d,record){
    const layout=fieldLayout(d,"cases");
    const account=customer(d,record.customer);
    const standard=new Map(standardDefinitions("cases"));
    const additional=new Map(extraFields(d,"cases").map(field=>[field.id,field]));
    const sections=new Map(formSections.cases.map(([id])=>[id,[]]));
    for(const id of orderedFields("cases",layout)){
      if(layout.hidden.includes(id)) continue;
      const field=additional.get(id);
      const label=field?.label??settingFieldName(layout,id,standard.get(id));
      const value=field?dealExtraValue(d,record,field):dealFieldValue(d,record,id,account);
      sections.get(fieldGroup("cases",layout,id)).push([label,value]);
    }
    const context=customerContext(account,record).filter(([, ,value])=>populated(value));
    return container("bb-stack",...formSections.cases.flatMap(([id,label])=>{
      const entries=sections.get(id);
      return entries.length?[box(label,detailValues(entries))]:[];
    }),...(context.length?[box("顧客マスターと照合情報",detailValues(context.map(([,label,value])=>[label,value])))]:[]));
  }
  function openCase(d,record,target="") {
    if(!record) return;
    const editable=role!=="factory";
    const form=$("buyback-form"),dialog=$("buyback-editor"),user=team();
    form.removeAttribute("data-board-editor");
    if(editable&&target==="bb-case-chat"&&user){
      let changed=false;
      for(const post of record.chat??[]){
        if(post.mentions?.includes(user.id)&&!post.readBy?.includes(user.id)){
          (post.readBy??=[]).push(user.id);changed=true;
        }
      }
      if(changed) save("メンションを確認しました。");
    }
    const heading=el("h2",record.no+"　"+record.title);heading.id="buyback-dialog-title";
    const jump=id=>document.getElementById(id)?.scrollIntoView({block:"start"});
    form.replaceChildren(heading,el("p",displayName(customer(d,record.customer))+" ／ "+stageLabel(d,record.phase),"sub"),
      container("bb-tools",...(editable?[button("商談を編集",()=>editCase(d,record),"primary")]:[]),
        button("商談履歴へ",()=>jump("bb-case-timeline")),button("商談チャットへ",()=>openCase(data(),consultation(data(),record.id),"bb-case-chat"))),
      caseDetailFields(d,record),estimateView(record),caseReceipts(d,record),
      caseTimeline(d,record),discussion(d,record),attachments(record,editable),
      ...(editable?[container("bb-tools",button("この商談から新規作成",()=>editCase(d,record,"",true)),
        button("活動を記録",()=>editActivity(d,{},record.customer,record.id)),button("運送依頼を作成",()=>editTransport(d,{},record.id)))]:[]),
      container("actions bb-dialog-actions",...(editable?[archiveAction("cases",record)]:[]),button("閉じる",()=>dialog.close())));
    form.onsubmit=event=>event.preventDefault();
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
    if(target) requestAnimationFrame(()=>jump(target));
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
    return container("bb-stack",fieldSettings(d),toolbar("通知設定",button("通知設定を編集",edit)),
      box("設定内容",el("p","操作担当 "+draft.operator+" ／ 回答待ち "+draft.followDays+"日 ／ 回答期限 "+draft.replyDays+"日")));
  }
  let fieldScope="cases";
  let fieldEditor=null;
  function stageOptions(d){
    const stored=d.fieldLayout?.cases?.stages;
    const ordered=(stored?.options??[]).filter(([id])=>phases.includes(id));
    return [...ordered,...opts(phases.filter(id=>!ordered.some(([key])=>key===id)))];
  }
  const stageLabel=(d,id)=>new Map(stageOptions(d)).get(id)??id;
  const safeDay = value => text(value).length===10&&validDate(value);
  const customerPayment=(record,key)=>text(record?.[key]??record?.source?.[{payment:"支払方法",paymentTiming:"お支払いタイミング"}[key]]);
  function changeFieldValues(d,scope,field,next){
    const target=fieldChoices(d,next);
    const updates=d[scope].flatMap(record=>{
      const old=record.additional?.[field.id];
      if(!populated(old)) return [];
      const previousChoices=fieldChoices(d,field);
      const originalValues=Array.isArray(old)?old:[old];
      const labels=originalValues.map(value=>previousChoices.find(item=>item.id===value)?.label??text(value));
      let value;
      if(choiceTypes.has(next.type)){
        const sameSource=(field.source??"manual")===(next.source??"manual");
        const ids=labels.map((label,index)=>(sameSource&&target.find(item=>item.id===originalValues[index])||
          target.find(item=>normalized(item.label)===normalized(label)))?.id);
        if(ids.every(Boolean)&&(next.type==="check"||ids.length===1)) value=next.type==="check"?ids:ids[0];
      }else if(next.type==="date"){
        if(labels.length===1&&safeDay(labels[0])) value=labels[0];
      }else if(next.type==="number"){
        if(labels.length===1&&Number.isFinite(Number(labels[0]))) value=labels[0];
      }else{
        const joined=labels.join("、");
        if(next.type!=="text"||!joined.includes("\n")) value=joined;
      }
      return [{record,value,original:labels.join("、")}];
    });
    return updates;
  }
  function fieldOrderTable(sections,onMove){
    const shell=table(["順番","表示","項目名","入力方法","操作"],[]);
    shell.classList.add("bb-field-order");
    shell.setAttribute("aria-label","フォームの表示順");
    const grid=shell.firstElementChild;
    grid.tBodies[0].remove();
    let drag=null;
    let frame=0;
    for(const [title,entries] of sections){
      const body=el("tbody");
      const header=el("tr");
      const heading=el("th",title,"bb-field-order-group");
      heading.scope="rowgroup";heading.colSpan=5;
      header.append(heading);body.append(header);grid.append(body);
      for(const item of entries){
        const handle=caption(button(undefined,null,"bb-field-grip"),item.label+"の表示順を変更");
        handle.setAttribute("aria-describedby","bb-field-order-hint");
        handle.setAttribute("aria-keyshortcuts","ArrowUp ArrowDown");
        item.row=tableRow([handle,...item.cells]);
        item.row.dataset.fieldId=item.id;
        body.append(item.row);
        handle.onkeydown=event=>{
          if(event.key==="Escape"&&drag?.handle===handle){stop();return;}
          const offset={ArrowUp:-1,ArrowDown:1}[event.key];
          if(!offset||drag) return;
          event.preventDefault();
          const to=entries.indexOf(item)+offset;
          if(to>=0&&to<entries.length) move(entries,item,to,handle);
        };
        handle.onpointerdown=event=>{
          if(!event.isPrimary||event.button!==0||drag) return;
          event.preventDefault();
          handle.focus({preventScroll:true});
          handle.setPointerCapture(event.pointerId);
          drag={handle,item,entries,id:event.pointerId,startY:event.clientY,x:event.clientX,y:event.clientY};
        };
        handle.onpointermove=event=>{
          if(drag?.id!==event.pointerId||drag.handle!==handle) return;
          drag.x=event.clientX;drag.y=event.clientY;
          if(!drag.preview&&Math.abs(drag.y-drag.startY)<5) return;
          if(!drag.preview){
            drag.preview=el("div",item.label,"bb-field-drag-preview");
            drag.preview.setAttribute("aria-hidden","true");document.body.append(drag.preview);
            item.row.dataset.dragging="";
            frame=requestAnimationFrame(track);
          }
        };
        handle.onpointerup=event=>{
          if(drag?.id!==event.pointerId||drag.handle!==handle) return;
          drag.x=event.clientX;drag.y=event.clientY;
          const target=drag.preview?updateTarget():null;
          stop();
          if(!target) return;
          const siblings=entries.filter(entry=>entry!==item);
          const index=siblings.indexOf(target.item)+(target.after?1:0);
          move(entries,item,index,handle);
        };
        handle.onpointercancel=handle.onlostpointercapture=event=>{
          if(drag?.handle===handle&&drag.id===event.pointerId) stop();
        };
      }
    }
    function move(entries,item,index,handle){
      const from=entries.indexOf(item);
      if(from===index) return;
      entries.splice(from,1);entries.splice(index,0,item);
      item.row.parentElement.insertBefore(item.row,entries[index+1]?.row??null);
      handle.focus({preventScroll:true});
      handle.scrollIntoView({block:"nearest",inline:"nearest"});
      onMove(sections.flatMap(([,items])=>items.map(({id})=>id)));
    }
    function updateTarget(){
      const {preview,item,entries,x,y}=drag;
      const bounds=shell.getBoundingClientRect();
      const group=item.row.parentElement.getBoundingClientRect();
      preview.style.left=Math.max(8,bounds.left+8)+"px";
      preview.style.maxWidth=Math.min(bounds.width-16,window.innerWidth-16)+"px";
      preview.style.top=Math.min(Math.max(y,24),window.innerHeight-24)+"px";
      const inBounds=x>=bounds.left&&x<=bounds.right&&y>=Math.max(bounds.top,group.top)&&y<=Math.min(bounds.bottom,group.bottom);
      const siblings=entries.filter(entry=>entry!==item);
      const next=inBounds&&siblings.find(entry=>{
        const rect=entry.row.getBoundingClientRect();
        return y<rect.top+rect.height/2;
      });
      const result=inBounds&&siblings.length?{item:next||siblings.at(-1),after:!next}:null;
      if(result?.item===drag.target?.item&&result?.after===drag.target?.after) return result;
      if(drag.target) delete drag.target.item.row.dataset.dropAt;
      if(result) result.item.row.dataset.dropAt=result.after?"after":"before";
      drag.target=result;
      return result;
    }
    function track(){
      if(!drag) return;
      if(!shell.isConnected){stop();return;}
      const rect=shell.getBoundingClientRect();
      const top=Math.max(rect.top+grid.tHead.offsetHeight,0),bottom=Math.min(rect.bottom,window.innerHeight);
      if(drag.x>=rect.left&&drag.x<=rect.right&&drag.y>=rect.top&&drag.y<=rect.bottom){
        if(drag.y<top+30) shell.scrollTop-=9;
        else if(drag.y>bottom-30) shell.scrollTop+=9;
      }
      updateTarget();
      frame=requestAnimationFrame(track);
    }
    function stop(){
      const {item,handle,id,preview,target}=drag;
      drag=null;cancelAnimationFrame(frame);
      delete item.row.dataset.dragging;
      if(target) delete target.item.row.dataset.dropAt;
      preview?.remove();
      if(handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    }
    return shell;
  }
  function fieldSettings(d){
    const scope=fieldScope,layout=fieldLayout(d,scope);
    const apply=(message,redraw=true)=>{
      (d.fieldLayout??={})[scope]=layout;
      save(message,redraw);
    };
    const switcher=container("bb-tools bb-setting-tabs",...[["customers","顧客情報"],["cases","商談情報"]].map(([id,label])=>{
      const toggle=button(label,()=>{fieldScope=id;fieldEditor=null;renderBuyback();});
      toggle.setAttribute("aria-pressed",String(id===scope));
      return toggle;
    }));
    function edit(id){fieldEditor=id;renderBuyback();}
    function mark(id,label,fixed=false){
      const check=caption(input("checkbox"),label+"を表示");
      check.checked=fixed||!layout.hidden.includes(id);
      check.disabled=fixed;
      check.onchange=()=>{
        layout.hidden=check.checked?layout.hidden.filter(key=>key!==id):[...layout.hidden,id];
        if(scope==="cases"&&receiptCountFields.includes(id)) layout.receiptCountsCustomized=true;
        apply("項目の表示設定を保存しました。");
      };
      return container("bb-tools bb-display",check,...(fixed?[el("small","固定")]:[]));
    }
    const method=id=>typeLabel.get(layout.methods?.[id]??standardMethods[scope][id]?.[0])??methodHints[id]??"自由入力（1行）";
    const active=extraFields(d,scope);
    const names=new Map([...standardDefinitions(scope).map(([id,label])=>[id,settingFieldName(layout,id,label)]),
      ...active.map(({id,label})=>[id,label])]);
    const editStandard=(id)=>container("bb-tools",button("編集",()=>edit(id),"link"),
      ...(id==="phase"?[button("選択肢を編集",()=>edit("phase-options"),"link")]:[]));
    const configured=[
      ...fixedFields[scope].map(([id,,type])=>[mark(id,names.get(id),true),el("strong",names.get(id)),type,
        editStandard(id),id,names.get(id)]),
      ...optionalFields[scope].map(([id])=>[mark(id,names.get(id)),el("strong",names.get(id)),method(id),
        editStandard(id),id,names.get(id)]),
      ...active.map(field=>[mark(field.id,field.label),el("strong",field.label),typeLabel.get(field.type),
        button("編集",()=>edit(field.id),"link"),field.id,field.label])
    ];
    const original=new Map(configured.map(([show,name,method,edit,id,label])=>[id,{id,label,cells:[show,name,method,edit]}]));
    const sections=formSections[scope].map(([group,title])=>[title,
      orderedFields(scope,layout).filter(id=>fieldGroup(scope,layout,id)===group).map(id=>original.get(id))]).filter(([,items])=>items.length);
    const ranking=fieldOrderTable(sections,order=>{
      layout.order=order;apply("入力項目の表示順を保存しました。",false);
    });
    const hint=el("p","ハンドルで並べ替えます（キーボードは ↑ ↓）。グループを移すには「編集」で配置先を選びます。","sub");
    hint.id="bb-field-order-hint";
    const list=box((scope==="cases"?"商談情報":"顧客情報")+"の項目",
      container("bb-tools",button("＋ 項目を追加",()=>edit("new"),"primary")),
      hint,ranking,
      el("p","任意項目のチェックを外すと登録・編集画面で非表示になります。登録済みの値は保持されます。","sub"));
    const retired=layout.custom.filter(field=>field.retired);
    if(retired.length){
      const restore=el("details",undefined,"bb-inline-details");
      restore.append(el("summary","削除済みの追加項目"),container("bb-tools",...retired.map(field=>button(field.label+"を復元",()=>{
        if([...names.values()].some(name=>normalized(name)===normalized(field.label))){taskNotice().textContent="同名の項目があるため復元できません。";return;}
        field.retired=false;apply("項目を復元しました。");
      }))));
      list.append(restore);
    }
    let editor=el("div");
    editor.hidden=true;
    if(fieldEditor==="phase-options"&&scope==="cases") editor=stageEditor();
    else if(standardDefinitions(scope).some(([id])=>id===fieldEditor)) editor=standardEditor(fieldEditor);
    else if(fieldEditor==="new"||active.some(field=>field.id===fieldEditor)) editor=customEditor(active.find(field=>field.id===fieldEditor));
    else editor=box("項目の編集",el("p","一覧で編集する項目を選ぶか、新しい項目を追加してください。","sub"));
    return container("bb-stack",toolbar("項目設定",switcher),container("bb-settings-grid",list,editor));

    function editorBox(title,commit){
      const form=el("form",undefined,"bb-stack bb-setting-editor");
      const message=el("p",undefined,"bb-form-error");
      message.setAttribute("role","alert");
      const submit=el("button","項目を保存","primary");submit.type="submit";
      form.onsubmit=event=>{event.preventDefault();try{commit();}catch(error){message.textContent=error.message;}};
      form.dataset.boardEditor="";
      const actions=container("bb-tools bb-settings-actions",button("キャンセル",()=>{if(confirmBoardBack()) edit(null);}),submit);
      const body=container("bb-stack");
      form.append(body,message,actions);
      return {section:box(title,form),body,actions,message};
    }
    function checkedName(value,id){
      const label=text(value);
      if(!label) throw new Error("項目名を入力してください。");
      if([...names].some(([key,name])=>key!==id&&normalized(name)===normalized(label))) throw new Error("同じ名前の項目があります。");
      return label;
    }
    function placementControls(id){
      const current=id?fieldGroup(scope,layout,id):"extra";
      const {grid,controls}=fields([
        ["group","フォームの配置先","select",current,formSections[scope]],
        ["after","配置する位置","select","",[]]
      ]);
      const ordered=orderedFields(scope,layout);
      const members=group=>ordered.filter(key=>fieldGroup(scope,layout,key)===group);
      function options(position){
        controls.after.replaceChildren(...[["first","先頭"],["last","末尾"],...members(controls.group.value)
          .filter(key=>key!==id).map(key=>[key,names.get(key)+"の直後"])].map(([key,label])=>{
          const option=el("option",label);option.value=key;return option;
        }));
        controls.after.value=position;
      }
      controls.group.onchange=()=>options("last");
      options(id?(members(current)[members(current).indexOf(id)-1]??"first"):"last");
      return {grid,save(fieldId){
        const group=controls.group.value,after=controls.after.value;
        (layout.groups??={})[fieldId]=group;
        const grouped=formSections[scope].map(([key])=>[key,orderedFields(scope,layout).filter(field=>field!==fieldId&&fieldGroup(scope,layout,field)===key)]);
        const target=grouped.find(([key])=>key===group)[1];
        const index=after==="first"?0:after==="last"?target.length:target.indexOf(after)+1;
        target.splice(index,0,fieldId);
        layout.order=grouped.flatMap(([,items])=>items);
      }};
    }
    function standardEditor(id){
      const label=names.get(id);
      const types=standardMethods[scope][id];
      const saved=layout.methods?.[id]??types?.[0];
      const {grid,controls}=fields([["label","項目名","text",label,null,true],
        ...(types?[["type","入力方法","select",saved,types.map(type=>[type,typeLabel.get(type)])]]:[])]);
      const placement=placementControls(id);
      const editor=editorBox(label+"を編集",()=>{
        const updated=checkedName(controls.label.value,id);
        if(id==="payment"&&controls.type.value==="select"){
          const options=[...new Map(controls.choices.value.split(/\r?\n/).map(text).filter(Boolean).map(value=>[normalized(value),value])).values()];
          if(!options.length) throw new Error("支払方法の選択肢を1行に1件入力してください。");
          layout.paymentOptions=options;
        }
        if(types) (layout.methods??={})[id]=controls.type.value;
        (layout.labels??={})[id]=updated;
        placement.save(id);fieldEditor=null;apply("項目の設定を保存しました。");
      });
      editor.body.append(grid,placement.grid);
      if(id==="payment"){
        const {grid:choices,controls:items}=fields([["choices","選択肢（1行に1件）","textarea",
          (layout.paymentOptions??defaultPaymentOptions).join("\n")]]);
        controls.choices=items.choices;
        controls.type.onchange=()=>{choices.hidden=controls.type.value!=="select";};
        controls.type.onchange();
        editor.body.append(choices);
        return editor.section;
      }
      if(saved==="textarea") controls.type.onchange=()=>{
        if(controls.type.value==="text"&&d[scope].some(row=>text(row[id]).includes("\n"))){
          controls.type.setCustomValidity("改行が含まれる既存データがあるため、複数行を選択してください。");
        }else controls.type.setCustomValidity("");
      };
      return editor.section;
    }
    function reorder(list,index,direction,draw){
      const target=index+direction;
      [list[index],list[target]]=[list[target],list[index]];
      draw();
    }
    function moves(list,index,draw){
      const up=caption(button("↑",()=>reorder(list,index,-1,draw)),"上へ移動");
      const down=caption(button("↓",()=>reorder(list,index,1,draw)),"下へ移動");
      up.disabled=index===0;down.disabled=index===list.length-1;
      return container("bb-tools bb-rank",up,down);
    }
    function stageEditor(){
      const options=stageOptions(d).map(([id,label])=>({id,label}));
      let initial=layout.stages?.initial??phases[0];
      const editor=editorBox("商談状況の選択肢",()=>{
        const labels=options.map(option=>text(option.label));
        if(labels.some(label=>!label)||new Set(labels.map(normalized)).size!==labels.length) throw new Error("表示名を入力し、重複を解消してください。");
        layout.stages={options:options.map(({id,label})=>[id,text(label)]),initial};
        fieldEditor=null;apply("商談状況の表示設定を保存しました。");
      });
      const list=container("bb-stack");
      function draw(){
        list.replaceChildren(table(["順序","表示名","連動先","初期値"],options.map((option,i)=>{
          const title=caption(input("text",option.label),option.id+"の表示名");title.required=true;title.maxLength=40;
          title.oninput=()=>{option.label=title.value;};
          const choice=caption(input("radio"),option.id+"を初期値にする");choice.name="bb-stage-initial";choice.checked=initial===option.id;
          choice.onchange=()=>{initial=option.id;};
          return [moves(options,i,draw),title,option.id,choice];
        })));
      }
      draw();
      editor.body.append(el("p","プルダウン（単一選択）","bb-method-label"),
        el("p","商談フォームの表示名・順番・初期値を設定します。ボードの工程との紐づけは維持されます。","sub"),list);
      return editor.section;
    }
    function customEditor(field){
      const {grid,controls}=fields([["label","項目名","text",field?.label,null,true],
        ["type","入力方法","select",field?.type??"text",customTypes,true],
        ["source","候補の参照先","select",field?.source??"manual",masterSources]]);
      controls.label.maxLength=60;
      let options=structuredClone(field?.options??[]),initial=structuredClone(field?.initial??"");
      const editor=editorBox(field?"項目を編集":"項目を追加",()=>{
        const label=text(controls.label.value),type=controls.type.value;
        const source=type==="search"?controls.source.value:"manual";
        const usesOptions=choiceTypes.has(type)&&source==="manual";
        checkedName(label,field?.id);
        if(usesOptions&&(!options.length||options.some(option=>!text(option.label)))) throw new Error("選択肢を1件以上入力してください。");
        if(usesOptions&&new Set(options.map(option=>normalized(option.label))).size!==options.length) throw new Error("同じ選択肢があります。");
        const defaults=(Array.isArray(initial)?initial:[initial]).filter(id=>options.some(option=>option.id===id));
        const next={label,type,source,options:options.map(option=>({...option,label:text(option.label)})),
          initial:usesOptions?(type==="check"?defaults:defaults[0]??""):undefined};
        if(field){
          const activeOldChoices=fieldChoices(d,field);
          const activeNextChoices=fieldChoices(d,next);
          const removed=activeOldChoices.some(option=>!activeNextChoices.some(item=>item.id===option.id));
          if(field.type!==type||(field.source??"manual")!==source||removed){
            const updates=changeFieldValues(d,scope,field,next);
            const archive=updates.filter(row=>row.value===undefined);
            if(archive.length&&!confirm(archive.length+"件は新しい形式にそのまま変換できません。以前の値を詳細に保存し、新しい入力欄を空欄にしてよろしいですか？")) return;
            for(const {record,value,original} of updates){
              if(value!==undefined) record.additional[field.id]=value;
              else{
                delete record.additional[field.id];
                const history=record.additionalHistory??={};
                (history[field.id]??=[]).push(original);
              }
            }
          }
          Object.assign(field,next);
        }
        const id=field?.id??uid();
        if(!field) layout.custom.push({id,...next});
        placement.save(id);
        fieldEditor=null;apply("項目の設定を保存しました。");
      });
      const placement=placementControls(field?.id);
      const optionsBox=container("bb-stack");
      const optionList=container("bb-stack");
      function draw(){
        const type=controls.type.value;
        controls.source.parentElement.hidden=type!=="search";
        optionsBox.hidden=!choiceTypes.has(type)||(type==="search"&&controls.source.value!=="manual");
        if(optionsBox.hidden) return;
        const multiple=type==="check";
        optionList.replaceChildren(table(["順序","表示名","初期値","操作"],options.map((option,i)=>{
          const title=caption(input("text",option.label),"選択肢 "+(i+1));title.maxLength=80;
          title.oninput=()=>{option.label=title.value;};
          const choose=caption(input(multiple?"checkbox":"radio"),"選択肢 "+(i+1)+"を初期値にする");
          choose.name="bb-option-default";choose.checked=(Array.isArray(initial)?initial:[initial]).includes(option.id);
          choose.onchange=()=>{
            if(!multiple){initial=option.id;return;}
            const ids=Array.isArray(initial)?initial:[initial];
            initial=choose.checked?[...ids,option.id]:ids.filter(id=>id!==option.id);
          };
          return [moves(options,i,draw),title,choose,button("削除",()=>{options=options.filter(row=>row.id!==option.id);draw();},"link")];
        }),"選択肢を追加してください。"));
      }
      controls.type.onchange=draw;controls.source.onchange=draw;
      const addOption=button("＋ 選択肢を追加",()=>{
        options.push({id:uid(),label:""});draw();optionList.querySelector("tbody tr:last-child input[type=text]")?.focus();
      });
      optionsBox.append(toolbar("選択肢",addOption,button("初期値を解除",()=>{initial="";draw();})),optionList);
      draw();
      editor.body.append(grid,placement.grid,el("p","追加後も入力方法を変更できます。変更時は既存の値を確認します。","sub"),optionsBox);
      if(field) editor.actions.prepend(button("項目を削除",()=>confirmDeletion("追加項目",field.label,()=>{
        field.retired=true;fieldEditor=null;apply("項目を画面から削除しました。");
      },"登録済みの値を保持します。項目設定で復元できます。"),"bb-danger"));
      return editor.section;
    }
  }
  function notices(d) {
    const overdue=d.cases.filter(x=>waiting(x,d));
    const dates=d.activities.filter(x=>x.nextDate===today());
    return container("bb-stack",
      box("見積アラート",table(["商談","担当／営業事務","操作"],overdue.map(x=>[x.no+"　"+x.title,[x.holderEmail,d.settings.office].filter(Boolean).join(" / ")||"宛先未設定",followupCopy(d,x)]))),
      box("本日が次回予定日",table(["顧客","種別","内容"],dates.map(x=>[customerName(d,x.customer),x.type,x.note]))),
      box("受注・受付連絡",table(["日時","通知","操作"],d.notices.map(x=>[displayTime(x.at),x.message,button("連絡メールの下書き",()=>{
        const address=d.settings.acceptance;
        if (!address) {$("buyback-notice").textContent="設定で受付通知の共通宛先を登録してください。";return;}
        window.location.href="mailto:"+encodeURIComponent(address)+"?subject="+encodeURIComponent("受注・受付連絡")+"&body="+encodeURIComponent(x.message);
      })]))));
  }
  function purchasePolicy(record,key) {
    const [,sourceName,options]=purchasePolicies[key];
    const value=record?.[key]??record?.source?.[sourceName];
    return options.find(option=>normalized(option)===normalized(value))??"";
  }
  function policyFields(record) {
    return Object.entries(purchasePolicies).map(([id,[label,,options]])=>
      [id,label,"select",purchasePolicy(record,id),[["","未設定"],...opts(options)]]);
  }
  function editCustomer(d,record={}) {
    const layout=fieldLayout(d,"customers");
    const payment=customerPayment(record,"payment");
    const paymentMethod=layout.methods?.payment??"select";
    const paymentOptions=[...new Set([...(layout.paymentOptions??defaultPaymentOptions),payment])].filter(Boolean);
    let savedId;
    openForm(record.id?"顧客を編集":"顧客を登録",[
      ["code","顧客コード","text",record.code,null,!record.sourceId],["name","顧客名","text",record.name,null,true],
      ["corporationId","親法人","select",record.corporationId??"",[["","未設定"],...masterRows.corporations(d).map(x=>[x.id,x.label])]],
      ["group","親会社・グループ","text",record.group],["contact","ご担当者","text",record.contact],
      ["email","メール","email",record.email],["phone","電話","tel",record.phone],
      ["address","引取先住所","text",record.address],["carrier","既定の運送業者","text",record.carrier],
      ["ownerId","担当アカウント","select",record.ownerId??(record.id?"":activeUser()),assignees()],
      ["followDays","催促までの日数（空欄は共通設定）","number",record.followDays],
      ["payment","支払方法",paymentMethod,payment,[["","未設定"],...opts(paymentOptions)]],
      ["paymentTiming","お支払いタイミング","text",customerPayment(record,"paymentTiming")],
      ["factory","既定の搬入先工場","select",record.factory,[["","未設定"],...opts(factories)]],
      ...policyFields(record),
      ["memo","注意事項",fieldLayout(d,"customers").methods?.memo??"textarea",record.memo]
    ],values=>{
      if ((!values.code&&!record.sourceId)||!values.name) throw new Error("顧客コードと顧客名を入力してください。");
      if (normalized(record.code)!==normalized(values.code)&&[...d.customers,...archivedOf(d,"customers")].some(x=>x.id!==record.id&&normalized(x.code)===normalized(values.code))) throw new Error("その顧客コードは使用済みです。「削除済み」も確認してください。");
      const parent=selected(d.corporations,values.corporationId);
      if(parent) values.group=parent.name;
      if (values.followDays) {
        values.followDays=integer(values.followDays,"催促日数",365);
        if(!values.followDays) throw new Error("催促日数は1日以上を指定するか空欄にしてください。");
      }
      const entry=record.id?record:{id:uid()};
      Object.assign(entry,values);
      if(!record.id) d.customers.push(entry);
      savedId=entry.id;
      save("顧客を保存しました。");
    },(more,controls)=>{
      carrierSuggestions(d,controls.carrier);
      if((fieldLayout(d,"customers").methods?.corporationId??"search")==="search")
        searchChoice(controls.corporationId,settingFieldName(layout,"corporationId","親法人"),[{id:"",label:""},...masterRows.corporations(d)]);
      if(record.source) more.append(sourceFields(record.source));
    },{d,scope:"customers",record,complete:()=>{
      const current=data();
      openCustomer(current,customer(current,savedId));
    }});
  }
  function sourceFields(source) {
    const detail=el("details",undefined,"bb-kv");
    detail.append(el("summary","移管元の項目"),table(["項目","内容"],Object.entries(source??{}).map(([label,value])=>[serialLabel(label),value])));
    return detail;
  }
  function editCorporation(d,record={}) {
    openForm(record.id?"法人を編集":"法人を登録",[
      ["code","法人コード","text",record.code],["name","法人名","text",record.name,null,true],
      ["category","区分","text",record.category],["invoice","適格請求書番号","text",record.invoice],
      ["memo","注意事項","textarea",record.memo]
    ],values=>{
      if(values.code&&normalized(record.code)!==normalized(values.code)&&[...d.corporations,...archivedOf(d,"corporations")].some(x=>normalized(x.code)===normalized(values.code))) throw new Error("その法人コードは使用済みです。「削除済み」も確認してください。");
      if(record.id){
        Object.assign(record,values);
        for(const row of d.customers) if(row.corporationId===record.id) row.group=values.name;
      }else d.corporations.push({id:uid(),...values});
      save("法人を保存しました。");
    },more=>{
      if(record.id) more.append(table(["顧客コード","顧客名"],d.customers.filter(x=>x.corporationId===record.id).map(x=>[
        x.code,button(displayName(x),()=>openCustomer(d,x),"link")
      ]),"紐づいた顧客はありません。"),archiveAction("corporations",record));
      if(record.source) more.append(sourceFields(record.source));
    });
  }
  function paged(rows,page,show,label) {
    const size=100;
    const last=Math.max(0,Math.ceil(rows.length/size)-1);
    const index=Math.max(0,Math.min(last,page));
    function controls(position){
      const nav=caption(el("nav",undefined,"bb-tools bb-pagination"),label+"のページ送り（"+position+"）");
      nav.tabIndex=-1;
      const move=offset=>{
        const list=nav.parentElement;
        show(index+offset);
        const top=list.querySelector(":scope > .bb-pagination");
        top.scrollIntoView({block:"start",inline:"nearest"});
        const focus=top.querySelector(`[data-page-offset="${offset}"]:enabled`)??top.querySelector("button:enabled")??top;
        focus.focus({preventScroll:true});
      };
      const previous=button("前の100件",()=>move(-1));
      const next=button("次の100件",()=>move(1));
      previous.disabled=index===0;
      next.disabled=index===last;
      previous.dataset.pageOffset="-1";
      next.dataset.pageOffset="1";
      nav.append(el("span",number.format(rows.length)+"件　"+(index+1)+" / "+(last+1)+"ページ","sub"),previous,next);
      return nav;
    }
    return {
      index,
      rows:rows.slice(index*size,(index+1)*size),
      top:controls("上部"),
      bottom:last>0?[controls("末尾")]:[]
    };
  }
  let corporationSearch="",corporationPage=0;
  function corporationMaster(d) {
    const search=caption(input("search",corporationSearch),"法人コード・法人名を検索");
    search.placeholder="法人コード・法人名";
    const output=container("bb-stack");
    function fill(page) {
      const rows=d.corporations.filter(row=>normalized(row.code+" "+row.name).includes(normalized(corporationSearch)));
      const counts=new Map();
      for(const row of d.customers) if(row.corporationId) counts.set(row.corporationId,(counts.get(row.corporationId)??0)+1);
      const visible=paged(rows,page,fill,"法人マスター");
      corporationPage=visible.index;
      output.replaceChildren(visible.top,table(["法人コード","法人名","区分","顧客数"],visible.rows.map(row=>[
        row.code,button(row.name,()=>editCorporation(d,row),"link"),row.category,counts.get(row.id)??0
      ]),undefined,[8,16,7,6]),...visible.bottom);
    }
    search.oninput=()=>{corporationSearch=search.value;fill(0);};fill(corporationPage);
    return container("bb-stack",toolbar("法人マスター",button("＋ 法人を登録",()=>editCorporation(d),"primary")),search,output);
  }
  function nextNumber(d) {
    const unavailable=new Set([...d.cases,...archivedOf(d,"cases")].map(row=>normalized(row.no)));
    let no;
    do{no="B-"+d.next++;}while(unavailable.has(normalized(no)));
    return no;
  }
  function estimateSurcharge(record){
    if(record.estimate?.surcharge) return record.estimate.surcharge;
    const types=[...new Set(record.lines.map(line=>line.type).filter(Boolean))];
    if(!types.length) return null;
    return {columns:types,rows:[{label:"",values:types.map(type=>{
      const prices=[...new Set(record.lines.filter(line=>line.type===type)
        .map(line=>line.extra).filter(price=>typeof price==="number"))].sort((a,b)=>a-b);
      return prices.length===1?prices[0]:prices.map(price=>number.format(price)+"円").join(" / ");
    })}]};
  }
  const estimateForms=["P","G","W","S","非"];
  function estimateBreakdownRows(record){
    const quote=record.estimate;
    const counts=quote?.quantities?.length?quote.quantities:record.lines.length?types.map(label=>({
      label,units:totalUnits(record.lines.filter(line=>line.type===label))
    })):[];
    const surcharge=estimateSurcharge(record);
    const shapeHeader=surcharge?.rows.find(row=>[row.label,...row.values].some(value=>text(value)==="形態"));
    const description=shapeHeader?.values.findIndex(value=>text(value)==="形態")??-1;
    const cellValue=value=>typeof value==="number"?number.format(value)+"円":text(value);
    const labelFor=value=>text(value).replace(/^\d+行目$|^[A-Z]+列$/iu,"").replace(/[A-Z]+列(?:の)?/giu,"").trim();
    const values=surcharge?.rows.filter(row=>row!==shapeHeader)??[];
    const columns=new Map(surcharge?.source==="manual"?estimateForms.map(label=>[normalized(label),{label}]):[]);
    for(const row of counts) columns.set(normalized(row.label),{label:row.label,units:row.units});
    for(const [index,column] of (surcharge?.columns??[]).entries()){
      if(index===description||!values.some(row=>text(row.values[index]))) continue;
      const label=labelFor(shapeHeader?.values[index])||labelFor(column);
      const shapeKey=normalized(label);
      const key=label&&columns.get(shapeKey)?.index===undefined?shapeKey:"column:"+index;
      const entry=columns.get(key)??{label:label||"形態未指定"};
      entry.index=index;columns.set(key,entry);
    }
    const entries=[...columns.values()];

    const data=values.flatMap(row=>{
      const cells=entries.map(({index})=>cellValue(row.values[index]));
      if(cells.every(value=>!value)) return [];
      const descriptor=labelFor(row.label)||labelFor(row.values[description]);
      const measure=descriptor?(/単価/u.test(descriptor)?descriptor:"上乗せ単価（"+descriptor+"）"):"上乗せ単価";
      return [[measure,...cells.map(value=>value||"—")]];
    });
    return {entries,prices:data};
  }
  function estimateBreakdown(record){
    const {entries,prices}=estimateBreakdownRows(record);
    if(!entries.length) return el("p","台数・上乗せ単価は未登録です。","sub");
    const breakdown=table(["形態",...entries.map(({label})=>label)],[
      ["台数",...entries.map(({units})=>units==null?"—":number.format(units)+"台")],...prices
    ]);
    breakdown.classList.add("bb-estimate-breakdown");
    breakdown.setAttribute("aria-label","形態別の台数・上乗せ単価");
    return breakdown;
  }
  function estimateOverview(record) {
    const quote=record.estimate;
    const submitted=estimateAmount(record);
    return container("bb-stack",
      container("bb-grid",
        container("box bb-kpi",el("span","提出金額","sub"),el("strong",submitted==null?"—":amount(submitted))),
        container("box bb-kpi",el("span","形態別台数の合計","sub"),el("strong",hasEstimateUnits(record)?number.format(estimateUnits(record))+"台":"—"))),
      ...(quote?.fileName?[el("p","転記元　"+quote.fileName,"sub")]:[]),
      el("h4","形態別の台数・上乗せ単価"),estimateBreakdown(record)
    );
  }
  function estimateView(record) {
    return container("bb-stack",el("h3","見積明細"),estimateOverview(record),
      ...(text(record.estimate?.other)?[el("h4","その他上乗せ"),el("p",record.estimate.other,"bb-wrap")]:[]));
  }
  function earlierCases(d,record,key,date) {
    if(!key) return [];
    return d.cases.filter(row=>!row.archived&&row.customer===key&&row.id!==record.id&&
      (row.created<date||(row.created===date&&(!record.id||row.no.localeCompare(record.no,"ja",{numeric:true})<0))))
      .sort((a,b)=>b.created.localeCompare(a.created)||b.no.localeCompare(a.no,"ja",{numeric:true}));
  }
  function previousCase(d,record,key,date,filter=()=>true) {
    return earlierCases(d,record,key,date).find(filter);
  }
  function registeredOwner(record) {
    if(!record) return "";
    const people=profiles();
    if(people.some(person=>person.id===record.ownerId)) return record.ownerId;
    const name=normalized(record.holder);
    if(!name) return "";
    const matches=people.filter(person=>normalized(person.label)===name);
    return matches.length===1?matches[0].id:"";
  }
  function memoWithMaster(masterNote,previous,separator) {
    const format=value=>separator===" / "?text(value).replace(/\s*\r?\n\s*/g," / "):text(value);
    const master=format(masterNote);
    const preceding=format(previous?.memo);
    if(!master) return {combined:preceding,master};
    const oldPrefix=format(previous?.memoMasterPrefix);
    const note=oldPrefix&&preceding===oldPrefix?"":
      oldPrefix&&preceding.startsWith(oldPrefix+separator)?preceding.slice(oldPrefix.length+separator.length):preceding;
    const combined=note===master||note.startsWith(master+separator)?note:[master,note].filter(Boolean).join(separator);
    return {combined,master};
  }
  function estimateEditor(d,record,controls,submit,history,copy=false) {
    const stripped=({attachmentId,fileName,...estimate})=>estimate;
    let lines=copy?[]:record.lines??[];
    let draft=structuredClone(copy?{surcharge:estimateSurcharge(record),other:record.estimate?.other??""}:record.estimate??{});
    let original,manuallyChanged=false;
    const picker=caption(input("file"),"試算表Excelを選択");picker.accept=".xlsx";
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    const overview=container("bb-stack");
    const other=el("textarea");other.value=draft.other??"";other.maxLength=2000;
    other.oninput=()=>{manuallyChanged=true;};
    const notes=el("label","その他上乗せ");notes.append(other);
    const changed=()=>other.dispatchEvent(new Event("case-draft-change",{bubbles:true}));
    const resolveManual=(surcharge,entry)=>{
      const shapeHeader=surcharge?.rows.find(row=>row.values.some(value=>text(value)==="形態"));
      const values=surcharge?.rows.find(row=>row!==shapeHeader&&row.values.some(value=>typeof value==="number"))?.values??[];
      const labels=shapeHeader?.values??surcharge?.columns??[];
      const existing=new Map(labels.map((label,index)=>[normalized(label),values[index]]));
      const restored=new Map(entry?.rows.map(row=>[normalized(row.label),row.value]));
      return {rows:estimateForms.map(label=>{
        const key=normalized(label);
        return {label,value:text(restored.get(key)??existing.get(key))};
      }),modified:entry?.modified??false};
    };
    let manual=(!copy&&draft.surcharge?.source==="manual")?resolveManual(draft.surcharge):null;
    const manualControls=el("fieldset",undefined,"bb-stack bb-manual-surcharge");
    const manualList=container("bb-manual-values");
    const manualToggle=button("上乗せ単価を直接入力",()=>{
      manual=resolveManual(draft.surcharge);
      drawManual();manualList.querySelector("input")?.focus();changed();
    });
    function manualValue(strict){
      const inUse=manual.rows.filter(row=>row.value!==""||row.invalid);
      const valid=inUse.filter(row=>!row.invalid&&/^-?\d+$/.test(row.value)&&Number.isSafeInteger(Number(row.value)));
      if(strict&&valid.length!==inUse.length) throw new Error("上乗せ単価は円単位の整数で入力してください。");
      const previous=draft.surcharge?.source==="manual"?draft.surcharge:null;
      const legacy=(previous?.columns??[]).flatMap((label,index)=>estimateForms.includes(text(label).normalize("NFKC"))?[]:
        [{label,value:previous.rows[0]?.values[index]??""}]);
      if(!valid.length&&!legacy.length) return null;
      const values=new Map(valid.map(row=>[row.label,Number(row.value)]));
      return {source:"manual",columns:[...estimateForms,...legacy.map(row=>row.label)],rows:[{label:"",values:[
        ...estimateForms.map(label=>values.get(label)??""),...legacy.map(row=>row.value)
      ]}]};
    }
    const currentEstimate=(strict=false)=>manual?.modified?{...draft,surcharge:manualValue(strict)}:draft;
    const draw=()=>overview.replaceChildren(estimateOverview({lines,estimate:currentEstimate()}));
    function drawManual(){
      manualControls.hidden=!manual;manualToggle.hidden=!!manual;
      if(!manual) return;
      manualList.replaceChildren(...manual.rows.map(row=>{
        const label=el("label",row.label);
        const value=caption(input("number",row.value),row.label+"の上乗せ単価（円）");
        value.step="1";value.placeholder="—";
        value.oninput=()=>{
          row.value=value.value;row.invalid=value.validity.badInput;
          manual.modified=true;manuallyChanged=true;draw();changed();
        };
        label.append(value);return label;
      }));
    }
    manualControls.append(el("legend","形態別上乗せ単価（円）"),manualList,
      button("直接入力を取り消す",()=>{manual=null;drawManual();draw();changed();}));
    drawManual();
    let selection=0;
    picker.onchange=async()=>{
      const file=picker.files?.[0];
      if(!file) return;
      const reading=++selection;
      submit.disabled=true;
      status.textContent="試算表を読み込んでいます。";
      try{
        const next=await estimateWorkbook.read(file);
        if(reading!==selection) return;
        draft={...next,other:other.value,attachmentId:uid()};
        original=file;manuallyChanged=true;manual=null;drawManual();
        draw();
        changed();
        const found=next.models.length?"機種別単価を検索用に "+next.models.length+" 行読み込みました。":"機種別単価の見出しは検出できませんでした。";
        status.textContent="指定セルを転記しました。商談を保存すると原本が添付されます。 "+found;
      }catch(error){
        if(reading!==selection) return;
        picker.value="";
        status.textContent=error.message;
      }finally{if(reading===selection) submit.disabled=false;}
    };
    let past=[],selectedId="",limit=8;
    const cards=caption(container("bb-past-cards"),"過去の商談一覧");cards.setAttribute("role","group");
    const priorDetails=container("bb-stack bb-past-details");
    const moreCases=button("過去の商談をさらに表示",()=>{limit+=8;drawCards();});
    function drawPrior() {
      const previous=consultation(d,selectedId);
      for(const control of cards.querySelectorAll("button")) control.setAttribute("aria-pressed",String(control.dataset.caseId===selectedId));
      priorDetails.replaceChildren(...(previous?[
        ...(previous.loss?[el("p","失注理由　"+previous.loss+
          (previous.gap!==""&&previous.gap!=null?" ／ 金額差 "+(previous.gap==="不明"?"不明":amount(previous.gap)):""))]:[]),
        estimateOverview(previous),
        ...(text(previous.estimate?.other)?[el("p","その他上乗せ　"+previous.estimate.other,"bb-wrap")]:[])
      ]:[el("p",controls.customer.value?"参照できる過去商談はありません。":"顧客を選択すると商談履歴が表示されます。","sub")]));
    }
    function drawCards(){
      cards.replaceChildren(...past.slice(0,limit).map(row=>{
        const choice=button(undefined,()=>{selectedId=row.id;drawPrior();},"bb-past-card");
        const submitted=estimateAmount(row);
        choice.append(el("small",[row.created,row.no,stageLabel(d,row.phase)].filter(Boolean).join("　")),
          el("strong",row.title),...(submitted==null?[]:[el("span","提出金額 "+amount(submitted),"sub")]));
        choice.dataset.caseId=row.id;
        return choice;
      }));
      cards.hidden=!past.length;
      moreCases.hidden=limit>=past.length;
      drawPrior();
    }
    function refreshPrior(){
      past=earlierCases(d,record,controls.customer.value,controls.created.value||today());
      const index=past.findIndex(row=>row.id===selectedId);
      if(index<0){selectedId=past[0]?.id??"";limit=8;}
      drawCards();
    }
    const heading=el("h3","過去の商談");heading.id="bb-past-title";
    history.setAttribute("aria-labelledby",heading.id);
    history.append(heading,cards,moreCases,priorDetails);
    refreshPrior();
    draw();
    const tools=[picker,manualToggle];
    if(window.teamStore?.preview){
      const example=el("a","試算表のサンプルをダウンロード");
      example.href="./preview-samples/estimate.xlsx";
      example.download="試算表-架空サンプル.xlsx";
      tools.push(example);
    }
    const section=container("bb-stack bb-estimate-editor",el("h3","今回の見積"),container("bb-tools",...tools),status,manualControls,overview,notes);
    section.id="bb-estimate-editor";
    return {
      section,
      original:()=>original,refreshPrior,
      copiedTerms(includeLines,includeExtra,restoring=false){
        lines=includeLines?record.lines??[]:[];
        if(!includeExtra) lines=lines.map(row=>({...row,extra:0}));
        if(!original&&!restoring){
          const source=includeLines?stripped(record.estimate??{}):{};
          const retained={surcharge:draft.surcharge,other:other.value};
          draft={...structuredClone(source),surcharge:includeExtra?retained.surcharge??estimateSurcharge(record):null};
          if(!includeExtra) other.value="";
          else if(!manuallyChanged&&!other.value) other.value=record.estimate?.other??"";
        }
        draw();
      },
      snapshot:()=>({estimate:{...draft,other:other.value},file:original,manual:structuredClone(manual)}),
      restore(estimate,file,entry){
        if(estimate===undefined&&entry===undefined) return;
        if(estimate!==undefined){draft=estimate;other.value=estimate.other??"";original=file;}
        if(entry!==undefined) manual=entry?resolveManual(draft.surcharge,entry):null;
        manuallyChanged=true;
        if(file) status.textContent="下書きから試算表を復元しました。 "+file.name;
        drawManual();draw();refreshPrior();
      },
      values:()=>{
        const comment=text(other.value);
        const estimate=currentEstimate(true);
        return Object.keys(estimate).length||comment?{...estimate,other:comment}:null;
      }
    };
  }
  function editCase(d,record={},forCustomer="",copy=false,recovered=null) {
    if (role==="factory") {if(record.id) openCase(d,record);return;}
    if(caseDraft&&!leaveBuybackEditor()) return;
    if (!d.customers.length) {editCustomer(d);return;}
    const saved=Boolean(record.id&&!copy);
    const isNew=!saved&&!copy;
    const current=copy?today():record.created??today();
    const initialCustomer=record.customer??forCustomer;
    const titleFor=(key,date)=>key?date.slice(2).replaceAll("-",".")+" "+displayName(customer(d,key)):"";
    const layout=fieldLayout(d,"cases");
    const initialOwner=record.ownerId??(saved?"":activeUser());
    const memoSeparator=layout.methods?.memo==="text"?" / ":"\n\n";
    let memoMasterPrefix=record.memoMasterPrefix??"";
    const legacyFactories=record.factory&&!factories.includes(record.factory)?[record.factory]:[];
    let estimateForm,copyOptions,draftWriter,submittedId;
    const defaultFollow=(date,key)=>date?shift(date,customer(d,key)?.followDays||d.settings.followDays||14):"";
    let manualFollow=!copy&&(record.followupManual??Boolean(record.nextCheck&&record.nextCheck!==defaultFollow(record.quoted,record.customer)));
    const details=[
      ["customer","顧客","select",initialCustomer,[["","顧客を選択"],...customers(d)],true],
      ["title","商談名","text",copy?titleFor(initialCustomer,current):record.title??titleFor(initialCustomer,current),null,true],
      ["phase","商談状況","select",copy?phases[0]:record.phase??layout.stages?.initial??phases[0],stageOptions(d),true],
      ["ownerId","担当営業","select",initialOwner,[...assignees(),...(initialOwner&&!profiles().some(person=>person.id===initialOwner)?[[initialOwner,record.holder||initialOwner]]:[])]],
      ["factory","搬入先工場","select",record.factory,[["","未選択"],...opts([...factories,...legacyFactories])]],["carrier","運送業者（商談ごとに変更可）","text",record.carrier??customer(d,initialCustomer)?.carrier],
      ["created","商談日","date",current,null,true],
      ["acceptPlan","受付予定の伝票数（任意）","number",copy?"":record.acceptPlan],
      ["acceptDone","受付済みの伝票数（任意）","number",copy?"":record.acceptDone],
      ["quoted","見積提出日","date",copy?"":record.quoted],
      ["quoteDue","見積提出期限日","date",copy?"":record.quoteDue],
      ["nextCheck","フォロー対象日","date",copy?"":record.nextCheck||followupDate(record,d)],
      ["disposalMonth","廃棄予定月","month",copy?"":record.disposalMonth],
      ...policyFields(record),
      ...(saved?[
        ["quoteCheck","入庫照合（支払）","select",record.quoteCheck??"未確認",opts(checks)],
        ["serialCheck","入庫照合（製番）","select",record.serialCheck??"未確認",opts(checks)]
      ]:[]),
      ["priceMonth","単価適用月","month",record.priceMonth??isoMonth(today()),null,true],
      ["loss","失注理由","select",copy?"":record.loss??"",[["","選択なし"],...opts(lossReasons)]],
      ["competitor","競合名","text",copy?"":record.competitor],
      ["gap","金額差（円・任意。不明も可）","text",copy?"":record.gap],
      ["sourceMail","元の見積依頼メールのURL（任意）","url",copy?"":record.sourceMail],
      ["lossNote","失注の補足",layout.methods?.lossNote??"textarea",copy?"":record.lossNote],
      ["memo","商談メモ",layout.methods?.memo??"textarea",record.memo]
    ];
    openForm(saved?record.no+"　商談を編集":copy?"商談を複製":"商談を登録",details,async values=>{
      if (!values.title || !validDate(values.created) || !validMonth(values.priceMonth)) throw new Error("商談名・商談日・単価適用月を確認してください。");
      if(values.disposalMonth&&!validMonth(values.disposalMonth)) throw new Error("廃棄予定月を確認してください。");
      if (values.phase===phases[1] && !values.quoted) throw new Error("見積回答待ちにするには、見積提出日を入力してください。");
      if (values.quoted && (!validDate(values.quoted) || values.quoted<values.created || values.quoted>today())) throw new Error("見積提出日は商談日から今日の範囲で指定してください。");
      if(values.quoteDue&&(!validDate(values.quoteDue)||values.quoteDue<values.created)) throw new Error("見積提出期限日は商談日以降を指定してください。");
      if (values.sourceMail && !/^https:\/\//i.test(values.sourceMail)) throw new Error("元メールのURLにはHTTPSのリンクを入力してください。");
      if(!manualFollow) values.nextCheck=defaultFollow(values.quoted,values.customer);
      values.followupManual=manualFollow;
      if (values.nextCheck && (!validDate(values.nextCheck)||values.nextCheck<(values.quoted||values.created))) throw new Error("次回確認日は見積提出日または商談日以降に設定してください。");
      if (copy&&copyOptions.extra.checked&&!copyOptions.confirmed.checked) throw new Error("上乗せ額を確認し、確認欄にチェックを入れてください。");
      if (values.gap && values.gap!=="不明") values.gap=integer(values.gap,"金額差");
      if (!values.customer || !customer(d,values.customer)) throw new Error("候補から顧客を選択してください。");
      const visibleCounts=receiptCountFields.filter(id=>!layout.hidden.includes(id));
      if (visibleCounts.length&&(values.acceptPlan!==""||values.acceptDone!=="")) {
        const planned=integer(values.acceptPlan||"0","受付予定件数",100000);
        const accepted=integer(values.acceptDone||"0","受付済み件数",100000);
        if(accepted>planned) throw new Error("受付済みの伝票数を受付予定数以下にしてください。");
        if(values.phase===phases[4]&&accepted<planned) throw new Error("未受付の伝票がある間は「受付中」にしてください。");
        values.acceptPlan=planned;values.acceptDone=accepted;
      }
      for(const id of receiptCountFields) if(!visibleCounts.includes(id)) delete values[id];
      if (saved && record.customer!==values.customer && (received(d,record.id).length || d.activities.some(x=>x.caseId===record.id) || d.transport.some(x=>x.caseId===record.id))) throw new Error("入庫・活動・運送依頼が紐づく商談は顧客を変更できません。");
      if (values.phase===phases[5] && (!saved || !received(d,record.id).length)) throw new Error("入庫済は「入庫・支払照合」のExcel・CSV取り込みで反映されます。");
      if (saved && received(d,record.id).length && values.phase!==phases[5]) throw new Error("入庫実績のある商談の工程は入庫済です。");
      const person=profiles().find(item=>item.id===values.ownerId);
      values.holder=person?.label??(values.ownerId===(record.ownerId??"")?record.holder??"":"");
      values.holderEmail=person?.email||(values.ownerId===(record.ownerId??"")?record.holderEmail??"":"");
      if(memoMasterPrefix&&(values.memo===memoMasterPrefix||values.memo.startsWith(memoMasterPrefix+memoSeparator))){
        values.memoMasterPrefix=memoMasterPrefix;
      } else if(record.memoMasterPrefix) values.memoMasterPrefix="";
      const original=estimateForm.original();
      let estimate=estimateForm.values();
      let lines=record.lines??[];
      if(copy){
        if(!copyOptions.lines.checked) lines=[];
        else if(!copyOptions.extra.checked) lines=lines.map(row=>({...row,extra:0}));
        if(estimate&&!original){
          if(!copyOptions.lines.checked) estimate={...estimate,submitted:null,quantities:[],models:[],fileName:""};
        }
      }
      const moved=!saved||record.phase!==values.phase?today():record.moved;
      const oldPhase=record.phase;
      const entry=saved?record:{id:uid(),author:operator(d)};
      if(original){
        const metadata=attachmentMetadata(original,"estimate",estimate.attachmentId);
        const session=window.teamStore;
        if(session?.uploadOriginal) {
          await uploadOriginal(session,metadata,original);
          mergeOriginals(entry,[metadata]);
        } else {
          try {await withAttachmentStore("readwrite",store=>store.put({...metadata,caseId:entry.id,file:original}));}
          catch {throw new Error("試算表の原本をブラウザーに保存できませんでした。空き容量や保存設定を確認してください。");}
        }
        estimate={...estimate,attachmentId:metadata.id};
      }
      if(!saved) entry.no=nextNumber(d);
      const changed=JSON.stringify(record.lines??[])!==JSON.stringify(lines)||
        JSON.stringify(record.estimate??null)!==JSON.stringify(estimate);
      const at=new Date().toISOString();
      if (changed) {
        entry.quoteHistory ??= [];
        entry.quoteHistory.unshift({at,operator:operator(d),
          base:estimateBase({estimate,lines}),
          extra:estimateExtra({estimate,lines}),
          total:estimateAmount({estimate,lines})});
        if (saved) {values.quoteCheck="未確認";values.serialCheck="未確認";}
      }
      entry.audit ??= [];
      const changedLabels=details.filter(([id])=>Object.hasOwn(values,id)&&text(values[id])!==text(record[id])).map(x=>x[1]);
      if (changed||original) changedLabels.push("見積明細");
      if (values.additional&&JSON.stringify(values.additional)!==JSON.stringify(record.additional)) changedLabels.push("追加項目");
      if (changedLabels.length) entry.audit.unshift({at,operator:operator(d),message:changedLabels.join("・")});
      if (oldPhase!==values.phase && [phases[2],phases[3]].includes(values.phase)) {
        d.notices.unshift({id:uid(),at,caseId:entry.id,operator:operator(d),type:"受注・受付連絡",message:values.title+" が「"+values.phase+"」になりました。"});
      }
      entry.updated=at;
      Object.assign(entry,values,{lines,moved,estimate});
      if (!saved) d.cases.unshift(entry);
      submittedId=entry.id;
      draftWriter.store({id:entry.id,updated:at});
      save("買取商談を保存しました。");
    },(more,controls,submit,grid,history)=>{
      const accountChoice=searchChoice(controls.customer,settingFieldName(layout,"customer","顧客"),masterRows.customers(d));
      const ownerChoice=searchChoice(controls.ownerId,settingFieldName(layout,"ownerId","担当営業"),[
        {id:"",label:""},...masterRows.people(d),
        ...(initialOwner&&!profiles().some(person=>person.id===initialOwner)?[{id:initialOwner,label:record.holder||initialOwner}]:[])
      ]);
      if(saved&&!initialOwner&&record.holder)
        controls.ownerId.parentElement.append(el("small","以前の担当　"+record.holder,"sub"));
      for(const name of ["customer","title","ownerId","memo"]){
        const control=controls[name];
        const label=control.closest("label");
        label.classList.add("bb-case-wide");
      }
      const fullTitle=el("span","","sub bb-reference-value");
      controls.title.parentElement.append(fullTitle);
      function updateFullTitle(){
        const title=controls.title.value;
        fullTitle.textContent=title;
        fullTitle.hidden=title.length<30;
      }
      controls.title.addEventListener("input",updateFullTitle);
      updateFullTitle();
      accountChoice.refresh();ownerChoice.refresh();
      carrierSuggestions(d,controls.carrier);
      const rationale=el("p","失注条件は後から入力できます。情報が分からない場合は「不明」と記録できます。","sub");
      more.append(rationale);
      const context=container("bb-stack");
      const lossHint=el("p",undefined,"bb-wrap bb-alert");
      const accountHint=el("p",undefined,"bb-wrap");
      const priorHint=el("p",undefined,"bb-wrap");
      const inheritedHint=el("p",undefined,"sub");
      inheritedHint.setAttribute("role","status");
      const metadata=el("p",saved?"作成者 "+(record.author||"記録なし")+"　更新 "+displayTime(record.updated):"作成者 "+operator(d),"sub");
      context.append(accountHint,priorHint,inheritedHint,lossHint,metadata);
      more.append(box("顧客マスターと前回商談",context));
      function refreshHints() {
        const account=customer(d,controls.customer.value);
        const date=controls.created.value||today();
        accountHint.textContent=["注意事項　"+(account?.memo||"登録なし"),
          "支払方法　"+(customerPayment(account,"payment")||"登録なし"),
          "お支払いタイミング　"+(customerPayment(account,"paymentTiming")||"登録なし")].join("\n");
        const prior=previousCase(d,record,controls.customer.value,date);
        priorHint.textContent=prior?"前回商談 "+prior.no+"（"+prior.created+"）のメモ　"+(prior.memo||"記録なし"):"前回商談はありません。";
        const lost=previousCase(d,record,controls.customer.value,date,x=>lossPhases.includes(x.phase));
        lossHint.hidden=!lost;
        if (lost) lossHint.textContent="前回 "+lost.phase+"（"+lost.no+"）　"+(lost.loss||"理由未記入")+"　"+(lost.competitor||"")+(lost.gap!==""&&lost.gap!=null?"　金額差 "+(lost.gap==="不明"?"不明":amount(lost.gap)):"");
        return {account,prior};
      }
      const syncFollow=()=>{if(!manualFollow) controls.nextCheck.value=defaultFollow(controls.quoted.value,controls.customer.value);};
      let autoTitle=!saved||record.title===titleFor(record.customer,current)?controls.title.value:null;
      let autoCarrier=controls.carrier.value;
      const tracked=["ownerId","factory","carrier","quotePaymentPolicy","serialCheckPolicy","memo"];
      const touched=new Set();
      for(const field of tracked){
        controls[field].addEventListener("input",()=>touched.add(field));
        controls[field].addEventListener("change",()=>touched.add(field));
      }
      function inherit({account,prior}){
        if(!isNew) return;
        const memo=memoWithMaster(account?.memo,prior,memoSeparator);
        const factory=[account?.factory,prior?.factory].map(value=>text(value).replace(/工場$/,""))
          .find(value=>factories.includes(value))??"";
        const defaults={
          ownerId:registeredOwner(account)||registeredOwner(prior)||activeUser(),
          factory,
          carrier:text(account?.carrier)||text(prior?.carrier),
          quotePaymentPolicy:purchasePolicy(account,"quotePaymentPolicy")||purchasePolicy(prior,"quotePaymentPolicy"),
          serialCheckPolicy:purchasePolicy(account,"serialCheckPolicy")||purchasePolicy(prior,"serialCheckPolicy"),
          memo:memo.combined
        };
        for(const field of tracked){
          if(!touched.has(field)) controls[field].value=defaults[field];
        }
        if(!touched.has("memo")) memoMasterPrefix=memo.master;
        ownerChoice.refresh();
        inheritedHint.textContent="顧客マスターを優先し、未設定の項目は前回商談から引き継ぎます。引き継いだ内容は編集できます。";
      }
      function updateTitle(){
        if(controls.title.value===autoTitle){
          autoTitle=titleFor(controls.customer.value,controls.created.value||today());
          controls.title.value=autoTitle;
          updateFullTitle();
        }
      }
      controls.customer.onchange=()=>{
        updateTitle();
        if(!isNew&&controls.carrier.value===autoCarrier){
          autoCarrier=customer(d,controls.customer.value)?.carrier??"";
          controls.carrier.value=autoCarrier;
        }
        syncFollow();
        inherit(refreshHints());
        estimateForm.refreshPrior();
      };
      controls.created.onchange=()=>{updateTitle();inherit(refreshHints());estimateForm.refreshPrior();};
      controls.nextCheck.onchange=()=>{manualFollow=Boolean(controls.nextCheck.value);syncFollow();};
      controls.quoted.onchange=syncFollow;
      inherit(refreshHints());
      estimateForm=estimateEditor(d,record,controls,submit,history,copy);
      if(copy){
        const lines=input("checkbox"),extra=input("checkbox"),notes=input("checkbox"),confirmed=input("checkbox");
        const include=readPreference("case-copy-options",{});
        lines.checked=Boolean(include.lines);extra.checked=include.extra??true;notes.checked=include.memo??true;
        lines.dataset.caseDraftField="copy:lines";extra.dataset.caseDraftField="copy:extra";
        notes.dataset.caseDraftField="copy:notes";confirmed.dataset.caseDraftField="copy:confirmed";
        copyOptions={lines,extra,confirmed};
        const tick=(label,field)=>{const node=el("label",label,"bb-check");node.prepend(field);return node;};
        const options=[
          ["ownerId","担当営業",activeUser()],["factory","搬入先工場",""],["carrier","運送業者",""],
          ["quotePaymentPolicy","見積通りの支払か",""],["serialCheckPolicy","製番チェック",""],["memo","商談メモ",""]
        ];
        const picks=options.map(([id,label,empty])=>{
          const field=id==="memo"?notes:input("checkbox");
          field.checked=include[id]??true;
          field.dataset.caseDraftField="copy:"+id;
          const original=controls[id].value;
          if(!field.checked) controls[id].value=empty;
          field.onchange=()=>{controls[id].value=field.checked?original:empty;ownerChoice.refresh();};
          return {id,field,node:tick(label,field)};
        });
        const redraw=()=>{confirmed.checked=false;estimateForm.copiedTerms(lines.checked,extra.checked);};
        lines.onchange=redraw;extra.onchange=redraw;redraw();ownerChoice.refresh();
        const feedback=el("p",undefined,"sub");feedback.setAttribute("role","status");
        const keep=button("この引き継ぎ項目を既定にする",()=>{
          const choices=Object.fromEntries(picks.map(({id,field})=>[id,field.checked]));
          feedback.textContent=writePreference("case-copy-options",{...choices,lines:lines.checked,extra:extra.checked})?
            "次回からこの引き継ぎ項目を使用します。":"既定を保存できませんでした。";
        });
        more.prepend(box("引き継ぐ項目",container("bb-tools",...picks.map(choice=>choice.node),tick("見積データ",lines),tick("上乗せ",extra)),
          container("bb-tools",tick("上乗せ額を確認した",confirmed),keep),feedback));
      }
      more.append(estimateForm.section);
      if (saved) {
        more.append(caseHistory(record));
        if (waiting(record,d)) more.append(followupCopy(d,record,true));
        if (record.quoted) more.append(button("催促メールの送信を記録",()=>logFollowup(d,record)));
        const activities=d.activities.filter(x=>x.caseId===record.id).sort((a,b)=>b.date.localeCompare(a.date));
        if (activities.length) more.append(el("h3","この商談の活動履歴"),table(["日付","種別","内容"],activities.map(a=>[a.date,a.type,a.note])));
      }
      draftWriter=watchCaseDraft(grid.closest("form"),controls,estimateForm,recovered,{
        id:record.id,updated:record.updated??"",customer:forCustomer,copy,
        get manualFollow(){return manualFollow;},
        get memoMasterPrefix(){return memoMasterPrefix;},
        get touched(){return [...touched];},
        get autoTitle(){return autoTitle;},
        get autoCarrier(){return autoCarrier;}
      });
      if(recovered){
        manualFollow=recovered.manualFollow??manualFollow;
        memoMasterPrefix=recovered.memoMasterPrefix??memoMasterPrefix;
        autoTitle=recovered.autoTitle??autoTitle;
        autoCarrier=recovered.autoCarrier??autoCarrier;
        for(const field of recovered.touched??[]) touched.add(field);
        if(copy) estimateForm.copiedTerms(copyOptions.lines.checked,copyOptions.extra.checked,true);
        accountChoice.refresh();ownerChoice.refresh();updateFullTitle();refreshHints();estimateForm.refreshPrior();
      }
    },{d,scope:"cases",record,page:true,complete:()=>{
      draftWriter.clear();
      closeCasePage();
      const current=data();
      openCase(current,consultation(current,submittedId));
    }});
  }
  const mailTemplate="{{顧客名}}\n{{担当者}} 様\n\nお世話になっております。\n{{見積提出日}}にお送りした「{{商談名}}」のお見積りについて、{{回答期限}}までにご確認状況をお知らせいただけますでしょうか。\nよろしくお願いいたします。";
  function followupText(d,record) {
    const account=customer(d,record.customer);
    const values={
      顧客名:account?.name??"",
      担当者:account?.contact||"ご担当者",
      見積提出日:record.quoted,
      商談名:record.title,
      回答期限:shift(today(),d.settings.replyDays)
    };
    const template=d.settings.template||mailTemplate;
    return template.replace(/{{([^}]+)}}/g,(match,key)=>Object.hasOwn(values,key)?values[key]:match);
  }
  const copyDate = new Intl.DateTimeFormat("ja-JP",{
    timeZone:"Asia/Tokyo",year:"numeric",month:"long",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
  });
  function setCopyTime(node,at) {
    node.replaceChildren();
    if (!at) return;
    const time=el("time",copyDate.format(new Date(at)));
    time.dateTime=at;
    node.append(el("span","コピー日時　"),time);
  }
  function followupCopy(d,record,editable=false) {
    const detail=el("p",undefined,"sub bb-copy-time");
    detail.dataset.followupCopy=record.id;
    detail.setAttribute("role","status");
    setCopyTime(detail,record.followupCopiedAt);
    const feedback=el("p",undefined,"sub");feedback.setAttribute("role","status");feedback.hidden=true;
    const editor=el("textarea");editor.hidden=true;editor.setAttribute("aria-label","フォロー文（サンプル）");
    const copy=button("フォロー文（サンプル）をコピー",async()=>{
      const body=editor.hidden?followupText(d,record):editor.value;
      if (!body.trim()) {feedback.textContent="フォロー文を入力してください。";feedback.hidden=false;return;}
      const loggedIn=team()?.id;
      copy.disabled=true;
      try {
        await navigator.clipboard.writeText(body);
      } catch {
        feedback.hidden=false;
        feedback.textContent="自動コピーできませんでした。表示した文面を選択してコピーしてください。";
        editor.value=body;editor.hidden=false;editor.focus();editor.select();
        return;
      } finally {copy.disabled=false;}
      // A background refresh can replace the record while clipboard permission is pending.
      if (team()?.id!==loggedIn) return;
      const current=consultation(data(),record.id);
      if (!current) return;
      current.followupCopiedAt=new Date().toISOString();
      persist();
      for (const node of document.querySelectorAll("[data-followup-copy]")) {
        if (node.dataset.followupCopy===record.id) setCopyTime(node,current.followupCopiedAt);
      }
      feedback.hidden=true;
    },editable?"primary":"");
    const panel=container("bb-followup-copy",copy,detail,feedback,editor);
    if (editable) panel.append(button("文面を確認・編集",()=>{
      if(editor.hidden){editor.value=followupText(d,record);editor.hidden=false;}
      editor.focus();
    },"link"));
    return panel;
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
      ["ownerId","担当アカウント","select",record.ownerId??customer(d,record.customer??customerId)?.ownerId??activeUser(),assignees()],
      ["caseId","商談（任意）","select",record.caseId??caseId,[["","指定なし"],...cases(d)]],
      ["date","活動日","date",record.date??today(),null,true],["type","種別","select",record.type??activityTypes[0],opts(activityTypes),true],
      ["owner","担当","text",record.owner??operator(d)],["nextDate","次回予定日","date",record.nextDate],["note","活動内容","textarea",record.note,null,true]
    ],values=>{
      if (!values.note || !validDate(values.date) || values.date>today()) throw new Error("活動内容と、今日以前の活動日を入力してください。");
      if (values.nextDate&&(!validDate(values.nextDate)||values.nextDate<values.date)) throw new Error("次回予定日は活動日以降の日付を指定してください。");
      if (values.caseId && consultation(d,values.caseId)?.customer!==values.customer) throw new Error("商談の顧客と一致させてください。");
      if (record.id) Object.assign(record,values);
      else d.activities.push({id:uid(),...values});
      save("活動を保存しました。");
    },more=>{if(record.id) more.append(archiveAction("activities",record));});
  }
  function currentMonthPeriod() {
    const month=isoMonth(today());
    const [year,index]=month.split("-").map(Number);
    return {from:month+"-01",until:new Date(Date.UTC(year,index,0)).toISOString().slice(0,10)};
  }
  function readPreference(name,fallback){
    try{return JSON.parse(localStorage.getItem([key,"purchase",activeUser(),name].join(":")))??fallback;}
    catch{return fallback;}
  }
  function writePreference(name,value){
    try{
      localStorage.setItem([key,"purchase",activeUser(),name].join(":"),JSON.stringify(value));
      return true;
    }catch{return false;}
  }
  function columnSettings(name,columns,draw,defaults=columns.map(([id])=>id)){
    const panel=el("details",undefined,"box bb-panel bb-inline-details");
    const content=container("bb-tools");
    const stored=readPreference(name,[]);
    const order=Array.isArray(stored)?stored:[];
    let visible=order.filter(id=>columns.some(([key])=>key===id));
    if(!visible.length) visible=[...defaults];
    const feedback=el("p",undefined,"sub");feedback.setAttribute("role","status");
    function update(fields){
      visible=fields;
      draw(columnsFor());
      show();
      feedback.textContent=writePreference(name,fields)?"表示設定を保存しました。":"このブラウザに表示設定を保存できませんでした。";
    }
    const columnsFor=()=>visible.map(id=>columns.find(([key])=>key===id));
    function show(){
      const list=el("ol",undefined,"bb-column-order");
      for(const [index,[id,label]] of columnsFor().entries()){
        function move(offset){
          const next=[...visible];
          [next[index],next[index+offset]]=[next[index+offset],next[index]];update(next);
        }
        const up=caption(button("↑",()=>move(-1)),label+"を左へ");
        const down=caption(button("↓",()=>move(1)),label+"を右へ");
        const hide=caption(button("除外",()=>update(visible.filter(item=>item!==id))),label+"を除外");
        up.disabled=index===0;down.disabled=index===visible.length-1;hide.disabled=visible.length===1;
        const row=el("li");row.append(container("bb-tools",up,down,el("span",label),hide));list.append(row);
      }
      const options=columns.filter(([id])=>!visible.includes(id));
      const add=caption(select([["",options.length?"追加する列を選択":"すべての列を表示中"],...options],""),"表示列を追加");
      add.disabled=!options.length;
      add.onchange=()=>{if(add.value) update([...visible,add.value]);};
      content.replaceChildren(container("bb-tools",add,button("初期の列に戻す",()=>update([...defaults]))),list);
    }
    panel.append(el("summary","表示列と順番"),content,feedback);show();
    return {panel,columns:columnsFor()};
  }
  function boardFilters(d) {
    const defaults={dateKey:"phaseDate",...currentMonthPeriod(),defaults:true};
    const stored=readPreference("closed-board",null);
    return stored&&dateChoices(d).some(([id])=>id===stored.dateKey)?stored:defaults;
  }
  const dateChoices=d=>[...Object.entries(datePeriodName),
    ...extraFields(d,"cases").filter(field=>field.type==="date").map(field=>["extra:"+field.id,field.label])];
  function matchesBoardDates(d,row,filters,receipts){
    if(!monthlyPhases.has(row.phase)||(!filters.from&&!filters.until)) return true;
    const arriving=receipts.get(row.id)??[];
    const selected=filters.dateKey==="phaseDate"?
      (row.phase===phases[5]?"arrival":monthlyPhases.has(row.phase)?"moved":"created"):filters.dateKey;
    const candidates=selected==="arrival"?arriving:selected.startsWith("extra:")?
      [row.additional?.[selected.slice(6)]]:[selected==="nextCheck"?row.nextCheck||followupDate(row,d):
        selected==="moved"&&filters.dateKey==="phaseDate"?row.moved||row.created:row[selected]];
    return candidates.some(date=>date&&(!filters.from||date>=filters.from)&&(!filters.until||date<=filters.until));
  }
  let pipelinePage=0;
  const dealColumnWidths={customer:13,phase:8,created:7,units:5,owner:8,factory:7,amount:8,due:8,carrier:11,
    no:7,title:15,customerCode:8,customerMemo:16,paymentTiming:11,estimateSource:14,surcharge:16,otherSurcharge:14};
  function dealList(d) {
    const results=container("bb-stack");
    const all=[...d.cases].sort((a,b)=>b.created.localeCompare(a.created)||b.no.localeCompare(a.no,"ja",{numeric:true}));
    const layout=fieldLayout(d,"cases");
    const accounts=new Map(d.customers.map(row=>[row.id,row]));
    const breakdowns=new Map();
    const breakdown=row=>{
      if(!breakdowns.has(row.id)) breakdowns.set(row.id,estimateBreakdownRows(row));
      return breakdowns.get(row.id);
    };
    const forms=new Map([...estimateForms,...types].map(label=>[normalized(label),label]));
    for(const row of all){
      if(!row.estimate?.surcharge&&!row.estimate?.quantities?.length) continue;
      for(const {label} of breakdown(row).entries) if(!forms.has(normalized(label))) forms.set(normalized(label),label);
    }
    const renderUnits=value=>value==null?"":number.format(value)+"台";
    const shapePrice=(row,key)=>{
      const {entries,prices}=breakdown(row);
      const cells=entries.flatMap(({label},index)=>normalized(label)===key?prices.flatMap(([measure,...values])=>
        values[index]&&values[index]!=="—"?[{measure,value:values[index]}]:[]):[]);
      return cells.map(({measure,value})=>cells.length>1?measure+"："+value:value).join(" ／ ");
    };
    const ids={ownerId:"owner",quoteDue:"due"};
    const columns=[
      ...standardDefinitions("cases").map(([id,label])=>[ids[id]??id,settingFieldName(layout,id,label),row=>dealFieldValue(d,row,id,accounts.get(row.customer))]),
      ...customerContext(null,{}).map(([id,label],index)=>[id,label,row=>customerContext(accounts.get(row.customer),row)[index][2]]),
      ["no","商談番号",row=>row.no],
      ["units","台数",row=>hasEstimateUnits(row)?renderUnits(estimateUnits(row)):""],
      ["amount","提出金額",row=>estimateAmount(row)==null?"":amount(estimateAmount(row))],
      ["estimateSource","転記元（試算表）",row=>row.estimate?.fileName],
      ["surcharge","形態別上乗せ単価",row=>breakdown(row).entries.flatMap(({label})=>{
        const value=shapePrice(row,normalized(label));return value?[label+"："+value]:[];
      }).join(" ／ ")],
      ["otherSurcharge","その他上乗せ",row=>row.estimate?.other],
      ...[...forms].flatMap(([key,label])=>[
        ["estimateUnits:"+key,label+"の台数",row=>renderUnits(breakdown(row).entries.find(entry=>normalized(entry.label)===key)?.units)],
        ["estimateSurcharge:"+key,label+"の上乗せ（試算表・手入力）",row=>shapePrice(row,key)]
      ]),
      ...extraFields(d,"cases").map(field=>["extra:"+field.id,field.label,row=>dealExtraValue(d,row,field)])
    ];
    const defaults=["customer","phase","created","units","owner","factory","amount","due","carrier"];
    let shown;
    function fill(page){
      const visible=paged(all,page,fill,"商談一覧");
      pipelinePage=visible.index;
      results.replaceChildren(visible.top,table(["商談番号・商談名",...shown.map(([,label])=>label)],visible.rows.map(row=>[
        button(row.no+"　"+row.title,()=>openCase(d,row),"link"),...shown.map(([, ,get])=>get(row))
      ]),undefined,[17,...shown.map(([id])=>dealColumnWidths[id]??10)]),...visible.bottom);
    }
    const settings=columnSettings("case-columns",columns,next=>{shown=next;fill(pipelinePage);},defaults);
    shown=settings.columns;fill(pipelinePage);
    return container("bb-stack",toolbar("商談一覧",button("データ検索を開く",()=>{searchKind="cases";changeTab("search");}),
      button("＋ 商談を登録",()=>editCase(d),"primary")),settings.panel,
      el("p","全期間・全ステータスの商談　"+number.format(all.length)+"件","sub"),results);
  }
  function pipeline(d,finished=false) {
    const stage=container("bb-stack");
    const toSearch=button("データ検索を開く",()=>{searchKind="cases";changeTab("search");});
    stage.append(toolbar(finished?"受付後ボード":"買取ボード",button("商談一覧を開く",()=>changeTab("list")),toSearch,
      ...(!finished?[button("＋ 商談を登録",()=>editCase(d),"primary")]:[])));
    let filter=finished?boardFilters(d):null;
    const query=caption(input("search",pipelineSearch),"商談番号・商談名で検索");
    query.placeholder="商談番号・商談名・顧客名";
    const scope=caption(select([["","全顧客"],...customers(d)],customerFilter),"顧客で絞り込み");
    const alertCount=d.cases.filter(row=>waiting(row,d)).length;
    const follow=button("回答待ちのアラート "+alertCount+"件",()=>{overdueOnly=!overdueOnly;renderBuyback();},"bb-alert");
    follow.setAttribute("aria-pressed",String(overdueOnly));
    function periodControls(){
      const filters=el("form",undefined,"box bb-panel bb-stack bb-board-filters");
      const dateSpecs=[["dateKey","期間の基準日","select",filter.dateKey,dateChoices(d)],["from","開始日","date",filter.from],["until","終了日","date",filter.until]];
      const {grid,values}=fields(dateSpecs);
      const message=el("p","","sub");message.setAttribute("role","status");
      const apply=el("button","絞り込みを適用","primary");apply.type="submit";
      const reset=button("初期表示に戻す",()=>{
        writePreference("closed-board",null);renderBuyback();
      });
      function summarize(){
        message.textContent=filter.defaults?"初期表示は当月です。入庫日または商談状況の変更日で判定します。":
          "適用中　"+(dateChoices(d).find(([id])=>id===filter.dateKey)?.[1]??"")+"　"+(filter.from||"開始指定なし")+" ～ "+(filter.until||"終了指定なし");
      }
      filters.onsubmit=event=>{
        event.preventDefault();
        const date=values();
        if(date.from&&date.until&&date.from>date.until){message.textContent="開始日は終了日以前に設定してください。";return;}
        filter={...date,defaults:false};
        writePreference("closed-board",filter);
        summarize();fill();
      };
      filters.append(grid,container("bb-tools",apply,reset),message);summarize();return filters;
    }
    stage.append(container("bb-tools bb-metrics",query,scope,...(!finished?[follow]:[])));
    const boardRegion=caption(container("bb-board"),finished?"入庫済・参考見積・失注の商談":"進行中の商談");
    boardRegion.tabIndex=0;boardRegion.setAttribute("role","region");
    const receipts=new Map();
    if(finished) for(const row of d.receipts){
      if(!receipts.has(row.caseId)) receipts.set(row.caseId,[]);
      receipts.get(row.caseId).push(row.date);
    }
    function fill() {
      const visible=d.cases.filter(row=>(!customerFilter||row.customer===customerFilter)&&
        normalized([row.no,row.title,customerName(d,row.customer),customer(d,row.customer)?.code].join(" ")).includes(normalized(pipelineSearch)));
      function laneFor(phase,rows){
        const matching=rows.filter(row=>row.phase===phase);
        const lane=container("bb-lane",el("h3",stageLabel(d,phase)+"　"+matching.length+"件"),el("p",number.format(matching.reduce((n,x)=>n+estimateUnits(x),0))+"台","sub"));
        for (const row of matching) {
          const account=customer(d,row.customer),code=text(account?.code);
          const card=container("box bb-card"+(waiting(row,d)?" bb-alert":""),
            button(account?.name && /^\d{2}\.\d{2}\.\d{2} $/.test(row.title?.slice(0,9)) && row.title.slice(9)===account.name
              ? row.title.slice(0,9)+displayName(account) : row.title,()=>openCase(d,row),"link"),
            el("span",row.no+"　"+displayName(account)+(code?`（${code}）`:""),"sub"),
            el("span",number.format(estimateUnits(row))+"台"),
            el("span",row.quoted?"提出 "+row.quoted:"商談 "+row.created,"sub"));
          if (waiting(row,d)) card.append(followupCopy(d,row));
          lane.append(card);
        }
        return lane;
      }
      const stages=finished?[...monthlyPhases]:overdueOnly?[phases[1]]:phases.filter(phase=>!monthlyPhases.has(phase));
      const rows=finished?visible.filter(row=>monthlyPhases.has(row.phase)&&matchesBoardDates(d,row,filter,receipts)):
        overdueOnly?visible.filter(row=>waiting(row,d)):visible;
      boardRegion.replaceChildren(...stages.map(phase=>laneFor(phase,rows)));
    }
    query.oninput=()=>{pipelineSearch=query.value;fill();};
    scope.onchange=()=>{customerFilter=scope.value;fill();};
    fill();
    stage.append(finished?box("入庫済・参考見積・失注",periodControls(),boardRegion):box("進行中の商談（全期間）",boardRegion));
    return stage;
  }
  function receiptSummary(rows,{title="入庫実績（買取管理番号別）",account,showDeals=false}={}){
    const groups=new Map();
    for(const row of rows){
      const memo=["-","(空白)"].includes(normalized(row.sourceMemo))?"":text(row.sourceMemo);
      const code=row.sourceCustomerCode||account?.code||"";
      const name=row.sourceCustomerName||account?.name||"";
      const identity=[row.slip,row.receptionDate??"",memo,code,name,row.factory,row.date??""];
      const key=JSON.stringify(identity);
      const group=groups.get(key)??{identity,deals:new Set(),units:0,amounts:[0,0,0]};
      if(row.dealNo) group.deals.add(row.dealNo);
      group.units+=Number(row.units)||0;
      group.amounts=receiptMoney.map(([,field],index)=>{
        const subtotal=group.amounts[index];
        const value=row[field];
        return subtotal!=null&&Number.isSafeInteger(value)&&Number.isSafeInteger(subtotal+value)?subtotal+value:null;
      });
      groups.set(key,group);
    }
    const labels=["買取管理番号","受付日","備考１","顧客コード","店舗・関連会社名","入庫台数",...receiptMoney.map(([label])=>label),"工場","入庫日",
      ...(showDeals?["商談番号"]:[])];
    const widths=[7.5,6.5,6,6,12,5,7,6.5,7,4,6.5,...(showDeals?[7.5]:[])];
    const summary=[...groups.values()].sort((a,b)=>b.identity[6].localeCompare(a.identity[6])||byCode({code:a.identity[0]},{code:b.identity[0]}));
    const output=container("bb-stack");
    function draw(page){
      const visible=paged(summary,page,draw,title);
      const grid=table(labels,visible.rows.map(({identity,deals,units,amounts})=>[
        ...identity.slice(0,5),number.format(units),...amounts.map(value=>value==null?"—":amount(value)),...identity.slice(5),
        ...(showDeals?[[...deals].join("、")]:[])
      ]),"入庫実績はまだありません。",widths);
      output.replaceChildren(...(visible.bottom.length?[visible.top]:[]),grid,...visible.bottom);
    }
    draw(0);
    return container("bb-stack",el("h3",title),output);
  }
  let customerPage=0;
  function customerDetails(d,record){
    const parent=selected(d.corporations,record.corporationId);
    const values={...record,name:displayName(record),
      corporationId:parent?[parent.code,parent.name].filter(Boolean).join("　"):"",
      ownerId:record.ownerId?assignee(record.ownerId):record.holder,
      payment:customerPayment(record,"payment"),paymentTiming:customerPayment(record,"paymentTiming"),
      ...Object.fromEntries(Object.keys(purchasePolicies).map(id=>[id,purchasePolicy(record,id)]))};
    const layout=fieldLayout(d,"customers");
    const labels=new Map(standardDefinitions("customers").map(([id,label])=>[id,settingFieldName(layout,id,label)]));
    const keys=[...new Set([...(layout.order??[]),...labels.keys()])];
    return detailValues(keys.filter(id=>labels.has(id)&&!layout.hidden.includes(id)).map(id=>[labels.get(id),values[id]]));
  }
  function openCustomer(d,record){
    if(!record) return;
    const form=$("buyback-form"),dialog=$("buyback-editor");
    const heading=el("h2",[text(record.code),displayName(record)].filter(Boolean).join("　"));heading.id="buyback-dialog-title";
    const related=d.cases.filter(row=>row.customer===record.id).sort((a,b)=>b.created.localeCompare(a.created));
    const log=d.activities.filter(row=>row.customer===record.id).sort((a,b)=>b.date.localeCompare(a.date));
    form.removeAttribute("data-board-editor");
    form.onsubmit=event=>event.preventDefault();
    const relatedNumbers=new Map(related.map(row=>[row.id,row.no]));
    const arrivals=d.receipts.filter(row=>relatedNumbers.has(row.caseId)).map(row=>({...row,dealNo:relatedNumbers.get(row.caseId)}));
    form.replaceChildren(heading,container("bb-tools",button("顧客を編集",()=>editCustomer(d,record),"primary"),
      button("＋ 商談",()=>editCase(d,{},record.id)),button("＋ 活動",()=>editActivity(d,{},record.id)),button("＋ 顧客周期",()=>editCycle(d,record))),
      el("h3","登録情報"),...(displayName(record)!==record.name?[el("p",customerChoice(record).detail,"sub")]:[]),customerDetails(d,record),...displayedExtras(d,"customers",record),el("h3","商談履歴"),
      table(["商談日","商談番号・商談名","商談状況"],related.map(row=>[row.created,button(row.no+"　"+row.title,()=>openCase(d,row),"link"),stageLabel(d,row.phase)]),"商談はまだありません。"),
      el("h3","活動履歴"),table(["活動日","種別","内容","次回予定"],log.map(x=>[
        button(x.date,()=>editActivity(d,x),"link"),x.type,x.note,x.nextDate
      ]),"活動履歴はまだありません。"),
      receiptSummary(arrivals,{account:record,showDeals:true}),
      customerCycles(d,record),
      container("actions bb-dialog-actions",archiveAction("customers",record),button("閉じる",()=>dialog.close())));
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
  }
  function customerMaster(d) {
    const search=caption(input("search",customerSearch),"顧客コード・顧客名・グループを検索");
    search.placeholder="コード・顧客名・グループ";
    const output=container("bb-stack");
    function fill(page) {
      const matching=d.customers.filter(x=>normalized([x.code,x.name,x.group].join(" ")).includes(normalized(customerSearch))).sort(byCode);
      const visible=paged(matching,page,fill,"顧客マスター");
      customerPage=visible.index;
      const accounts=visible.rows;
      const groups=Map.groupBy ? Map.groupBy(accounts,x=>x.group||"グループ未設定") : accounts.reduce((map,x)=>{
        const group=x.group||"グループ未設定";if(!map.has(group))map.set(group,[]);map.get(group).push(x);return map;
      },new Map());
      output.replaceChildren(visible.top);
      const dealCounts=new Map();
      for(const row of d.cases) dealCounts.set(row.customer,(dealCounts.get(row.customer)??0)+1);
      for(const [group,members] of groups){
        const list=table(["顧客コード","顧客名","商談件数"],
          members.map(record=>[record.code,button(displayName(record),()=>openCustomer(d,record),"link"),dealCounts.get(record.id)??0]));
        list.classList.add("bb-customer-index");
        output.append(box(group,list));
      }
      if (!accounts.length) output.append(el("p","該当する顧客はありません。","sub"));
      output.append(...visible.bottom);
    }
    search.oninput=()=>{customerSearch=search.value;fill(0);};
    fill(customerPage);return container("bb-stack",toolbar("顧客マスター",button("＋ 顧客を登録",()=>editCustomer(d),"primary")),search,output);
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
  function importCustomers(d,csv) {
    const rows=records(csv,customerHeaders,customerHeaders.slice(0,2));
    const additions=[];
    const seen=new Set([...d.customers,...archivedOf(d,"customers")].map(x=>normalized(x.code)));
    for (const [index,row] of rows.entries()) {
      const code=row["顧客コード"],name=row["顧客名"];
      if (!code||!name||seen.has(normalized(code))) throw new Error((index+2)+"行目の顧客コードと顧客名を確認してください。顧客コードは重複できません。");
      seen.add(normalized(code));
      additions.push({id:uid(),code,name,group:row["グループ"],contact:row["担当者"],email:row["メール"],phone:row["電話"],address:row["住所"],carrier:row["運送業者"],memo:row["注意事項"]});
    }
    d.customers.push(...additions);
    return additions.length;
  }
  const receiptHeaders=["顧客コード","商談番号","買取管理番号","明細番号","入庫日","工場","機種名","台数"];
  const receiptRequired=receiptHeaders.filter(key=>key!=="商談番号");
  const receiptMoney=[["システム金額","systemAmount"],["上乗せ額","surchargeAmount"],["買取金額","purchaseAmount"]];
  const receiptColumns=[...receiptHeaders,"受付日","備考１",...receiptMoney.map(([label])=>label)];
  function receiptFromRow(row){
    const record={slip:row["買取管理番号"],line:row["明細番号"],date:row["入庫日"],factory:row["工場"],item:row["機種名"],units:Number(row["台数"])};
    for(const [label,key] of receiptMoney){
      const value=row[label];
      if(value!=null&&value!=="") record[key]=Number(value);
    }
    const details={receptionDate:row["受付日"],sourceMemo:row["備考１"],sourceCustomerCode:row["顧客コード"],sourceCustomerName:row.sourceCustomerName,
      machineCode:row.machineCode,maker:row.maker,formUnits:row.formUnits};
    for(const [key,value] of Object.entries(details)) if(value) record[key]=value;
    return record;
  }
  const activityHeaders=["顧客コード","商談番号","活動日","種別","活動内容","次回予定日"];
  function records(csv,headers,required) {
    const [header,...rows]=boardCsv.parse(csv);
    const names=header?.map(label=>({"相談番号":"商談番号","相談日":"商談日","相談名":"商談名"})[text(label)]??text(label))??[];
    if (required.some(key=>!names.includes(key)) || new Set(names).size!==names.length) throw new Error("ひな形の列名を確認してください。");
    if (!rows.length || rows.length>5000) throw new Error("1回に取り込める明細は1〜5,000行です。");
    return rows.map((row,index)=>{
      if (row.length!==names.length) throw new Error((index+2)+"行目の列数が見出しと一致しません。");
      return Object.fromEntries(headers.map(key=>[key,text(row[names.indexOf(key)])]));
    });
  }
  function importReceipts(d,csv,validateOnly=false) {
    const rows=Array.isArray(csv)?csv:records(csv,receiptColumns,receiptRequired);
    const keys=new Map(d.receipts.map(x=>[normalized(x.slip)+"\0"+normalized(x.line),x]));
    const additions=[],enrichments=new Map(),transfers=new Map(),phaseFixes=new Map(),direct=new Map(),errors=[];
    const directById=new Map();
    const savedDirect=new Map(d.cases.filter(row=>row.directKey).map(row=>[row.directKey,row]));
    const match=receiptCaseMatcher(d);
    const casesById=new Map(d.cases.map(row=>[row.id,row]));
    const accountsByCode=new Map();
    for(const account of d.customers){
      const code=receiptLookupKey(account.code);
      if(code) accountsByCode.set(code,accountsByCode.has(code)?null:account);
    }
    const reserved=new Set([...d.cases,...archivedOf(d,"cases")].map(row=>normalized(row.no)));
    let next=d.next;
    for (const [index,row] of rows.entries()) {
      try {
      const rowNumber=row.excelRow??row.csvRow??index+2;
      const error=message=>new Error(rowNumber+"行目　"+message);
      const account=accountsByCode.get(receiptLookupKey(row["顧客コード"]));
      if(!account) throw error("顧客コードが見つからないか、重複しています。");
      const record=receiptFromRow(row);
      const {slip,line,date,factory,item}=record;
      const no=text(row.chosenDeal||row["商談番号"]);
      if (!slip||!line||!factory||!item||!validDate(date)||date>today()) throw error("買取管理番号・明細番号・入庫日・工場・機種名を確認してください。");
      if(!integer(row["台数"],rowNumber+"行目の台数",100000)) throw error("台数は1以上にしてください。");
      if(record.receptionDate&&!validDate(record.receptionDate)) throw error("受付日を確認してください。");
      for(const [label,key] of receiptMoney){
        if(key in record&&(!/^-?\d+$/.test(row[label])||!Number.isSafeInteger(record[key]))) throw error(label+"を整数で確認してください。");
      }
      if(receiptMoney.every(([,key])=>key in record)&&record.systemAmount+record.surchargeAmount!==record.purchaseAmount)
        throw error("システム金額と上乗せ額の合計が買取金額と一致しません。");
      const key=normalized(slip)+"\0"+normalized(line);
      const prior=keys.get(key);
      const oldDeal=prior&&(casesById.get(prior.caseId)??directById.get(prior.caseId));
      let deal=match(account.code,no||row["備考１"]);
      if (no) {
        if (!deal||deal.customer!==account.id) throw error("顧客コードと商談番号の組み合わせが一致しません。");
      }
      if(!deal&&oldDeal?.customer===account.id) deal=oldDeal;
      if (!deal) {
        const signature=account.id+"\u001f"+normalized(slip);
        const legacySignature=account.id+"\0"+normalized(slip);
        const stored=savedDirect.get(signature)??savedDirect.get(legacySignature);
        deal=stored??direct.get(signature);
        if (!deal && !prior) {
          let assigned;
          do{assigned="B-"+next++;}while(reserved.has(assigned));
          reserved.add(assigned);
          deal={id:uid(),no:assigned,customer:account.id,title:"見積なし入庫 "+slip,phase:phases[5],created:date,moved:date,
            quoted:"",priceMonth:isoMonth(date),holder:"",memo:"入庫実績の取込から作成",lines:[],directKey:signature};
          direct.set(signature,deal);directById.set(deal.id,deal);
        }
        if (!deal) throw error("取り込み済みの明細です。既存の商談番号を指定してください。");
      }
      record.caseId=deal.id;
      if (prior) {
        const target=transfers.get(prior)?.deal??oldDeal;
        const transfer=target?.id!==deal.id;
        if ((transfer&&(!target?.directKey||target.customer!==account.id))||["date","factory","item","units"].some(key=>prior[key]!==record[key])||
          ["receptionDate","sourceMemo","machineCode","maker",...receiptMoney.map(([,key])=>key)].some(key=>prior[key]!=null&&record[key]!=null&&prior[key]!==record[key])||
          (prior.formUnits&&record.formUnits&&types.some(type=>(prior.formUnits[type]??0)!==(record.formUnits[type]??0))))
          throw error("同じ買取管理番号・明細番号の内容が既存データと異なります。");
        const extra=Object.fromEntries(Object.entries(record).filter(([key])=>prior[key]==null));
        if(Object.keys(extra).length) enrichments.set(prior,{...enrichments.get(prior),...extra});
        if(transfer) transfers.set(prior,{from:target,deal});
        else if(deal.phase!==phases[5]) phaseFixes.set(prior,deal);
        continue;
      }
      keys.set(key,record);additions.push({record,deal});
      } catch (issue) {errors.push({index,message:issue.message});}
    }
    if (validateOnly) return errors;
    if (errors.length) throw new Error(errors[0].message);
    d.next=next;
    d.cases.unshift(...direct.values());
    for(const [record,fields] of enrichments) Object.assign(record,fields);
    const added=new Set();
    const audited=new Set();
    for(const {record,deal} of additions){
      if(transfers.has(record)) continue;
      if(!audited.has(deal.id)){
        markReceived(d,deal,"入庫実績取込 "+record.slip+" / "+record.line);audited.add(deal.id);
      }
      d.receipts.push(record);added.add(record);
    }
    const affected=new Set();
    for(const [record,{from,deal}] of transfers){
      if(!d.receipts.includes(record)){d.receipts.push(record);added.add(record);}
      record.caseId=deal.id;affected.add(from);
      markReceived(d,deal,"入庫明細を「"+from.no+"」から紐づけ直し　"+record.slip+" / "+record.line);
    }
    for(const previous of affected) finishReceiptTransfer(d,previous);
    for(const [record,deal] of phaseFixes) if(!transfers.has(record)&&deal.phase!==phases[5]){
      markReceived(d,deal,"登録済み入庫明細と照合 "+record.slip+" / "+record.line);
    }
    const updated=[...new Set([...enrichments.keys(),...transfers.keys(),...phaseFixes.keys()])].filter(row=>!added.has(row)).length;
    const first=added.values().next().value??transfers.keys().next().value??phaseFixes.keys().next().value;
    return {count:added.size,updated,linked:transfers.size,skipped:rows.length-added.size-updated,direct:direct.size,month:first?isoMonth(first.date):""};
  }
  function receiptLookupKey(value){
    return normalized(value).replace(/^0+(?=\d+$)/u,"");
  }
  function receiptCaseMatcher(d){
    const indexed=new Map();
    const customers=new Map(d.customers.map(row=>[row.id,receiptLookupKey(row.code)]));
    for(const deal of d.cases){
      const id=receiptLookupKey(deal.no);
      const code=customers.get(deal.customer);
      if(!id||!code) continue;
      const key=JSON.stringify([code,id]);
      indexed.set(key,indexed.has(key)?null:deal);
    }
    return (code,no)=>indexed.get(JSON.stringify([receiptLookupKey(code),receiptLookupKey(no)]));
  }
  function markReceived(d,deal,message){
    if(deal.phase!==phases[5]) deal.moved=today();
    deal.phase=phases[5];
    deal.quoteCheck="未確認";deal.serialCheck="未確認";
    deal.updated=new Date().toISOString();
    deal.author??=operator(d);
    (deal.audit??=[]).unshift({at:deal.updated,operator:operator(d),message});
  }
  function finishReceiptTransfer(d,previous){
    if(received(d,previous.id).length) return;
    previous.phase=phases[4];
    previous.moved=today();
    previous.updated=new Date().toISOString();
    (previous.audit??=[]).unshift({at:previous.updated,operator:operator(d),message:"入庫明細を既存商談に移動"});
    if(!previous.directKey||boardSync.archiveDependents(d,"cases",previous).length) return;
    (d.archivedRecords??=[]).unshift({id:"cases:"+previous.id,kind:"cases",record:previous,at:previous.updated,
      by:activeUser(),operator:operator(d)});
    d.cases.splice(d.cases.indexOf(previous),1);
  }
  function importActivities(d,csv) {
    const rows=records(csv,activityHeaders,activityHeaders.filter(x=>x!=="次回予定日"&&x!=="商談番号"));
    const added=[];
    for (const [index,row] of rows.entries()) {
      const account=d.customers.find(x=>normalized(x.code)===normalized(row["顧客コード"]));
      const deal=row["商談番号"]?d.cases.find(x=>normalized(x.no)===normalized(row["商談番号"])):null;
      const date=row["活動日"],nextDate=row["次回予定日"],type=row["種別"],note=row["活動内容"];
      if (!account || (row["商談番号"]&&deal?.customer!==account.id) || !validDate(date)||date>today()||!note||!activityTypes.includes(type)||(nextDate&&(!validDate(nextDate)||nextDate<date))) {
        throw new Error((index+2)+"行目の顧客・商談・活動内容・日付を確認してください。");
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
  const paymentHeaders=["商談番号","顧客コード","顧客名","予定台数","入庫台数（当月）","累計入庫台数","差異（累計−予定）","基準額","上乗せ額","見積合計","見積通りの支払予定か","製番チェック"];
  function intakeRows(d,period) {
    const receipts=d.receipts.filter(x=>isoMonth(x.date)===period);
    const monthlyUnits=new Map();
    for (const row of receipts) monthlyUnits.set(row.caseId,(monthlyUnits.get(row.caseId)??0)+row.units);
    return [...monthlyUnits].map(([id,current])=>{
      const deal=consultation(d,id);
      const plan=estimateUnits(deal),actual=totalUnits(received(d,id));
      return {deal,plan,current,actual,diff:hasEstimateUnits(deal)?actual-plan:null,account:customer(d,deal.customer)};
    });
  }
  function paymentCsv(d,period) {
    const rows=intakeRows(d,period);
    boardCsv.download("支払照合-"+period+".csv",[paymentHeaders,...rows.map(({deal,plan,current,actual,diff,account})=>[
      deal.no,account?.code,account?.name,hasEstimateUnits(deal)?plan:"",current,actual,diff??"",estimateBase(deal)??"",
      estimateExtra(deal)??"",estimateAmount(deal)??"",deal.quoteCheck??"未確認",deal.serialCheck??"未確認"
    ])]);
  }
  function checkPayment(d,row) {
    const {deal,diff,actual,plan}=row;
    openForm(deal.no+"　支払前チェック",[
      ["quoteCheck","見積通りの支払予定か","select",deal.quoteCheck??"未確認",opts(checks),true],
      ["serialCheck","製番チェック","select",deal.serialCheck??"未確認",opts(checks),true],
      ["checkNote","照合メモ","textarea",deal.checkNote]
    ],values=>{
      if (values.quoteCheck==="一致"&&(diff===null||diff!==0)&&!values.checkNote) throw new Error("予定なし・台数差異がある場合は照合メモを入力してください。");
      const at=new Date().toISOString();
      deal.audit ??= [];
      deal.audit.unshift({at,operator:operator(d),message:"支払前・製番チェック"});
      Object.assign(deal,values,{updated:at});save("支払前チェックを更新しました。");
    },more=>more.append(el("p","予定 "+(diff===null?"未登録":plan+"台")+" ／ 累計入庫 "+actual+"台　見積額 "+(estimateAmount(deal)==null?"—":amount(estimateAmount(deal))),"sub")));
  }
  function inboundUpload(d,example) {
    const picker=caption(input("file"),"入庫実績のExcelまたはCSVを選ぶ");
    picker.accept=".xlsx,.csv,text/csv";
    const notice=el("p",undefined,"sub");notice.setAttribute("role","status");
    const load=button("ファイルを読み込む",async()=>{
      const file=picker.files?.[0];
      if(!file||!/\.(xlsx|csv)$/i.test(file.name)){
        notice.textContent="入庫実績のExcel（.xlsx）またはCSVを選んでください。";return;
      }
      const isWorkbook=/\.xlsx$/i.test(file.name);
      if(!isWorkbook&&file.size>2e6){notice.textContent="2 MB以下のCSVを選んでください。";return;}
      load.disabled=true;
      receiptReviewPage=0;
      try {
        if(isWorkbook){
          await prepareWorkbook(file,"receipts");
          const workbook=workbookTools.inbound(excelSource);
          if(!workbook){changeTab("excel");return;}
          receiptDraft=workbook.rows;excelSource=null;excelMap={};renderBuyback();
        } else {
          receiptDraft=records(await file.text(),receiptColumns,receiptRequired).map((row,index)=>({...row,csvRow:index+2}));renderBuyback();
        }
      } catch(issue){notice.textContent=issue.message;load.disabled=false;}
    },"primary");
    const section=box("入庫実績の取り込み",
      el("p","基幹システム出力のExcel（.xlsx）をそのまま選べます。「元データ」のA〜W列から台数・金額を集計します。読み込み後、照合結果を確認して取り込みを確定してください。","sub"),
      container("bb-tools",picker,load,
        button("CSVひな形",()=>boardCsv.download("入庫実績-ひな形.csv",[receiptHeaders,example]))),notice);
    if (!receiptDraft) return section;
    const draft=receiptDraft;
    const fromWorkbook=draft.some(row=>row.excelRow);
    const rowNumber=row=>row.excelRow??row.csvRow;
    const candidates=draft.filter(row=>!workbookTools.emptyInbound(row));
    const errors=importReceipts(d,candidates,true);
    const issues=new Map(errors.map(({index,message})=>[candidates[index],message]));
    for(const row of draft) if(workbookTools.emptyInbound(row)) issues.set(row,"台数と買取金額が0のため対象外");
    const eligible=candidates.filter(row=>!issues.has(row));
    const match=receiptCaseMatcher(d);
    const existing=new Map(d.receipts.map(row=>[normalized(row.slip)+"\0"+normalized(row.line),row]));
    const links=new Map(d.cases.map(deal=>[deal.id,deal]));
    const matched=row=>match(row["顧客コード"],row.chosenDeal||row["商談番号"]||row["備考１"]);
    const previousDeal=row=>links.get(existing.get(normalized(row["買取管理番号"])+"\0"+normalized(row["明細番号"]))?.caseId);
    const accounts=new Map(d.customers.map(row=>[receiptLookupKey(row.code),row]));
    const linked=eligible.filter(row=>{
      const deal=matched(row)??previousDeal(row);
      return deal&&!deal.directKey;
    });
    const excluded=draft.length-candidates.length;
    section.append(el("p",number.format(draft.length)+"明細を読み込みました。取込対象 "+number.format(eligible.length)+
      "明細（商談と照合済み "+number.format(linked.length)+"明細 ／ 見積なし入庫 "+number.format(eligible.length-linked.length)+
      "明細）。要修正 "+number.format(errors.length)+"明細 ／ 台数・買取金額ともに0の対象外 "+number.format(excluded)+"明細。","sub"));
    const unmatched=new Map();
    for(const row of eligible){
      const previous=previousDeal(row);
      if(row["商談番号"]||(!row.chosenDeal&&matched(row))||(previous&&!previous.directKey)) continue;
      const key=JSON.stringify([receiptLookupKey(row["顧客コード"]),row["買取管理番号"]]);
      if(!unmatched.has(key)) unmatched.set(key,[]);
      unmatched.get(key).push(row);
    }
    if(unmatched.size){
      const output=container("bb-stack");
      const candidateDeals=new Map();
      for(const deal of d.cases){
        if(deal.directKey) continue;
        if(!candidateDeals.has(deal.customer)) candidateDeals.set(deal.customer,[]);
        candidateDeals.get(deal.customer).push(deal);
      }
      const groups=[...unmatched.values()].filter(rows=>candidateDeals.has(accounts.get(receiptLookupKey(rows[0]["顧客コード"]))?.id));
      const draw=page=>{
        const visible=paged(groups,page,draw,"商談番号を照合できなかった明細");
        output.replaceChildren(visible.top,table(["顧客コード","買取管理番号","明細数","紐づけ先"],visible.rows.map(rows=>{
          const row=rows[0],account=accounts.get(receiptLookupKey(row["顧客コード"]));
          const deals=candidateDeals.get(account.id);
          const pick=caption(select([["","指定なし（見積なし入庫）"],...deals.map(deal=>[deal.no,deal.no+"　"+deal.title])],row.chosenDeal??""),"紐づけ先 "+row["買取管理番号"]);
          pick.onchange=()=>{
            receiptReviewPage=visible.index;
            for(const entry of rows) entry.chosenDeal=pick.value;
            renderBuyback();
          };
          return [row["顧客コード"],row["買取管理番号"],rows.length,pick];
        })),...visible.bottom);
      };
      if(groups.length){
        draw(receiptReviewPage);
        section.append(box("商談番号を照合できなかった明細",el("p","買取管理番号ごとに、同じ顧客の既存商談を選べます。指定しない明細は顧客マスターに「見積なし入庫」として登録します。","sub"),output));
      }
    }
    const headings=[fromWorkbook?"Excel行":"CSV行","顧客コード","商談番号","買取管理番号・明細","内容"];
    const issueRows=(row,message)=>[rowNumber(row),row["顧客コード"],row["商談番号"],row["買取管理番号"]+" / "+row["明細番号"],message];
    const fix=row=>{
      openForm(rowNumber(row)+"行目を修正",receiptColumns.map(key=>[key,key,key.endsWith("日")?"date":"text",row[key]]),values=>{
        Object.assign(row,values,{chosenDeal:""});renderBuyback();
      });
    };
    if(issues.size){
      const output=container("bb-stack");
      const draw=page=>{
        const visible=paged(errors,page,draw,"要修正・対象外の明細");
        output.replaceChildren(visible.top,table([...headings,"操作"],visible.rows.map(({index,message})=>{
          const row=candidates[index];return [...issueRows(row,message),button("修正",()=>fix(row))];
        })),...visible.bottom);
      };
      if(errors.length) draw(0);
      section.append(box("要修正・対象外の明細",button("確認事項CSV",()=>boardCsv.download("入庫実績-確認事項.csv",[
        headings,...[...issues].map(([row,message])=>issueRows(row,message))
      ])),output));
    }
    if(eligible.length) section.append(receiptSummary(eligible.map(row=>{
      const record=receiptFromRow(row);
      record.sourceCustomerName??=accounts.get(receiptLookupKey(row["顧客コード"]))?.name;
      const deal=matched(row)??previousDeal(row);
      if(deal&&!deal.directKey) record.dealNo=deal.no;
      return record;
    }),{title:"取込対象の集計（買取管理番号別）",showDeals:true}));
    const commit=button(errors.length?"取込対象の "+number.format(eligible.length)+" 明細を取り込む":"確認済みの入庫実績を取り込む",()=>{
      try {
        const out=importReceipts(data(),eligible);
        receiptDraft=errors.length?candidates.filter(row=>issues.has(row)):null;
        receiptReviewPage=0;
        if (out.month) inMonth=out.month;
        save("取り込み "+out.count+"明細、"+(out.updated?"既存更新 "+out.updated+"明細、":"")+
          (out.linked?"商談を紐づけ直し "+out.linked+"明細、":"")+"登録済み "+out.skipped+"明細、見積なし入庫 "+out.direct+"件。"+
          (issues.size?" 確定対象外 "+issues.size+"明細。":""));
      } catch(issue){notice.textContent=issue.message;}
    },"primary");
    commit.disabled=!eligible.length;
    section.append(container("bb-tools",commit,button("読み込みを取り消す",()=>{receiptDraft=null;receiptReviewPage=0;renderBuyback();})));
    return section;
  }
  function viewReceipt(d,row) {
    const deal=consultation(d,row.caseId);
    const dialog=$("buyback-editor"),form=$("buyback-form");
    form.removeAttribute("data-board-editor");
    const heading=el("h2","入庫明細　"+row.slip+" / "+row.line);heading.id="buyback-dialog-title";
    const entries=[
      ["商談番号",deal?.no],["顧客",customerName(d,deal?.customer)],
      ...(row.sourceCustomerName?[["店舗・関連会社名（出力元）",row.sourceCustomerName]]:[]),["入庫日",row.date],["受付日",row.receptionDate],
      ["工場",row.factory],["機種名",row.item],["機種コード",row.machineCode],["メーカー",row.maker],["合計台数",row.units],
      ...Object.entries(row.formUnits??{}).map(([type,units])=>[type+"台数",units]),
      ...receiptMoney.map(([name,key])=>[name,row[key]==null?"":amount(row[key])]),["備考１",row.sourceMemo]
    ];
    form.replaceChildren(heading,container("bb-kv",table(["項目","内容"],entries)),
      container("actions bb-dialog-actions",...(deal?[button("商談を開く",()=>openCase(d,deal))]:[]),
        ...(deal?.directKey&&role!=="factory"?[button("既存商談に紐づけ",()=>relinkReceipt(d,row,deal))]:[]),button("閉じる",()=>dialog.close())));
    form.onsubmit=event=>event.preventDefault();
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
  }
  function caseReceipts(d,deal){
    const rows=[...received(d,deal.id)].sort((a,b)=>b.date.localeCompare(a.date));
    return container("bb-stack",el("h3","入庫実績"),
      el("p","累計 "+number.format(totalUnits(rows))+"台 ／ 明細 "+number.format(rows.length)+"件","sub"),
      ...(rows.length?[receiptSummary(rows,{title:"買取管理番号別の集計",account:customer(d,deal.customer)}),el("h3","入庫明細")]:[]),
      table(["入庫日","買取管理番号・明細","工場","機種名","台数","買取金額"],rows.map(row=>[
        row.date,button(row.slip+" / "+row.line,()=>viewReceipt(d,row),"link"),row.factory,row.item,row.units,
        row.purchaseAmount==null?"—":amount(row.purchaseAmount)
      ]),"入庫実績はまだありません。"));
  }
  function relinkReceipt(d,row,old){
    const options=d.cases.filter(deal=>deal.customer===old.customer&&deal.id!==old.id&&!deal.directKey);
    let linkedId;
    openForm("入庫明細を既存商談に紐づけ",[
      ["caseId","紐づけ先の商談","select","",[["","商談を選択"],...options.map(deal=>[deal.id,deal.no+"　"+deal.title])],true]
    ],values=>{
      if(role==="factory") throw new Error("閲覧モードでは変更できません。");
      const current=data(),source=consultation(current,old.id),target=consultation(current,values.caseId);
      if(!source?.directKey||!target||target.directKey||source.customer!==target.customer) throw new Error("同じ顧客の既存商談を選択してください。");
      const rows=received(current,source.id).filter(entry=>normalized(entry.slip)===normalized(row.slip));
      if(!rows.length) throw new Error("対象の入庫明細を開き直してください。");
      rows.forEach(entry=>{entry.caseId=target.id;});
      linkedId=target.id;
      markReceived(current,target,"入庫明細を「"+source.no+"」から紐づけ直し　"+row.slip+"（"+rows.length+"明細）");
      finishReceiptTransfer(current,source);
      save(rows.length+"明細を "+target.no+" に紐づけました。");
    },more=>more.append(el("p","同じ買取管理番号の明細をまとめて移します。","sub")),
    {complete:()=>{const current=data();openCase(current,consultation(current,linkedId));}});
  }
  function intake(d) {
    const picker=caption(input("month",inMonth),"入庫月");
    picker.onchange=()=>{if(validMonth(picker.value)){inMonth=picker.value;renderBuyback();}};
    const existing=d.cases.find(x=>x.id==="bb-case-2"&&x.phase!==phases[7]);
    const acc=customer(d,existing?.customer)??d.customers[0];
    const rows=intakeRows(d,inMonth);
    const upload=inboundUpload(d,[acc?.code??"00102",existing?.no??"","DEMO-102","1",today(),"中央工場（架空）","デモ機種 A",24]);
    upload.append(el("p","顧客コードと商談番号で照合します。商談番号が空欄の場合は備考１も確認し、一致しない場合は既存商談を選べます。","sub"));
    const details=d.receipts.filter(x=>isoMonth(x.date)===inMonth);
    return container("bb-stack",toolbar("入庫・支払照合",picker,button("支払照合CSV",()=>paymentCsv(d,inMonth))),upload,
      box("当月の入庫と支払照合",table(["商談","予定／累計","当月入庫","差異（累計）","見積／上乗せ","確認状況"],rows.map(row=>{
        const {deal,plan,current,actual,diff}=row;
        return [button(deal.no+"　"+row.account?.name,()=>openCase(d,deal),"link"),(diff===null?"未登録":plan)+" ／ "+actual+"台",current+"台",
          diff===null?"予定なし":el("span",(diff>0?"+":"")+diff+"台",diff?"pill over":"pill done"),
          estimateAmount(deal)==null?"未登録":amount(estimateAmount(deal))+" ／ "+(estimateExtra(deal)==null?"—":amount(estimateExtra(deal))),
          button((deal.quoteCheck??"未確認")+"／製番 "+(deal.serialCheck??"未確認"),()=>checkPayment(d,row))];
      }),undefined,[13,8,6,7,11,12])),
      box("入庫明細",table(["入庫日","買取管理番号・明細","商談番号","工場","機種名","台数","システム金額","上乗せ額","買取金額"],
        details.map(x=>[x.date,button(x.slip+" / "+x.line,()=>viewReceipt(d,x),"link"),consultation(d,x.caseId)?.no,x.factory,x.item,x.units,
          ...receiptMoney.map(([,key])=>x[key]==null?"":amount(x[key]))]),undefined,[7,11,7,6,13,5,7,7,7])));
  }
  const transportSettlement=["チャーター金額","システム金額","チャーター－システム金額の差額請求書","運賃以外支払（出庫・人工代等）","その他"];
  const transportExtras=["人工代","高速代（引取先→工場）","案件前後の高速代","その他"];
  const transportInternal=["立替","一部立替","リプロ負担","システム支払","請求書","その他"];
  const transportStopKinds={pickup:"積込",dropoff:"荷降し"};
  const transportSenderFields=[["company","差出人の会社名","text"],["phone","差出人の電話番号","tel"],["fax","差出人のFAX番号","tel"]];
  function transportSource(record,name){
    const key=value=>normalized(value).replace(/[:：]+$/u,"");
    return text(Object.entries(record.source??{}).find(([label])=>key(label)===key(name))?.[1]);
  }
  function transportCarrier(d,record){
    const selectedCarrier=selected(d.carriers,record.carrierId);
    if(selectedCarrier) return selectedCarrier;
    const matching=d.carriers.filter(item=>normalized(item.name)===normalized(record.carrier));
    return matching.length===1?matching[0]:undefined;
  }
  function transportStops(d,record,deal){
    if(Array.isArray(record.stops)&&record.stops.length) return structuredClone(record.stops);
    const account=customer(d,deal?.customer);
    return [
      {kind:"pickup",date:record.pickup??today(),time:record.time,
        company:transportSource(record,"回収場所名")||account?.name,address:transportSource(record,"回収先住所")||record.address||account?.address,
        phone:account?.phone,contact:account?.contact},
      {kind:"dropoff",date:record.dropoff,company:deal?.factory,address:record.destination,
        note:transportSource(record,"工場℡/担当")}
    ];
  }
  function transportRouteEditor(initial){
    let stops=initial;
    let readers=[];
    const list=container("bb-stack bb-transport-route");
    const values=()=>readers.map(read=>read());
    function insert(index,kind){
      stops=values();stops.splice(index,0,{kind});draw(index);
    }
    function move(index,delta){
      stops=values();
      const [entry]=stops.splice(index,1);
      stops.splice(index+delta,0,entry);draw(index+delta);
    }
    function draw(focusIndex){
      readers=[];
      const cards=[];
      const gap=index=>container("bb-tools bb-route-insert",
        ...Object.entries(transportStopKinds).map(([kind,label])=>caption(button("＋ "+label,()=>insert(index,kind)),
          (index===0?"先頭に":index===stops.length?"末尾に":index+"番目の次に")+label+"を追加")));
      list.replaceChildren(gap(0));
      const counts={pickup:0,dropoff:0};
      stops.forEach((stop,index)=>{
        const name=transportStopKinds[stop.kind]+String(++counts[stop.kind]);
        const {grid,controls,values:read}=fields([
          ["date","日付","date",stop.date],["time","時間（頃）","time",stop.time],
          ["truck","車両重量・種類","text",stop.truck],["vehicles","車両台数","number",stop.vehicles],
          ["company","会社名・拠点名","text",stop.company],["address","住所","text",stop.address],
          ["phone","TEL","tel",stop.phone],["contact","担当","text",stop.contact],
          ["note","フリースペース","textarea",stop.note]
        ]);
        for(const control of Object.values(controls)){
          const label=control.parentElement.textContent.trim();
          caption(control,name+"の"+label);
        }
        controls.vehicles.min="1";controls.vehicles.max="9999";
        grid.classList.add("bb-route-fields");
        const up=caption(button("上へ",()=>move(index,-1)),name+"を上へ移動");
        const down=caption(button("下へ",()=>move(index,1)),name+"を下へ移動");
        up.disabled=index===0;down.disabled=index===stops.length-1;
        const remove=caption(button("削除",()=>{
          stops=values();stops.splice(index,1);draw(Math.min(index,stops.length-1));
        }),name+"を削除");
        remove.disabled=stops.length===1;
        const card=el("fieldset",undefined,"bb-route-card");
        card.append(el("legend",name),grid,container("bb-tools",up,down,remove));
        readers.push(()=>({kind:stop.kind,preset:stop.preset,...read()}));cards.push(controls.date);
        list.append(card,gap(index+1));
      });
      cards[focusIndex]?.focus();
    }
    draw();
    return {panel:box("積込・荷降しの順番",list),values,reset(next){stops=next;draw();}};
  }
  function transportSingleChoice(name,label,choices,value){
    const panel=el("fieldset",undefined,"bb-transport-expenses");
    const options=[["","未選択"],...opts(choices)].map(([id,title])=>{
      const field=input("radio",id);field.name=name;field.checked=id===(value??"");
      const wrap=el("label",undefined,"bb-check");wrap.append(field,el("span",title));
      return {field,wrap};
    });
    panel.append(el("legend",label),container("bb-tools",...options.map(item=>item.wrap)));
    return {panel,value:()=>options.find(item=>item.field.checked)?.field.value??""};
  }
  function editTransportSender(d){
    openForm("運送依頼書の差出人設定",transportSenderFields.map(([key,label,type])=>[key,label,type,d.settings.transportSender?.[key]]),values=>{
      d.settings.transportSender=values;
      save("運送依頼書の差出人を保存しました。");
    },more=>more.append(el("p","ここで登録した情報が、新しい運送依頼書の会社名・TEL・FAXに入ります。","sub")));
  }
  function editTransport(d,record={},caseId="") {
    if (!d.cases.length&&!record.id) {editCase(d);return;}
    const initial=record.caseId??(caseId||d.cases[0]?.id||"");
    const deal=consultation(d,initial),account=customer(d,deal?.customer);
    const preferred=record.carrier??deal?.carrier??account?.carrier;
    const provider=transportCarrier(d,{...record,carrier:preferred});
    let defaultStops=transportStops(d,record,deal);
    const route=transportRouteEditor(defaultStops.map((stop,index)=>({...stop,preset:record.id?undefined:index})));
    const expenseChecks=transportExtras.map(label=>{
      const field=input("checkbox");field.checked=(record.expenseKinds??[]).includes(label);
      const wrap=el("label",undefined,"bb-check");wrap.append(field,el("span",label));
      return {label,field,wrap};
    });
    const expenses=el("fieldset",undefined,"bb-transport-expenses");
    expenses.append(el("legend","運賃外支払の内訳（複数選択可）"),container("bb-tools",...expenseChecks.map(entry=>entry.wrap)));
    const sender=record.sender??d.settings.transportSender??{};
    const settlement=record.settlement??transportSource(record,"運賃清算");
    const settlementOptions=[...new Set([...transportSettlement,...(settlement?[settlement]:[])])];
    const letterSender=fields(transportSenderFields.map(([key,label,type])=>[key,label,type,sender[key]]));
    const paymentChoice=transportSingleChoice("transport-settlement","運賃精算の方法（1つ）",settlementOptions,settlement);
    const paymentFields=fields([["note","運賃精算の備考","textarea",record.note]]);
    const vehicleFields=fields([["vehicleCompany","社名","text",record.vehicleCompany],["vehicle","車番","text",record.vehicle],
      ["driver","運転手名","text",record.driver],["phone","電話番号","tel",record.phone],["vehicleNote","手配車両の備考","textarea",record.vehicleNote]]);
    const internalChoice=transportSingleChoice("transport-internal","精算処理（1つ）",transportInternal,record.internalSettlement);
    const internalFields=fields([["advanceCarrier","立替業者","text",record.advanceCarrier??preferred],["internalNote","社内用備考","textarea",record.internalNote]]);
    let savedId;
    openForm(record.id?"運送依頼を編集":"運送依頼を登録",[
      ["caseId","商談","select",initial,[["","未紐づけ"],...cases(d)],!record.id],
      ["carrierId","運送会社マスター","select",provider?.id??"",[["","マスターから選択"],...d.carriers.map(item=>[item.id,item.name])]],
      ["carrier","運送会社名","text",preferred,null,true],
      ["carrierContact","宛先の担当者","text",record.carrierContact??provider?.contact],
      ["requestDate","依頼日","date",record.requestDate||today(),null,true],
      ["dispatcher","依頼書の担当（記入者）","text",record.dispatcher??(transportSource(record,"依頼書作成者")||operator(d))],
      ["load","引取内容","text",record.load??(deal&&hasEstimateUnits(deal)?number.format(estimateUnits(deal))+"台":"")],
      ["fee","運賃（円）","number",record.fee??0,null,true]
    ],values=>{
      const stopRows=route.values().map(({preset,...stop})=>stop);
      const first=stopRows.find(row=>row.kind==="pickup");
      if(!values.carrier||!validDate(values.requestDate)||!first||!validDate(first.date)) throw new Error("運送会社名・依頼日・最初の積込日を入力してください。");
      if(!record.id&&!(first.company||first.address)) throw new Error("最初の積込先の会社名または住所を入力してください。");
      for(const [index,row] of stopRows.entries()){
        if(row.date&&!validDate(row.date)) throw new Error((index+1)+"番目の場所の日付を確認してください。");
        if(row.vehicles){
          const count=integer(row.vehicles,"車両台数",9999);
          if(!count) throw new Error("車両台数は1以上で入力してください。");
          row.vehicles=count;
        }
      }
      const dropoff=stopRows.find(row=>row.kind==="dropoff");
      const entry=record.id?record:{id:uid()};
      const company=selected(d.carriers,values.carrierId);
      const {company:senderCompany,phone:senderPhone,fax:senderFax}=letterSender.values();
      const internal=internalFields.values();
      const {note}=paymentFields.values();
      const {vehicleCompany,driver,vehicle,phone,vehicleNote}=vehicleFields.values();
      Object.assign(entry,values,{carrier:company?.name??values.carrier,fee:integer(values.fee,"運賃"),
        sender:{company:senderCompany,phone:senderPhone,fax:senderFax},stops:stopRows,
        pickup:first.date,time:first.time,address:first.address||first.company,
        dropoff:dropoff?.date??"",destination:dropoff?.address||dropoff?.company||"",
        settlement:paymentChoice.value(),expenseKinds:expenseChecks.filter(item=>item.field.checked).map(item=>item.label),note,
        vehicleCompany,driver,vehicle,phone,vehicleNote,internalSettlement:internalChoice.value(),...internal});
      if(!record.id) d.transport.push(entry);
      savedId=entry.id;
      save("運送依頼を保存しました。");
    },(more,controls)=>{
      const master=searchChoice(controls.carrierId,"運送会社マスター",masterRows.carriers(d));
      carrierSuggestions(d,controls.carrier);
      const users=el("datalist");users.id="bb-transport-dispatchers";
      users.append(...[...new Set(profiles().map(person=>person.label))].filter(Boolean).map(name=>{const choice=el("option");choice.value=name;return choice;}));
      controls.dispatcher.setAttribute("list",users.id);controls.dispatcher.parentElement.append(users);
      let assignedCarrier=text(controls.carrier.value),assignedContact=provider?.contact??"";
      let assignedLoad=controls.load.value;
      const applyCarrier=(company,name)=>{
        if(controls.carrierContact.value===assignedContact) controls.carrierContact.value=company?.contact??"";
        if(internalFields.controls.advanceCarrier.value===assignedCarrier) internalFields.controls.advanceCarrier.value=name;
        controls.carrier.value=name;
        assignedCarrier=name;assignedContact=company?.contact??"";
      };
      controls.carrierId.onchange=()=>{
        const company=selected(d.carriers,controls.carrierId.value);
        if(company) applyCarrier(company,company.name);
      };
      controls.carrier.oninput=()=>{
        const typed=controls.carrier.value;
        const company=transportCarrier(d,{carrier:typed});
        controls.carrierId.value=company?.id??"";
        applyCarrier(company,typed);master.refresh();
      };
      if(!record.id) controls.caseId.onchange=()=>{
        const next=consultation(d,controls.caseId.value),account=customer(d,next?.customer);
        const name=next?.carrier??account?.carrier??"";
        const company=transportCarrier(d,{carrier:name});
        if(controls.carrier.value===assignedCarrier){
          controls.carrierId.value=company?.id??"";applyCarrier(company,name);master.refresh();
        }
        const refreshed=transportStops(d,{},next);
        route.reset(route.values().map(stop=>{
          if(stop.preset===undefined) return stop;
          const previous=defaultStops[stop.preset];
          for(const key of ["company","address","phone","contact"]){
            if(text(stop[key])===text(previous[key])) stop[key]=refreshed[stop.preset][key];
          }
          return stop;
        }));
        defaultStops=refreshed;
        const load=next&&hasEstimateUnits(next)?number.format(estimateUnits(next))+"台":"";
        if(controls.load.value===assignedLoad) controls.load.value=load;
        assignedLoad=load;
      };
      more.append(box("差出人情報",letterSender.grid),route.panel,
        box("運賃精算",paymentChoice.panel,expenses,paymentFields.grid),box("手配車両情報",vehicleFields.grid),
        box("社内用の精算情報",el("p","精算用CSVに出力します。運送会社向け依頼書の印刷範囲から外れます。","sub"),internalChoice.panel,internalFields.grid));
      if(record.dealNo) more.append(el("p","移管元の商談番号 "+record.dealNo+(record.dealTitle?"　"+record.dealTitle:""),"sub"));
      if(record.source) more.append(sourceFields(record.source));
    },{complete:()=>{
      const current=data();openTransport(current,selected(current.transport,savedId));
    }});

  }
  function transportDate(value){
    if(!value||!validDate(value)) return "";
    return new Intl.DateTimeFormat("ja-JP",{month:"numeric",day:"numeric",weekday:"short",timeZone:"UTC"}).format(new Date(value+"T00:00:00Z"));
  }
  function transportDocument(d,record){
    const deal=consultation(d,record.caseId);
    const sender=record.sender??d.settings.transportSender??{};
    const company=transportCarrier(d,record);
    const contact=record.carrierContact??company?.contact;
    const recipient=record.carrier?record.carrier+(contact?"":"　御中"):"";
    const letterPair=(label,value)=>{
      const listing=el("dl",undefined,"bb-letter-pair");
      listing.append(el("dt",label),el("dd",value??""));return listing;
    };
    let pickups=0,dropoffs=0;
    const stops=transportStops(d,record,deal).map(stop=>{
      const pickup=stop.kind==="pickup";
      const index=pickup?++pickups:++dropoffs;
      const stopTitle=(pickup?"積込 ":"荷降し ")+index;
      const vehicle=[stop.truck,text(stop.vehicles)?"× "+stop.vehicles+"台":""].filter(Boolean).join(" ");
      const note=[pickup&&index===1&&record.load?"引取内容　"+record.load:"",stop.note].filter(Boolean).join("\n");
      const panel=el("section",undefined,"bb-letter-stop");
      panel.append(container("bb-letter-stop-head",el("h2",stopTitle),
        el("p",[transportDate(stop.date),stop.time?stop.time+" 頃":""].filter(Boolean).join("　")),el("p",vehicle)),
        container("bb-letter-stop-body",container("bb-letter-location",letterPair("会社名",stop.company),letterPair("住所",stop.address),
          letterPair("TEL",stop.phone),letterPair("担当",stop.contact)),container("bb-letter-stop-note",el("p","フリースペース","bb-letter-label"),el("p",note))));
      return panel;
    });
    const sheet=el("article",undefined,"bb-transport-letter");
    sheet.append(container("bb-letter-top",container("bb-letter-recipient",el("p",recipient),
      ...(contact?[el("p",text(contact).replace(/\s*様(?:宛)?$/u,"")+"　様宛")]:[])),
      container("bb-letter-sender",el("p","依頼日　"+(record.requestDate||today())),el("p",sender.company??""),
        ...(sender.phone?[el("p","TEL　"+sender.phone)]:[]),...(sender.fax?[el("p","FAX　"+sender.fax)]:[]),
        el("p",record.dispatcher?"担当　"+record.dispatcher:""))),
      el("h1","積込み及び集荷依頼書"),el("p","いつもお世話になっております。集荷の依頼がきていますので手配を宜しくお願い致します。","bb-letter-intro"),
      ...stops,
      container("bb-letter-block",el("h2","運賃精算"),container("bb-letter-split",letterPair("運賃精算",record.settlement??transportSource(record,"運賃清算")),
        letterPair("運賃",record.fee==null?"":amount(record.fee))),
        letterPair("運賃外支払内訳",(record.expenseKinds??[]).join("／")),letterPair("備考",record.note)),
      container("bb-letter-block",el("p","前日までに引き取りに関する事項をこちらに記入ください。","bb-letter-instruction"),el("h2","手配車両情報"),
        container("bb-letter-split",letterPair("社名",record.vehicleCompany),letterPair("車番",record.vehicle)),
        container("bb-letter-split",letterPair("運転手名",record.driver),letterPair("電話番号",record.phone)),letterPair("備考",record.vehicleNote)));
    return sheet;
  }
  function printTransport(d,record) {
    const sheet=$("buyback-print");
    sheet.replaceChildren(transportDocument(d,record));
    document.body.classList.add("bb-printing");
    try {window.print();} finally {document.body.classList.remove("bb-printing");}
  }
  function transportSettlementCsv(d,rows,name){
    const headings=["引取日","商談番号","顧客","運送業者","引取先","搬入先","運賃","依頼番号","依頼日","依頼書担当",
      "運賃精算","運賃外支払内訳","運賃精算の備考","精算処理","立替業者","社内用備考"];
    boardCsv.download(name,[headings,...rows.map(record=>{
      const deal=consultation(d,record.caseId);
      return [record.pickup,deal?.no??record.dealNo,deal?customerName(d,deal.customer):record.dealTitle,record.carrier,
        record.address,record.destination,record.fee,record.requestNo,record.requestDate,record.dispatcher,
        record.settlement??transportSource(record,"運賃清算"),(record.expenseKinds??[]).join("／"),record.note,
        record.internalSettlement,record.advanceCarrier??record.carrier,record.internalNote];
    })]);
  }
  function openTransport(d,record){
    if(!record) return;
    const deal=consultation(d,record.caseId);
    const form=$("buyback-form"),dialog=$("buyback-editor");
    const heading=el("h2","運送依頼 "+(record.requestNo??""));heading.id="buyback-dialog-title";
    const proof=el("details",undefined,"box bb-panel bb-transport-preview");
    proof.append(el("summary","運送会社向けの帳票を見る"),transportDocument(d,record));
    form.removeAttribute("data-board-editor");
    form.onsubmit=event=>event.preventDefault();
    form.replaceChildren(heading,container("bb-tools",button("運送依頼を編集",()=>editTransport(d,record),"primary"),
      button("依頼書を印刷・PDF保存",()=>printTransport(d,record)),
      button("精算データCSV",()=>transportSettlementCsv(d,[record],"運送依頼-精算データ.csv"))),
      detailValues([["商談",deal?[deal.no,deal.title].join("　"):[record.dealNo,record.dealTitle].filter(Boolean).join("　")],
        ["運送会社",record.carrier],["依頼書の担当",record.dispatcher],["引取日",[record.pickup,record.time].filter(Boolean).join(" ")],
        ["引取内容",record.load],["運賃",record.fee==null?"":amount(record.fee)]]),proof,
      box("社内用の精算情報",detailValues([["精算処理",record.internalSettlement],["立替業者",record.advanceCarrier??record.carrier],["社内用備考",record.internalNote]])),
      container("actions bb-dialog-actions",archiveAction("transport",record),button("閉じる",()=>dialog.close())));
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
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
    query.placeholder="商談番号・顧客・引取先";
    query.onchange=()=>{transportSearch=query.value;renderBuyback();};
    const rows=d.transport.filter(x=>{
      const deal=consultation(d,x.caseId);
      const matches=normalized([deal?.no,deal?.title,x.dealNo,x.dealTitle,customerName(d,deal?.customer),x.address,x.carrier].join(" ")).includes(normalized(transportSearch));
      return matches&&(!carrierFilter||x.carrier===carrierFilter)&&(transportPeriod==="inbound"?(inCases.has(x.caseId)||isoMonth(x.inboundDate??"")===transportMonth):isoMonth(x.pickup)===transportMonth);
    });
    const exportFees=()=>transportSettlementCsv(d,rows,"運賃精算-"+transportMonth+".csv");
    const output=container("bb-stack");
    const columns=[
      ["pickup","引取日",row=>row.pickup+" "+(row.time??"")],
      ["deal","商談番号・顧客",row=>{
        const deal=consultation(d,row.caseId);
        return deal?deal.no+"　"+customerName(d,deal.customer):[row.dealNo,row.dealTitle,"未紐づけ"].filter(Boolean).join("　");
      }],["carrier","運送業者",row=>row.carrier],["route","引取先・搬入先",row=>row.address+" → "+row.destination],
      ["fee","運賃",row=>amount(row.fee)],["request","依頼番号",row=>row.requestNo],["driver","ドライバー名",row=>row.driver],
      ["inbound","入庫日",row=>row.inboundDate],["note","連絡事項",row=>row.note]
    ];
    const widths={pickup:8,deal:13,carrier:11,route:16,fee:7,request:8,driver:9,inbound:7,note:12};
    let shown;
    function fill(page){
      const visible=paged(rows,page,fill,"月別の運送依頼");
      output.replaceChildren(visible.top,table([...shown.map(([,label])=>label),"詳細"],visible.rows.map(row=>[
        ...shown.map(([, ,get])=>get(row)),button("開く",()=>openTransport(d,row),"link")
      ]),undefined,[...shown.map(([id])=>widths[id]),4.5]),...visible.bottom);
    }
    const settings=columnSettings("transport-columns",columns,next=>{shown=next;fill(0);});
    shown=settings.columns;fill(0);
    return container("bb-stack",toolbar("運送依頼",picker,basis,carrier,query,button("CSVを出力",exportFees),button("＋ 運送依頼",()=>editTransport(d),"primary"),button("運送業者マスター",()=>changeTab("carriers")),button("差出人の設定",()=>editTransportSender(d))),
      settings.panel,box("月別の運送依頼",...(transportPeriod==="inbound"?[el("p","入庫月の絞り込みは商談番号単位です。同じ商談に複数の依頼がある場合は精算対象を確認してください。","sub")]:[]),
        el("p",rows.length+"件　運賃合計 "+amount(rows.reduce((sum,x)=>sum+x.fee,0)),"sub"),output));
  }
  function editCarrier(d,record={}) {
    const previous=record.name;
    openForm(record.id?"運送業者を編集":"運送業者を登録",[
      ["name","社名","text",record.name,null,true],["fax","FAX","tel",record.fax],
      ["phone","電話","tel",record.phone],["contact","担当・連絡先","text",record.contact]
    ],values=>{
      if (!values.name||(normalized(previous)!==normalized(values.name)&&d.carriers.some(x=>normalized(x.name)===normalized(values.name)))) throw new Error("社名を入力するか、重複を確認してください。");
      if (record.id) {
        Object.assign(record,values);
        const unique=d.carriers.every(row=>row.id===record.id||row.name!==previous);
        for (const row of [...d.customers,...d.cases,...d.transport]) if (row.carrierId===record.id||(!row.carrierId&&unique&&row.carrier===previous)) row.carrier=values.name;
        if (carrierFilter===previous) carrierFilter=values.name;
      } else d.carriers.push({id:uid(),...values});
      save("運送業者を保存しました。");
    },more=>{
      if(record.source) more.append(sourceFields(record.source));
      if(record.id) more.append(archiveAction("carriers",record));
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
  function dormant(d,mode,months) {
    const cutoff=monthsAgo(today(),months), touches=new Map();
    const record=(id,date)=>{if(date&&date>(touches.get(id)??"")) touches.set(id,date);};
    if (mode==="inactive"||mode==="visits") for (const log of d.activities) if (mode==="inactive"||log.type==="訪問"||log.type==="出張報告") record(log.customer,log.date);
    if (mode==="inactive") for (const deal of d.cases) {record(deal.customer,deal.created);record(deal.customer,deal.quoted);record(deal.customer,deal.moved);}
    if (mode==="noQuote") for (const deal of d.cases) record(deal.customer,deal.quoted);
    if (mode==="inactive"||mode==="noIntake") for (const row of d.receipts) record(consultation(d,row.caseId)?.customer,row.date);
    return d.customers.map(account=>({account,last:touches.get(account.id)??""})).filter(({last})=>!last||last<cutoff);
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
        totals[0]++;totals[1]+=estimateUnits(x);totals[2]+=estimateExtra(x)??0;groups.set(name,totals);
      }
      const labels=["搬入先工場","件数","予定台数","上乗せ額"];
      const rows=[...groups].map(([name,totals])=>[name,...totals]);
      return box("未入庫（工場別）",tools,el("p","商談日が選択月にあり、受注〜受付完了で入庫実績がない商談を集計します。","sub"),
        button("CSVを出力",()=>boardCsv.download("未入庫-"+caseMonth+".csv",[labels,...rows])),table(labels,rows));
    }
    const labels=["工程","当月件数","当月台数","前年同月件数","前年同月台数"];
    const totals=(rows,phase)=>{const matches=rows.filter(x=>x.phase===phase);return [matches.length,matches.reduce((sum,x)=>sum+estimateUnits(x),0)];};
    const rows=phases.map(phase=>[phase,...totals(records,phase),...totals(older,phase)]);
    const detailHeaders=["商談番号","商談名","顧客","工程","担当","工場","予定台数","商談日"];
    const details=records.map(x=>[x.no,x.title,customerName(d,x.customer),x.phase,x.holder,x.factory,estimateUnits(x),x.created]);
    return box("月別商談状況・前年同月比較",tools,el("p","商談日で集計し、現在の工程を表示します。前年の当時点を再現する集計は履歴移行後に確認します。","sub"),
      container("bb-tools",button("工程別集計CSV",()=>boardCsv.download("商談集計-"+caseMonth+".csv",[labels,...rows])),
        button("商談明細CSV",()=>boardCsv.download("商談明細-"+caseMonth+".csv",[detailHeaders,...details]))),
      table(labels,rows),table(detailHeaders,records.map((x,index)=>[button(x.no,()=>openCase(d,x),"link"),...details[index].slice(1)])));
  }
  function reports(d) {
    const modes=[["monthly","月別入庫・支払前照合"],["caseMonth","月別商談・前年同月"],["uncollected","未入庫・工場別"],["inactive","一定期間動きなし"],["noQuote","一定期間見積提出なし"],["noIntake","3か月入庫なし"],["visits","3か月訪問なし"],["follow","見積の回答待ち超過"],["loss","失注分析"],["activities","活動・次回予定"],["customers","顧客CSV取り込み"]];
    const pick=caption(select(modes,report),"レポートを切り替える");
    pick.onchange=()=>{report=pick.value;renderBuyback();};
    const presets=container("bb-tools",...modes.filter(([key])=>["monthly","caseMonth","inactive","noQuote","noIntake","follow"].includes(key)).map(([key,label])=>
      button(label,()=>{report=key;renderBuyback();})));
    const section=container("bb-stack",toolbar("レポート",pick,button("データ検索・項目選択",()=>changeTab("search"))),presets);
    if (report==="monthly") {
      const picker=caption(input("month",inMonth),"入庫月");
      picker.onchange=()=>{if(validMonth(picker.value)){inMonth=picker.value;renderBuyback();}};
      const rows=intakeRows(d,inMonth);
      section.append(box(inMonth+" の入庫・支払前照合",container("bb-tools",picker,button("CSVを出力",()=>paymentCsv(d,inMonth))),
        el("p","入庫 "+rows.length+"件 ／ "+number.format(rows.reduce((sum,x)=>sum+x.current,0))+"台","sub"),
        table(["商談","顧客","当月入庫台数","照合状況"],rows.map(({deal,account,current})=>[button(deal.no+"　"+deal.title,()=>openCase(d,deal),"link"),account?.name,current,deal.quoteCheck??"未確認"]))));
    } else if (report==="caseMonth"||report==="uncollected") {
      section.append(caseReport(d,report));
    } else if (["inactive","visits","noIntake","noQuote"].includes(report)) {
      const adjustable=report==="inactive"||report==="noQuote";
      const durations=[1,2,3,6,12,24];
      const savedMonths=readPreference("report-months:"+report,report==="inactive"?6:3);
      const months=adjustable&&durations.includes(savedMonths)?savedMonths:3;
      const rows=dormant(d,report,months);
      const title=adjustable?months+"か月間"+(report==="noQuote"?"見積提出なし":"動きなし"):modes.find(([key])=>key===report)[1];
      const basis={inactive:"商談登録・工程変更・見積提出・入庫・活動",noQuote:"見積提出日",noIntake:"入庫実績",visits:"訪問・出張報告"}[report];
      const labels=["顧客コード","顧客名","グループ","最終日"];
      const values=rows.map(({account,last})=>[account.code,account.name,account.group,last||"記録なし"]);
      const duration=caption(select(durations.map(n=>[String(n),n+"か月"]),String(months)),"抽出する期間");
      duration.onchange=()=>{writePreference("report-months:"+report,Number(duration.value));renderBuyback();};
      section.append(box(title,...(adjustable?[duration]:[]),el("p",basis+"を対象に抽出します。記録のない顧客も含みます。","sub"),
        button("CSVを出力",()=>boardCsv.download(title+".csv",[labels,...values])),table(labels,values)));
    } else if (report==="follow") {
      const rows=d.cases.filter(row=>waiting(row,d)).sort((a,b)=>a.quoted.localeCompare(b.quoted));
      section.append(box("回答待ちのアラート",table(["商談","顧客","提出日","操作"],rows.map(x=>[
        button(x.no+"　"+x.title,()=>openCase(d,x),"link"),customerName(d,x.customer),x.quoted,followupCopy(d,x)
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
      const labels=["商談番号","工程","顧客","理由","競合名","金額差","補足"];
      const values=rows.map(x=>[x.no,x.phase,customerName(d,x.customer),x.loss,x.competitor,x.gap??"",x.lossNote]);
      section.append(box("失注・参考見積り",container("bb-tools",period,account,competitor,button("CSVを出力",()=>boardCsv.download("失注・参考見積り.csv",[labels,...values]))),
        table(["理由","件数"],lossReasons.map(reason=>[reason,rows.filter(x=>x.loss===reason).length]))),
        box("明細",table(labels,rows.map((x,index)=>[button(x.no+"　"+x.title,()=>openCase(d,x),"link"),...values[index].slice(1)]))));
    } else if (report==="customers") {
      section.append(importer("顧客マスターのCSV取り込み",customerHeaders,["09001","架空の検証店舗","検証グループ","","","","","",""],
        (current,csv)=>"顧客 "+importCustomers(current,csv)+"件を追加しました。"));
    } else {
      const first=d.customers[0];
      section.append(importer("活動・出張報告のCSV取り込み",activityHeaders,[first?.code??"00101","",today(),"出張報告","架空例：次回の日程を確認",shift(today(),2)],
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
        button(x.no+"　"+x.title,()=>openCase(d,x),"link"),customerName(d,x.customer),stageLabel(d,x.phase),estimateUnits(x)+" ／ "+totalUnits(received(d,x.id)),x.factory
      ])));
      body.append(table(["顧客コード","顧客名","グループ","注意事項"],d.customers.filter(x=>normalized(x.code+" "+x.name).includes(query))
        .map(x=>[x.code,x.name,x.group,x.memo])));
    };
    filter.oninput=fill;fill();
    return container("bb-stack",el("h2","工場事務の閲覧画面"),el("p","商談・顧客の閲覧範囲を確認するデモです。","sub"),filter,body);
  }
  const needsLoss = row=>row.phase===phases[7] && (!row.loss||!text(row.competitor)||row.gap===""||row.gap==null);
  function editLoss(d,row) {
    openForm(row.no+"　失注条件",[
      ["loss","失注理由","select",row.loss??"",[["","未入力"],...opts(lossReasons)]],
      ["competitor","競合名（不明も可）","text",row.competitor],
      ["gap","金額差（円。不明も可）","text",row.gap],
      ["lossNote","補足・顧客から聞いた条件","textarea",row.lossNote]
    ],values=>{
      if (values.gap && values.gap!=="不明") values.gap=integer(values.gap,"金額差");
      const at=new Date().toISOString();
      Object.assign(row,values,{updated:at});
      row.audit??=[];
      row.audit.unshift({at,operator:operator(d),message:"失注条件の確認"});
      save(needsLoss(row)?"失注条件を保存しました。未入力項目はタスクに残ります。":"失注条件を保存し、未入力タスクを完了しました。");
    },(more,controls)=>more.append(el("p","教えてもらえなかった条件は「不明」で保存できます。","sub"),
      button("空欄を不明にする",()=>{for(const field of [controls.loss,controls.competitor,controls.gap]) if(!text(field.value))field.value="不明";})));
  }
  function editCompetitor(d,record={}) {
    openForm(record.id?"競合情報を編集":"競合情報を登録",[
      ["name","競合名","text",record.name,null,true],
      ["area","対応エリア","text",record.area],
      ["observed","確認日","date",record.observed??today(),null,true],
      ["notes","価格帯・対応・確認元など","textarea",record.notes]
    ],values=>{
      if (!values.name||normalized(values.name)===normalized("不明")||!validDate(values.observed)) throw new Error("競合名と確認日を入力してください。");
      if (d.competitors.some(x=>x.id!==record.id&&normalized(x.name)===normalized(values.name))) throw new Error("同じ競合名が登録されています。");
      if (record.id) {
        for(const deal of d.cases) if(normalized(deal.competitor)===normalized(record.name)) deal.competitor=values.name;
        Object.assign(record,values);
      } else d.competitors.push({id:uid(),...values});
      save("競合情報を保存しました。");
    },more=>{if(record.id) more.append(archiveAction("competitors",record));});
  }
  function competition(d) {
    const named=d.cases.filter(row=>lossPhases.includes(row.phase)&&row.competitor&&row.competitor!=="不明");
    const names=[...new Set([...d.competitors.map(x=>x.name),...named.map(x=>x.competitor)])];
    return container("bb-stack",toolbar("競合情報",button("＋ 競合情報",()=>editCompetitor(d),"primary")),
      ...names.map(name=>{
        const record=d.competitors.find(x=>normalized(x.name)===normalized(name));
        const linked=named.filter(row=>normalized(row.competitor)===normalized(name));
        return box(name,el("p",[record?.area,record?.observed,record?.notes].filter(Boolean).join("　"),"bb-wrap"),
          button(record?"競合情報を編集":"競合情報を追加",()=>editCompetitor(d,record??{name})),
          table(["商談","顧客","理由","金額差"],linked.map(row=>[
            button(row.no+"　"+row.title,()=>openCase(d,row),"link"),customerName(d,row.customer),row.loss||"未入力",
            typeof row.gap==="number"?amount(row.gap):row.gap||"未入力"
          ])));
      }),...(!names.length?[el("p","競合情報はまだありません。","sub")]:[]));
  }

  const cycleTypes=["新台入れ替え","買取依頼","その他"];
  function cycleDate(row) {
    if (row.done) return "";
    if (!row.repeat||!row.index) return row.first;
    return monthsAgo(row.first,-row.repeat*row.index);
  }
  function editCycle(d,account,record={}) {
    openForm(record.id?"顧客周期を編集":"顧客周期を登録",[
      ["type","予定の種類","select",record.type??cycleTypes[0],opts(cycleTypes),true],
      ["title","予定名","text",record.title],
      ["first","基準予定日","date",record.first??today(),null,true],
      ["repeat","繰り返し（か月。0は1回のみ）","number",record.repeat??1,null,true],
      ["lead","何日前から通知するか","number",record.lead??14,null,true],
      ["ownerId","担当アカウント","select",record.ownerId??account.ownerId??activeUser(),assignees()],
      ["memo","備考","textarea",record.memo]
    ],values=>{
      if(!validDate(values.first)) throw new Error("基準予定日を入力してください。");
      values.repeat=integer(values.repeat,"繰り返し",120);
      values.lead=integer(values.lead,"通知開始",365);
      if(record.id) {
        const reset=record.first!==values.first||record.repeat!==values.repeat;
        Object.assign(record,values);
        if(reset) {record.index=0;record.done=false;}
      } else d.cycles.push({id:uid(),customer:account.id,index:0,done:false,...values});
      save("顧客周期を保存しました。");
    },more=>{if(record.id) more.append(archiveAction("cycles",record));});
  }
  function completeCycle(d,row) {
    const due=cycleDate(row);
    if (!due) return;
    if (row.repeat) row.index++;
    else row.done=true;
    row.completed=today();
    save("予定を対応済みにしました。");
  }
  function customerCycles(d,account) {
    const rows=d.cycles.filter(x=>x.customer===account.id);
    return table(["周期・予定","次回予定","担当","操作"],rows.map(x=>[
      x.title||x.type,cycleDate(x)||"完了",assignee(x.ownerId||account.ownerId),button("周期を編集",()=>editCycle(d,account,x))
    ]),"周期はまだありません。");
  }
  function assignedWork(d,matches) {
    const leads=d.cases.filter(x=>needsLoss(x)&&matches(x.ownerId));
    const cycles=d.cycles.map(row=>({row,due:cycleDate(row),account:customer(d,row.customer)}))
      .filter(({row,due,account})=>due&&account&&matches(row.ownerId||account.ownerId))
      .sort((a,b)=>a.due.localeCompare(b.due));
    const followups=d.cases.filter(row=>matches(row.ownerId)).map(row=>({row,due:followupDate(row,d)})).filter(x=>x.due);
    const activities=d.activities.filter(x=>x.nextDate&&matches(x.ownerId||customer(d,x.customer)?.ownerId))
      .sort((a,b)=>a.nextDate.localeCompare(b.nextDate));
    return {leads,cycles,followups,activities};
  }
  function renderMission() {
    const content=$("mission-content");
    const user=team();
    if (!user) {
      content.replaceChildren(box("担当タスク",el("p","ログインすると担当タスクを表示します。","sub")));
      return;
    }
    const d=data(), now=today();
    const {leads,cycles,followups,activities}=assignedWork(d,owner=>owner===user.id);
    const agenda=[
      ...leads.map(row=>({type:"失注条件",title:row.title,customer:customerName(d,row.customer),ready:true,
        open:()=>openCase(d,row),action:button("失注条件を入力",()=>editLoss(d,row))})),
      ...d.cases.filter(row=>row.ownerId===user.id&&row.phase===phases[0]&&row.quoteDue&&!row.quoted)
        .map(row=>({type:"見積提出",title:row.title,customer:customerName(d,row.customer),due:row.quoteDue,ready:row.quoteDue<=now,
          open:()=>openCase(d,row),action:button("見積を編集",()=>editCase(d,row))})),
      ...followups.map(({row,due})=>({type:"見積フォロー",title:row.title,customer:customerName(d,row.customer),due,ready:due<=now,
        open:()=>openCase(d,row),action:due<=now?followupCopy(d,row):null})),
      ...activities.map(row=>({type:"次回連絡",title:row.note,customer:customerName(d,row.customer),due:row.nextDate,ready:row.nextDate<=now,
        open:()=>editActivity(d,row)})),
      ...cycles.map(({row,due,account})=>{
        const ready=shift(due,-row.lead)<=now;
        return {type:"顧客周期",title:row.title||row.type,customer:account.name,due,ready,
          open:()=>editCycle(d,account,row),action:ready?button("対応済みにする",()=>completeCycle(d,row)):null};
      })
    ].sort((a,b)=>(a.due||"9999").localeCompare(b.due||"9999"));
    const status=item=>{
      if (!item.due) return el("span","要入力","pill over");
      if (item.due<now) return el("span","期限超過","pill over");
      if (item.due===now) return el("span","本日","pill today");
      return el("span",item.ready?"対応時期":"予定",item.ready?"pill today":"pill open");
    };
    const section=(title,items,empty)=>{
      const list=table(["区分","顧客・内容","日付","状況","操作"],items.map(item=>[
        item.type,container("bb-mission-item",button(item.title,item.open,"link"),el("span",item.customer,"sub")),
        item.due||"—",status(item),item.action
      ]),empty);
      list.classList.add("bb-mission-agenda");
      return box(title+" "+items.length+"件",list);
    };
    const mentions=d.cases.flatMap(row=>(row.chat??[]).filter(post=>post.mentions?.includes(user.id))
      .map(post=>({row,post,isRead:post.readBy?.includes(user.id)})))
      .sort((a,b)=>Number(Boolean(a.isRead))-Number(Boolean(b.isRead))||b.post.at.localeCompare(a.post.at));
    const unread=mentions.filter(x=>!x.isRead).length;
    content.replaceChildren(container("bb-stack",el("p",user.label+"（"+user.id+"）の担当タスク","sub"),
      box("チャットメンション　未読 "+unread+"件",table(["商談","差出人・内容","日時","状況"],mentions.map(({row,post,isRead})=>[
        button(row.no+"　"+row.title,()=>openCase(data(),consultation(data(),row.id),"bb-case-chat"),"link"),
        post.author+"　"+post.message,displayTime(post.at),el("span",isRead?"確認済み":"未読",isRead?"pill done":"pill open")
      ]),"担当者宛てのメンションはありません。")),
      section("対応が必要",agenda.filter(item=>item.ready),"現在、対応が必要な担当タスクはありません。"),
      section("今後の予定",agenda.filter(item=>!item.ready),"登録された今後の予定はありません。")));
  }

  let myProfile="demo-01";
  let workScope="mine";
  let lastTaskUser;
  function work(d) {
    const user=team();
    if(user?.id!==lastTaskUser){lastTaskUser=user?.id;workScope="mine";}
    const id=user?.id??myProfile;
    const mine=owner=>workScope==="all"||owner===id||(workScope==="unassigned"&&!owner);
    const shownMine=owner=>workScope==="unassigned"?!owner:mine(owner);
    const {leads,cycles:upcoming,followups:pendingQuotes,activities:planned}=assignedWork(d,shownMine);
    const active=upcoming.filter(({row,due})=>shift(due,-row.lead)<=today());
    const followups=pendingQuotes.filter(x=>x.due<=today()).map(x=>x.row);
    const activities=planned.filter(x=>x.nextDate<=today());
    const scope=caption(select([["mine","自分の担当"],["unassigned","未割当"],["all","全担当"]],workScope),"タスクの表示範囲");
    scope.onchange=()=>{workScope=scope.value;renderBuyback();};
    const choose=caption(select(profiles().map(x=>[x.id,x.label]),id),"画面プレビュー用アカウント");
    choose.onchange=()=>{myProfile=choose.value;renderBuyback();};
    const accounts=caption(select(customers(d),d.customers[0]?.id),"周期を登録する顧客");
    return container("bb-stack",toolbar((user?.label??assignee(id))+" のタスク",scope,...(user?[]:[choose])),
      ...(!user?[el("p","個人デモの表示切替です。4人の共有試用には配布ページのチーム版を使用します。","sub")]:[]),
      box("失注条件が未入力　"+leads.length+"件",table(["商談","顧客","未入力の項目","担当","操作"],leads.map(x=>[
        x.no+"　"+x.title,customerName(d,x.customer),[!x.loss&&"理由",!text(x.competitor)&&"競合名",(x.gap===""||x.gap==null)&&"金額差"].filter(Boolean).join("・"),
        assignee(x.ownerId),button("失注条件を入力",()=>editLoss(d,x))
      ]))),
      box("顧客周期のアラート　"+active.length+"件",container("bb-tools",accounts,button("＋ 顧客周期",()=>{
        const account=customer(d,accounts.value);if(account) editCycle(d,account);
      })),
        table(["顧客","予定","通知開始","予定日","担当","操作"],upcoming.map(({row,due,account})=>[
          account.name,row.title||row.type,shift(due,-row.lead),due<=today()?el("span",due+"（要対応）","pill over"):due,
          assignee(row.ownerId||account.ownerId),container("bb-tools",button("編集",()=>editCycle(d,account,row)),
            ...((shift(due,-row.lead)<=today())?[button("対応済みにする",()=>completeCycle(d,row))]:[]))
        ]))),
      box("見積フォロー・次回連絡",table(["予定／区分","顧客・商談","操作"],[
        ...followups.map(x=>["回答待ち",x.no+"　"+x.title,followupCopy(d,x)]),
        ...activities.map(x=>[x.nextDate,customerName(d,x.customer)+"　"+x.note,button("活動を開く",()=>editActivity(d,x))])
      ])));
  }
  const caseHeaders=["顧客コード","商談番号","商談名","工程","商談日","見積提出日","担当アカウント","搬入先工場","機種名","形態","台数","単価","上乗せ単価","失注理由","競合名","金額差"];
  const excelFormats={
    customers:{title:"顧客マスター",headers:customerHeaders,required:customerHeaders.slice(0,2),apply:importCustomers},
    cases:{title:"初期商談",headers:caseHeaders,required:["顧客コード","商談名","工程","商談日"],apply:importCases},
    receipts:{title:"入庫実績",headers:receiptColumns,required:receiptRequired,apply:importReceipts},
    activities:{title:"活動履歴",headers:activityHeaders,required:activityHeaders.filter(x=>x!=="次回予定日"&&x!=="商談番号"),apply:importActivities}
  };
  function importCases(d,csv) {
    const rows=records(csv,caseHeaders,excelFormats.cases.required);
    const pending=[];
    const used=new Set([...d.cases,...archivedOf(d,"cases")].map(x=>normalized(x.no)));
    let next=d.next;
    for (const [index,row] of rows.entries()) {
      const account=d.customers.find(x=>normalized(x.code)===normalized(row["顧客コード"]));
      const phase=({"見積り回答待ち":phases[1],"参考見積り":phases[6]})[row["工程"]]??row["工程"];
      const title=row["商談名"],created=row["商談日"],quoted=row["見積提出日"],ownerId=row["担当アカウント"]||account?.ownerId||activeUser();
      if(!account||!title||!validDate(created)||created>today()||!phases.includes(phase)||!profiles().some(x=>x.id===ownerId)) throw new Error((index+2)+"行目の顧客コード、商談名、工程、商談日、担当を確認してください。");
      if(quoted&&(!validDate(quoted)||quoted<created||quoted>today())) throw new Error((index+2)+"行目の見積提出日を確認してください。");
      let no=row["商談番号"];
      if(!no) {do{no="B-"+next++;}while(used.has(normalized(no)));}
      if(used.has(normalized(no))) throw new Error((index+2)+"行目の商談番号が登録済みです。");
      used.add(normalized(no));
      const synthetic=String(row["台数"]||row["単価"]||row["上乗せ単価"]||row["機種名"]);
      const type=row["形態"]||"その他";
      if(synthetic&&!types.includes(type)) throw new Error((index+2)+"行目の形態を確認してください。");
      const lines=synthetic?[{item:row["機種名"]||"移行明細",type,units:integer(row["台数"],(index+2)+"行目の台数",100000),
        rate:integer(row["単価"]||"0",(index+2)+"行目の単価",1000000),extra:integer(row["上乗せ単価"]||"0",(index+2)+"行目の上乗せ",1000000)}]:[];
      const rawGap=row["金額差"];
      const gap=rawGap&&rawGap!=="不明"?integer(rawGap,(index+2)+"行目の金額差"):rawGap;
      const at=new Date().toISOString();
      pending.push({id:uid(),no,customer:account.id,title,phase,created,quoted,moved:quoted||created,ownerId,holder:assignee(ownerId),
        factory:row["搬入先工場"],priceMonth:isoMonth(created),memo:"初期データ取込",lines,loss:row["失注理由"],competitor:row["競合名"],gap,
        author:operator(d),updated:at,audit:[{at,operator:operator(d),message:"Excelの初期データ取込"}]});
    }
    d.next=next;
    d.cases.unshift(...pending);
    return pending.length;
  }
  let excelType="customers";
  let excelSource=null;
  let excelSheet="";
  let excelHeader=1;
  let excelMap={};
  const excelAliases={
    顧客コード:["顧客番号","得意先コード","得意先CD"],
    商談番号:["相談番号","案件番号"],
    顧客名:["得意先名","ホール名"],
    商談名:["相談名","案件名"],
    工程:["ステータス"],
    工場:["工場名","搬入先工場"],
    搬入先工場:["工場","工場名"],
    買取管理番号:["買取番号","管理番号"],
    明細番号:["明細No","行番号"],
    台数:["数量","入庫台数"],
    入庫日:["入庫年月日","入庫日時"],
    商談日:["相談日","登録日"],
    活動日:["報告日","実施日"],
    活動内容:["内容","報告内容"]
  };
  function exampleExcel() {const link=el("a","架空データのExcelひな形");link.href="./demo-input.xlsx";link.download="demo-input.xlsx";return link;}
  function jsonSpacing(value) {
    if(Array.isArray(value)) return Math.max(0,value.length-1)+value.reduce((sum,item)=>sum+jsonSpacing(item),0);
    if(!value||typeof value!=="object") return 0;
    const entries=Object.values(value).filter(item=>item!==undefined);
    return Math.max(0,entries.length*2-1)+entries.reduce((sum,item)=>sum+jsonSpacing(item),0);
  }
  function migrationPanel() {
    const expanded=el("details",undefined,"box bb-panel bb-migration");
    const labels=container("bb-fields");
    const result=container("bb-stack");
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    const inputs={};
    for(const [kind,title] of genieeImport.types){
      const wrap=el("label",title);
      const file=input("file");file.accept=".xlsx";
      wrap.append(file);labels.append(wrap);inputs[kind]=file;
    }
    function review(batches) {
      const initial=data();
      const baseline=JSON.stringify(initial);
      const {draft,summary,issues,stats}=genieeImport.plan(initial,batches,importReceipts);
      const projected={...board,buyback:draft};
      const size=new TextEncoder().encode(JSON.stringify(projected)).byteLength+jsonSpacing(projected);
      const commit=button("確認した変更を適用",()=>{
        try {
          if(initial!==data()||JSON.stringify(data())!==baseline){
            review(batches);status.textContent="共有データが更新されました。新しい照合結果を確認してください。";return;
          }
          board.buyback=draft;
          if(batches.receipts?.length) inMonth=isoMonth(batches.receipts[0]["入庫日"]);
          if(batches.transport?.[0]?.dates["回収予定日"]?.day) transportMonth=isoMonth(batches.transport[0].dates["回収予定日"].day);
          save("移管の変更を適用しました。上部の共有データの同期状況をご確認ください。");
        }catch(error){status.textContent=error.message;}
      },"primary");
      commit.disabled=!summary.some(row=>row.added||row.updated)||size>11.9*1024*1024;
      const details=table(["データ","読込","追加","更新","対象外・登録済み"],summary.map(x=>[x.title,x.read,x.added,x.updated,x.skipped]));
      result.replaceChildren(details,
        el("p","入庫の照合対象 "+number.format(stats.units)+"台 ／ 親法人への紐づけ "+number.format(stats.customersLinked)+"件 ／ 商談未紐づけの運送依頼 "+number.format(stats.requestsUnlinked)+"件","sub"),
        el("p","保存予定の共有データは "+(size/1048576).toFixed(2)+" MiB。"+(commit.disabled&&size>11.9*1024*1024?" 共有データ上限に達するため、設定をご確認ください。":"")+" 確認事項 "+number.format(issues.length)+"件。","sub"),commit);
      if(issues.length) result.append(
        button("確認事項CSV",()=>boardCsv.download("移管の確認事項.csv",[["データ","Excel行","確認事項"],...issues.map(x=>[x.title,x.line,x.message])])),
        table(["データ","Excel行","確認事項（先頭30件）"],issues.slice(0,30).map(x=>[x.title,x.line,x.message])));
    }
    const preview=button("照合してプレビュー",async()=>{
      const queued=Object.entries(inputs).filter(([,node])=>node.files.length);
      status.textContent="";result.replaceChildren();
      if(!queued.length){status.textContent="取り込むExcelを選んでください。";return;}
      preview.disabled=true;
      try {
        const batches={};
        for(const [kind,input] of queued) batches[kind]=await genieeImport.read(input.files[0],kind);
        review(batches);
      }catch(error){status.textContent=error.message;}
      finally{preview.disabled=false;}
    },"primary");
    for(const file of Object.values(inputs)) file.onchange=()=>{result.replaceChildren();status.textContent="";};
    expanded.append(el("summary","GENIEEのExcelを移管"),
      el("p","出力したExcelを選びます。複数ファイルは法人・顧客、運送会社、入庫、運送依頼の順で照合します。","sub"),
      labels,container("bb-tools",preview),status,result);
    return expanded;
  }
  async function prepareWorkbook(file,kind) {
    excelSource=await workbookTools.open(file);
    excelType=kind;
    excelSheet=excelSource.workbook.SheetNames[0];
    excelHeader=1;
    excelMap={};
  }
  function workbookIntakePreview(section,workbook,d) {
    const {name,rows,ignored}=workbook;
    const preview=container("bb-stack");
    const units=rows.every(row=>row["台数"])?rows.reduce((sum,row)=>sum+Number(row["台数"]),0):null;
    const match=receiptCaseMatcher(d);
    const draft=rows.map(row=>({...row,"商談番号":row["商談番号"]||match(row["顧客コード"],row["備考１"])?.no||""}));
    preview.append(
      table(["Excel行",...receiptColumns],draft.slice(0,10).map(row=>[row.excelRow,...receiptColumns.map(key=>row[key])])),
      container("bb-tools",
        button("変換したCSVを出力",()=>boardCsv.download("入庫実績.csv",[receiptColumns,...draft.map(row=>receiptColumns.map(key=>row[key]))])),
        button("入庫の照合画面へ",()=>{
          receiptDraft=draft;receiptReviewPage=0;excelSource=null;excelMap={};changeTab("intake");
        },"primary")));
    section.append(box("基幹システムの入庫実績",
      el("p",name+"シートから "+number.format(rows.length)+"明細を抽出しました。合計 "+(units===null?"要確認":number.format(units)+"台")+"。先頭10行を表示しています。","sub"),
      el("p","数式だけの行は "+number.format(ignored)+"行を除外しました。工場区分は 1＝西・2＝東・3＝愛知 で表示します。","sub"),
      el("p","備考１は原文を保存し、顧客コードと商談番号が一致した場合に紐づけに使います。","sub"),
      preview,button("Excelの読込を取り消す",()=>{excelSource=null;excelMap={};renderBuyback();})));
    return section;
  }
  function excelImport(d) {
    const format=excelFormats[excelType];
    const kind=caption(select(Object.entries(excelFormats).map(([key,value])=>[key,value.title]),excelType),"取り込むデータ");
    kind.onchange=()=>{excelType=kind.value;excelMap={};renderBuyback();};
    const file=caption(input("file"),"アップロードするExcel");
    file.accept=".xlsx";
    const banner=el("p",undefined,"sub");banner.setAttribute("role","status");
    const load=button("Excelを読み込む",async()=>{
      load.disabled=true;
      try{
        await prepareWorkbook(file.files?.[0],excelType);renderBuyback();
      }catch(error){banner.textContent=error.message;load.disabled=false;}
    },"primary");
    const section=container("bb-stack",toolbar("Excel取込"),migrationPanel(),box("データの種類とファイル",container("bb-tools",kind,file,load,exampleExcel()),banner,
      el("p","Excelひな形は顧客・商談・入庫・活動のサンプルです。基幹システム出力のExcelを使う場合は、データの種類で「入庫実績」を選びます。","sub"),
      el("p","初期データは顧客 → 初期商談 → 入庫実績・活動履歴の順が基本です。列順や見出しが異なる場合は取込先と照合してください。","sub")));
    if(!excelSource) return section;
    if(excelType==="receipts"){
      try {
        const inbound=workbookTools.inbound(excelSource);
        if(inbound) return workbookIntakePreview(section,inbound,d);
      } catch(error) {
        banner.textContent=error.message;
        return section;
      }
    }
    const sheetList=caption(select(opts(excelSource.workbook.SheetNames),excelSheet),"Excelシート");
    const header=caption(input("number",excelHeader),"見出しの行番号");
    header.min=1;header.max=200;
    sheetList.onchange=()=>{excelSheet=sheetList.value;excelMap={};renderBuyback();};
    const sheetControls=box("対象シートと見出し行",container("bb-tools",sheetList,header,button("適用",()=>{
      const line=Number(header.value);if(Number.isInteger(line)&&line>=1&&line<=200){excelHeader=line;excelMap={};renderBuyback();}
    }),button("Excelの読込を取り消す",()=>{excelSource=null;excelMap={};renderBuyback();})));
    section.append(sheetControls);
    let info;
    try {info=workbookTools.sheet(excelSource,excelSheet,excelHeader);}
    catch(error){sheetControls.append(el("p",error.message,"sub"));return section;}
    const grid=container("bb-fields");const controls={};
    for (const field of format.headers) {
      const guesses=[field,...(excelAliases[field]??[])].map(normalized);
      const guessed=info.columns.findIndex(column=>guesses.includes(normalized(column.title)));
      const control=select([["","指定なし"],...info.columns.map((x,i)=>[String(i),x.label+" "+x.title])],excelMap[field]??(guessed<0?"":String(guessed)));
      controls[field]=control;
      const label=el("label",field+(format.required.includes(field)?"（必須）":""));label.append(control);grid.append(label);
    }
    const mapped=box("Excel列の対応付け",grid);
    const preview=container("bb-stack");
    const build=()=>{
      const missing=format.required.filter(field=>controls[field].value==="");
      preview.replaceChildren();
      if(missing.length){preview.append(el("p","対応する列を選択してください。"+missing.join("、"),"sub"));return;}
      const values=info.data.map(row=>format.headers.map(field=>{
        const value=controls[field].value;
        const role=field.endsWith("日")?"date":["台数","単価","上乗せ単価","金額差",...receiptMoney.map(([label])=>label)].includes(field)?"number":/コード|番号/.test(field)?"code":"text";
        return value===""?"":workbookTools.value(excelSource,row,Number(value),role);
      }));
      const csv=[format.headers,...values].map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(",")).join("\r\n");
      const status=el("p",undefined,"sub");status.setAttribute("role","status");
      const commit=button(excelType==="receipts"?"入庫の照合画面へ":"確認したデータを取り込む",()=>{
        try {
          if(excelType==="receipts"){
            receiptDraft=records(csv,receiptColumns,format.required).map((row,index)=>({...row,excelRow:info.data[index].line}));receiptReviewPage=0;
            excelSource=null;excelMap={};changeTab("intake");return;
          }
          const count=format.apply(data(),csv);
          excelSource=null;excelMap={};save(format.title+"を "+count+"件取り込みました。");
        } catch(error){status.textContent=error.message;}
      },"primary");
      preview.append(el("p",values.length+"行を変換しました。先頭10行を表示しています。","sub"),
        table(format.headers,values.slice(0,10)),
        container("bb-tools",button("変換したCSVを出力",()=>boardCsv.download(format.title+".csv",[format.headers,...values])),commit),status);
    };
    for(const [field,control] of Object.entries(controls)) control.onchange=()=>{excelMap[field]=control.value;build();};
    build();section.append(mapped,box("変換プレビュー",preview));return section;
  }
  let searchKind="cases";
  const searchSettings=new Map();
  const searchColumnWidth=label=>{
    if(label==="詳細"||label.endsWith("台数")) return 5;
    if(/名$|顧客$|親法人$|住所|所在地|取先|搬入先$|メモ|備考|事項|内容/.test(label)) return 14;
    if(/日$|番号$|コード$|金額$|運賃$/.test(label)) return 8;
    return 10;
  };
  function searchRecords(d) {
    const kinds=[
      ["cases","商談"],["receipts","入庫明細"],["corporations","法人マスター"],["customers","顧客マスター"],
      ["carriers","運送会社"],["transport","運送会社依頼"],["activities","活動履歴"]
    ];
    const caseById=new Map(d.cases.map(row=>[row.id,row]));
    const customerById=new Map(d.customers.map(row=>[row.id,row]));
    const corporationById=new Map(d.corporations.map(row=>[row.id,row]));
    const nameFor=id=>customerById.get(id)?.name;
    const current=kinds.find(([key])=>key===searchKind);
    const open=record=>({
      cases:()=>openCase(d,record),receipts:()=>viewReceipt(d,record),
      corporations:()=>editCorporation(d,record),customers:()=>openCustomer(d,record),carriers:()=>editCarrier(d,record),
      transport:()=>openTransport(d,record),activities:()=>editActivity(d,record)
    })[current[0]];
    const columns={
      cases:()=>[
        ["商談番号",row=>row.no],["商談名",row=>row.title],["顧客",row=>nameFor(row.customer)],["商談状況",row=>stageLabel(d,row.phase)],
        ["担当営業",row=>profiles().find(item=>item.id===row.ownerId)?.label||row.holder],["搬入先工場",row=>row.factory],["商談日",row=>row.created],
        ["顧客コード",row=>customerById.get(row.customer)?.code],
        ["見積提出期限日",row=>row.quoteDue],["見積提出日",row=>row.quoted],["フォロー対象日",row=>row.nextCheck||followupDate(row,d)],
        ["顧客の注意事項",row=>customerById.get(row.customer)?.memo],
        ["支払方法",row=>customerPayment(customerById.get(row.customer),"payment")],
        ["お支払いタイミング",row=>customerPayment(customerById.get(row.customer),"paymentTiming")],
        ["単価適用月",row=>row.priceMonth],["予定台数",estimateUnits],["見積合計",estimateAmount],
        ...optionalFields.cases.filter(([name])=>!["ownerId","factory","quoted","quoteDue","nextCheck"].includes(name))
          .map(([name,label])=>[label,row=>row[name]]),
        ["その他上乗せ",row=>row.estimate?.other],
        ["形態別上乗せ単価",row=>(row.estimate?.surcharge?.rows??[]).flatMap(item=>[item.label,...Object.values(item.values??{})]).join(" ")],
        ...types.map(type=>[type+"台数",row=>estimateQuantity(row,type)])
      ],
      receipts:()=>[
        ["入庫日",row=>row.date],["商談番号",row=>caseById.get(row.caseId)?.no],["顧客",row=>nameFor(caseById.get(row.caseId)?.customer)],
        ["買取管理番号",row=>row.slip],["明細番号",row=>row.line],["工場",row=>row.factory],["機種名",row=>row.item],["機種コード",row=>row.machineCode],
        ["台数",row=>row.units],["買取金額",row=>row.purchaseAmount],...types.slice(0,3).map(type=>[type+"台数",row=>row.formUnits?.[type]])
      ],
      corporations:()=>[["法人コード",row=>row.code],["法人名",row=>row.name],["法人種別",row=>row.category]],
      customers:()=>[
        ["顧客コード",row=>row.code],["顧客名",row=>row.name],["親法人",row=>corporationById.get(row.corporationId)?.name],
        ["電話番号",row=>row.phone],["担当",row=>row.holder||assignee(row.ownerId)],["所在地",row=>row.address],
        ["既定の搬入先工場",row=>row.factory],...Object.entries(purchasePolicies).map(([id,[label]])=>[label,row=>purchasePolicy(row,id)])
      ],
      carriers:()=>[["運送会社コード",row=>row.code],["運送会社名",row=>row.name],["電話番号",row=>row.phone],["FAX",row=>row.fax],["担当者",row=>row.contact]],
      transport:()=>[
        ["依頼番号",row=>row.requestNo],["商談番号",row=>caseById.get(row.caseId)?.no||row.dealNo],["商談名",row=>caseById.get(row.caseId)?.title||row.dealTitle],
        ["運送会社",row=>row.carrier],["引取予定日",row=>row.pickup],["入庫日",row=>row.inboundDate],["運賃",row=>row.fee],
        ["引取先",row=>row.address],["搬入先",row=>row.destination],["商談の紐づけ",row=>row.caseId?"紐づけ済み":"未紐づけ"]
      ],
      activities:()=>[
        ["活動日",row=>row.date],["商談番号",row=>caseById.get(row.caseId)?.no],["顧客",row=>nameFor(row.customer)],
        ["種別",row=>row.type],["内容",row=>row.note],["次回予定日",row=>row.nextDate]
      ]
    }[current[0]]();
    const records=d[current[0]];
    const sourceHeaders=new Set(records.flatMap(row=>Object.keys(row.source??{})));
    const all=new Map(columns);
    for(const field of extraFields(d,current[0])) all.set("追加："+field.label,row=>fieldValueLabel(d,field,row.additional?.[field.id]));
    for(const label of sourceHeaders){
      const title="元Excel："+serialLabel(label);
      const previous=all.get(title);
      all.set(title,row=>row.source?.[label]??previous?.(row));
    }
    const labels=opts([...all.keys()]);
    const conditions=new Map(all);
    if(current[0]==="cases") conditions.set("機種名・機種別単価（検索用）",estimateSearch);
    const searchKey=activeUser()+":"+current[0];
    const state=searchSettings.get(searchKey)??{visible:columns.slice(0,7).map(([label])=>label),query:"",sort:"",desc:false,group:"",page:0,from:"",until:""};
    state.conditions??=[];
    state.conditions=state.conditions.filter(row=>conditions.has(row.label));
    state.visible=state.visible.filter(label=>all.has(label));
    if(!state.visible.length) state.visible=[columns[0][0]];
    searchSettings.set(searchKey,state);
    const dataset=caption(select(kinds,searchKind),"検索対象");
    dataset.onchange=()=>{searchKind=dataset.value;renderBuyback();};
    const query=caption(input("search",state.query),"キーワード");query.placeholder="キーワード（スペース区切り）";
    const sort=caption(select([["","順序を指定"],...labels],state.sort),"並べ替えの項目");
    const direction=caption(select([["asc","昇順"],["desc","降順"]],state.desc?"desc":"asc"),"並べ替えの方向");
    const group=caption(select([["","集計項目を選択"],...labels],state.group),"集計項目");
    const dateLabel={cases:"商談日",receipts:"入庫日",transport:"引取予定日",activities:"活動日"}[current[0]];
    const dateFrom=input("date",state.from),dateUntil=input("date",state.until);
    const recent=caption(input("number",state.recent??""),"直近の月数");
    recent.min="1";recent.max="120";recent.placeholder="直近の月数";
    const reportPref="saved-reports:"+current[0];
    const savedReports=readPreference(reportPref,[]);
    const reportSelect=caption(select([["","保存したレポートを選択"],...savedReports.map(row=>[row.id,row.label])],
      state.reportId??""),"保存したレポート");
    const reportLabel=caption(input("text",savedReports.find(row=>row.id===state.reportId)?.label??""),"レポート名");
    reportLabel.placeholder="レポート名";reportLabel.maxLength=100;
    const reportFeedback=el("p",undefined,"sub");reportFeedback.setAttribute("role","status");
    function saveReport(newCopy){
      const label=text(reportLabel.value);
      if(!label){reportFeedback.textContent="レポート名を入力してください。";reportLabel.focus();return;}
      const id=newCopy?uid():state.reportId??uid();
      if(savedReports.some(row=>row.id!==id&&normalized(row.label)===normalized(label))){
        reportFeedback.textContent="同じ名前のレポートがあります。別の名前を入力してください。";return;
      }
      const filters=structuredClone(state);
      delete filters.reportId;
      filters.page=0;
      const next=[...savedReports.filter(row=>row.id!==id),{id,label,filters}];
      if(!writePreference(reportPref,next)){reportFeedback.textContent="レポートを保存できませんでした。";return;}
      state.reportId=id;renderBuyback();
    }
    reportSelect.onchange=()=>{
      const row=savedReports.find(item=>item.id===reportSelect.value);
      if(!row){delete state.reportId;reportLabel.value="";return;}
      searchSettings.set(searchKey,{...structuredClone(row.filters),reportId:row.id});
      renderBuyback();
    };
    const dateFilter=control=>{
      const label=el("label",control===dateFrom?dateLabel+"の開始日":dateLabel+"の終了日","bb-label");
      label.append(control);return label;
    };
    const result=container("bb-stack");
    const analysis=container("bb-stack");
    const fieldsPanel=el("details",undefined,"box bb-panel bb-inline-details");
    const columnList=container("bb-stack");
    const andList=container("bb-stack");
    function renderConditions(){
      const panel=container("bb-stack");
      for(const filter of state.conditions){
        const field=caption(select(opts([...conditions.keys()]),filter.label),"条件の項目");
        const operator=caption(select([["contains","を含む"],["equals","と一致"],["from","以上"],["until","以下"],["blank","が空欄"]],filter.operator),"条件の比較方法");
        const phrase=caption(input("text",filter.phrase),"条件の値");
        phrase.placeholder="条件値";
        phrase.disabled=operator.value==="blank";
        field.onchange=()=>{filter.label=field.value;updateResults();};
        operator.onchange=()=>{filter.operator=operator.value;phrase.disabled=operator.value==="blank";updateResults();};
        phrase.oninput=()=>{filter.phrase=phrase.value;updateResults();};
        const remove=button("削除",()=>{state.conditions=state.conditions.filter(row=>row!==filter);renderConditions();updateResults();});
        panel.append(container("bb-condition",field,operator,phrase,remove));
      }
      andList.replaceChildren(el("p","複数の条件を追加すると、すべてに一致するデータを表示します。","sub"),panel,
        container("bb-tools",button("＋ 条件を追加",()=>{
          state.conditions.push({label:conditions.keys().next().value,operator:"contains",phrase:""});renderConditions();
          andList.querySelector(".bb-condition:last-child select")?.focus();
        }),...(state.conditions.length?[button("条件をクリア",()=>{state.conditions=[];renderConditions();updateResults();})]:[])));
    }
    let shown=[];
    const value=(row,label)=>all.get(label)?.(row)??"";
    const collator=new Intl.Collator("ja",{numeric:true,sensitivity:"base"});
    function updateResults(page=0) {
      const words=normalized(query.value).split(/\s+/).filter(Boolean);
      const getters=[...all.values()];
      if(current[0]==="cases") getters.push(estimateSearch);
      const months=Number(recent.value);
      const rolling=Number.isInteger(months)&&months>=1&&months<=120;
      const start=rolling?monthsAgo(today(),months):dateFrom.value;
      const end=rolling?today():dateUntil.value;
      shown=records.filter(row=>{
        const date=value(row,dateLabel);
        if(dateLabel&&((start&&date<start)||(end&&(!date||date>end)))) return false;
        if(!words.every(word=>getters.some(get=>normalized(get(row)).includes(word)))) return false;
        return state.conditions.every(filter=>{
          const actual=normalized(conditions.get(filter.label)?.(row));
          const expected=normalized(filter.phrase);
          if(filter.operator==="blank") return !actual;
          if(!expected) return true;
          if(filter.operator==="equals") return actual===expected;
          if(filter.operator==="from"||filter.operator==="until"){
            if(!actual) return false;
            const numeric=/^-?\d+(?:\.\d+)?$/;
            const cmp=numeric.test(actual)&&numeric.test(expected)?Number(actual)-Number(expected):collator.compare(actual,expected);
            return filter.operator==="from"?cmp>=0:cmp<=0;
          }
          return actual.includes(expected);
        });
      });
      if(sort.value) shown.sort((a,b)=>(direction.value==="desc"?-1:1)*collator.compare(text(value(a,sort.value)),text(value(b,sort.value))));
      const visible=paged(shown,page,updateResults,"データ一覧");
      state.page=visible.index;
      const totalLabel={cases:"予定台数",receipts:"台数",transport:"運賃"}[current[0]];
      const grouped=new Map();
      for(const row of shown){
        const key=group.value?text(value(row,group.value))||"未入力":"";
        const entry=grouped.get(key)??{count:0,total:0};
        entry.count++;
        if(totalLabel) entry.total+=Number(value(row,totalLabel))||0;
        grouped.set(key,entry);
      }
      if(group.value){
        const totals=[...grouped.entries()].sort((a,b)=>b[1].count-a[1].count);
        analysis.replaceChildren(el("p",number.format(totals.length)+"区分。件数上位15区分を表示します。","sub"),
          table([group.value,"件数",...(totalLabel?[totalLabel]:[])],totals.slice(0,15).map(([label,item])=>[
            label,number.format(item.count),...(totalLabel?[number.format(item.total)]:[])
          ])));
      }else{
        analysis.replaceChildren(el("p","検索結果 "+number.format(shown.length)+"件"+(totalLabel?" ／ "+totalLabel+"合計 "+number.format(grouped.get("")?.total??0):""),"sub"));
      }
      const headers=[...state.visible,"詳細"];
      result.replaceChildren(visible.top,table(headers,visible.rows.map(row=>[
        ...state.visible.map(label=>value(row,label)),button("開く",open(row),"link")
      ]),undefined,headers.map(searchColumnWidth)),...visible.bottom);
    }
    function showColumns(){
      const add=caption(select([["","追加する項目"],...labels.filter(([name])=>!state.visible.includes(name))],""),"追加する項目");
      add.onchange=()=>{if(add.value){state.visible.push(add.value);showColumns();updateResults(state.page);}};
      const order=el("ol",undefined,"bb-column-order");
      state.visible.forEach((label,index)=>{
        const move=offset=>{
          [state.visible[index],state.visible[index+offset]]=[state.visible[index+offset],state.visible[index]];
          showColumns();updateResults(state.page);
        };
        const item=el("li");
        const up=caption(button("↑",()=>move(-1)),label+"を左に移動");
        const down=caption(button("↓",()=>move(1)),label+"を右に移動");
        const remove=caption(button("除外",()=>{state.visible.splice(index,1);showColumns();updateResults(state.page);}),label+"を除外");
        up.disabled=index===0;down.disabled=index===state.visible.length-1;remove.disabled=state.visible.length===1;
        item.append(container("bb-tools",up,down,el("span",label),remove));order.append(item);
      });
      columnList.replaceChildren(el("p","上から順に表示・出力します。","sub"),order,add);
    }
    query.oninput=()=>{state.query=query.value;updateResults();};
    sort.onchange=()=>{state.sort=sort.value;updateResults();};
    direction.onchange=()=>{state.desc=direction.value==="desc";updateResults();};
    group.onchange=()=>{state.group=group.value;updateResults();};
    dateFrom.onchange=()=>{state.from=dateFrom.value;state.recent=recent.value="";updateResults();};
    dateUntil.onchange=()=>{state.until=dateUntil.value;state.recent=recent.value="";updateResults();};
    recent.oninput=()=>{state.recent=recent.value;updateResults();};
    fieldsPanel.append(el("summary","表示・出力項目と順番"),columnList);
    showColumns();renderConditions();updateResults(state.page);
    return container("bb-stack",toolbar("データ検索",dataset,button("選んだ項目をCSV出力",()=>{
      boardCsv.download(current[1]+"-検索結果.csv",[state.visible,...shown.map(row=>state.visible.map(label=>value(row,label)))]);
    },"primary")),
    box("保存したレポート",container("bb-tools",reportSelect,reportLabel,button("レポートを保存",()=>saveReport(false)),
      ...(state.reportId?[button("別名で保存",()=>saveReport(true))]:[])),reportFeedback),
    box("絞り込み・並べ替え",container("bb-tools",query,sort,direction,...(dateLabel?[dateFilter(dateFrom),dateFilter(dateUntil),recent]:[]))),
    box("項目別条件（AND検索）",andList),fieldsPanel,
    box("検索結果の集計",group,analysis),box("データ一覧",result));
  }
  const tabs={pipeline,finished:d=>pipeline(d,true),list:dealList,corporations:corporationMaster,customers:customerMaster,prices:priceMaster,intake,transport,reports,search:searchRecords,carriers,settings,notices,work,competition,excel:excelImport,archive:recycleBin};
  const controls=$("buyback-tabs").querySelectorAll("[data-buyback]");
  function renderBuyback() {
    const current=data();
    if(caseDraft&&(caseDraft.state!==board||caseDraft.user!==activeUser())) caseDraft=null;
    $("buyback-view").classList.toggle("bb-case-active",!!caseDraft);
    if(caseDraft){
      const content=$("buyback-content");
      if(content.firstElementChild!==caseDraft.form) content.replaceChildren(caseDraft.form);
      return;
    }
    if (customerFilter&&!customer(current,customerFilter)) customerFilter="";
    $("buyback-tabs").hidden=role==="factory";
    for (const control of controls) control.setAttribute("aria-pressed",String(control.dataset.buyback===tab || (control.dataset.buyback==="transport"&&tab==="carriers")));
    $("buyback-content").replaceChildren(...(role==="factory"?[factoryDesk(current)]:[draftNotice(current),tabs[tab](current)]));
  }
  for (const control of controls) control.onclick=()=>changeTab(control.dataset.buyback);
  $("buyback-role").onchange=event=>{role=event.target.value;$("buyback-notice").textContent="";renderBuyback();};
  buybackRefresh=renderBuyback;
  missionRefresh=renderMission;
})();

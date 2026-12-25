"use strict";
const workbookTools = (() => {
  let loading;
  const scriptUrl=new URL("./xlsx.full.min.js",document.currentScript.src).href;
  function library() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    loading??=new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src=scriptUrl;
      script.onload=()=>window.XLSX?resolve(window.XLSX):reject(new Error("Excelライブラリを読み込めません。"));
      script.onerror=()=>reject(new Error("Excelライブラリを読み込めません。"));
      document.head.append(script);
    }).catch(error=>{loading=null;throw error;});
    return loading;
  }
  async function open(file, keepFormulas=false) {
    if (!file || !/\.xlsx$/i.test(file.name) || file.size>8*1024*1024) throw new Error("8 MB以下の .xlsx ファイルを選択してください。");
    const xlsx=await library();
    const workbook=xlsx.read(await file.arrayBuffer(),{type:"array",sheetRows:5201,cellFormula:keepFormulas,sheetStubs:keepFormulas,cellHTML:false});
    if(!workbook.SheetNames.length) throw new Error("シートがありません。");
    return {xlsx,workbook};
  }
  function sheet(source,name,headerLine,includeColumn=()=>true) {
    const {xlsx,workbook}=source;
    const page=workbook.Sheets[name];
    if(!page?.["!ref"]) throw new Error("シートにデータがありません。");
    const range=xlsx.utils.decode_range(page["!ref"]);
    const headerIndex=headerLine-1;
    if(headerIndex>range.e.r) throw new Error("見出し行がシートの範囲外です。");
    const lastColumn=Math.min(range.e.c,127);
    const columns=Array.from({length:lastColumn+1},(_,index)=>{
      const label=xlsx.utils.encode_col(index);
      const cell=page[label+headerLine];
      return {label,title:String(cell?.w??cell?.v??"").trim(),index};
    }).filter(column=>column.title);
    if(!columns.length) throw new Error("指定の行に列見出しがありません。");
    const inputColumns=columns.flatMap((column,index)=>includeColumn(column.title)?[index]:[]);
    const data=[];
    const filled=cell=>cell?.v!=null&&String(cell.v).trim();
    let ignored=0;
    for(let r=headerIndex+1;r<=range.e.r;r++) {
      const cells=columns.map(column=>page[column.label+(r+1)]);
      if(inputColumns.some(index=>filled(cells[index]))) data.push({line:r+1,cells});
      else if(cells.some(filled)) ignored++;
    }
    if(!data.length||data.length>5000||page["!fullref"]&&xlsx.utils.decode_range(page["!fullref"]).e.r>range.e.r) throw new Error("データは1〜5,000行ずつ取り込んでください。");
    return {columns,data,ignored};
  }
  function value(source,row,column,kind) {
    const cell=row.cells[column];
    if(cell?.v==null) return "";
    const plain=String(cell.v).trim();
    if(kind==="date"){
      const compact=plain.normalize("NFKC").match(/^(\d{4})(\d{2})(\d{2})$/);
      if(compact) return compact.slice(1).join("-");
      if(typeof cell.v==="number"){
        const date=source.xlsx.SSF.parse_date_code(cell.v,{date1904:!!source.workbook.Workbook?.WBProps?.date1904});
        if(date) return [date.y,String(date.m).padStart(2,"0"),String(date.d).padStart(2,"0")].join("-");
      }
      const date=plain.match(/^(\d{4})[年.\/-](\d{1,2})[月.\/-](\d{1,2})日?$/);
      if(date) return [date[1],date[2].padStart(2,"0"),date[3].padStart(2,"0")].join("-");
    }
    if(kind==="number") return plain.replaceAll(",","");
    if(kind==="time"&&typeof cell.v==="number"){
      const date=source.xlsx.SSF.parse_date_code(cell.v);
      if(date) return [date.H,date.M].map(value=>String(value).padStart(2,"0")).join(":");
    }
    if(kind==="code") return String(cell.w??cell.v).trim();
    return plain;
  }
  function inbound(source) {
    const heading=title=>title.normalize("NFKC").trim();
    const factoryColumn="【入庫】回収センター区分";
    const quantities=["引取＿本体","引取＿盤","引取_枠"];
    const required=["顧客コード","買取管理番号","行番号","入庫日","機種名_漢字",factoryColumn,...quantities];
    const signatures=[factoryColumn,"機種名_漢字",...quantities].map(heading);
    const candidates=source.workbook.SheetNames.filter(name=>{
      const input=source.workbook.Sheets[name];
      const titles=new Set(Object.keys(input??{}).filter(key=>/^[A-Z]+1$/.test(key))
        .map(key=>heading(String(input[key].v??""))));
      return signatures.filter(title=>titles.has(title)).length>=2;
    });
    if(!candidates.length) return null;
    const named=candidates.filter(title=>heading(title)==="元データ");
    const eligible=named.length?named:candidates;
    if(eligible.length!==1) throw new Error("入庫データのシートが複数あります。取り込むシートだけを含むExcelを選んでください。");
    const [name]=eligible;
    const inputs=new Set([...required,"社名","受付日","相談番号","商談番号","備考１","機種_買取単価","引取＿買取金額合計",
      "【入庫】機種コード","機種メーカー名"].map(heading));
    const info=sheet(source,name,1,title=>inputs.has(heading(title)));
    const columns=new Map();
    for(const [index,{title}] of info.columns.entries()){
      const key=heading(title);
      if(!inputs.has(key)) continue;
      if(columns.has(key)) throw new Error("入庫データの列見出し「"+title+"」が重複しています。");
      columns.set(key,index);
    }
    const missing=required.filter(title=>!columns.has(heading(title)));
    if(missing.length) throw new Error("入庫データの見出しを確認してください。"+missing.join("、"));

    const factoryNames=new Map([["1","西"],["2","東"],["3","愛知"],["西","西"],["東","東"],["愛知","愛知"]]);
    const hasRate=columns.has(heading("機種_買取単価"));
    const rows=[];
    for(const row of info.data){
      const read=(title,kind="text")=>value(source,row,columns.get(heading(title)),kind);
      const numberText=title=>read(title,"number").normalize("NFKC");
      const parts=quantities.map(title=>numberText(title)||"0");
      const units=parts.every(part=>/^\d+$/.test(part))?parts.reduce((sum,part)=>sum+Number(part),0):NaN;
      const unitRate=numberText("機種_買取単価");
      const buyback=numberText("引取＿買取金額合計");
      const system=hasRate&&/^-?\d+$/.test(unitRate||"0")?Number(unitRate||"0")*units:NaN;
      const surcharge=/^-?\d+$/.test(buyback)?Number(buyback)-system:NaN;
      const code=read(factoryColumn,"code").normalize("NFKC");
      rows.push({
        excelRow:row.line, "顧客コード":read("顧客コード","code"),
        sourceCustomerName:read("社名"),
        machineCode:read("【入庫】機種コード","code"),maker:read("機種メーカー名"),
        formUnits:Object.fromEntries(["本体","盤面","枠"].map((type,index)=>[type,/^\d+$/.test(parts[index])?Number(parts[index]):0])),
        "商談番号":read("商談番号","code")||read("相談番号","code"),
        "買取管理番号":read("買取管理番号","code"), "明細番号":read("行番号","code"),
        "入庫日":read("入庫日","date"), "工場":factoryNames.get(code)??"", "機種名":read("機種名_漢字"),
        "台数":Number.isSafeInteger(units)?String(units):"",
        "受付日":read("受付日","date"), "備考１":read("備考１","code"),
        "システム金額":Number.isSafeInteger(system)?String(system):hasRate?"要確認":"",
        "上乗せ額":Number.isSafeInteger(surcharge)?String(surcharge):"",
        "買取金額":buyback
      });
    }
    return {name,rows,ignored:info.ignored};
  }
  const emptyInbound=row=>row["台数"]==="0"&&Number(row["買取金額"]??"")===0;
  return {open,sheet,value,inbound,emptyInbound};
})();

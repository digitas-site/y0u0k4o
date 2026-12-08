"use strict";
const workbookTools = (() => {
  let loading;
  const scriptUrl=new URL("./vendor/xlsx.full.min.js",document.currentScript.src).href;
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
  async function open(file) {
    if (!file || !/\.xlsx$/i.test(file.name) || file.size>8*1024*1024) throw new Error("8 MB以下の .xlsx ファイルを選択してください。");
    const xlsx=await library();
    const workbook=xlsx.read(await file.arrayBuffer(),{type:"array",sheetRows:5201,cellFormula:false,cellHTML:false});
    if(!workbook.SheetNames.length) throw new Error("シートがありません。");
    return {xlsx,workbook};
  }
  function sheet(source,name,headerLine) {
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
    const data=[];
    for(let r=headerIndex+1;r<=range.e.r;r++) {
      const cells=columns.map(column=>page[column.label+(r+1)]);
      if (cells.some(cell=>cell?.v!=null&&String(cell.v).trim())) data.push({line:r+1,cells});
    }
    if(!data.length||data.length>5000||page["!fullref"]&&xlsx.utils.decode_range(page["!fullref"]).e.r>range.e.r) throw new Error("データは1〜5,000行ずつ取り込んでください。");
    return {columns,data};
  }
  function value(source,row,column,kind) {
    const cell=row.cells[column];
    if(cell?.v==null) return "";
    const plain=String(cell.v).trim();
    if(kind==="date"){
      if(typeof cell.v==="number"){
        const date=source.xlsx.SSF.parse_date_code(cell.v,{date1904:!!source.workbook.Workbook?.WBProps?.date1904});
        if(date) return [date.y,String(date.m).padStart(2,"0"),String(date.d).padStart(2,"0")].join("-");
      }
      const date=plain.match(/^(\d{4})[年.\/-](\d{1,2})[月.\/-](\d{1,2})日?$/);
      if(date) return [date[1],date[2].padStart(2,"0"),date[3].padStart(2,"0")].join("-");
    }
    if(kind==="number") return plain.replaceAll(",","");
    if(kind==="code") return String(cell.w??cell.v).trim();
    return plain;
  }
  return {open,sheet,value};
})();

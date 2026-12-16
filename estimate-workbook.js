"use strict";
const estimateWorkbook=(()=>{
  const clean=value=>String(value??"").normalize("NFKC").trim();
  const key=value=>clean(value).replace(/[\s_・（）()]/gu,"");
  function numeric(cell) {
    if(!cell||cell.t==="e"||cell.t==="z"||cell.v===null||cell.v===undefined||cell.v==="") return null;
    if(typeof cell.v==="number") return Number.isFinite(cell.v)?cell.v:null;
    const value=clean(cell.v).replace(/[,¥円台\s]/gu,"");
    return /^[+-]?\d+(?:\.\d+)?$/u.test(value)&&Number.isFinite(Number(value))?Number(value):null;
  }
  function numberAt(sheet,address,label,optional=false) {
    const cell=sheet[address];
    if(optional&&!cell?.f&&(!cell||cell.v==null||cell.v==="")) return null;
    const value=numeric(cell);
    if(value===null) throw new Error(label+"を読み取れません（"+address+"）。Excelで再計算して保存した試算表を選んでください。");
    return value;
  }
  function machinePrices(book,preferred) {
    const nameLabels=new Set(["機種名","機種名漢字","機種名称","機種"]);
    const rateLabel=label=>/単価/u.test(label)&&!/(?:上乗せ|出庫|希望)/u.test(label);
    for(const name of [preferred,...book.workbook.SheetNames.filter(name=>name!==preferred)]){
      const sheet=book.workbook.Sheets[name];
      if(!sheet?.["!ref"]) continue;
      const {xlsx}=book;
      const bounds=xlsx.utils.decode_range(sheet["!ref"]);
      const width=Math.min(bounds.e.c+1,128);
      for(let row=bounds.s.r;row<=Math.min(bounds.e.r,bounds.s.r+79);row++){
        const columns=Array.from({length:width},(_,c)=>clean(sheet[xlsx.utils.encode_cell({r:row,c})]?.v));
        const model=columns.findIndex(label=>nameLabels.has(key(label)));
        const prices=columns.map((label,index)=>({label,index})).filter(entry=>rateLabel(entry.label));
        if(model<0||!prices.length) continue;
        const result=[];
        for(let r=row+1;r<=bounds.e.r;r++){
          const item=clean(sheet[xlsx.utils.encode_cell({r,c:model})]?.v);
          if(!item) continue;
          const rates=prices.flatMap(({label,index})=>{
            const value=numeric(sheet[xlsx.utils.encode_cell({r,c:index})]);
            return value===null?[]:[{label,amount:value}];
          });
          if(rates.length) result.push({item,rates});
        }
        if(result.length) return result;
      }
    }
    return [];
  }
  async function read(file) {
    const book=await workbookTools.open(file,true);
    const names=book.workbook.SheetNames;
    const hall=names.find(name=>["ホールリスト貼付け","ホールリスト貼り付け","ホールリスト貼付"].includes(key(name)));
    const balance=names.find(name=>key(name)==="収支");
    if(!hall||!balance) throw new Error("試算表に「ホールリスト貼付け」と「収支」のシートがあるか確認してください。");
    const sheet=book.workbook.Sheets[hall], income=book.workbook.Sheets[balance];
    const submitted=numberAt(income,"F3","収支シートの提出金額");
    const quantities=[];
    for(let line=6;line<=10;line++){
      const name=clean(income["B"+line]?.v);
      const units=numberAt(income,"C"+line,"収支シートの台数",true);
      if(!name&&units===null) continue;
      if(units!==null&&(!Number.isSafeInteger(units)||units<0)) throw new Error("収支シートの C"+line+" の台数は0以上の整数にしてください。");
      quantities.push({label:name||"B"+line,units});
    }
    if(!quantities.length||quantities.every(row=>row.units===null)) throw new Error("収支シート B6:C10 の形態名と台数を確認してください。");
    const columns=[..."GHIJKLM"];
    const surcharge={
      columns:columns.map(column=>clean(sheet[column+"1"]?.v)||column+"列"),
      rows:[2,3,4].map(row=>({
        label:clean(sheet["F"+row]?.v)||row+"行目",
        values:columns.map(column=>{
          const address=column+row, cell=sheet[address];
          if(cell?.f||cell?.t==="e") return numberAt(sheet,address,"ホールリスト貼付けの上乗せ単価");
          return numeric(cell)??clean(cell?.v);
        })
      }))
    };
    return {submitted,quantities,surcharge,models:machinePrices(book,hall),fileName:file.name};
  }
  return {read};
})();

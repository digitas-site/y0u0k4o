"use strict";
const genieeImport = (() => {
  const types = [
    ["corporations","法人マスター",["レコードID","法人名","法人コード"]],
    ["customers","顧客マスター",["レコードID","顧客名","顧客コード","法人コード"]],
    ["carriers","運送会社マスター",["レコードID","会社コード","会社名"]],
    ["receipts","入庫実績",["顧客コード","買取管理番号","行番号","機種名_漢字"]],
    ["transport","運送会社依頼",["レコードID","商談番号","運送会社依頼書番号","回収予定日"]]
  ];
  const key = value => String(value ?? "").normalize("NFKC").trim().toUpperCase();
  const label = value => key(value).replace(/[:：]+$/u, "");
  const clean = value => String(value ?? "").trim();
  const address = row => ["都道府県","市区郡","町名番地ビル名"].map(k=>row[k]??"").join("");
  const duplicateIndex = (items,get) => {
    const result = new Map();
    for (const row of items) {
      const id=key(get(row));
      if (id) result.set(id,result.has(id)?null:row);
    }
    return result;
  };
  const dates = new Set(["回収予定日","搬入日","入庫日","受付日","作成日時","更新日時"]);
  async function read(file,type) {
    const workbook=await workbookTools.open(file);
    if(type==="receipts"){
      const input=workbookTools.inbound(workbook);
      if(!input) throw new Error("入庫実績の「元データ」シートと見出しを確認してください。");
      return input.rows;
    }
    const headings=types.find(([id])=>id===type)[2];
    const names=workbook.workbook.SheetNames;
    for(const name of names){
      const info=workbookTools.sheet(workbook,name,1);
      const columns=info.columns.map(col=>label(col.title));
      if(!headings.every(head=>columns.includes(label(head)))) continue;
      if(new Set(columns).size!==columns.length) throw new Error("同じ列名が複数あるため、出力ファイルを確認してください。");
      return info.data.map(row=>{
        const source={};
        const dateValues={};
        for(const [index,name] of columns.entries()){
          const original=info.columns[index].title;
          const value=workbookTools.value(workbook,row,index,"code");
          if(!value) continue;
          source[original]=value;
          if(dates.has(original.normalize("NFKC").trim().replace(/:$/,""))) {
            dateValues[original.normalize("NFKC").trim().replace(/:$/,"")]={
              day:workbookTools.value(workbook,row,index,"date"), time:workbookTools.value(workbook,row,index,"time")
            };
          }
        }
        const cells=Object.fromEntries(Object.entries(source).map(([name,value])=>[name.normalize("NFKC").trim().replace(/:$/,""),value]));
        return {line:row.line,cells,source,dates:dateValues};
      });
    }
    throw new Error("このファイルは「"+types.find(([id])=>id===type)[1]+"」の出力形式と一致しません。");
  }
  function plan(original,batches,importReceipts) {
    const draft=structuredClone(original);
    draft.corporations ??= [];
    draft.machines ??= [];
    const summary=[];
    const issues=[];
    const stats={units:0,customersLinked:0,requestsUnlinked:0};
    for(const [type,title] of types){
      const batch=batches[type];
      if(!batch) continue;
      const counts={title,read:batch.length,added:0,updated:0,skipped:0};
      summary.push(counts);
      const warn=(row,message)=>issues.push({title,line:row.line??row.excelRow,message});
      const skip=(row,message)=>{counts.skipped++;warn(row,message);};

      if(type==="receipts"){
        const accounts=duplicateIndex(draft.customers,x=>x.code);
        const deals=duplicateIndex(draft.cases,x=>x.no);
        const candidates=[];
        for(const item of batch){
          if(item["台数"]==="0"&&Number(item["買取金額"])===0){
            skip(item,"台数と買取金額が0の明細");continue;
          }
          const account=accounts.get(key(item["顧客コード"]));
          if(!account){skip(item,"顧客コードが未登録または重複しています。");continue;}
          const old=deals.get(key(item["備考１"]));
          const mapped=old&&old.customer===account.id?old.no:"";
          candidates.push({...item,"商談番号":item["商談番号"]||mapped});
        }
        const rejected=new Set();
        for(const issue of importReceipts(draft,candidates,true)){
          rejected.add(issue.index);
          skip(candidates[issue.index],issue.message);
        }
        const accepted=candidates.filter((_,index)=>!rejected.has(index));
        if(accepted.length){
          const result=importReceipts(draft,accepted);
          counts.added=result.count;
          counts.updated=result.updated;
          counts.skipped+=result.skipped;
        }
        const machines=duplicateIndex(draft.machines,x=>x.code||x.name);
        for(const row of accepted){
          stats.units+=Number(row["台数"]);
          const id=key(row.machineCode||row["機種名"]);
          if(!id||machines.has(id)) continue;
          const machine={code:row.machineCode,name:row["機種名"],maker:row.maker};
          draft.machines.push(machine);machines.set(id,machine);
        }
        continue;
      }

      const collection=draft[type];
      const sourceIds=duplicateIndex(collection,x=>x.sourceId);
      const identity=type==="customers"?"顧客コード":type==="corporations"?"法人コード":type==="carriers"?"会社コード":"運送会社依頼書番号";
      const property=type==="transport"?"requestNo":"code";
      const getCode=row=>row.cells[identity];
      const currentCodes=duplicateIndex(collection,x=>x[property]);
      const archived=(draft.archivedRecords??[]).filter(entry=>entry.kind===type).map(entry=>entry.record);
      const archivedIds=new Set(archived.map(row=>key(row.sourceId)).filter(Boolean));
      const archivedCodes=new Set(archived.map(row=>key(row[property])).filter(Boolean));
      const countsByCode=new Map();
      for(const row of batch){
        const code=key(getCode(row));
        if(code) countsByCode.set(code,(countsByCode.get(code)??0)+1);
      }
      const corpCodes=duplicateIndex(draft.corporations,x=>x.code);
      const corpNames=duplicateIndex(draft.corporations,x=>x.name);
      const carriers=duplicateIndex(draft.carriers,x=>x.name);
      const deals=duplicateIndex(draft.cases,x=>x.no);

      for(const row of batch){
        const r=row.cells, sourceId=r["レコードID"], code=getCode(row)??"";
        const name=type==="corporations"?r["法人名"]:type==="customers"?r["顧客名"]:type==="carriers"?r["会社名"]:r["運送会社名"];
        if(!sourceId||!clean(name)){skip(row,"レコードIDまたは名称が空欄です。");continue;}
        const current=sourceIds.get(key(sourceId));
        if(!current&&(archivedIds.has(key(sourceId))||(code&&archivedCodes.has(key(code))))){
          skip(row,"「削除済み」の項目です。再登録する場合は先に復元してください。");continue;
        }
        const byCode=countsByCode.get(key(code))===1?currentCodes.get(key(code)):null;
        if(!current&&byCode&&(byCode.sourceId||key(byCode.name??byCode.carrier)!==key(name))){
          skip(row,"同じコードの既存レコードと一致しません。");continue;
        }
        if(code&&countsByCode.get(key(code))>1) warn(row,"同じコードが複数あります。レコードIDで個別に保持します。");
        if(!code) warn(row,"コードが空欄です。レコードIDで保持します。");
        const existing=current??byCode;
        const common={sourceId,source:row.source};
        let values;
        if(type==="corporations"){
          values={...common,code,name,category:r["区分"],invoice:r["適格請求書番号"],memo:r["注意事項"]??""};
        }else if(type==="customers"){
          const parent=corpCodes.get(key(r["法人コード"]))??corpNames.get(key(r["法人名"]));
          if(parent) stats.customersLinked++;
          else if(r["法人コード"]||r["法人名"]) warn(row,"法人が一意に照合できません。顧客マスターで確認してください。");
          values={...common,code,name,corporationId:parent?.id??existing?.corporationId??"",
            group:parent?.name??(r["法人名"]||existing?.group||""),contact:r["法人担当者"]??"",phone:r["電話番号"]??"",
            email:r["E-MAIL"]??r["e-mail"]??"",address:address(r),memo:r["備考"]??"",
            carrier:Object.entries(r).find(([k])=>k.startsWith("主な運送会社"))?.[1]??"",
            holder:r["営業担当"]??""};
        }else if(type==="carriers"){
          values={...common,code,name,contact:r["担当者名"]??"",email:r["e-mail"]??"",
            address:address(r),fax:r["FAX番号"]??"",phone:r["電話番号"]??""};
        }else{
          const matched=deals.get(key(r["商談番号"]));
          const provider=carriers.get(key(name));
          const pickup=row.dates["回収予定日"];
          if(!/^\d{4}-\d{2}-\d{2}$/.test(pickup?.day??"")){skip(row,"回収予定日を確認してください。");continue;}
          const caseId=matched?.id??existing?.caseId??"";
          if(!caseId){stats.requestsUnlinked++;warn(row,"既存の商談が見つかりません。依頼書番号と元の商談番号を保持します。");}
          if(!provider&&!existing?.carrierId) warn(row,"運送会社が一意に照合できません。会社名を保持します。");
          const fee=clean(r["チャータ-運賃税別"]).replace(/[¥￥,\s]/g,"");
          values={...common,requestNo:code,caseId,dealNo:r["商談番号"]??"",dealTitle:r["商談名"]??"",
            carrierId:provider?.id??existing?.carrierId??"",carrier:provider?.name??name,pickup:pickup.day,time:pickup.time,
            address:[r["回収場所名"],r["回収先住所"]].filter(Boolean).join(" "),
            destination:r["工場住所"]??"",load:r["内容"]??"",fee:/^\d+$/.test(fee)?Number(fee):0,
            inboundDate:row.dates["入庫日"]?.day??"",dropoff:row.dates["搬入日"]?.day??"",
            note:[r["備考"],r["回収先TEL担当"],r["車両重量・数"],r["その他支払"]].filter(Boolean).join("\n")};
        }
        if(existing){
          if(JSON.stringify(existing.source)===JSON.stringify(row.source)&&
            ["corporationId","caseId","carrierId"].every(k=>!(k in values)||values[k]===existing[k])){
            counts.skipped++;continue;
          }
          Object.assign(existing,values);counts.updated++;
        }else{
          const entry={id:crypto.randomUUID(),...values};
          collection.push(entry);sourceIds.set(key(sourceId),entry);counts.added++;
        }
      }
    }
    return {draft,summary,issues,stats};
  }
  return {types,read,plan};
})();

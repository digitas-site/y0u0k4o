"use strict";
const boardSync = (() => {
  const object = value => value!==null && typeof value==="object" && !Array.isArray(value);
  function equal(a,b) {
    if(a===b) return true;
    if(Array.isArray(a)&&Array.isArray(b)) return a.length===b.length&&a.every((value,i)=>equal(value,b[i]));
    if(!object(a)||!object(b)) return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));
  }
  const clean = value => JSON.parse(JSON.stringify(value));
  function identity(row,path) {
    if(!object(row)) return null;
    if(typeof row.id==="string"&&row.id) return row.id;
    if(path==="buyback.receipts"&&row.slip!=null&&row.line!=null) return JSON.stringify([row.slip,row.line]);
    if(path==="buyback.machines"&&row.code) return String(row.code);
    return null;
  }
  function index(rows,path) {
    if(!Array.isArray(rows)) return null;
    const entries=new Map();
    for(const row of rows) {
      const key=identity(row,path);
      if(key===null||entries.has(key)) return null;
      entries.set(key,row);
    }
    return entries;
  }
  function changes(base,next) {
    const operations=[];
    function visit(a,b,path) {
      if(equal(a,b)) return;
      const name=path.join(".");
      if(path.length<=1 && (object(a)||object(b)) &&
         (a===undefined||object(a)) && (b===undefined||object(b))) {
        for(const key of new Set([...Object.keys(a??{}),...Object.keys(b??{})])) visit(a?.[key],b?.[key],[...path,key]);
        return;
      }
      if(Array.isArray(a)||Array.isArray(b)) {
        const left=a===undefined?new Map():index(a,name),right=b===undefined?new Map():index(b,name);
        if(left&&right&&(left.size||right.size)) {
          for(const key of new Set([...left.keys(),...right.keys()])) {
            const before=left.get(key),after=right.get(key);
            if(!equal(before,after)) operations.push({path,key,before,after});
          }
          return;
        }
      }
      operations.push({path,before:a,after:b});
    }
    visit(base,next,[]);
    return operations;
  }
  const safe = key => !["__proto__","prototype","constructor"].includes(key);
  function assign(target,key,value) {
    if(value===undefined) delete target[key];
    else target[key]=structuredClone(value);
  }
  function conflict() {
    return Object.assign(new Error("同じデータが別の画面で更新されました。未送信の変更を控えてから最新版をご確認ください。"),{conflict:true});
  }
  function archiveDependents(board,kind,record){
    const {id}=record;
    const links={
      cases:[["receipts","入庫明細","caseId"],["transport","運送依頼","caseId"],["activities","活動履歴","caseId"]],
      customers:[["cases","商談","customer"],["activities","活動履歴","customer"],["cycles","顧客周期","customer"]],
      corporations:[["customers","顧客","corporationId"]],
      carriers:[["cases","商談","carrierId"],["customers","顧客","carrierId"],["transport","運送依頼","carrierId"]]
    };
    return (links[kind]??[]).filter(([list,,field])=>(board[list]??[]).some(row=>
      row[field]===id || (kind==="carriers"&&!row[field]&&row.carrier&&row.carrier===record.name)))
      .map(([,label])=>label);
  }
  function archiveMissingParents(board,kind,record){
    const archived=(list,value)=>(board.archivedRecords??[]).some(item=>item.kind===list&&item.record.id===value);
    const links={
      customers:[["corporations",record.corporationId,"法人"],["carriers",record.carrierId,"運送会社"]],
      cases:[["customers",record.customer,"顧客"],["carriers",record.carrierId,"運送会社"]],
      activities:[["customers",record.customer,"顧客"],["cases",record.caseId,"商談"]],
      transport:[["cases",record.caseId,"商談"],["carriers",record.carrierId,"運送会社"]],
      cycles:[["customers",record.customer,"顧客"]]
    };
    return (links[kind]??[]).filter(([list,id])=>id&&archived(list,id)).map(([, ,label])=>label);
  }
  function merge(latest,operations) {
    const state=structuredClone(latest);
    const lists=new Map(), addedDeals=[], guardedCustomers=[];
    for(const {path,key,before,after} of operations) {
      if(!path.length||path.length>2||!path.every(safe)) throw conflict();
      const parent=path.length===1?state:(state[path[0]]??={});
      if(!object(parent)) throw conflict();
      const field=path.at(-1),name=path.join(".");
      if(key!==undefined) {
        if(!Object.hasOwn(parent,field)) parent[field]=[];
        const rows=parent[field];
        if(!lists.has(name)) {
          const records=index(rows,name);
          if(!records) throw conflict();
          lists.set(name,{rows,records,adds:[],removed:new Set()});
        }
        const {records,adds,removed}=lists.get(name);
        const current=records.get(key);
        if(equal(current,after)) continue;
        if(name==="buyback.cases"&&before===undefined&&current?.author&&after?.author&&
          /^B-\d+$/.test(current.no)&&/^B-\d+$/.test(after.no)&&equal(current,{...after,no:current.no})) continue;
        if(!equal(current,before)) throw conflict();
        if(after===undefined) removed.add(key);
        else {
          records.set(key,structuredClone(after));
          if(before===undefined) {
            adds.push(key);
            if(name==="buyback.cases") addedDeals.push(key);
            if(name==="buyback.customers"&&!after.sourceId&&after.code) guardedCustomers.push(key);
          }
        }
        continue;
      }
      const current=parent[field];
      if(equal(current,after)) continue;
      if(name==="buyback.next"&&Number.isSafeInteger(current)&&Number.isSafeInteger(after)) {
        parent[field]=Math.max(current,after);
      } else {
        if(!equal(current,before)) throw conflict();
        assign(parent,field,after);
      }
    }
    for(const [name,list] of lists) {
      const {rows,records,adds,removed}=list;
      const existing=rows.filter(row=>!removed.has(identity(row,name))).map(row=>records.get(identity(row,name)));
      const incoming=adds.map(id=>records.get(id));
      rows.splice(0,rows.length,...(["items","buyback.cases","buyback.notices"].includes(name)?[...incoming,...existing]:[...existing,...incoming]));
    }
    const comparable=value=>String(value??"").normalize("NFKC").trim().toUpperCase();
    if(guardedCustomers.some(id=>{
      const customer=state.buyback.customers.find(row=>row.id===id);
      return state.buyback.customers.some(row=>row.id!==id&&comparable(row.code)===comparable(customer.code));
    })) throw conflict();
    if(addedDeals.length) {
      const {buyback}=state;
      const other=new Set(buyback.cases.filter(row=>!addedDeals.includes(row.id)).map(row=>comparable(row.no)));
      for(const id of addedDeals) {
        const row=buyback.cases.find(deal=>deal.id===id);
        if(other.has(comparable(row.no))) {
          const restoring=(latest.buyback?.archivedRecords??[]).some(entry=>entry.kind==="cases"&&entry.record.id===id);
          if(restoring||!row.author||row.sourceId||row.directKey||!/^B-\d+$/.test(row.no)) throw conflict();
          buyback.next=Math.max(1001,buyback.next||0);
          const occupied=new Set(buyback.cases.map(deal=>comparable(deal.no)));
          do {row.no="B-"+buyback.next++;} while(occupied.has(row.no));
        }
        other.add(comparable(row.no));
      }
    }
    if(state.buyback?.archivedRecords?.length&&state.buyback.archivedRecords.some(entry=>
      archiveDependents(state.buyback,entry.kind,entry.record).length||
      (state.buyback[entry.kind]??[]).some(row=>row.id===entry.record.id))) throw conflict();
    return state;
  }
  function purchaseChanges(base,next) {
    if(!Array.isArray(base.buyback?.cases)) return null;
    const ops=changes(base,next);
    const changed={changed_cases:[],changed_notices:[],next_number:null};
    for(const {path,key,after} of ops){
      if(path.length!==2||path[0]!=="buyback"||after===undefined) return null;
      if(path[1]==="next"&&key===undefined&&Number.isSafeInteger(after)&&after>0) changed.next_number=after;
      else if(["cases","notices"].includes(path[1])&&typeof key==="string"&&after?.id===key){
        changed["changed_"+path[1]].push(after);
      }else return null;
    }
    if(!changed.changed_cases.length||changed.changed_cases.length>40||changed.changed_notices.length>40) return null;
    if(new TextEncoder().encode(JSON.stringify(changed)).length>384*1024) return null;
    try{
      if(!equal(merge(base,ops),next)) return null;
    }catch{return null;}
    return changed;
  }
  function adopt(target,source,parent="") {
    for(const key of Object.keys(target)) {
      if(!Object.hasOwn(source,key)) delete target[key];
    }
    for(const [key,value] of Object.entries(source)) {
      if(!safe(key)) continue;
      const path=parent?parent+"."+key:key;
      const current=target[key];
      if(equal(current,value)) continue;
      if(object(current)&&object(value)) adopt(current,value,path);
      else if(Array.isArray(current)&&Array.isArray(value)) {
        const old=index(current,path),next=index(value,path);
        if(!old||!next) {assign(target,key,value);continue;}
        const items=value.map(row=>{
          const existing=old.get(identity(row,path));
          if(!existing) return structuredClone(row);
          adopt(existing,row,path);
          return existing;
        });
        current.splice(0,current.length,...items);
      } else assign(target,key,value);
    }
  }
  let database;
  async function journal(key,value) {
    database??=new Promise((resolve,reject)=>{
      const open=indexedDB.open("digitas-pilot-pending-changes",1);
      open.onupgradeneeded=()=>open.result.createObjectStore("drafts");
      open.onsuccess=()=>resolve(open.result);
      open.onerror=()=>reject(open.error);
      open.onblocked=()=>reject(new Error("一時保存領域を開けません。"));
    });
    const db=await database;
    return new Promise((resolve,reject)=>{
      const read=value===undefined;
      const tx=db.transaction("drafts",read?"readonly":"readwrite");
      const store=tx.objectStore("drafts");
      const req=read?store.get(key):value===null?store.delete(key):store.put(value,key);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
      tx.onerror=()=>reject(tx.error);
    });
  }
  return {equal,clean,changes,merge,purchaseChanges,adopt,journal,conflict,archiveDependents,archiveMissingParents};
})();

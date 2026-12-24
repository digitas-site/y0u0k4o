"use strict";
(() => {
  const config=window.demoTeamConfig;
  if(!config?.enabled) return;
  const supabase=window.teamSupabase;
  const params=new URLSearchParams(location.search);
  const shared=config.defaultTeam||params.get("team")==="1";
  const setup=!config.preview&&!supabase&&params.get("setup")==="1";
  const fragment=new URLSearchParams(location.hash.slice(1));
  const resetLink=fragment.get("reset");
  const recoveryToken=supabase&&fragment.get("type")==="recovery"&&fragment.get("access_token");
  const recoveryError=supabase&&fragment.has("error");
  if(resetLink||recoveryToken||recoveryError) history.replaceState(null,"",location.pathname+location.search);
  const tokenKey=config.preview?"buyback-preview-session-v1":
    supabase?"buyback-supabase-id:"+config.supabase.url:"buyback-team-session-v1";
  const idleDuration=2*60*60*1000;
  const idleKey=tokenKey+":idle";
  const preview=config.preview?new Promise((resolve,reject)=>{
    const script=el("script");
    script.src=new URL("./team-preview.js",document.currentScript.src).href;
    script.onload=()=>resolve(window.teamPreview);
    script.onerror=()=>reject(new Error("デモ認証を読み込めませんでした。"));
    document.head.append(script);
  }):null;
  const navLink=el("a",shared?"個人デモを開く":"チーム試用にログイン");
  navLink.className="bb-team-link";
  navLink.href=shared?"./":"?team=1";
  if (!config.defaultTeam) document.querySelector(".sidebar nav").append(navLink);
  if(!shared) return;
  if(supabase) {
    document.getElementById("storage-note").textContent="ボードと共有済みの添付原本は、登録メンバー全員が閲覧できます。";
  }

  const header=el("div",undefined,"bb-team-bar");
  const login=el("section",undefined,"box bb-panel bb-team-login");
  const nav=document.querySelector(".shell");
  const sidebar=nav.querySelector(".sidebar");
  sidebar.classList.add("bb-team-sidebar");
  const sidebarLogout=button("ログアウト",showLogout);
  sidebarLogout.className="bb-sidebar-logout";
  sidebar.append(sidebarLogout);
  const accountDialog=el("dialog");
  accountDialog.setAttribute("aria-labelledby","team-dialog-title");
  accountDialog.className="bb-team-dialog";
  document.body.append(accountDialog);
  const title=el("h1",document.title);
  const subtitle=el("p",config.preview?"デモIDでログインして操作を試せます。":"チームの顧客・商談を管理します。","bb-team-description");
  const loginBody=el("div",undefined,"bb-stack");
  const loginTitle=el("h2","ログイン");
  const authPanel=el("section",undefined,"box bb-panel bb-team-auth");
  authPanel.append(loginTitle,loginBody);
  login.append(title,subtitle,authPanel);
  const topbar=document.getElementById("board-header");
  if(topbar) {
    topbar.append(header);
    topbar.after(login);
  } else {
    document.querySelector("header").after(header,login);
  }
  const message=el("p",undefined,"sub");
  message.setAttribute("role","status");
  const stateNote=el("p",undefined,"sub");
  stateNote.setAttribute("role","status");
  const team={user:null,profiles:[],preview:!!preview,persist,waitForSave,downloadPending};
  if(supabase){
    team.uploadOriginal=(objectId,file,mimeType)=>withSession(id=>supabase.original("POST",objectId,id,file,mimeType));
    team.downloadOriginal=objectId=>withSession(id=>supabase.original("GET",objectId,id));
  }
  window.teamStore=team;
  let token="",version=0,confirmed=null,pending=null,writing=false,saveError=null,parked=null;
  let activity=null,idleTimer;
  let waiters=[],journalTail=Promise.resolve(),journalAvailable=true;
  const memoryDrafts=new Map();
  const draftTab=history.state?.pilotDraft??crypto.randomUUID();
  history.replaceState({...history.state,pilotDraft:draftTab},"");
  const draftKey=()=>tokenKey+":"+team.user?.id+":"+draftTab;
  const editorOpen=()=>Boolean(document.querySelector("dialog[open], .bb-migration[open], #buyback-view:not([hidden]) .bb-case-page"));
  const hasPending=()=>Boolean(pending||writing||parked);
  const base=config.apiBase?.replace(/\/$/,"")??"";
  try{
    token=sessionStorage.getItem(tokenKey)||"";
    const stored=JSON.parse(sessionStorage.getItem(idleKey));
    if(stored&&typeof stored.id==="string"&&Number.isFinite(stored.at)) activity=stored;
  }catch{}
  function button(label,action){
    const node=el("button",label);node.type="button";node.onclick=action;return node;
  }
  const activityKey=()=>activity?idleKey+":"+activity.id:"";
  const signedOut=()=>Object.assign(new Error("セッションが終了しました。ログインし直してください。"),{status:401});
  function lastActivity(){
    if(!activity) return 0;
    try{
      const shared=localStorage.getItem(activityKey());
      if(shared==="0") return 0;
      if(shared!==null&&Number.isFinite(Number(shared))) return Math.max(activity.at,Number(shared));
    }catch{}
    return activity.at;
  }
  function scheduleIdleCheck(){
    clearTimeout(idleTimer);
    const remaining=lastActivity()+idleDuration-Date.now();
    idleTimer=setTimeout(()=>{
      if(checkActivity()) scheduleIdleCheck();
    },Math.max(0,remaining));
  }
  function recordActivity(){
    activity.at=Date.now();
    try{sessionStorage.setItem(idleKey,JSON.stringify(activity));}catch{}
    try{localStorage.setItem(activityKey(),String(activity.at));}catch{}
    scheduleIdleCheck();
  }
  function checkActivity(){
    if(!token) return false;
    const last=lastActivity(),now=Date.now();
    if(last>0&&last<=now&&now-last<idleDuration) return true;
    if(last>0||!activity) void supabase?.expireSession?.(token);
    logoutView();
    message.textContent=last>0?"2時間操作がなかったため、ログアウトしました。もう一度ログインしてください。":
      "セッションが終了しました。もう一度ログインしてください。";
    if(!document.hidden){
      login.scrollIntoView({block:"start"});
      id.focus({preventScroll:true});
    }
    return false;
  }
  async function withSession(action){
    if(!checkActivity()) throw signedOut();
    const id=token;
    const result=await action(id);
    if(id!==token||!checkActivity()) throw signedOut();
    return result;
  }
  function request(path,method="GET",body) {
    const send=id=>sendRequest(path,method,body,id);
    return ["state","presence","logout"].includes(path)?withSession(send):send(token);
  }
  async function sendRequest(path,method,body,sessionId) {
    if (preview) return (await preview).request(path,method,body,sessionId);
    if (supabase) return supabase.request(path,method,body,sessionId);
    if(config.defaultTeam&&!config.sameOrigin&&!base) throw new Error("共有APIのURLを team-config.js に設定してください。");
    const response=await fetch(base+"/api/demo/"+path,{
      method,signal:AbortSignal.timeout(30000),credentials:base?"omit":"same-origin",
      headers:{...(sessionId?{Authorization:"Bearer "+sessionId}:{}),...(body?{"Content-Type":"application/json"}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    let result;
    try{result=await response.json();}catch{}
    if(!response.ok) throw Object.assign(new Error(result?.error??"共有サーバーに接続できません。"),{status:response.status});
    return result;
  }
  function logoutView() {
    token="";team.user=null;pending=null;parked=null;saveError=null;confirmed=null;
    team.profiles=[];writing=false;checking=false;
    clearTimeout(idleTimer);
    settle(signedOut());
    if(activity){
      try{localStorage.setItem(activityKey(),"0");}catch{}
      activity=null;
    }
    supabase?.clearSession();
    try{sessionStorage.removeItem(tokenKey);sessionStorage.removeItem(idleKey);}catch{}
    header.hidden=true;login.hidden=false;nav.hidden=true;nav.inert=true;
    for(const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    document.documentElement.classList.remove("bb-session-paused");
    showLogin();
  }
  function clearStatus(text) {
    stateNote.replaceChildren(el("span",text));
  }
  const savedText=()=>config.preview?"このブラウザに保存しました。":"共有データと同期済み";
  function readState(result) {
    if(!Number.isSafeInteger(result?.version)||result.version<0||!result.user) {
      throw new Error("共有データの更新番号を確認できませんでした。");
    }
    const state=result.state??{items:[],progress:true,reminders:true};
    upgrade(state.items);
    return state;
  }
  async function refresh(open=false) {
    if(!open&&(hasPending()||editorOpen())) return false;
    const requestedFor=token;
    const result=await request("state");
    if(requestedFor!==token||(!open&&(hasPending()||editorOpen()||result.version<=version))) return false;
    const state=readState(result);
    version=result.version;team.user=result.user;team.profiles=result.profiles;
    confirmed=boardSync.clean(state);
    board=state;
    if(!open){render();clearStatus(savedText());return true;}
    nav.inert=true;
    let lastFailed=false;
    try {await recoverDraft(requestedFor);}
    catch(error){if(requestedFor===token){lastFailed=true;showSaveError(error);}}
    if(requestedFor!==token) return false;
    nav.inert=Boolean(saveError?.conflict);
    header.replaceChildren(el("strong",team.user.label+" · "+team.user.id),stateNote,
      button("利用中のユーザー",showRoster),
      button("最新に更新",async()=>{
        if(hasPending()) return;
        if(editorOpen()){clearStatus("編集中は画面を閉じてから最新に更新してください。");return;}
        try{await refresh();}catch(error){clearStatus(error.message);}
      }));
    document.querySelector('[data-view="buyback"]').onclick();
    document.querySelector(result.state?'[data-buyback="work"]':'[data-buyback="excel"]').onclick();
    render();
    nav.hidden=false;login.hidden=true;header.hidden=false;
    if(!lastFailed&&!hasPending()) clearStatus(config.preview?"個人デモ・このブラウザに保存":version?savedText():"共有データは空です。Excel取込から開始できます。");
    if(pending&&!saveError) void flush();
    return true;
  }
  function remember(operations) {
    const key=draftKey();
    const draft=operations.length?{savedAt:new Date().toISOString(),operations}:null;
    if(draft) memoryDrafts.set(key,draft);
    else memoryDrafts.delete(key);
    journalTail=journalTail.then(async()=>{
      try{await boardSync.journal(key,draft);journalAvailable=true;}
      catch{journalAvailable=false;}
    });
    return journalTail;
  }
  async function recoverDraft(requestedFor) {
    const key=draftKey();
    let draft=memoryDrafts.get(key);
    if(!draft){
      try{draft=await boardSync.journal(key);}
      catch{journalAvailable=false;}
    }
    if(requestedFor!==token||!Array.isArray(draft?.operations)||!draft.operations.length) return;
    try{
      const recovered=boardSync.merge(confirmed,draft.operations);
      if(boardSync.equal(recovered,confirmed)){await remember([]);return;}
      pending=recovered;
      boardSync.adopt(board,recovered);
    }catch(error){parked=draft.operations;throw error;}
  }
  function persist(value) {
    if(!team.user||!checkActivity()||!confirmed||parked||saveError?.conflict) return true;
    const candidate=boardSync.clean(value);
    if(boardSync.equal(candidate,pending??confirmed)) return true;
    pending=candidate;
    void remember(boardSync.changes(confirmed,pending));
    if(!saveError) void flush();
    return true;
  }
  function waitForSave(retry=false) {
    if(!checkActivity()) return Promise.reject(signedOut());
    if(saveError&&(!retry||saveError.conflict||saveError.status===401)) return Promise.reject(saveError);
    if(!hasPending()) return Promise.resolve();
    const completion=new Promise((resolve,reject)=>waiters.push({resolve,reject}));
    if(retry){saveError=null;void flush();}
    return completion;
  }
  function settle(error) {
    const current=waiters;waiters=[];
    for(const waiter of current) error?waiter.reject(error):waiter.resolve();
  }
  function downloadPending() {
    const changes=parked??(pending&&confirmed?boardSync.changes(confirmed,pending):[]);
    if(!changes.length) return;
    const file=new Blob([JSON.stringify({at:new Date().toISOString(),account:team.user.id,changes},null,2)],{type:"application/json"});
    const url=URL.createObjectURL(file),link=el("a");
    link.href=url;link.download="未送信の変更-"+team.user.id+".json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function showSaveError(error) {
    saveError=error;
    const detail=el("span",error.message+" 共有先への保存は未確認です。");
    if(error.reference) detail.append(el("small","（確認コード "+error.reference+"）"));
    const backup=button("未送信の変更をダウンロード",downloadPending);
    const actions=error.conflict?[button("変更を取り消して最新版を開く",async()=>{
      if(!confirm("このブラウザの未送信の変更を取り消し、保存済みの最新版を開きますか？")) return;
      try{
        const result=await request("state");
        const state=readState(result);
        pending=null;parked=null;saveError=null;confirmed=boardSync.clean(state);version=result.version;
        await remember([]);
        board=state;
        nav.inert=false;render();clearStatus(savedText());
      }catch(issue){showSaveError(issue.conflict?issue:Object.assign(issue,{conflict:true}));}
    })]:error.status===401?[button("ログインし直す",()=>{if(accountDialog.open) accountDialog.close();logoutView();})]:
      [button("保存を再試行",()=>{saveError=null;void flush();})];
    if(error.conflict) nav.inert=true;
    stateNote.replaceChildren(detail,...actions,backup);
  }
  async function flush() {
    if(writing||!pending||!token||saveError||!checkActivity()) return;
    const savingFor=token;
    writing=true;
    clearStatus("共有データを保存中…");
    let merged=false;
    try {
      while(pending) {
        const snapshot=pending;
        let candidate=snapshot,expected=version,serverState=confirmed;
        const operations=boardSync.changes(confirmed,snapshot);
        await journalTail;
        if(savingFor!==token) return;
        for(let attempt=0;;attempt++){
          try {
            if(!boardSync.equal(candidate,serverState)){
              const purchase=supabase?boardSync.purchaseChanges(serverState,candidate):null;
              const result=await request("state","PUT",{version:expected,state:candidate,purchase});
              if(savingFor!==token) return;
              if(!Number.isSafeInteger(result?.version)||result.version<=expected) {
                throw new Error("サーバーから保存結果を確認できませんでした。");
              }
              expected=result.version;
            }
            break;
          }catch(error) {
            if(error.status!==409||attempt>=2) throw error;
            const remote=await request("state");
            if(savingFor!==token) return;
            const state=readState(remote);
            candidate=boardSync.merge(state,operations);
            merged=true;
            serverState=state;expected=remote.version;
          }
        }
        const later=pending===snapshot?[]:boardSync.changes(snapshot,pending);
        version=expected;
        if(later.length){
          try{pending=boardSync.merge(candidate,later);}
          catch(error){
            parked=later;confirmed=candidate;await remember(later);throw error;
          }
        }else pending=null;
        confirmed=candidate;
        if(merged) boardSync.adopt(board,pending??confirmed);
        await remember(pending?boardSync.changes(confirmed,pending):[]);
        if(savingFor!==token) return;
      }
      clearStatus(savedText());
      settle();
      if(merged) requestAnimationFrame(()=>{if(savingFor===token&&!hasPending()&&!editorOpen()) render();});
    } catch(error) {
      if(savingFor!==token) return;
      if(!parked&&pending) await remember(boardSync.changes(confirmed,pending));
      if(savingFor!==token) return;
      if(!journalAvailable) error.message+=" このブラウザの一時保存を使えません。画面を開いたまま変更をダウンロードしてください。";
      showSaveError(error);settle(error);
    } finally {
      if(savingFor===token){
        writing=false;
        if(pending&&!saveError) void flush();
      }
    }
  }
  function showLogout() {
    const heading=el("h2","ログアウト");heading.id="team-dialog-title";
    const detail=el("p",team.user.label+"（"+team.user.id+"）で利用中です。");
    const feedback=el("p",undefined,"sub");feedback.setAttribute("role","status");
    const exit=el("button","ログアウトする","primary");
    exit.type="button";
    exit.onclick=async()=>{
      if(hasPending()){feedback.textContent="未保存の変更があるため、先に同期を完了してください。";return;}
      exit.disabled=true;
      try{
        await request("logout","POST");
        accountDialog.close();
        logoutView();
        message.textContent="ログアウトしました。";
        id.focus();
        id.select();
      }catch(error){feedback.textContent=error.message;}
      finally{exit.disabled=false;}
    };
    const actions=el("div",undefined,"actions");
    actions.append(button("戻る",()=>{if(confirmBoardBack()) accountDialog.close();}),exit);
    accountDialog.replaceChildren(heading,detail,feedback,actions);
    accountDialog.showModal();
  }
  let rosterBody,checking=false,legacyReadAt=0;
  async function heartbeat(checkForUpdates=false,force=false) {
    if(!team.user||checking) return;
    checking=true;
    const requestedFor=token;
    try{
      const result=await request("presence","POST");
      if(requestedFor!==token) return;
      const previousProfiles=new Map(team.profiles.map(person=>[person.id,person]));
      team.profiles=result.roster.map(({id,label,email})=>({id,label,email:email??previousProfiles.get(id)?.email}));
      if(accountDialog.open&&rosterBody?.isConnected) {
        rosterBody.replaceChildren(...result.roster.map(person=>{
          const entry=el("li");
          entry.append(el("strong",person.label+"（"+person.id+"）"),el("span",person.id===team.user.id?"あなた・利用中":person.active?"利用中":"未接続",
            person.active?"pill done":"pill"));
          return entry;
        }));
      }
      if(checkForUpdates&&!hasPending()&&!editorOpen()){
        const changed=supabase&&Number.isSafeInteger(result.version)?result.version>version:
          force||Date.now()-legacyReadAt>=15000;
        if(changed){legacyReadAt=Date.now();await refresh();}
      }
    }catch(error){
      if(requestedFor!==token) return;
      if(error.status===401&&!hasPending()) {
        if(accountDialog.open) accountDialog.close();
        logoutView();message.textContent="セッションが終了しました。ログインし直してください。";
      }else if(rosterBody?.isConnected) rosterBody.replaceChildren(el("li",error.message));
    }finally{if(requestedFor===token) checking=false;}
  }
  function showRoster() {
    const heading=el("h2","利用中のユーザー");heading.id="team-dialog-title";
    const note=el("p",config.preview?"同じブラウザで開いたデモの利用状況です。":"直近約90秒に応答したアカウントを利用中として表示します。","sub");
    rosterBody=el("ul",undefined,"bb-team-roster");rosterBody.append(el("li","確認中…"));
    accountDialog.replaceChildren(heading,note,rosterBody,button("閉じる",()=>accountDialog.close()));
    accountDialog.showModal();void heartbeat();
  }
  const label=(text,input)=>{const node=el("label",text);node.append(input);return node;};
  function formInput(type,autocomplete,required=true) {
    const field=el("input");field.type=type;field.autocomplete=autocomplete;field.required=required;return field;
  }
  function submit(text) {const item=el("button",text,"primary");item.type="submit";return item;}
  function arrowlessBack() {return button("ログインに戻る",()=>{if(confirmBoardBack()) showLogin();});}
  const form=el("form");
  const id=formInput(supabase?"email":"text","username");id.placeholder=supabase?"name@example.com":"demo-01";
  const password=formInput("password","current-password");
  const enter=submit("ログイン");
  enter.classList.add("bb-login-submit");
  enter.replaceChildren(el("span",enter.textContent));
  form.append(label(supabase?"メールアドレス":"アカウントID",id),label("パスワード",password),enter);
  form.onsubmit=async event=>{
    event.preventDefault();
    if(enter.disabled) return;
    enter.disabled=true;
    enter.setAttribute("aria-busy","true");
    enter.setAttribute("aria-label","ログイン中");
    message.textContent="";
    try{
      const result=await request("login","POST",{id:id.value.trim(),password:supabase?password.value:password.value.trim()});
      token=result.token;password.value="";
      activity={id:crypto.randomUUID(),at:0};
      recordActivity();
      try{sessionStorage.setItem(tokenKey,token);}catch{}
      pending=null;parked=null;saveError=null;
      await refresh(true);void heartbeat();
    }catch(error){logoutView();message.textContent=error.message;}
    finally{
      enter.removeAttribute("aria-busy");
      enter.removeAttribute("aria-label");
      enter.disabled=false;
    }
  };
  const credentialPanel=el("details",undefined,"bb-demo-credentials");
  function refreshCredentials() {
    if(!preview) return;
    preview.then(adapter=>{
      const rows=el("ul");
      rows.replaceChildren(...adapter.credentials().map(account=>{
        const row=el("li");
        const choose=button(account.id+" を入力",()=>{id.value=account.id;password.value=account.password;enter.focus();});
        row.append(el("strong",account.label),el("code",account.id+" / "+account.password),
          el("span",account.email,"sub"),choose);
        return row;
      }));
      credentialPanel.replaceChildren(el("summary","デモ用ID・パスワードを見る"),rows);
    }).catch(error=>{message.textContent=error.message;});
  }
  function showLogin() {
    loginTitle.textContent="ログイン";
    message.replaceChildren();
    loginBody.replaceChildren(form,button("パスワードを忘れた場合はこちら",showForgot),message);
    if(preview) {loginBody.append(credentialPanel);refreshCredentials();}
    if(setup) loginBody.append(provision);
  }
  function showForgot() {
    loginTitle.textContent="パスワード再設定";
    if(supabase&&!config.supabase.emailRecovery) {
      loginBody.replaceChildren(el("p","パスワードの再設定は、試用アカウントを発行した管理者にご連絡ください。","sub"),arrowlessBack());
      return;
    }
    const accountId=formInput("text","username");accountId.value=id.value;
    const address=formInput("email","email");
    const send=submit(preview?"デモメールを作成する":"認証メールを送る");
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    const recovery=el("form");
    if(supabase) address.value=id.value;
    else recovery.append(label("アカウントID",accountId));
    recovery.append(label("登録済みメールアドレス",address),send,status);
    recovery.onsubmit=async event=>{
      event.preventDefault();send.disabled=true;
      try{
        const result=await request("reset-request","POST",{id:accountId.value.trim(),email:address.value.trim()});
        if(result.previewToken) status.replaceChildren(el("span","デモメールを作成しました。"),button("デモメールの認証リンクを開く",()=>showReset(result.previewToken)));
        else status.textContent=preview?"デモ用IDと対応するメールアドレスを確認してください。":"登録情報が一致する場合は、再設定リンクが届きます。";
      }catch(error){status.textContent=error.message;}
      finally{send.disabled=false;}
    };
    loginBody.replaceChildren(
      el("p",preview?"例　demo-01@example.test。デモメールはこの画面内で確認できます。":"登録済みのメールアドレスに、再設定用のリンクを送ります。","sub"),
      recovery,arrowlessBack());
  }
  function showReset(code) {
    loginTitle.textContent="メール認証・新しいパスワード";
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    const renew=button("新しいパスワードを発行する",async()=>{
      renew.disabled=true;
      try{
        const result=await request("reset-confirm","POST",{token:code});
        id.value=result.id;
        const issued=formInput("text","off",false);issued.readOnly=true;issued.value=result.password;
        loginBody.replaceChildren(el("p",result.id+" のパスワードを更新しました。控えてからログインしてください。","sub"),
          label("新しいパスワード",issued),button("新しいパスワードでログイン画面へ",()=>{
            showLogin();password.value=result.password;enter.focus();
          }));
      }catch(error){status.textContent=error.message;renew.disabled=false;}
    });
    renew.className="primary";
    loginBody.replaceChildren(el("p","この認証リンクは1回だけ使えます。","sub"),renew,status,arrowlessBack());
  }
  function showSupabaseReset(accessToken) {
    loginTitle.textContent="新しいパスワードを設定";
    const resetForm=el("form");
    const nextPassword=formInput("password","new-password");
    nextPassword.minLength=12;
    const save=submit("パスワードを更新");
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    resetForm.append(label("新しいパスワード（12文字以上）",nextPassword),save,status);
    resetForm.onsubmit=async event=>{
      event.preventDefault();save.disabled=true;
      try{
        await supabase.changePassword(accessToken,nextPassword.value);
        showLogin();message.textContent="パスワードを更新しました。新しいパスワードでログインしてください。";
      }catch(error){
        status.textContent=error.status===401?"再設定リンクが期限切れです。再度メールを送ってください。":error.message;
      }finally{save.disabled=false;}
    };
    loginBody.replaceChildren(resetForm,arrowlessBack());
  }
  const provision=el("section",undefined,"bb-stack");
  if(setup){
    const setupKey=formInput("password","off");
    const emailFields=Object.fromEntries(["demo-01","demo-02","demo-03","demo-04"].map(name=>[name,formInput("email","off",false)]));
    const status=el("p",undefined,"sub");status.setAttribute("role","status");
    const issue=button("4アカウントを発行する",async()=>{
      issue.disabled=true;
      try{
        const emails=Object.fromEntries(Object.entries(emailFields).map(([key,field])=>[key,field.value.trim()]));
        const {accounts}=await request("setup","POST",{key:setupKey.value,emails});
        setupKey.value="";
        const report=el("pre",accounts.map(account=>account.label+"  "+account.id+"  "+account.password).join("\n"),"bb-wrap");
        provision.replaceChildren(el("h2","発行したアカウント"),el("p","この一覧は発行時にだけ表示されます。控えを安全な場所に保管してください。","sub"),report);
      }catch(error){status.textContent=error.message;issue.disabled=false;}
    });
    provision.append(el("h2","初回セットアップ"),label("セットアップキー",setupKey),
      ...Object.entries(emailFields).map(([key,field])=>label(key+" の再設定用メール（任意）",field)),issue,status);
  }
  header.hidden=true;nav.hidden=true;nav.inert=true;
  document.documentElement.classList.remove("team-auth-pending");
  if(recoveryToken){logoutView();showSupabaseReset(recoveryToken);}
  else if(recoveryError){logoutView();message.textContent="再設定リンクが無効か期限切れです。";}
  else if(resetLink&&!supabase){if(token) logoutView();showReset(resetLink);}
  else {
    showLogin();
    if(token&&!setup&&checkActivity()){
      scheduleIdleCheck();
      const opening=token;
      refresh(true).then(()=>heartbeat(true,true)).catch(error=>{
        if(opening===token){logoutView();message.textContent=error.message;}
      });
    }
  }
  setInterval(()=>{if(!document.hidden) void heartbeat(true);},8000);
  function resume(){
    if(!document.hidden&&token&&checkActivity()){
      document.documentElement.classList.remove("bb-session-paused");
      void heartbeat(true,true);
    }
  }
  for(const type of ["pointerdown","keydown","wheel","input"]){
    document.addEventListener(type,event=>{
      if(!event.isTrusted||!token) return;
      if(checkActivity()) recordActivity();
      else if(event.cancelable){event.preventDefault();event.stopImmediatePropagation();}
    },{capture:true});
  }
  addEventListener("storage",event=>{
    if(token&&event.key===activityKey()&&checkActivity()) scheduleIdleCheck();
  });
  addEventListener("pagehide",()=>{
    if(token) document.documentElement.classList.add("bb-session-paused");
  });
  document.addEventListener("visibilitychange",resume);
  document.addEventListener("close",()=>{if(!editorOpen()) resume();},true);
  addEventListener("focus",resume);
  addEventListener("pageshow",resume);
  addEventListener("online",()=>{
    if(pending&&saveError&&!saveError.conflict&&saveError.status!==401){saveError=null;void flush();}
    resume();
  });
  addEventListener("beforeunload",event=>{if(hasPending()){event.preventDefault();event.returnValue="";}});
})();

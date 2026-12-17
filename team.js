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
    document.getElementById("storage-note").textContent="ボードはチームで共有されます。添付ファイルは登録したブラウザに保存されます。";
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
  const team={user:null,profiles:[],preview:!!preview,persist};
  window.teamStore=team;
  let token="",version=0,pending=null,writing=false,needsRefresh=false,lastSaved="",blocked=false;
  const base=config.apiBase?.replace(/\/$/,"")??"";
  try{token=sessionStorage.getItem(tokenKey)||"";}catch{}
  function button(label,action){
    const node=el("button",label);node.type="button";node.onclick=action;return node;
  }
  async function request(path,method="GET",body) {
    if (preview) return (await preview).request(path,method,body,token);
    if (supabase) return supabase.request(path,method,body,token);
    if(config.defaultTeam&&!config.sameOrigin&&!base) throw new Error("共有APIのURLを team-config.js に設定してください。");
    const response=await fetch(base+"/api/demo/"+path,{
      method,credentials:base?"omit":"same-origin",
      headers:{...(token?{Authorization:"Bearer "+token}:{}),...(body?{"Content-Type":"application/json"}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    let result;
    try{result=await response.json();}catch{}
    if(!response.ok) throw Object.assign(new Error(result?.error??"共有サーバーに接続できません。"),{status:response.status});
    return result;
  }
  function logoutView() {
    token="";team.user=null;pending=null;blocked=false;needsRefresh=false;
    supabase?.clearSession();
    try{sessionStorage.removeItem(tokenKey);}catch{}
    header.hidden=true;login.hidden=false;nav.hidden=true;nav.inert=true;
    showLogin();
  }
  function clearStatus(text) {
    stateNote.replaceChildren(el("span",text));
  }
  async function refresh(open=false) {
    const requestedFor=token;
    const result=await request("state");
    if(requestedFor!==token) return;
    if (!open && (pending || writing || needsRefresh || result.version<=version)) return;
    version=result.version;team.user=result.user;team.profiles=result.profiles;
    board=result.state??{items:[],progress:true,reminders:true};
    upgrade(board.items);
    lastSaved=JSON.stringify(board);
    nav.hidden=false;nav.inert=false;login.hidden=true;header.hidden=false;
    header.replaceChildren(el("strong",team.user.label+" · "+team.user.id),stateNote,
      button("利用中のユーザー",showRoster),
      button("最新に更新",async()=>{try{await refresh();if(!pending)clearStatus(config.preview?"このブラウザの保存データを表示しています。":"最新の共有データを表示しています。");}catch(e){clearStatus(e.message);}}));
    if(open) {
      document.querySelector('[data-view="buyback"]').onclick();
      document.querySelector(result.state?'[data-buyback="work"]':'[data-buyback="excel"]').onclick();
    }
    render();
    clearStatus(config.preview?"個人デモ・このブラウザに保存":version?"共有データと同期済み":"共有データは空です。Excel取込から開始できます。");
  }
  function persist(value) {
    if(!team.user||needsRefresh) return true;
    const serialized=JSON.stringify(value);
    if(serialized===lastSaved&&!pending) return true;
    pending=serialized;
    if(!blocked) void flush();
    return true;
  }
  async function flush() {
    if(writing||!pending||!token||needsRefresh) return;
    writing=true;
    const snapshot=pending;
    clearStatus("共有データを保存中…");
    try {
      const result=await request("state","PUT",{version,state:JSON.parse(snapshot)});
      if(!Number.isSafeInteger(result?.version)||result.version<=version){
        throw new Error("サーバーから保存結果を確認できませんでした。");
      }
      version=result.version;lastSaved=snapshot;
      if(pending===snapshot) pending=null;
      clearStatus(config.preview?"このブラウザに保存しました。":"共有データと同期済み");
    } catch(error) {
      blocked=true;
      if(error.status===409) {
        needsRefresh=true;
        nav.inert=true;
        stateNote.replaceChildren(el("span","他の担当者が更新しました。この操作は未保存です。"),
          button("今回の変更を取り消して最新を開く",async()=>{
            if(!window.confirm("この画面の未保存の変更を取り消し、保存済みの共有データを開きますか？")) return;
            pending=null;blocked=false;needsRefresh=false;
            try{await refresh(true);}catch(issue){clearStatus(issue.message);}
          }));
      } else if(error.status===401) {
        stateNote.replaceChildren(el("span","セッションが終了しました。この操作は未保存です。"),
          button("ログイン画面へ",()=>{if(window.confirm("未保存の変更を取り消しますか？")) logoutView();}));
      } else {
        const detail=el("span",error.message+" 未保存の変更はこの画面に残っています。");
        if(error.reference) detail.append(el("small","（確認コード "+error.reference+"）"));
        stateNote.replaceChildren(detail,
          button("保存を再試行",()=>{blocked=false;void flush();}));
      }
    } finally {
      writing=false;
      if(pending&&!blocked) void flush();
    }
  }
  function showLogout() {
    const heading=el("h2","ログアウト");heading.id="team-dialog-title";
    const detail=el("p",team.user.label+"（"+team.user.id+"）で利用中です。");
    const feedback=el("p",undefined,"sub");feedback.setAttribute("role","status");
    const exit=el("button","ログアウトする","primary");
    exit.type="button";
    exit.onclick=async()=>{
      if(pending||writing){feedback.textContent="未保存の変更があるため、先に同期を完了してください。";return;}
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
    actions.append(button("戻る",()=>accountDialog.close()),exit);
    accountDialog.replaceChildren(heading,detail,feedback,actions);
    accountDialog.showModal();
  }
  let rosterBody,refreshingOnHeartbeat=false;
  async function heartbeat(checkForUpdates=false) {
    if(!team.user) return;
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
      if(checkForUpdates&&!refreshingOnHeartbeat&&!writing&&!pending&&!needsRefresh&&
        !document.querySelector("dialog[open], .bb-migration[open], #buyback-view:not([hidden]) .bb-case-page")){
        const changed=supabase&&Number.isInteger(result.version)?result.version>version:!supabase||lastSaved.length<500000;
        if(changed){
          refreshingOnHeartbeat=true;
          try{await refresh();}finally{refreshingOnHeartbeat=false;}
        }
      }
    }catch(error){
      if(requestedFor!==token) return;
      if(error.status===401 && !pending && !writing) {
        if(accountDialog.open) accountDialog.close();
        logoutView();message.textContent="セッションが終了しました。ログインし直してください。";
      }else if(rosterBody?.isConnected) rosterBody.replaceChildren(el("li",error.message));
    }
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
  function arrowlessBack() {return button("ログインに戻る",showLogin);}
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
      try{sessionStorage.setItem(tokenKey,token);}catch{}
      pending=null;blocked=false;needsRefresh=false;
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
    if(token&&!setup) refresh(true).then(heartbeat).catch(error=>{logoutView();message.textContent=error.message;});
  }
  setInterval(()=>{
    if(!team.user||document.hidden)return;
    void heartbeat(true);
  },15000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden) void heartbeat(true);});
  addEventListener("beforeunload",event=>{if(pending||writing){event.preventDefault();event.returnValue="";}});
})();

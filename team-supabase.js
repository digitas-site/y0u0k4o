"use strict";
(() => {
  const config = window.demoTeamConfig?.supabase;
  if (!config) return;

  const storageKey = "buyback-supabase-session:" + config.url;
  const failure = (message, status, reference, code) => Object.assign(new Error(message), {status,reference,code});
  const signInAgain = () => failure("セッションが終了しました。ログインし直してください。", 401);
  const validEndpoint = /^https:\/\/[a-z\d.-]+(?::\d+)?\/?$/i.test(config.url ?? "") ||
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(config.url ?? "");
  const validKey = /^sb_publishable_[\w-]+$/.test(config.publishableKey ?? "");
  let session = null;
  let renewing = null;
  let purchaseEndpoint = true;
  try { session = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}

  function setSession(value) {
    session = value;
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {}
  }

  function acceptSession(result, id = crypto.randomUUID()) {
    if (!result.access_token || !result.refresh_token || !Number.isFinite(result.expires_in)) {
      throw signInAgain();
    }
    setSession({
      id, accessToken:result.access_token, refreshToken:result.refresh_token,
      expiresAt:Date.now() + result.expires_in * 1000
    });
    return {token:id};
  }

  async function call(path, method, body, accessToken) {
    if (!validEndpoint || !validKey) throw new Error("サーバーの接続設定を管理者に確認してください。");
    let response;
    try {
      response = await fetch(config.url.replace(/\/$/, "") + path, {
        method, signal:AbortSignal.timeout(30000), credentials:"omit", referrerPolicy:"no-referrer", cache:"no-store",
        headers:{
          apikey:config.publishableKey,
          ...(accessToken ? {Authorization:"Bearer " + accessToken} : {}),
          ...(body !== undefined ? {"Content-Type":"application/json"} : {})
        },
        ...(body !== undefined ? {body:JSON.stringify(body)} : {})
      });
    } catch(error) {
      if(error.name==="TimeoutError") throw new Error("サーバーから時間内に応答がありませんでした。保存状態を確認して再試行してください。");
      throw new Error("サーバーに接続できません。通信状況を確認してください。");
    }
    const result = response.status === 204 ? null : await response.json().catch(() => null);
    if (response.ok) return result;
    const status = response.status;
    const code=typeof result?.code==="string"&&/^[A-Z0-9]{5,12}$/.test(result.code)?result.code:"";
    const reference=[`HTTP ${status}`,code].filter(Boolean).join(" / ");
    if (code==="57014") {
      const message=/statement timeout/i.test(result?.message??"")
        ?"データベースの処理時間の上限に達し、保存を中断しました。"
        :"データベースが保存処理を中断しました。";
      throw failure(message,status,reference,code);
    }
    if (status === 409) throw failure("別の担当者が先に更新しました。", status);
    if (status === 413) throw failure("共有データが試用版の容量上限（12 MiB）に達しました。", status);
    if (status === 429) throw failure("しばらく待ってから再試行してください。", status);
    if (path.startsWith("/auth/v1/token?grant_type=password") && (status === 400 || status === 401)) {
      throw failure("メールアドレスまたはパスワードを確認してください。", status);
    }
    if (path.startsWith("/auth/v1/token?grant_type=refresh_token") && (status === 400 || status === 401)) {
      throw signInAgain();
    }
    if (result?.code === "PT403") throw failure("このアカウントはチーム試用に登録されていません。", status);
    if (status === 401) throw signInAgain();
    if (result?.code === "PT400") throw failure("共有データの形式を確認してください。", status);
    if (path === "/auth/v1/user" && status === 422) {
      throw failure("新しいパスワードを変更してください。12文字以上の文字列を入力してください。", status);
    }
    const action=path.startsWith("/rest/v1/rpc/case_pilot_save")?"保存":"処理";
    throw failure("サーバーエラーで"+action+"できませんでした。",status,reference,code);
  }

  async function activeToken(id) {
    const current = session;
    if (!current || current.id !== id) throw signInAgain();
    if (current.expiresAt > Date.now() + 45000) return current.accessToken;
    if (!renewing || renewing.id !== id) {
      const promise = call("/auth/v1/token?grant_type=refresh_token", "POST", {refresh_token:current.refreshToken})
        .then(result => {
          if (session !== current) throw signInAgain();
          acceptSession(result, id);
          return session.accessToken;
        }).finally(() => { if (renewing?.promise === promise) renewing = null; });
      renewing = {id, promise};
    }
    return renewing.promise;
  }

  async function request(path, method, body, id) {
    if (path === "login") {
      const result = await call("/auth/v1/token?grant_type=password", "POST", {email:body.id, password:body.password});
      return acceptSession(result);
    }
    if (path === "reset-request") {
      const destination = new URL(location.pathname, location.origin);
      await call("/auth/v1/recover?redirect_to=" + encodeURIComponent(destination.href), "POST", {email:body.email});
      return {accepted:true};
    }
    const accessToken = await activeToken(id);
    if (path === "state" && method === "GET") return call("/rest/v1/rpc/case_pilot_read", "POST", {}, accessToken);
    if (path === "state" && method === "PUT") {
      if(body.purchase&&purchaseEndpoint){
        try {
          return await call("/rest/v1/rpc/case_pilot_save_purchase","POST",
            {expected_version:body.version,...body.purchase},accessToken);
        } catch(error) {
          if(error.status!==404||error.code!=="PGRST202") throw error;
          purchaseEndpoint=false;
        }
      }
      return call("/rest/v1/rpc/case_pilot_save", "POST", {expected_version:body.version, new_state:body.state}, accessToken);
    }
    if (path === "presence") return call("/rest/v1/rpc/case_pilot_presence", "POST", {}, accessToken);
    if (path === "logout") {
      try { await call("/rest/v1/rpc/case_pilot_presence", "POST", {mark_active:false}, accessToken); } catch {}
      await call("/auth/v1/logout?scope=local", "POST", undefined, accessToken);
      setSession(null);
      return {ok:true};
    }
    throw new Error("この操作は試用版で利用できません。");
  }

  async function changePassword(accessToken, password) {
    await call("/auth/v1/user", "PUT", {password}, accessToken);
    await call("/auth/v1/logout?scope=local", "POST", undefined, accessToken).catch(() => {});
  }

  async function expireSession(id) {
    const current=session;
    if(!current||current.id!==id) return;
    setSession(null);
    if(current.expiresAt>Date.now()) {
      await call("/auth/v1/logout?scope=local","POST",undefined,current.accessToken).catch(()=>{});
    }
  }

  async function original(method, objectId, id, file, mimeType) {
    if(!validEndpoint||!validKey||!/^[a-f0-9-]{36}$/.test(objectId)) throw new Error("添付ファイルの接続設定を確認してください。");
    const accessToken=await activeToken(id);
    const base=method==="GET"?"/storage/v1/object/authenticated/":"/storage/v1/object/";
    let response;
    try {
      response=await fetch(config.url.replace(/\/$/,"")+base+"case-pilot-originals/"+objectId,{
        method,credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",
        signal:AbortSignal.timeout(60000),
        headers:{apikey:config.publishableKey,Authorization:"Bearer "+accessToken,
          ...(file?{"Content-Type":mimeType,"x-upsert":"false","Cache-Control":"no-store"}:{})},
        ...(file?{body:file}:{})
      });
    }catch{throw new Error("添付ファイルのサーバーに接続できませんでした。通信状況を確認してください。");}
    if(response.ok) return method==="GET"?response.blob():undefined;
    if(response.status===401) throw signInAgain();
    if(response.status===403) throw new Error("添付ファイルにアクセスできません。試運転メンバーの登録と共有ストレージの設定を確認してください。");
    if(response.status===413) throw new Error("添付は1ファイル10 MBまでです。共有ストレージの空き容量も確認してください。");
    const detail=await response.json().catch(()=>null);
    if(response.status===404||detail?.error==="Bucket not found"||detail?.error==="NoSuchBucket"){
      throw new Error(method==="POST"?"共有ストレージが見つかりません。管理者に添付共有用SQLの適用を確認してください。":"添付原本が見つかりません。");
    }
    throw new Error("添付ファイルを"+(method==="GET"?"取得":"保存")+"できませんでした。（HTTP "+response.status+"）");
  }

  window.teamSupabase = {request, original, changePassword, expireSession, clearSession:() => setSession(null)};
})();

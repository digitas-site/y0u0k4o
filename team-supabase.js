"use strict";
(() => {
  const config = window.demoTeamConfig?.supabase;
  if (!config) return;

  const storageKey = "buyback-supabase-session:" + config.url;
  const failure = (message, status) => Object.assign(new Error(message), {status});
  const signInAgain = () => failure("セッションが終了しました。ログインし直してください。", 401);
  const validEndpoint = /^https:\/\/[a-z\d.-]+(?::\d+)?\/?$/i.test(config.url ?? "") ||
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(config.url ?? "");
  const validKey = /^sb_publishable_[\w-]+$/.test(config.publishableKey ?? "");
  let session = null;
  let renewing = null;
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
    if (!validEndpoint) throw new Error("SupabaseのプロジェクトURLを確認してください。");
    if (!validKey) throw new Error("SupabaseのPublishable keyを確認してください。");
    let response;
    try {
      response = await fetch(config.url.replace(/\/$/, "") + path, {
        method, credentials:"omit", referrerPolicy:"no-referrer", cache:"no-store",
        headers:{
          apikey:config.publishableKey,
          ...(accessToken ? {Authorization:"Bearer " + accessToken} : {}),
          ...(body !== undefined ? {"Content-Type":"application/json"} : {})
        },
        ...(body !== undefined ? {body:JSON.stringify(body)} : {})
      });
    } catch {
      throw new Error("Supabaseに接続できません。ネットワークを確認して再試行してください。");
    }
    const result = response.status === 204 ? null : await response.json().catch(() => null);
    if (response.ok) return result;
    const status = response.status;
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
    throw failure("Supabaseで処理できませんでした。設定を確認して再試行してください。", status);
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
      return call("/rest/v1/rpc/case_pilot_save", "POST", {expected_version:body.version, new_state:body.state}, accessToken);
    }
    if (path === "presence") return call("/rest/v1/rpc/case_pilot_presence", "POST", {}, accessToken);
    if (path === "logout") {
      try { await call("/rest/v1/rpc/case_pilot_presence", "POST", {mark_active:false}, accessToken); } catch {}
      await call("/auth/v1/logout?scope=local", "POST", undefined, accessToken);
      setSession(null);
      return {ok:true};
    }
    throw new Error("この操作はSupabase版で利用できません。");
  }

  async function changePassword(accessToken, password) {
    await call("/auth/v1/user", "PUT", {password}, accessToken);
    await call("/auth/v1/logout?scope=local", "POST", undefined, accessToken).catch(() => {});
  }

  window.teamSupabase = {request, changePassword, clearSession:() => setSession(null)};
})();

const protocol = 'flamingo-v2-auth-v2';
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2,'0')).join('');

export function googleBridge() {
  let active;
  function close(reason) {
    if (!active) return;
    const current = active;
    active = undefined;
    clearTimeout(current.timer);
    current.popup.close();
    if (!current.ready) current.reject(Error(reason));
    for (const request of current.pending.values()) {
      clearTimeout(request.timer);
      request.reject(Error(reason));
    }
  }
  window.addEventListener('message',event => {
    const current = active;
    const received = event.data;
    if (!current || !received || received.nonce !== current.nonce || !event.source) return;
    if (!current.peer) {
      if (!['bridge-open','ready','connect-error'].includes(received.type) || event.source.top !== current.popup ||
          !/^https:\/\/(?:script\.google\.com|[a-z0-9-]+\.googleusercontent\.com)$/.test(event.origin)) return;
      if (received.protocol === 'flamingo-v2-auth') {
        close('テストGASと店舗アプリの接続版が一致しません [AUTH_BRIDGE_VERSION]');
        return;
      }
      if (received.protocol !== protocol || received.type !== 'bridge-open') return;
      current.peer = event.source;
      current.origin = event.origin;
      try {
        current.peer.postMessage({protocol,nonce:current.nonce,type:'sign-in',credentials:current.credentials},current.origin);
        current.credentials = undefined;
        clearTimeout(current.timer);
        current.timer = setTimeout(() => close('GASでの認証確定がタイムアウトしました [AUTH_SIGNIN_TIMEOUT]'),45000);
      } catch {
        close('Google認証が必要です。Googleで接続し直してください');
      }
      return;
    }
    if (received.protocol !== protocol || event.source !== current.peer || event.origin !== current.origin) return;
    if (!current.ready) {
      if (received.type === 'connect-error') { close(received.error || '店舗へのアクセスを確認できません'); return; }
      if (received.type !== 'ready') return;
      current.ready = true;
      clearTimeout(current.timer);
      current.resolve();
      return;
    }
    if (received.type !== 'result') return;
    const request = current.pending.get(received.id);
    if (!request) return;
    current.pending.delete(received.id);
    clearTimeout(request.timer);
    if (received.ok === true) request.resolve(received.result);
    else request.reject(Error(received.error || '処理を完了できませんでした'));
  });
  return {
    connect(endpoint,credentials) {
      const url = new URL(endpoint);
      if (url.origin !== 'https://script.google.com' || !/^\/macros\/s\/[a-z0-9_-]+\/exec$/i.test(url.pathname) ||
          url.search || url.hash || url.username || url.password) throw Error('テストアプリの接続先が無効です');
      close('Googleへ再接続しています');
      const nonce = randomId();
      url.searchParams.set('mode','pages');
      url.searchParams.set('state',nonce);
      const popup = window.open(url.href,'_blank');
      if (!popup) throw Error('Safariで別タブを開けません。ポップアップ設定を確認してください');
      return new Promise((resolve,reject) => {
        active = {nonce,popup,resolve,reject,credentials,pending:new Map(),
          timer:setTimeout(() => close('GAS接続タブから応答がありません。接続タブとデプロイの反映を確認してください [AUTH_BRIDGE_TIMEOUT]'),90000)};
      });
    },
    request(command,input) {
      const current = active;
      if (!current?.ready || current.popup.closed) return Promise.reject(Object.assign(Error('Googleの接続が切れました'),{reconnect:true}));
      const id = randomId();
      return new Promise((resolve,reject) => {
        const timer = setTimeout(() => {
          current.pending.delete(id);
          reject(Error('応答がありません。通信状況と処理履歴を確認してください'));
        },command === 'get' ? 10000 : 30000);
        current.pending.set(id,{resolve,reject,timer});
        try {
          current.peer.postMessage({protocol,type:'request',nonce:current.nonce,id,command,input},current.origin);
        } catch (error) {
          clearTimeout(timer);
          current.pending.delete(id);
          reject(error);
        }
      });
    },
    close,
  };
}

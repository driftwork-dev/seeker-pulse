const CG_PROXY = 'https://cg-solana-proxy.escapism-multiply.workers.dev';
const SOL_RPC = 'https://solana-rpc.publicnode.com';
let deferredPrompt = null;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const b = document.getElementById('installBtn');
  b.style.display = 'inline-block';
  b.onclick = async () => { deferredPrompt.prompt(); await deferredPrompt.userChoice; b.style.display = 'none'; };
});

function fmtUsd(v) {
  const n = Number(v || 0);
  if (!n) return '$0';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (n < 0.01) return `$${n.toPrecision(3)}`;
  return `$${n.toFixed(2)}`;
}

function switchTab(id, btn) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  document.querySelectorAll('.nav button').forEach((b) => b.classList.remove('active'));
  document.getElementById(`tab-${id}`).classList.add('active');
  if (btn) btn.classList.add('active');
}

async function loadAnchors() {
  try {
    const r = await fetch(`${CG_PROXY}/simple_sol`).then((x) => x.json());
    const sol = r.solana?.usd ? `$${r.solana.usd.toFixed(2)} (${(r.solana.usd_24h_change || 0).toFixed(1)}%)` : '-';
    const btc = r.bitcoin?.usd ? `$${Math.round(r.bitcoin.usd).toLocaleString()}` : '-';
    const eth = r.ethereum?.usd ? `$${Math.round(r.ethereum.usd).toLocaleString()}` : '-';
    document.getElementById('anchorPrices').textContent = `SOL ${sol} • BTC ${btc} • ETH ${eth}`;
  } catch {}
}

async function loadFeed(kind = 'trending', btn = null) {
  if (btn) {
    btn.parentElement.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  }
  const el = document.getElementById('feedList');
  el.innerHTML = '<div class="card muted">Fetching live pools from CoinGecko Pro...</div>';
  try {
    const res = await fetch(`${CG_PROXY}/${kind}?page=1`).then((r) => r.json());
    const rows = (res.data || []).slice(0, 14);
    el.innerHTML = rows.map((p) => {
      const a = p.attributes || {};
      const liq = Number(a.reserve_in_usd || 0);
      const vol = Number(a.volume_usd?.h24 || 0);
      const chg = Number(a.price_change_percentage?.h24 || 0);
      const baseId = p.relationships?.base_token?.data?.id || '';
      const mint = baseId.startsWith('solana_') ? baseId.slice(7) : '';
      const badgeCls = liq >= 50000 ? 'ok' : liq >= 10000 ? 'warn' : 'bad';
      const badgeTxt = liq >= 50000 ? 'LIQUID' : liq >= 10000 ? 'MED LIQ' : 'THIN';
      return `<div class="card" onclick="openTokenFromFeed('${mint}')" style="cursor:pointer">
        <div class="row">
          <div>
            <div style="font-weight:700;font-size:14px">${a.name || 'Pool'}</div>
            <div class="muted">${(p.relationships?.dex?.data?.id || 'solana').toUpperCase()} • ${fmtUsd(a.base_token_price_usd)}</div>
          </div>
          <span class="badge ${badgeCls}">${badgeTxt}</span>
        </div>
        <div class="grid2">
          <div class="stat"><div class="k">Liquidity</div><div class="v">${fmtUsd(liq)}</div></div>
          <div class="stat"><div class="k">24h Vol / Chg</div><div class="v">${fmtUsd(vol)} <span style="font-size:11px;color:${chg >= 0 ? 'var(--green)' : 'var(--red)'}">${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%</span></div></div>
        </div>
      </div>`;
    }).join('') || '<div class="card muted">No pools found.</div>';
  } catch (e) {
    el.innerHTML = `<div class="card bad">Feed error: ${e.message}</div>`;
  }
}

window.openTokenFromFeed = function (mint) {
  if (!mint) return;
  const scanBtn = document.querySelectorAll('.nav button')[1];
  switchTab('scan', scanBtn);
  scanMint(mint);
};

async function rpc(method, params) {
  const r = await fetch(SOL_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return r.json();
}

function drawSpark(points) {
  if (!points.length) return '';
  const vals = points.map((x) => Number(x[4]));
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const coords = vals.map((v, i) => `${((i / Math.max(vals.length - 1, 1)) * 360).toFixed(1)},${(58 - ((v - min) / span) * 50).toFixed(1)}`).join(' ');
  const up = vals[vals.length - 1] >= vals[0];
  return `<svg class="spark" viewBox="0 0 360 64" preserveAspectRatio="none"><polyline fill="none" stroke="${up ? '#14f195' : '#ff5d73'}" stroke-width="2.5" points="${coords}"/></svg>`;
}

async function scanMint(preset) {
  const inp = document.getElementById('mintInput');
  if (preset) inp.value = preset;
  const mint = inp.value.trim();
  if (!mint) return;
  const out = document.getElementById('scanOut');
  out.innerHTML = '<div class="card muted">Scanning Solana RPC + CoinGecko Pro + RugCheck...</div>';

  try {
    const [cgTok, accInfo, rug] = await Promise.all([
      fetch(`${CG_PROXY}/token/${mint}`).then((r) => r.ok ? r.json() : null).catch(() => null),
      rpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]).catch(() => null),
      fetch(`https://api.rugcheck.xyz/v1/tokens/${mint}/report/summary`).then((r) => r.ok ? r.json() : null).catch(() => null),
    ]);
    const attr = cgTok?.data?.attributes || {};
    const parsed = accInfo?.result?.value?.data?.parsed?.info || {};
    const mintAuth = parsed.mintAuthority || null;
    const freezeAuth = parsed.freezeAuthority || null;
    const topPoolAddr = cgTok?.data?.relationships?.top_pools?.data?.[0]?.id?.replace(/^solana_/, '');
    let ohlcv = [];
    if (topPoolAddr) {
      const oh = await fetch(`${CG_PROXY}/ohlcv/${topPoolAddr}?tf=hour&limit=24`).then((r) => r.ok ? r.json() : null).catch(() => null);
      ohlcv = (oh?.data?.attributes?.ohlcv_list || []).slice().reverse();
    }

    let score = 100;
    if (mintAuth) score -= 25;
    if (freezeAuth) score -= 25;
    const liq = Number(attr.total_reserve_in_usd || 0);
    if (liq < 20000) score -= 25;
    if (rug?.score && rug.score > 500) score -= 20;
    score = Math.max(0, score);
    const cls = score >= 75 ? 'ok' : score >= 50 ? 'warn' : 'bad';

    out.innerHTML = `<div class="card">
      <div class="row">
        <div>
          <div style="font-weight:700;font-size:16px">${attr.name || 'Solana Token'} (${attr.symbol || '?'})</div>
          <div class="muted mono">${mint.slice(0, 8)}...${mint.slice(-6)}</div>
        </div>
        <span class="badge ${cls}">${score}/100</span>
      </div>
      ${drawSpark(ohlcv)}
      <div class="grid2">
        <div class="stat"><div class="k">Price USD</div><div class="v">${fmtUsd(attr.price_usd)}</div></div>
        <div class="stat"><div class="k">Pool Reserve</div><div class="v">${fmtUsd(liq)}</div></div>
        <div class="stat"><div class="k">Mint Authority</div><div class="v" style="font-size:13px">${mintAuth ? '⚠️ Active' : '✅ Revoked'}</div></div>
        <div class="stat"><div class="k">Freeze Authority</div><div class="v" style="font-size:13px">${freezeAuth ? '⚠️ Active' : '✅ Revoked'}</div></div>
      </div>
    </div>`;
  } catch (e) {
    out.innerHTML = `<div class="card bad">Scan error: ${e.message}</div>`;
  }
}

async function connectMobileWallet() {
  const prov = window.phantom?.solana || window.solflare || window.solana;
  if (!prov) {
    switchTab('wallet', document.querySelectorAll('.nav button')[2]);
    document.getElementById('walletOut').innerHTML = '<div class="card warn">No injected wallet detected — paste any Solana address below to audit its SPL holdings.</div>';
    return;
  }
  const resp = await prov.connect();
  const pk = resp.publicKey.toString();
  document.getElementById('walletBtn').textContent = `${pk.slice(0, 4)}..${pk.slice(-4)}`;
  document.getElementById('walletInput').value = pk;
  switchTab('wallet', document.querySelectorAll('.nav button')[2]);
  auditWallet(pk);
}

async function auditWallet(preset) {
  const inp = document.getElementById('walletInput');
  if (preset) inp.value = preset;
  const addr = inp.value.trim();
  if (!addr) return;
  const out = document.getElementById('walletOut');
  out.innerHTML = '<div class="card muted">Querying Solana Mainnet RPC...</div>';
  try {
    const [balRes, tokRes, tok22Res] = await Promise.all([
      rpc('getBalance', [addr]),
      rpc('getTokenAccountsByOwner', [addr, { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }, { encoding: 'jsonParsed' }]),
      rpc('getTokenAccountsByOwner', [addr, { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }, { encoding: 'jsonParsed' }]),
    ]);
    const sol = (balRes?.result?.value || 0) / 1e9;
    const holdings = [...(tokRes?.result?.value || []), ...(tok22Res?.result?.value || [])]
      .map((t) => ({ mint: t.account.data.parsed.info.mint, amt: t.account.data.parsed.info.tokenAmount.uiAmount || 0 }))
      .filter((x) => x.amt > 0)
      .slice(0, 8);
    out.innerHTML = `<div class="card">
      <div class="row"><div style="font-weight:700">SOL Balance</div><span class="badge ok">${sol.toFixed(4)} SOL</span></div>
      <div class="muted" style="margin-top:6px">Non-zero SPL tokens (top 8 shown): ${holdings.length}</div>
      ${holdings.map((h) => `<div class="row" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border)">
        <span class="mono" style="font-size:12px">${h.mint.slice(0, 6)}...${h.mint.slice(-6)}</span>
        <span style="font-size:12px;font-weight:600">${h.amt.toLocaleString()}</span>
        <button class="chip" onclick="openTokenFromFeed('${h.mint}')">Scan</button>
      </div>`).join('')}
    </div>`;
  } catch (e) {
    out.innerHTML = `<div class="card bad">Wallet RPC error: ${e.message}</div>`;
  }
}

window.switchTab = switchTab;
window.loadFeed = loadFeed;
window.scanMint = scanMint;
window.connectMobileWallet = connectMobileWallet;
window.auditWallet = auditWallet;

loadAnchors();
loadFeed('trending');

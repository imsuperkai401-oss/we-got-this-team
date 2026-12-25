// The shared password for a private game. One password for everyone; a cookie remembers each device.
import { gateArt } from './gateArt.ts'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

const name = 'aniq_pass'
export const sameSecret = (a: string, b: string) => {
  const x = createHmac('sha256', 'aniq').update(a).digest(), y = createHmac('sha256', 'aniq').update(b).digest()
  return timingSafeEqual(x, y)
}
export const createGate = (password: string, secure: boolean) => {
  // Derived from the password, so changing the password signs every device out.
  const pass = createHmac('sha256', password).update('aniq private game v1').digest('hex')
  return {
    allowed: (req: IncomingMessage): boolean =>
      (req.headers.cookie ?? '').split(';').some(c => { const [k, v] = c.trim().split('='); return k === name && !!v && sameSecret(v, pass) }),
    matches: (attempt: unknown): boolean => typeof attempt === 'string' && sameSecret(attempt, password),
    cookie: `${name}=${pass}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`
  }
}
export const gatePage = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>AniQ · Private game</title><link rel="icon" type="image/png" sizes="32x32" href="/aniq-q-32.png"><link rel="icon" type="image/svg+xml" sizes="any" href="/aniq-q.svg"><link rel="apple-touch-icon" sizes="180x180" href="/aniq-q-180.png">
<style>
*{box-sizing:border-box}body{--art:url(data:image/webp;base64,${gateArt});margin:0;background:#040d1d;color:white;font:16px Arial,sans-serif;min-height:100dvh;display:grid;place-items:center;padding:24px}
body:before{content:"";position:fixed;inset:0;background:linear-gradient(90deg,transparent,#041022a8),var(--art) 34% center/cover;z-index:-1}
main{margin-left:46vw;width:min(395px,calc(100vw - 48px));text-align:center}
h1{display:flex;align-items:center;justify-content:center;margin:0;font-size:86px;font-weight:1000;letter-spacing:-.075em;font-style:italic}
.tag{font-weight:bold;margin:2px 0 24px;font-size:18px;text-shadow:0 2px 8px #000}
form{background:linear-gradient(135deg,#173657db,#061327ed);backdrop-filter:blur(20px);border:1px solid #acf4ff50;border-radius:24px;padding:24px;text-align:left;box-shadow:0 16px 45px #00132870}
h2{margin:0 0 20px;font-size:24px;letter-spacing:-.04em}label{font-size:14px;color:#d6e9ff}div{position:relative;margin-top:8px}
input,button{font:inherit;border-radius:13px;padding:15px;width:100%;border:1px solid #a9e2ff66}input{color:white;background:#06152a;padding-right:70px}button{cursor:pointer;font-weight:bold;color:#031933;background:linear-gradient(#d0fbff,#6bd6fd)}div button{position:absolute;right:0;width:auto;background:none;border:none;color:#9af0ff;font-size:14px}#e{color:#ffb090;font-size:14px;margin:12px 0}#e:empty{height:0;margin:18px 0}button:disabled{opacity:.65}
@media(max-width:780px){body{align-items:end;padding:24px 20px max(30px,8dvh)}body:before{background:linear-gradient(transparent 24%,#040d1d 65%),var(--art) 9% top/auto 62% no-repeat}main{margin:28dvh 0 0}h1{font-size:70px}h1 svg{width:72px;height:72px}form{padding:20px}.tag{font-size:16px;margin-bottom:20px}}
</style></head>
<body><main><h1 aria-label="AniQ">Ani<svg width="90" height="90" viewBox="0 0 100 100" fill="none" aria-hidden="true"><circle cx="48" cy="48" r="36" stroke="#a1f5ff" stroke-width="13" stroke-dasharray="192 45"/><path stroke="#a1f5ff" stroke-width="13" d="M60 65 87 92"/><path d="M25 48Q48 21 71 48Q48 75 25 48" fill="#ffd3ae"/><circle cx="48" cy="48" r="9" fill="#0a192a"/><circle cx="51" cy="45" r="3" fill="white"/><path stroke="#ffcbab" stroke-width="13" stroke-dasharray="7 3" d="M71 20Q87 32 84 48"/></svg></h1><p class="tag">Every frame counts.</p>
<form><h2>Join a private game</h2><label for="pw">Game password</label><div><input id="pw" name="password" type="password" aria-label="Password" autocomplete="current-password" required><button type="button" id="toggle">Show</button></div><p id="e" role="alert"></p><button type="submit">Enter game →</button></form></main>
<script>
const pw=document.getElementById('pw'),toggle=document.getElementById('toggle'),submit=document.querySelector('button[type=submit]')
toggle.onclick=()=>{pw.type=pw.type==='password'?'text':'password';toggle.textContent=pw.type==='password'?'Show':'Hide'}
document.forms[0].onsubmit=async e=>{e.preventDefault();if(submit.disabled)return;submit.disabled=true;submit.textContent='Joining…'
const m=document.getElementById('e');m.textContent=''
try{const r=await fetch('/api/v1/enter',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:pw.value})})
if(r.ok){location.reload();return}
m.textContent=r.status===429?'Too many tries. Wait a minute.':r.status===403?'Incorrect game password. Try again.':'Could not join. Try again.'}
catch{m.textContent='Could not reach the server.'}
submit.disabled=false;submit.textContent='Enter game →'}
</script></body></html>`

// The shared password for a private game. One password for everyone; a cookie remembers each device.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

const name = 'aniq_pass'
const same = (a: string, b: string) => {
  const x = createHmac('sha256', 'aniq').update(a).digest(), y = createHmac('sha256', 'aniq').update(b).digest()
  return timingSafeEqual(x, y)
}
export const createGate = (password: string, secure: boolean) => {
  // Derived from the password, so changing the password signs every device out.
  const pass = createHmac('sha256', password).update('aniq private game v1').digest('hex')
  return {
    allowed: (req: IncomingMessage): boolean =>
      (req.headers.cookie ?? '').split(';').some(c => { const [k, v] = c.trim().split('='); return k === name && !!v && same(v, pass) }),
    matches: (attempt: unknown): boolean => typeof attempt === 'string' && same(attempt, password),
    cookie: `${name}=${pass}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`
  }
}
export const gatePage = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>AniQ</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#040d1d;color:#fff;font:16px Arial,sans-serif}form{width:min(86vw,340px);padding:26px;border:1px solid #a9e2ff40;border-radius:18px;background:#081d33}h1{margin:0 0 6px;font-style:italic;letter-spacing:-.06em}p{color:#c2d7ea}input,button{box-sizing:border-box;width:100%;padding:15px;border-radius:14px;font:inherit}input{background:#0b223f;color:#fff;border:1px solid #a9e2ff40}button{margin-top:12px;border:0;background:#6bd6fd;color:#031933;font-weight:bold}#e{color:#ff8f8f;min-height:1.2em}</style></head>
<body><form><h1>AniQ</h1><p>This is a private game. Enter the password your friend gave you.</p><input name="password" type="password" aria-label="Password" autocomplete="current-password" required autofocus><p id="e" role="alert"></p><button>Enter</button></form>
<script>document.forms[0].onsubmit=async e=>{e.preventDefault();const m=document.getElementById('e');m.textContent='';try{const r=await fetch('/api/v1/enter',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:e.target.password.value})});if(r.ok)location.reload();else m.textContent=r.status===429?'Too many tries. Wait a minute.':'That password is not right.'}catch{m.textContent='Could not reach the server.'}}</script></body></html>`

#!/usr/bin/env node
/* Builds the public index.html: a plain sign-in page that holds the real app, encrypted.
   The real app lives in src/index.html, which is git-ignored and never published.

     node build.mjs              encrypt src/index.html into index.html (asks for a passcode)
     node build.mjs --decrypt    rebuild src/index.html from index.html (asks for the passcode)

   AES-256-GCM, key from the passcode with PBKDF2-SHA256. Use a long passphrase: anyone can
   download the encrypted page and try guesses offline, so the passcode is the only protection. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ITER = 600000;
const dir = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(dir, 'src', 'index.html');
const OUT = path.join(dir, 'index.html');
const args = process.argv.slice(2);

function ask(q) {
  return new Promise((resolve) => {
    const env = process.env.APP_PASSCODE;
    if (env) return resolve(env);
    const { stdin, stdout } = process;
    stdout.write(q);
    if (!stdin.isTTY) { let d = ''; stdin.on('data', (c) => { d += c; }); stdin.on('end', () => resolve(d.trim())); return; }
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let v = '';
    const on = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', on); stdout.write('\n'); return resolve(v); }
        if (c === '\u0003') process.exit(1);
        if (c === '\u007f' || c === '\b') v = v.slice(0, -1); else v += c;
      }
    };
    stdin.on('data', on);
  });
}

const shell = (blob) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#0b1020">
<title>Sign in</title>
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icons/icon-180.png">
<link rel="icon" type="image/png" href="icons/icon-192.png">
<style>
:root{color-scheme:light dark;--bg:light-dark(#f5f7fb,#0b1020);--panel:light-dark(#fff,#131a2e);--ink:light-dark(#0f172a,#e8ecf8);--mute:light-dark(#64748b,#93a0bd);--line:light-dark(#e6eaf2,#232d4a);--brand:#3b5bfd}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;padding:20px}
form{width:min(380px,100%);background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:28px;box-shadow:0 8px 32px rgba(15,23,42,.08)}
.lock{width:44px;height:44px;border-radius:12px;background:linear-gradient(135deg,#3b5bfd,#8b5cf6);display:grid;place-items:center;margin-bottom:16px}
.lock svg{width:22px;height:22px;stroke:#fff;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
h1{font-size:24px;margin:0 0 4px;letter-spacing:-.02em}
p{margin:0 0 18px;color:var(--mute);font-size:15px}
label.f{display:block;font-size:14px;font-weight:600;margin-bottom:6px}
input[type=password]{width:100%;min-height:48px;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:var(--ink);font:inherit}
input[type=password]:focus{outline:3px solid color-mix(in srgb,var(--brand) 45%,transparent);border-color:var(--brand)}
.keep{display:flex;gap:10px;align-items:center;margin:14px 0 18px;font-size:15px;color:var(--ink)}
.keep input{width:20px;height:20px;accent-color:var(--brand)}
button{width:100%;min-height:48px;border:0;border-radius:12px;background:var(--brand);color:#fff;font-family:inherit;font-weight:600;font-size:16px;cursor:pointer}
button:disabled{opacity:.6;cursor:wait}
#msg{margin:14px 0 0;min-height:20px;font-size:14px;color:#e11d48}
noscript{display:block;margin-top:12px;color:#e11d48;font-size:14px}
</style>
</head>
<body>
<form id="f" autocomplete="on">
  <div class="lock"><svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div>
  <h1>Sign in</h1>
  <p>Enter your passcode to continue.</p>
  <input type="text" name="username" autocomplete="username" value="user" hidden aria-hidden="true">
  <label class="f" for="pw">Passcode</label>
  <input type="password" id="pw" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required>
  <label class="keep"><input type="checkbox" id="keep"> Stay signed in on this device</label>
  <button id="go" type="submit">Unlock</button>
  <p id="msg" role="status"></p>
  <noscript>This page needs JavaScript.</noscript>
</form>
<script id="blob" type="text/plain">${blob}</script>
<script>
(function(){
  var ITER=${ITER},$=function(i){return document.getElementById(i)};
  var b64=function(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u};
  var tob64=function(u){var s='';for(var i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);return btoa(s)};
  var data=b64($('blob').textContent.trim()),salt=data.slice(0,16),iv=data.slice(16,28),ct=data.slice(28);
  var tag=tob64(salt).slice(0,8),KEY='bk';
  function msg(t){$('msg').textContent=t||''}
  function derive(pw){
    return crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveKey']).then(function(m){
      return crypto.subtle.deriveKey({name:'PBKDF2',salt:salt,iterations:ITER,hash:'SHA-256'},m,{name:'AES-GCM',length:256},true,['decrypt'])});
  }
  function dec(key){
    return crypto.subtle.decrypt({name:'AES-GCM',iv:iv},key,ct).then(function(pt){return new TextDecoder().decode(pt)});
  }
  function show(html){document.open();document.write(html);document.close()}
  function saved(){try{var v=JSON.parse(localStorage.getItem(KEY)||'null');return v&&v.t===tag?v.k:null}catch(e){return null}}
  function forget(){try{localStorage.removeItem(KEY)}catch(e){}}
  if(!window.crypto||!crypto.subtle){msg('This browser cannot unlock the page. Open it over https in a current browser.');$('go').disabled=true;return}
  var k=saved();
  if(k){crypto.subtle.importKey('raw',b64(k),'AES-GCM',true,['decrypt']).then(dec).then(show).catch(function(){forget()})}
  $('f').addEventListener('submit',function(e){
    e.preventDefault();var pw=$('pw').value,keep=$('keep').checked;if(!pw)return;
    $('go').disabled=true;msg('Unlocking…');
    derive(pw).then(function(key){
      return dec(key).then(function(html){
        // save the sign-in first: showing the app replaces this page
        var saveIt=keep?crypto.subtle.exportKey('raw',key).then(function(raw){try{localStorage.setItem(KEY,JSON.stringify({t:tag,k:tob64(new Uint8Array(raw))}))}catch(x){}}):Promise.resolve();
        return saveIt.then(function(){show(html)});
      });
    }).catch(function(){$('go').disabled=false;$('pw').select();msg('That passcode did not work.')});
  });
  $('pw').focus();
})();
</script>
</body>
</html>
`;

function encrypt(plain, pass) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(pass, salt, ITER, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final(), c.getAuthTag()]);
  return Buffer.concat([salt, iv, ct]).toString('base64');
}
function decrypt(b64, pass) {
  const d = Buffer.from(b64, 'base64'), salt = d.subarray(0, 16), iv = d.subarray(16, 28), body = d.subarray(28);
  const key = crypto.pbkdf2Sync(pass, salt, ITER, 32, 'sha256');
  const dec = crypto.createDecipheriv('aes-256-gcm', key, iv);
  dec.setAuthTag(body.subarray(body.length - 16));
  return Buffer.concat([dec.update(body.subarray(0, body.length - 16)), dec.final()]).toString('utf8');
}

if (args.includes('--decrypt')) {
  const html = fs.readFileSync(OUT, 'utf8');
  const m = html.match(/<script id="blob" type="text\/plain">([^<]+)<\/script>/);
  if (!m) { console.error('index.html is not an encrypted page. Nothing to decrypt.'); process.exit(1); }
  const pass = await ask('Passcode: ');
  try { fs.mkdirSync(path.dirname(SRC), { recursive: true }); fs.writeFileSync(SRC, decrypt(m[1].trim(), pass)); console.log('Wrote src/index.html'); }
  catch { console.error('Wrong passcode.'); process.exit(1); }
} else {
  if (!fs.existsSync(SRC)) { console.error('src/index.html not found. Run "node build.mjs --decrypt" first, or restore the source.'); process.exit(1); }
  const plain = fs.readFileSync(SRC, 'utf8');
  const pass = await ask('Choose a passcode (a long phrase works best): ');
  if (pass.length < 12) { console.error('Use at least 12 characters. A few random words is a good passcode.'); process.exit(1); }
  if (!process.env.APP_PASSCODE) { const again = await ask('Type it again: '); if (again !== pass) { console.error('They did not match.'); process.exit(1); } }
  fs.writeFileSync(OUT, shell(encrypt(plain, pass)));
  console.log('Wrote index.html (' + Math.round(fs.statSync(OUT).size / 1024) + ' KB). Commit and push it. Keep src/ private.');
}

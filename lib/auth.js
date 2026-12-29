'use strict';
/**
 * Host sign-in through an OpenID Connect provider (authorization-code flow with PKCE;
 * built and tested with Authelia).
 * Only hosts sign in; players join rooms anonymously with an invite link.
 * Sessions are stateless HMAC-signed cookies.
 */
const crypto = require('crypto');

const ISSUER = (process.env.OIDC_ISSUER || '').replace(/\/$/, '');
const CLIENT_ID = process.env.OIDC_CLIENT_ID || 'game-night';
const CLIENT_SECRET = process.env.OIDC_CLIENT_SECRET || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SESSION_DAYS = 7;
const SECURE = PUBLIC_URL.startsWith('https://');
const REDIRECT_URI = `${PUBLIC_URL}/auth/callback`;

if (SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET must be set (32+ characters).');
if (!CLIENT_SECRET) throw new Error('OIDC_CLIENT_SECRET must be set.');
if (!/^https?:\/\/[^/]+/.test(PUBLIC_URL)) throw new Error('PUBLIC_URL must be set, e.g. https://games.example.com');
if (!/^https?:\/\/[^/]+/.test(ISSUER)) throw new Error('OIDC_ISSUER must be set, e.g. https://auth.example.com');

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const randomString = () => b64url(crypto.randomBytes(32));

function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function unsign(value) {
  if (typeof value !== 'string') return null;
  const [body, mac] = value.split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    return data.exp && data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function parseCookies(header) {
  const out = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    // Browsers also send cookies other sites on this domain have set, in any format.
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* not one of ours */ }
  }
  return out;
}

function cookie(name, value, { maxAge, path = '/' } = {}) {
  return [
    `${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax',
    SECURE ? 'Secure' : '', maxAge != null ? `Max-Age=${maxAge}` : '',
  ].filter(Boolean).join('; ');
}

// The signed-in host for a request (HTTP or WebSocket upgrade), or null.
function userFrom(req) {
  return unsign(parseCookies(req.headers.cookie).gn_session);
}

// Only same-site relative paths, so the login can't be used as an open redirect.
function safeNext(next) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/';
}

let discovery = null;
async function config() {
  if (!discovery) {
    const res = await fetch(`${ISSUER}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`);
    discovery = await res.json();
  }
  return discovery;
}

async function login(req, res, url) {
  const conf = await config();
  const state = randomString();
  const nonce = randomString();
  const verifier = randomString();
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const flow = sign({ state, nonce, verifier, next: safeNext(url.searchParams.get('next')), exp: Date.now() + 10 * 60 * 1000 });
  const auth = new URL(conf.authorization_endpoint);
  auth.search = new URLSearchParams({
    response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, scope: 'openid profile email',
    state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
  }).toString();
  res.writeHead(302, { Location: auth.toString(), 'Set-Cookie': cookie('gn_oidc', flow, { maxAge: 600, path: '/auth' }), 'Cache-Control': 'no-store' });
  res.end();
}

async function callback(req, res, url) {
  const flow = unsign(parseCookies(req.headers.cookie).gn_oidc);
  const fail = (msg) => {
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`<!doctype html><meta name="viewport" content="width=device-width"><p>Sign-in failed: ${msg}</p><p><a href="/">Back to Game Night</a></p>`);
  };
  if (url.searchParams.get('error')) return fail('The sign-in provider refused the sign-in.');
  if (!flow || flow.state !== url.searchParams.get('state')) return fail('the sign-in expired. Please try again.');

  const conf = await config();
  const basic = Buffer.from(`${encodeURIComponent(CLIENT_ID)}:${encodeURIComponent(CLIENT_SECRET)}`).toString('base64');
  const tokenRes = await fetch(conf.token_endpoint, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: url.searchParams.get('code') || '',
      redirect_uri: REDIRECT_URI, code_verifier: flow.verifier,
    }),
  });
  if (!tokenRes.ok) {
    console.error('OIDC token exchange failed', tokenRes.status, await tokenRes.text());
    return fail('could not complete the sign-in.');
  }
  const tokens = await tokenRes.json();
  // The ID token came straight from the token endpoint over TLS, so its claims can be
  // trusted without checking the signature (OIDC Core 3.1.3.7); still check who it is for.
  let claims;
  try { claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString()); } catch { claims = null; }
  const aud = [].concat(claims?.aud || []);
  if (!claims || claims.iss !== conf.issuer || !aud.includes(CLIENT_ID) || claims.nonce !== flow.nonce) {
    return fail('the identity token did not match.');
  }
  const infoRes = await fetch(conf.userinfo_endpoint, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  const info = infoRes.ok ? await infoRes.json() : {};
  const name = info.name || info.preferred_username || claims.preferred_username || 'Host';
  const session = sign({ sub: claims.sub, name, exp: Date.now() + SESSION_DAYS * 86400 * 1000 });
  res.writeHead(302, {
    Location: flow.next,
    'Set-Cookie': [cookie('gn_session', session, { maxAge: SESSION_DAYS * 86400 }), cookie('gn_oidc', '', { maxAge: 0, path: '/auth' })],
    'Cache-Control': 'no-store',
  });
  res.end();
}

function logout(req, res) {
  res.writeHead(302, { Location: '/', 'Set-Cookie': cookie('gn_session', '', { maxAge: 0 }), 'Cache-Control': 'no-store' });
  res.end();
}

module.exports = { login, callback, logout, userFrom, sign, safeNext };

import {createHash, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';

import express from 'express';

const lifetime = 90 * 24 * 60 * 60 * 1000;
const pairingWindow = 120000;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('hex');
const validSecret = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function registerBrowserAccess(app, {showCode, openBrowser, port}) {
  // Keeping authority in memory also prevents an unrelated local process from
  // enrolling itself by writing a verifier into a user-writable config file.
  const sessions = new Map();
  const cookieName = 'orbita_session_' + port;
  let pending;
  let nextRequest = 0;
  const tickets = new Map();
  let nextOpen = 0;
  async function openTrustedBrowser(host) {
    for (const [key, entry] of tickets) if (entry.expires <= Date.now()) tickets.delete(key);
    const ticket = secret();
    tickets.set(hash(ticket), {host, expires: Date.now() + 60000});
    try { await openBrowser('http://' + host + '/#orbita-ticket=' + ticket); }
    catch (error) { tickets.delete(hash(ticket)); throw error; }
  }
  function grant(req, res) {
    const host = req.get('host');
    const cookie = secret();
    const proof = secret();
    const verifier = hash([host, cookie, proof].join('/'));
    const expires = Date.now() + lifetime;
    for (const [key, until] of sessions) if (until <= Date.now()) sessions.delete(key);
    sessions.set(verifier, expires);
    const old = req.get('X-Orbita-Browser');
    if (validSecret(old)) res.clearCookie(cookieName + '_' + old.slice(0, 16), {path: '/api'});
    res.cookie(cookieName + '_' + proof.slice(0, 16), cookie, {httpOnly: true, sameSite: 'strict', path: '/api', maxAge: lifetime});
    res.json({proof});
  }
  function hasAccess(req) {
    const proof = req.get('X-Orbita-Browser');
    if (validSecret(proof)) {
      const prefix = cookieName + '_' + proof.slice(0, 16) + '=';
      const cookie = req.headers.cookie?.split(/;\s*/).find((item) => item.startsWith(prefix))?.slice(prefix.length);
      if (validSecret(cookie) && sessions.get(hash([req.get('host'), cookie, proof].join('/'))) > Date.now()) return true;
    }
    return false;
  }
  const pairing = express.Router();
  pairing.use((req, res, next) => {
    if (req.get('X-Orbita-Pairing') !== '1' || !req.is('application/json')) return res.sendStatus(403);
    next();
  }, express.json({limit: '1kb'}));
  // Launches only the system default browser. The HTTP caller never gets its ticket.
  pairing.post('/open', async (req, res) => {
    if (Date.now() < nextOpen) return res.status(429).json({error: 'wait'});
    nextOpen = Date.now() + 15000;
    try { await openTrustedBrowser(req.body?.canonical === true ? 'orbita.localhost:' + port : req.get('host')); }
    catch { return res.status(503).json({error: 'open'}); }
    res.json({ok: true});
  });
  pairing.post('/redeem', (req, res) => {
    if (!validSecret(req.body?.ticket)) return res.status(403).json({error: 'invalid'});
    const key = hash(req.body.ticket);
    const entry = tickets.get(key);
    if (!entry || entry.expires <= Date.now() || entry.host !== req.get('host')) return res.status(403).json({error: 'invalid'});
    tickets.delete(key);
    if (hasAccess(req)) return res.json({ok: true});
    grant(req, res);
  });
  pairing.post('/start', (req, res) => {
    const id = req.body?.id;
    if (!validSecret(id)) return res.sendStatus(400);
    const now = Date.now();
    const host = req.get('host');
    if (pending?.id === id && pending.host === host && pending.expires > now) return res.json({ok: true});
    if (now < nextRequest) return res.status(429).json({error: 'wait'});
    const code = String(randomInt(100000000)).padStart(8, '0');
    const current = {id, host, code, expires: now + pairingWindow, attempts: 5};
    pending = current;
    nextRequest = current.expires;
    // A native dialog may stay open while the user types the code in the browser.
    void showCode({code, reference: id.slice(0, 8), host, english: req.get('Accept-Language') === 'en'}).catch(() => {
      if (pending === current) current.unavailable = true;
    });
    res.json({ok: true});
  });
  pairing.post('/finish', (req, res) => {
    const {id, code} = req.body ?? {};
    const host = req.get('host');
    if (!pending || pending.expires <= Date.now() || pending.host !== host || pending.id !== id) return res.status(403).json({error: 'invalid'});
    if (pending.unavailable) return res.status(503).json({error: 'display'});
    if (pending.attempts <= 0 || typeof code !== 'string' || !/^\d{8}$/.test(code) || !timingSafeEqual(Buffer.from(code), Buffer.from(pending.code))) {
      pending.attempts--;
      return res.status(403).json({error: 'invalid'});
    }
    pending = undefined; // A successful code can be used only once.
    grant(req, res);
  });
  app.use('/api/pair', pairing);
  app.use('/api', (req, res, next) => {
    if (hasAccess(req)) return next();
    res.status(401).json({error: 'browser_pairing_required'});
  });
  return openTrustedBrowser;
}

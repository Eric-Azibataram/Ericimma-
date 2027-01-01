'use strict';
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { hashPassword, verifyPassword, rateLimit, createSessions, EMAIL_RE, clean, csvSafe } = require('./lib/security');
const { createStore } = require('./lib/store');
const { createRemote } = require('./lib/remote');
const { createStorage } = require('./lib/storage');
const { normalizeImageLink } = require('./lib/images');
const { cspFor } = require('./lib/csp');
const { createMailer } = require('./lib/mailer');
const { createAnalytics } = require('./lib/analytics');
const { createAnalyticsRouter } = require('./lib/analytics-routes');
const { ALLOWED_FILES, FILE_ID, extOf, sniffFile, safeFileName } = require('./lib/files');
const mailer = createMailer();
const { createFormspree } = require('./lib/formspree');
const formspree = createFormspree();
const analytics = createAnalytics();

const PROD = process.env.NODE_ENV === 'production';
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const remote = createRemote(); // null unless SUPABASE_URL and SUPABASE_SERVICE_KEY are set
const store = createStore(DATA_DIR, remote);
const { db, save } = store;
const storage = createStorage({ remote, baseDir: DATA_DIR }); // paid files are 'private' and never served as static files
console.log(remote ? 'Storage: Supabase (your data survives restarts)' : 'Storage: local files in ' + DATA_DIR + (PROD && !process.env.DATA_DIR ? '  WARNING: these are erased on free hosting' : ''));

/* ---------- Secrets ---------- */
function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(DATA_DIR, '.session_secret');
  try { return fs.readFileSync(f, 'utf8'); } catch {}
  const s = crypto.randomBytes(48).toString('hex');
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(f, s, { mode: 0o600 }); } catch {}
  return s;
}
let ADMIN_HASH = process.env.ADMIN_PASSWORD_HASH;
if (!ADMIN_HASH && !PROD && process.env.ADMIN_PASSWORD) {
  ADMIN_HASH = hashPassword(process.env.ADMIN_PASSWORD); // development convenience only
  console.log('[dev] Using ADMIN_PASSWORD from your environment.');
}
if (!ADMIN_HASH) {
  if (PROD) {
    console.error('FATAL: ADMIN_PASSWORD_HASH is not set. Run "npm run set-password" and add the result to your environment.');
    process.exit(1);
  }
  const temp = crypto.randomBytes(9).toString('base64url');
  ADMIN_HASH = hashPassword(temp);
  console.warn(`\n[dev] No ADMIN_PASSWORD_HASH set. Temporary admin password for this run: ${temp}\n`);
}
const sessions = createSessions({ secret: loadSecret(), secure: PROD });

/* ---------- App + global hardening ---------- */
const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
else if (PROD) app.set('trust proxy', 1); // Render sits behind one trusted proxy; needed for correct visitor IP-based geolocation.

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': cspFor(req.path),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin'
  });
  if (PROD) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/') || req.path.startsWith('/admin')) {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});

app.use(express.json({ limit: '100kb', verify: (req, res, buf) => { req.rawBody = buf; } }));

// Hosts our own pages may be served from (your domain, and the Codespaces preview address when developing).
const allowedHosts = new Set();
try { if (process.env.SITE_URL) allowedHosts.add(new URL(process.env.SITE_URL).host); } catch {}
if (process.env.CODESPACE_NAME && process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN)
  allowedHosts.add(`${process.env.CODESPACE_NAME}-${PORT}.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`);

// Block cross-site form/API abuse: any state-changing request must come from our own origin.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    try {
      const host = new URL(origin).host;
      const ok = host === req.get('host')
        || (process.env.TRUST_PROXY && host === req.get('x-forwarded-host'))
        || allowedHosts.has(host);
      if (!ok) return res.status(403).json({ error: 'Cross-origin request blocked.' });
    } catch { return res.status(403).json({ error: 'Bad origin.' }); }
  }
  if (!['/admin/upload', '/admin/upload-file'].includes(req.path) && Number(req.get('content-length')) > 0 && !req.is('application/json')) return res.status(415).json({ error: 'JSON required.' });
  next();
});

/* ---------- Rate limiters ---------- */
const apiLimiter = rateLimit({ name: 'api', windowMs: 60_000, max: 120 });
const formLimiter = rateLimit({ name: 'form', windowMs: 10 * 60_000, max: 8, message: 'Too many submissions. Please wait a few minutes and try again.' });
const testimonialLimiter = rateLimit({ name: 'testimonial', windowMs: 10 * 60_000, max: 5, message: 'Too many feedback submissions. Please wait a few minutes and try again.' });
const loginLimiter = rateLimit({ name: 'login', windowMs: 15 * 60_000, max: 5, message: 'Too many login attempts. Try again in 15 minutes.' });
app.use('/api', (req, res, next) => req.path === '/analytics/track' ? next() : apiLimiter(req, res, next));

/* ---------- Public API ---------- */
app.get('/api/posts', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
  const posts = [...db.posts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
    .map(({ id, title, content, createdAt, price, file, image }) => ({ id, title, content, createdAt, price: price || 0, hasFile: !!file, image: image || '' }));
  res.json(posts);
});

function notifyBooking(b) {
  if (formspree.enabled) {
    formspree.send({
      _subject: `New booking: ${b.service} from ${b.name}`, name: b.name, email: b.email, phone: b.phone || '(not given)',
      service: b.service, preferred_date: b.preferredDate || '(not given)', message: b.details
    });
  }
  if (!mailer.enabled) return;
  mailer.send({
    to: mailer.owner, replyTo: b.email, subject: `New booking: ${b.service} from ${b.name}`,
    text: `You have a new booking request.\n\nName: ${b.name}\nEmail: ${b.email}\nPhone/WhatsApp: ${b.phone || '(not given)'}\nService: ${b.service}\nPreferred date: ${b.preferredDate || '(not given)'}\n\nDetails:\n${b.details}\n\nReply to this email to answer the customer, or open your admin dashboard.`
  });
  mailer.send({
    to: b.email, replyTo: mailer.owner, subject: 'We received your booking request',
    text: `Hi ${b.name},\n\nThanks for your booking request for ${b.service}. I have received it and will reply to this email soon.\n\nWhat you sent me:\n${b.details}\n\nEric Azibataram`
  });
}
function notifyOrder(o) {
  if (formspree.enabled) {
    formspree.send({ _subject: `Lesson sold: ${o.title}`, email: o.email, lesson: o.title, amount: 'N' + Number(o.amount).toLocaleString('en-NG'), message: `${o.email} paid for "${o.title}".` });
  }
  if (!mailer.enabled) return;
  const link = `${o.base || (process.env.SITE_URL || '').replace(/\/$/, '')}/lesson?id=${encodeURIComponent(o.postId)}&token=${encodeURIComponent(o.token)}`;
  mailer.send({
    to: o.email, replyTo: mailer.owner, subject: `Your lesson: ${o.title}`,
    text: `Thank you for your payment of N${Number(o.amount).toLocaleString('en-NG')}.\n\nOpen your lesson here (keep this link, it works on any device):\n${link}\n\nEric Azibataram`
  });
  mailer.send({ to: mailer.owner, subject: `Lesson sold: ${o.title}`, text: `${o.email} paid N${Number(o.amount).toLocaleString('en-NG')} for "${o.title}".` });
}
const serviceNames = () => [...db.services.map((x) => x.name), 'Something else'];

app.post('/api/book', formLimiter, (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ success: true }); // honeypot: bots fill this, humans never see it
  if (b.privacyConsent !== true) return res.status(400).json({ error: 'Please read and accept the Privacy Policy before sending your consultation request.' });
  const name = clean(b.name, 100), email = clean(b.email, 254).toLowerCase();
  const service = clean(b.service, 60), details = clean(b.details, 2000);
  const preferredDate = /^\d{4}-\d{2}-\d{2}$/.test(b.preferredDate || '') ? b.preferredDate : '';
  const phone = clean(b.phone, 25);
  if (name.length < 2) return res.status(400).json({ error: 'Please enter your full name.' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (phone && !/^\+?[\d\s\-()]{7,25}$/.test(phone)) return res.status(400).json({ error: 'Please enter a valid phone number, or leave it empty.' });
  if (!serviceNames().includes(service)) return res.status(400).json({ error: 'Please choose a service.' });
  if (details.length < 10) return res.status(400).json({ error: 'Please tell me a little more (at least 10 characters).' });
  if (db.bookings.length >= 5000) return res.status(503).json({ error: 'Bookings are temporarily closed.' });
  const booking = { id: crypto.randomUUID(), name, email, phone, service, preferredDate, details, privacyConsentAt: new Date().toISOString(), status: 'new', createdAt: new Date().toISOString() };
  db.bookings.push(booking);
  save();
  notifyBooking(booking); // email you + the customer (does not delay the reply)
  res.status(201).json({ success: true, message: "Booking received! I'll reply to your email soon." });
});

app.post('/api/subscribe', formLimiter, (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ success: true });
  if (b.consent !== true) return res.status(400).json({ error: 'Please confirm that you want to receive email updates.' });
  const email = clean(b.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (db.subscribers.length >= 20000) return res.status(503).json({ error: 'Subscriptions are temporarily closed.' });
  if (!db.subscribers.some((s) => s.email === email)) {
    db.subscribers.push({ id: crypto.randomUUID(), email, consentAt: new Date().toISOString(), createdAt: new Date().toISOString() });
    save();
  }
  res.status(201).json({ success: true, message: "You're subscribed!" }); // same reply either way: no email enumeration
});


/* ---------- Public catalogue ---------- */
const WHATSAPP = String(process.env.WHATSAPP_NUMBER || '').replace(/\D/g, '');
const PAYSTACK_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const PAYSTACK_API = process.env.PAYSTACK_API || 'https://api.paystack.co';
app.get('/api/config', (req, res) => res.json({ whatsapp: WHATSAPP, paymentsEnabled: !!PAYSTACK_KEY }));
function migratePictureSlots() {
  db.images = db.images || {};
  if (!db.images['about-main']?.src && db.images['about-extra']?.src) {
    db.images['about-main'] = { ...db.images['about-extra'], caption: db.images['about-extra'].caption || 'Eric Azibataram · Web Developer · Digital Practitioner · Entrepreneur' };
    save();
  }
}
app.get('/api/images', (req, res) => { migratePictureSlots(); res.json(db.images); });
app.get('/api/services', (req, res) => res.json(db.services));
app.get('/api/portfolio', (req, res) => res.json([...db.portfolio].sort((a, b) => Number(b.featured === true) - Number(a.featured === true) || (Number(a.displayOrder) || 999) - (Number(b.displayOrder) || 999))));
app.post('/api/testimonials', testimonialLimiter, (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ success: true });
  if (b.consent !== true) return res.status(400).json({ error: 'Please confirm that this feedback is genuine and may be published after review.' });
  const name = clean(b.name, 60), role = clean(b.role, 80), project = clean(b.project, 100), quote = clean(b.quote, 600);
  const rating = Math.round(Number(b.rating) || 5);
  if (name.length < 2 || project.length < 2 || quote.length < 10) return res.status(400).json({ error: 'Please provide your name, project and feedback (at least 10 characters).' });
  if (rating < 1 || rating > 5) return res.status(400).json({ error: 'Please choose a valid rating.' });
  if ((db.testimonials || []).length >= 100) return res.status(503).json({ error: 'Feedback submissions are temporarily closed.' });
  db.testimonials.unshift({ id: crypto.randomUUID(), name, role, project, quote, rating, status: 'pending', featured: false, createdAt: new Date().toISOString() });
  save();
  res.status(201).json({ success: true, message: 'Thank you. Your feedback has been submitted for review.' });
});

app.get('/api/site', (req, res) => {
  const st = db.settings || {};
  res.json({
    stats: (st.stats || []).filter((x) => x && x.value && x.label),
    hours: String(st.hours || '').split('\n').map((l) => l.trim()).filter(Boolean),
    phone: st.phone || '', email: st.email || '', whatsapp: WHATSAPP,
    testimonials: (db.testimonials || []).filter((t) => t.status !== 'pending' && t.status !== 'rejected' && t.featured !== false).map(({ id, quote, name, role, project, rating, image }) => ({ id, quote, name, role, project, rating, image: image || '' }))
  });
});

/* ---------- Paid lessons (Paystack) ---------- */
async function paystack(method, pathname, body) {
  const r = await fetch(PAYSTACK_API + pathname, {
    method, signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${PAYSTACK_KEY}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.status === false) throw new Error(data.message || 'Payment provider error');
  return data.data;
}
function markPaid(order) {
  if (order.status !== 'paid') {
    order.status = 'paid';
    order.token = crypto.randomBytes(24).toString('base64url');
    order.paidAt = new Date().toISOString();
    save();
    notifyOrder(order);
  }
}
const sameToken = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
const payLimiter = rateLimit({ name: 'pay', windowMs: 10 * 60_000, max: 10 });

app.post('/api/pay/init', payLimiter, async (req, res) => {
  if (!PAYSTACK_KEY) return res.status(503).json({ error: 'Payments are not set up yet. Please contact me to get access.' });
  const email = clean(req.body?.email, 254).toLowerCase();
  const post = db.posts.find((p) => p.id === req.body?.postId);
  if (!post || !(post.price > 0)) return res.status(400).json({ error: 'This lesson is not for sale.' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  const reference = 'EA-' + crypto.randomBytes(10).toString('hex');
  const base = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  try {
    const data = await paystack('POST', '/transaction/initialize', {
      email, amount: post.price * 100, currency: 'NGN', reference, callback_url: `${base}/paid`,
      metadata: { postId: post.id }
    });
    db.orders.push({ id: crypto.randomUUID(), reference, base, postId: post.id, title: post.title, email, amount: post.price, status: 'pending', createdAt: new Date().toISOString() });
    save();
    res.json({ url: data.authorization_url });
  } catch (e) { console.error('paystack init:', e.message); res.status(502).json({ error: 'Could not start payment. Please try again.' }); }
});

app.get('/api/pay/verify', payLimiter, async (req, res) => {
  const reference = clean(req.query.reference, 80);
  const order = db.orders.find((o) => o.reference === reference);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  try {
    if (order.status !== 'paid') {
      const tx = await paystack('GET', '/transaction/verify/' + encodeURIComponent(reference));
      if (tx.status !== 'success' || tx.amount !== order.amount * 100 || tx.currency !== 'NGN')
        return res.status(402).json({ error: 'Payment not completed yet.' });
      markPaid(order);
    }
    res.json({ success: true, postId: order.postId, token: order.token });
  } catch (e) { console.error('paystack verify:', e.message); res.status(502).json({ error: 'Could not confirm payment. Please refresh in a moment.' }); }
});

// Paystack calls this itself (signed). It makes sure paid orders unlock even if the buyer closes the tab.
app.post('/api/paystack/webhook', (req, res) => {
  if (!PAYSTACK_KEY || !req.rawBody) return res.sendStatus(400);
  const sig = crypto.createHmac('sha512', PAYSTACK_KEY).update(req.rawBody).digest('hex');
  if (!sameToken(sig, req.get('x-paystack-signature'))) return res.sendStatus(401);
  const ev = req.body;
  if (ev?.event === 'charge.success') {
    const d = ev.data || {};
    const order = db.orders.find((o) => o.reference === d.reference);
    if (order && d.status === 'success' && d.amount === order.amount * 100 && d.currency === 'NGN') markPaid(order);
  }
  res.sendStatus(200);
});

app.get('/api/lessons/:id', (req, res) => {
  const post = db.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Lesson not found.' });
  const price = post.price || 0;
  const base = { id: post.id, title: post.title, createdAt: post.createdAt, price, image: post.image || '', preview: sanitizeRichText(post.content, 8000), file: post.file ? { name: post.file.name, size: post.file.size } : null };
  const unlocked = price === 0 || db.orders.some((o) => o.postId === post.id && o.status === 'paid' && sameToken(o.token, req.query.token));
  if (!unlocked) return res.status(402).json({ ...base, locked: true });
  res.json({ ...base, locked: false, body: sanitizeRichText(post.premium ? post.content + '<p></p>' + post.premium : post.content, 48000) });
});


const dlLimiter = rateLimit({ name: 'dl', windowMs: 10 * 60_000, max: 30 });
app.get('/api/lessons/:id/file', dlLimiter, async (req, res) => {
  const post = db.posts.find((p) => p.id === req.params.id);
  if (!post || !post.file) return res.status(404).json({ error: 'No file for this lesson.' });
  if ((post.price || 0) > 0) {
    const order = db.orders.find((o) => o.postId === post.id && o.status === 'paid' && sameToken(o.token, req.query.token));
    if (!order) return res.status(402).json({ error: 'Please purchase this lesson to download the file.' });
    if ((order.downloads || 0) >= 30) return res.status(429).json({ error: 'Download limit reached. Please contact me and I will help.' });
  }
  const buf = FILE_ID.test(post.file.id) ? await storage.read('private', post.file.id) : null;
  if (!buf) return res.status(404).json({ error: 'The file is missing. Please contact me.' });
  if ((post.price || 0) > 0) { const o = db.orders.find((x) => x.postId === post.id && x.status === 'paid' && sameToken(x.token, req.query.token)); o.downloads = (o.downloads || 0) + 1; save(); }
  res.set({
    'Content-Type': ALLOWED_FILES[extOf(post.file.id)], 'Content-Length': buf.length,
    'Content-Disposition': `attachment; filename="${post.file.name.replace(/[^\w.\- ()]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(post.file.name)}`
  });
  res.send(buf);
});

/* ---------- Admin auth ---------- */
app.post('/api/admin/login', loginLimiter, (req, res) => {
  const pw = typeof req.body?.password === 'string' ? req.body.password.slice(0, 200) : '';
  if (!pw || !verifyPassword(pw, ADMIN_HASH)) return res.status(401).json({ error: 'Incorrect password.' });
  loginLimiter.reset(req);
  const s = sessions.create(res);
  res.json({ success: true, csrf: s.csrf });
});

app.get('/api/admin/session', (req, res) => {
  const s = sessions.read(req);
  res.json(s ? { authenticated: true, csrf: s.csrf } : { authenticated: false });
});

function requireAdmin(req, res, next) {
  const s = sessions.read(req);
  if (!s) return res.status(401).json({ error: 'Not logged in.' });
  if (!['GET', 'HEAD'].includes(req.method)) {
    const given = Buffer.from(req.get('x-csrf-token') || '');
    const want = Buffer.from(s.csrf);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.status(403).json({ error: 'Invalid security token. Refresh the page.' });
  }
  req.session = s;
  next();
}

// Isolated first-party analytics API; public tracking uses a one-way IP-hash limiter.
app.use('/api', createAnalyticsRouter({ express, sessions, analytics, requireAdmin }));

app.post('/api/admin/test-email', requireAdmin, async (req, res) => {
  // Prefer the configured transactional mailer (Resend, or legacy Brevo) for a real provider test.
  if (mailer.enabled) {
    const r = await mailer.send({ to: mailer.owner, subject: 'Test email from your website', text: 'If you can read this, booking and sales emails are working.' });
    if (!r.ok) return res.status(502).json({ error: mailer.provider + ' refused it: ' + r.error });
    return res.json({ success: true, provider: mailer.provider, to: mailer.owner });
  }
  if (formspree.enabled) {
    const f = await formspree.send({ _subject: 'Test message from your website', name: 'Website test', email: 'test@example.com', message: 'If you can read this, booking alerts are working.' });
    if (!f.ok) return res.status(502).json({ error: 'Formspree refused it: ' + f.error + '. In Formspree, open your form settings and turn off reCAPTCHA and "Restrict to domain".' });
    return res.json({ success: true, to: 'the inbox linked to your Formspree form' });
  }
  return res.status(400).json({ error: 'Email is not set up yet. Add RESEND_API_KEY and MAIL_FROM in your hosting settings.' });
});
app.post('/api/admin/logout', requireAdmin, (req, res) => { sessions.destroy(req, res); res.json({ success: true }); });

async function resolveLessonImage(rawImage) { const raw = clean(rawImage, 600); if (!raw) return ''; if (!/^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp|gif)$/.test(raw)) throw new Error('Please upload a valid lesson image.'); if (!(await storage.stat('uploads', path.basename(raw)))) throw new Error('The uploaded lesson image was not found. Please choose it again.'); return raw; }

function sanitizeRichText(value, max) {
  let html = clean(value, max).replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/<(script|style|iframe|object|embed|svg|math|form|input|button|textarea|select|video|audio)[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  html = html.replace(/<(script|style|iframe|object|embed|svg|math|form|input|button|textarea|select|video|audio)\b[^>]*\/?\s*>/gi, '');
  const allowed = new Set(['p','div','br','strong','b','em','i','u','h2','h3','h4','ul','ol','li','blockquote','a']);
  return html.replace(/<\/?([a-z][a-z0-9]*)(?:\s[^<>]*?)?\s*\/?\s*>/gi, (tag, rawName) => {
    const name = rawName.toLowerCase(); if (!allowed.has(name)) return '';
    if (tag.startsWith('</')) return name === 'br' ? '' : '</' + name + '>';
    if (name === 'br') return '<br>';
    if (name === 'a') { const match = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i); let href = ''; if (match) { try { const u = new URL(match[2], 'https://example.invalid'); if (['https:','http:','mailto:'].includes(u.protocol)) href = match[2]; } catch {} } return href ? '<a href="' + href.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '" rel="noopener noreferrer">' : '<a>'; }
    return '<' + name + '>';
  });
}
const httpUrl = (v) => { try { const u = new URL(String(v)); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };
/* ---------- Admin API (all behind login + CSRF) ---------- */
app.get('/api/admin/data', requireAdmin, (req, res) => {
  res.json({ posts: db.posts.map((p) => ({ ...p, content: sanitizeRichText(p.content, 8000), premium: sanitizeRichText(p.premium, 40000) })), bookings: db.bookings, subscribers: db.subscribers, services: db.services, portfolio: db.portfolio, orders: db.orders, settings: db.settings, testimonials: db.testimonials, mail: { enabled: mailer.enabled || formspree.enabled, to: mailer.owner || 'your Formspree inbox' }, storageWarning: !remote && PROD && !process.env.DATA_DIR });
});

app.post('/api/admin/posts', requireAdmin, async (req, res) => {
  const title = clean(req.body?.title, 150), content = sanitizeRichText(req.body?.content, 8000);
  const premium = sanitizeRichText(req.body?.premium, 40000);
  const price = Math.round(Number(req.body?.price) || 0);
  if (!title || !content) return res.status(400).json({ error: 'Title and content are required.' });
  if (price < 0 || price > 10_000_000) return res.status(400).json({ error: 'Price must be between 0 and 10,000,000.' });
  const fileId = clean(req.body?.fileId, 60), fileName = clean(req.body?.fileName, 100);
  const image = await resolveLessonImage(req.body?.image);
  let file = null;
  if (fileId) {
    const st = FILE_ID.test(fileId) ? await storage.stat('private', fileId) : null;
    if (!st) return res.status(400).json({ error: 'The uploaded file was not found. Please choose it again.' });
    file = { id: fileId, name: safeFileName(fileName, extOf(fileId)), size: st.size };
  }
  if (price > 0 && !premium && !file) return res.status(400).json({ error: 'A paid lesson needs paid content: write it in the paid box, or attach a file.' });
  const post = { id: crypto.randomUUID(), title, content, premium, price, file, image, createdAt: new Date().toISOString() };
  db.posts.unshift(post); save();
  res.status(201).json({ success: true, post });
});

app.patch('/api/admin/posts/:id', requireAdmin, async (req, res) => {
  const post = db.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Lesson not found.' });
  const title = clean(req.body?.title, 150), content = sanitizeRichText(req.body?.content, 8000);
  const premium = sanitizeRichText(req.body?.premium, 40000);
  const price = Math.round(Number(req.body?.price) || 0);
  if (!title || !content) return res.status(400).json({ error: 'Title and content are required.' });
  if (price < 0 || price > 10_000_000) return res.status(400).json({ error: 'Price must be between 0 and 10,000,000.' });
  const fileId = clean(req.body?.fileId, 60), fileName = clean(req.body?.fileName, 100);
  const image = req.body?.image ? await resolveLessonImage(req.body.image) : (post.image || '');
  let file = post.file || null;
  if (fileId) {
    const st = FILE_ID.test(fileId) ? await storage.stat('private', fileId) : null;
    if (!st) return res.status(400).json({ error: 'The uploaded attachment was not found. Please upload it again.' });
    file = { id: fileId, name: safeFileName(fileName, extOf(fileId)), size: st.size };
  }
  if (price > 0 && !premium && !file) return res.status(400).json({ error: 'A paid lesson needs paid content: write it in the paid box, or attach a file.' });
  const oldFileId = post.file?.id;
  Object.assign(post, { title, content, premium, price, file, image, updatedAt: new Date().toISOString() });
  save();
  if (fileId && oldFileId && oldFileId !== fileId && FILE_ID.test(oldFileId)) storage.remove('private', oldFileId).catch(() => {});
  res.json({ success: true, post });
});

app.delete('/api/admin/posts/:id', requireAdmin, (req, res) => {
  const gone = db.posts.find((p) => p.id === req.params.id);
  if (!gone) return res.status(404).json({ error: 'Not found.' });
  db.posts = db.posts.filter((p) => p.id !== req.params.id);
  if (gone.file && FILE_ID.test(gone.file.id)) storage.remove('private', gone.file.id).catch(() => {});
  save(); res.json({ success: true });
});

app.patch('/api/admin/bookings/:id', requireAdmin, (req, res) => {
  const status = req.body?.status;
  if (!['new', 'confirmed', 'done'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  const b = db.bookings.find((x) => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: 'Not found.' });
  b.status = status; save(); res.json({ success: true });
});

app.delete('/api/admin/bookings/:id', requireAdmin, (req, res) => {
  const n = db.bookings.length;
  db.bookings = db.bookings.filter((b) => b.id !== req.params.id);
  if (db.bookings.length === n) return res.status(404).json({ error: 'Not found.' });
  save(); res.json({ success: true });
});

app.delete('/api/admin/subscribers/:id', requireAdmin, (req, res) => {
  const n = db.subscribers.length;
  db.subscribers = db.subscribers.filter((s) => s.id !== req.params.id);
  if (db.subscribers.length === n) return res.status(404).json({ error: 'Not found.' });
  save(); res.json({ success: true });
});


app.post('/api/admin/services', requireAdmin, (req, res) => {
  const name = clean(req.body?.name, 80), description = clean(req.body?.description, 400), unit = clean(req.body?.unit, 40);
  const price = Math.round(Number(req.body?.price) || 0);
  if (!name) return res.status(400).json({ error: 'Service name is required.' });
  if (price < 0 || price > 100_000_000) return res.status(400).json({ error: 'Invalid price.' });
  if (name.toLowerCase() === 'something else' || db.services.some((x) => x.name.toLowerCase() === name.toLowerCase())) return res.status(400).json({ error: 'A service with that name already exists.' });
  db.services.push({ id: crypto.randomUUID(), name, description, price, unit }); save(); res.status(201).json({ success: true });
});
app.patch('/api/admin/services/:id', requireAdmin, (req, res) => {
  const sv = db.services.find((x) => x.id === req.params.id);
  if (!sv) return res.status(404).json({ error: 'Not found.' });
  const price = Math.round(Number(req.body?.price));
  if (!Number.isFinite(price) || price < 0 || price > 100_000_000) return res.status(400).json({ error: 'Invalid price.' });
  sv.price = price; save(); res.json({ success: true });
});
app.delete('/api/admin/services/:id', requireAdmin, (req, res) => {
  const n = db.services.length; db.services = db.services.filter((x) => x.id !== req.params.id);
  if (db.services.length === n) return res.status(404).json({ error: 'Not found.' });
  save(); res.json({ success: true });
});
app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  const rows = Array.isArray(b.stats) ? b.stats.slice(0, 4) : [];
  const stats = [];
  for (const r of rows) {
    const value = clean(r?.value, 12), label = clean(r?.label, 40);
    if (!value && !label) continue;
    if (!/^\d[\d,.]*\s?[A-Za-z+%]{0,4}$/.test(value)) return res.status(400).json({ error: `"${value}" is not a number I can count up. Use something like 15, 10K+ or 1,500.` });
    if (!label) return res.status(400).json({ error: 'Each number needs a label, for example "Years of experience".' });
    stats.push({ value: value.replace(/\s/g, ''), label });
  }
  const phone = clean(b.phone, 25), email = clean(b.email, 254).toLowerCase(), hours = clean(b.hours, 300);
  if (phone && !/^\+?[\d\s\-()]{7,25}$/.test(phone)) return res.status(400).json({ error: 'Please enter a valid phone number, or leave it empty.' });
  if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address, or leave it empty.' });
  if (hours.split('\n').length > 7) return res.status(400).json({ error: 'Availability can have at most 7 days.' });
  db.settings = { stats, hours, phone, email }; save(); res.json({ success: true });
});
app.post('/api/admin/testimonials', requireAdmin, async (req, res) => {
  const quote = clean(req.body?.quote, 600), name = clean(req.body?.name, 60), role = clean(req.body?.role, 80);
  if (quote.length < 10 || !name) return res.status(400).json({ error: 'Add the testimonial text (10+ characters) and the name of the person.' });
  if (db.testimonials.length >= 30) return res.status(400).json({ error: 'You already have 30 testimonials. Delete one first.' });
  const project = clean(req.body?.project, 100), rating = Math.min(5, Math.max(1, Math.round(Number(req.body?.rating) || 5)));
  let image = ''; try { image = await resolvePortfolioImage(req.body?.image || ''); } catch (err) { return res.status(400).json({ error: err.message }); }
  db.testimonials.unshift({ id: crypto.randomUUID(), quote, name, role, project, rating, image, status: 'approved', featured: req.body?.featured !== false, createdAt: new Date().toISOString() });
  save(); res.status(201).json({ success: true });
});
app.patch('/api/admin/testimonials/:id', requireAdmin, async (req, res) => {
  const item = db.testimonials.find((t) => t.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Testimonial not found.' });
  const b = req.body || {};
  if (b.status !== undefined) {
    if (!['pending', 'approved', 'rejected'].includes(b.status)) return res.status(400).json({ error: 'Invalid testimonial status.' });
    item.status = b.status;
  }
  if (b.featured !== undefined) item.featured = !!b.featured;
  if (b.name !== undefined) { const v = clean(b.name, 60); if (v.length < 2) return res.status(400).json({ error: 'Enter the client name.' }); item.name = v; }
  if (b.role !== undefined) item.role = clean(b.role, 80);
  if (b.project !== undefined) item.project = clean(b.project, 100);
  if (b.quote !== undefined) { const v = clean(b.quote, 600); if (v.length < 10) return res.status(400).json({ error: 'Feedback must contain at least 10 characters.' }); item.quote = v; }
  if (b.rating !== undefined) { const v = Math.round(Number(b.rating)); if (!Number.isFinite(v) || v < 1 || v > 5) return res.status(400).json({ error: 'Choose a rating from 1 to 5.' }); item.rating = v; }
  if (b.image !== undefined) { try { item.image = await resolvePortfolioImage(b.image || ''); } catch (err) { return res.status(400).json({ error: err.message }); } }
  item.updatedAt = new Date().toISOString(); save(); res.json({ success: true, testimonial: item });
});

app.delete('/api/admin/testimonials/:id', requireAdmin, (req, res) => {
  const n = db.testimonials.length; db.testimonials = db.testimonials.filter((t) => t.id !== req.params.id);
  if (db.testimonials.length === n) return res.status(404).json({ error: 'Not found.' });
  save(); res.json({ success: true });
});
async function resolvePortfolioImage(rawImage) {
  const raw = clean(rawImage, 600);
  if (!raw) return '';
  if (LOCAL_SRC.test(raw)) {
    if (!(await storage.stat('uploads', path.basename(raw)))) throw new Error('The uploaded picture was not found. Please upload it again.');
    return raw;
  }
  const normalized = normalizeImageLink(raw);
  if (normalized.error) throw new Error(normalized.error);
  return normalized.url;
}
function portfolioFields(body, existing) {
  const title = clean(body?.title, 120), description = clean(body?.description, 600), category = clean(body?.category, 40);
  const rawLink = clean(body?.link, 500), link = rawLink ? httpUrl(rawLink) : '';
  if (!title) throw new Error('Project title is required.');
  if (rawLink && !link) throw new Error('Project link must start with http:// or https://');
  const techStack = Array.isArray(body?.techStack) ? body.techStack.slice(0, 8).map((x) => clean(x, 24)).filter(Boolean) : (existing?.techStack || []);
  const status = body?.status === 'in_progress' ? 'in_progress' : body?.status === 'completed' ? 'completed' : (existing?.status || 'completed');
  const displayOrder = body?.displayOrder === undefined ? (existing?.displayOrder || 999) : Math.max(1, Math.min(999, Math.round(Number(body.displayOrder) || 999)));
  return { title, description, category, link, role: clean(body?.role, 100), status, featured: body?.featured === undefined ? !!existing?.featured : !!body.featured, techStack, displayOrder };
}
app.post('/api/admin/portfolio', requireAdmin, async (req, res) => {
  try {
    const fields = portfolioFields(req.body || {}, null);
    const image = await resolvePortfolioImage(req.body?.image);
    db.portfolio.unshift({ id: crypto.randomUUID(), ...fields, image, createdAt: new Date().toISOString() });
    save(); res.status(201).json({ success: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.patch('/api/admin/portfolio/:id', requireAdmin, async (req, res) => {
  const item = db.portfolio.find((p) => p.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Project not found.' });
  try {
    const fields = portfolioFields(req.body || {}, item);
    const image = req.body?.image ? await resolvePortfolioImage(req.body.image) : (item.image || '');
    const oldImage = item.image;
    Object.assign(item, fields, { image, updatedAt: new Date().toISOString() });
    save(); if (image && image !== oldImage) dropIfUnused(oldImage);
    res.json({ success: true, project: item });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete('/api/admin/portfolio/:id', requireAdmin, (req, res) => {
  const gone = db.portfolio.find((x) => x.id === req.params.id);
  if (!gone) return res.status(404).json({ error: 'Not found.' });
  db.portfolio = db.portfolio.filter((x) => x.id !== req.params.id);
  save(); dropIfUnused(gone.image); res.json({ success: true });
});


/* ---------- Masterclass files (PDF, Word, ...) ---------- */
const rawFile = express.raw({ type: 'application/octet-stream', limit: '25mb' });
app.put('/api/admin/upload-file', requireAdmin, rawFile, async (req, res) => {
  let orig = ''; try { orig = decodeURIComponent(req.get('x-file-name') || ''); } catch {}
  const ext = extOf(orig);
  if (!ALLOWED_FILES[ext]) return res.status(400).json({ error: 'Please choose a PDF, Word (.doc/.docx), PowerPoint (.pptx), Excel (.xlsx) or .zip file.' });
  if (!sniffFile(req.body, ext)) return res.status(400).json({ error: `That file is damaged or is not a real .${ext} file.` });
  if ((await storage.count('private')) >= 200) return res.status(400).json({ error: 'Too many files stored. Delete old lessons first.' });
  const stored = crypto.randomBytes(12).toString('hex') + '.' + ext;
  await storage.put('private', stored, req.body, ALLOWED_FILES[ext]);
  res.status(201).json({ fileId: stored, name: safeFileName(orig, ext), size: req.body.length });
});

/* ---------- Pictures (upload or link) ---------- */
const SLOTS = ['profile', 'home-banner', 'about-extra', 'about-main', 'about-gallery-1', 'about-gallery-2', 'about-gallery-3'];
const LOCAL_SRC = /^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp|gif)$/;
function sniffImage(b) {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}
const IMG_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const rawImage = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], limit: '6mb' });
app.put('/api/admin/upload', requireAdmin, rawImage, async (req, res) => {
  const buf = req.body;
  const ext = Buffer.isBuffer(buf) ? sniffImage(buf) : null;
  if (!ext) return res.status(400).json({ error: 'Please choose a JPG, PNG, WebP or GIF picture.' });
  if ((await storage.count('uploads')) >= 250) return res.status(400).json({ error: 'Too many uploaded pictures. Remove some first.' });
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  await storage.put('uploads', name, buf, IMG_TYPES[ext]);
  res.status(201).json({ src: '/uploads/' + name });
});
const dropIfUnused = (src) => {
  if (!LOCAL_SRC.test(src || '') || Object.values(db.images).some((i) => i.src === src) || db.portfolio.some((p) => p.image === src)) return;
  storage.remove('uploads', path.basename(src)).catch(() => {});
};
app.put('/api/admin/images/:slot', requireAdmin, async (req, res) => {
  const slot = req.params.slot;
  if (!SLOTS.includes(slot)) return res.status(404).json({ error: 'Unknown picture spot.' });
  const src = clean(req.body?.src, 600), alt = clean(req.body?.alt, 150), caption = clean(req.body?.caption, 180);
  const okLocal = LOCAL_SRC.test(src) && !!(await storage.stat('uploads', path.basename(src)));
  const okLink = !okLocal && /^https:\/\//i.test(src) && httpUrl(src);
  if (!okLocal && !okLink) return res.status(400).json({ error: 'Use an uploaded picture or a link starting with https://' });
  const old = db.images[slot]?.src;
  db.images[slot] = { src: okLocal ? src : httpUrl(src), alt, ...(slot.startsWith('about-') ? { caption } : {}) };
  save(); dropIfUnused(old);
  res.json({ success: true });
});
app.delete('/api/admin/images/:slot', requireAdmin, (req, res) => {
  if (!SLOTS.includes(req.params.slot)) return res.status(404).json({ error: 'Unknown picture spot.' });
  const old = db.images[req.params.slot]?.src;
  delete db.images[req.params.slot]; save(); dropIfUnused(old);
  res.json({ success: true });
});

app.get('/api/admin/subscribers.csv', requireAdmin, (req, res) => {
  const rows = ['email,joined', ...db.subscribers.map((s) => `${csvSafe(s.email)},${csvSafe(s.createdAt)}`)];
  res.type('text/csv').attachment('subscribers.csv').send(rows.join('\n'));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

/* ---------- Pages ---------- */
app.get('/uploads/:name', async (req, res) => {
  const m = /^[a-f0-9]{24}\.(jpg|png|webp|gif)$/.exec(req.params.name);
  const buf = m ? await storage.read('uploads', req.params.name) : null;
  if (!buf) return res.sendStatus(404);
  res.set({ 'Content-Type': IMG_TYPES[m[1]], 'Cache-Control': PROD ? 'public, max-age=604800' : 'no-cache' });
  res.send(buf);
});
// "/about" -> about.html, "/booking" -> booking.html, etc. Dotfiles are never served.
app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'], dotfiles: 'ignore', index: 'index.html',
  // Pages, scripts and styles are re-checked on every visit, so updates show up immediately (no stale admin).
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache')
}));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', '404.html')));

app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too large.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong.' });
});

function pruneOldConsultationEnquiries() {
  // Keep enquiries for 24 months from submission; preserve legacy records with invalid/missing dates for manual review.
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - 24);
  const before = db.bookings.length;
  db.bookings = db.bookings.filter((booking) => {
    const created = Date.parse(booking.createdAt || '');
    return !Number.isFinite(created) || created >= cutoff.getTime();
  });
  if (db.bookings.length !== before) {
    save();
    console.log(`Consultation retention: removed ${before - db.bookings.length} enquiry record(s) older than 24 months.`);
  }
}

store.ready
  .then(() => {
    pruneOldConsultationEnquiries();
    setInterval(pruneOldConsultationEnquiries, 24 * 60 * 60 * 1000).unref();
    return remote ? remote.ensureBucket() : null;
  })
  .then(() => app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT} (${PROD ? 'production' : 'development'})`)))
  .catch((e) => { console.error('FATAL: could not load your saved data, so the site is not starting (this protects your data):', e.message); process.exit(1); });
// Render stops the old copy when you redeploy: save any last changes first.
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { try { await store.flush(); } catch {} process.exit(0); });

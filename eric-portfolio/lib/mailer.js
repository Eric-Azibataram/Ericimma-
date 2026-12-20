'use strict';
// Sends email through Resend (preferred) or legacy Brevo using native fetch.
function createMailer(env = process.env) {
  const resendKey = env.RESEND_API_KEY || '';
  const brevoKey = env.BREVO_API_KEY || '';
  const from = env.MAIL_FROM || '';
  const fromName = env.MAIL_FROM_NAME || 'Eric Azibataram';
  const brevoApi = (env.BREVO_API || 'https://api.brevo.com').replace(/\/$/, '');
  const owner = env.NOTIFY_EMAIL || from;
  const provider = resendKey ? 'resend' : (brevoKey ? 'brevo' : '');
  const key = provider === 'resend' ? resendKey : brevoKey;
  const enabled = !!(key && from);
  const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').slice(0, 200);
  let sentToday = 0, day = new Date().toDateString();

  async function send({ to, subject, text, replyTo }) {
    if (!enabled) return { ok: false, error: 'Email is not set up yet. Add RESEND_API_KEY and MAIL_FROM in your hosting settings.' };
    if (!to) return { ok: false, error: 'No recipient.' };
    const today = new Date().toDateString();
    if (today !== day) { day = today; sentToday = 0; }
    if (sentToday >= 250) return { ok: false, error: 'Daily email limit reached.' };
    sentToday += 1;
    try {
      const isResend = provider === 'resend';
      const r = await fetch(isResend ? 'https://api.resend.com/emails' : brevoApi + '/v3/smtp/email', {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: isResend
          ? { Authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json' }
          : { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(isResend ? {
          from: fromName + ' <' + from + '>',
          to: [to],
          subject: oneLine(subject),
          text: String(text || ''),
          ...(replyTo ? { replyTo } : {})
        } : {
          sender: { name: fromName, email: from },
          to: [{ email: to }],
          subject: oneLine(subject),
          textContent: String(text || ''),
          ...(replyTo ? { replyTo: { email: replyTo } } : {})
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.message || data.error || 'HTTP ' + r.status);
      return { ok: true, id: data.id || data.messageId || null };
    } catch (e) {
      console.error(provider + ' mail failed:', e.message);
      return { ok: false, error: e.message };
    }
  }
  return { enabled, owner, provider, send };
}
module.exports = { createMailer };

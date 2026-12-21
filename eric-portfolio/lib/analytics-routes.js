'use strict';

const crypto = require('crypto');
const net = require('net');
const { safePage, sourceFromReferrer, deviceFromAgent, isObviousBot, summarize, csvCell } = require('./analytics');

function createAnalyticsRouter({ express, sessions, analytics, requireAdmin }) {
  const router = express.Router();
  const salt = crypto.randomBytes(32);
  const hits = new Map();
  if (analytics.enabled) {
    const cleanOldEvents = () => analytics.prune().catch((error) => console.error('Analytics retention cleanup failed:', error.message));
    cleanOldEvents();
    setInterval(cleanOldEvents, 24 * 60 * 60 * 1000).unref();
  }
  setInterval(() => {
    const now = Date.now();
    for (const [key, hit] of hits) if (hit.reset <= now) hits.delete(key);
  }, 60000).unref();

  function rateLimitHashedIp(req, res, next) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = crypto.createHmac('sha256', salt).update(String(ip)).digest('hex');
    const now = Date.now();
    let hit = hits.get(key);
    if (!hit || hit.reset <= now) hit = { count: 0, reset: now + 60000 };
    hit.count += 1;
    hits.set(key, hit);
    if (hit.count > 90) return res.status(429).json({ error: 'Analytics request limit reached.' });
    next();
  }

  const validUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  function publicIp(value) {
    const ip = String(value || '').replace(/^::ffff:/, '');
    if (net.isIP(ip) === 4) return !/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(ip);
    if (net.isIP(ip) === 6) return !/^::1$|^fc|^fd|^fe80:/i.test(ip);
    return false;
  }

  async function visitorLocation(req) {
    const countryHeader = req.get('cf-ipcountry') || req.get('x-vercel-ip-country') || req.get('x-country-code');
    const cityHeader = req.get('x-vercel-ip-city') || req.get('x-geo-city');
    if (countryHeader && countryHeader !== 'XX' && countryHeader !== 'T1') {
      return { country: String(countryHeader).slice(0, 80), city: String(cityHeader || '').slice(0, 100) || null };
    }
    // The address is used only for this server-side lookup. It is never written to analytics storage or logs.
    const ip = String(req.ip || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (!publicIp(ip)) return { country: null, city: null };
    try {
      const response = await fetch('https://ipwho.is/' + encodeURIComponent(ip), {
        signal: AbortSignal.timeout(1800), headers: { Accept: 'application/json' }
      });
      if (!response.ok) return { country: null, city: null };
      const data = await response.json();
      if (!data.success) return { country: null, city: null };
      return {
        country: String(data.country || '').slice(0, 80) || null,
        city: String(data.city || '').slice(0, 100) || null
      };
    } catch { return { country: null, city: null }; }
  }

  function dateRange(query) {
    const fromText = String(query.from || ''), toText = String(query.to || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromText) || !/^\d{4}-\d{2}-\d{2}$/.test(toText)) return null;
    const offset = Number(query.tzOffset || 0);
    if (!Number.isInteger(offset) || Math.abs(offset) > 840) return null;
    const from = new Date(Date.parse(fromText + 'T00:00:00.000Z') + offset * 60000);
    const to = new Date(Date.parse(toText + 'T00:00:00.000Z') + offset * 60000);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to < from) return null;
    to.setUTCDate(to.getUTCDate() + 1);
    if (to - from > 366 * 86400000) return null;
    return { from: from.toISOString(), to: to.toISOString(), start: from, end: to, offset };
  }

  router.post('/analytics/track', rateLimitHashedIp, async (req, res) => {
    try {
      if (!analytics.enabled) return res.status(503).json({ accepted: false });
      if (sessions.read(req)) return res.status(204).end();
      const agent = req.get('user-agent') || '';
      if (isObviousBot(agent)) return res.status(204).end();
      const page = safePage(req.body && req.body.page);
      const visitorId = req.body && req.body.visitorId;
      const eventId = req.body && req.body.eventId;
      if (!page || !validUuid(visitorId) || !validUuid(eventId)) return res.status(204).end();
      const ownHost = String(req.get('host') || '').split(':')[0].toLowerCase();
      const ref = sourceFromReferrer(req.body && req.body.referrer, ownHost);
      const location = await visitorLocation(req);
      await analytics.insert({
        event_id: eventId,
        visitor_id: visitorId,
        visited_at: new Date().toISOString(),
        page,
        traffic_source: ref.source,
        referrer_host: ref.host,
        device_type: deviceFromAgent(agent),
        country: location.country,
        city: location.city
      });
      res.status(202).json({ accepted: true });
    } catch (error) {
      // Analytics must never interrupt the visitor's page. Do not log request metadata or IP addresses.
      console.error('Analytics event could not be saved:', error.message);
      res.status(202).json({ accepted: false });
    }
  });

  router.get('/admin/analytics', requireAdmin, async (req, res) => {
    const range = dateRange(req.query);
    if (!range) return res.status(400).json({ error: 'Choose a valid date range (maximum 366 days).' });
    if (!analytics.enabled) return res.status(503).json({ error: 'Analytics database is not configured. Run the analytics SQL and confirm Supabase environment settings.' });
    try {
      const duration = range.end.getTime() - range.start.getTime();
      const previousStart = new Date(range.start.getTime() - duration);
      const [rows, previousRows] = await Promise.all([
        analytics.read(range.from, range.to),
        analytics.read(previousStart.toISOString(), range.from)
      ]);
      res.json(summarize(rows, previousRows, range.from, range.to, range.offset));
    } catch (error) {
      console.error('Owner analytics report failed:', error.message);
      res.status(503).json({ error: 'Could not load analytics right now. Please try again.' });
    }
  });

  router.get('/admin/analytics.csv', requireAdmin, async (req, res) => {
    const range = dateRange(req.query);
    if (!range) return res.status(400).json({ error: 'Choose a valid date range (maximum 366 days).' });
    if (!analytics.enabled) return res.status(503).json({ error: 'Analytics database is not configured.' });
    try {
      const rows = await analytics.read(range.from, range.to);
      const columns = ['visited_at','visitor_id','page','traffic_source','referrer_host','device_type','country','city'];
      const lines = [columns.join(',')];
      rows.forEach((row) => lines.push(columns.map((key) => csvCell(row[key])).join(',')));
      res.type('text/csv').attachment('website-analytics-' + req.query.from + '-to-' + req.query.to + '.csv').send(lines.join('\r\n'));
    } catch (error) {
      console.error('Analytics CSV export failed:', error.message);
      res.status(503).json({ error: 'Could not export analytics right now.' });
    }
  });

  return router;
}

module.exports = { createAnalyticsRouter };

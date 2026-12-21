'use strict';

const crypto = require('crypto');

function createAnalytics(env = process.env) {
  const base = (env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const key = (env.SUPABASE_SERVICE_KEY || '').trim();
  const enabled = !!(base && key);
  const auth = () => ({ apikey: key, ...(key.startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}) });

  async function request(path, options = {}) {
    if (!enabled) throw new Error('Analytics storage is not configured. Connect Supabase first.');
    const response = await fetch(base + path, {
      ...options,
      signal: AbortSignal.timeout(12000),
      headers: { ...auth(), ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) }
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error('Analytics database request failed (' + response.status + '). ' + detail.slice(0, 240));
    }
    return response.status === 204 ? null : response.json().catch(() => null);
  }

  async function insert(event) {
    return request('/rest/v1/website_analytics?on_conflict=event_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify([event])
    });
  }

  async function prune() {
    if (!enabled) return;
    const cutoff = new Date(Date.now() - 365 * 86400000).toISOString();
    await request('/rest/v1/website_analytics?visited_at=lt.' + encodeURIComponent(cutoff), {
      method: 'DELETE', headers: { Prefer: 'return=minimal' }
    });
  }

  async function read(from, to) {
    const fields = 'event_id,visitor_id,visited_at,page,traffic_source,referrer_host,device_type,country,city';
    const rows = [];
    for (let offset = 0; offset < 50000; offset += 1000) {
      const query = '/rest/v1/website_analytics?select=' + fields
        + '&visited_at=gte.' + encodeURIComponent(from)
        + '&visited_at=lt.' + encodeURIComponent(to)
        + '&order=visited_at.asc&limit=1000&offset=' + offset;
      const batch = await request(query);
      if (!Array.isArray(batch) || !batch.length) break;
      rows.push(...batch);
      if (batch.length < 1000) break;
    }
    return rows;
  }

  return { enabled, insert, read, prune };
}

function safePage(raw) {
  let value = String(raw || '').split('?')[0].split('#')[0].slice(0, 160);
  try { value = decodeURIComponent(value); } catch {}
  if (!value.startsWith('/') || value.startsWith('//') || /[\u0000-\u001f]/.test(value)) return null;
  if (value === '/admin' || value.startsWith('/admin/')) return null;
  if (value === '/') return '/';
  if (/^\/lessons(?:\/|$)/.test(value)) return '/lessons';
  const known = new Set(['/about','/services','/portfolio','/lessons','/booking','/privacy','/terms']);
  return known.has(value.replace(/\/$/, '')) ? value.replace(/\/$/, '') : null;
}

function sourceFromReferrer(raw, ownHost) {
  let host = '';
  try { const url = new URL(String(raw || '')); host = url.hostname.toLowerCase().replace(/^www\./, ''); } catch {}
  if (!host || host === ownHost || host.endsWith('.' + ownHost)) return { source: 'direct', host: null };
  if (/(^|\.)google\./.test(host) || host === 'google.com') return { source: 'google', host };
  if (/(^|\.)(facebook\.com|fb\.com|l\.facebook\.com)$/.test(host)) return { source: 'facebook', host };
  if (/(^|\.)linkedin\.com$/.test(host)) return { source: 'linkedin', host };
  return { source: 'referral', host };
}

function deviceFromAgent(agent) {
  const ua = String(agent || '').slice(0, 500);
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  if (/iPhone|iPod/i.test(ua)) return 'iphone';
  if (/Android/i.test(ua)) return 'android';
  if (/Windows NT|Macintosh|Mac OS X|X11|Linux x86_64/i.test(ua)) return 'desktop';
  return 'other';
}

function isObviousBot(agent) {
  return /(bot|crawler|spider|slurp|headless|preview|facebookexternalhit|whatsapp|telegrambot|discordbot|twitterbot|linkedinbot|google-inspectiontool|lighthouse|pagespeed)/i.test(String(agent || ''));
}

function summarize(rows, previousRows, from, to, offset = 0) {
  const count = (items) => ({
    visitors: new Set(items.map((r) => r.visitor_id)).size,
    pageViews: items.length
  });
  const current = count(rows), previous = count(previousRows);
  const pct = (now, before) => before ? Math.round(((now - before) / before) * 100) : null;
  const days = [];
  const start = new Date(new Date(from).getTime() - offset * 60000), end = new Date(new Date(to).getTime() - offset * 60000);
  for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    const key = d.toISOString().slice(0, 10);
    days.push({ date: key, visitors: 0, pageViews: 0, _ids: new Set() });
  }
  const dayMap = new Map(days.map((d) => [d.date, d]));
  rows.forEach((r) => {
    const localDay = new Date(new Date(r.visited_at).getTime() - offset * 60000).toISOString().slice(0, 10);
    const day = dayMap.get(localDay);
    if (day) { day.pageViews += 1; day._ids.add(r.visitor_id); }
  });
  days.forEach((d) => { d.visitors = d._ids.size; delete d._ids; });
  const group = (key, metric = 'views') => {
    const map = new Map();
    rows.forEach((r) => {
      const label = (r[key] || (key === 'country' ? 'Unknown' : key === 'city' ? 'Unknown' : 'Other')).trim();
      if (!map.has(label)) map.set(label, { views: 0, visitors: new Set() });
      const entry = map.get(label);
      entry.views += 1;
      entry.visitors.add(r.visitor_id);
    });
    return [...map.entries()].map(([name, counts]) => ({ name, views: metric === 'visitors' ? counts.visitors.size : counts.views }))
      .sort((a,b) => b.views-a.views).slice(0, 12);
  };
  const cities = new Map();
  rows.forEach((r) => {
    const label = [r.city, r.country].filter(Boolean).join(', ') || 'Unknown';
    if (!cities.has(label)) cities.set(label, new Set());
    cities.get(label).add(r.visitor_id);
  });
  return {
    summary: { visitors: current.visitors, pageViews: current.pageViews, visitorsChange: pct(current.visitors, previous.visitors), pageViewsChange: pct(current.pageViews, previous.pageViews), previousVisitors: previous.visitors, previousPageViews: previous.pageViews },
    timeline: days.map(({date,visitors,pageViews}) => ({date,visitors,pageViews})),
    sources: group('traffic_source', 'visitors'),
    pages: group('page'),
    countries: group('country', 'visitors'),
    cities: [...cities.entries()].map(([name,ids])=>({name,views:ids.size})).sort((a,b)=>b.views-a.views).slice(0,12),
    devices: group('device_type', 'visitors')
  };
}

function csvCell(value) {
  let text = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

module.exports = { createAnalytics, safePage, sourceFromReferrer, deviceFromAgent, isObviousBot, summarize, csvCell };

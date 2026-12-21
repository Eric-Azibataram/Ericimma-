import React, { useEffect, useMemo, useState } from 'https://esm.sh/react@18.3.1';
import { createRoot } from 'https://esm.sh/react-dom@18.3.1/client?deps=react@18.3.1';
import {
  ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend
} from 'https://esm.sh/recharts@2.15.4?deps=react@18.3.1';

const h = React.createElement;
const number = (value) => new Intl.NumberFormat().format(Number(value || 0));
const localDate = (date) => {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
};
const today = () => localDate(new Date());
const daysAgo = (days) => { const d = new Date(); d.setDate(d.getDate() - days); return localDate(d); };
const percent = (value) => value === null || value === undefined ? 'No previous data' : (value > 0 ? '+' : '') + value + '% vs previous period';
const sourceNames = { google: 'Google', facebook: 'Facebook', linkedin: 'LinkedIn', direct: 'Direct', referral: 'Referrals' };
const pageNames = { '/': 'Home', '/about': 'About', '/services': 'Services', '/portfolio': 'Projects', '/lessons': 'Learning', '/booking': 'Consultation', '/privacy': 'Privacy', '/terms': 'Terms' };
const deviceNames = { android: 'Android phones', iphone: 'iPhones', tablet: 'Tablets', desktop: 'Desktops', other: 'Other / unknown' };

function SectionTitle({ eyebrow, title, note }) {
  return h('div', { className: 'analytics-report-title' },
    h('div', null, h('p', { className: 'eyebrow' }, eyebrow), h('h3', null, title)),
    note ? h('span', { className: 'analytics-note' }, note) : null
  );
}

function ReportList({ title, eyebrow, items, labelMap = {}, empty }) {
  const max = Math.max(1, ...items.map((item) => item.views));
  return h('section', { className: 'panel analytics-report-panel' },
    h(SectionTitle, { eyebrow, title }),
    items.length ? h('div', { className: 'analytics-rank-list' },
      ...items.map((item, index) => h('div', { className: 'analytics-rank-row', key: item.name },
        h('div', { className: 'analytics-rank-label' },
          h('span', { className: 'analytics-rank-index' }, String(index + 1).padStart(2, '0')),
          h('span', { className: 'analytics-rank-name', title: item.name }, labelMap[item.name] || item.name)
        ),
        h('div', { className: 'analytics-rank-value' }, number(item.views)),
        h('div', { className: 'analytics-rank-track' }, h('span', { style: { width: (item.views / max * 100) + '%' } }))
      ))
    ) : h('p', { className: 'analytics-empty-inline' }, empty || 'No data for this period.')
  );
}

function AnalyticsApp() {
  const [preset, setPreset] = useState('7d');
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [customOpen, setCustomOpen] = useState(false);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadReport() {
    setLoading(true); setError('');
    try {
      const query = new URLSearchParams({ from, to, tzOffset: String(new Date().getTimezoneOffset()) });
      const response = await fetch('/api/admin/analytics?' + query.toString(), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load website analytics.');
      setReport(data);
    } catch (e) { setError(e.message || 'Could not load website analytics.'); }
    finally { setLoading(false); }
  }

  useEffect(() => { loadReport(); }, [from, to]);
  useEffect(() => {
    const refresh = () => loadReport();
    window.addEventListener('analytics-refresh', refresh);
    return () => window.removeEventListener('analytics-refresh', refresh);
  }, [from, to]);

  function chooseRange(value) {
    const end = new Date();
    const start = new Date(end);
    if (value === 'today') start.setDate(end.getDate());
    else start.setDate(end.getDate() - (value === '7d' ? 6 : value === '30d' ? 29 : 89));
    setPreset(value); setCustomOpen(false); setFrom(localDate(start)); setTo(localDate(end));
  }

  function applyCustom() {
    if (!from || !to || from > to) { setError('Choose a valid start and end date.'); return; }
    const span = (new Date(to + 'T00:00:00Z') - new Date(from + 'T00:00:00Z')) / 86400000;
    if (span > 365) { setError('Choose a date range of 366 days or less.'); return; }
    setPreset('custom'); setCustomOpen(false); loadReport();
  }

  const exportUrl = useMemo(() => '/api/admin/analytics.csv?' + new URLSearchParams({ from, to, tzOffset: String(new Date().getTimezoneOffset()) }).toString(), [from, to]);
  const data = report || { summary: {}, timeline: [], sources: [], pages: [], countries: [], cities: [], devices: [] };
  const cards = [
    { label: 'Unique visitors', value: data.summary.visitors, change: data.summary.visitorsChange, icon: '◉' },
    { label: 'Page views', value: data.summary.pageViews, change: data.summary.pageViewsChange, icon: '▤' }
  ];
  const hasData = !loading && !error && ((data.summary.pageViews || 0) > 0 || (data.summary.previousPageViews || 0) > 0);

  return h('div', { className: 'analytics-app' },
    h('div', { className: 'section-intro analytics-intro' },
      h('p', { className: 'eyebrow' }, 'AUDIENCE & REACH'),
      h('h2', null, 'Website Analytics'),
      h('p', null, 'Understand how people discover and explore your consultancy website.')
    ),
    h('div', { className: 'analytics-toolbar' },
      h('div', { className: 'analytics-range-group', role: 'group', 'aria-label': 'Analytics date range' },
        ...[['today','Today'],['7d','7 days'],['30d','30 days'],['90d','90 days']].map(([key,label]) =>
          h('button', { key, type: 'button', className: 'analytics-range-btn' + (preset === key ? ' active' : ''), onClick: () => chooseRange(key) }, label)
        ),
        h('button', { type: 'button', className: 'analytics-range-btn' + (preset === 'custom' ? ' active' : ''), onClick: () => setCustomOpen(!customOpen) }, 'Custom')
      ),
      h('a', { className: 'btn sm analytics-export', href: exportUrl, download: true, 'aria-disabled': loading || !hasData ? 'true' : 'false' }, '↓ Export CSV')
    ),
    customOpen ? h('div', { className: 'analytics-custom-range panel' },
      h('label', null, 'From', h('input', { type: 'date', value: from, max: to || today(), onChange: (e) => setFrom(e.target.value) })),
      h('label', null, 'To', h('input', { type: 'date', value: to, min: from, max: today(), onChange: (e) => setTo(e.target.value) })),
      h('button', { type: 'button', className: 'btn sm', onClick: applyCustom }, 'Apply dates')
    ) : null,
    loading ? h('div', { className: 'analytics-loading', role: 'status' },
      h('div', { className: 'analytics-skeleton-row' }, h('span'), h('span')),
      h('div', { className: 'panel analytics-skeleton-chart' }, h('span')),
      h('p', null, 'Loading your website analytics…')
    ) : error ? h('div', { className: 'panel analytics-state analytics-error', role: 'alert' },
      h('span', { className: 'analytics-state-icon' }, '!'),
      h('h3', null, 'Analytics could not be loaded'),
      h('p', null, error),
      h('button', { className: 'btn sm', type: 'button', onClick: loadReport }, 'Try again')
    ) : !hasData ? h('div', { className: 'panel analytics-state' },
      h('span', { className: 'analytics-state-icon' }, '↗'),
      h('h3', null, 'Your visitor insights will appear here'),
      h('p', null, 'There are no recorded page views for this period yet. Once tracking is active and visitors browse your website, the reports will populate automatically.')
    ) : h(React.Fragment, null,
      h('div', { className: 'analytics-summary-grid' },
        ...cards.map((card) => h('article', { className: 'analytics-summary-card', key: card.label },
          h('div', { className: 'analytics-card-top' }, h('span', null, card.label), h('span', { className: 'analytics-card-icon' }, card.icon)),
          h('strong', null, number(card.value)),
          h('small', { className: card.change > 0 ? 'positive' : card.change < 0 ? 'negative' : '' }, percent(card.change))
        ))
      ),
      h('section', { className: 'panel analytics-chart-panel' },
        h(SectionTitle, { eyebrow: 'VISITOR ACTIVITY', title: 'Visitors over time', note: from + ' — ' + to }),
        h('div', { className: 'analytics-chart' },
          h(ResponsiveContainer, { width: '100%', height: '100%' },
            h(LineChart, { data: data.timeline, margin: { top: 12, right: 12, left: -18, bottom: 0 } },
              h(CartesianGrid, { stroke: '#e9edf2', strokeDasharray: '4 5', vertical: false }),
              h(XAxis, { dataKey: 'date', tickFormatter: (v) => v.slice(5), tickLine: false, axisLine: false, tick: { fill: '#7c8798', fontSize: 11 } }),
              h(YAxis, { allowDecimals: false, tickLine: false, axisLine: false, tick: { fill: '#7c8798', fontSize: 11 } }),
              h(Tooltip, { labelFormatter: (v) => 'Date: ' + v, formatter: (v, name) => [number(v), name === 'visitors' ? 'Visitors' : 'Page views'], contentStyle: { borderRadius: 10, border: '1px solid #e5e9ef', boxShadow: '0 8px 24px rgba(16,28,48,.08)' } }),
              h(Legend, { verticalAlign: 'top', align: 'right', iconType: 'circle', wrapperStyle: { fontSize: 12, paddingBottom: 14 } }),
              h(Line, { type: 'monotone', dataKey: 'visitors', name: 'Visitors', stroke: '#b18b4d', strokeWidth: 2.7, dot: false, activeDot: { r: 5 } }),
              h(Line, { type: 'monotone', dataKey: 'pageViews', name: 'Page views', stroke: '#243b5b', strokeWidth: 2.7, dot: false, activeDot: { r: 5 } })
            )
          )
        )
      ),
      h('div', { className: 'analytics-report-grid' },
        h(ReportList, { eyebrow: 'DISCOVERY', title: 'Traffic sources', items: data.sources, labelMap: sourceNames }),
        h(ReportList, { eyebrow: 'CONTENT', title: 'Most visited pages', items: data.pages, labelMap: pageNames }),
        h(ReportList, { eyebrow: 'GEOGRAPHY', title: 'Visitor countries', items: data.countries }),
        h(ReportList, { eyebrow: 'GEOGRAPHY', title: 'Visitor cities', items: data.cities }),
        h(ReportList, { eyebrow: 'DEVICES', title: 'Devices', items: data.devices, labelMap: deviceNames })
      )
    ),
    h('p', { className: 'analytics-footnote' }, 'Visitor counts use a random first-party browser identifier. Location is approximate and shown only when available. Owner sessions and obvious bots are excluded.')
  );
}

const rootElement = document.getElementById('analyticsRoot');
function mountAnalytics() {
  if (!rootElement) return;
  if (window.__analyticsMounted) { window.dispatchEvent(new Event('analytics-refresh')); return; }
  fetch('/api/admin/session', { credentials: 'same-origin' })
    .then((response) => response.json())
    .then((session) => {
      if (session.authenticated && !window.__analyticsMounted) {
        createRoot(rootElement).render(h(AnalyticsApp));
        window.__analyticsMounted = true;
      }
    })
    .catch(() => {});
}
if (rootElement) {
  window.addEventListener('owner-dashboard-ready', mountAnalytics);
  mountAnalytics();
}

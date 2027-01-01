(function () {
  'use strict';
  document.documentElement.classList.add('js'); // lets animations start hidden only when scripts work
  // Installable consultancy app (PWA). Keep private/admin and paid lesson routes out of offline caches.
  if (location.pathname.indexOf('/admin') !== 0) {
    if (!document.querySelector('link[rel="manifest"]')) {
      var manifestLink = document.createElement('link'); manifestLink.rel = 'manifest'; manifestLink.href = '/manifest.webmanifest'; document.head.appendChild(manifestLink);
    }
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
    }
    var installPromptEvent = null, installKey = 'ea-consultancy-install-dismissed-v1';
    var installStyle = document.createElement('link'); installStyle.rel = 'stylesheet'; installStyle.href = '/css/pwa.css'; document.head.appendChild(installStyle);
    function showInstallBanner() {
      if (!installPromptEvent || window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) return;
      try { if (localStorage.getItem(installKey) === '1') return; } catch (e) {}
      if (document.getElementById('pwaInstallBanner')) return;
      var banner = document.createElement('aside'); banner.id = 'pwaInstallBanner'; banner.className = 'pwa-install-banner'; banner.setAttribute('aria-label', 'Install this website as an app');
      var copy = document.createElement('div'); copy.className = 'pwa-install-copy';
      var heading = document.createElement('strong'); heading.textContent = 'Install Eric Azibataram Consultancy';
      var detail = document.createElement('span'); detail.textContent = 'Add the app to your home screen for quick access.';
      copy.appendChild(heading); copy.appendChild(detail);
      var actions = document.createElement('div'); actions.className = 'pwa-install-actions';
      var install = document.createElement('button'); install.type = 'button'; install.className = 'pwa-install-button'; install.textContent = 'Install';
      install.addEventListener('click', async function () { if (!installPromptEvent) return; installPromptEvent.prompt(); try { await installPromptEvent.userChoice; } catch (e) {} installPromptEvent = null; banner.remove(); });
      var later = document.createElement('button'); later.type = 'button'; later.className = 'pwa-install-dismiss'; later.textContent = 'Not now';
      later.addEventListener('click', function () { try { localStorage.setItem(installKey, '1'); } catch (e) {} banner.remove(); });
      actions.appendChild(install); actions.appendChild(later); banner.appendChild(copy); banner.appendChild(actions); document.body.appendChild(banner);
    }
    window.addEventListener('beforeinstallprompt', function (event) { event.preventDefault(); installPromptEvent = event; showInstallBanner(); });
    window.addEventListener('appinstalled', function () { installPromptEvent = null; var banner = document.getElementById('pwaInstallBanner'); if (banner) banner.remove(); });
  }
  // Mobile menu
  var btn = document.getElementById('menuBtn'), links = document.getElementById('navLinks');
  if (btn && links) {
    btn.addEventListener('click', function (e) { e.stopPropagation(); links.classList.toggle('open'); btn.setAttribute('aria-expanded', links.classList.contains('open')); });
    document.addEventListener('click', function () { links.classList.remove('open'); });
  }

  // Small helpers shared by every page (all output goes through textContent => no XSS)
  window.$ = function (sel, root) { return (root || document).querySelector(sel); };
  window.h = function (tag, props, children) {
    var el = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'text') el.textContent = props[k]; else if (k === 'class') el.className = props[k]; else el.setAttribute(k, props[k]);
    });
    (children || []).forEach(function (c) { el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  };
  window.api = async function (url, opts) {
    opts = opts || {};
    var headers = Object.assign({}, opts.headers);
    if (opts.body) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(opts.body); }
    var res = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts, { headers: headers }));
    var data = {}; try { data = await res.json(); } catch (e) {}
    if (!res.ok) { var err = new Error(data.error || 'Something went wrong.'); err.status = res.status; throw err; }
    return data;
  };
  window.notice = function (box, kind, msg) {
    box.className = 'notice ' + kind; box.textContent = msg; box.classList.remove('hidden');
  };
  window.fmtDate = function (iso) {
    try { return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (e) { return ''; }
  };
  window.naira = function (n) { return '\u20A6' + Number(n).toLocaleString('en-NG'); };
  window.renderPosts = function (container, posts) {
    container.textContent = '';
    if (!posts.length) { container.appendChild(h('p', { class: 'muted', text: 'Nothing posted yet. Check back soon!' })); return; }
    posts.forEach(function (p) {
      var paid = p.price > 0;
      var kids = [h('h3', { text: p.title }), h('time', { text: fmtDate(p.createdAt) + (paid ? '  \u2022  Paid lesson' : '') }),
        h('p', { text: p.content.length > 280 ? p.content.slice(0, 280) + '...' : p.content }),
        h('a', { class: 'btn sm mt12', href: '/lesson?id=' + encodeURIComponent(p.id), text: paid ? 'Unlock for ' + naira(p.price) : 'Read lesson' })];
      container.appendChild(h('article', { class: 'post' }, kids));
    });
  };

  // Public images are page-specific; optional captions are stored with each image.
  if (location.pathname.indexOf('/admin') !== 0 && document.querySelector('[data-slot]')) {
    api('/api/images').then(function (imgs) {
      document.querySelectorAll('[data-slot]').forEach(function (box) {
        var im = imgs[box.getAttribute('data-slot')];
        if (!im || !im.src) return;
        box.textContent = '';
        box.appendChild(h('img', { src: im.src, alt: im.alt || 'Profile photograph', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
        if (im.caption) box.appendChild(h('figcaption', { class: 'managed-image-caption', text: im.caption }));
        box.classList.remove('hidden');
      });
    }).catch(function () {});
  }

  // Floating WhatsApp button (shown only if WHATSAPP_NUMBER is configured on the server)
  if (location.pathname.indexOf('/admin') !== 0) {
    api('/api/config').then(function (c) {
      if (c.whatsapp) document.body.appendChild(h('a', { class: 'wa', href: 'https://wa.me/' + c.whatsapp, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Chat on WhatsApp', text: 'Chat on WhatsApp' }));
    }).catch(function () {});
  }

  // Contact details and availability set in the admin (shown in the footer and the home page contact block)
  if (location.pathname.indexOf('/admin') !== 0) {
    api('/api/site').then(function (site) {
      window.__site = site; document.dispatchEvent(new CustomEvent('site-loaded', { detail: site }));
      var phone = site.phone || (site.whatsapp ? '+' + site.whatsapp : '');
      function setLink(sel, val, href) { document.querySelectorAll(sel).forEach(function (a) { a.textContent = val; a.setAttribute('href', href); }); }
      if (phone) { setLink('[data-site=phone]', phone, 'tel:' + phone.replace(/[^\d+]/g, '')); ['fPhoneRow', 'phoneRow'].forEach(function (id) { var r = document.getElementById(id); if (r) r.classList.remove('hidden'); }); }
      if (site.email) { setLink('[data-site=email]', site.email, 'mailto:' + site.email); ['fEmailRow', 'emailRow'].forEach(function (id) { var r = document.getElementById(id); if (r) r.classList.remove('hidden'); }); }
      if (site.hours && site.hours.length) {
        [['fHours', 'fHoursList'], ['hoursBlock', 'hoursList']].forEach(function (pair) {
          var box = document.getElementById(pair[0]), ul = document.getElementById(pair[1]); if (!box || !ul) return;
          ul.textContent = ''; site.hours.forEach(function (l) { ul.appendChild(h('li', { text: l })); }); box.classList.remove('hidden');
        });
      }
    }).catch(function () {});
  }

  // First-party page-view tracking. Respect common Do Not Track signals and expire browser IDs after 12 months.
  var doNotTrack = navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.msDoNotTrack === '1';
  if (!document.body.classList.contains('admin-page') && location.pathname.indexOf('/admin') !== 0 && !doNotTrack) {
    try {
      var analyticsVisitorId = localStorage.getItem('ea_analytics_visitor_v1');
      var analyticsVisitorCreated = Number(localStorage.getItem('ea_analytics_visitor_created_v1') || 0);
      var analyticsIdExpired = !Number.isFinite(analyticsVisitorCreated) || !analyticsVisitorCreated || Date.now() - analyticsVisitorCreated > 365 * 24 * 60 * 60 * 1000;
      if (!analyticsVisitorId || analyticsIdExpired) {
        analyticsVisitorId = window.crypto && window.crypto.randomUUID
          ? window.crypto.randomUUID()
          : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
              var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
            });
        localStorage.setItem('ea_analytics_visitor_v1', analyticsVisitorId);
        localStorage.setItem('ea_analytics_visitor_created_v1', String(Date.now()));
      }
      var analyticsPage = location.pathname || '/';
      var analyticsEventId = window.crypto && window.crypto.randomUUID
        ? window.crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
          });
      fetch('/api/analytics/track', {
        method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page: analyticsPage, visitorId: analyticsVisitorId, eventId: analyticsEventId, referrer: (function () {
          try {
            var saved = sessionStorage.getItem('ea_analytics_entry_referrer') || '';
            var savedAt = Number(sessionStorage.getItem('ea_analytics_entry_time') || 0);
            var current = document.referrer ? new URL(document.referrer) : null;
            var currentHost = current ? current.hostname.toLowerCase() : '';
            var ownHost = location.hostname.toLowerCase();
            var isInternal = currentHost && (currentHost === ownHost || currentHost.endsWith('.' + ownHost));
            if (current && !isInternal) {
              saved = current.origin;
              sessionStorage.setItem('ea_analytics_entry_referrer', saved);
              sessionStorage.setItem('ea_analytics_entry_time', String(Date.now()));
              return saved;
            }
            if (saved && Date.now() - savedAt < 30 * 60 * 1000) return saved;
            sessionStorage.removeItem('ea_analytics_entry_referrer');
            sessionStorage.removeItem('ea_analytics_entry_time');
          } catch (e) {}
          return '';
        })() })
      }).catch(function () {});
    } catch (e) { /* Tracking is optional and must never interrupt the website. */ }
  }

  // Footer subscribe form (present on every public page)
  var sub = document.getElementById('subscribeForm');
  if (sub) sub.addEventListener('submit', async function (e) {
    e.preventDefault();
    var box = document.getElementById('subMsg'), b = sub.querySelector('button');
    b.disabled = true;
    try {
      var d = await api('/api/subscribe', { method: 'POST', body: { email: sub.email.value, consent: sub.consent.checked, website: sub.website.value } });
      sub.reset(); notice(box, 'ok', d.message || 'Subscribed!');
    } catch (err) { notice(box, 'err', err.message); }
    b.disabled = false;
  });
})();

(function () {
  'use strict';
  var csrf = '', timer = null;
  var loginView = $('#loginView'), dashView = $('#dashView'), dashMsg = $('#dashMsg');
  function call(url, method, body) {
    return api(url, { method: method, body: body, headers: { 'X-CSRF-Token': csrf } }).catch(function (e) {
      if (e.status === 401) showLogin();
      throw e;
    });
  }
  function showLogin() { clearInterval(timer); dashView.classList.add('hidden'); loginView.classList.remove('hidden'); }
  function showDash() { loginView.classList.add('hidden'); dashView.classList.remove('hidden'); buildSlots(); load(); clearInterval(timer); timer = setInterval(load, 20000); }
  function cell(text, cls) { return h('td', { class: cls || '', text: text }); }
  function btn(label, cls, fn) { var iconOnly = label === 'Delete' || label === 'Remove'; var b = h('button', { class: 'btn sm ' + (cls || '') + (iconOnly ? ' icon-delete' : ''), type: 'button', text: iconOnly ? '×' : label, 'aria-label': iconOnly ? label : label, title: iconOnly ? label : '' }); b.addEventListener('click', fn); return b; }
  function fail(e) { notice(dashMsg, 'err', e.message); }


  var SLOTS = [
    { id: 'profile', label: 'Profile / bio photo', help: 'Shows at the top of the Home page and on your About page.' },
    { id: 'home-banner', label: 'Home page banner', help: 'A wide picture under the Home page headline (for example you at work).' },
    { id: 'about-extra', label: 'Second About photo', help: 'A second picture on the About page, under your profile photo.' }
  ];
  // Shrink phone photos before upload so pages load fast and data is saved.
  function shrink(file, maxDim) {
    function draw(src, w, h0) {
      var max = maxDim || 1600, r = Math.min(1, max / Math.max(w, h0));
      var c = document.createElement('canvas'); c.width = Math.round(w * r); c.height = Math.round(h0 * r);
      var ctx = c.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height); // white behind transparent PNGs
      ctx.drawImage(src, 0, 0, c.width, c.height);
      return new Promise(function (resolve, reject) {
        c.toBlob(function (bl) { bl ? resolve(bl) : reject(new Error('Could not read that picture.')); }, 'image/jpeg', 0.85);
      });
    }
    if (window.createImageBitmap) {
      return createImageBitmap(file).then(function (bmp) { return draw(bmp, bmp.width, bmp.height); })
        .catch(function () { throw new Error('Could not read that picture. Try a JPG or PNG.'); });
    }
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () { draw(img, img.width, img.height).then(resolve, reject); };
        img.onerror = function () { reject(new Error('Could not read that picture.')); };
        img.src = fr.result;
      };
      fr.onerror = function () { reject(new Error('Could not read that picture.')); };
      fr.readAsDataURL(file);
    });
  }
  function uploadRequest(url, headers, file, label) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest(), wrap = document.getElementById('uploadProgress');
      var bar = document.getElementById('uploadProgressBar'), value = document.getElementById('uploadProgressValue'), title = document.getElementById('uploadProgressLabel');
      xhr.open('PUT', url); xhr.withCredentials = true;
      Object.keys(headers).forEach(function (key) { xhr.setRequestHeader(key, headers[key]); });
      if (wrap) wrap.classList.remove('hidden');
      if (title) title.textContent = label || 'Uploading file…';
      xhr.upload.onprogress = function (e) {
        if (!e.lengthComputable) return;
        var pct = Math.round(e.loaded / e.total * 100);
        if (bar) bar.style.width = pct + '%'; if (value) value.textContent = pct + '%';
      };
      xhr.onload = function () {
        var data = {}; try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
        if (xhr.status < 200 || xhr.status >= 300) { if (wrap) wrap.classList.add('hidden'); reject(new Error(data.error || 'Upload failed.')); return; }
        if (bar) bar.style.width = '100%'; if (value) value.textContent = '100%';
        if (wrap) setTimeout(function () { wrap.classList.add('hidden'); if (bar) bar.style.width = '0%'; }, 700);
        resolve(data);
      };
      xhr.onerror = function () { if (wrap) wrap.classList.add('hidden'); reject(new Error('Network error while uploading. Please try again.')); };
      xhr.send(file);
    });
  }
  function uploadBlob(blob) {
    return uploadRequest('/api/admin/upload', { 'Content-Type': 'image/jpeg', 'X-CSRF-Token': csrf }, blob, 'Uploading image…');
  }
  function buildSlots() {
    var wrap = $('#picSlots'); wrap.textContent = '';
    api('/api/images').then(function (imgs) {
      SLOTS.forEach(function (sl) {
        var cur = imgs[sl.id], file = h('input', { type: 'file', accept: 'image/*' }), link = h('input', { type: 'url', placeholder: 'https://... (optional link instead)', maxlength: '600' });
        var alt = h('input', { maxlength: '150', placeholder: 'Short description of the picture', value: cur && cur.alt ? cur.alt : '' });
        var save = h('button', { class: 'btn sm', type: 'button', text: 'Save picture' });
        var rm = h('button', { class: 'btn sm danger', type: 'button', text: 'Remove' });
        save.addEventListener('click', async function () {
          save.disabled = true;
          try {
            var src = link.value.trim();
            if (file.files[0]) src = (await uploadBlob(await shrink(file.files[0]))).src;
            if (!src) throw new Error('Choose a picture or paste a link first.');
            await call('/api/admin/images/' + sl.id, 'PUT', { src: src, alt: alt.value });
            notice(dashMsg, 'ok', 'Picture saved. Refresh your site to see it.'); buildSlots();
          } catch (e) { fail(e); }
          save.disabled = false;
        });
        rm.addEventListener('click', function () { if (confirm('Remove this picture from your website?')) call('/api/admin/images/' + sl.id, 'DELETE').then(buildSlots).catch(fail); });
        var kids = [h('strong', { text: sl.label }), h('p', { class: 'muted', text: sl.help })];
        if (cur && cur.src) kids.push(h('img', { src: cur.src, alt: '' }));
        kids.push(h('div', { class: 'stack' }, [h('div', {}, [h('label', { text: 'Upload from phone or computer' }), file]), h('div', {}, [h('label', { text: 'Or picture link' }), link]),
          h('div', {}, [h('label', { text: 'Description' }), alt]), h('div', { class: 'row-actions' }, cur && cur.src ? [save, rm] : [save])]));
        wrap.appendChild(h('div', { class: 'pic-row' }, kids));
      });
    }).catch(function () {});
  }

  function who(b) {
    var kids = [h('strong', { text: b.name }), h('br'), (/^[\w.+\-]+@[\w.\-]+$/.test(b.email) ? h('a', { href: 'mailto:' + b.email, text: b.email }) : h('span', { text: b.email }))];
    if (b.phone) {
      kids.push(h('br'), h('span', { text: b.phone + '  ' }));
      var d = b.phone.replace(/\D/g, '');
      if (d.length === 11 && d.charAt(0) === '0') d = '234' + d.slice(1); // Nigerian number written as 0815...
      if (d.length >= 8 && d.length <= 15) kids.push(h('a', { href: 'https://wa.me/' + d, target: '_blank', rel: 'noopener noreferrer', text: 'Open WhatsApp' }));
    }
    return kids;
  }
  var mailWarned = false, storeWarned = false, settingsFilled = false;
  async function load() {
    try {
      var d = await call('/api/admin/data', 'GET');
      var mailStatus = document.getElementById('mailStatus');
      if (mailStatus) { mailStatus.textContent = d.mail && d.mail.enabled ? 'Configured' : 'Action needed'; mailStatus.style.background = d.mail && d.mail.enabled ? '#e7f5ed' : '#f4eddf'; mailStatus.style.color = d.mail && d.mail.enabled ? '#286746' : '#81622d'; var setup = document.querySelector('.setup-panel'); if (setup) setup.classList.toggle('hidden', !!(d.mail && d.mail.enabled)); }
      renderOverview(d);
      if (d.storageWarning && !storeWarned) { storeWarned = true; notice(dashMsg, 'err', 'WARNING: your bookings and lessons are saved in temporary files and will be erased when the site restarts. Connect Supabase (see the README) or attach a Render disk.'); }
      if (d.mail && d.mail.enabled) mailWarned = false;
      $('#sBook').textContent = d.bookings.length;
      $('#sNew').textContent = d.bookings.filter(function (b) { return b.status === 'new'; }).length;
      $('#sSub').textContent = d.subscribers.length; $('#sPost').textContent = d.posts.length;

      var bb = $('#bookBody'); bb.textContent = '';
      d.bookings.slice().reverse().forEach(function (b) {
        var sel = h('select', {}, ['new', 'confirmed', 'done'].map(function (s) { var o = h('option', { value: s, text: s }); if (s === b.status) o.selected = true; return o; }));
        sel.addEventListener('change', function () { call('/api/admin/bookings/' + b.id, 'PATCH', { status: sel.value }).then(load).catch(fail); });
        bb.appendChild(h('tr', {}, [
          cell(fmtDate(b.createdAt) + (b.preferredDate ? ' (wants ' + b.preferredDate + ')' : '')),
          h('td', {}, who(b)),
          cell(b.service), cell(b.details, 'wrap'), h('td', {}, [sel]),
          h('td', {}, [btn('Delete', 'danger', function () { if (confirm('Delete this booking?')) call('/api/admin/bookings/' + b.id, 'DELETE').then(load).catch(fail); })])
        ]));
      });
      if (!d.bookings.length) bb.appendChild(h('tr', {}, [h('td', { colspan: 6, text: 'No bookings yet.' })]));

      var pb = $('#postBody'); pb.textContent = '';
      d.posts.forEach(function (p) {
        pb.appendChild(h('tr', {}, [cell(fmtDate(p.createdAt)), cell(p.title + (p.price > 0 ? '  (' + naira(p.price) + ')' : '') + (p.file ? '  [file: ' + p.file.name + ']' : '')),
          h('td', {}, [btn('Delete', 'danger', function () { if (confirm('Delete this post?')) call('/api/admin/posts/' + p.id, 'DELETE').then(load).catch(fail); })])]));
      });
      var paidOrders = d.orders.filter(function (o) { return o.status === 'paid'; });
      $('#sRev').textContent = naira(paidOrders.reduce(function (t, o) { return t + o.amount; }, 0));
      var ob = $('#ordBody'); ob.textContent = '';
      d.orders.slice().reverse().forEach(function (o) {
        ob.appendChild(h('tr', {}, [cell(fmtDate(o.createdAt)), cell(o.title), cell(o.email), cell(naira(o.amount)), cell(o.status)]));
      });
      if (!d.orders.length) ob.appendChild(h('tr', {}, [h('td', { colspan: 5, text: 'No lesson sales yet.' })]));

      if (!settingsFilled && d.settings) {
        settingsFilled = true; var st = d.settings;
        for (var i = 0; i < 4; i++) { var row = (st.stats || [])[i] || {}; $('#st' + i + 'v').value = row.value || ''; $('#st' + i + 'l').value = row.label || ''; }
        $('#sPhone').value = st.phone || ''; $('#sEmail').value = st.email || ''; $('#sHours').value = st.hours || '';
      }
      var tb = $('#tstBody'); tb.textContent = '';
      (d.testimonials || []).forEach(function (t) {
        tb.appendChild(h('tr', {}, [cell(t.name + (t.role ? ' (' + t.role + ')' : '')), cell(t.quote, 'wrap'),
          h('td', {}, [btn('Delete', 'danger', function () { if (confirm('Delete this testimonial?')) call('/api/admin/testimonials/' + t.id, 'DELETE').then(load).catch(fail); })])]));
      });
      if (!(d.testimonials || []).length) tb.appendChild(h('tr', {}, [h('td', { colspan: 3, text: 'No testimonials yet.' })]));

      var sv = $('#svcBody'); sv.textContent = '';
      d.services.forEach(function (x) {
        var inp = h('input', { type: 'number', min: '0', value: String(x.price) });
        sv.appendChild(h('tr', {}, [cell(x.name), h('td', {}, [inp]),
          h('td', {}, [h('div', { class: 'row-actions' }, [
            btn('Save price', '', function () { call('/api/admin/services/' + x.id, 'PATCH', { price: inp.value }).then(function () { notice(dashMsg, 'ok', 'Price saved.'); load(); }).catch(fail); }),
            btn('Delete', 'danger', function () { if (confirm('Delete this service?')) call('/api/admin/services/' + x.id, 'DELETE').then(load).catch(fail); })])])]));
      });
      var po = $('#porBody'); po.textContent = '';
      d.portfolio.forEach(function (x) {
        var first = h('td', {}, x.image ? [h('img', { class: 'thumb', src: x.image, alt: '', referrerpolicy: 'no-referrer' }), h('span', { text: x.title || '(picture)' })] : [h('span', { text: x.title })]);
        po.appendChild(h('tr', {}, [first, cell(x.category || ''),
          h('td', {}, [btn('Delete', 'danger', function () { if (confirm('Delete this project?')) call('/api/admin/portfolio/' + x.id, 'DELETE').then(load).catch(fail); })])]));
      });
      if (!d.portfolio.length) po.appendChild(h('tr', {}, [h('td', { colspan: 3, text: 'No projects yet. Add your best work above.' })]));

      var sb = $('#subBody'); sb.textContent = '';
      d.subscribers.forEach(function (s) {
        sb.appendChild(h('tr', {}, [cell(s.email), cell(fmtDate(s.createdAt)),
          h('td', {}, [btn('Remove', 'danger', function () { if (confirm('Remove this subscriber?')) call('/api/admin/subscribers/' + s.id, 'DELETE').then(load).catch(fail); })])]));
      });
      if (!d.subscribers.length) sb.appendChild(h('tr', {}, [h('td', { colspan: 3, text: 'No subscribers yet.' })]));
    } catch (e) { /* handled in call() */ }
  }

  $('#loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    try {
      var d = await api('/api/admin/login', { method: 'POST', body: { password: $('#pw').value } });
      csrf = d.csrf; $('#pw').value = ''; showDash();
    } catch (err) { notice($('#loginMsg'), 'err', err.message); }
  });
  $('#logoutBtn').addEventListener('click', function () { call('/api/admin/logout', 'POST').finally(function () { csrf = ''; showLogin(); }); });
  $('#mailBtn').addEventListener('click', function () {
    call('/api/admin/test-email', 'POST').then(function (r) { notice(dashMsg, 'ok', 'Test email sent to ' + r.to + '. Check your inbox (and spam).'); }).catch(fail);
  });
  function uploadFile(f) {
    return uploadRequest('/api/admin/upload-file', { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrf, 'X-File-Name': encodeURIComponent(f.name) }, f, 'Uploading masterclass file…');
  }
  $('#postForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = $('#postForm').querySelector('button[type=submit]'); btn.disabled = true;
    try {
      var fileId = '', fileName = '', f = $('#pFile').files[0];
      if (f) { notice(dashMsg, 'ok', 'Uploading your file, please wait...'); var up = await uploadFile(f); fileId = up.fileId; fileName = up.name; }
      await call('/api/admin/posts', 'POST', { title: $('#pTitle').value, content: $('#pContent').value, price: $('#pPrice').value, premium: $('#pPremium').value, fileId: fileId, fileName: fileName });
      $('#postForm').reset(); notice(dashMsg, 'ok', 'Published!'); load();
    } catch (err) { fail(err); }
    btn.disabled = false;
  });
  $('#setForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var stats = []; for (var i = 0; i < 4; i++) stats.push({ value: $('#st' + i + 'v').value, label: $('#st' + i + 'l').value });
    call('/api/admin/settings', 'PUT', { stats: stats, phone: $('#sPhone').value, email: $('#sEmail').value, hours: $('#sHours').value })
      .then(function () { notice(dashMsg, 'ok', 'Saved. Refresh your home page to see it.'); }).catch(fail);
  });
  $('#tstForm').addEventListener('submit', function (e) {
    e.preventDefault();
    call('/api/admin/testimonials', 'POST', { quote: $('#tQuote').value, name: $('#tName').value, role: $('#tRole').value })
      .then(function () { $('#tstForm').reset(); notice(dashMsg, 'ok', 'Testimonial added.'); load(); }).catch(fail);
  });
  $('#svcForm').addEventListener('submit', function (e) {
    e.preventDefault();
    call('/api/admin/services', 'POST', { name: $('#sName').value, description: $('#sDesc').value, price: $('#sPrice').value, unit: $('#sUnit').value })
      .then(function () { $('#svcForm').reset(); notice(dashMsg, 'ok', 'Service added.'); load(); }).catch(fail);
  });
  $('#porForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = $('#porForm').querySelector('button[type=submit]'); btn.disabled = true;
    try {
      var files = [].slice.call($('#oFiles').files), title = $('#oTitle').value;
      var base = { category: $('#oCat').value, description: $('#oDesc').value, link: $('#oLink').value };
      if (files.length) {
        for (var i = 0; i < files.length; i++) {
          notice(dashMsg, 'ok', 'Uploading picture ' + (i + 1) + ' of ' + files.length + '...');
          var up = await uploadBlob(await shrink(files[i], 2000));
          await call('/api/admin/portfolio', 'POST', Object.assign({}, base, { title: files.length === 1 ? title : (title ? title + ' ' + (i + 1) : ''), image: up.src }));
        }
      } else {
        await call('/api/admin/portfolio', 'POST', Object.assign({}, base, { title: title, image: $('#oImgLink').value.trim() }));
      }
      $('#porForm').reset(); notice(dashMsg, 'ok', 'Added to your portfolio.'); load();
    } catch (err) { fail(err); }
    btn.disabled = false;
  });

  function openSection(name) {
    document.querySelectorAll('.admin-section').forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-panel') === name); });
    document.querySelectorAll('.nav-item').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-section') === name); });
    var active = document.querySelector('.nav-item[data-section="' + name + '"]');
    var title = document.getElementById('sectionTitle'); if (title) title.textContent = active ? active.textContent.trim() : 'Overview';
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.nav-item').forEach(function (b) { b.addEventListener('click', function () { openSection(b.getAttribute('data-section')); closeMobileNav(); }); });
  var menuBtn = document.getElementById('mobileMenuBtn'), sidebar = document.querySelector('.admin-sidebar'), navBackdrop = document.getElementById('adminNavBackdrop');
  function closeMobileNav() { if (sidebar) sidebar.classList.remove('mobile-open'); if (navBackdrop) navBackdrop.classList.remove('open'); if (menuBtn) menuBtn.setAttribute('aria-expanded','false'); }
  if (menuBtn) menuBtn.addEventListener('click', function () { var open = sidebar.classList.toggle('mobile-open'); if (navBackdrop) navBackdrop.classList.toggle('open',open); menuBtn.setAttribute('aria-expanded',String(open)); });
  if (navBackdrop) navBackdrop.addEventListener('click',closeMobileNav);

  document.querySelectorAll('[data-go]').forEach(function (b) { b.addEventListener('click', function () { openSection(b.getAttribute('data-go')); }); });
  document.querySelectorAll('[data-filter]').forEach(function (input) {
    input.addEventListener('input', function () {
      var body = document.getElementById(input.getAttribute('data-filter')); if (!body) return;
      var q = input.value.toLowerCase();
      Array.prototype.forEach.call(body.querySelectorAll('tr'), function (tr) { tr.hidden = q && tr.textContent.toLowerCase().indexOf(q) < 0; });
    });
  });
  var themeToggle = document.getElementById('themeToggle');
  try { if (localStorage.getItem('owner-admin-theme') === 'dark') document.body.classList.add('dark'); } catch (e) {}
  if (themeToggle) themeToggle.addEventListener('click', function () {
    document.body.classList.toggle('dark');
    try { localStorage.setItem('owner-admin-theme', document.body.classList.contains('dark') ? 'dark' : 'light'); } catch (e) {}
  });
  function renderOverview(d) {
    var chart = document.getElementById('salesChart'), feed = document.getElementById('activityFeed');
    if (!chart || !feed) return;
    var now = new Date(), months = [];
    for (var i = 5; i >= 0; i--) { var dt = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ key: dt.getFullYear() + '-' + String(dt.getMonth()+1).padStart(2,'0'), label: dt.toLocaleDateString(undefined,{month:'short'}), total: 0 }); }
    (d.orders || []).forEach(function (o) {
      if (o.status !== 'paid') return;
      var dt = new Date(o.createdAt), key = dt.getFullYear() + '-' + String(dt.getMonth()+1).padStart(2,'0');
      var m = months.find(function (x) { return x.key === key; }); if (m) m.total += Number(o.amount) || 0;
    });
    var max = Math.max.apply(null, months.map(function (m) { return m.total; }).concat([1]));
    chart.textContent = '';
    var bars = h('div', { class: 'chart-bars' });
    months.forEach(function (m) {
      var col = h('div', { class: 'chart-col' }), amount = h('span', { class: 'chart-amount', text: m.total ? naira(m.total) : '—' });
      var track = h('div', { class: 'chart-track' }), bar = h('div', { class: 'chart-bar' });
      bar.style.height = Math.max(3, Math.round(m.total / max * 100)) + '%'; track.appendChild(bar);
      col.appendChild(amount); col.appendChild(track); col.appendChild(h('small', { text: m.label })); bars.appendChild(col);
    });
    chart.appendChild(bars);
    var items = [];
    (d.bookings || []).slice().sort(function(a,b){return String(b.createdAt).localeCompare(String(a.createdAt));}).slice(0,3).forEach(function(b){items.push({date:b.createdAt,text:'New booking · '+b.name});});
    (d.orders || []).slice().sort(function(a,b){return String(b.createdAt).localeCompare(String(a.createdAt));}).slice(0,3).forEach(function(o){items.push({date:o.createdAt,text:(o.status==='paid'?'Lesson payment received · ':'Lesson order · ')+o.title});});
    (d.posts || []).slice(0,2).forEach(function(p){items.push({date:p.createdAt,text:'Published lesson · '+p.title});});
    items.sort(function(a,b){return String(b.date).localeCompare(String(a.date));}); feed.textContent='';
    items.slice(0,5).forEach(function(it){feed.appendChild(h('div',{class:'activity-item'},[h('span',{class:'activity-dot'}),h('div',{},[h('strong',{text:it.text}),h('small',{text:fmtDate(it.date)})])]));});
    if (!items.length) feed.appendChild(h('p',{class:'muted',text:'No recent activity yet. Your new bookings and sales will appear here.'}));
  }
  var projectFiles = document.getElementById('oFiles'), preview = document.getElementById('portfolioPreview');
  if (projectFiles && preview) projectFiles.addEventListener('change', function () {
    preview.textContent = '';
    Array.prototype.slice.call(projectFiles.files || []).slice(0,8).forEach(function(file){
      if (!/^image\//.test(file.type)) return;
      var url = URL.createObjectURL(file), img = h('img',{src:url,alt:file.name,title:file.name});
      img.addEventListener('load',function(){URL.revokeObjectURL(url);}); preview.appendChild(img);
    });
  });
  var idleTimer = null, idleLimit = 30 * 60 * 1000;
  function resetIdle() {
    clearTimeout(idleTimer);
    if (dashView.classList.contains('hidden')) return;
    idleTimer = setTimeout(function () {
      call('/api/admin/logout','POST').catch(function(){});
      csrf=''; showLogin(); notice(document.getElementById('loginMsg'),'err','Your session was locked after 30 minutes of inactivity. Please sign in again.');
    }, idleLimit);
  }
  ['pointerdown','keydown','touchstart','click'].forEach(function(evt){document.addEventListener(evt,resetIdle,{passive:true});});
  var originalShowDash = showDash;
  showDash = function(){ originalShowDash(); resetIdle(); };

  var baseNotice = notice, toastTimer = null;
  notice = function (box, kind, msg) { baseNotice(box, kind, msg); if (box === dashMsg) { box.classList.add('admin-toast'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { box.classList.add('hidden'); }, 4200); } };
  api('/api/admin/session').then(function (s) { if (s.authenticated) { csrf = s.csrf; showDash(); } else showLogin(); }).catch(showLogin);
})();

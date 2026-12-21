(function () {
  'use strict';
  var csrf = '', timer = null;
  var overviewRange = '6m', settingsDirty = false, scheduleDirty = false;
  var loginView = $('#loginView'), dashView = $('#dashView'), dashMsg = $('#dashMsg');
  function call(url, method, body) {
    return api(url, { method: method, body: body, headers: { 'X-CSRF-Token': csrf } }).catch(function (e) {
      if (e.status === 401) showLogin();
      throw e;
    });
  }
  function showLogin() { clearInterval(timer); dashView.classList.add('hidden'); loginView.classList.remove('hidden'); }
  function showDash() { loginView.classList.add('hidden'); dashView.classList.remove('hidden'); buildSlots(); load(); window.dispatchEvent(new Event('owner-dashboard-ready')); clearInterval(timer); timer = setInterval(load, 20000); }
  function cell(text, cls) { return h('td', { class: cls || '', text: text }); }
  function btn(label, cls, fn) { var iconOnly = label === 'Delete' || label === 'Remove'; var b = h('button', { class: 'btn sm ' + (cls || '') + (iconOnly ? ' icon-delete' : ''), type: 'button', text: iconOnly ? '×' : label, 'aria-label': iconOnly ? label : label, title: iconOnly ? label : '' }); b.addEventListener('click', fn); return b; }
  function fail(e) { notice(dashMsg, 'err', e.message); }


  var SLOTS = [
    { id: 'profile', label: 'Home page profile photo', help: 'Shown only at the top of the Home page.' },
    { id: 'home-banner', label: 'Home page banner', help: 'A wide picture under the Home page headline.' },
    { id: 'about-main', label: 'About page main photo', help: 'Shown only on About, with an editable caption.', caption: true },
    { id: 'about-gallery-1', label: 'About page gallery · Photo 1', help: 'Optional gallery photo. Add a short caption.', caption: true },
    { id: 'about-gallery-2', label: 'About page gallery · Photo 2', help: 'Optional gallery photo. Add a short caption.', caption: true },
    { id: 'about-gallery-3', label: 'About page gallery · Photo 3', help: 'Optional gallery photo. Add a short caption.', caption: true }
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
  var pictureUnsaved = false, pictureDirtySlots = {};
  function buildSlots() {
    var wrap = $('#picSlots'); wrap.textContent = '';
    api('/api/images').then(function (imgs) {
      SLOTS.forEach(function (sl) {
        var cur = imgs[sl.id], file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', 'aria-label': 'Choose ' + sl.label });
        var link = h('input', { type: 'url', placeholder: 'Paste an HTTPS image link instead', maxlength: '600' });
        var alt = h('input', { maxlength: '150', placeholder: 'Describe the picture for accessibility', value: cur && cur.alt ? cur.alt : '' });
        var caption = sl.caption ? h('input', { maxlength: '180', placeholder: 'Short public caption (optional)', value: cur && cur.caption ? cur.caption : '' }) : null;
        var preview = h('img', { class: 'picture-preview-image', src: cur && cur.src ? cur.src : '', alt: cur && cur.alt ? cur.alt : '' });
        var previewWrap = h('div', { class: 'picture-preview-wrap' }, cur && cur.src ? [preview] : [h('div', { class: 'picture-placeholder' }, [h('span', { text: 'EA' }), h('small', { text: 'No image saved' })])]);
        var status = h('span', { class: 'picture-save-state saved', text: cur && cur.src ? 'Saved' : 'Not set' });
        var save = h('button', { class: 'btn sm', type: 'button', text: 'Save picture', disabled: true });
        var rm = h('button', { class: 'btn sm secondary', type: 'button', text: 'Remove picture', disabled: !(cur && cur.src) });
        var objectUrl = '';
        var dirty = false;
        function markDirty() {
          dirty = true; pictureDirtySlots[sl.id] = true; pictureUnsaved = Object.keys(pictureDirtySlots).length > 0;
          status.textContent = 'Unsaved changes'; status.className = 'picture-save-state unsaved';
          save.disabled = false;
        }
        function setPreview(src) {
          previewWrap.textContent = '';
          if (src) {
            preview = h('img', { class: 'picture-preview-image', src: src, alt: alt.value || sl.label });
            previewWrap.appendChild(preview);
          } else {
            previewWrap.appendChild(h('div', { class: 'picture-placeholder' }, [h('span', { text: 'EA' }), h('small', { text: 'No image selected' })]));
          }
        }
        file.addEventListener('change', function () {
          var selected = file.files && file.files[0];
          if (!selected) return;
          if (!/^image\/(jpeg|png|webp|gif)$/.test(selected.type)) { file.value = ''; fail(new Error('Choose a JPG, PNG, WebP or GIF image.')); return; }
          if (selected.size > 20 * 1024 * 1024) { file.value = ''; fail(new Error('Choose an image smaller than 20 MB. It will be compressed before upload.')); return; }
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          objectUrl = URL.createObjectURL(selected); setPreview(objectUrl); link.value = ''; markDirty();
        });
        var zone = h('label', { class: 'picture-dropzone' }, [
          h('span', { class: 'upload-symbol', text: '↑' }),
          h('strong', { text: 'Drop an image here or tap to browse' }),
          h('small', { text: 'JPG, PNG, WebP or GIF · compressed before upload' }),
          file
        ]);
        zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('drag-active'); });
        zone.addEventListener('dragleave', function () { zone.classList.remove('drag-active'); });
        zone.addEventListener('drop', function (e) {
          e.preventDefault(); zone.classList.remove('drag-active');
          var dropped = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (!dropped) return;
          try { var transfer = new DataTransfer(); transfer.items.add(dropped); file.files = transfer.files; file.dispatchEvent(new Event('change')); }
          catch (err) { fail(new Error('Please tap the upload area to choose your image.')); }
        });
        link.addEventListener('input', function () { if (link.value.trim()) { file.value = ''; if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = ''; } setPreview(link.value.trim()); } markDirty(); });
        alt.addEventListener('input', function () { if (preview && preview.tagName === 'IMG') preview.alt = alt.value; markDirty(); });
        if (caption) caption.addEventListener('input', markDirty);
        save.addEventListener('click', async function () {
          save.disabled = true; status.textContent = 'Saving…'; status.className = 'picture-save-state saving';
          try {
            var src = link.value.trim() || (cur && cur.src) || '';
            if (file.files[0]) {
              var compressed = await shrink(file.files[0]);
              if (compressed.size > 6 * 1024 * 1024) throw new Error('This image is still too large after compression. Please choose another image.');
              src = (await uploadBlob(compressed)).src;
            }
            if (!src) throw new Error('Choose an image or paste an HTTPS image link first.');
            await call('/api/admin/images/' + sl.id, 'PUT', { src: src, alt: alt.value, caption: caption ? caption.value.trim() : '' });
            dirty = false; delete pictureDirtySlots[sl.id]; pictureUnsaved = Object.keys(pictureDirtySlots).length > 0;
            notice(dashMsg, 'ok', 'Picture saved successfully.');
            if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = ''; }
            if (preview) preview.src = src; rm.disabled = false; save.disabled = true;
            if (!pictureUnsaved) buildSlots();
          } catch (e) { status.textContent = 'Not saved'; status.className = 'picture-save-state unsaved'; save.disabled = false; fail(e); }
        });
        rm.addEventListener('click', function () {
          if (!cur || !cur.src || !confirm('Remove this picture from your website?')) return;
          rm.disabled = true;
          call('/api/admin/images/' + sl.id, 'DELETE').then(function () { delete pictureDirtySlots[sl.id]; pictureUnsaved = Object.keys(pictureDirtySlots).length > 0; notice(dashMsg, 'ok', 'Picture removed.'); buildSlots(); }).catch(function (e) { rm.disabled = false; fail(e); });
        });
        var card = h('article', { class: 'picture-manager-card' }, [
          h('div', { class: 'picture-card-heading' }, [h('div', {}, [h('strong', { text: sl.label }), h('p', { class: 'muted', text: sl.help })]), status]),
          previewWrap, zone,
          h('div', { class: 'picture-link-field' }, [h('label', { text: 'Or use an image link' }), link]),
          h('div', { class: 'picture-alt-field' }, [h('label', { text: 'Image description (alt text)' }), alt]),
          caption ? h('div', { class: 'picture-alt-field' }, [h('label', { text: 'Public caption' }), caption]) : h('div', { class: 'hidden' }),
          h('div', { class: 'row-actions picture-actions' }, [save, rm])
        ]);
        wrap.appendChild(card);
      });
    }).catch(function (e) { fail(e); });
  }
  window.addEventListener('beforeunload', function (e) {
    if (!pictureUnsaved && !settingsDirty) return;
    e.preventDefault(); e.returnValue = '';
  });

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
      window.__ownerAdminData = d;
      var mailStatus = document.getElementById('mailStatus');
      if (mailStatus) { mailStatus.textContent = d.mail && d.mail.enabled ? 'Configured' : 'Action needed'; mailStatus.style.background = d.mail && d.mail.enabled ? '#e7f5ed' : '#f4eddf'; mailStatus.style.color = d.mail && d.mail.enabled ? '#286746' : '#81622d'; var setup = document.querySelector('.setup-panel'); if (setup) setup.classList.toggle('hidden', !!(d.mail && d.mail.enabled)); }
      renderOverview(d);
      if (d.storageWarning && !storeWarned) { storeWarned = true; notice(dashMsg, 'err', 'WARNING: your bookings and lessons are saved in temporary files and will be erased when the site restarts. Connect Supabase (see the README) or attach a Render disk.'); }
      if (d.mail && d.mail.enabled) mailWarned = false;
      $('#sBook').textContent = d.bookings.length;
      $('#sNew').textContent = d.bookings.filter(function (b) { return b.status === 'new'; }).length;
      $('#sSub').textContent = d.subscribers.length; $('#sPost').textContent = d.posts.length;
      var subscriberCount = document.getElementById('subscriberCount'); if (subscriberCount) subscriberCount.textContent = d.subscribers.length.toLocaleString('en-NG');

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
        var titleCell = h('td', {}, [
          h('strong', { text: p.title }),
          h('div', { class: 'post-meta' }, [
            h('span', { class: 'status-pill ' + (p.price > 0 ? 'paid' : 'free'), text: p.price > 0 ? 'Paid' : 'Free' }),
            p.file ? h('span', { class: 'attachment-chip', text: '↳ ' + p.file.name }) : h('span', { class: 'muted', text: 'No attachment' })
          ])
        ]);
        var row = h('tr', { 'data-post-type': p.price > 0 ? 'paid' : 'free' }, [
          cell(fmtDate(p.createdAt)), titleCell,
          h('td', {}, [h('div', { class: 'row-actions' }, [
            btn('Edit', 'secondary', function () { editPost(p); }),
            btn('Delete', 'danger', function () { if (confirm('Delete this lesson? This cannot be undone.')) call('/api/admin/posts/' + p.id, 'DELETE').then(load).catch(fail); })
          ])])
        ]);
        pb.appendChild(row);
      });
      var paidOrders = d.orders.filter(function (o) { return o.status === 'paid'; });
      $('#sRev').textContent = naira(paidOrders.reduce(function (t, o) { return t + o.amount; }, 0));
      var ob = $('#ordBody'); ob.textContent = '';
      d.orders.slice().reverse().forEach(function (o) {
        ob.appendChild(h('tr', {}, [cell(fmtDate(o.createdAt)), cell(o.title), cell(o.email), cell(naira(o.amount)), h('td', {}, [h('span', { class: 'status-pill order-' + String(o.status || 'pending').toLowerCase(), text: o.status || 'Pending' })])]));
      });
      if (!d.orders.length) ob.appendChild(h('tr', {}, [h('td', { colspan: 5, text: 'No lesson sales yet.' })]));

      if (!settingsFilled && d.settings) {
        settingsFilled = true; var st = d.settings;
        for (var i = 0; i < 4; i++) { var row = (st.stats || [])[i] || {}; $('#st' + i + 'v').value = row.value || ''; $('#st' + i + 'l').value = row.label || ''; }
        $('#sPhone').value = st.phone || ''; $('#sEmail').value = st.email || ''; $('#sHours').value = st.hours || ''; renderWeeklySchedule(st.hours || ''); updateStatsPreview();
      }
      var tb = $('#tstBody'), pendingTb = $('#tstPendingBody'); tb.textContent = ''; pendingTb.textContent = '';
      var allTestimonials = d.testimonials || [], pendingTestimonials = allTestimonials.filter(function (t) { return t.status === 'pending'; });
      var approvedTestimonials = allTestimonials.filter(function (t) { return t.status !== 'pending' && t.status !== 'rejected'; });
      pendingTestimonials.forEach(function (t) {
        var actions = h('div', { class: 'row-actions' }, [
          btn('Approve', '', function () { call('/api/admin/testimonials/' + t.id, 'PATCH', { status: 'approved' }).then(load).catch(fail); }),
          btn('Edit', 'secondary', function () { editTestimonial(t); }),
          btn('Reject', 'danger', function () { if (confirm('Reject this submission? It will not appear publicly.')) call('/api/admin/testimonials/' + t.id, 'PATCH', { status: 'rejected' }).then(load).catch(fail); })
        ]);
        pendingTb.appendChild(h('tr', {}, [cell(t.name + (t.role ? ' · ' + t.role : '') + (t.project ? ' · ' + t.project : '')), cell(t.quote, 'wrap'), h('td', {}, [actions])]));
      });
      if (!pendingTestimonials.length) pendingTb.appendChild(h('tr', {}, [h('td', { colspan: 3, text: 'No pending submissions.' })]));
      approvedTestimonials.forEach(function (t) {
        var featured = h('input', { type: 'checkbox' }); featured.checked = t.featured !== false;
        featured.addEventListener('change', function () { call('/api/admin/testimonials/' + t.id, 'PATCH', { featured: featured.checked }).then(load).catch(fail); });
        var actions = h('div', { class: 'row-actions' }, [
          btn('Edit', 'secondary', function () { editTestimonial(t); }),
          btn('Delete', 'danger', function () { if (confirm('Delete this testimonial?')) call('/api/admin/testimonials/' + t.id, 'DELETE').then(load).catch(fail); })
        ]);
        tb.appendChild(h('tr', {}, [cell(t.name + (t.role ? ' · ' + t.role : '') + (t.project ? ' · ' + t.project : '')), h('td', { class: 'wrap' }, [h('p', { text: t.quote }), t.rating ? h('span', { class: 'testimonial-stars', text: '★'.repeat(Math.max(1, Math.min(5, Number(t.rating)))) }) : h('span', {})]), h('td', {}, [featured]), h('td', {}, [actions])]));
      });
      if (!approvedTestimonials.length) tb.appendChild(h('tr', {}, [h('td', { colspan: 4, text: 'No approved testimonials yet.' })]));

      var sv = $('#svcBody'); sv.textContent = '';
      d.services.forEach(function (x) {
        var inp = h('input', { type: 'number', min: '0', value: String(x.price) });
        sv.appendChild(h('tr', {}, [cell(x.name), h('td', {}, [inp]),
          h('td', {}, [h('div', { class: 'row-actions' }, [
            btn('Save price', '', function () { call('/api/admin/services/' + x.id, 'PATCH', { price: inp.value }).then(function () { notice(dashMsg, 'ok', 'Price saved.'); load(); }).catch(fail); }),
            btn('Delete', 'danger', function () { if (confirm('Delete this service?')) call('/api/admin/services/' + x.id, 'DELETE').then(load).catch(fail); })])])]));
      });
      var po = $('#porBody'); po.textContent = '';
      d.portfolio.slice().sort(function (a,b) { return Number(b.featured === true) - Number(a.featured === true) || (Number(a.displayOrder) || 999) - (Number(b.displayOrder) || 999); }).forEach(function (x) {
        var projectName = h('div', { class: 'portfolio-admin-name' }, [
          x.image ? h('img', { class: 'thumb', src: x.image, alt: '', referrerpolicy: 'no-referrer' }) : h('span', { class: 'thumb-placeholder', text: 'EA' }),
          h('div', {}, [h('strong', { text: x.title || '(untitled project)' }), h('small', { text: (x.status === 'in_progress' ? 'In Progress' : 'Completed') + (x.featured ? ' · Featured' : '') })])
        ]);
        po.appendChild(h('tr', {}, [h('td', {}, [projectName]), cell(x.category || ''),
          h('td', {}, [h('div', { class: 'row-actions' }, [
            btn('Edit', 'secondary', function () { editProject(x); }),
            btn('Delete', 'danger', function () { if (confirm('Delete this project?')) call('/api/admin/portfolio/' + x.id, 'DELETE').then(load).catch(fail); })
          ])])]));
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
  var uploadedLessonFile = null, lessonFileUploadPromise = null, uploadedLessonImage = null, lessonImageUploadPromise = null, currentLessonImage = '';
  function setLessonFileStatus(message, state) { var el = $('#pFileStatus'); if (!el) return; el.textContent = message; el.className = 'lesson-file-status ' + (state || ''); }
  function editorText(id) { var el = $('#' + id); return el ? (el.innerText || el.textContent || '').trim() : ''; }
  function setEditorContent(id, value) { var el = $('#' + id); if (!el) return; var raw = String(value || ''); if (/<(?:p|h[1-6]|ul|ol|li|blockquote|br|strong|b|em|i|u|a)\b/i.test(raw)) el.innerHTML = raw; else el.innerHTML = raw ? raw.split(/\n{2,}/).map(function (part) { return '<p>' + part.replace(/\n/g, '<br>') + '</p>'; }).join('') : ''; }
  function updateLessonPreview() { var title = $('#pTitle').value.trim(), content = editorText('pContent'), price = Number($('#pPrice').value) || 0, file = $('#pFile').files[0], image = uploadedLessonImage ? uploadedLessonImage.src : currentLessonImage; $('#previewTitle').textContent = title || 'Your lesson title'; $('#previewExcerpt').textContent = content ? (content.length > 180 ? content.slice(0, 180).trim() + '…' : content) : 'Your public preview will appear here as you type.'; $('#previewPrice').textContent = price > 0 ? 'Paid' : 'Free'; $('#previewAmount').textContent = price > 0 ? naira(price) : 'Free'; $('#previewAttachment').textContent = file ? file.name : ($('#pEditId').value ? 'Existing attachment retained unless replaced' : 'No attachment selected'); var img = $('#previewImage'), placeholder = $('#previewImagePlaceholder'); if (image) { img.src = image; img.hidden = false; placeholder.hidden = true; } else { img.removeAttribute('src'); img.hidden = true; placeholder.hidden = false; } }
  function resetPostEditor() { $('#postForm').reset(); uploadedLessonFile = null; lessonFileUploadPromise = null; uploadedLessonImage = null; lessonImageUploadPromise = null; currentLessonImage = ''; $('#pImageStatus').textContent = 'No featured image selected. This is optional.'; $('#pImageStatus').className = 'lesson-file-status'; setLessonFileStatus('No document selected. You can add a PDF or other supported file (optional).', ''); $('#pEditId').value = ''; setEditorContent('pContent', ''); setEditorContent('pPremium', ''); $('#postEditorHeading').textContent = 'Publish a lesson or announcement'; $('#postSubmitBtn').textContent = 'Publish lesson'; $('#cancelPostEdit').classList.add('hidden'); updateLessonPreview(); }
  function editPost(post) { openSection('lessons'); currentLessonImage = post.image || ''; uploadedLessonImage = null; lessonImageUploadPromise = null; $('#pImage').value = ''; $('#pImageStatus').textContent = currentLessonImage ? 'Existing featured image retained unless replaced.' : 'No featured image selected. This is optional.'; $('#pImageStatus').className = 'lesson-file-status' + (currentLessonImage ? ' success' : ''); $('#pEditId').value = post.id; $('#pTitle').value = post.title || ''; setEditorContent('pContent', post.content || ''); $('#pPrice').value = String(post.price || 0); setEditorContent('pPremium', post.premium || ''); $('#pFile').value = ''; uploadedLessonFile = null; lessonFileUploadPromise = null; setLessonFileStatus(post.file ? 'Existing file: ' + post.file.name + ' (kept unless replaced).' : 'No document attached. You can add one (optional).', post.file ? 'success' : ''); $('#postEditorHeading').textContent = 'Edit lesson'; $('#postSubmitBtn').textContent = 'Save lesson changes'; $('#cancelPostEdit').classList.remove('hidden'); updateLessonPreview(); $('#pTitle').focus(); window.scrollTo(0, 0); }
  document.querySelectorAll('[data-rich-editor]').forEach(function (wrap) { var editor = wrap.querySelector('.rich-editable'); wrap.querySelectorAll('[data-command],[data-block]').forEach(function (button) { button.addEventListener('mousedown', function (ev) { ev.preventDefault(); }); button.addEventListener('click', function () { editor.focus(); var command = button.getAttribute('data-command'), block = button.getAttribute('data-block'); if (block) document.execCommand('formatBlock', false, block); else if (command === 'createLink') { var url = prompt('Enter the link URL (https:// or mailto:)'); if (url) document.execCommand('createLink', false, url); } else if (command === 'formatBlock') document.execCommand('formatBlock', false, button.getAttribute('data-value') || 'blockquote'); else if (command) document.execCommand(command, false, null); updateLessonPreview(); }); }); editor.addEventListener('input', updateLessonPreview); editor.addEventListener('paste', function () { setTimeout(updateLessonPreview, 0); }); });
  ['pTitle','pPrice','pFile','pImage'].forEach(function (id) { $('#' + id).addEventListener('input', updateLessonPreview); $('#' + id).addEventListener('change', updateLessonPreview); });
  $('#pImage').addEventListener('change', function () { var file = this.files && this.files[0]; uploadedLessonImage = null; lessonImageUploadPromise = null; if (!file) { $('#pImageStatus').textContent = currentLessonImage ? 'Existing featured image retained.' : 'No featured image selected. This is optional.'; $('#pImageStatus').className = 'lesson-file-status'; updateLessonPreview(); return; } if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type) || file.size > 6 * 1024 * 1024) { this.value = ''; $('#pImageStatus').textContent = 'Choose a JPG, PNG, WebP or GIF image up to 6 MB.'; $('#pImageStatus').className = 'lesson-file-status error'; return; } $('#pImageStatus').textContent = 'Selected: ' + file.name + ' · Uploading image…'; $('#pImageStatus').className = 'lesson-file-status uploading'; lessonImageUploadPromise = uploadRequest('/api/admin/upload', { 'Content-Type': file.type, 'X-CSRF-Token': csrf }, file, 'Uploading lesson image…').then(function (uploaded) { uploadedLessonImage = uploaded; currentLessonImage = uploaded.src; $('#pImageStatus').textContent = 'Image uploaded successfully: ' + file.name; $('#pImageStatus').className = 'lesson-file-status success'; updateLessonPreview(); return uploaded; }).catch(function (err) { $('#pImageStatus').textContent = 'Image upload failed: ' + err.message + ' Choose the image again to retry.'; $('#pImageStatus').className = 'lesson-file-status error'; throw err; }); lessonImageUploadPromise.catch(function () {}); updateLessonPreview(); });
  $('#pFile').addEventListener('change', function () {
    var file = this.files && this.files[0];
    uploadedLessonFile = null; lessonFileUploadPromise = null;
    if (!file) { setLessonFileStatus('No document selected. You can add a PDF or other supported file (optional).', ''); updateLessonPreview(); return; }
    if (file.size > 25 * 1024 * 1024) { this.value = ''; setLessonFileStatus('File is too large. Maximum size is 25 MB.', 'error'); fail(new Error('The attachment must be 25 MB or smaller.')); return; }
    if (!/\.(pdf|doc|docx|pptx|xlsx|zip)$/i.test(file.name)) { this.value = ''; setLessonFileStatus('Unsupported file type. Choose PDF, Word, PowerPoint, Excel or ZIP.', 'error'); fail(new Error('Choose a PDF, Word, PowerPoint, Excel or ZIP file.')); return; }
    setLessonFileStatus('Selected: ' + file.name + ' · ' + (file.size / (1024 * 1024)).toFixed(2) + ' MB. Upload starting…', 'uploading');
    lessonFileUploadPromise = uploadFile(file).then(function (uploaded) {
      uploadedLessonFile = uploaded;
      setLessonFileStatus('Uploaded successfully: ' + uploaded.name + ' · Ready to publish.', 'success');
      return uploaded;
    }).catch(function (err) {
      uploadedLessonFile = null;
      setLessonFileStatus('Upload failed: ' + err.message + ' Choose the file again to retry.', 'error');
      throw err;
    });
    lessonFileUploadPromise.catch(function () {});
    updateLessonPreview();
  });
  $('#cancelPostEdit').addEventListener('click', resetPostEditor);
  $('#postForm').addEventListener('submit', async function (e) { e.preventDefault(); var submit = $('#postSubmitBtn'); submit.disabled = true; try { var editId = $('#pEditId').value, fileId = '', fileName = '', f = $('#pFile').files[0]; if ($('#pImage').files[0] && lessonImageUploadPromise) { currentLessonImage = (await lessonImageUploadPromise).src; } if (f) { if (lessonFileUploadPromise) { var up = await lessonFileUploadPromise; uploadedLessonFile = up; } if (!uploadedLessonFile) throw new Error('The document has not uploaded yet. Please choose it again and wait for the Uploaded successfully message.'); fileId = uploadedLessonFile.fileId; fileName = uploadedLessonFile.name; } var content = $('#pContent').innerHTML, premium = $('#pPremium').innerHTML; if (!editorText('pContent')) throw new Error('Please add the public content.'); if (content.length > 8000) throw new Error('Public content is too long. Please shorten it.'); if (premium.length > 40000) throw new Error('Paid content is too long. Please shorten it.'); var payload = { title: $('#pTitle').value, content: content, price: $('#pPrice').value, premium: premium, fileId: fileId, fileName: fileName, image: currentLessonImage || '' }; await call(editId ? '/api/admin/posts/' + editId : '/api/admin/posts', editId ? 'PATCH' : 'POST', payload); resetPostEditor(); notice(dashMsg, 'ok', editId ? 'Lesson changes saved.' : 'Lesson published.'); load(); } catch (err) { fail(err); } submit.disabled = false; });
  var WEEK_DAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  function renderWeeklySchedule(raw) {
    var host = document.getElementById('weeklySchedule'), note = document.getElementById('legacyHoursNote');
    if (!host) return;
    var parsed = {}, legacy = [];
    String(raw || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (line) {
      var m = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*:\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/i.exec(line);
      if (m) parsed[m[1].toLowerCase()] = { from: m[2], to: m[3] }; else legacy.push(line);
    });
    if (note) { note.textContent = legacy.length ? 'Existing availability note: ' + legacy.join(' · ') + '. Editing the weekly schedule will replace this note.' : ''; note.classList.toggle('hidden', !legacy.length); }
    host.textContent = '';
    WEEK_DAYS.forEach(function (day) {
      var value = parsed[day.toLowerCase()] || {}, toggle = h('input', { type: 'checkbox', class: 'day-toggle' });
      toggle.checked = !!value.from;
      var from = h('input', { type: 'time', value: value.from || '09:00', disabled: !toggle.checked, 'aria-label': day + ' start time' });
      var to = h('input', { type: 'time', value: value.to || '17:00', disabled: !toggle.checked, 'aria-label': day + ' end time' });
      var row = h('div', { class: 'weekly-day-row' }, [
        h('label', { class: 'weekly-day-name' }, [toggle, h('span', { text: day })]),
        h('div', { class: 'weekly-time-fields' }, [from, h('span', { text: 'to' }), to])
      ]);
      toggle.addEventListener('change', function () { from.disabled = !toggle.checked; to.disabled = !toggle.checked; markSettingsDirty(true); });
      [from,to].forEach(function (input) { input.addEventListener('change', function () { markSettingsDirty(true); }); });
      host.appendChild(row);
    });
    scheduleDirty = false;
  }
  function serializeWeeklySchedule() {
    var lines = [];
    document.querySelectorAll('.weekly-day-row').forEach(function (row, i) {
      var toggle = row.querySelector('.day-toggle'), times = row.querySelectorAll('input[type=time]');
      if (toggle && toggle.checked && times.length === 2) {
        if (times[0].value >= times[1].value) throw new Error(WEEK_DAYS[i] + ': end time must be later than start time.');
        lines.push(WEEK_DAYS[i] + ': ' + times[0].value + ' - ' + times[1].value);
      }
    });
    $('#sHours').value = lines.join('\n');
  }
  function updateStatsPreview() {
    var host = document.getElementById('statsPreview'); if (!host) return;
    host.textContent = '';
    var any = false;
    for (var i = 0; i < 4; i++) {
      var value = $('#st' + i + 'v').value.trim(), label = $('#st' + i + 'l').value.trim();
      if (!value || !label) continue;
      any = true; host.appendChild(h('div', { class: 'stats-preview-card' }, [h('strong', { text: value }), h('small', { text: label })]));
    }
    if (!any) host.appendChild(h('p', { class: 'muted', text: 'Homepage statistics preview will appear here when you add real figures.' }));
  }
  function markSettingsDirty(schedule) {
    settingsDirty = true; if (schedule) scheduleDirty = true;
    var bar = document.getElementById('settingsStickySave'); if (bar) bar.classList.remove('hidden');
  }
  document.querySelectorAll('#setForm input, #setForm textarea, #setForm select').forEach(function (input) {
    input.addEventListener('input', function () { markSettingsDirty(false); if (/^st[0-3][vl]$/.test(input.id)) updateStatsPreview(); });
    input.addEventListener('change', function () { markSettingsDirty(false); if (/^st[0-3][vl]$/.test(input.id)) updateStatsPreview(); });
  });
  var stickySettingsButton = document.getElementById('settingsStickyButton');
  if (stickySettingsButton) stickySettingsButton.addEventListener('click', function () { $('#setForm').requestSubmit(); });
  $('#setForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var stats = []; for (var i = 0; i < 4; i++) stats.push({ value: $('#st' + i + 'v').value, label: $('#st' + i + 'l').value });
    try { if (scheduleDirty) serializeWeeklySchedule(); } catch (err) { fail(err); return; }
    call('/api/admin/settings', 'PUT', { stats: stats, phone: $('#sPhone').value, email: $('#sEmail').value, hours: $('#sHours').value })
      .then(function () { settingsDirty = false; scheduleDirty = false; $('#settingsStickySave').classList.add('hidden'); notice(dashMsg, 'ok', 'Settings saved successfully.'); })
      .catch(fail);
  });
  var currentTestimonialImage = '', testimonialPhotoObjectUrl = '';
  function setTestimonialPhotoPreview(src, label) {
    var preview = $('#tPhotoPreview'); if (!preview) return;
    preview.textContent = '';
    if (src) preview.appendChild(h('img', { src: src, alt: 'Client photograph preview' }));
    else preview.appendChild(h('span', { text: label || 'No client photograph selected' }));
  }
  function uploadTestimonialPhoto(file) {
    return uploadRequest('/api/admin/upload', { 'Content-Type': file.type, 'X-CSRF-Token': csrf }, file, 'Uploading client photograph…');
  }
  $('#tPhoto').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (testimonialPhotoObjectUrl) URL.revokeObjectURL(testimonialPhotoObjectUrl);
    testimonialPhotoObjectUrl = '';
    if (!file) { setTestimonialPhotoPreview(currentTestimonialImage, currentTestimonialImage ? 'Current client photograph' : 'No client photograph selected'); return; }
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type) || file.size > 6 * 1024 * 1024) {
      this.value = ''; $('#tPhotoStatus').textContent = 'Choose a JPG, PNG, WebP or GIF image no larger than 6 MB.';
      setTestimonialPhotoPreview(currentTestimonialImage, 'No client photograph selected'); return;
    }
    testimonialPhotoObjectUrl = URL.createObjectURL(file);
    setTestimonialPhotoPreview(testimonialPhotoObjectUrl);
    $('#tPhotoStatus').textContent = 'Photograph selected. It will upload when you save the testimonial.';
    $('#tPhotoRemove').checked = false;
  });
  $('#tPhotoRemove').addEventListener('change', function () {
    if (this.checked) { $('#tPhoto').value = ''; setTestimonialPhotoPreview('', 'Photograph will be removed when saved.'); }
    else setTestimonialPhotoPreview(currentTestimonialImage, currentTestimonialImage ? 'Current client photograph' : 'No client photograph selected');
  });
  function editTestimonial(t) {
    openSection('testimonials');
    $('#tEditId').value = t.id; $('#tQuote').value = t.quote || ''; $('#tName').value = t.name || '';
    $('#tRole').value = t.role || ''; $('#tProject').value = t.project || ''; $('#tRating').value = String(t.rating || 5);
    $('#tFeatured').checked = t.featured !== false; currentTestimonialImage = t.image || ''; $('#tPhoto').value = ''; $('#tPhotoRemove').checked = false; setTestimonialPhotoPreview(currentTestimonialImage, currentTestimonialImage ? 'Current client photograph' : 'No client photograph selected'); $('#tPhotoStatus').textContent = currentTestimonialImage ? 'Current photograph saved. Choose another to replace it.' : 'Optional · JPG, PNG, WebP or GIF · up to 6 MB.';
    $('#tstSubmitBtn').textContent = 'Save testimonial'; $('#tstCancelEdit').classList.remove('hidden');
    window.scrollTo(0, 0);
  }
  function resetTestimonialForm() {
    $('#tstForm').reset(); $('#tEditId').value = ''; $('#tRating').value = '5'; $('#tFeatured').checked = true; currentTestimonialImage = ''; if (testimonialPhotoObjectUrl) URL.revokeObjectURL(testimonialPhotoObjectUrl); testimonialPhotoObjectUrl = ''; setTestimonialPhotoPreview('', 'No client photograph selected'); $('#tPhotoStatus').textContent = 'Optional · JPG, PNG, WebP or GIF · up to 6 MB. Use a photo you have permission to publish.';
    $('#tstSubmitBtn').textContent = 'Add testimonial'; $('#tstCancelEdit').classList.add('hidden');
  }
  $('#tstCancelEdit').addEventListener('click', resetTestimonialForm);
  $('#tstForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = $('#tEditId').value, file = $('#tPhoto').files && $('#tPhoto').files[0];
    var payload = { quote: $('#tQuote').value, name: $('#tName').value, role: $('#tRole').value, project: $('#tProject').value, rating: $('#tRating').value, featured: $('#tFeatured').checked };
    var saveTestimonial = function () {
      if ($('#tPhotoRemove').checked) payload.image = '';
      else if (file) return uploadTestimonialPhoto(file).then(function (uploaded) { payload.image = uploaded.src; return call(id ? '/api/admin/testimonials/' + id : '/api/admin/testimonials', id ? 'PATCH' : 'POST', payload); });
      else if (currentTestimonialImage) payload.image = currentTestimonialImage;
      return call(id ? '/api/admin/testimonials/' + id : '/api/admin/testimonials', id ? 'PATCH' : 'POST', payload);
    };
    $('#tstSubmitBtn').disabled = true;
    saveTestimonial().then(function () { resetTestimonialForm(); notice(dashMsg, 'ok', id ? 'Testimonial updated.' : 'Testimonial added.'); load(); })
      .catch(fail).finally(function () { $('#tstSubmitBtn').disabled = false; });
  });
  $('#svcForm').addEventListener('submit', function (e) {
    e.preventDefault();
    call('/api/admin/services', 'POST', { name: $('#sName').value, description: $('#sDesc').value, price: $('#sPrice').value, unit: $('#sUnit').value })
      .then(function () { $('#svcForm').reset(); notice(dashMsg, 'ok', 'Service added.'); load(); }).catch(fail);
  });
  function projectPayload(image) {
    return {
      title: $('#oTitle').value, category: $('#oCat').value, description: $('#oDesc').value,
      link: $('#oLink').value, role: $('#oRole').value, status: $('#oStatus').value,
      featured: $('#oFeatured').checked, techStack: $('#oTechStack').value.split(',').map(function (x) { return x.trim(); }).filter(Boolean),
      displayOrder: $('#oOrder').value, image: image || ''
    };
  }
  function editProject(project) {
    openSection('portfolio');
    $('#oEditId').value = project.id; $('#oTitle').value = project.title || ''; $('#oCat').value = project.category || '';
    $('#oDesc').value = project.description || ''; $('#oLink').value = project.link || ''; $('#oRole').value = project.role || '';
    $('#oStatus').value = project.status || 'completed'; $('#oFeatured').checked = !!project.featured;
    $('#oTechStack').value = (project.techStack || []).join(', '); $('#oOrder').value = String(project.displayOrder || 10);
    $('#porSubmitBtn').textContent = 'Save project changes'; $('#porCancelEdit').classList.remove('hidden');
    $('#portfolioPreview').textContent = project.image ? 'Current thumbnail is saved. Select a new image to replace it.' : 'No thumbnail saved yet.';
    window.scrollTo(0, 0);
  }
  function resetProjectForm() {
    $('#porForm').reset(); $('#oEditId').value = ''; $('#oStatus').value = 'completed'; $('#oOrder').value = '10';
    $('#porSubmitBtn').textContent = 'Add project'; $('#porCancelEdit').classList.add('hidden'); $('#portfolioPreview').textContent = '';
  }
  $('#porCancelEdit').addEventListener('click', resetProjectForm);
  $('#prefillShopa').addEventListener('click', function () {
    resetProjectForm();
    $('#oTitle').value = 'Shopa'; $('#oCat').value = 'E-commerce / Marketplace';
    $('#oDesc').value = 'A mobile-first marketplace platform being developed to help Nigerian small businesses present their products online and connect with customers.';
    $('#oLink').value = 'https://shopa-2.onrender.com'; $('#oRole').value = 'Founder and Product Developer';
    $('#oStatus').value = 'in_progress'; $('#oFeatured').checked = true; $('#oTechStack').value = 'Supabase, Render'; $('#oOrder').value = '1';
    notice(dashMsg, 'ok', 'Shopa details are ready. Add its thumbnail, confirm the live link, then save the project.');
    $('#oTitle').focus();
  });
  $('#porForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var submit = $('#porSubmitBtn'); submit.disabled = true;
    try {
      var editId = $('#oEditId').value, files = [].slice.call($('#oFiles').files), title = $('#oTitle').value;
      if (editId && files.length > 1) throw new Error('Choose one replacement thumbnail when editing a project.');
      var image = $('#oImgLink').value.trim();
      if (files.length) {
        if (editId) {
          var replacement = await uploadBlob(await shrink(files[0], 2000)); image = replacement.src;
        } else {
          for (var i = 0; i < files.length; i++) {
            var up = await uploadBlob(await shrink(files[i], 2000));
            var payload = projectPayload(up.src);
            if (files.length > 1 && title) payload.title = title + ' ' + (i + 1);
            await call('/api/admin/portfolio', 'POST', payload);
          }
        }
      }
      if (!files.length || editId) {
        var payloadSingle = projectPayload(image);
        await call(editId ? '/api/admin/portfolio/' + editId : '/api/admin/portfolio', editId ? 'PATCH' : 'POST', payloadSingle);
      }
      resetProjectForm(); notice(dashMsg, 'ok', editId ? 'Project updated.' : 'Project added.'); load();
    } catch (err) { fail(err); }
    submit.disabled = false;
  });

  function openSection(name) {
    var currentPanel = document.querySelector('.admin-section.active');
    if (pictureUnsaved && currentPanel && currentPanel.getAttribute('data-panel') === 'pictures' && name !== 'pictures') { if (!confirm('You have unsaved picture changes. Leave this section without saving?')) return false; pictureDirtySlots = {}; pictureUnsaved = false; buildSlots(); }
    document.querySelectorAll('.admin-section').forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-panel') === name); });
    document.querySelectorAll('.nav-item').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-section') === name); });
    var active = document.querySelector('.nav-item[data-section="' + name + '"]');
    var title = document.getElementById('sectionTitle'); if (title) title.textContent = active ? active.textContent.trim() : 'Overview';
    window.scrollTo(0, 0);
    return true;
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
      if (body.id === 'postBody') { applyPostFilters(); return; }
      Array.prototype.forEach.call(body.querySelectorAll('tr'), function (tr) { tr.hidden = q && tr.textContent.toLowerCase().indexOf(q) < 0; });
    });
  });
  function applyPostFilters() {
    var body = document.getElementById('postBody'), search = document.querySelector('[data-filter="postBody"]'), type = document.getElementById('postTypeFilter');
    if (!body) return;
    var q = search ? search.value.toLowerCase() : '', kind = type ? type.value : 'all';
    Array.prototype.forEach.call(body.querySelectorAll('tr[data-post-type]'), function (tr) {
      var matchesText = !q || tr.textContent.toLowerCase().indexOf(q) >= 0;
      var matchesType = kind === 'all' || tr.getAttribute('data-post-type') === kind;
      tr.hidden = !(matchesText && matchesType);
    });
  }
  var postTypeFilter = document.getElementById('postTypeFilter');
  if (postTypeFilter) postTypeFilter.addEventListener('change', applyPostFilters);
  var themeToggle = document.getElementById('themeToggle');
  try { if (localStorage.getItem('owner-admin-theme') === 'dark') document.body.classList.add('dark'); } catch (e) {}
  if (themeToggle) themeToggle.addEventListener('click', function () {
    document.body.classList.toggle('dark');
    try { localStorage.setItem('owner-admin-theme', document.body.classList.contains('dark') ? 'dark' : 'light'); } catch (e) {}
  });
  function renderOverview(d) {
    var chart = document.getElementById('salesChart'), feed = document.getElementById('activityFeed');
    var summary = document.getElementById('chartSummary'), breakdown = document.getElementById('lessonBreakdown');
    if (!chart || !feed) return;
    var now = new Date(), range = overviewRange || '6m', startDate, count, labels = [], bucketStarts = [], bucketEnds = [];
    if (range === '7d' || range === '30d') {
      var days = range === '7d' ? 7 : 30;
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
      count = range === '7d' ? 7 : 6;
      var span = range === '7d' ? 1 : 5;
      for (var di = 0; di < count; di++) {
        var ds = new Date(startDate); ds.setDate(ds.getDate() + di * span);
        var de = new Date(ds); de.setDate(de.getDate() + span);
        if (range === '7d') de.setDate(de.getDate() + 1);
        bucketStarts.push(ds); bucketEnds.push(de);
        labels.push(range === '7d' ? ds.toLocaleDateString('en-NG', { weekday: 'short' }) : ds.toLocaleDateString('en-NG', { day: 'numeric', month: 'short' }));
      }
    } else {
      count = range === '12m' ? 12 : 6;
      startDate = new Date(now.getFullYear(), now.getMonth() - (count - 1), 1);
      for (var mi = 0; mi < count; mi++) {
        var ms = new Date(startDate.getFullYear(), startDate.getMonth() + mi, 1);
        bucketStarts.push(ms); bucketEnds.push(new Date(ms.getFullYear(), ms.getMonth() + 1, 1));
        labels.push(ms.toLocaleDateString('en-NG', { month: 'short', year: count === 12 ? '2-digit' : undefined }));
      }
    }
    var endDate = range === '7d' || range === '30d' ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) : new Date(now.getFullYear(), now.getMonth() + 1, 1);
    var paid = (d.orders || []).filter(function (o) {
      if (o.status !== 'paid') return false;
      var dt = new Date(o.paidAt || o.createdAt);
      return !isNaN(dt.getTime()) && dt >= startDate && dt < endDate;
    });
    var totals = bucketStarts.map(function () { return 0; });
    paid.forEach(function (o) {
      var dt = new Date(o.paidAt || o.createdAt), idx = -1;
      for (var i = 0; i < bucketStarts.length; i++) if (dt >= bucketStarts[i] && dt < bucketEnds[i]) { idx = i; break; }
      if (idx >= 0) totals[idx] += Number(o.amount) || 0;
    });
    var totalRevenue = paid.reduce(function (sum, o) { return sum + (Number(o.amount) || 0); }, 0);
    var compactMoney = function (n) { return '₦' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 0 }); };
    if (summary) {
      summary.textContent = '';
      [
        { label: 'Revenue in period', value: compactMoney(totalRevenue) },
        { label: 'Paid orders', value: String(paid.length) },
        { label: 'Average order', value: compactMoney(paid.length ? totalRevenue / paid.length : 0) }
      ].forEach(function (item) {
        summary.appendChild(h('div', { class: 'chart-kpi' }, [h('small', { text: item.label }), h('strong', { text: item.value })]));
      });
    }
    chart.textContent = '';
    var nonZero = totals.some(function (v) { return v > 0; });
    if (!nonZero) {
      chart.appendChild(h('div', { class: 'chart-empty' }, [
        h('span', { class: 'chart-empty-icon', text: '↗' }),
        h('strong', { text: 'No paid lesson sales in this period' }),
        h('p', { class: 'muted', text: 'When a customer completes a lesson payment, your revenue trend will appear here.' })
      ]));
    } else {
      var ns = 'http://www.w3.org/2000/svg', width = 720, height = 250, left = 58, right = 18, top = 18, bottom = 42;
      var plotW = width - left - right, plotH = height - top - bottom;
      var maxVal = Math.max.apply(null, totals.concat([1])) * 1.15;
      var svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Revenue chart for selected period'); svg.classList.add('revenue-svg');
      function node(tag, attrs, text) {
        var el = document.createElementNS(ns, tag);
        Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
        if (text !== undefined) el.textContent = text;
        return el;
      }
      for (var gi = 0; gi <= 4; gi++) {
        var gy = top + plotH * gi / 4, gv = maxVal * (4 - gi) / 4;
        svg.appendChild(node('line', { x1: left, y1: gy, x2: width - right, y2: gy, class: 'chart-gridline' }));
        svg.appendChild(node('text', { x: left - 10, y: gy + 4, 'text-anchor': 'end', class: 'chart-axis-label' }, gv >= 1000000 ? '₦' + (gv / 1000000).toFixed(1) + 'm' : gv >= 1000 ? '₦' + (gv / 1000).toFixed(0) + 'k' : '₦' + Math.round(gv)));
      }
      var pts = totals.map(function (v, i) {
        var x = left + (count === 1 ? plotW / 2 : plotW * i / (count - 1));
        return { x: x, y: top + plotH - (v / maxVal) * plotH, value: v, label: labels[i] };
      });
      var linePath = pts.map(function (p, i) { return (i ? 'L' : 'M') + p.x + ' ' + p.y; }).join(' ');
      var areaPath = linePath + ' L' + pts[pts.length - 1].x + ' ' + (top + plotH) + ' L' + pts[0].x + ' ' + (top + plotH) + ' Z';
      svg.appendChild(node('path', { d: areaPath, class: 'chart-area' }));
      svg.appendChild(node('path', { d: linePath, class: 'chart-line' }));
      pts.forEach(function (p) {
        var circle = node('circle', { cx: p.x, cy: p.y, r: 4.5, class: 'chart-point', tabindex: '0' });
        circle.appendChild(node('title', {}, p.label + ': ' + compactMoney(p.value)));
        svg.appendChild(circle);
      });
      var stride = range === '12m' ? 2 : range === '30d' ? 1 : 1;
      pts.forEach(function (p, i) {
        if (range === '30d' && i % stride !== 0) return;
        svg.appendChild(node('text', { x: p.x, y: height - 12, 'text-anchor': 'middle', class: 'chart-axis-label' }, p.label));
      });
      chart.appendChild(svg);
    }
    if (breakdown) {
      breakdown.textContent = '';
      var grouped = {};
      paid.forEach(function (o) {
        var key = o.postId || o.title || 'lesson';
        if (!grouped[key]) grouped[key] = { title: o.title || 'Untitled lesson', count: 0, revenue: 0 };
        grouped[key].count++; grouped[key].revenue += Number(o.amount) || 0;
      });
      var leaders = Object.keys(grouped).map(function (k) { return grouped[k]; }).sort(function (a, b) { return b.revenue - a.revenue; }).slice(0, 5);
      if (!leaders.length) breakdown.appendChild(h('p', { class: 'muted', text: 'No lesson sales to compare in this period yet.' }));
      else {
        var topRevenue = Math.max.apply(null, leaders.map(function (x) { return x.revenue; }).concat([1]));
        leaders.forEach(function (item) {
          var row = h('div', { class: 'lesson-revenue-row' }, [
            h('div', { class: 'lesson-revenue-meta' }, [h('strong', { text: item.title }), h('small', { text: item.count + (item.count === 1 ? ' paid order' : ' paid orders') })]),
            h('div', { class: 'lesson-revenue-value' }, [h('strong', { text: compactMoney(item.revenue) }), h('span', { class: 'lesson-revenue-track' }, [h('i', { })])])
          ]);
          var fill = row.querySelector('.lesson-revenue-track i');
          if (fill) fill.style.width = Math.max(4, item.revenue / topRevenue * 100) + '%';
          breakdown.appendChild(row);
        });
      }
    }
    var items = [];
    (d.bookings || []).slice().sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).slice(0, 3).forEach(function (b) { items.push({ date: b.createdAt, text: 'New booking · ' + b.name }); });
    (d.orders || []).slice().sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).slice(0, 3).forEach(function (o) { items.push({ date: o.createdAt, text: (o.status === 'paid' ? 'Lesson payment received · ' : 'Lesson order · ') + o.title }); });
    (d.posts || []).slice(0, 2).forEach(function (p) { items.push({ date: p.createdAt, text: 'Published lesson · ' + p.title }); });
    items.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }); feed.textContent = '';
    items.slice(0, 5).forEach(function (it) { feed.appendChild(h('div', { class: 'activity-item' }, [h('span', { class: 'activity-dot' }), h('div', {}, [h('strong', { text: it.text }), h('small', { text: fmtDate(it.date) })])])); });
    if (!items.length) feed.appendChild(h('p', { class: 'muted', text: 'No recent activity yet. Your new bookings and sales will appear here.' }));
  }
  document.querySelectorAll('[data-range]').forEach(function (button) {
    button.addEventListener('click', function () {
      overviewRange = button.getAttribute('data-range') || '6m';
      document.querySelectorAll('[data-range]').forEach(function (b) { b.classList.toggle('active', b === button); });
      if (window.__ownerAdminData) renderOverview(window.__ownerAdminData);
    });
  });
  var originalRenderOverview = renderOverview;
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

(function () {
  'use strict';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // --- Scroll reveal (with a safety net so nothing stays hidden) ---
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
  }, { threshold: 0.15 }) : null;
  function watchReveal() {
    document.querySelectorAll('.reveal:not(.in)').forEach(function (el, i) {
      el.style.transitionDelay = ((i % 4) * 90) + 'ms';
      if (io) io.observe(el); else el.classList.add('in');
    });
  }
  watchReveal();
  setTimeout(function () { document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('in'); }); }, 4000);

  // --- Cards that start in the middle and spread outward, one after another ---
  function prepSpread(box) {
    var br = box.getBoundingClientRect(), cx = br.left + br.width / 2, cy = br.top + br.height / 2;
    box.querySelectorAll('.sp').forEach(function (sp, i) {
      var r = sp.getBoundingClientRect();
      sp.style.setProperty('--tx', Math.round(cx - (r.left + r.width / 2)) + 'px');
      sp.style.setProperty('--ty', Math.round(cy - (r.top + r.height / 2)) + 'px');
      sp.style.setProperty('--i', i);
      var card = sp.firstElementChild; if (card) card.style.setProperty('--i', i);
    });
  }
  document.querySelectorAll('.spread').forEach(function (box) {
    prepSpread(box);
    if (reduce || !io) { box.classList.add('go'); return; }
    var so = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) { box.classList.add('go'); so.disconnect(); }
    }, { threshold: 0.25 });
    so.observe(box);
    setTimeout(function () { box.classList.add('go'); }, 6000);
  });
  window.addEventListener('resize', function () { document.querySelectorAll('.spread:not(.go)').forEach(prepSpread); });

  // Clicking "Who I help" replays the spread so the cards burst out again
  var who = document.querySelector('a[href="#who"]');
  if (who) who.addEventListener('click', function (e) {
    e.preventDefault();
    var box = document.getElementById('audience'), target = document.getElementById('who');
    box.classList.remove('go'); prepSpread(box);
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    setTimeout(function () { box.classList.add('go'); }, reduce ? 0 : 450);
  });

  // --- Counters ---
  function countUp(el) {
    var raw = el.getAttribute('data-count'), m = /^([\d,]*\.?\d+)(.*)$/.exec(raw);
    if (!m) { el.textContent = raw; return; }
    var target = parseFloat(m[1].replace(/,/g, '')), suffix = m[2], hasComma = m[1].indexOf(',') >= 0, dec = (m[1].split('.')[1] || '').length;
    function fmt(n) { var t = dec ? n.toFixed(dec) : String(Math.round(n)); return (hasComma ? Number(t).toLocaleString('en-US') : t) + suffix; }
    if (reduce) { el.textContent = fmt(target); return; }
    var t0 = null, dur = 1600;
    (function step(ts) {
      if (t0 === null) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur), eased = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(target * eased);
      if (p < 1) requestAnimationFrame(step);
    })(performance.now());
  }

  document.addEventListener('site-loaded', function (ev) {
    var site = ev.detail;
    // stats
    if (site.stats && site.stats.length) {
      var box = document.getElementById('stats'); box.textContent = '';
      site.stats.forEach(function (s, i) {
        var num = h('b', { 'data-count': s.value, text: '0' });
        var card = h('div', { class: 'stat-card float reveal', 'data-i': i }, [num, h('span', { text: s.label })]);
        card.style.setProperty('--i', i); box.appendChild(card);
      });
      document.getElementById('statsBlock').classList.remove('hidden');
      var so = io ? new IntersectionObserver(function (es) { if (es[0].isIntersecting) { box.querySelectorAll('[data-count]').forEach(countUp); so.disconnect(); } }, { threshold: 0.3 }) : null;
      if (so) so.observe(box); else box.querySelectorAll('[data-count]').forEach(countUp);
      watchReveal();
    }
    // testimonials
    if (site.testimonials && site.testimonials.length) {
      var tb = document.getElementById('testimonials'); tb.textContent = ''; tb.classList.add('testimonial-list');
      site.testimonials.forEach(function (t, i) {
        var who = h('div', { class: 'who', text: t.name || 'Client' }, t.role ? [h('small', { text: t.role })] : []);
        var extras = [];
        if (t.rating) extras.push(h('div', { class: 'testimonial-stars', text: '★'.repeat(Math.max(1, Math.min(5, Number(t.rating)))), 'aria-label': String(t.rating) + ' out of 5 stars' }));
        if (t.project) extras.push(h('span', { class: 'testimonial-project', text: t.project }));
        var avatar = t.image ? h('img', { class: 'testimonial-avatar testimonial-client-photo', src: t.image, alt: 'Photo of ' + (t.name || 'client'), loading: 'lazy' }) : h('span', { class: 'testimonial-avatar', text: String(t.name || '?').trim().charAt(0).toUpperCase(), 'aria-hidden': 'true' });
        var quote = h('p', { class: 'q', text: t.quote || '' });
        var person = h('div', { class: 'testimonial-person' }, [avatar, who]);
        var c = h('article', { class: 'card quote testimonial-card reveal' }, [
          h('div', { class: 'testimonial-card-top' }, extras),
          quote,
          h('div', { class: 'testimonial-card-footer' }, [person])
        ]);
        if ((t.quote || '').length > 190) {
          var more = h('button', { class: 'testimonial-more', type: 'button', text: 'Read full review', 'aria-expanded': 'false' });
          more.addEventListener('click', function () {
            var expanded = c.classList.toggle('is-expanded');
            more.textContent = expanded ? 'Show less' : 'Read full review';
            more.setAttribute('aria-expanded', expanded ? 'true' : 'false');
          });
          c.appendChild(more);
        }
        c.style.setProperty('--i', i); tb.appendChild(c);
      });
      document.getElementById('testiBlock').classList.remove('hidden'); watchReveal();
    }
  });
  if (window.__site) document.dispatchEvent(new CustomEvent('site-loaded', { detail: window.__site }));

  // --- Recommended reads: latest lessons, free or paid ---
  var res = document.getElementById('resources');
  if (res) api('/api/posts?limit=3').then(function (posts) {
    res.textContent = '';
    if (!posts.length) { res.appendChild(h('p', { class: 'muted', text: 'Lessons are coming soon. Subscribe below to be the first to know.' })); return; }
    res.classList.add('services-grid');
    posts.forEach(function (p, i) {
      var excerpt = (p.content || '').length > 150 ? p.content.slice(0, 150).trim() + '…' : (p.content || '');
      var card = h('article', { class: 'learning-card reveal' }, [
        h('span', { class: 'learning-meta', text: 'Learning resource · ' + fmtDate(p.createdAt) }),
        h('h3', { text: p.title }), h('p', { class: 'learning-excerpt', text: excerpt }),
        h('a', { href: '/lesson?id=' + encodeURIComponent(p.id), text: 'Explore lesson →' })
      ]);
      card.style.setProperty('--i', i); res.appendChild(card);
    });
    watchReveal();
  }).catch(function () { res.textContent = 'Could not load lessons. Please refresh.'; });

  var publicTestimonialForm = document.getElementById('publicTestimonialForm');
  if (publicTestimonialForm) publicTestimonialForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    var submit = publicTestimonialForm.querySelector('button[type=submit]'), message = document.getElementById('publicTestimonialMessage');
    submit.disabled = true;
    try {
      var response = await api('/api/testimonials', { method: 'POST', body: {
        name: document.getElementById('publicTestimonialName').value,
        role: document.getElementById('publicTestimonialRole').value,
        project: document.getElementById('publicTestimonialProject').value,
        quote: document.getElementById('publicTestimonialQuote').value,
        rating: document.getElementById('publicTestimonialRating').value,
        consent: document.getElementById('publicTestimonialConsent').checked,
        website: document.getElementById('publicTestimonialWebsite').value
      }});
      publicTestimonialForm.reset();
      notice(message, 'ok', response.message || 'Thank you. Your feedback is awaiting review.');
    } catch (err) { notice(message, 'err', err.message); }
    submit.disabled = false;
  });

  var featuredBox = document.getElementById('featuredProjectsGrid'), featuredSection = document.getElementById('featuredProjects');
  if (featuredBox) api('/api/portfolio').then(function (projects) {
    var featured = projects.filter(function (p) { return p.featured === true; }).sort(function (a,b) { return (Number(a.displayOrder) || 999) - (Number(b.displayOrder) || 999); }).slice(0,3);
    featuredBox.textContent = '';
    if (!featured.length) { featuredSection.classList.add('hidden'); return; }
    featured.forEach(function (p, i) {
      var image = p.image ? h('img', { src: p.image, alt: p.title + ' project preview', loading: 'lazy' }) : h('div', { class: 'featured-project-placeholder', text: p.title });
      var status = h('span', { class: 'project-status ' + (p.status === 'in_progress' ? 'in-progress' : 'completed'), text: p.status === 'in_progress' ? 'In Progress' : 'Completed' });
      var body = h('div', { class: 'featured-project-copy' }, [
        h('div', { class: 'featured-project-meta' }, [h('span', { class: 'featured-project-category', text: p.category || 'Selected project' }), status]),
        h('h3', { text: p.title || 'Featured project' }), h('p', { text: p.description || '' }),
        (p.techStack || []).length ? h('div', { class: 'featured-tech-tags' }, p.techStack.map(function (tag) { return h('span', { text: tag }); })) : h('span', {}),
        p.link ? h('a', { class: 'btn', href: p.link, target: '_blank', rel: 'noopener noreferrer', text: 'View project ↗' }) : h('span', { class: 'muted', text: 'Project link coming soon' })
      ]);
      var card = h('article', { class: 'featured-project-card reveal' }, [h('div', { class: 'featured-project-media' }, [image]), body]);
      card.style.setProperty('--i', i); featuredBox.appendChild(card);
    });
    featuredSection.classList.remove('hidden'); watchReveal();
  }).catch(function () { if (featuredSection) featuredSection.classList.add('hidden'); });
})();

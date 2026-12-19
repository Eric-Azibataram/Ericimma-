(async function () {
  'use strict';
  var box = document.getElementById('services');
  if (!box) return;
  try {
    var list = await api('/api/services');
    if (box.dataset.home) list = list.slice(0, 4);
    box.classList.add('services-grid');
    box.textContent = '';
    list.forEach(function (s) {
      box.appendChild(h('article', { class: 'service-card' }, [
        h('p', { class: 'service-engagement', text: 'CONSULTANCY SERVICE' }),
        h('h3', { text: s.name }),
        h('p', { class: 'service-description', text: s.description || 'A practical service shaped around your goals, audience and project requirements.' }),
        h('p', { class: 'service-action' }, [
          h('a', { class: 'btn sm', href: '/booking?service=' + encodeURIComponent(s.name), text: 'Discuss this service' })
        ])
      ]));
    });
    if (!list.length) box.appendChild(h('p', { class: 'muted', text: 'Services coming soon.' }));
  } catch (e) {
    box.textContent = 'Could not load services. Please refresh.';
  }
})();
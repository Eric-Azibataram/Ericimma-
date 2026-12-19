(async function () {
  'use strict';
  var box = document.getElementById('posts');
  if (!box) return;
  try {
    var posts = await api('/api/posts' + (box.dataset.limit ? '?limit=' + encodeURIComponent(box.dataset.limit) : ''));
    box.classList.add('learning-list');
    box.textContent = '';
    if (!posts.length) {
      box.appendChild(h('div', { class: 'learning-empty', text: 'New learning resources will appear here. Subscribe to receive updates.' }));
      return;
    }
    posts.forEach(function (p) {
      var excerpt = (p.content || '').length > 220 ? p.content.slice(0, 220).trim() + '…' : (p.content || '');
      var card = h('article', { class: 'learning-card' }, [
        h('span', { class: 'learning-meta', text: 'Learning resource · ' + fmtDate(p.createdAt) }),
        ...(p.image ? [h('img', { class: 'learning-card-image', src: p.image, alt: p.title + ' featured image', loading: 'lazy' })] : []),
        h('h2', { text: p.title }),
        h('p', { class: 'learning-excerpt', text: excerpt }),
        h('a', { class: 'btn sm', href: '/lesson?id=' + encodeURIComponent(p.id), text: 'Explore lesson' })
      ]);
      box.appendChild(card);
    });
  } catch (e) {
    box.textContent = 'Could not load learning resources. Please refresh.';
  }
})();
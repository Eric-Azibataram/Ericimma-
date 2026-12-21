(function () {
  'use strict';
  window.setTimeout(function () {
    if (window.__analyticsMounted) return;
    var root = document.getElementById('analyticsRoot');
    if (!root) return;
    fetch('/api/admin/session', { credentials: 'same-origin' }).then(function (response) {
      return response.json();
    }).then(function (session) {
      if (!session.authenticated || window.__analyticsMounted) return;
      root.textContent = '';
      var panel = document.createElement('div');
      panel.className = 'panel analytics-state analytics-error';
      var heading = document.createElement('h3');
      heading.textContent = 'Analytics dashboard could not start';
      var message = document.createElement('p');
      message.textContent = 'The reporting interface could not be loaded. Check your connection and try again.';
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn sm';
      retry.textContent = 'Reload analytics';
      retry.addEventListener('click', function () { window.location.reload(); });
      panel.append(heading, message, retry);
      root.appendChild(panel);
    }).catch(function () {});
  }, 15000);
})();

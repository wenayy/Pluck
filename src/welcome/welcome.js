'use strict';

document.getElementById('settings').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

// Chrome doesn't let extensions pin themselves, so watch for the user pinning
// Pluck and confirm it on this page as soon as it happens.
(function watchPin() {
  if (!chrome.action || !chrome.action.getUserSettings) return;
  const check = async () => {
    const { isOnToolbar } = await chrome.action.getUserSettings();
    if (!isOnToolbar) return;
    clearInterval(timer);
    document.getElementById('pinTitle').textContent = 'Pinned ✓';
    document.getElementById('pinText').textContent = "Pluck is on your toolbar. You're all set.";
  };
  const timer = setInterval(check, 1000);
  check();
})();

// Landing "/": logged-in people see a shortcut to their own page instead of the sign-up cards.
HM.ready.then(user => {
  if (!user) return;
  const artist = user.role === 'artist';
  document.getElementById('rolesPick').classList.add('hidden');
  document.getElementById('haveAccount').classList.add('hidden');
  document.getElementById('wbTitle').textContent = `Hi, ${user.name}!`;
  document.getElementById('wbText').textContent = artist
    ? 'Your previews, listens and fan maps are in your studio.'
    : 'New unreleased tracks from the artists you follow are in your feed.';
  const go = document.getElementById('wbGo');
  go.href = artist ? '/studio' : '/feed';
  go.textContent = artist ? 'Open my studio →' : 'Open my feed →';
  document.getElementById('welcomeBack').classList.remove('hidden');
});

'use strict';
/* Learn with Ki Find People — sabki asal ID, search + filter, Message/Follow.
   Design image sirf size/layout reference hai: koi nakli naam/photo/count
   nahi, data hamesha asal user ka, khaali haal par saaf English message. */
(function () {
  const root = document.getElementById('find-root');
  if (!root) return;
  const findState = { q: '', filter: 'all', value: '', timer: null };

  function h(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const LINE_PATHS = {
    qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h3v3h-3zM20 14v.01M14 20v.01M20 20v.01M7 7v.01M17 7v.01M7 17v.01"/>',
    userPlus: '<circle cx="10" cy="8" r="3.6"/><path d="M3.5 20c.8-3.4 3.2-5.1 6.5-5.1 1.5 0 2.8.4 3.9 1.1M18.5 14v6M15.5 17h6"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
    pin: '<path d="M12 21s7-5.3 7-11a7 7 0 1 0-14 0c0 5.7 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
    sparkle: '<path d="M12 3l1.6 4.7L18.5 9.5l-4.9 1.8L12 16l-1.6-4.7L5.5 9.5l4.9-1.8Z"/><path d="M19 15l.7 2 2 .7-2 .8-.7 2-.8-2-2-.8 2-.7Z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.4 2.5 3.6 5.5 3.6 9S14.4 18.5 12 21c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3Z"/>',
    chat: '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5Z"/>',
    verified: '<path d="m12 2.8 2.1 1.8 2.7-.3.8 2.6 2.4 1.3-1.1 2.5 1.1 2.5-2.4 1.3-.8 2.6-2.7-.3L12 19.6l-2.1-1.8-2.7.3-.8-2.6L4 14.2l1.1-2.5L4 9.2l2.4-1.3.8-2.6 2.7.3Z" fill="currentColor" stroke="none"/><path d="m9.2 11.8 1.9 1.9 3.8-4" stroke="#07111f" stroke-width="2"/>',
  };
  function lineIcon(name, cls) {
    const s = h('span', cls || 'find-line-icon');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${LINE_PATHS[name] || LINE_PATHS.chat}</svg>`;
    return s;
  }
  function toast(msg) { if (typeof showToast === 'function') showToast(msg); }

  async function messageUser(person) {
    try {
      const data = await api('/api/chats/dm', { method: 'POST', body: { username: person.username } });
      if (typeof loadChats === 'function') await loadChats();
      if (typeof openChat === 'function') openChat(data.chat.id);
    } catch (e) { toast(e.message); }
  }

  function personCard(person) {
    const card = h('article', 'find-card');
    const top = h('div', 'find-card-top');
    const av = h('button', 'find-avatar avatar');
    av.type = 'button';
    av.setAttribute('aria-label', `Open profile of ${person.name || person.username}`);
    if (typeof fillAvatar === 'function') {
      fillAvatar(av, person.name, person.username, person.avatar, person.online, person);
    } else av.textContent = (person.name || '?').charAt(0).toUpperCase();
    av.addEventListener('click', () => { if (typeof openProfile === 'function') openProfile(person.username); });
    top.appendChild(av);

    const mid = h('div', 'find-mid');
    const nameLine = h('p', 'find-name');
    nameLine.appendChild(h('span', 'find-name-text', person.name || person.username));
    if (person.verified) nameLine.appendChild(lineIcon('verified', 'find-verified'));
    if (person.isMentor) nameLine.appendChild(h('span', 'mentor-chip', 'Mentor'));
    mid.appendChild(nameLine);
    mid.appendChild(h('p', 'find-username', `@${person.username}`));
    const place = [person.city, person.country].filter(Boolean).join(', ');
    const placeLine = h('p', 'find-status');
    placeLine.appendChild(lineIcon('pin', 'find-place-icon'));
    placeLine.appendChild(h('span', '',
      place ? (person.online ? place : `${place} • Not active now`)
        : (person.online ? 'Online now' : 'Not active now')));
    mid.appendChild(placeLine);
    top.appendChild(mid);
    card.appendChild(top);

    const bottom = h('div', 'find-card-bottom');
    const chips = h('div', 'find-chips');
    const interests = (person.interests || []).filter(Boolean).slice(0, 3);
    interests.forEach((interest) => {
      const chip = h('span', 'find-chip-tag');
      chip.appendChild(lineIcon('sparkle', 'find-chip-icon'));
      chip.appendChild(h('span', '', interest));
      chips.appendChild(chip);
    });
    const languages = [person.nativeLanguage, person.learningLanguage]
      .filter(Boolean)
      .filter((language, index, all) => all.indexOf(language) === index);
    if (languages.length) {
      const chip = h('span', 'find-chip-tag');
      chip.appendChild(lineIcon('globe', 'find-chip-icon'));
      chip.appendChild(h('span', '', languages.join(' • ')));
      chips.appendChild(chip);
    }
    bottom.appendChild(chips);

    const actions = h('div', 'find-actions');
    const msg = h('button', 'btn find-message');
    msg.type = 'button';
    msg.appendChild(lineIcon('chat', 'find-message-icon'));
    msg.appendChild(h('span', '', 'Message'));
    msg.addEventListener('click', () => messageUser(person));
    actions.appendChild(msg);
    const follow = h('button', `btn find-follow${person.isFollowing ? ' following' : ''}`,
      person.isFollowing ? 'Following' : 'Follow');
    follow.type = 'button';
    follow.addEventListener('click', async () => {
      follow.disabled = true;
      try {
        const data = person.isFollowing
          ? await api(`/api/users/${encodeURIComponent(person.username)}/follow`, { method: 'DELETE' })
          : await api(`/api/users/${encodeURIComponent(person.username)}/follow`, { method: 'POST' });
        person.isFollowing = !!data.following;
        follow.textContent = person.isFollowing ? 'Following' : 'Follow';
        follow.classList.toggle('following', person.isFollowing);
      } catch (e) { toast(e.message); }
      follow.disabled = false;
    });
    actions.appendChild(follow);
    bottom.appendChild(actions);
    card.appendChild(bottom);
    return card;
  }

  function queryString() {
    const p = new URLSearchParams();
    if (findState.q) p.set('q', findState.q);
    if (findState.filter === 'online') p.set('online', '1');
    if (findState.filter === 'city' && findState.value) p.set('city', findState.value);
    if (findState.filter === 'country' && findState.value) p.set('country', findState.value);
    if (findState.filter === 'interest' && findState.value) p.set('interest', findState.value);
    if (findState.filter === 'language' && findState.value) p.set('language', findState.value);
    const s = p.toString();
    return s ? `?${s}` : '';
  }

  function setOnlineCount(count) {
    const node = document.getElementById('find-online-count');
    if (!node) return;
    if (Number.isFinite(count)) {
      node.textContent = `${count.toLocaleString('en-IN')} online now`;
    } else {
      node.textContent = 'Online count unavailable';
    }
  }

  function ownerCard(owner) {
    const card = h('article', 'find-card find-owner-card');
    const top = h('div', 'find-card-top');
    const av = h('button', 'find-avatar avatar');
    av.type = 'button';
    av.setAttribute('aria-label', `Open profile of ${owner.name || owner.username}`);
    if (typeof fillAvatar === 'function') {
      fillAvatar(av, owner.name, owner.username, owner.avatar, owner.online, owner);
    } else av.textContent = (owner.name || '?').charAt(0).toUpperCase();
    av.addEventListener('click', () => { if (typeof openProfile === 'function') openProfile(owner.username); });
    top.appendChild(av);
    const mid = h('div', 'find-mid');
    const nameLine = h('p', 'find-name');
    nameLine.appendChild(h('span', 'find-name-text', 'Contact with Owner'));
    nameLine.appendChild(lineIcon('verified', 'find-verified'));
    mid.appendChild(nameLine);
    mid.appendChild(h('p', 'find-username', `${owner.name || 'Owner'} · @${owner.username}`));
    mid.appendChild(h('p', 'find-status', owner.assistantWillReply
      ? (owner.online ? 'Owner is online — AI Assistant will reply' : 'Owner is offline — AI Assistant will reply')
      : (owner.online ? 'Owner is online now' : 'Owner is offline')));
    top.appendChild(mid);
    card.appendChild(top);
    const bottom = h('div', 'find-card-bottom');
    bottom.appendChild(h('span', 'find-chip-tag', 'Learn with Ki Owner'));
    const actions = h('div', 'find-actions');
    const msg = h('button', 'btn find-message');
    msg.type = 'button';
    msg.appendChild(lineIcon('chat', 'find-message-icon'));
    msg.appendChild(h('span', '', 'Message Owner'));
    msg.addEventListener('click', () => messageUser(owner));
    actions.appendChild(msg);
    bottom.appendChild(actions);
    card.appendChild(bottom);
    return card;
  }

  async function loadPeople() {
    const list = document.getElementById('find-list');
    if (!list) return;
    list.textContent = '';
    list.appendChild(h('p', 'find-empty', 'Loading people…'));
    try {
      const data = await api(`/api/people${queryString()}`);
      setOnlineCount(data.onlineCount);
      list.textContent = '';
      if (data.owner && !findState.q && findState.filter === 'all') {
        list.appendChild(ownerCard(data.owner));
      }
      if (!data.people.length) {
        list.appendChild(h('p', 'find-empty',
          'No people found. Try another search or filter.'));
        return;
      }
      data.people.forEach((person) => list.appendChild(personCard(person)));
    } catch (e) {
      setOnlineCount(null);
      list.textContent = '';
      list.appendChild(h('p', 'find-empty', e.message || 'People could not be loaded.'));
    }
  }

  function invitePeople() {
    const me = (typeof state !== 'undefined' && state.me) ? state.me : null;
    if (!me || !me.username) {
      toast('Your profile is still loading. Try again in a moment.');
      return;
    }
    const url = typeof profileLink === 'function'
      ? profileLink(me.username)
      : `${location.origin}/?u=${encodeURIComponent(me.username)}`;
    if (typeof shareLink === 'function') {
      shareLink(url, `Chat with me on Learn with Ki — @${me.username}`);
    } else if (navigator.share) {
      navigator.share({ title: 'Learn with Ki', text: `Chat with me on Learn with Ki — @${me.username}`, url })
        .catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(url)
        .then(() => toast('Profile link copied.'))
        .catch(() => toast('Link could not be copied.'));
    }
  }

  function voiceSearch(search) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      toast('Voice search is not available in this browser. Type the name instead.');
      search.focus();
      return;
    }
    const recognition = new Recognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.addEventListener('result', (event) => {
      const spoken = event.results && event.results[0] && event.results[0][0]
        ? event.results[0][0].transcript.trim() : '';
      if (!spoken) return;
      search.value = spoken;
      findState.q = spoken;
      loadPeople();
    });
    recognition.addEventListener('error', () => {
      toast('Voice search could not hear that. Type the name instead.');
    });
    try {
      recognition.start();
      toast('Listening… say a name or @username.');
    } catch {
      toast('Voice search could not start. Type the name instead.');
    }
  }

  function loadFindPeople() {
    root.textContent = '';
    const head = h('div', 'find-head');
    const titleWrap = h('div', 'find-title-wrap');
    titleWrap.appendChild(h('h3', 'find-title', 'Find People'));
    head.appendChild(titleWrap);
    const headActions = h('div', 'find-head-actions');
    const scan = h('button', 'find-round-btn');
    scan.type = 'button';
    scan.setAttribute('aria-label', 'Scan QR code');
    scan.title = 'Scan QR code';
    scan.appendChild(lineIcon('qr'));
    scan.addEventListener('click', () => {
      if (typeof openScanner === 'function') openScanner();
      else toast('QR scanner is not available right now.');
    });
    const invite = h('button', 'find-round-btn');
    invite.type = 'button';
    invite.setAttribute('aria-label', 'Invite people');
    invite.title = 'Invite people';
    invite.appendChild(lineIcon('userPlus'));
    invite.addEventListener('click', invitePeople);
    headActions.append(scan, invite);
    head.appendChild(headActions);
    root.appendChild(head);

    const searchWrap = h('div', 'search-wrap find-search');
    searchWrap.appendChild(lineIcon('search', 'find-search-icon'));
    const search = h('input');
    search.type = 'search';
    search.id = 'find-q';
    search.placeholder = 'Search name or @username';
    search.setAttribute('aria-label', 'Search people');
    search.autocomplete = 'off';
    search.addEventListener('input', () => {
      clearTimeout(findState.timer);
      findState.timer = setTimeout(() => { findState.q = search.value.trim(); loadPeople(); }, 300);
    });
    searchWrap.appendChild(search);
    const mic = h('button', 'find-mic-btn');
    mic.type = 'button';
    mic.setAttribute('aria-label', 'Voice search');
    mic.title = 'Voice search';
    mic.appendChild(lineIcon('mic'));
    mic.addEventListener('click', () => voiceSearch(search));
    searchWrap.appendChild(mic);
    root.appendChild(searchWrap);

    const filters = h('div', 'find-filters');
    filters.setAttribute('role', 'tablist');
    filters.setAttribute('aria-label', 'Find filters');
    const valueInput = h('input', 'find-filter-value');
    valueInput.type = 'search';
    valueInput.hidden = true;
    const defs = [
      ['all', 'All', ''], ['online', 'Online', ''],
      ['city', 'City', 'Type a city, for example Patna'],
      ['country', 'Country', 'Type a country, for example India'],
      ['interest', 'Interest', 'Type an interest, for example music'],
      ['language', 'Language', 'Type a language, for example Hindi'],
    ];
    defs.forEach(([key, label, placeholder]) => {
      const chip = h('button', `find-filter-chip${findState.filter === key ? ' active' : ''}`);
      chip.type = 'button';
      chip.dataset.filter = key;
      if (key === 'online') chip.appendChild(h('span', 'find-online-dot'));
      chip.appendChild(h('span', '', label));
      chip.addEventListener('click', () => {
        findState.filter = key;
        findState.value = '';
        valueInput.value = '';
        filters.querySelectorAll('.find-filter-chip').forEach((c) =>
          c.classList.toggle('active', c.dataset.filter === key));
        valueInput.hidden = !placeholder;
        valueInput.placeholder = placeholder;
        if (placeholder) valueInput.focus();
        loadPeople();
      });
      filters.appendChild(chip);
    });
    root.appendChild(filters);
    valueInput.addEventListener('input', () => {
      clearTimeout(findState.timer);
      findState.timer = setTimeout(() => { findState.value = valueInput.value.trim(); loadPeople(); }, 300);
    });
    root.appendChild(valueInput);

    const suggested = h('div', 'find-suggested');
    suggested.appendChild(h('h4', 'find-suggested-title', 'Suggested for you'));
    const onlineNow = h('p', 'find-online-now');
    onlineNow.appendChild(h('span', 'find-online-dot'));
    const onlineCount = h('span', '', 'Checking online…');
    onlineCount.id = 'find-online-count';
    onlineNow.appendChild(onlineCount);
    suggested.appendChild(onlineNow);
    root.appendChild(suggested);

    const list = h('div', 'find-list');
    list.id = 'find-list';
    root.appendChild(list);
    root.appendChild(h('p', 'find-note',
      'Everyone here is a real Learn with Ki user. Never send money or codes to a stranger.'));
    loadPeople();
  }

  window.loadFindPeople = loadFindPeople;
  window.loadPeopleTab = loadFindPeople;
})();

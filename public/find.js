'use strict';
/* OpenTalk Find People — sabki asal ID, search + filter, Message/Follow.
   Design image sirf reference hai: koi nakli naam/photo/count nahi,
   data hamesha asal user ka, khaali haal par saaf English message. */
(function () {
  const root = document.getElementById('find-root');
  if (!root) return;
  const state = { q: '', filter: 'all', value: '', timer: null };

  function h(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function icon(name) {
    const s = h('span', 'icon');
    if (typeof fillIcon === 'function') fillIcon(s, name);
    else if (typeof iconSvg === 'function') s.innerHTML = iconSvg(name);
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
    const av = h('button', 'find-avatar avatar');
    av.type = 'button';
    av.setAttribute('aria-label', `Open profile of ${person.name || person.username}`);
    if (typeof fillAvatar === 'function') {
      fillAvatar(av, person.name, person.username, person.avatar, person.online, person);
    } else av.textContent = (person.name || '?').charAt(0).toUpperCase();
    av.addEventListener('click', () => { if (typeof openProfile === 'function') openProfile(person.username); });
    card.appendChild(av);

    const mid = h('div', 'find-mid');
    const nameLine = h('p', 'find-name', person.name || person.username);
    if (person.verified) nameLine.appendChild(icon('check'));
    mid.appendChild(nameLine);
    mid.appendChild(h('p', 'find-username', `@${person.username}`));
    const place = [person.city, person.country].filter(Boolean).join(', ');
    const status = person.online ? 'Online' : 'Not active now';
    mid.appendChild(h('p', 'find-status', place ? `${place} • ${status}` : status));
    const chips = h('div', 'find-chips');
    const tags = [...(person.interests || []),
      person.nativeLanguage, person.learningLanguage].filter(Boolean).slice(0, 4);
    tags.forEach((t) => chips.appendChild(h('span', 'find-chip-tag', t)));
    if (tags.length) mid.appendChild(chips);
    card.appendChild(mid);

    const actions = h('div', 'find-actions');
    const msg = h('button', 'btn find-message');
    msg.type = 'button';
    msg.appendChild(icon('chat'));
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
    card.appendChild(actions);
    return card;
  }

  function queryString() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.filter === 'online') p.set('online', '1');
    if (state.filter === 'city' && state.value) p.set('city', state.value);
    if (state.filter === 'country' && state.value) p.set('country', state.value);
    if (state.filter === 'interest' && state.value) p.set('interest', state.value);
    if (state.filter === 'language' && state.value) p.set('language', state.value);
    const s = p.toString();
    return s ? `?${s}` : '';
  }

  async function loadPeople() {
    const list = document.getElementById('find-list');
    if (!list) return;
    list.textContent = '';
    list.appendChild(h('p', 'find-empty', 'Loading people…'));
    try {
      const data = await api(`/api/people${queryString()}`);
      list.textContent = '';
      if (!data.people.length) {
        list.appendChild(h('p', 'find-empty',
          'No people found. Try another search or filter.'));
        return;
      }
      data.people.forEach((person) => list.appendChild(personCard(person)));
    } catch (e) {
      list.textContent = '';
      list.appendChild(h('p', 'find-empty', e.message || 'People could not be loaded.'));
    }
  }

  function loadFindPeople() {
    root.textContent = '';
    const head = h('div', 'find-head');
    head.appendChild(h('h3', 'find-title', 'Find People'));
    head.appendChild(h('p', 'find-note',
      'Everyone on OpenTalk. Tap Message to start a chat. Never send money or codes to a stranger.'));
    root.appendChild(head);

    const searchWrap = h('div', 'search-wrap find-search');
    const searchIcon = icon('search');
    searchIcon.classList.add('search-icon');
    searchWrap.appendChild(searchIcon);
    const search = h('input');
    search.type = 'search';
    search.id = 'find-q';
    search.placeholder = 'Search name or @username';
    search.setAttribute('aria-label', 'Search people');
    search.addEventListener('input', () => {
      clearTimeout(state.timer);
      state.timer = setTimeout(() => { state.q = search.value.trim(); loadPeople(); }, 300);
    });
    searchWrap.appendChild(search);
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
      const chip = h('button', `find-filter-chip${state.filter === key ? ' active' : ''}`, label);
      chip.type = 'button';
      chip.dataset.filter = key;
      chip.addEventListener('click', () => {
        state.filter = key;
        state.value = '';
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
      clearTimeout(state.timer);
      state.timer = setTimeout(() => { state.value = valueInput.value.trim(); loadPeople(); }, 300);
    });
    root.appendChild(valueInput);

    const list = h('div', 'find-list');
    list.id = 'find-list';
    root.appendChild(list);
    loadPeople();
  }

  window.loadFindPeople = loadFindPeople;
  window.loadPeopleTab = loadFindPeople;
})();

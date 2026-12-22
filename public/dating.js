'use strict';
/* OpenTalk Dating (18+). Apna design, koi fake profile/like nahi.
   Bina match bhi message ho sakta hai, jab tak saamne wala
   "only matches can message me" on na kare. */
(function () {
  const root = document.getElementById('dating-root');
  if (!root) return;
  let cards = [];
  let me = null;
  let busy = false;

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
  function btn(cls, label, iconName) {
    const b = h('button', cls);
    b.type = 'button';
    if (iconName) b.appendChild(icon(iconName));
    b.appendChild(h('span', '', label));
    return b;
  }
  function toast(msg) { if (typeof showToast === 'function') showToast(msg); }
  async function call(pathName, options) {
    return api(pathName, options || {});
  }

  function safetyBox() {
    const box = h('div', 'dating-safety');
    box.appendChild(icon('shield'));
    const p = h('p', '',
      'Dating is only for age 18+. Age is self-declared from date of birth, not ID-checked. ' +
      'Never send money, codes or private photos. Meet first in a public place and tell a friend. ' +
      'Report or block anyone who behaves badly.');
    box.appendChild(p);
    return box;
  }

  function profileForm(profile) {
    const wrap = h('details', 'simple-section dating-profile-box');
    const sum = h('summary', '', 'My dating profile');
    wrap.appendChild(sum);
    const form = h('div', 'dating-form');
    const dob = h('input'); dob.type = 'date'; dob.value = profile.dateOfBirth || '';
    dob.setAttribute('aria-label', 'Date of birth');
    const city = h('input'); city.type = 'text'; city.maxLength = 60;
    city.placeholder = 'City, for example Patna'; city.value = profile.city || '';
    const country = h('input'); country.type = 'text'; country.maxLength = 60;
    country.placeholder = 'Country, for example India'; country.value = profile.country || '';
    const bio = h('textarea'); bio.maxLength = 300; bio.rows = 3;
    bio.placeholder = 'About you (300 characters)'; bio.value = profile.bio || '';
    const interests = h('input'); interests.type = 'text'; interests.maxLength = 200;
    interests.placeholder = 'Interests, for example music, cricket, travel';
    interests.value = profile.interests || '';
    const looking = h('select', 'select-input');
    for (const [v, label] of [['', 'What are you looking for?'], ['friendship', 'Friendship'], ['relationship', 'Relationship'], ['both', 'Friendship or relationship']]) {
      const o = h('option', '', label); o.value = v; looking.appendChild(o);
    }
    looking.value = profile.lookingFor || '';
    const enabledRow = h('label', 'switch-row');
    enabledRow.appendChild(h('span', '', 'Show me in Dating'));
    const enabled = h('input'); enabled.type = 'checkbox'; enabled.checked = !!profile.enabled;
    enabledRow.appendChild(enabled);
    const onlyRow = h('label', 'switch-row');
    onlyRow.appendChild(h('span', '', 'Only matches can message me'));
    const onlyMatches = h('input'); onlyMatches.type = 'checkbox';
    onlyMatches.checked = !!profile.onlyMatchesCanMessage;
    onlyRow.appendChild(onlyMatches);
    const photoRow = h('div', 'dating-photo-row');
    const photoInput = h('input'); photoInput.type = 'file'; photoInput.accept = 'image/*';
    photoInput.hidden = true;
    const addPhoto = btn('btn ghost small-btn', 'Add photo', 'camera');
    addPhoto.addEventListener('click', () => photoInput.click());
    photoRow.appendChild(addPhoto);
    photoRow.appendChild(h('span', 'muted small', `${(profile.photos || []).length} extra photo(s), up to 6`));
    photoRow.appendChild(photoInput);
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files && photoInput.files[0];
      if (!file) return;
      try {
        const dataUrl = await resizePhoto(file);
        await call('/api/dating/photos', { method: 'POST', body: { photo: dataUrl } });
        toast('Photo added.');
        loadDating();
      } catch (e) { toast(e.message); }
      photoInput.value = '';
    });
    const save = btn('btn primary block', 'Save dating profile', 'check');
    save.addEventListener('click', async () => {
      try {
        const data = await call('/api/dating/profile', {
          method: 'PUT',
          body: {
            enabled: enabled.checked, dateOfBirth: dob.value, city: city.value,
            country: country.value, bio: bio.value, interests: interests.value,
            lookingFor: looking.value, onlyMatchesCanMessage: onlyMatches.checked,
          },
        });
        toast(data.message || 'Saved.');
        loadDating();
      } catch (e) { toast(e.message); }
    });
    const labels = [
      ['Date of birth (18+ only)', dob], ['City', city], ['Country', country],
      ['Bio', bio], ['Interests', interests], ['Looking for', looking],
    ];
    for (const [label, input] of labels) {
      form.appendChild(h('label', 'dating-label', label));
      form.appendChild(input);
    }
    form.appendChild(enabledRow);
    form.appendChild(onlyRow);
    form.appendChild(photoRow);
    form.appendChild(save);
    wrap.appendChild(form);
    return wrap;
  }

  function resizePhoto(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, 900 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This photo could not be read.')); };
      img.src = url;
    });
  }

  function filtersBar() {
    const wrap = h('details', 'simple-section');
    wrap.appendChild(h('summary', '', 'Filters'));
    const row = h('div', 'dating-filters');
    const minAge = h('input'); minAge.type = 'number'; minAge.min = '18'; minAge.max = '99';
    minAge.placeholder = 'Min age'; minAge.id = 'dating-min-age';
    const maxAge = h('input'); maxAge.type = 'number'; maxAge.min = '18'; maxAge.max = '99';
    maxAge.placeholder = 'Max age'; maxAge.id = 'dating-max-age';
    const city = h('input'); city.type = 'text'; city.placeholder = 'City'; city.id = 'dating-filter-city';
    const interest = h('input'); interest.type = 'text'; interest.placeholder = 'Interest';
    interest.id = 'dating-filter-interest';
    const apply = btn('btn primary small-btn', 'Apply', 'check');
    apply.addEventListener('click', () => loadCards());
    row.append(minAge, maxAge, city, interest, apply);
    wrap.appendChild(row);
    return wrap;
  }

  function cardNode(card) {
    const node = h('article', 'dating-card');
    node.dataset.username = card.username;
    const photoWrap = h('div', 'dating-photo');
    const photos = card.photos && card.photos.length ? card.photos : (card.avatar ? [card.avatar] : []);
    let photoIndex = 0;
    if (photos.length) {
      const img = h('img'); img.src = photos[0]; img.alt = card.name || '';
      photoWrap.appendChild(img);
      if (photos.length > 1) {
        const dots = h('div', 'dating-photo-dots');
        photos.forEach((_, i) => dots.appendChild(h('span', i === 0 ? 'on' : '')));
        photoWrap.appendChild(dots);
        photoWrap.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          photoIndex = (photoIndex + 1) % photos.length;
          img.src = photos[photoIndex];
          [...dots.children].forEach((d, i) => d.classList.toggle('on', i === photoIndex));
        });
      }
    } else {
      photoWrap.appendChild(h('div', 'dating-no-photo', (card.name || '?').charAt(0).toUpperCase()));
    }
    if (card.boosted) photoWrap.appendChild(h('span', 'dating-boost-badge', 'Boosted'));
    if (card.superLikedYou) photoWrap.appendChild(h('span', 'dating-super-badge', 'Super liked you'));
    node.appendChild(photoWrap);
    const body = h('div', 'dating-card-body');
    body.appendChild(h('h3', '', `${card.name || card.username}, ${card.age}`));
    body.appendChild(h('p', 'muted small', `@${card.username} · ${[card.city, card.country].filter(Boolean).join(', ') || 'City not shared'}${card.online ? ' · Active now' : ''}`));
    if (card.lookingFor) {
      body.appendChild(h('p', 'dating-looking',
        card.lookingFor === 'relationship' ? 'Looking for a relationship'
          : card.lookingFor === 'friendship' ? 'Looking for friendship'
            : 'Open to friendship or relationship'));
    }
    if (card.bio) body.appendChild(h('p', '', card.bio));
    if (card.interests && card.interests.length) {
      const tags = h('div', 'dating-tags');
      card.interests.forEach((t) => tags.appendChild(h('span', 'dating-tag', t)));
      body.appendChild(tags);
    }
    const actions = h('div', 'dating-actions');
    const pass = btn('dating-action pass', 'Pass', 'close');
    const superBtn = btn('dating-action super', 'Super Like', 'star');
    const like = btn('dating-action like', 'Like', 'heart');
    pass.addEventListener('click', () => swipe(card, 'pass', node));
    superBtn.addEventListener('click', () => swipe(card, 'super', node));
    like.addEventListener('click', () => swipe(card, 'like', node));
    actions.append(pass, superBtn, like);
    body.appendChild(actions);
    const row2 = h('div', 'dating-actions small');
    const msg = btn('btn ghost small-btn', 'Message', 'chat');
    msg.addEventListener('click', () => messageUser(card));
    const report = btn('btn ghost small-btn', 'Report', 'flag');
    report.addEventListener('click', () => reportUser(card, node));
    const block = btn('btn ghost small-btn', 'Block', 'block');
    block.addEventListener('click', async () => {
      if (!confirm(`Block @${card.username}?`)) return;
      try {
        await call(`/api/users/${encodeURIComponent(card.username)}/block`, { method: 'POST' });
        toast('Blocked.');
        removeCard(node);
      } catch (e) { toast(e.message); }
    });
    row2.append(msg, report, block);
    body.appendChild(row2);
    node.appendChild(body);
    addSwipeGesture(node, card);
    return node;
  }

  function addSwipeGesture(node, card) {
    let startX = null;
    node.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      startX = e.clientX;
    });
    node.addEventListener('pointermove', (e) => {
      if (startX === null) return;
      const dx = e.clientX - startX;
      node.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
      node.classList.toggle('swipe-like', dx > 40);
      node.classList.toggle('swipe-pass', dx < -40);
    });
    const end = (e) => {
      if (startX === null) return;
      const dx = e.clientX - startX;
      startX = null;
      node.style.transform = '';
      node.classList.remove('swipe-like', 'swipe-pass');
      if (dx > 90) swipe(card, 'like', node);
      else if (dx < -90) swipe(card, 'pass', node);
    };
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
  }

  function removeCard(node) {
    cards = cards.filter((c) => c.username !== node.dataset.username);
    node.remove();
    if (!cards.length) loadCards();
  }

  async function swipe(card, action, node) {
    if (busy) return;
    busy = true;
    try {
      const data = await call('/api/dating/swipe', {
        method: 'POST', body: { username: card.username, action },
      });
      if (data.matched) showMatch(card, data.chatId);
      else if (action === 'super') toast('Super Like sent.');
      removeCard(node);
    } catch (e) { toast(e.message); }
    busy = false;
  }

  function showMatch(card, chatId) {
    const overlay = h('div', 'dating-match-overlay');
    const box = h('div', 'dating-match-box');
    box.appendChild(icon('heart'));
    box.appendChild(h('h2', '', "It's a Match!"));
    box.appendChild(h('p', '', `You and ${card.name || card.username} liked each other.`));
    box.appendChild(h('p', 'muted small', 'Be kind. Never send money or codes.'));
    const chatBtn = btn('btn primary block', 'Send a message', 'chat');
    chatBtn.addEventListener('click', async () => {
      overlay.remove();
      if (chatId && typeof openChat === 'function') {
        document.querySelector('[data-tab="chats"]').click();
        openChat(chatId);
      } else messageUser(card);
    });
    const later = btn('btn ghost block', 'Keep looking');
    later.addEventListener('click', () => overlay.remove());
    box.append(chatBtn, later);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    if (typeof playEffect === 'function') { try { playEffect('heart'); } catch { /* ignore */ } }
  }

  async function messageUser(card) {
    try {
      const data = await call('/api/chats/dm', { method: 'POST', body: { username: card.username } });
      document.querySelector('[data-tab="chats"]').click();
      if (typeof openChat === 'function') openChat(data.chat.id);
    } catch (e) { toast(e.message); }
  }

  async function reportUser(card, node) {
    const kind = confirm('Report this photo? Tap Cancel to report the profile instead.') ? 'photo' : 'profile';
    const reason = prompt('Why are you reporting? Write a short reason.');
    if (!reason) return;
    try {
      await call('/api/dating/report', {
        method: 'POST', body: { username: card.username, reason, kind },
      });
      toast('Report received. Thank you.');
      removeCard(node);
    } catch (e) { toast(e.message); }
  }

  async function loadCards() {
    const list = document.getElementById('dating-cards');
    if (!list) return;
    const params = new URLSearchParams();
    const get = (id) => (document.getElementById(id) || {}).value || '';
    if (get('dating-min-age')) params.set('minAge', get('dating-min-age'));
    if (get('dating-max-age')) params.set('maxAge', get('dating-max-age'));
    if (get('dating-filter-city')) params.set('city', get('dating-filter-city'));
    if (get('dating-filter-interest')) params.set('interest', get('dating-filter-interest'));
    try {
      const data = await call(`/api/dating/discover?${params.toString()}`);
      cards = data.cards || [];
      list.textContent = '';
      if (!cards.length) {
        list.appendChild(h('p', 'empty muted',
          'No dating profiles to show right now. Real people appear here when they turn on Dating.'));
        return;
      }
      cards.forEach((card) => list.appendChild(cardNode(card)));
    } catch (e) {
      list.textContent = '';
      list.appendChild(h('p', 'empty muted', e.message));
    }
  }

  async function loadMatches() {
    const list = document.getElementById('dating-matches');
    if (!list) return;
    try {
      const data = await call('/api/dating/matches');
      list.textContent = '';
      if (!data.matches.length) {
        list.appendChild(h('p', 'muted small', 'No matches yet. When you both like each other, the match shows here.'));
        return;
      }
      for (const m of data.matches) {
        const row = h('div', 'dating-match-row');
        const av = h('div', 'avatar');
        if (typeof fillAvatar === 'function') {
          fillAvatar(av, m.other.name, m.other.username, m.other.avatar, m.other.online, m.other);
        } else av.textContent = (m.other.name || '?').charAt(0);
        row.appendChild(av);
        const mid = h('div', 'dating-match-mid');
        mid.appendChild(h('strong', '', `${m.other.name || m.other.username}, ${m.other.age}`));
        mid.appendChild(h('p', 'muted small', [m.other.city, m.other.country].filter(Boolean).join(', ')));
        row.appendChild(mid);
        const chatBtn = btn('btn primary small-btn', 'Chat', 'chat');
        chatBtn.addEventListener('click', async () => {
          document.querySelector('[data-tab="chats"]').click();
          if (m.chatId && typeof openChat === 'function') openChat(m.chatId);
          else messageUser(m.other);
        });
        const un = btn('btn ghost small-btn', 'Unmatch', 'close');
        un.addEventListener('click', async () => {
          if (!confirm(`Unmatch ${m.other.name || m.other.username}?`)) return;
          try {
            await call(`/api/dating/matches/${m.id}/unmatch`, { method: 'POST' });
            toast('Unmatched.');
            loadMatches();
          } catch (e) { toast(e.message); }
        });
        row.append(chatBtn, un);
        list.appendChild(row);
      }
    } catch (e) {
      list.textContent = '';
      list.appendChild(h('p', 'muted small', e.message));
    }
  }

  let datingBox = null;
  async function loadDating() {
    const box = datingBox || root;
    box.textContent = '';
    box.appendChild(safetyBox());
    let data;
    try {
      data = await call('/api/dating/me');
    } catch (e) {
      box.appendChild(h('p', 'empty muted', e.message));
      return;
    }
    me = data;
    if (!data.eligible) {
      box.appendChild(h('p', 'empty',
        data.needsDateOfBirth
          ? 'Add your date of birth to use Dating. Dating is only for age 18+.'
          : 'Dating is only for age 18+. This part is hidden for under-18 accounts.'));
      if (data.needsDateOfBirth) box.appendChild(profileForm(data.profile));
      return;
    }
    box.appendChild(profileForm(data.profile));
    if (!data.profile.enabled) {
      box.appendChild(h('p', 'empty muted',
        'Turn on "Show me in Dating" in your dating profile to see people and be seen.'));
      return;
    }
    const tools = h('div', 'dating-tools');
    const rewind = btn('btn ghost small-btn', 'Rewind', 'reply');
    rewind.addEventListener('click', async () => {
      try {
        const d = await call('/api/dating/rewind', { method: 'POST' });
        toast(d.message || 'Last pass brought back.');
        loadCards();
      } catch (e) { toast(e.message); }
    });
    const boost = btn('btn ghost small-btn',
      data.profile.boosted ? 'Boosted now' : 'Boost (100 coins)', 'flame');
    boost.addEventListener('click', async () => {
      try {
        const d = await call('/api/dating/boost', { method: 'POST' });
        toast(d.message || 'Boost on. Your profile shows first for 30 minutes.');
        loadDating();
      } catch (e) { toast(e.message); }
    });
    tools.append(rewind, boost);
    tools.appendChild(h('span', 'muted small',
      `Super Likes today: ${data.superLikesUsedToday}/1 free, then 50 coins`));
    box.appendChild(tools);
    box.appendChild(filtersBar());
    const cardsBox = h('div', 'dating-cards');
    cardsBox.id = 'dating-cards';
    box.appendChild(cardsBox);
    const matchHead = h('h3', 'section-title', 'Your matches');
    box.appendChild(matchHead);
    const matches = h('div', 'dating-matches');
    matches.id = 'dating-matches';
    box.appendChild(matches);
    loadCards();
    loadMatches();
  }

  /* Chat tab: pehle sabki ID list, Message button har ID par.
     Dating swipe iske andar band section me hai. */
  function personRow(person) {
    const row = h('div', 'people-row');
    const av = h('div', 'avatar');
    if (typeof fillAvatar === 'function') {
      fillAvatar(av, person.name, person.username, person.avatar, person.online, person);
    } else av.textContent = (person.name || '?').charAt(0).toUpperCase();
    row.appendChild(av);
    const mid = h('div', 'people-mid');
    const nameLine = h('p', 'people-name', person.name || person.username);
    if (person.verified) nameLine.appendChild(icon('check'));
    mid.appendChild(nameLine);
    mid.appendChild(h('p', 'muted small', `@${person.username}`));
    const place = [person.city, person.country].filter(Boolean).join(', ');
    mid.appendChild(h('p', 'muted small',
      `${person.online ? 'Active now' : 'Not active now'}${place ? ` · ${place}` : ''}`));
    row.appendChild(mid);
    const msg = btn('btn primary small-btn people-message', 'Message', 'chat');
    msg.addEventListener('click', () => messageUser(person));
    row.appendChild(msg);
    return row;
  }

  async function loadPeople(query) {
    const list = document.getElementById('people-list');
    if (!list) return;
    list.textContent = '';
    list.appendChild(h('p', 'muted small', 'Loading people…'));
    try {
      const data = await call(`/api/people${query ? `?q=${encodeURIComponent(query)}` : ''}`);
      list.textContent = '';
      if (!data.people.length) {
        list.appendChild(h('p', 'empty muted',
          query ? 'No one found. Try another name or @username.'
            : 'No people yet. When real people join OpenTalk, their ID will show here.'));
        return;
      }
      data.people.forEach((person) => list.appendChild(personRow(person)));
    } catch (e) {
      list.textContent = '';
      list.appendChild(h('p', 'empty muted', e.message));
    }
  }

  function loadPeopleTab() {
    root.textContent = '';
    root.appendChild(h('h3', 'section-title', 'Chat'));
    root.appendChild(h('p', 'muted small section-note',
      'Everyone on OpenTalk. Tap Message to start a chat. Never send money or codes to a stranger.'));
    const searchWrap = h('div', 'search-wrap people-search');
    const searchIcon = icon('search');
    searchIcon.classList.add('search-icon');
    searchWrap.appendChild(searchIcon);
    const search = h('input');
    search.type = 'search';
    search.id = 'people-q';
    search.placeholder = 'Search name, @username, city or country';
    let timer = null;
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => loadPeople(search.value.trim()), 300);
    });
    searchWrap.appendChild(search);
    root.appendChild(searchWrap);
    const list = h('div', 'people-list');
    list.id = 'people-list';
    root.appendChild(list);

    const datingSection = h('details', 'simple-section dating-section');
    const summary = h('summary', '');
    summary.appendChild(icon('heart'));
    summary.appendChild(h('span', '', 'Dating (18+)'));
    datingSection.appendChild(summary);
    datingBox = h('div', 'dating-box');
    datingSection.appendChild(datingBox);
    let datingStarted = false;
    datingSection.addEventListener('toggle', () => {
      if (datingSection.open && !datingStarted) {
        datingStarted = true;
        loadDating();
      }
    });
    root.appendChild(datingSection);
    loadPeople('');
  }

  window.loadDating = loadPeopleTab;
  window.loadPeopleTab = loadPeopleTab;
})();

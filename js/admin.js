import { normalizeNickname, NICKNAME_RULE } from './playerNickname.js';
import { subscribeToOnlinePresence } from './onlinePresence.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, buildSupabaseHeaders, isCloudConfigured } from './cloudConfig.js';
import { DEFAULT_PLAYER_FLAG, FLAG_PALETTE, bindFlagPhotoClipboard, makePhotoFlag, normalizePlayerFlag, playerFlagImageSource } from './playerFlag.js';

const PLAYER_PAGE_SIZE = 30;
const PRESENCE_RENDER_DELAY_MS = 350;
const ACCOUNT_ACTIONS = [['nickname', 'Zmień nick'], ['reset', 'Resetuj hasło'], ['flag', 'Zmień flagę']];
const GUEST_ACTIONS = [['nickname', 'Zmień nick'], ['flag', 'Zmień flagę']];
const INCORRECT_PASSWORD = 'Błędne hasło — spróbuj ponownie';
const RESET_UNAVAILABLE = 'Reset hasła jest niedostępny na tym serwerze.';

async function adminRpc(name, body) {
  if (!isCloudConfigured()) return { ok: false, error: 'Supabase nie jest skonfigurowane.' };
  try {
    const headers = buildSupabaseHeaders();
    if (!SUPABASE_ANON_KEY.startsWith('sb_publishable_')) headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    const data = await response.json();
    if (response.ok) return { ok: true, data };
    const messages = {
      nickname_taken: 'Ten nick jest już zajęty.',
      invalid_nickname: NICKNAME_RULE,
      invalid_new_password: 'Nowe hasło musi mieć 6–64 znaki i najwyżej 72 bajty.',
    };
    return { ok: false, error: Object.hasOwn(messages, data?.message)
      ? messages[data.message] : 'Serwer odrzucił zmianę.' };
  } catch {
    return { ok: false, error: 'Nie udało się połączyć z Supabase.' };
  }
}

function initAdmin() {
  const byId = (id) => document.getElementById(id);
  const gate = byId('admin-gate');
  const login = byId('admin-login-form');
  const password = byId('admin-password');
  const dashboard = byId('admin-dashboard');
  const search = byId('admin-search');
  const lock = byId('admin-lock');
  const refresh = byId('admin-refresh');
  const accountsList = byId('admin-accounts');
  const lobbiesList = byId('admin-lobbies');
  const action = byId('admin-action');
  const actionForm = byId('admin-action-form');
  const actionSubmit = byId('admin-action-submit');
  const nicknameField = byId('admin-nickname-field');
  const newNickname = byId('admin-new-nickname');
  const newPasswordField = byId('admin-new-password-field');
  const newPassword = byId('admin-new-password');
  const flagEditor = byId('admin-flag-editor');
  const preview = byId('admin-flag-preview');
  const photo = byId('admin-photo');
  const photoStatus = byId('admin-flag-photo-status');
  const removePhoto = byId('admin-flag-remove-photo');
  const layout = byId('admin-layout');
  const symbol = byId('admin-symbol');
  const colors = [1, 2, 3].map((number) => byId(`admin-color-${number}`));
  let overview = null;
  let activeAction = null;
  let adminPassword = '';
  let gateRevision = 0;
  let stopPresence;
  let presence = [];
  let presenceTimer;
  let accountLimit = PLAYER_PAGE_SIZE;
  let onlineLimit = PLAYER_PAGE_SIZE;
  let guestsLimit = PLAYER_PAGE_SIZE;
  let accountsById = new Map();
  const guestEdits = new Map();
  const lists = new WeakMap();
  const moreAccounts = byId('admin-more-accounts');
  const moreOnline = byId('admin-more-online');
  const moreGuests = byId('admin-more-guests');
  const tabs = [...dashboard.querySelectorAll('[data-admin-tab]')];

  function selectTab(tab) {
    for (const button of tabs) {
      const current = button === tab;
      button.setAttribute('aria-pressed', String(current));
      byId(button.getAttribute('aria-controls')).hidden = !current;
    }
  }

  for (const tab of tabs) tab.addEventListener('click', () => {
    try { selectTab(tab); }
    catch { setStatus('dashboard', 'Nie udało się otworzyć zakładki.', true); }
  });

  const text = (tag, content, className = '') => {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
  };
  const setStatus = (name, message = '', isError = false) => {
    const node = byId(`admin-${name}-status`);
    node.textContent = message;
    node.classList.toggle('is-error', isError);
  };
  const fillOptions = (select, options) => {
    for (const [value, label] of options) select.add(new Option(label, value));
  };
  fillOptions(layout, [['h3', 'Paski poziome'], ['v3', 'Paski pionowe'], ['bicolor', 'Dwukolorowy']]);
  fillOptions(symbol, [['none', 'Brak'], ['star', 'Gwiazda'], ['cross', 'Krzyż'], ['crown', 'Korona'], ['shield', 'Tarcza']]);
  colors.forEach((select) => fillOptions(select, FLAG_PALETTE));

  function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }

  function createPlayerRow(actions) {
    const row = text('li', '', 'admin-person');
    const identity = text('div', '', 'admin-identity');
    const image = document.createElement('img');
    image.alt = '';
    image.width = 48;
    image.height = 32;
    image.loading = 'lazy';
    image.decoding = 'async';
    const title = text('strong', '');
    const details = text('small', '');
    const names = text('div', '');
    names.append(title, details);
    identity.append(image, names);
    row.append(identity);
    const entry = { row, title, details, image, player: null };
    if (actions.length) {
      const controls = text('div', '', 'admin-actions');
      for (const [mode, label] of actions) {
        const button = text('button', label, 'account-action-btn');
        button.type = 'button';
        button.addEventListener('click', () => {
          try { openAction(entry.player, mode); }
          catch { setStatus('dashboard', 'Nie udało się otworzyć formularza.', true); }
        });
        controls.append(button);
      }
      row.append(controls);
    }
    return entry;
  }

  function renderPlayers(target, players, actions, empty) {
    let list = lists.get(target);
    if (!list) {
      list = { rows: new Map(), empty: text('li', empty) };
      lists.set(target, list);
    }
    const visible = new Set(players.map(({ id, sessionId }) => sessionId ?? id));
    for (const [id, { row }] of list.rows) {
      if (!visible.has(id)) {
        row.remove();
        list.rows.delete(id);
      }
    }
    if (!players.length) {
      if (!list.empty.parentNode) target.append(list.empty);
      return;
    }
    list.empty.remove();
    let next = target.firstChild;
    for (const player of players) {
      const id = player.sessionId ?? player.id;
      let entry = list.rows.get(id);
      if (!entry) {
        entry = createPlayerRow(actions);
        list.rows.set(id, entry);
      }
      const nickname = player.nickname || player.login;
      if (entry.name !== nickname) {
        entry.name = nickname;
        setText(entry.title, nickname);
        entry.title.title = nickname;
      }
      const details = player.statusLabel ?? (nickname !== player.login ? player.login : '');
      setText(entry.details, details);
      if (entry.details.hidden !== !details) entry.details.hidden = !details;
      if (!entry.player || entry.renderedFlag !== player.flag) {
        entry.renderedFlag = player.flag;
        const source = playerFlagImageSource(player.flag);
        if (entry.image.getAttribute('src') !== source) entry.image.src = source;
      }
      entry.player = player;
      if (entry.row !== next) target.insertBefore(entry.row, next);
      next = entry.row.nextSibling;
    }
  }

  function renderAccounts() {
    const filter = search.value.trim().toLocaleLowerCase('pl');
    const accounts = overview?.accounts ?? [];
    const matching = accounts.filter(({ nickname, login }) =>
      `${nickname || login} ${login}`.toLocaleLowerCase('pl').includes(filter));
    setText(byId('admin-accounts-count'), `(${accounts.length})`);
    moreAccounts.hidden = matching.length <= accountLimit;
    renderPlayers(accountsList, matching.slice(0, accountLimit), ACCOUNT_ACTIONS, 'Brak pasujących kont.');
  }

  function renderPresence() {
    const statuses = { menu: 'Menu', lobby: 'Lobby', match: 'W meczu' };
    const online = [];
    const guests = [];
    let inGame = 0;
    let onlineCount = 0;
    let guestCount = 0;
    for (const entry of presence) {
      const guestEdit = guestEdits.get(entry.sessionId);
      const nickname = normalizeNickname(guestEdit?.username ?? entry.username);
      if (!nickname || !Object.hasOwn(statuses, entry.status)) continue;
      onlineCount += 1;
      if (entry.status === 'match') inGame += 1;
      if (entry.isGuest === true) guestCount += 1;
      if (online.length >= onlineLimit && (entry.isGuest !== true || guests.length >= guestsLimit)) continue;
      const room = /^[A-Z]{8}$/.test(entry.roomCode || '') ? ` · ${entry.roomCode}` : '';
      const player = { ...entry, nickname, statusLabel: statuses[entry.status] + room,
        flag: entry.isGuest ? guestEdit?.flag : accountsById.get(entry.accountId)?.flag };
      if (online.length < onlineLimit) online.push(player);
      if (entry.isGuest === true && guests.length < guestsLimit) guests.push(player);
    }
    setText(byId('admin-games-count'), `(${inGame})`);
    setText(byId('admin-guests-count'), `(${guestCount})`);
    moreOnline.hidden = onlineCount <= onlineLimit;
    moreGuests.hidden = guestCount <= guestsLimit;
    renderPlayers(byId('admin-online'), online, [], 'Brak graczy online.');
    renderPlayers(byId('admin-guests'), guests, GUEST_ACTIONS, 'Brak aktywnych gości.');
  }

  function schedulePresenceRender() {
    if (presenceTimer !== undefined) return;
    presenceTimer = setTimeout(() => {
      presenceTimer = undefined;
      try { if (overview) renderPresence(); }
      catch { setStatus('dashboard', 'Nie udało się wyświetlić obecności graczy.', true); }
    }, PRESENCE_RENDER_DELAY_MS);
  }

  function renderOverview() {
    const list = document.createDocumentFragment();
    for (const room of overview.lobbies) {
      const status = room.status === 'running' ? 'Mecz trwa' : 'Oczekiwanie w lobby';
      const row = text('li', '', 'admin-room');
      row.append(text('strong', `Pokój ${room.code}`), text('span', `${status} · ${room.player_count}/${room.max_players} graczy`));
      list.append(row);
    }
    if (!list.childElementCount) list.append(text('li', 'Brak aktywnych pokojów.'));
    lobbiesList.replaceChildren(list);
    accountsById = new Map(overview.accounts.map((player) => [player.id, player]));
    renderAccounts();
    renderPresence();
  }

  function lockDashboard(message = '') {
    gateRevision += 1;
    adminPassword = '';
    stopPresence?.();
    stopPresence = null;
    presence = [];
    clearTimeout(presenceTimer);
    presenceTimer = undefined;
    accountsById.clear();
    guestEdits.clear();
    accountLimit = onlineLimit = guestsLimit = PLAYER_PAGE_SIZE;
    for (const target of [accountsList, byId('admin-online'), byId('admin-guests')]) {
      lists.delete(target);
      target.replaceChildren();
    }
    overview = null;
    action.close();
    accountsList.replaceChildren();
    lobbiesList.replaceChildren();
    search.value = '';
    dashboard.hidden = lock.hidden = true;
    gate.hidden = false;
    password.value = '';
    setStatus('dashboard');
    setStatus('login', message, Boolean(message));
  }

  async function fetchOverview(pass) {
    const result = await adminRpc('fw_admin_get_overview', { p_admin_pass: pass });
    if (result.ok && result.data === null) throw new Error(INCORRECT_PASSWORD);
    if (!result.ok || !Array.isArray(result.data?.accounts) || !Array.isArray(result.data?.lobbies)) {
      throw new Error('Nie udało się pobrać danych panelu. Odblokuj panel ponownie.');
    }
    return result.data;
  }

  function syncPhotoControls(flag) {
    removePhoto.hidden = !flag.image;
    photoStatus.textContent = flag.image ? 'Zdjęcie gotowe' : 'Nie wybrano pliku';
  }

  function openAction(player, mode) {
    if (mode === 'reset' && overview.reset_available === false) {
      setStatus('dashboard', RESET_UNAVAILABLE, true);
      return;
    }
    actionForm.reset();
    activeAction = { player, mode, flag: normalizePlayerFlag(player.flag) || DEFAULT_PLAYER_FLAG, revision: 0 };
    const isFlag = mode === 'flag';
    flagEditor.hidden = !isFlag;
    newPasswordField.hidden = mode !== 'reset';
    newPassword.required = mode === 'reset';
    nicknameField.hidden = mode !== 'nickname';
    newNickname.required = mode === 'nickname';
    actionSubmit.disabled = isFlag && player.isGuest === true;
    const nickname = player.nickname || player.login;
    newNickname.value = mode === 'nickname' ? nickname : '';
    const labels = {
      flag: ['Flaga', 'Zapisz flagę'],
      reset: ['Reset hasła', 'Potwierdź reset'],
      nickname: ['Zmiana nicku', 'Zapisz nick'],
    }[mode];
    byId('admin-action-title').textContent = `${labels[0]} gracza ${nickname}`;
    actionSubmit.textContent = labels[1];
    const design = activeAction.flag.image ? DEFAULT_PLAYER_FLAG : activeAction.flag;
    layout.value = design.layout;
    symbol.value = design.symbol;
    colors.forEach((select, index) => { select.value = design.colors[index]; });
    colors[2].disabled = design.layout === 'bicolor';
    preview.src = playerFlagImageSource(activeAction.flag);
    syncPhotoControls(activeAction.flag);
    setStatus('action');
    action.showModal();
    if (isFlag && player.isGuest) stopPresence?.requestGuestFlag?.(player.sessionId);
  }

  login.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = login.querySelector('button');
    const pass = password.value;
    const revision = ++gateRevision;
    password.value = '';
    submit.disabled = true;
    setStatus('login');
    try {
      const loadingOverview = fetchOverview(pass);
      stopPresence?.();
      stopPresence = subscribeToOnlinePresence({
        sessionId: crypto.randomUUID(),
        onPresence: (players) => {
          if (revision !== gateRevision) return;
          presence = players;
          schedulePresenceRender();
        },
        onGuestFlag: (sessionId, flag) => {
          if (revision !== gateRevision || !flag) return;
          const current = activeAction;
          if (current?.player.sessionId === sessionId && current.mode === 'flag' && current.revision === 0) {
            preview.src = playerFlagImageSource(flag);
            syncPhotoControls(flag);
            if (!flag.image) {
              current.flag = flag;
              layout.value = flag.layout;
              symbol.value = flag.symbol;
              colors.forEach((select, index) => { select.value = flag.colors[index]; });
              colors[2].disabled = flag.layout === 'bicolor';
            }
          }
          guestEdits.set(sessionId, { ...guestEdits.get(sessionId), flag });
          schedulePresenceRender();
        },
      });
      const data = await loadingOverview;
      if (revision !== gateRevision) return;
      overview = data;
      adminPassword = pass;
      gate.hidden = true;
      dashboard.hidden = lock.hidden = false;
      selectTab(tabs[0]);
      renderOverview();
    } catch (error) {
      if (revision === gateRevision) lockDashboard(error.message || 'Nie udało się odblokować panelu.');
    } finally {
      submit.disabled = false;
    }
  });
  lock.addEventListener('click', () => lockDashboard());
  window.addEventListener('pagehide', () => lockDashboard());
  moreAccounts.addEventListener('click', () => {
    try { accountLimit += PLAYER_PAGE_SIZE; renderAccounts(); }
    catch { setStatus('dashboard', 'Nie udało się wyświetlić kont.', true); }
  });
  moreOnline.addEventListener('click', () => {
    onlineLimit += PLAYER_PAGE_SIZE;
    schedulePresenceRender();
  });
  moreGuests.addEventListener('click', () => {
    guestsLimit += PLAYER_PAGE_SIZE;
    schedulePresenceRender();
  });
  search.addEventListener('input', () => {
    try { accountLimit = PLAYER_PAGE_SIZE; renderAccounts(); }
    catch { setStatus('dashboard', 'Nie udało się wyświetlić kont.', true); }
  });
  refresh.addEventListener('click', async () => {
    const pass = adminPassword;
    if (!pass) return;
    refresh.disabled = true;
    setStatus('dashboard');
    try {
      const updated = await fetchOverview(pass);
      if (adminPassword !== pass) return;
      overview = updated;
      renderOverview();
    } catch (error) {
      if (adminPassword === pass) lockDashboard(error.message);
    } finally { refresh.disabled = false; }
  });
  byId('admin-action-close').addEventListener('click', () => action.close());
  action.addEventListener('close', () => {
    activeAction = null;
    newPassword.value = '';
    photo.value = '';
  });
  byId('admin-default-flag').addEventListener('click', () => {
    try {
      if (!activeAction || activeAction.saving) return;
      activeAction.revision += 1;
      activeAction.flag = DEFAULT_PLAYER_FLAG;
      layout.value = DEFAULT_PLAYER_FLAG.layout;
      symbol.value = DEFAULT_PLAYER_FLAG.symbol;
      colors.forEach((select, index) => { select.value = DEFAULT_PLAYER_FLAG.colors[index]; });
      colors[2].disabled = false;
      preview.src = playerFlagImageSource(DEFAULT_PLAYER_FLAG);
      syncPhotoControls(activeAction.flag);
      actionSubmit.disabled = false;
      setStatus('action');
    } catch { setStatus('action', 'Nie udało się przygotować flagi domyślnej.', true); }
  });
  const useVectorFlag = () => {
    if (!activeAction || activeAction.saving) return;
    try {
      activeAction.revision += 1;
      activeAction.flag = { layout: layout.value, symbol: symbol.value, colors: colors.map((select) => select.value) };
      colors[2].disabled = layout.value === 'bicolor';
      preview.src = playerFlagImageSource(activeAction.flag);
      syncPhotoControls(activeAction.flag);
      actionSubmit.disabled = false;
      setStatus('action');
    } catch { setStatus('action', 'Nie udało się przygotować flagi.', true); }
  };
  byId('admin-vector-editor').addEventListener('change', useVectorFlag);
  removePhoto.addEventListener('click', useVectorFlag);
  const preparePhoto = async (file) => {
    const current = activeAction;
    if (current?.mode !== 'flag' || current.saving || !file) return;
    const revision = ++current.revision;
    let allowSave = !actionSubmit.disabled;
    actionSubmit.disabled = true;
    photo.value = '';
    setStatus('action');
    photoStatus.textContent = 'Przetwarzanie zdjęcia…';
    try {
      const flag = await makePhotoFlag(file);
      if (current !== activeAction || revision !== current.revision) return;
      current.flag = flag;
      allowSave = true;
      preview.src = playerFlagImageSource(flag);
      syncPhotoControls(flag);
    } catch {
      if (current === activeAction && revision === current.revision) {
        syncPhotoControls(current.flag);
        setStatus('action', 'Nie udało się wczytać zdjęcia.', true);
      }
    } finally {
      if (current === activeAction && revision === current.revision) actionSubmit.disabled = !allowSave;
    }
  };
  photo.addEventListener('change', () => { void preparePhoto(photo.files?.[0]); });
  bindFlagPhotoClipboard(action, byId('admin-flag-paste-photo'), preparePhoto,
    (message) => setStatus('action', message, true),
    () => activeAction?.mode === 'flag' && !activeAction.saving);
  actionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const pass = adminPassword;
    const current = activeAction;
    if (!pass || !current || actionSubmit.disabled) return;
    current.saving = true;
    actionSubmit.disabled = true;
    const guest = current.player.isGuest === true;
    const body = guest
      ? { p_admin_pass: pass, p_session_id: current.player.sessionId }
      : { p_admin_pass: pass, p_account_id: current.player.id };
    try {
      const isFlag = current.mode === 'flag';
      if (isFlag) body.p_flag = current.flag;
      else if (current.mode === 'nickname') {
        const nickname = normalizeNickname(newNickname.value);
        if (!nickname) throw new Error(NICKNAME_RULE);
        body[guest ? 'p_username' : 'p_new_nickname'] = nickname;
      }
      else {
        body.p_new_password = newPassword.value;
        newPassword.value = '';
      }
      // Zapis nicku lub flagi publikuje zmianę w tej samej transakcji.
      const operations = {
        flag: ['fw_admin_set_player_flag', 'Flaga została zapisana i wysłana do gry.'],
        nickname: ['fw_admin_set_player_nickname', 'Nick został zapisany i wysłany do gry.'],
        reset: ['fw_admin_reset_password', 'Hasło zostało zresetowane.'],
      };
      const [rpc, message] = operations[current.mode];
      const result = await adminRpc(guest ? 'fw_admin_edit_guest_profile' : rpc, body);
      if (adminPassword !== pass || current !== activeAction) return;
      if (!result.ok || result.data !== true) throw new Error(result.error || 'Serwer odrzucił zmianę.');
      if (guest) {
        const id = current.player.sessionId;
        guestEdits.set(id, { ...guestEdits.get(id), ...(isFlag ? { flag: body.p_flag } : { username: body.p_username }) });
        renderPresence();
      } else {
        if (isFlag) current.player.flag = body.p_flag;
        if (current.mode === 'nickname') current.player.nickname = body.p_new_nickname;
        renderAccounts();
        if (isFlag) schedulePresenceRender();
      }
      action.close();
      setStatus('dashboard', message);
    } catch (error) {
      if (current === activeAction) setStatus('action', error.message || 'Nie udało się zapisać zmiany.', true);
    } finally {
      current.saving = false;
      if (current === activeAction) actionSubmit.disabled = false;
    }
  });
}

try {
  initAdmin();
} catch (error) {
  console.error('Nie udało się uruchomić panelu administratora.', error);
  const status = document.getElementById('admin-login-status');
  if (status) status.textContent = 'Nie udało się uruchomić panelu administratora.';
}

import { normalizeNickname, NICKNAME_RULE } from './playerNickname.js';
import { subscribeToOnlinePresence } from './onlineClient.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, buildSupabaseHeaders, isCloudConfigured } from './cloudConfig.js';
import { DEFAULT_PLAYER_FLAG, FLAG_PALETTE, bindFlagPhotoClipboard, makePhotoFlag, normalizePlayerFlag, playerFlagImageSource } from './playerFlag.js';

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

  function renderPlayers(target, players, actions, empty) {
    const list = document.createDocumentFragment();
    for (const player of players) {
      const nickname = player.nickname || player.login;
      const row = text('li', '', 'admin-person');
      const identity = text('div', '', 'admin-identity');
      const image = document.createElement('img');
      image.alt = '';
      image.width = 48;
      image.height = 32;
      image.src = playerFlagImageSource(player.flag);
      const names = text('div', '');
      const title = text('strong', nickname);
      title.title = nickname;
      names.append(title);
      const details = player.statusLabel ?? (nickname !== player.login ? player.login : null);
      if (details) names.append(text('small', details));
      identity.append(image, names);
      row.append(identity);
      if (actions.length) {
        const controls = text('div', '', 'admin-actions');
        for (const [mode, label] of actions) {
          const button = text('button', label, 'account-action-btn');
          button.type = 'button';
          button.addEventListener('click', () => {
            try { openAction(player, mode); }
            catch { setStatus('dashboard', 'Nie udało się otworzyć formularza.', true); }
          });
          controls.append(button);
        }
        row.append(controls);
      }
      list.append(row);
    }
    if (!list.childElementCount) list.append(text('li', empty));
    target.replaceChildren(list);
  }

  function renderAccounts() {
    const filter = search.value.trim().toLocaleLowerCase('pl');
    const accounts = overview?.accounts ?? [];
    const matching = accounts.filter(({ nickname, login }) =>
      `${nickname || login} ${login}`.toLocaleLowerCase('pl').includes(filter));
    byId('admin-accounts-count').textContent = `(${accounts.length})`;
    renderPlayers(accountsList, matching,
      [['nickname', 'Zmień nick'], ['reset', 'Resetuj hasło'], ['flag', 'Zmień flagę']], 'Brak pasujących kont.');
  }

  function renderPresence() {
    const statuses = { menu: 'Menu', lobby: 'Lobby', match: 'W meczu' };
    const players = presence.flatMap((entry) => {
      const nickname = normalizeNickname(entry.username);
      if (!nickname || !Object.hasOwn(statuses, entry.status)) return [];
      const room = /^[A-Z]{8}$/.test(entry.roomCode || '') ? ` · ${entry.roomCode}` : '';
      return [{
        ...entry,
        nickname,
        statusLabel: statuses[entry.status] + room,
      }];
    });
    const guests = players.filter(({ isGuest }) => isGuest === true);
    const inGame = players.filter(({ status }) => status === 'match').length;
    byId('admin-games-count').textContent = `(${inGame})`;
    byId('admin-guests-count').textContent = `(${guests.length})`;
    renderPlayers(byId('admin-online'), players, [], 'Brak graczy online.');
    renderPlayers(byId('admin-guests'), guests,
      [['nickname', 'Zmień nick'], ['flag', 'Zmień flagę']], 'Brak aktywnych gości.');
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
    renderAccounts();
    renderPresence();
  }

  function lockDashboard(message = '') {
    gateRevision += 1;
    adminPassword = '';
    stopPresence?.();
    stopPresence = null;
    presence = [];
    byId('admin-online').replaceChildren();
    byId('admin-guests').replaceChildren();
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
    actionSubmit.disabled = false;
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
      const verified = await adminRpc('fw_admin_verify', { p_admin_pass: pass });
      if (!verified.ok) throw new Error(verified.error);
      if (verified.data !== true) throw new Error(INCORRECT_PASSWORD);
      const data = await fetchOverview(pass);
      if (revision !== gateRevision) return;
      overview = data;
      adminPassword = pass;
      renderOverview();
      gate.hidden = true;
      dashboard.hidden = lock.hidden = false;
      selectTab(tabs[0]);
      stopPresence = subscribeToOnlinePresence({
        sessionId: crypto.randomUUID(),
        onPresence: (players) => {
          if (revision !== gateRevision) return;
          presence = players;
          renderPresence();
        },
      });
    } catch (error) {
      if (revision === gateRevision) lockDashboard(error.message || 'Nie udało się odblokować panelu.');
    } finally {
      submit.disabled = false;
    }
  });
  lock.addEventListener('click', () => lockDashboard());
  window.addEventListener('pagehide', () => lockDashboard());
  search.addEventListener('input', () => {
    try { renderAccounts(); }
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
    actionSubmit.disabled = true;
    photo.value = '';
    setStatus('action');
    photoStatus.textContent = 'Przetwarzanie zdjęcia…';
    try {
      const flag = await makePhotoFlag(file);
      if (current !== activeAction || revision !== current.revision) return;
      current.flag = flag;
      preview.src = playerFlagImageSource(flag);
      syncPhotoControls(flag);
    } catch {
      if (current === activeAction && revision === current.revision) {
        syncPhotoControls(current.flag);
        setStatus('action', 'Nie udało się wczytać zdjęcia.', true);
      }
    } finally {
      if (current === activeAction && revision === current.revision) actionSubmit.disabled = false;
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
        presence = presence.map((entry) => entry.sessionId === current.player.sessionId
          ? { ...entry, ...(isFlag ? { flag: body.p_flag } : { username: body.p_username }) }
          : entry);
        renderPresence();
      } else {
        if (isFlag) current.player.flag = body.p_flag;
        if (current.mode === 'nickname') current.player.nickname = body.p_new_nickname;
        renderAccounts();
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

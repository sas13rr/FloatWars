import { browserUuid, timeoutSignal } from './browserCompat.js';
import { ONLINE_LANDING_SECONDS, validateOnlineLanding } from './onlineLanding.js';
import { pickAutoPlayerColor } from './aiConfig.js';
import { subscribeToOnlinePresence } from './onlinePresence.js';
import {
  COUNTDOWN_SECONDS,
  DEFAULT_MAP_ID,
  MAPS_CONFIG,
  generateRandomGarrisonCapitals,
  getCapitalRange,
  getMapConfigById,
  LEGACY_LARGE_WORLD_SIZE,
  RES_INCOME,
  TERRAIN,
} from './mapsConfig.js';
import { formatCapitalsCountPl } from './geoMath.js';
import { MapEngine } from './mapEngine.js';
import { Camera } from './camera.js';
import { MapRenderer } from './renderer.js';
import {
  GAME_SPEED_LIST,
  LobbyManager,
  SPEED_VOTE_COOLDOWN_SEC,
  SPEED_VOTE_DURATION_SEC,
  computeMajorityThreshold,
  getGameSpeedConfig,
  isValidRoomCode,
  sanitizeRoomCode,
  validateSpawnPoint,
} from './lobbyManager.js';
import {
  GAME_ERROR_MESSAGE,
  GAME_ERROR_TOAST_MS,
  GameSimulation,
  ONLINE_SIMULATION_VERSION,
  PLAYER_ID,
  setLocalPlayerId,
  formatGold,
  formatMatchTime,
  simulateEconomyBalance,
  PLANE_UPKEEP_PER_SEC,
  createMulberry32,
} from './simulation.js';
import { DEFENSE_SHIP_UPKEEP } from './naval.js';
import { GameHud, MOBILE_BP } from './hud.js';
import { DEFAULT_PLAYER_FLAG, FLAG_PALETTE, bindFlagPhotoClipboard, makePhotoFlag, normalizePlayerFlag, playerFlagImageSource } from './playerFlag.js';
import { APP_VERSION, CHANGELOG_SEEN_KEY, NEWS_SEEN_KEY, SoundManager, readSoundPreference, writeSoundPreference } from './soundManager.js';
import { AI_DIFFICULTIES, MAX_BOT_COUNT, getMapParticipantLimits, getMinBotCountForMap } from './aiConfig.js';
import { normalizeNickname, NICKNAME_RULE } from './playerNickname.js';
import { AccountManager, CLOUD_PASSWORD_MIN_LENGTH } from './accountManager.js';
import { OnlineClient, ONLINE_RULES_VERSION, RECONNECT_TIMEOUT_MS, subscribeToLiveProfiles } from './onlineClient.js';

import { getCloudStatusInfo, isCloudConfigured, LOCAL_LOBBY_LABEL, ONLINE_SOON_LABEL } from './cloudConfig.js';
import {
  SaveManager,
  exportSaveToJsonString,
  parseImportedSaveJson,
  serializeMatchState,
  getSavedOnlinePlayers,
} from './saveManager.js';

const ONLINE_ROOM_SESSION_KEY = 'floatwars.online.room';
const RESIZE_DEBOUNCE_MS = 150;
const ARMY_WHEEL_STEP = 0.10;
const LONG_PRESS_MS = 400;
const LONG_PRESS_TOLERANCE_PX = 14;

/**
 * Główny koordynator aplikacji FloatWars (Cegła 3):
 * - Spina przepływ Menu Główne -> Lobby (do 200 Botów, do 44 Nacji, 4 poziomy trudności AI)
 *   -> Odliczanie (pulsujący radar spawnu) -> Aktywny Mecz (ekspansja, walka, budynki [1-4],
 *   Drzewko Badań [T], Dyplomacja pod PPM, cel 85% lądu).
 */
const SAVE_LOBBY_POLL_MS = 2500;

class FloatWarsApp {
  constructor() {
    this.canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('map-canvas'));

    // Menu Główne — pasek konta (Top Bar) i Wczytaj grę
    this.topbarProfileFlag = document.getElementById('topbar-profile-flag');
    this.accountUserLabel = document.getElementById('account-user-label');
    this.cloudStatusPill = document.getElementById('cloud-status-pill');
    this.cloudStatusDot = document.getElementById('cloud-status-dot');
    this.cloudStatusLabel = document.getElementById('cloud-status-label');
    this.logoutBtn = document.getElementById('btn-logout');
    this.openLoadGameBtn = document.getElementById('btn-open-load-game');

    // Menu Główne
    this.menuOverlay = document.getElementById('menu-overlay');
    this.playerNickInput = /** @type {HTMLInputElement | null} */ (
      document.getElementById('player-nick-input')
    );
    this.modeSoloBtn = document.getElementById('mode-solo-btn');
    this.modeCreateBtn = document.getElementById('mode-create-btn');
    this.modePublicBtn = document.getElementById('mode-public-btn');
    this.joinCodeForm = document.getElementById('join-code-form');
    this.joinCodeInput = /** @type {HTMLInputElement | null} */ (
      document.getElementById('join-code-input')
    );
    this.joinCodeError = document.getElementById('join-code-error');

    // Kolejka publiczna
    this.searchingOverlay = document.getElementById('searching-overlay');
    this.cancelSearchBtn = document.getElementById('cancel-search-btn');

    // Lobby
    this.lobbyOverlay = document.getElementById('lobby-overlay');
    this.lobbyTitle = document.getElementById('lobby-title');
    this.lobbySubtitle = document.getElementById('lobby-subtitle');
    this.lobbyRoomBar = document.getElementById('lobby-room-bar');
    this.visPrivateBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('vis-private-btn')
    );
    this.visPublicBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('vis-public-btn')
    );
    this.lobbyCodeValue = document.getElementById('lobby-code-value');
    this.copyCodeBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('copy-code-btn')
    );
    this.copyLobbyLinkBtn = document.getElementById('copy-lobby-link-btn');
    this.rerollCodeBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('reroll-code-btn')
    );
    this.lobbyLoadSavedBtn = document.getElementById('btn-lobby-load-saved');
    this.savedLobbyBanner = document.getElementById('saved-lobby-banner');
    this.savedLobbyTitle = document.getElementById('saved-lobby-title');
    this.savedLobbyMeta = document.getElementById('saved-lobby-meta');
    this.clearSavedLobbyBtn = document.getElementById('btn-clear-saved-lobby');
    this.lobbyMapGrid = document.getElementById('lobby-map-grid');
    this.lobbyMapSummary = document.getElementById('lobby-map-summary');
    this.maxPlayersSettingRow = document.getElementById('max-players-setting-row');
    this.maxPlayersSlider = /** @type {HTMLInputElement | null} */ (
      document.getElementById('max-players-slider')
    );
    this.maxPlayersValue = document.getElementById('max-players-value');
    this.maxPlayersTickMid = document.getElementById('max-players-tick-mid');
    this.maxPlayersTickMax = document.getElementById('max-players-tick-max');
    this.botCountSlider = /** @type {HTMLInputElement | null} */ (
      document.getElementById('bot-count-slider')
    );
    this.botCountValue = document.getElementById('bot-count-value');
    this.botTickMin = document.getElementById('bot-tick-min');
    this.botTickMid = document.getElementById('bot-tick-mid');
    this.botTickMax = document.getElementById('bot-tick-max');
    this.nationCountSlider = /** @type {HTMLInputElement | null} */ (
      document.getElementById('nation-count-slider')
    );
    this.disableNationsToggle = /** @type {HTMLInputElement | null} */ (
      document.getElementById('disable-nations-toggle')
    );
    this.seasonsToggle = /** @type {HTMLInputElement | null} */ (
      document.getElementById('seasons-toggle')
    );
    this.nationCountValue = document.getElementById('nation-count-value');
    this.nationTickMid = document.getElementById('nation-tick-mid');
    this.nationTickMax = document.getElementById('nation-tick-max');
    this.difficultyButtons = Array.from(document.querySelectorAll('.diff-btn:not(.speed-btn)'));
    this.difficultyDescription = document.getElementById('difficulty-description');
    this.speedButtons = Array.from(document.querySelectorAll('.speed-btn'));
    this.saveModeSettingRow = document.getElementById('save-mode-setting-row');
    this.saveModeVoteBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('save-mode-vote-btn')
    );
    this.saveModeHostBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('save-mode-host-btn')
    );
    this.lobbyPlayersCard = document.getElementById('lobby-players-card');
    this.lobbyPlayersList = document.getElementById('lobby-players-list');
    this.lobbyPlayersCount = document.getElementById('lobby-players-count');
    this.lobbyStartBtn = document.getElementById('btn-lobby-start');
    this.lobbyReadyBtn = document.getElementById('btn-lobby-ready');
    this.lobbyReadyCount = document.getElementById('lobby-ready-count');
    this.lobbyReadyHint = document.getElementById('lobby-ready-hint');
    this.lobbyBackBtn = document.getElementById('lobby-back-btn');

    // HUD gry
    this.hudLayer = document.getElementById('game-hud');
    this.hudMenuBtn = document.getElementById('hud-menu-btn');
    this.hudMapName = document.getElementById('hud-map-name');
    this.hudMapMeta = document.getElementById('hud-map-meta');
    this.countdownBar = document.getElementById('countdown-bar');
    this.countdownPrompt = document.getElementById('countdown-prompt');
    this.onlineVoteDialog = document.getElementById('online-vote-dialog');
    this.onlineVoteTitle = document.getElementById('online-vote-title');
    this.onlineVoteTimer = document.getElementById('online-vote-timer');
    this.onlineVoteTimerText = document.getElementById('online-vote-seconds');
    this.onlineVoteCount = document.getElementById('online-vote-count');
    this.onlineVoteYes = document.getElementById('online-vote-yes');
    this.onlineVoteNo = document.getElementById('online-vote-no');
    this.onlinePauseCooldown = document.getElementById('online-pause-cooldown');
    this.onlineSpeedCooldown = document.getElementById('online-speed-cooldown');
    this.countdownSecondsEl = document.getElementById('countdown-seconds');
    this.countdownProgressEl = document.getElementById('countdown-progress');
    this.skipCountdownBtn = document.getElementById('skip-countdown-btn');
    this.startBanner = document.getElementById('start-banner');
    this.spawnErrorToast = document.getElementById('spawn-error-toast');
    this.readoutPrimary = document.getElementById('readout-primary');
    this.readoutCoords = document.getElementById('readout-coords');
    this.zoomReadout = document.getElementById('zoom-readout');
    this.zoomInBtn = document.getElementById('zoom-in-btn');
    this.zoomOutBtn = document.getElementById('zoom-out-btn');
    this.resetCameraBtn = document.getElementById('reset-camera-btn');

    // Klikalna Minimapa (prawy dolny róg)
    this.minimapWrap = document.getElementById('hud-minimap-wrap');
    this.minimapToggleBtn = document.getElementById('hud-minimap-toggle');
    this.minimapBody = document.getElementById('hud-minimap-body');
    this.minimapCanvas = /** @type {HTMLCanvasElement | null} */ (
      document.getElementById('hud-minimap-canvas')
    );
    this.minimapCollapsed = false;
    this.minimapPointerId = null;
    this.minimapViewport = window.matchMedia(`(max-width: ${MOBILE_BP}px)`);

    // Pasek głosowania za zapisem meczu (Lobby mode: vote)
    this.saveVoteBar = document.getElementById('save-vote-bar');
    this.saveVoteHome = this.saveVoteBar?.parentElement || null;
    this.cloudLobbyBusy = false;
    this.cloudLobbyPolling = false;
    this.saveVoteText = document.getElementById('save-vote-text');
    this.saveVoteYesBtn = document.getElementById('btn-save-vote-yes');
    this.saveVoteNoBtn = document.getElementById('btn-save-vote-no');

    // Pasek głosowania większościowego (>50%) za zmianą prędkości gry w Lobby
    this.speedVoteBar = document.getElementById('speed-vote-bar');
    this.speedVoteText = document.getElementById('speed-vote-text');
    this.speedVoteYesBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-speed-vote-yes')
    );
    this.speedVoteNoBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-speed-vote-no')
    );

    // Modal ESC
    this.escapeModal = document.getElementById('escape-modal');
    this.escapeModalMeta = document.getElementById('escape-modal-meta');
    this.escSpeedSection = document.getElementById('esc-speed-section');
    this.escSpeedCurrent = document.getElementById('esc-speed-current');
    this.escSpeedSoloNote = document.getElementById('esc-speed-solo-note');
    this.escSpeedVoteGroup = document.getElementById('esc-speed-vote-group');
    this.escSpeedVoteHint = document.getElementById('esc-speed-vote-hint');
    this.escSpeedFeedback = document.getElementById('esc-speed-feedback');
    this.escSpeedButtons = Array.from(document.querySelectorAll('.esc-speed-btn'));
    this.escResumeBtn = document.getElementById('esc-resume-btn');
    this.escSaveAccountBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('esc-save-account-btn')
    );
    this.escExportFileBtn = document.getElementById('esc-export-file-btn');
    this.escSaveFeedback = document.getElementById('esc-save-feedback');
    this.escLobbyBtn = document.getElementById('esc-lobby-btn');
    this.escMenuBtn = document.getElementById('esc-menu-btn');

    // Modal Konta (Login + Hasło)
    this.authPanel = document.getElementById('profile-auth-panel');
    this.authTabLoginBtn = document.getElementById('auth-tab-login');
    this.authTabRegisterBtn = document.getElementById('auth-tab-register');
    this.authForm = document.getElementById('auth-form');
    this.authLoginInput = /** @type {HTMLInputElement | null} */ (
      document.getElementById('auth-login-input')
    );
    this.authPasswordInput = /** @type {HTMLInputElement | null} */ (
      document.getElementById('auth-password-input')
    );
    this.authErrorMsg = document.getElementById('auth-error-msg');
    this.authSubmitBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('auth-submit-btn')
    );
    this.authMode = 'login';

    // Modal Wczytywania Gry / Zapisanych Lobby
    this.loadGameModal = document.getElementById('load-game-modal');
    this.loadCloseBtn = document.getElementById('load-close-btn');
    this.loadFilterAllBtn = document.getElementById('load-filter-all');
    this.loadFilterSoloBtn = document.getElementById('load-filter-solo');
    this.loadFilterLobbyBtn = document.getElementById('load-filter-lobby');
    this.importSaveBtn = document.getElementById('btn-import-save');
    this.importSaveFileInput = /** @type {HTMLInputElement | null} */ (
      document.getElementById('import-save-file')
    );
    this.loadSavesStatus = document.getElementById('load-saves-status');
    this.loadSavesList = document.getElementById('load-saves-list');
    this.loadFilter = 'all';
    this.isLoadModalOpen = false;
    this.activeSaveVote = null;
    this.activeSpeedVote = null;
    this.speedVoteCooldownUntil = 0;

    // Toast ładowania mapy
    this.loadingToast = document.getElementById('loading-toast');
    this.loadingText = document.getElementById('loading-text');

    // Moduły silnika
    this.engine = new MapEngine();
    this.camera = new Camera();
    this.renderer = new MapRenderer(this.canvas);
    this.renderer.onFlagLoad = () => { this.needsRender = true; };
    this.lobbyManager = new LobbyManager();
    this.accountManager = new AccountManager();
    this.saveManager = new SaveManager({ accountManager: this.accountManager });
    this.simulation = new GameSimulation();
    this.soundManager = new SoundManager();
    this.hud = new GameHud({
      onSound: (effect) => this.soundManager.play(effect),
      onPauseToggle: () => this.toggleSimulationPause(),
      onOpenMenu: () => this.openEscapeModal(),
      onSpeedBadgeClick: () => this.openEscapeModal(),
      onStepSoloSpeed: (delta, wrap = false) => this.stepSoloSpeed(delta, wrap),
      onTogglePlacement: (mode) => this.togglePlacementMode(mode),
      onAimMissile: (siloId, type, target) => {
        const check = this.simulation.getMissileLaunchInfo(PLAYER_ID, siloId, type);
        if (!check.ok) return;
        this.pendingMissileStrike = { siloId, type, target };
        this.setPlacementMode('missile');
      },
      onConfirmMissile: () => this.confirmMissileStrike(),
      onAimAirDrop: () => this.setPlacementMode('airdrop'),
      onDispatchAirPatrol: (x, y) => {
        const result = this.runPlayerCommand('attack', 'patrol', [x, y],
          () => this.simulation.launchAirPatrol(PLAYER_ID, x, y));
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
        return result;
      },
      onBuildDefenseShip: (portId) => {
        const result = this.runPlayerCommand('build', 'ship', [portId],
          () => this.simulation.naval.buildDefenseShip(this.simulation, PLAYER_ID, portId));
        if (result.ok && !result.queued) this.soundManager.play('build');
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
        return result;
      },
      onDeployDefenseShip: (x, y) => {
        const result = this.runPlayerCommand('attack', 'deployShip', [x, y],
          () => this.simulation.naval.deployDefenseShip(this.simulation, PLAYER_ID, x, y));
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
        return result;
      },
      onCancelPlacement: () => this.setPlacementMode('none'),
      onArmyPercentChange: (pct) => this.setArmySendPercent(pct),
      onSoldierRatioChange: (ratio) => this.setSoldierRatio(ratio),
      onCancelAttack: (attackId) => this.handleCancelAttack(attackId),
      onCancelNavalTransport: (transportId) => this.handleCancelNavalTransport(transportId),
      onUnlockTech: (techId) => this.handleUnlockTech(techId),
      onUpgradeCity: (cityId) => this.handleUpgradeCity(cityId),
      onUpgradeFarm: (farmId) => {
        if (this.state !== 'running') return { ok: false };
        const result = this.runPlayerCommand('build', 'farm', [farmId],
          () => this.simulation.upgradeFarm(PLAYER_ID, farmId));
        if (result.ok) {
          this.hud.sync(this.simulation, this.placementMode, true);
          this.needsRender = true;
        }
        return result;
      },
      onProposeAlliance: (nationId) => {
        const res = this.runPlayerCommand('diplomacy', 'propose_alliance', [nationId],
          () => this.simulation.proposeAllianceToNation(nationId));
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
        return res;
      },
      onBreakAlliance: (nationId) => {
        const res = this.runPlayerCommand('diplomacy', 'break_alliance', [nationId],
          () => this.simulation.breakAllianceWithNation(nationId));
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
        return res.ok;
      },
      onSendTroops: (nationId, pct) => {
        const res = this.runPlayerCommand('diplomacy', 'send_troops', [nationId, pct],
          () => this.simulation.sendTroopsToNation(nationId, pct));
        this.hud.sync(this.simulation, this.placementMode, true);
        return res;
      },
      onSendGold: (nationId, pct) => {
        const res = this.runPlayerCommand('diplomacy', 'send_gold', [nationId, pct],
          () => this.simulation.sendGoldToNation(nationId, pct));
        this.hud.sync(this.simulation, this.placementMode, true);
        return res;
      },
      onRespondAllianceOffer: (offerId, accept) => {
        this.runPlayerCommand('diplomacy', 'respond_alliance', [offerId, accept],
          () => this.simulation.respondToAllianceOffer(offerId, accept));
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
      },
      onToggleEmbargo: (nationId) => {
        const res = this.runPlayerCommand('diplomacy', 'toggle_embargo', [nationId],
          () => this.simulation.toggleEmbargoWithNation(nationId));
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
        return res;
      },
      onQuickChat: (nationId, type, attackTargetId) => {
        const res = this.runPlayerCommand('diplomacy', 'quick_chat', [nationId, type, attackTargetId ?? null],
          () => this.simulation.sendQuickChatToNation(nationId, type, attackTargetId));
        this.hud.sync(this.simulation, this.placementMode, true);
        this.needsRender = true;
        return res;
      },
      onFocusWorldPoint: (wx, wy) => {
        this.hasUserMovedCamera = true;
        this.camera.centerOn(wx, wy, true);
        this.needsRender = true;
      },
      onEndgameReplay: () => this.restartMatch(),
      onEndgameSpectate: () => this.observeOnlineMatch(),
      onEndgameLobby: () => this.returnToLobbyFromGame(),
      onEndgameMenu: () => this.returnToMainMenu(),
    });

    /** @type {'menu' | 'searching' | 'lobby' | 'countdown' | 'running'} */
    this.state = 'menu';
    this.matchState = 'MENU';
    /** @type {'none' | 'city' | 'fort' | 'factory' | 'farm' | 'port' | 'capital' | 'mine' | 'militaryBase' | 'airbase' | 'radar' | 'silo' | 'sam' | 'airdrop' | 'missile'} */
    this.placementMode = 'none';
    this.pendingMissileStrike = null;
    this.isEscapeModalOpen = false;
    this.selectedMapId = DEFAULT_MAP_ID;
    this.baseMapData = null;
    this.currentMapData = null;
    this.currentMatchSeed = 2026;
    this.hoveredCapital = null;
    this.hasUserMovedCamera = false;
    this.loadSequence = 0;

    // Punkt startowy gracza i komunikaty walidacji
    this.playerSpawn = null;
    this.flashedCapitalId = null;
    this.flashedCapitalTimer = 0;
    this.spawnErrorTimer = 0;

    // Odliczanie i kolejka
    this.countdownRemaining = COUNTDOWN_SECONDS;
    this.lastDisplayedCountdownSec = -1;
    this.startBannerRemaining = 0;
    this.searchingTimerId = null;
    this.copyFeedbackTimerId = null;

    // Ambientowy ruch w Menu i lekki zegar mikro-animacji 2.5D
    this.ambientDriftPhase = 0;
    this.animTimeSec = 0;
    this.lastMicroAnimRenderTime = 0;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Obsługa pointerów
    this.activePointers = new Map();
    this.isDragging = false;
    this.pointerDownPos = null;
    this.pointerDownButton = -1;
    this.pointerMovedEnough = false;
    this.lastPointerX = 0;
    this.lastPointerY = 0;
    this.lastPinchDistance = 0;
    this.pointerScreenX = -9999;
    this.pointerScreenY = -9999;
    this.pointerClientX = -9999;
    this.pointerClientY = -9999;

    // Dedykowane gesty dotykowe Mobile (1 palec pan/tap, 2 palce pinch-to-zoom, long-press 450ms)
    this.touchMode = 'none';
    this.touchStartPos = null;
    this.touchLastPos = null;
    this.touchMovedEnough = false;
    this.touchPinchDist = 0;
    this.longPressTimerId = null;
    this.longPressTriggered = false;

    this.lastFrameTime = performance.now();
    this.lastRenderedZoomText = '';
    this.needsRender = true;
    this.lastCamX = NaN;
    this.lastCamY = NaN;
    this.lastCamZoom = NaN;
  }

  bindPlayerFlagEditor() {
    try {
      const modal = document.getElementById('profile-modal');
      this.profileDialog = modal;
      const openProfile = () => {
        try {
          this.setProfileMode(this.accountManager.isLoggedIn() ? 'account' : this.profileMode);
          if (!modal.open) modal.showModal();
        } catch (error) {
          console.warn('Nie udało się otworzyć profilu.', error);
        }
      };
      document.getElementById('btn-open-profile')?.addEventListener('click', openProfile);
      document.getElementById('btn-lobby-profile')?.addEventListener('click', openProfile);
      const controls = document.getElementById('player-flag-controls');
      const preview = document.getElementById('player-flag-preview');
      const layout = document.getElementById('player-flag-layout');
      const symbol = document.getElementById('player-flag-symbol');
      const colors = [1, 2, 3].map((i) => document.getElementById(`player-flag-color-${i}`));
      const mode = document.getElementById('player-profile-mode');
      const photo = document.getElementById('player-flag-photo');
      const photoStatus = document.getElementById('player-flag-photo-status');
      const removePhoto = document.getElementById('player-flag-remove-photo');
      const save = document.getElementById('player-flag-save');
      const status = document.getElementById('player-flag-status');
      const form = document.getElementById('profile-nickname-form');
      const nick = document.getElementById('profile-nickname');
      const password = document.getElementById('profile-password');
      const nickStatus = document.getElementById('profile-nickname-status');
      const nickSubmit = form.querySelector('button');
      let draft;
      let revision = 0;
      let saving = false;
      const syncPhotoControls = () => {
        removePhoto.hidden = !draft.image;
        photoStatus.textContent = draft.image ? 'Zdjęcie gotowe' : 'Nie wybrano pliku';
      };
      for (const select of colors) {
        for (const [value, label] of FLAG_PALETTE) select.add(new Option(label, value));
      }
      let editorOwner;
      let savedFlagKey;
      this.syncProfileEditor = (session) => {
        const owner = session?.userId ?? session?.loginKey ?? null;
        const flag = this.lobbyManager.profile.flag;
        const flagKey = JSON.stringify(flag);
        const ownerChanged = editorOwner !== owner;
        if (ownerChanged || savedFlagKey !== flagKey) {
          revision += 1;
          draft = flag;
          savedFlagKey = flagKey;
          const design = draft.image ? DEFAULT_PLAYER_FLAG : draft;
          layout.value = design.layout;
          symbol.value = design.symbol;
          colors.forEach((select, i) => { select.value = design.colors[i]; });
          colors[2].disabled = design.layout === 'bicolor';
          preview.src = playerFlagImageSource(draft);
          syncPhotoControls();
          photo.value = '';
          save.disabled = true;
          status.textContent = '';
        }
        if (ownerChanged) {
          editorOwner = owner;
          form.reset();
          nickStatus.textContent = '';
        }
        mode.textContent = session?.userId ? 'Konto w chmurze. Zapisana flaga jest dostępna po zalogowaniu.'
          : session ? 'Konto lokalne. Flaga jest zapisywana w tej przeglądarce.'
          : 'Tryb gościa. Flaga jest zapisywana w tej przeglądarce.';
        form.hidden = !session;
        nick.disabled = password.disabled = nickSubmit.disabled = !session?.canChangeNickname;
        if (session?.userId && !session.canChangeNickname) nickStatus.textContent = 'Zmiana nicku jest niedostępna na tym serwerze.';
      };
      const useVectorFlag = () => {
        if (saving) return;
        try {
          revision += 1;
          draft = { layout: layout.value, colors: colors.map((select) => select.value), symbol: symbol.value };
          colors[2].disabled = draft.layout === 'bicolor';
          preview.src = playerFlagImageSource(draft);
          syncPhotoControls();
          save.disabled = false;
          status.textContent = '';
        } catch {
          status.textContent = 'Nie udało się przygotować flagi.';
        }
      };
      controls.addEventListener('change', useVectorFlag);
      removePhoto.addEventListener('click', useVectorFlag);
      const preparePhoto = async (file) => {
        if (!file || saving) return;
        const request = ++revision;
        save.disabled = true;
        status.textContent = '';
        photoStatus.textContent = 'Przetwarzanie zdjęcia…';
        try {
          const resized = await makePhotoFlag(file);
          if (request !== revision) return;
          draft = resized;
          preview.src = playerFlagImageSource(draft);
          save.disabled = false;
          syncPhotoControls();
        } catch {
          if (request === revision) {
            syncPhotoControls();
            status.textContent = 'Nie udało się wczytać zdjęcia. Wybierz poprawny plik do 20 MB.';
          }
        }
      };
      photo.addEventListener('change', () => {
        const file = photo.files?.[0];
        photo.value = '';
        void preparePhoto(file);
      });
      bindFlagPhotoClipboard(modal, document.getElementById('player-flag-paste-photo'),
        preparePhoto, (message) => { status.textContent = message; }, () => !saving && !controls.hidden);
      save.addEventListener('click', async () => {
        if (saving) return;
        const request = ++revision;
        const flag = draft;
        const session = this.accountManager.getSession();
        saving = true;
        save.disabled = true;
        for (const control of [photo, removePhoto, layout, symbol, ...colors]) control.disabled = true;
        try {
          const pending = session ? this.accountManager.saveProfileFlag(flag) : null;
          if (!session) this.guestFlag = flag;
          this.lobbyManager.setFlag(flag, !session);
          this.renderProfileBadge();
          this.applyVisualProfileFlags(this.onlineMatch ? this.online : null);
          savedFlagKey = JSON.stringify(flag);
          status.textContent = 'Zapisano profil';
          this.showOnlineProblem('Zapisano profil');
          const result = await pending;
          if (request !== revision) return;
          if (result && !result.ok) throw new Error(`Zapisano lokalnie. ${result.error}`);
          await this.syncOwnLobbyProfile();
        } catch (error) {
          if (request !== revision) return;
          save.disabled = false;
          status.textContent = error.message || 'Nie udało się zapisać flagi.';
        } finally {
          saving = false;
          for (const control of [photo, removePhoto, layout, symbol]) control.disabled = false;
          colors.forEach((select, i) => { select.disabled = i === 2 && layout.value === 'bicolor'; });
        }
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const currentAccount = () => {
          const session = this.accountManager.getSession();
          return session?.userId ?? session?.loginKey;
        };
        const accountId = currentAccount();
        if (!accountId || nickSubmit.disabled) return;
        const currentPassword = password.value;
        password.value = '';
        nickSubmit.disabled = true;
        try {
          const result = await this.accountManager.changeNickname(nick.value, currentPassword);
          if (currentAccount() !== accountId) return;
          if (!result.ok) throw new Error(result.error);
          this.applyProfileSession();
          this.renderAccountState();
          nick.value = '';
          nickStatus.textContent = 'Zapisano profil';
          this.showOnlineProblem('Zapisano profil');
          await this.syncOwnLobbyProfile();
        } catch (error) {
          if (currentAccount() === accountId) {
            nickStatus.textContent = error.message || 'Nie udało się zmienić nicku.';
          }
        } finally {
          nickSubmit.disabled = !this.accountManager.getSession()?.canChangeNickname;
        }
      });
    } catch (error) {
      console.warn('Nie udało się uruchomić profilu gracza.', error);
    }
  }

  applyProfileSession() {
    try {
      const session = this.accountManager.getSession();
      this.lobbyManager.setNickname(session?.nickname || session?.login || this.guestNick, !session);
      this.lobbyManager.setFlag(session ? session.flag || DEFAULT_PLAYER_FLAG : this.guestFlag, false);
      if (this.playerNickInput) {
        this.playerNickInput.value = this.lobbyManager.profile.nick;
        this.playerNickInput.readOnly = Boolean(session);
      }
      this.syncProfileEditor?.(session);
      this.applyVisualProfileFlags(this.onlineMatch ? this.online : null);
    } catch (error) {
      console.warn('Nie udało się wyświetlić profilu gracza.', error);
    }
  }

  bindSoundAndChangelog() {
    try {
      const muteButtons = document.querySelectorAll('[data-sound-mute]');
      const syncMuteButtons = () => {
        const muted = this.soundManager.muted;
        for (const button of muteButtons) {
          button.textContent = muted ? '🔇' : '🔊';
          button.setAttribute('aria-pressed', String(muted));
          button.title = muted ? 'Włącz dźwięk' : 'Wycisz dźwięk';
        }
      };
      syncMuteButtons();
      for (const button of muteButtons) {
        button.addEventListener('click', () => {
          try {
            this.soundManager.setMuted(!this.soundManager.muted);
            this.soundManager.unlock();
            this.soundManager.play('click');
            syncMuteButtons();
          } catch (error) {
            console.warn('Nie udało się zmienić ustawienia dźwięku.', error);
          }
        });
      }

      const unlockSound = (event) => {
        if (event.isTrusted) this.soundManager.unlock();
      };
      document.addEventListener('pointerup', unlockSound, { capture: true, passive: true });
      document.addEventListener('keydown', unlockSound, { capture: true, passive: true });
      document.addEventListener('click', (event) => {
        try {
          const button = event.target.closest?.('button:not(:disabled), summary, a[href]');
          if (!event.isTrusted || !button || button.hasAttribute('data-sound-mute')) return;
          this.soundManager.unlock();
          this.soundManager.play('click');
        } catch {
          // Obsługa kliknięcia działa także bez dźwięku.
        }
      }, true);

      const openButton = document.getElementById('btn-open-changelog');
      const unreadDot = document.getElementById('changelog-unread');
      const versionLabel = document.getElementById('changelog-current-version');
      this.changelogDialog = document.getElementById('changelog-modal');
      if (versionLabel) versionLabel.textContent = APP_VERSION;
      if (unreadDot) unreadDot.hidden = readSoundPreference(CHANGELOG_SEEN_KEY) === APP_VERSION;
      openButton?.addEventListener('click', () => {
        try {
          if (!this.changelogDialog || this.changelogDialog.open) return;
          this.changelogDialog.showModal();
          writeSoundPreference(CHANGELOG_SEEN_KEY, APP_VERSION);
          if (unreadDot) unreadDot.hidden = true;
        } catch (error) {
          console.warn('Nie udało się otworzyć historii zmian.', error);
        }
      });
    } catch (error) {
      console.warn('Nie udało się uruchomić ustawień dźwięku i historii zmian.', error);
    }
  }

  bindReleaseNews(showOnOpen = true) {
    try {
      const dialog = document.getElementById('release-news-modal');
      const button = document.getElementById('btn-open-release-news');
      const unreadDot = document.getElementById('release-news-unread');
      if (!dialog || !button || !unreadDot) return;
      this.newsDialog = dialog;

      for (const label of document.querySelectorAll('[data-news-version]')) {
        label.textContent = APP_VERSION;
      }

      const open = () => {
        try {
          if (!dialog.open) dialog.showModal();
        } catch (error) {
          console.warn('Nie udało się otworzyć newsów.', error);
        }
      };
      button.addEventListener('click', open);
      dialog.querySelector('form')?.addEventListener('submit', () => {
        try {
          writeSoundPreference(NEWS_SEEN_KEY, APP_VERSION);
          unreadDot.hidden = true;
        } catch (error) {
          console.warn('Nie udało się oznaczyć newsów jako przeczytanych.', error);
        }
      });

      unreadDot.hidden = readSoundPreference(NEWS_SEEN_KEY) === APP_VERSION;
      if (showOnOpen && !unreadDot.hidden) open();
    } catch (error) {
      console.warn('Nie udało się uruchomić newsów.', error);
    }
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const invitedRoom = params.get('lobby') ?? params.get('room');
    this.guestNick = this.lobbyManager.getSavedGuestNickname() ?? this.rollGuestNickname();
    this.lobbyManager.setNickname(this.guestNick);
    this.guestFlag = this.lobbyManager.profile.flag;
    this.bindPlayerFlagEditor();
    this.applyProfileSession();
    this.bindSoundAndChangelog();
    this.bindReleaseNews(invitedRoom === null);
    if (this.saveManager.isCloudMode()) {
      window.setInterval(() => this.pollCloudSaveLobby(), SAVE_LOBBY_POLL_MS);
    }
    this.renderAccountState(false);
    this.renderLobbyAvailability();
    this.buildLobbyMapGrid();
    this.bindEvents();
    this.syncCanvasSize();

    if (typeof window !== 'undefined') {
      /** @type {any} */ (window).__floatWars = this;
    }

    const requestedMap = params.get('map');
    if (requestedMap && MAPS_CONFIG.some((m) => m.id === requestedMap)) {
      this.selectedMapId = requestedMap;
    }

    this.setAppState('menu');
    requestAnimationFrame((timestamp) => this.loop(timestamp));
    setTimeout(() => {
      this.startOnlinePresence();
      const accountId = this.accountManager.getSession()?.userId;
      this.syncLiveProfileSubscription(accountId);
      if (accountId) void this.refreshLiveProfiles();
    }, 0);

    const autostart = params.get('autostart') === '1';
    const skipCountdown = params.get('skip') === '1';

    if (autostart && invitedRoom === null) {
      this.lobbyManager.openLobby({ mode: 'solo', mapId: this.selectedMapId });
      this.renderLobbyState();
      await this.loadMap(this.selectedMapId, true);
      if (skipCountdown) {
        this.enterRunningState(false);
      } else {
        this.startCountdownPhase();
      }
    } else {
      await this.loadMap(this.selectedMapId, true);
      if (this.state === 'menu') {
        this.applyAmbientCameraPose(true);
        if (invitedRoom === null) void this.restoreOnlineRoom();
        else void this.joinLobbyFromLink(invitedRoom);
      }
    }
  }

  /**
   * @param {'menu' | 'searching' | 'lobby' | 'countdown' | 'running'} nextState
   */
  setAppState(nextState) {
    if (nextState !== 'running') this.hud.closeSiteCard();
    this.state = nextState;
    this.matchState = nextState.toUpperCase();

    document.body.dataset.state = nextState;
    document.body.dataset.matchState = this.matchState;

    const overlayStates = [
      [this.menuOverlay, nextState === 'menu'],
      [this.searchingOverlay, nextState === 'searching'],
      [this.lobbyOverlay, nextState === 'lobby'],
    ];

    for (const [el, isActive] of overlayStates) {
      if (!el) continue;
      el.setAttribute('aria-hidden', isActive ? 'false' : 'true');
      el.inert = !isActive;
    }

    const isInGame = nextState === 'countdown' || nextState === 'running';
    if (this.hudLayer) {
      this.hudLayer.setAttribute('aria-hidden', isInGame ? 'false' : 'true');
    }
    if (this.countdownBar) {
      this.countdownBar.hidden = nextState !== 'countdown';
    }
    if (this.skipCountdownBtn) {
      this.skipCountdownBtn.hidden = !this.canSkipCountdown();
      this.skipCountdownBtn.disabled = this.skipCountdownBtn.hidden;
    }
    if (this.minimapWrap) {
      const wasHidden = this.minimapWrap.hidden;
      this.minimapWrap.hidden = !isInGame;
      if (isInGame && wasHidden) {
        this.setMinimapCollapsed(this.minimapViewport.matches);
      } else if (!isInGame) {
        this.minimapPointerId = null;
      }
    }
    this.hud.setVisible(nextState === 'running');

    if (nextState !== 'running') {
      this.setPlacementMode('none');
    }
    if (!isInGame) {
      this.closeEscapeModal();
      this.hideSpawnError();
    }

    this.updateReadoutPrompt();
    this.needsRender = true;
  }

  setMinimapCollapsed(collapsed) {
    try {
      this.minimapCollapsed = Boolean(collapsed);
      this.minimapWrap?.classList.toggle('is-collapsed', this.minimapCollapsed);
      if (this.minimapBody) this.minimapBody.hidden = this.minimapCollapsed;
      this.minimapToggleBtn?.setAttribute('aria-expanded', this.minimapCollapsed ? 'false' : 'true');
      if (this.minimapCollapsed) {
        this.minimapPointerId = null;
      } else if (this.minimapCanvas && this.currentMapData) {
        this.renderer.renderMinimap(
          this.minimapCanvas,
          this.currentMapData,
          this.state === 'running' ? this.simulation : null,
          this.camera,
          performance.now(),
          true
        );
      }
    } catch (error) {
      console.error('Nie udało się zmienić widoczności minimapy.', error);
    }
  }

  panCameraFromMinimapEvent(clientX, clientY) {
    if (!this.minimapCanvas || !this.currentMapData || !this.isMapInteractive()) return;
    const rect = this.minimapCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const wx = u * this.currentMapData.width;
    const wy = v * this.currentMapData.height;
    this.hasUserMovedCamera = true;
    this.camera.centerOn(wx, wy, true);
    this.needsRender = true;
  }

  clearLongPressTimer() {
    if (this.longPressTimerId !== null) {
      window.clearTimeout(this.longPressTimerId);
      this.longPressTimerId = null;
    }
  }

  /**
   * @param {'none' | 'city' | 'fort' | 'factory' | 'farm' | 'port' | 'capital' | 'mine' | 'militaryBase' | 'airbase' | 'radar' | 'silo' | 'sam' | 'airdrop' | 'missile'} mode
   */
  setPlacementMode(mode) {
    this.placementMode = mode;
    if (mode !== 'missile') this.pendingMissileStrike = null;
    try {
      document.body.dataset.placement = mode;
      if (mode !== 'none') {
        this.hud.closeDiplomacy();
        this.hud.closeTechModal();
        this.hud.hideTooltip();
      }
      this.updateReadoutPrompt();
      if (this.simulation.active) {
        this.hud.sync(this.simulation, this.placementMode, true);
      }
      this.hud.syncMissileAim(this.pendingMissileStrike);
    } catch (error) {
      console.error('Nie udało się zaktualizować trybu budowy.', error);
    }
    if (mode === 'none') this.hud.ensureDockVisible();
    this.needsRender = true;
  }

  togglePlacementMode(targetMode) {
    if (this.state !== 'running' || !this.simulation.active || this.simulation.matchResult !== 'none') {
      return;
    }
    if (this.placementMode === targetMode) {
      this.setPlacementMode('none');
      return;
    }

    const player = this.simulation.getPlayerFaction();
    if (!player) return;

    if (
      targetMode === 'city' ||
      targetMode === 'fort' ||
      targetMode === 'factory' ||
      targetMode === 'farm' ||
      targetMode === 'port' ||
      targetMode === 'mine' ||
      targetMode === 'militaryBase' ||
      targetMode === 'airbase' ||
      targetMode === 'radar' || targetMode === 'silo' || targetMode === 'sam'
    ) {
      const normMode = targetMode;
      const lock = normMode === 'silo' || normMode === 'sam'
        ? this.simulation.getStrategicBuildingLock(player, normMode)
        : this.simulation.getBuildingTechLock(player, normMode);
      if (lock) {
        this.showSpawnError(lock, window.innerWidth * 0.5, window.innerHeight - 150);
        return;
      }
      const count = this.simulation.getBuildingCountForFaction(player, normMode);
      const limit = this.simulation.getBuildingLimitForFaction(player, normMode);
      if (count >= limit) {
        const message = normMode === 'mine' ? 'Limit min' : 'Limit budynków';
        this.showSpawnError(message, window.innerWidth * 0.5, window.innerHeight - 150);
        return;
      }
      const cost = this.simulation.getNextBuildingCost(normMode);
      if (player.gold < cost) {
        this.showSpawnError('Za mało złota', window.innerWidth * 0.5, window.innerHeight - 150);
        return;
      }
      this.setPlacementMode(normMode);
    } else if (targetMode === 'capital') {
      const prog = this.simulation.getCapitalProgress();
      if (prog.founded) return;
      if (!prog.canFound) {
        this.showSpawnError(
          `Stolica wymaga: ${prog.reqTiles} pól, ${formatGold(prog.reqGold)} zł i min. ${prog.reqCities} Miasta`,
          window.innerWidth * 0.5,
          window.innerHeight - 150
        );
        return;
      }
      this.setPlacementMode('capital');
    }
  }

  setArmySendPercent(pct) {
    this.simulation.setSendPercent(pct);
    if (this.simulation.active) {
      this.hud.sync(this.simulation, this.placementMode, true);
    }
  }

  setSoldierRatio(ratio) {
    this.runPlayerCommand('build', 'ratio', [ratio],
          () => this.simulation.setPlayerSoldierRatio(ratio));
    if (this.simulation.active) {
      this.hud.sync(this.simulation, this.placementMode, true);
    }
  }

  handleUnlockTech(techId) {
    if (this.state !== 'running' || !this.simulation.active) return;
    const res = this.runPlayerCommand('build', 'research', [techId],
          () => this.simulation.unlockPlayerTech(techId));
    if (res.ok) {
      this.hud.sync(this.simulation, this.placementMode, true);
      this.needsRender = true;
    } else if (res.message) {
      this.showSpawnError(res.message, window.innerWidth * 0.5, 96);
    }
  }

  handleUpgradeCity(cityId) {
    if (this.state !== 'running' || !this.simulation.active) return { ok: false };
    const res = this.runPlayerCommand('build', 'city', [cityId],
          () => this.simulation.upgradeCityToGrandCity(PLAYER_ID, cityId));
    if (res.ok) {
      this.hud.sync(this.simulation, this.placementMode, true);
      this.needsRender = true;
    }
    return res;
  }

  toggleSimulationPause() {
    if (this.state !== 'running' || !this.simulation.active) return;
    if (this.activeSpeedVote) return;
    if (this.onlineMatch) {
      return this.proposeOnlineVote('pause');
    }
    this.simulation.togglePause();
    this.hud.sync(this.simulation, this.placementMode, true);
    this.updateReadoutPrompt();
  }

  handleCancelAttack(attackId) {
    if (this.state !== 'running' || !this.simulation.active) return;
    const res = this.runPlayerCommand('attack', 'cancel', [attackId],
          () => this.simulation.cancelAttack(attackId));
    if (res.ok) {
      this.renderer.syncTerritoryImageData(this.simulation);
      this.hud.sync(this.simulation, this.placementMode, true);
      this.needsRender = true;
    }
  }

  handleCancelNavalTransport(transportId) {
    if (this.state !== 'running' || !this.simulation.active) return;
    const res = this.runPlayerCommand('attack', 'cancelTransport', [transportId],
          () => this.simulation.cancelNavalTransport(transportId));
    if (res.ok) {
      this.hud.sync(this.simulation, this.placementMode, true);
      this.needsRender = true;
    }
  }

  isMapInteractive() {
    return (
      (this.state === 'countdown' || this.state === 'running') &&
      !this.isEscapeModalOpen &&
      (this.simulation.matchResult === 'none' || this.hud.spectating)
    );
  }

  isAmbientDriftActive() {
    return this.state === 'menu';
  }

  buildLobbyMapGrid() {
    if (!this.lobbyMapGrid) return;
    this.lobbyMapGrid.innerHTML = '';

    for (const mapCfg of MAPS_CONFIG) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-card-btn';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', mapCfg.id === this.selectedMapId ? 'true' : 'false');
      btn.dataset.mapId = mapCfg.id;

      const nameEl = document.createElement('span');
      nameEl.className = 'map-card-name';
      nameEl.textContent = mapCfg.name;

      const metaEl = document.createElement('span');
      metaEl.className = 'map-card-meta';
      metaEl.textContent = `${mapCfg.width}×${mapCfg.height} · ${getCapitalRange(mapCfg, this.engine.atlasSource).join('–')} stolic`;

      btn.append(nameEl, metaEl);
      btn.addEventListener('click', () => {
        this.selectMapInLobby(mapCfg.id);
      });

      this.lobbyMapGrid.appendChild(btn);
    }
  }

  updateLobbyMapSelection() {
    if (!this.lobbyMapGrid) return;
    const lobby = this.lobbyManager.getActiveLobby();
    const isLocked = Boolean(lobby && (lobby.isSavedLobby || (isCloudConfigured() && lobby.mode !== 'solo' && !lobby.isHost)));
    this.lobbyMapGrid.querySelectorAll('.map-card-btn').forEach((btn) => {
      const isSelected = btn.getAttribute('data-map-id') === this.selectedMapId;
      btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
      /** @type {HTMLButtonElement} */ (btn).disabled = isLocked;
    });

    const cfg = getMapConfigById(this.selectedMapId);
    if (this.lobbyMapSummary) {
      this.lobbyMapSummary.textContent = `${cfg.width} × ${cfg.height} · ${getCapitalRange(cfg, this.engine.atlasSource).join('–')} stolic`;
    }
  }

  async selectMapInLobby(mapId) {
    const lobby = this.lobbyManager.getActiveLobby();
    if (lobby && (lobby.isSavedLobby || (isCloudConfigured() && lobby.mode !== 'solo' && !lobby.isHost))) return;
    this.lobbyManager.setMapId(mapId);
    this.selectedMapId = mapId;
    this.renderLobbyState();
    await this.loadMap(mapId, true);
  }

  renderLobbyAvailability() {
    try {
      const local = !isCloudConfigured();
      const joinButton = document.getElementById('join-code-btn');
      const joinHint = document.getElementById('join-code-hint');
      const createHint = document.getElementById('mode-create-hint');
      if (this.joinCodeInput) {
        this.joinCodeInput.disabled = local;
        if (local) {
          this.joinCodeInput.title = ONLINE_SOON_LABEL;
          this.joinCodeInput.placeholder = ONLINE_SOON_LABEL;
        }
      }
      if (joinButton) {
        joinButton.disabled = local;
        if (local) joinButton.title = ONLINE_SOON_LABEL;
      }
      if (local && joinHint) {
        joinHint.textContent = ONLINE_SOON_LABEL;
        joinHint.hidden = false;
      }
      if (local && createHint) createHint.textContent = LOCAL_LOBBY_LABEL;
    } catch (error) {
      console.error('Nie udało się ustawić dostępności lobby.', error);
    }
  }

  enterLobby(options) {
    if (options.cloudStatus?.code !== this.cloudSaveRoomCode) this.leaveCloudSaveLobby();
    this.cancelPublicSearch();
    this.cancelSaveVote();
    this.cancelSpeedVote();
    this.resetSimulationState();
    if (this.baseMapData) {
      this.currentMapData = this.previewMapData ?? this.baseMapData;
    }
    const lobby = this.lobbyManager.openLobby({
      ...options,
      mapId: options.mapId || this.selectedMapId,
    });
    lobby.expectedMatchId = options.expectedMatchId;
    this.selectedMapId = lobby.mapId;
    this.playerSpawn = null;
    this.renderLobbyState();
    this.setAppState('lobby');
    if (options.cloudStatus) this.applyCloudLobbyStatus(lobby, options.cloudStatus);
    else this.pollCloudSaveLobby();
    if (this.currentMapData) {
      this.camera.fitToViewport(true);
      this.needsRender = true;
    }
  }

  resetSimulationState() {
    this.hud.setSpectating(false);
    this.simulation.active = false;
    this.simulation.paused = false;
    this.simulation.matchResult = 'none';
    this.simulation.attacks = [];
    this.simulation.railways.reset();
    this.simulation.naval.reset();
    this.renderer.clearTerritoryLayer();
    this.renderer.clearRailwaysLayer();
    this.hud.closeTechModal();
    this.hud.closeDiplomacy();
    this.hud.hideTooltip();
    this.hud.hideEndgameModal();
    this.setPlacementMode('none');
  }

  renderLobbyState() {
    const lobby = this.lobbyManager.getActiveLobby();
    if (!lobby) return;

    const isSolo = lobby.mode === 'solo';
    if (this.copyLobbyLinkBtn) this.copyLobbyLinkBtn.hidden = isSolo || !this.saveManager.isCloudMode();
    const lobbyProfile = document.getElementById('btn-lobby-profile');
    if (lobbyProfile) lobbyProfile.hidden = isSolo || !this.saveManager.isCloudMode();
    const isSaved = Boolean(lobby.isSavedLobby);
    const isCloudGuest = isCloudConfigured() && lobby.mode !== 'solo' && !lobby.isHost;
    const settingsLocked = isSaved || isCloudGuest;

    if (this.lobbyTitle) {
      if (isSaved) {
        this.lobbyTitle.textContent = `Zapisane Lobby · ${lobby.code}`;
      } else if (isSolo) {
        this.lobbyTitle.textContent = 'Gra Solo — Konfiguracja';
      } else if (lobby.mode === 'public') {
        this.lobbyTitle.textContent = 'Lobby Publiczne';
      } else if (lobby.mode === 'join') {
        this.lobbyTitle.textContent = `Pokój ${lobby.code}`;
      } else {
        this.lobbyTitle.textContent = 'Lobby Meczu';
      }
    }

    if (this.lobbySubtitle) {
      try {
        if (isSaved) {
          this.lobbySubtitle.textContent = 'Zapisany mecz gotowy do wznowienia — mapa i kod pokoju zostały zachowane';
        } else if (isSolo) {
          this.lobbySubtitle.textContent = 'Wybierz mapę, liczbę Botów/Nacji i trudność AI przed startem';
        } else if (!isCloudConfigured()) {
          this.lobbySubtitle.textContent = LOCAL_LOBBY_LABEL;
        } else if (lobby.visibility === 'public') {
          this.lobbySubtitle.textContent = 'Otwarty pokój publiczny — gotowy pod przyszły multiplayer';
        } else {
          this.lobbySubtitle.textContent = 'Pokój prywatny — udostępnij 8-literowy kod znajomym';
        }
      } catch (error) {
        console.error('Nie udało się ustawić opisu lobby.', error);
      }
    }

    if (this.lobbyRoomBar) {
      this.lobbyRoomBar.hidden = isSolo;
    }
    if (this.maxPlayersSettingRow) {
      this.maxPlayersSettingRow.hidden = isSolo;
    }
    if (this.saveModeSettingRow) {
      this.saveModeSettingRow.hidden = isSolo;
    }
    if (this.lobbyPlayersCard) {
      this.lobbyPlayersCard.hidden = isSolo;
    }

    if (this.savedLobbyBanner) {
      this.savedLobbyBanner.hidden = !isSaved;
      if (isSaved) {
        const cfg = getMapConfigById(lobby.mapId);
        if (this.savedLobbyTitle) {
          this.savedLobbyTitle.textContent = `Wznowienie zapisanego Lobby (${lobby.code})`;
        }
        if (this.savedLobbyMeta) {
          this.savedLobbyMeta.textContent = `Mapa zablokowana: ${cfg.name} · Zapisany czas: ${formatMatchTime(lobby.savedElapsedSeconds || 0)}`;
        }
      }
    }

    this.renderLobbyReadiness(lobby);

    if (this.visPrivateBtn && this.visPublicBtn) {
      this.visPrivateBtn.setAttribute('aria-pressed', lobby.visibility === 'private' ? 'true' : 'false');
      this.visPublicBtn.setAttribute('aria-pressed', lobby.visibility === 'public' ? 'true' : 'false');
      this.visPrivateBtn.disabled = !lobby.isHost;
      this.visPublicBtn.disabled = !lobby.isHost;
    }

    if (this.lobbyCodeValue) {
      this.lobbyCodeValue.textContent = lobby.code;
    }
    if (this.rerollCodeBtn) {
      this.rerollCodeBtn.hidden = !lobby.isHost || isSaved;
    }

    // Suwak liczby slotów graczy (skalowany do mapy, aż do 100 na Świecie Wielkim)
    const minP = lobby.minPlayersForMap ?? 2;
    const maxP = lobby.maxPlayersForMap ?? 30;
    const curP = lobby.maxSlots ?? lobby.settings.maxPlayers ?? 16;
    if (this.maxPlayersSlider) {
      this.maxPlayersSlider.min = String(minP);
      this.maxPlayersSlider.max = String(maxP);
      this.maxPlayersSlider.value = String(curP);
      this.maxPlayersSlider.disabled = settingsLocked;
    }
    if (this.maxPlayersValue) {
      this.maxPlayersValue.textContent = String(curP);
    }
    if (this.maxPlayersTickMid) {
      this.maxPlayersTickMid.textContent = String(Math.round((minP + maxP) * 0.5));
    }
    if (this.maxPlayersTickMax) {
      this.maxPlayersTickMax.textContent = String(maxP);
    }

    const minBots = lobby.minBotsForMap ?? getMinBotCountForMap(lobby.mapId);
    const maxBots = lobby.maxBotsForMap ?? MAX_BOT_COUNT;
    const curBots = Math.max(minBots, Math.min(maxBots, lobby.settings.botCount));
    lobby.settings.botCount = curBots;
    if (this.botCountSlider) {
      this.botCountSlider.min = String(minBots);
      this.botCountSlider.max = String(maxBots);
      this.botCountSlider.value = String(curBots);
      this.botCountSlider.disabled = settingsLocked;
    }
    if (this.botCountValue) {
      this.botCountValue.textContent = String(curBots);
    }
    if (this.botTickMin) {
      this.botTickMin.textContent = String(minBots);
    }
    if (this.botTickMid) {
      this.botTickMid.textContent = String(Math.round((minBots + maxBots) * 0.5));
    }
    if (this.botTickMax) {
      this.botTickMax.textContent = String(maxBots);
    }

    try {
      const maxNations = lobby.maxNationsForMap;
      const nationsDisabled = lobby.settings.nationsDisabled === true;
      const nationCount = nationsDisabled ? 0 : lobby.settings.nationCount;
      if (this.disableNationsToggle) {
        this.disableNationsToggle.checked = nationsDisabled;
        this.disableNationsToggle.disabled = settingsLocked || maxNations === 0;
      }
      if (this.seasonsToggle) {
        this.seasonsToggle.checked = lobby.settings.seasonsEnabled !== false;
        this.seasonsToggle.disabled = settingsLocked;
      }
      if (this.nationCountSlider) {
        this.nationCountSlider.min = '0';
        this.nationCountSlider.max = String(maxNations);
        this.nationCountSlider.value = String(nationCount);
        this.nationCountSlider.disabled = settingsLocked || nationsDisabled || maxNations === 0;
      }
      if (this.nationCountValue) this.nationCountValue.textContent = String(nationCount);
      if (this.nationTickMid) this.nationTickMid.textContent = String(Math.round(maxNations * 0.5));
      if (this.nationTickMax) this.nationTickMax.textContent = String(maxNations);
    } catch (error) {
      console.error('Nie udało się zaktualizować suwaka Nacji.', error);
    }

    try {
      const difficulty = AI_DIFFICULTIES[lobby.settings.difficulty] ?? AI_DIFFICULTIES.balanced;
      for (const btn of this.difficultyButtons) {
        btn.setAttribute('aria-pressed', String(btn.getAttribute('data-diff') === difficulty.id));
        /** @type {HTMLButtonElement} */ (btn).disabled = settingsLocked;
      }
      if (this.difficultyDescription) {
        const description = `${difficulty.modifierLabel} — ${difficulty.description}`;
        if (this.difficultyDescription.textContent !== description) this.difficultyDescription.textContent = description;
      }
    } catch (error) {
      console.error('Nie udało się zaktualizować opisu trudności AI.', error);
    }

    for (const btn of this.speedButtons) {
      const spdId = btn.getAttribute('data-speed') || 'normal';
      btn.setAttribute('aria-pressed', spdId === lobby.settings.gameSpeed ? 'true' : 'false');
      btn.disabled = isCloudGuest;
    }

    if (this.saveModeVoteBtn && this.saveModeHostBtn) {
      const saveMode = lobby.settings.saveMode === 'host' ? 'host' : 'vote';
      this.saveModeVoteBtn.setAttribute('aria-pressed', saveMode === 'vote' ? 'true' : 'false');
      this.saveModeHostBtn.setAttribute('aria-pressed', saveMode === 'host' ? 'true' : 'false');
      this.saveModeVoteBtn.disabled = !lobby.isHost;
      this.saveModeHostBtn.disabled = !lobby.isHost;
    }

    this.updateLobbyMapSelection();
    this.renderLobbyPlayersList(lobby);
  }

  renderLobbyPlayersList(lobby) {
    if (!this.lobbyPlayersList) return;
    this.lobbyPlayersList.innerHTML = '';

    if (this.lobbyPlayersCount) {
      this.lobbyPlayersCount.textContent = `${lobby.players.length} / ${lobby.maxSlots}`;
    }

    for (const player of lobby.players) {
      const li = document.createElement('li');
      li.className = 'player-slot';

      const identity = document.createElement('div');
      identity.className = 'player-slot-identity';

      const name = document.createElement('span');
      name.className = 'player-slot-name';
      const nick = player.isLocal ? this.lobbyManager.profile.nick : this.online?.profileNames?.get(player.id) ?? player.nick;
      name.title = name.textContent = player.isLocal ? `${nick} (Ty)` : nick;

      try {
        const design = player.isLocal ? this.lobbyManager.profile.flag : this.online?.profileFlags?.get(player.id);
        if (design) {
          const flag = document.createElement('img');
          flag.className = 'player-slot-flag';
          flag.alt = '';
          flag.src = playerFlagImageSource(design);
          identity.appendChild(flag);
        }
      } catch {
        // Nazwa gracza pozostaje widoczna.
      }
      identity.append(name);

      const badge = document.createElement('span');
      const ready = this.online?.code === lobby.code && this.online.lobbyReady?.has(player.id);
      badge.className = player.isHost ? 'player-role-tag' : `player-role-tag is-guest${ready ? ' is-ready' : ''}`;
      badge.textContent = player.isHost ? '👑 Host' : ready ? '✅ Gotowy' : '⏳ Nie gotowy';

      li.append(identity, badge);
      this.lobbyPlayersList.appendChild(li);
    }

    // Jedna zwięzła linia podsumowująca wolne sloty (zamiast renderowania 99 pustych elementów <li>)
    const freeSlots = Math.max(0, lobby.maxSlots - lobby.players.length);
    if (freeSlots > 0) {
      const li = document.createElement('li');
      li.className = 'player-slot is-empty is-summary';

      const identity = document.createElement('div');
      identity.className = 'player-slot-identity';

      const name = document.createElement('span');
      name.className = 'player-slot-name';
      name.textContent = `Wolne sloty dla graczy: ${freeSlots}`;

      identity.append(name);

      const tag = document.createElement('span');
      tag.className = 'player-role-tag is-guest';
      tag.textContent = `Limit ${lobby.maxSlots}`;

      li.append(identity, tag);
      this.lobbyPlayersList.appendChild(li);
    }
  }

  startPublicMatchmaking() {
    this.cancelPublicSearch();
    this.setAppState('searching');
    this.searchingTimerId = window.setTimeout(() => {
      this.searchingTimerId = null;
      this.enterLobby({ mode: 'public', visibility: 'public' });
    }, 900);
  }

  cancelPublicSearch() {
    if (this.searchingTimerId !== null) {
      window.clearTimeout(this.searchingTimerId);
      this.searchingTimerId = null;
    }
  }

  copyRoomCodeToClipboard() {
    const lobby = this.lobbyManager.getActiveLobby();
    if (!lobby || !this.copyCodeBtn) return;

    const code = lobby.code;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).catch(() => {
        this.fallbackCopyText(code);
      });
    } else {
      this.fallbackCopyText(code);
    }

    this.copyCodeBtn.textContent = 'Skopiowano!';
    this.copyCodeBtn.classList.add('is-copied');

    if (this.copyFeedbackTimerId !== null) {
      window.clearTimeout(this.copyFeedbackTimerId);
    }
    this.copyFeedbackTimerId = window.setTimeout(() => {
      this.copyFeedbackTimerId = null;
      if (this.copyCodeBtn) {
        this.copyCodeBtn.textContent = 'Kopiuj kod';
        this.copyCodeBtn.classList.remove('is-copied');
      }
    }, 1800);
  }

  async copyLobbyLink() {
    try {
      const code = this.lobbyManager.getActiveLobby()?.code;
      if (!isValidRoomCode(code)) return;
      const link = new URL(location.pathname, location.origin);
      link.searchParams.set('lobby', code);
      try {
        await navigator.clipboard.writeText(link.href);
      } catch {
        if (!this.fallbackCopyText(link.href)) throw new Error('Nie udało się skopiować linku do pokoju.');
      }
      this.showOnlineProblem('Skopiowano link do pokoju');
    } catch (error) {
      this.showOnlineProblem(error.message || 'Nie udało się skopiować linku do pokoju.');
    }
  }

  async joinLobbyFromLink(invitedRoom) {
    try {
      const url = new URL(location.href);
      url.searchParams.delete('lobby');
      url.searchParams.delete('room');
      history.replaceState(history.state, '', url.href);
      const code = invitedRoom.trim().toUpperCase();
      if (!isValidRoomCode(code)) throw new Error('Link zawiera nieprawidłowy kod pokoju.');
      if (!isCloudConfigured()) throw new Error('Dołączenie z linku wymaga trybu online.');
      await this.joinOnlineLobbyByCode(code, { waitingOnly: true });
    } catch (error) {
      this.showOnlineProblem(error.message || 'Nie udało się dołączyć z linku do pokoju.');
    }
  }

  async joinOnlineLobbyByCode(code, { waitingOnly = false } = {}) {
    if (!(await this.prepareOnlineLobbyIdentity())) throw new Error('Nie udało się potwierdzić sesji Lobby.');
    let result = await this.saveManager.joinLobby(code);
    const joinedAsHost = () => result.ok &&
      (result.data.host_id ?? result.data.hostClientId) === this.accountManager.getLobbyClientId();
    if (joinedAsHost() && !this.accountManager.getSession()?.userId) {
      this.accountManager.storeLobbyGuestSession(null);
      if (!(await this.prepareOnlineLobbyIdentity())) throw new Error('Nie udało się utworzyć osobnej sesji Gościa.');
      result = await this.saveManager.joinLobby(code);
    }
    if (joinedAsHost()) throw new Error('Ten pokój należy do tego konta. Aby dołączyć jako Gracz, użyj Gościa.');
    if (!result.ok) throw new Error(result.error || 'Pokój nie istnieje lub mecz już się rozpoczął.');
    if (waitingOnly && result.data.status !== 'waiting') throw new Error('Mecz w tym pokoju już się rozpoczął.');
    this.enterLobby({
      mode: 'join', code, visibility: 'private', cloudStatus: result.data,
      mapId: result.data.settings?.mapId,
    });
  }

  fallbackCopyText(text) {
    const area = document.createElement('textarea');
    try {
      area.value = text;
      area.setAttribute('readonly', 'true');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }

  prepareRandomizedMatchMap(seedOverride = null, onlinePlayerCount = null) {
    const base = this.baseMapData || this.currentMapData;
    if (!base) return null;
    const lobby = this.lobbyManager.getActiveLobby();
    const botCount = lobby ? lobby.settings.botCount : 50;
    const nationCount = lobby ? lobby.settings.nationCount : 10;
    const playerCount = onlinePlayerCount ?? Math.max(1, lobby?.players?.length || 1);

    const freshSeed =
      seedOverride != null
        ? seedOverride >>> 0
        : (Date.now() + this.currentMatchSeed + 1) >>> 0;
    this.currentMatchSeed = freshSeed;

    const rng = createMulberry32(freshSeed);
    const randomizedCapitals = generateRandomGarrisonCapitals(
      base,
      { playerCount, nationCount, botCount },
      rng
    );

    this.currentMapData = {
      ...base,
      capitals: randomizedCapitals,
      isRandomizedForMatch: true,
    };

    if (this.hudMapMeta) {
      this.hudMapMeta.textContent = `${base.width} × ${base.height} · ${formatCapitalsCountPl(randomizedCapitals.length)}`;
    }
    document.body.dataset.capitals = String(randomizedCapitals.length);
    return this.currentMapData;
  }

  canSkipCountdown() {
    return this.state === 'countdown' && !this.onlineMatch && !this.onlineLanding &&
      this.lobbyManager.getActiveLobby()?.mode === 'solo';
  }

  startCountdownPhase() {
    if (this.countdownPrompt) this.countdownPrompt.textContent = 'Wybierz punkt startowy na mapie • Start za';
    if (!this.isMapLoaded(this.selectedMapId)) {
      const mapId = this.selectedMapId;
      if (this.pendingCountdownMap === mapId) return;
      this.pendingCountdownMap = mapId;
      const lobby = this.lobbyManager.getActiveLobby();
      this.loadMap(mapId, true).then(() => {
        if (this.selectedMapId === mapId && this.isMapLoaded(mapId) &&
            this.lobbyManager.getActiveLobby() === lobby) this.startCountdownPhase();
      }).catch(reportGameError).finally(() => {
        if (this.pendingCountdownMap === mapId) this.pendingCountdownMap = null;
      });
      return;
    }
    this.closeEscapeModal();
    this.cancelSaveVote();
    this.cancelSpeedVote();
    this.hideSpawnError();
    this.resetSimulationState();
    this.prepareRandomizedMatchMap();
    this.camera.clearKeys();
    this.playerSpawn = null;
    this.flashedCapitalId = null;
    this.flashedCapitalTimer = 0;
    this.hasUserMovedCamera = false;
    this.camera.fitToViewport(true);

    this.countdownRemaining = COUNTDOWN_SECONDS;
    this.lastDisplayedCountdownSec = -1;
    this.startBannerRemaining = 0;
    if (this.startBanner) {
      this.startBanner.hidden = true;
    }
    this.updateCountdownUI();
    this.setAppState('countdown');

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  enterRunningState(showStartBanner = true) {
    try {
      this.initializeLocalMatch(showStartBanner);
    } catch (error) {
      this.resetSimulationState();
      this.setAppState('lobby');
      this.renderLobbyState();
      this.showOnlineProblem(error.message || 'Nie udało się rozpocząć meczu.');
    }
  }

  initializeLocalMatch(showStartBanner) {
    this.countdownRemaining = 0;
    this.hideSpawnError();
    this.speedVoteCooldownUntil = 0;

    if (this.currentMapData && !this.currentMapData.isRandomizedForMatch) {
      this.prepareRandomizedMatchMap();
    }

    if (this.currentMapData) {
      const lobby = this.lobbyManager.getActiveLobby();
      const botCount = lobby ? lobby.settings.botCount : 50;
      const nationCount = lobby ? lobby.settings.nationCount : 10;
      const playerCount = lobby ? Math.max(1, lobby.players?.length || 1) : 1;
      const difficulty = lobby ? lobby.settings.difficulty : 'balanced';
      const gameSpeed = lobby ? lobby.settings.gameSpeed : 'normal';
      const isLobby = Boolean(lobby && lobby.mode !== 'solo');

      const result = this.simulation.startMatch(this.currentMapData, {
        playerNick: this.lobbyManager.profile.nick,
        playerColorDef: this.lobbyManager.profile.colorDef,
        playerFlag: this.lobbyManager.profile.flag,
        spawnPoint: this.playerSpawn,
        botCount,
        nationCount,
        playerCount,
        difficulty,
        gameSpeed,
        seasonsEnabled: lobby?.settings.seasonsEnabled,
        seed: this.currentMatchSeed,
      });

      const resolved = result.spawn || this.playerSpawn;
      if (resolved) {
        this.playerSpawn = {
          x: resolved.x,
          y: resolved.y,
          color: this.lobbyManager.profile.color,
          nick: this.lobbyManager.profile.nick,
        };
      }
      this.hud.setMultiplayerSpeedVoting(isLobby);
      this.renderer.syncTerritoryImageData(this.simulation);
      this.hud.sync(this.simulation, this.placementMode, true);
    }

    this.setAppState('running');

    if (showStartBanner && this.startBanner) {
      this.startBanner.hidden = false;
      this.startBannerRemaining = 1.45;
    } else if (this.startBanner) {
      this.startBanner.hidden = true;
      this.startBannerRemaining = 0;
    }

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  openEscapeModal() {
    if (this.state !== 'countdown' && this.state !== 'running') return;
    this.hud.closeDiplomacy();
    this.hud.closeTechModal();
    this.hud.closeCityUpgradePopover();
    this.hud.hideTooltip();
    this.isEscapeModalOpen = true;
    this.camera.clearKeys();
    const lobby = this.lobbyManager.getActiveLobby();
    const isRunning = this.state === 'running' && this.simulation.active;
    const isLobby = Boolean(lobby && lobby.mode !== 'solo');
    const guestOnline = this.onlineMatch && !this.online?.isHost;
    const activeSpeedCfg = getGameSpeedConfig(
      isRunning ? this.simulation.gameSpeed : lobby?.settings.gameSpeed || 'normal'
    );

    if (this.escapeModalMeta && this.currentMapData) {
      const diffCfg = AI_DIFFICULTIES[lobby?.settings.difficulty || 'balanced'] || AI_DIFFICULTIES.balanced;
      const botsCount = lobby ? lobby.settings.botCount : 50;
      const nationsCount = lobby ? lobby.settings.nationCount : 10;
      this.escapeModalMeta.textContent = `${this.currentMapData.config.name} · Boty: ${botsCount} · Nacje: ${nationsCount} · AI: ${diffCfg.label} · ${activeSpeedCfg.label}`;
    }

    if (this.escSpeedSection) {
      this.escSpeedSection.hidden = !isRunning;
      if (isRunning) {
        if (this.escSpeedCurrent) {
          this.escSpeedCurrent.textContent = `${activeSpeedCfg.label} (${activeSpeedCfg.name})`;
        }
        if (this.escSpeedSoloNote) {
          this.escSpeedSoloNote.hidden = isLobby;
        }
        if (this.escSpeedVoteGroup) {
          this.escSpeedVoteGroup.hidden = false;
        }
        if (this.escSpeedVoteHint) {
          this.escSpeedVoteHint.hidden = !isLobby;
          this.escSpeedVoteHint.textContent = this.onlineMatch
            ? 'Każdy gracz może rozpocząć głosowanie. O wyniku decyduje większość.'
            : 'Zmiana prędkości w Lobby wymaga większości głosów (>50%, automatyczna pauza 15s, cooldown 120s).';
        }
        for (const btn of this.escSpeedButtons) {
          const sid = btn.getAttribute('data-speed') || 'normal';
          const isCurrent = sid === activeSpeedCfg.id;
          btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
          /** @type {HTMLButtonElement} */ (btn).disabled = isCurrent;
        }
        if (this.escSpeedFeedback) {
          const cdLeft = Math.ceil(this.speedVoteCooldownUntil - this.animTimeSec);
          if (isLobby && !this.onlineMatch && cdLeft > 0) {
            this.escSpeedFeedback.textContent = `Cooldown głosowania prędkości: ${cdLeft}s`;
            this.escSpeedFeedback.className = 'esc-save-feedback is-error';
            this.escSpeedFeedback.hidden = false;
          } else {
            this.escSpeedFeedback.hidden = true;
            this.escSpeedFeedback.textContent = '';
          }
        }
      }
    }

    if (this.escSaveAccountBtn) {
      this.escSaveAccountBtn.hidden = !isRunning;
      this.escSaveAccountBtn.disabled = guestOnline;
      if (isLobby && lobby.settings.saveMode === 'vote') {
        this.escSaveAccountBtn.textContent = this.onlineMatch ? 'Rozpocznij głosowanie o zapis' : 'Głosuj za zapisem meczu';
      } else if (isLobby) {
        this.escSaveAccountBtn.textContent = 'Zapisz mecz (Host)';
      } else {
        this.escSaveAccountBtn.textContent = 'Zapisz grę na koncie';
      }
    }
    if (this.escExportFileBtn) {
      this.escExportFileBtn.hidden = !isRunning || guestOnline;
    }
    if (this.escSaveFeedback) {
      this.escSaveFeedback.hidden = true;
      this.escSaveFeedback.textContent = '';
    }
    if (this.escapeModal) {
      this.escapeModal.hidden = false;
    }
  }

  closeEscapeModal() {
    this.isEscapeModalOpen = false;
    if (this.escapeModal) {
      this.escapeModal.hidden = true;
    }
  }

  restartMatch() {
    if (this.onlineMatch) return this.returnToMainMenu();
    try {
      if (this.state !== 'running' || this.simulation.matchResult === 'none' || !this.currentMapData) return;
      this.clearLongPressTimer();
      this.simulation = new GameSimulation();
      this.startCountdownPhase();
    } catch (error) {
      reportGameError(error);
    }
  }

  returnToLobbyFromGame() {
    if (this.onlineMatch) return this.returnToMainMenu();
    this.closeEscapeModal();
    this.cancelSaveVote();
    this.cancelSpeedVote();
    this.resetSimulationState();
    if (this.baseMapData) {
      this.currentMapData = this.previewMapData ?? this.baseMapData;
    }
    this.playerSpawn = null;
    if (!this.lobbyManager.getActiveLobby()) {
      this.lobbyManager.openLobby({ mode: 'solo', mapId: this.selectedMapId });
    }
    this.renderLobbyState();
    this.setAppState('lobby');
    this.camera.fitToViewport(true);
    this.needsRender = true;
  }

  observeOnlineMatch() {
    try {
      if (!this.onlineMatch || this.simulation.onlineFinished || !this.simulation.isPlayerEliminated()) return;
      this.closeEscapeModal();
      this.setPlacementMode('none');
      this.hud.setSpectating(true);
      this.hud.sync(this.simulation, 'none', true);
      this.updateReadoutPrompt();
      this.needsRender = true;
    } catch (error) {
      reportGameError(error);
    }
  }

  keepEliminatedHostRelaying() {
    const room = this.online;
    const sim = this.simulation;
    if (!room?.isHost || !this.onlineMatch || !sim.isPlayerEliminated(room.localPlayerId) || sim.onlineFinished) return;
    try {
      // Serwer nadal oczekuje ramek od Hosta. W Menu używamy osobnej instancji gry.
      room.onClock = () => {
        room.advance(sim, null);
        if (room.finished) Promise.resolve(room.ending).finally(() => room.close());
      };
      room.onControl = ({ paused, speed }) => {
        sim.setPaused(paused);
        sim.setGameSpeed(speed);
      };
      room.onLobbyStatus = null;
      room.onProblem = () => {};
      room.onExit = () => {};
      this.rememberOnlineRoom(null);
      this.online = null;
      this.cloudSaveRoomCode = null;
      this.simulation = new GameSimulation();
    } catch (error) {
      reportGameError(error);
    }
  }

  returnToMainMenu({ leaveRoom = true } = {}) {
    if (leaveRoom) this.keepEliminatedHostRelaying();
    this.leaveCloudSaveLobby(leaveRoom);
    this.cancelPublicSearch();
    this.cancelSaveVote();
    this.cancelSpeedVote();
    this.closeEscapeModal();
    const connectionStatus = document.getElementById('online-connection-status');
    if (connectionStatus) connectionStatus.hidden = true;
    this.resetSimulationState();
    if (this.baseMapData) {
      this.currentMapData = this.previewMapData ?? this.baseMapData;
    }
    this.playerSpawn = null;
    this.renderAccountState();
    this.setAppState('menu');
    this.applyAmbientCameraPose(true);
  }

  // --- Konta (Login + Hasło) oraz Zapis/Wczytanie Meczu ---

  renderProfileBadge() {
    try {
      const session = this.accountManager.getSession();
      if (this.accountUserLabel) {
        this.accountUserLabel.textContent = session ? `👤 Profil: ${session.nickname || session.login}` : `👤 Profil: ${this.guestNick}`;
        this.accountUserLabel.closest('button').title = this.accountUserLabel.textContent;
      }
      if (this.topbarProfileFlag) this.topbarProfileFlag.src = playerFlagImageSource(this.lobbyManager.profile.flag);
    } catch (error) {
      console.warn('Nie udało się odświeżyć przycisku profilu.', error);
    }
  }

  renderAccountState(syncCloud = true) {
    const session = this.accountManager.getSession();
    if (syncCloud) this.syncLiveProfileSubscription(session?.userId);
    const cloudInfo = getCloudStatusInfo();

    if (this.cloudStatusDot) {
      this.cloudStatusDot.className = `cloud-dot ${cloudInfo.isCloud ? 'is-cloud' : 'is-local'}`;
    }
    if (this.cloudStatusLabel) {
      this.cloudStatusLabel.textContent = cloudInfo.label;
    }
    if (this.cloudStatusPill) {
      this.cloudStatusPill.title = cloudInfo.label;
    }
    this.renderProfileBadge();
    this.setProfileMode(session ? 'account' : this.profileMode);
  }

  rollGuestNickname() {
    try {
      const current = Number(this.guestNick?.slice(4));
      const span = Number.isInteger(current) && current >= 100 && current <= 999 ? 899 : 900;
      let number = 100 + crypto.getRandomValues(new Uint32Array(1))[0] % span;
      if (span === 899 && number >= current) number += 1;
      return `Gość${number}`;
    } catch { return 'Gość100'; }
  }

  setProfileMode(mode) {
    try {
      const signedIn = this.accountManager.isLoggedIn();
      this.profileMode = signedIn || mode === 'account' ? 'account' : 'guest';
      const guest = this.profileMode === 'guest';
      const guestButton = document.getElementById('profile-guest-mode');
      guestButton.disabled = signedIn;
      guestButton.setAttribute('aria-pressed', String(guest));
      document.getElementById('profile-account-mode').setAttribute('aria-pressed', String(!guest));
      document.getElementById('profile-guest-panel').hidden = !guest;
      document.getElementById('profile-flag-editor').hidden = !guest && !signedIn;
      this.authPanel.hidden = guest || signedIn;
      this.logoutBtn.hidden = !signedIn;
    } catch (error) {
      console.warn('Nie udało się przełączyć trybu profilu.', error);
    }
  }

  setAuthTab(mode) {
    this.authMode = mode === 'register' ? 'register' : 'login';
    if (this.authTabLoginBtn) {
      const isLogin = this.authMode === 'login';
      this.authTabLoginBtn.setAttribute('aria-pressed', isLogin ? 'true' : 'false');
      this.authTabLoginBtn.setAttribute('aria-selected', isLogin ? 'true' : 'false');
    }
    if (this.authTabRegisterBtn) {
      const isReg = this.authMode === 'register';
      this.authTabRegisterBtn.setAttribute('aria-pressed', isReg ? 'true' : 'false');
      this.authTabRegisterBtn.setAttribute('aria-selected', isReg ? 'true' : 'false');
    }
    if (this.authSubmitBtn) {
      this.authSubmitBtn.textContent = this.authMode === 'register' ? 'Utwórz konto' : 'Zaloguj się';
    }
    if (this.authPasswordInput) {
      const cloudRegistration = this.authMode === 'register' && this.accountManager.isCloudMode();
      this.authPasswordInput.minLength = cloudRegistration ? CLOUD_PASSWORD_MIN_LENGTH : 4;
      const passwordLabel = this.authPasswordInput.labels?.[0];
      if (passwordLabel) {
        passwordLabel.textContent = cloudRegistration
          ? `Hasło (min. ${CLOUD_PASSWORD_MIN_LENGTH} znaków)` : 'Hasło (min. 4 znaki)';
      }
      this.authPasswordInput.autocomplete =
        this.authMode === 'register' ? 'new-password' : 'current-password';
    }
    if (this.authErrorMsg) {
      this.authErrorMsg.hidden = true;
      this.authErrorMsg.textContent = '';
    }
  }

  async handleAuthSubmit(e) {
    e.preventDefault();
    const loginVal = this.authLoginInput?.value || '';
    const passVal = this.authPasswordInput?.value || '';
    if (this.authSubmitBtn) this.authSubmitBtn.disabled = true;

    try {
      const res =
        this.authMode === 'register'
          ? await this.accountManager.register(loginVal, passVal)
          : await this.accountManager.login(loginVal, passVal);

      if (!res.ok) {
        if (this.authErrorMsg) {
          this.authErrorMsg.textContent = res.error || 'Błąd autoryzacji.';
          this.authErrorMsg.hidden = false;
        }
        return;
      }

      if (res.session?.userId) await this.accountManager.loadCloudProfile();
      this.applyProfileSession();
      this.renderAccountState();
      if (this.authPasswordInput) this.authPasswordInput.value = '';
    } catch (error) {
      if (this.authErrorMsg) {
        this.authErrorMsg.textContent = 'Nie udało się połączyć z kontem FloatWars.';
        this.authErrorMsg.hidden = false;
      }
    } finally {
      if (this.authSubmitBtn) this.authSubmitBtn.disabled = false;
    }
  }

  setSaveFeedback(message, isError = false) {
    if (!this.escSaveFeedback) return;
    this.escSaveFeedback.textContent = message;
    this.escSaveFeedback.className = isError ? 'esc-save-feedback is-error' : 'esc-save-feedback';
    this.escSaveFeedback.hidden = !message;
  }

  async executeAccountSave({ yesPlayerIds = [] } = {}) {
    if (!this.simulation.active) return { ok: false };
    const session = this.accountManager.getSession();
    if (!session || !session.login) {
      this.setSaveFeedback(
        'Zaloguj się na konto w Menu Głównym, aby zapisywać mecze (lub użyj Eksportuj .floatwars).',
        true
      );
      return { ok: false };
    }

    try {
      const lobby = this.lobbyManager.getActiveLobby();
      const record = serializeMatchState(this.simulation, {
        lobby, onlinePlayers: this.online?.manifest?.players,
      });
      const room = this.saveManager.isCloudMode() && record.mode === 'lobby'
        ? await this.ensureCloudSaveLobby(lobby) : null;
      const res = room && !room.ok ? room
        : await this.saveManager.saveMatch(session.login, record, null, { lobby, yesPlayerIds });
      if (!res.ok) {
        this.setSaveFeedback(res.error || 'Nie udało się zapisać meczu.', true);
        return res;
      }
      const where = res.storage === 'cloud' ? 'w chmurze' : 'lokalnie na koncie';
      const msg = `Zapisano mecz ${where} (${record.title}).`;
      this.setSaveFeedback(msg, false);
      this.simulation.pushEvent(`💾 ${msg}`, 'info');
      this.hud.sync(this.simulation, this.placementMode, true);
      return res;
    } catch (err) {
      this.setSaveFeedback(`Błąd zapisu: ${err?.message || 'nieznany błąd'}`, true);
      return { ok: false };
    }
  }

  handlePauseSaveClick() {
    if (!this.simulation.active) return;
    if (this.onlineMatch && !this.online?.isHost) {
      return this.setSaveFeedback('Tylko Host może zapisać mecz lub rozpocząć głosowanie.', true);
    }
    const lobby = this.lobbyManager.getActiveLobby();
    const isLobby = Boolean(lobby && lobby.mode !== 'solo');
    if (isLobby && lobby.settings.saveMode === 'vote') {
      this.closeEscapeModal();
      this.startSaveVote();
      return;
    }
    this.executeAccountSave();
  }

  lobbyOptions(lobby) {
    const { botCount, nationCount, difficulty, gameSpeed, seasonsEnabled } = lobby.settings;
    return { mapId: lobby.mapId, botCount, nationCount, difficulty, gameSpeed, seasonsEnabled, visibility: lobby.visibility };
  }

  lobbyOptionsKey(options) {
    if (!options) return null;
    const { mapId, botCount, nationCount, difficulty, gameSpeed, seasonsEnabled, visibility } = options;
    return JSON.stringify([mapId, botCount, nationCount, difficulty, gameSpeed, seasonsEnabled, visibility]);
  }

  canStartCloudLobby(lobby, room = this.online) {
    if (!room || room.code !== lobby.code || room.status !== 'waiting' || room.starting || !room.isHost ||
        !room.roster.some(({ id }) => id === room.hostClientId) ||
        (room.resume && !room.resume.playerIds.every((id) => room.roster.some((player) => player.id === id)))) return false;
    if (!lobby.cloudSavedLobby && (room.lobbyOptionsKey !== this.lobbyOptionsKey(this.lobbyOptions(lobby)) ||
        room.maxPlayers !== lobby.settings.maxPlayers || room.saveMode !== lobby.settings.saveMode)) return false;
    return room.roster.every(({ id }) => id === room.hostClientId || room.lobbyReady?.has(id));
  }

  renderLobbyReadiness(lobby) {
    try {
      const multiplayer = isCloudConfigured() && lobby.mode !== 'solo';
      const room = this.online?.code === lobby.code ? this.online : null;
      const isHost = room?.isHost ?? (lobby.mode !== 'join' && lobby.isHost);
      const ready = room?.lobbyReady?.has(room.player.id) ?? false;
      const canStart = multiplayer && this.canStartCloudLobby(lobby, room);
      if (this.lobbyStartBtn) {
        this.lobbyStartBtn.hidden = multiplayer && !isHost;
        this.lobbyStartBtn.disabled = multiplayer && (!isHost || !canStart);
        this.lobbyStartBtn.textContent = multiplayer ? '🚀 Rozpocznij grę' : lobby.isSavedLobby ? 'Wznów mecz' : 'Rozpocznij mecz';
      }
      if (this.lobbyReadyBtn) {
        this.lobbyReadyBtn.hidden = !multiplayer || isHost;
        this.lobbyReadyBtn.disabled = isHost || !room || room.status !== 'waiting' || room.updatingLobbyReady ||
          (!lobby.cloudSavedLobby && !room.lobbyOptionsKey);
        this.lobbyReadyBtn.textContent = ready ? '⏳ Anuluj gotowość' : '✅ Zgłoś gotowość';
        this.lobbyReadyBtn.setAttribute('aria-pressed', String(ready));
      }
      const roster = room?.roster ?? [];
      const guests = roster.filter(({ id }) => id !== room?.hostClientId);
      const readyGuests = guests.filter(({ id }) => room.lobbyReady?.has(id)).length;
      if (this.lobbyReadyCount) {
        this.lobbyReadyCount.hidden = !multiplayer;
        const count = readyGuests + Number(roster.length > guests.length);
        this.lobbyReadyCount.textContent = `Gotowi: ${count}/${roster.length}`;
      }
      if (this.lobbyReadyHint) {
        this.lobbyReadyHint.hidden = !multiplayer;
        this.lobbyReadyHint.textContent = isHost
          ? room?.status === 'running' ? 'Wczytywanie wspólnego meczu…'
            : canStart ? 'Wszyscy obecni gracze są gotowi.' : guests.length ? `Czekam na gotowość (${readyGuests}/${guests.length})` : 'Przygotowuję pokój…'
          : 'Czekanie na rozpoczęcie przez Hosta';
      }
    } catch (error) {
      console.warn('Nie udało się odświeżyć gotowości w Lobby.', error);
    }
  }

  async toggleLobbyReady() {
    const lobby = this.lobbyManager.getActiveLobby();
    const room = this.online;
    if (this.state !== 'lobby' || !lobby || !room || room.isHost || room.code !== lobby.code ||
        room.status !== 'waiting' || room.updatingLobbyReady) return;
    try {
      room.updatingLobbyReady = true;
      this.renderLobbyReadiness(lobby);
      const result = await this.saveManager.cloudRequest('rpc/fw_set_lobby_ready', { lobby: true, body: {
        p_code: room.code, p_ready: !room.lobbyReady.has(room.player.id), p_revision: room.lobbyRevision,
      } });
      if (this.online !== room) return;
      if (result.ok) this.applyCloudLobbyStatus(lobby, result.data);
      else {
        this.showOnlineProblem(result.error);
        this.pollCloudSaveLobby();
      }
    } catch (error) {
      this.showOnlineProblem('Nie udało się zapisać gotowości.');
    } finally {
      room.updatingLobbyReady = false;
      if (this.online === room && this.state === 'lobby') this.renderLobbyReadiness(lobby);
    }
  }

  async ensureCloudSaveLobby(lobby) {
    const { code, isHost, settings } = lobby;
    if (lobby.cloudSavedLobby || this.online?.manifest || lobby.expectedMatchId) return this.saveManager.getLobbyStatus(code);
    const { saveMode, maxPlayers } = settings;
    const key = `${code}:${saveMode}:${maxPlayers}`;
    if (!isHost) return this.saveManager.getLobbyStatus(code);
    let result;
    if (lobby.cloudSettingsKey !== key) {
      if (!(await this.prepareOnlineLobbyIdentity())) {
        return { ok: false, error: 'Nie udało się potwierdzić sesji Lobby.' };
      }
      if (this.lobbyManager.getActiveLobby() !== lobby || lobby.code !== code) return { ok: false };
      result = await this.saveManager.hostLobby(lobby);
      if (!result.ok || lobby.code !== code) return result;
      if (result.data?.save_mode === saveMode) lobby.cloudSettingsKey = key;
    }
    const options = this.lobbyOptions(lobby);
    if (lobby.code === code && this.lobbyManager.getActiveLobby() === lobby && this.state === 'lobby' &&
        this.online?.lobbyOptionsKey !== this.lobbyOptionsKey(options)) {
      return this.saveManager.cloudRequest('rpc/fw_set_lobby_options', { lobby: true, body: { p_code: code, p_options: options } });
    }
    return result ?? this.saveManager.getLobbyStatus(code);
  }

  async pollCloudSaveLobby() {
    if (this.cloudLobbyBusy || this.cloudLobbyPolling || !this.saveManager.isCloudMode()) return;
    if (!['lobby', 'countdown', 'running'].includes(this.state)) return;
    const lobby = this.lobbyManager.getActiveLobby();
    if (!lobby || lobby.mode === 'solo') return;

    const code = lobby.code;
    try {
      this.cloudLobbyPolling = true;
      const result = await this.ensureCloudSaveLobby(lobby);
      if (result.ok && !this.cloudLobbyBusy && lobby.code === code) {
        this.applyCloudLobbyStatus(lobby, result.data);
      } else if (!result.ok && result.error && !this.online && this.state === 'lobby' && lobby.lastConnectionError !== result.error) {
        lobby.lastConnectionError = result.error;
        this.showOnlineProblem(result.error);
      }
    } catch (error) {
      console.warn('Nie udało się odświeżyć Lobby.', error);
    } finally {
      this.cloudLobbyPolling = false;
    }
  }

  async claimOnlineGuestTab() {
    const guest = this.accountManager.getLobbyGuestSession();
    if (this.accountManager.getSession()?.userId || !guest?.userId || !navigator.locks) return true;
    if (this.onlineGuestTab?.id === guest.userId) return this.onlineGuestTab.claimed;
    this.onlineGuestTab?.release?.();
    const tab = { id: guest.userId };
    tab.claimed = new Promise((resolve) => {
      navigator.locks.request(`floatwars.lobby.guest:${tab.id}`, { ifAvailable: true }, (lock) => {
        resolve(Boolean(lock));
        if (lock) return new Promise((release) => { tab.release = release; });
      }).catch(() => resolve(true));
    });
    this.onlineGuestTab = tab;
    return tab.claimed;
  }

  async prepareOnlineLobbyIdentity() {
    try {
      if (!(await this.claimOnlineGuestTab())) this.accountManager.storeLobbyGuestSession(null);
      await this.lobbyProfileWrite;
      if (this.accountManager.getSession()?.userId) {
        const synced = await this.accountManager.syncPendingProfileFlag();
        if (!synced.ok) return false;
        await this.accountManager.loadCloudProfile();
      }
      this.applyProfileSession();
      const { nick, flag } = this.lobbyManager.profile;
      return await this.accountManager.ensureLobbySession(nick, flag) && await this.claimOnlineGuestTab();
    } catch (error) {
      console.warn('Nie udało się przygotować profilu w Lobby.', error);
      return false;
    }
  }

  async syncOwnLobbyProfile() {
    const room = this.online;
    if (!room || room.closed) return;
    const { nick, flag } = this.lobbyManager.profile;
    const profile = this.accountManager.getSession();
    const update = Promise.resolve(this.lobbyProfileWrite).then(async () => {
      if (this.online !== room || room.closed || this.accountManager.getLobbyClientId() !== room.player.id) return;
      if (!profile?.userId && !await this.accountManager.ensureLobbySession(nick, flag)) {
        throw new Error('Profil Gościa zapisano tutaj. Nie udało się wysłać zmian do Lobby.');
      }
      room.profileFlagsKey = null;
      await this.pollCloudSaveLobby();
    });
    this.lobbyProfileWrite = update.catch((error) => this.showOnlineProblem(error.message));
    await this.lobbyProfileWrite;
  }

  async restoreOnlineRoom() {
    if (!this.saveManager.isCloudMode()) return;
    try {
      const room = JSON.parse(sessionStorage.getItem(ONLINE_ROOM_SESSION_KEY) ?? 'null');
      if (!room || room.userId !== this.accountManager.getLobbyClientId()) return;
      if (!(await this.claimOnlineGuestTab())) {
        sessionStorage.removeItem(ONLINE_ROOM_SESSION_KEY);
        return;
      }
      const deadline = performance.now() + RECONNECT_TIMEOUT_MS;
      do {
        const result = await this.saveManager.joinLobby(room.code, timeoutSignal(4000));
        if (this.state !== 'menu') return;
        if (result.ok && (!room.matchId || result.data.settings?.matchId === room.matchId)) {
          this.enterLobby({
            mode: 'join', code: room.code, cloudStatus: result.data,
            mapId: result.data.settings?.mapId, expectedMatchId: room.matchId,
          });
          if (result.data.status === 'waiting') void this.syncOwnLobbyProfile();
          return;
        }
        if (!result.temporary) break;
        await new Promise((resolve) => setTimeout(resolve, 600));
      } while (this.state === 'menu' && performance.now() < deadline);
      try { sessionStorage.removeItem(ONLINE_ROOM_SESSION_KEY); } catch { /* Pamięć sesji jest niedostępna. */ }
      this.showOnlineProblem('Nie udało się wrócić do pokoju online.');
    } catch (error) {
      console.warn('Nie udało się odczytać poprzedniego pokoju.', error);
    }
  }

  rememberOnlineRoom(room) {
    try {
      if (room) {
        sessionStorage.setItem(ONLINE_ROOM_SESSION_KEY, JSON.stringify({
          code: room.code, userId: room.player.id, matchId: room.manifest?.matchId ?? room.expectedMatchId,
        }));
      } else {
        sessionStorage.removeItem(ONLINE_ROOM_SESSION_KEY);
      }
    } catch (error) {
      console.warn('Nie udało się zapisać danych powrotu do pokoju.', error);
    }
  }

  syncOnlineRoom(lobby, data, localId) {
    if (this.online?.code !== data.code || this.online.hostClientId !== lobby.hostClientId ||
        this.online.player.id !== localId) {
      this.online?.close();
      const { nick } = this.lobbyManager.profile;
      const room = new OnlineClient({
        code: data.code,
        hostId: lobby.hostClientId,
        player: { id: localId, username: nick },
        accountManager: this.accountManager,
        onPresence: (presence) => {
          if (this.online !== room || this.lobbyManager.getActiveLobby() !== lobby) return;
          const changed = this.lobbyManager.applyOnlinePresence(room.roster, presence, localId, room.hostId);
          if (this.state === 'lobby') {
            if (changed) this.renderLobbyState();
            else this.renderLobbyReadiness(lobby);
          }
        },
        onLobbyStatus: () => this.pollCloudSaveLobby(),
        onLanding: (manifest) => this.prepareOnlineLanding(room, lobby, manifest),
        onStart: (manifest, playerId) => this.loadOnlineMatch(room, lobby, manifest, playerId),
        onClock: () => this.stepOnlineRoom(room),
        onVersionMismatch: () => { if (this.online === room) this.showOnlineVersionMismatch(); },
        onSnapshot: () => ({
          snapshot: this.simulation.exportOnlineRecovery(),
          stateHash: this.simulation.getOnlineStateHash(room.turnNumber),
        }),
        onRestoreSnapshot: (snapshot, meta, playerId) => this.restoreOnlineSnapshot(room, snapshot, meta, playerId),
        onProblem: (message) => { if (this.online === room) this.showOnlineProblem(message); },
        onConnection: (message, canRetry = false) => {
          if (this.online !== room) return;
          const status = document.getElementById('online-connection-status');
          const label = document.getElementById('online-connection-message');
          const retry = document.getElementById('online-sync-retry');
          if (status) status.hidden = !message;
          if (label) label.textContent = message;
          if (retry) retry.hidden = !canRetry;
        },
        onExit: (message) => {
          if (this.online !== room) return;
          this.returnToMainMenu({ leaveRoom: false });
          this.showOnlineProblem(message);
        },
        onControl: ({ paused, speed }) => {
          if (this.online !== room || !this.onlineMatch) return;
          this.simulation.setPaused(paused);
          const config = this.simulation.setGameSpeed(speed);
          if (this.escSpeedCurrent) this.escSpeedCurrent.textContent = `${config.label} (${config.name})`;
          for (const button of this.escSpeedButtons) {
            const selected = button.dataset.speed === config.id;
            button.setAttribute('aria-pressed', String(selected));
            button.disabled = selected;
          }
          this.hud.sync(this.simulation, this.placementMode, true);
          this.updateOnlineVoteUI(room);
          this.updateReadoutPrompt();
          this.needsRender = true;
        },
      });
      this.online = room;
      room.roster = data.players;
      room.expectedMatchId = lobby.expectedMatchId;
      this.rememberOnlineRoom(room);
      room.connect();
    } else {
      this.online.roster = data.players;
    }
    this.online.lobbyReady = new Set(data.settings?.fwReady ?? data.players.filter((player) => player.ready).map(({ id }) => id));
    this.online.lobbyRevision = data.settings?.fwRevision ?? 0;
    this.online.lobbyOptionsKey = this.lobbyOptionsKey(data.settings?.fwOptions);
    this.online.saveMode = data.save_mode;
    this.online.maxPlayers = data.max_players;
    this.online.status = data.status;
    this.syncRoomFlags(this.online);
    return this.online;
  }

  async syncRoomFlags(room) {
    if (room.loadingProfileFlags) return;
    const key = JSON.stringify(room.roster.map(({ id, flag_version }) => [id, flag_version ?? null]));
    if (room.profileFlagsKey === key) return;
    const revision = room.profileFlagsRevision;
    try {
      room.loadingProfileFlags = true;
      const { ok, data } = await this.saveManager.cloudRequest('rpc/fw_lobby_flags', {
        lobby: true, body: { p_code: room.code },
      });
      if (!ok || this.online !== room || !Array.isArray(data) || revision !== room.profileFlagsRevision) return;
      room.profileFlags = new Map(data.map(({ id, flag }) => [id, normalizePlayerFlag(flag)]));
      room.profileNames = new Map(data.filter(({ username }) => typeof username === 'string').map(({ id, username }) => [id, username]));
      room.profileFlagsKey = key;
      if (this.state === 'lobby') this.renderLobbyState();
      if (this.onlineMatch) {
        this.applyVisualProfileFlags(room);
        this.needsRender = true;
      }
    } catch (error) {
      console.warn('Nie udało się wczytać flag pokoju.', error);
    } finally {
      room.loadingProfileFlags = false;
    }
  }

  startOnlinePresence() {
    if (!isCloudConfigured()) return;
    try {
      this.presenceSessionId = browserUuid();
      this.stopOnlinePresence = subscribeToOnlinePresence({
        sessionId: this.presenceSessionId,
        getProfile: () => {
          const account = this.accountManager.getSession();
          const lobby = this.lobbyManager.getActiveLobby();
          return {
            accountId: account?.userId ?? null,
            username: account?.nickname || account?.login || this.guestNick,
            isGuest: !account?.userId,
            hasPhoto: Boolean(this.lobbyManager.profile.flag?.image),
            status: this.state === 'running' ? 'match' : this.state === 'lobby' ? 'lobby'
              : this.state === 'countdown' ? 'match' : 'menu',
            roomCode: lobby?.visibility === 'public' ? (this.online?.code ?? lobby.code ?? null) : null,
          };
        },
        getGuestFlag: () => this.accountManager.isLoggedIn() ? null : this.guestFlag,
        onGuestEdit: () => { void this.refreshGuestProfileEdit(); },
      });
    } catch (error) {
      console.warn('Nie udało się uruchomić obecności gracza.', error);
    }
  }

  async refreshGuestProfileEdit() {
    if (this.accountManager.isLoggedIn() || !this.presenceSessionId) return;
    const request = (this.guestEditRequest ?? 0) + 1;
    this.guestEditRequest = request;
    try {
      const result = await this.accountManager.authRequest('/rest/v1/rpc/fw_get_guest_profile_edit', {
        p_session_id: this.presenceSessionId,
      });
      const update = result.data;
      if (request !== this.guestEditRequest || this.accountManager.isLoggedIn() ||
          !result.ok || !update?.version || update.version === this.guestEditVersion) return;
      this.guestEditVersion = update.version;
      this.guestNick = normalizeNickname(update.username) ?? this.guestNick;
      const flag = normalizePlayerFlag(update.flag);
      if (flag) this.guestFlag = this.lobbyManager.setFlag(flag);
      this.applyProfileSession();
      this.renderProfileBadge();
      if (this.state === 'lobby') this.renderLobbyState();
    } catch (error) {
      console.warn('Nie udało się odświeżyć profilu gościa.', error);
    }
  }

  syncLiveProfileSubscription(accountId) {
    try {
      if (accountId === this.liveProfileAccount) return;
      this.stopLiveProfiles?.();
      this.liveProfileAccount = accountId;
      if (accountId) {
        this.stopLiveProfiles = subscribeToLiveProfiles(this.accountManager, accountId,
          (update) => this.receiveLiveProfile(update), () => this.refreshLiveProfiles());
      } else {
        this.stopLiveProfiles = null;
      }
      this.applyVisualProfileFlags(this.onlineMatch ? this.online : null);
    } catch (error) {
      console.warn('Nie udało się podpiąć aktualizacji flag.', error);
    }
  }

  receiveLiveProfile({ accountId, username, flag }) {
    try {
      const design = normalizePlayerFlag(flag);
      const nick = normalizeNickname(username);
      if (!nick && !design && flag !== null) return;
      const own = this.accountManager.applyLiveProfile(accountId, nick, design);
      if (own) {
        this.applyProfileSession();
        this.renderAccountState();
      }
      const room = this.online;
      const roomPlayer = room?.roster?.some((player) => player.id === accountId) ||
        room?.manifest?.players?.some((player) => player.id === accountId);
      if (roomPlayer) {
        room.profileFlagsRevision = (room.profileFlagsRevision ?? 0) + 1;
        room.profileFlags ??= new Map();
        room.profileFlags.set(accountId, design || DEFAULT_PLAYER_FLAG);
        room.profileNames ??= new Map();
        if (nick) room.profileNames.set(accountId, nick);
      }
      if (!own && !roomPlayer) return;
      if (this.state === 'lobby') this.renderLobbyState();
      this.applyVisualProfileFlags(this.onlineMatch ? room : null);
    } catch (error) {
      console.warn('Nie udało się zaktualizować flagi gracza.', error);
    }
  }

  refreshLiveProfiles() {
    const accountId = this.accountManager.getSession()?.userId;
    if (this.liveProfileRefresh?.accountId === accountId && this.liveProfileRefresh) {
      return this.liveProfileRefresh.task;
    }
    const task = this.loadAndApplyLiveProfiles();
    this.liveProfileRefresh = { accountId, task };
    void task.then(() => {
      if (this.liveProfileRefresh?.task === task) this.liveProfileRefresh = null;
    });
    return task;
  }

  async loadAndApplyLiveProfiles() {
    try {
      const result = await this.accountManager.loadCloudProfile();
      const session = this.accountManager.getSession();
      if (result.ok && session?.userId) {
        this.receiveLiveProfile({ accountId: session.userId, username: session.nickname, flag: session.flag });
      }
      if (this.online) {
        this.online.profileFlagsKey = null;
        await this.syncRoomFlags(this.online);
      }
    } catch (error) {
      console.warn('Nie udało się odświeżyć flag po połączeniu.', error);
    }
  }

  applyVisualProfileFlags(room = null, manifest = room?.manifest) {
    try {
      const flags = new Map();
      const names = new Map();
      for (const [index, player] of (manifest?.players ?? []).entries()) {
        const flag = room.profileFlags?.get(player.id);
        if (flag) flags.set(index + 1, flag);
        const name = room.profileNames?.get(player.id);
        if (name) names.set(index + 1, name);
      }
      const session = this.accountManager.getSession();
      const localFlag = !manifest ? normalizePlayerFlag(session ? session.flag : this.guestFlag) : null;
      if (localFlag) flags.set(PLAYER_ID, localFlag);
      const localName = !manifest && (session?.nickname || session?.login || this.guestNick);
      if (localName) names.set(PLAYER_ID, localName);
      this.renderer.playerNameOverrides = names;
      this.hud.playerNameOverrides = names;
      this.renderer.playerFlagOverrides = flags;
      this.hud.playerFlagOverrides = flags;
      if (this.state === 'running') this.hud.syncLeaderboard(this.simulation, true);
      this.needsRender = true;
    } catch (error) {
      console.warn('Nie udało się wyświetlić flag pokoju.', error);
    }
  }

  showOnlineProblem(message) {
    try {
      if (this.state === 'lobby' || this.state === 'menu') {
        document.getElementById('online-menu-toast')?.remove();
        const toast = document.createElement('div');
        toast.id = 'online-menu-toast';
        toast.className = 'spawn-error-toast';
        toast.setAttribute('role', 'status');
        toast.textContent = message;
        Object.assign(toast.style, {
          left: '50%', top: '96px', zIndex: '200', maxWidth: 'calc(100vw - 24px)', whiteSpace: 'normal',
        });
        document.body.append(toast);
        setTimeout(() => toast.remove(), 3500);
      } else {
        this.showSpawnError(message, window.innerWidth * 0.5, 96);
        this.spawnErrorTimer = 3.5;
      }
    } catch (error) {
      console.warn('Nie udało się wyświetlić komunikatu online.', error);
    }
  }

  showOnlineVersionMismatch() {
    try {
      const dialog = document.getElementById('online-version-dialog');
      if (!dialog || dialog.open) return;
      const reload = document.getElementById('online-version-reload');
      reload?.addEventListener('click', () => location.reload(), { once: true });
      dialog.showModal();
    } catch (error) {
      console.error('Nie udało się pokazać komunikatu o aktualizacji.', error);
    }
  }

  restoreOnlineSnapshot(room, snapshot, meta, playerId) {
    if (this.online !== room || !this.onlineMatch) throw new Error('Zamknięto mecz przed synchronizacją.');
    const restored = this.simulation.restoreOnlineRecovery(snapshot, playerId);
    if (restored.seed !== meta.seed || restored.onlinePlayerCount !== meta.playerCount ||
        restored.simTickCount !== meta.tick || restored.getOnlineStateHash(meta.turn) !== meta.stateHash) {
      throw new Error('Stan Hosta nie przeszedł sprawdzania spójności.');
    }
    const grid = restored.mapData.grid;
    if (grid !== this.simulation.mapData.grid) {
      restored.mapData.bufferCanvas = this.mapEngine.renderTerrainToCanvas(
        grid, restored.width, restored.height, restored.mapData.config.noiseSeed
      );
    }
    this.simulation = restored;
    this.currentMapData = restored.mapData;
    room.localEliminated = restored.isPlayerEliminated(playerId);
    try {
      this.renderer.clearTerritoryLayer();
      this.renderer.clearRailwaysLayer();
      this.applyVisualProfileFlags(room);
      if (!room.localEliminated && !restored.onlineFinished) {
        this.hud.setSpectating(false);
        this.hud.hideEndgameModal();
      }
      this.needsRender = true;
      this.onlineTicked = true;
      this.hud.sync(restored, this.placementMode, true);
    } catch (error) {
      console.warn('Stan meczu został odzyskany. Odświeżanie HUD zostanie ponowione.', error);
    }
  }

  async startOnlineRoom(lobby) {
    try {
      const room = this.online;
      if (!room?.isHost) return;
      if (room.code !== lobby.code) {
        this.pollCloudSaveLobby();
        return this.showOnlineProblem('Poczekaj na potwierdzenie pokoju przez serwer.');
      }
      if (!this.canStartCloudLobby(lobby, room)) return this.showOnlineProblem('Poczekaj na gotowość wszystkich graczy i zapis ustawień.');
      await this.lobbyProfileWrite;
      if (!(await this.accountManager.syncPendingProfileFlag()).ok) {
        return this.showOnlineProblem('Nie udało się zsynchronizować flagi Hosta.');
      }
      const resume = room.resume;
      if (!resume && !this.isMapLoaded(lobby.mapId)) await this.loadMap(lobby.mapId, true);
      if (this.online !== room || !this.canStartCloudLobby(lobby, room)) return;
      const roster = resume
        ? resume.playerIds.map((id) => room.roster.find((player) => player.id === id))
        : [...room.roster].sort((a, b) => Number(b.id === room.hostId) - Number(a.id === room.hostId) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      if (resume && roster.some((player) => !player)) {
        return this.showOnlineProblem('Poczekaj na wszystkich zapisanych graczy w pokoju.');
      }
      const players = roster.map(({ id, username, nick }) => {
        const name = room.profileNames?.get(id) ?? username ?? nick;
        return { id, clientId: id, username: name, nick: name };
      });
      const { botCount, nationCount, difficulty, gameSpeed, seasonsEnabled } = lobby.settings;
      const config = { botCount, nationCount, difficulty, gameSpeed, seasonsEnabled };
      const started = room.start({
        matchId: browserUuid(),
        hostClientId: room.hostClientId,
        appVersion: APP_VERSION,
        rulesVersion: ONLINE_RULES_VERSION,
        turnProtocol: 1,
        simulationVersion: ONLINE_SIMULATION_VERSION,
        mapId: resume?.mapId ?? lobby.mapId,
        seed: resume?.seed ?? crypto.getRandomValues(new Uint32Array(1))[0],
        ...(!resume && { atlasSource: this.baseMapData.atlasSource, landing: true }),
        config,
        settings: config,
        players,
        ...(resume ? { saveId: resume.saveId, tick: resume.tick } : {}),
      });
      this.renderLobbyReadiness(lobby);
      await started;
    } catch (error) {
      console.error('Nie udało się rozpocząć meczu online.', error);
      this.showOnlineProblem(error.message || 'Nie udało się rozpocząć meczu online.');
    } finally {
      if (this.state === 'lobby') this.renderLobbyReadiness(lobby);
    }
  }

  async prepareOnlineLanding(room, lobby, manifest) {
    if (this.online !== room || !['lobby', 'countdown'].includes(this.state) ||
        this.lobbyManager.getActiveLobby() !== lobby) throw new Error('Zamknięto lobby przed lądowaniem.');
    lobby.mapId = manifest.mapId;
    Object.assign(lobby.settings, manifest.settings);
    if (!this.isMapLoaded(manifest.mapId, null, manifest.atlasSource)) {
      await this.loadMap(manifest.mapId, true, null, manifest.atlasSource);
    }
    if (this.online !== room || room.closed || !this.isMapLoaded(manifest.mapId, null, manifest.atlasSource)) {
      throw new Error('Nie udało się wczytać mapy lądowania.');
    }
    this.prepareRandomizedMatchMap(manifest.seed, manifest.players.length);
    this.closeEscapeModal();
    this.onlineLanding = true;
    this.playerSpawn = null;
    this.onlineLandingPicks = null;
    if (this.countdownPrompt) this.countdownPrompt.textContent = 'Wybierz lądowanie • Start za';
    this.rememberOnlineRoom(room);
    this.setAppState('countdown');
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
    if (this.canvas.parentElement) this.canvas.parentElement.scrollTop = 0;
    this.hasUserMovedCamera = false;
    this.camera.clearKeys();
    this.camera.fitToViewport(true);
    this.updateOnlineLanding(room);
  }

  updateOnlineLanding(room) {
    const { landing, manifest } = room;
    if (!landing?.endsAt) {
      if (this.countdownSecondsEl) this.countdownSecondsEl.textContent = 'Ładowanie map…';
      if (this.countdownProgressEl) this.countdownProgressEl.style.transform = 'scaleX(1)';
      this.lastDisplayedCountdownSec = null;
      return;
    }
    this.countdownRemaining = (landing.endsAt - room.serverTime()) / 1000;
    this.updateCountdownUI();
    if (landing.picks === this.onlineLandingPicks) return;
    this.onlineLandingPicks = landing.picks;
    this.onlineSpawnMarkers = manifest.players.flatMap(({ id, nick }) => {
      const point = landing.picks[id];
      if (!point || validateOnlineLanding(this.currentMapData, point)) return [];
      return [{ ...point, nick, radius: 8, color: pickAutoPlayerColor(nick).hex }];
    });
    this.playerSpawn = landing.picks[room.player.id] ?? null;
    this.updateReadoutPrompt();
    this.needsRender = true;
  }

  proposeOnlineVote(type, target) {
    const room = this.online;
    if (!room?.ready || room.control?.vote) return;
    const cooldown = room.voteCooldown(type);
    if (cooldown > 0) return this.showOnlineProblem(`Następne głosowanie za ${cooldown}s.`);
    return room.voteAction('vote_start', { type, target });
  }

  castOnlineVote(yes) {
    const room = this.online;
    const vote = room?.control?.vote;
    if (vote) return room.voteAction('vote_cast', { voteId: vote.id, yes });
  }

  updateOnlineVoteUI(room) {
    try {
      const vote = room?.control?.vote;
      const dialog = this.onlineVoteDialog;
      if (!dialog) return;
      const write = (node, value) => {
        if (node && node.textContent !== value) node.textContent = value;
      };
      for (const [type, node] of [['pause', this.onlinePauseCooldown], ['speed', this.onlineSpeedCooldown]]) {
        const sec = room?.voteCooldown(type) ?? 0;
        if (node) node.hidden = sec === 0;
        if (sec) write(node, `⏳ ${sec}s`);
      }
      if (!vote) {
        if (dialog.open) dialog.close();
        const result = room?.control?.voteResult;
        if (result && room.lastDisplayedVote && result.id === room.lastDisplayedVote) {
          room.lastDisplayedVote = null;
          this.showOnlineProblem(result.passed ? 'Głosowanie przyjęte.' :
            result.timeout ? 'Czas głosowania minął.' : 'Głosowanie odrzucone.');
        }
        return;
      }
      if (!dialog.open) {
        this.closeEscapeModal();
        dialog.showModal();
      }
      room.lastDisplayedVote = vote.id;
      const remaining = Math.max(0, (vote.endsAt - room.serverTime()) / 1000);
      const ballots = Object.values(vote.ballots);
      const yes = ballots.filter(Boolean).length;
      write(this.onlineVoteTitle, vote.type === 'speed'
        ? `Zmienić prędkość na ${getGameSpeedConfig(vote.target).label}?`
        : vote.target ? 'Wstrzymać grę?' : 'Wznowić grę?');
      write(this.onlineVoteTimerText, `${Math.ceil(remaining)}s`);
      write(this.onlineVoteCount, `Tak ${yes} · Nie ${ballots.length - yes} · Gracze ${vote.total}`);
      if (this.onlineVoteTimer) this.onlineVoteTimer.value = remaining;
      const disabled = remaining === 0 || Object.hasOwn(vote.ballots, room.player.id);
      if (this.onlineVoteYes) this.onlineVoteYes.disabled = disabled;
      if (this.onlineVoteNo) this.onlineVoteNo.disabled = disabled;
    } catch (error) {
      console.error('Nie udało się odświeżyć głosowania online.', error);
    }
  }

  async loadOnlineMatch(room, lobby, manifest, localId) {
    if (!(this.state === 'lobby' || (this.onlineLanding && this.state === 'countdown')) ||
        this.lobbyManager.getActiveLobby() !== lobby) {
      throw new Error('Zamknięto lobby przed wczytaniem meczu online.');
    }
    let checkpoint = null;
    if (manifest.saveId) {
      const deadline = performance.now() + RECONNECT_TIMEOUT_MS;
      do {
        checkpoint = await this.saveManager.getSavedLobbyCheckpoint(room.code, timeoutSignal(4000));
        if (!checkpoint.temporary || room.closed) break;
        await new Promise((resolve) => setTimeout(resolve, 600));
      } while (!room.closed && performance.now() < deadline);
    }
    if (checkpoint && (!checkpoint.ok || checkpoint.data?.id !== manifest.saveId ||
        checkpoint.data?.map_id !== manifest.mapId)) {
      throw new Error(checkpoint.error || 'Stan zapisanego pokoju jest niezgodny.');
    }
    lobby.mapId = manifest.mapId;
    Object.assign(lobby.settings, manifest.settings);
    const savedMap = checkpoint?.data?.payload;
    const atlasSource = savedMap?.atlasSource ?? manifest.atlasSource;
    if (!this.isMapLoaded(manifest.mapId, savedMap, atlasSource)) await this.loadMap(manifest.mapId, true, savedMap, atlasSource);
    if (this.online !== room || room.closed || !this.isMapLoaded(manifest.mapId, savedMap, atlasSource)) {
      throw new Error('Nie udało się wczytać mapy online.');
    }
    this.closeEscapeModal();
    this.cancelSaveVote();
    this.cancelSpeedVote();
    this.resetSimulationState();
    if (checkpoint) {
      if (!this.simulation.resumeOnlineMatch(checkpoint.data.payload, this.baseMapData,
        manifest.players.length, localId, manifest.tick)) {
        throw new Error('Zapis nie zawiera wszystkich frakcji graczy.');
      }
      this.currentMapData = this.simulation.mapData;
    } else {
      this.prepareRandomizedMatchMap(manifest.seed, manifest.players.length);
      const primary = manifest.players[0];
      this.simulation.startOnlineMatch(this.currentMapData, {
        playerNick: primary.username ?? primary.nick,
        playerFlag: primary.flag,
        onlinePlayers: manifest.players,
        playerCount: manifest.players.length,
        ...manifest.settings,
        seed: manifest.seed,
        landingPicks: manifest.landingPicks,
      }, localId);
    }
    const hash = this.simulation.getOnlineStateHash();
    void this.syncRoomFlags(room);
    try {
      const player = this.simulation.getPlayerFaction();
      const at = player && this.simulation.getFactionLabelPosition(player);
      if (at) this.camera.centerOn(at.x, at.y, true);
      this.renderer.syncTerritoryImageData(this.simulation);
      this.hud.setMultiplayerSpeedVoting(false);
      this.applyVisualProfileFlags(room, manifest);
      this.hud.sync(this.simulation, this.placementMode, true);
    } catch (error) {
      console.error('Nie udało się odświeżyć widoku meczu online.', error);
      this.showOnlineProblem(error.message || 'Nie udało się odświeżyć widoku meczu online.');
    }
    this.onlineMatch = true;
    this.onlineLanding = false;
    this.onlineSpawnMarkers = null;
    this.rememberOnlineRoom(room);
    this.setAppState('running');
    return hash;
  }

  runPlayerCommand(type, action, args, offline) {
    if (!this.onlineMatch) return offline();
    try {
      if (this.simulation.isPlayerEliminated()) return { ok: false, message: 'W trybie obserwacji nie można wydawać poleceń.' };
      if (this.online?.control?.paused) return { ok: false, message: 'Gra jest wstrzymana.' };
      if (this.online?.queue(type, { action, args })) return { ok: true, queued: true };
    } catch (error) {
      console.warn('Nie udało się dodać polecenia online.', error);
    }
    return { ok: false, message: 'Nie udało się dodać polecenia. Spróbuj ponownie za chwilę.' };
  }

  stepOnlineRoom(room) {
    if (this.online !== room) return;
    if (this.onlineLanding && this.state === 'countdown') {
      this.updateOnlineLanding(room);
      return;
    }
    if (this.onlineMatch) this.updateOnlineVoteUI(room);
    const advanced = room.advance(this.simulation, (command, result) => {
      if (result?.ok === false && result.message) this.showOnlineProblem(result.message);
      if (result?.ok && command.type === 'build' && ['place', 'ship'].includes(command.payload.action)) {
        this.soundManager.play('build');
      }
    });
    if (advanced) this.onlineTicked = true;
  }

  leaveCloudSaveLobby(notifyServer = true) {
    const room = this.online;
    room?.close();
    if (room) this.rememberOnlineRoom(null);
    this.online = null;
    this.onlineMatch = false;
    this.onlineLanding = false;
    this.onlineSpawnMarkers = null;
    this.updateOnlineVoteUI(null);
    this.onlineTicked = false;
    setLocalPlayerId();
    this.applyVisualProfileFlags();
    const code = this.cloudSaveRoomCode;
    this.cloudSaveRoomCode = null;
    if (!notifyServer || !code || !this.saveManager.isCloudMode()) return;
    if (room?.manifest) {
      if (room.isHost) this.cloudRoomLeaving = room.ending ?? room.end('host_left');
    } else {
      this.cloudRoomLeaving = this.saveManager.leaveLobby(code);
    }
  }

  applyCloudLobbyStatus(lobby, data) {
    try {
      if (this.lobbyManager.getActiveLobby() !== lobby || data?.code !== lobby.code) return;
      if (!['lobby', 'countdown', 'running'].includes(this.state)) return;
      const localId = this.accountManager.getLobbyClientId();
      if (!localId || !Array.isArray(data.players) || !data.players.some((player) => player.id === localId)) return;
      const version = data.settings?.fwStateVersion ?? 0;
      if (version < (lobby.cloudReadyVersion ?? 0)) return;
      lobby.cloudReadyVersion = version;
      this.cloudSaveRoomCode = data.code;
      // host_id jest kluczem właściciela używanym przez autoryzację RPC.
      lobby.hostClientId = data.host_id ?? data.hostClientId;
      lobby.isHost = localId === lobby.hostClientId;
      if (data.status === 'running') {
        lobby.cloudSettingsKey = `${data.code}:${data.save_mode}:${data.max_players}`;
      }

      const saved = data.settings?.saveId && Array.isArray(data.settings.savedPlayers);
      if (saved) {
        lobby.isSavedLobby = true;
        lobby.cloudSavedLobby = true;
        lobby.savedElapsedSeconds = data.settings.resumeTick / 20;
      }
      const published = data.settings?.fwOptions;
      if (!lobby.isHost && published && !saved) {
        if (lobby.mapId !== published.mapId) this.lobbyManager.setMapId(published.mapId);
        if (lobby.settings.maxPlayers !== data.max_players) this.lobbyManager.setMaxPlayers(data.max_players);
        this.selectedMapId = published.mapId;
        lobby.visibility = published.visibility;
        const { botCount, nationCount, difficulty, gameSpeed, seasonsEnabled } = published;
        Object.assign(lobby.settings, { botCount, nationCount, difficulty, gameSpeed, seasonsEnabled, nationsDisabled: nationCount === 0 });
      }
      const online = lobby.isSavedLobby && !saved ? null : this.syncOnlineRoom(lobby, data, localId);
      if (online && saved) {
        online.resume = {
          seed: data.seed,
          saveId: data.settings.saveId,
          playerIds: data.settings.savedPlayers,
          tick: data.settings.resumeTick,
          mapId: data.settings.mapId,
        };
      }
      const roster = data.players.map((player) => ({
        id: player.id, nick: player.nick, isHost: player.id === lobby.hostClientId, isLocal: player.id === localId,
      }));
      const playersChanged = online
        ? this.lobbyManager.applyOnlinePresence(data.players, online.presence, localId, lobby.hostClientId)
        : JSON.stringify(lobby.players) !== JSON.stringify(roster);
      const oldMode = lobby.settings.saveMode;
      if (!lobby.isHost || data.status === 'running') lobby.settings.saveMode = data.save_mode;
      if (playersChanged && !online) lobby.players = roster;
      if (this.state === 'lobby') {
        if (playersChanged || oldMode !== lobby.settings.saveMode || lobby.lastRenderedReadyVersion !== version) {
          this.renderLobbyState();
          lobby.lastRenderedReadyVersion = version;
        } else this.renderLobbyReadiness(lobby);
      }

      const vote = data.vote;
      if (vote?.status === 'pending' && vote.eligible) {
        this.activeSaveVote = { ...vote, cloud: true, code: data.code };
        this.renderSaveVote(`Głosowanie za zapisem meczu: ${vote.yes}/${vote.total}`, vote.voted);
      } else if (this.activeSaveVote?.cloud) {
        const accepted = vote?.status === 'approved' && vote.id === this.activeSaveVote.id;
        this.finishSaveVote(accepted);
      }
    } catch (error) {
      console.warn('Nie udało się zaktualizować głosowania o zapis.', error);
    }
  }

  renderSaveVote(message, voted = false) {
    if (this.saveVoteText) this.saveVoteText.textContent = message;
    if (this.saveVoteYesBtn) this.saveVoteYesBtn.disabled = voted;
    if (this.saveVoteNoBtn) this.saveVoteNoBtn.disabled = voted;
    if (!this.saveVoteBar) return;
    const waiting = this.state !== 'running';
    const panel = this.state === 'lobby' ? document.getElementById('lobby-overlay')?.firstElementChild : null;
    const target = panel || this.saveVoteHome;
    if (target && this.saveVoteBar.parentElement !== target) target.appendChild(this.saveVoteBar);
    this.saveVoteBar.style.position = panel ? 'static' : '';
    this.saveVoteBar.style.transform = panel ? 'none' : '';
    this.saveVoteBar.style.pointerEvents = panel ? 'auto' : '';
    this.saveVoteBar.hidden = waiting && !panel;
  }

  finishSaveVote(approved, error = null) {
    this.cancelSaveVote();
    const message = error || (approved ? 'Zapisano mecz po głosowaniu.' : 'Nie uzyskano większości za zapisem meczu.');
    if (this.state === 'running') {
      this.simulation.pushEvent(message, approved ? 'info' : 'warn');
      this.hud.sync(this.simulation, this.placementMode, true);
    } else if (this.state === 'lobby') {
      this.renderSaveVote(message, true);
      window.setTimeout(() => {
        if (!this.activeSaveVote && this.saveVoteText?.textContent === message && this.saveVoteBar) {
          this.saveVoteBar.hidden = true;
        }
      }, 4000);
    }
  }

  async startSaveVote() {
    const lobby = this.lobbyManager.getActiveLobby();
    if (!lobby || this.cloudLobbyBusy || (this.onlineMatch && !this.online?.isHost)) return;
    try {
      if (this.saveManager.isCloudMode()) {
        const session = this.accountManager.getSession();
        if (!session) {
          this.finishSaveVote(false, 'Zaloguj się, aby rozpocząć głosowanie o zapis.');
          return;
        }
        this.cloudLobbyBusy = true;
        const code = lobby.code;
        const room = await this.ensureCloudSaveLobby(lobby);
        if (this.lobbyManager.getActiveLobby() !== lobby || lobby.code !== code) return;
        if (!room.ok) {
          this.finishSaveVote(false, room.error);
          return;
        }
        this.applyCloudLobbyStatus(lobby, room.data);
        const snapshot = serializeMatchState(this.simulation, {
          lobby, onlinePlayers: this.online?.manifest?.players,
        });
        const result = await this.saveManager.startLobbySaveVote(session.login, snapshot, lobby);
        if (this.lobbyManager.getActiveLobby() !== lobby || lobby.code !== code) return;
        if (result.ok) this.applyCloudLobbyStatus(lobby, result.data);
        else this.finishSaveVote(false, result.error);
        return;
      }

      const eligible = new Set(lobby.players.map((player) => player.id));
      this.activeSaveVote = { eligible, decisions: new Map() };
      this.renderSaveVote(`Głosowanie za zapisem meczu: 0/${eligible.size}`);
    } catch {
      this.finishSaveVote(false, 'Nie udało się rozpocząć głosowania o zapis.');
    } finally {
      this.cloudLobbyBusy = false;
    }
  }

  async handleSaveVoteDecision(approve) {
    const vote = this.activeSaveVote;
    if (!vote || this.cloudLobbyBusy) return;
    try {
      if (vote.cloud) {
        if (vote.voted) return;
        this.cloudLobbyBusy = true;
        this.renderSaveVote(`Głosowanie za zapisem meczu: ${vote.yes}/${vote.total}`, true);
        const lobby = this.lobbyManager.getActiveLobby();
        const result = await this.saveManager.castLobbySaveVote(vote.code, vote.id, approve);
        if (this.lobbyManager.getActiveLobby() !== lobby || lobby?.code !== vote.code) return;
        if (result.ok) this.applyCloudLobbyStatus(lobby, result.data);
        else {
          this.simulation.pushEvent(result.error, 'warn');
          this.renderSaveVote(`${result.error} ${vote.yes}/${vote.total}`);
        }
        return;
      }

      const lobby = this.lobbyManager.getActiveLobby();
      const localId = lobby?.players.find((player) => player.isLocal)?.id;
      if (!vote.eligible.has(localId) || vote.decisions.has(localId)) return;
      vote.decisions.set(localId, approve);
      const yesPlayerIds = [...vote.decisions].filter(([, yes]) => yes).map(([id]) => id);
      const total = vote.eligible.size;
      if (yesPlayerIds.length * 2 > total) {
        this.renderSaveVote(`Głosowanie za zapisem meczu: ${yesPlayerIds.length}/${total} — Zapisywanie…`, true);
        const result = await this.executeAccountSave({ yesPlayerIds });
        if (this.activeSaveVote === vote) this.cancelSaveVote();
        if (!result.ok) this.finishSaveVote(false, result.error);
      } else if ((vote.decisions.size - yesPlayerIds.length) * 2 >= total) {
        this.finishSaveVote(false);
      } else {
        this.renderSaveVote(`Głosowanie za zapisem meczu: ${yesPlayerIds.length}/${total}`, true);
      }
    } catch {
      this.finishSaveVote(false, 'Nie udało się zapisać głosu.');
    } finally {
      this.cloudLobbyBusy = false;
    }
  }

  cancelSaveVote() {
    this.activeSaveVote = null;
    if (this.saveVoteBar) this.saveVoteBar.hidden = true;
  }

  // --- Prędkość gry: Solo na żywo (0.5×–8×) oraz Głosowanie większościowe (>50%, auto-pauza 15s, cooldown 120s) w Lobby ---

  isLobbyMatch() {
    const lobby = this.lobbyManager.getActiveLobby();
    return Boolean(lobby && lobby.mode !== 'solo');
  }

  setSoloSpeed(targetSpeedId) {
    if (this.state !== 'running' || !this.simulation.active) return null;
    if (this.isLobbyMatch()) return null;
    const applied = this.simulation.setGameSpeed(targetSpeedId);
    this.lobbyManager.setGameSpeed(applied.id);
    this.simulation.pushEvent(`⚡ Prędkość gry: ${applied.label} (${applied.name})`, 'info');
    this.hud.sync(this.simulation, this.placementMode, true);
    if (this.isEscapeModalOpen) {
      this.openEscapeModal();
    }
    return applied;
  }

  stepSoloSpeed(delta, wrap = false) {
    if (this.state !== 'running' || !this.simulation.active) return null;
    if (this.isLobbyMatch() && !this.onlineMatch) return null;
    const curIdx = Math.max(
      0,
      GAME_SPEED_LIST.findIndex((s) => s.id === this.simulation.gameSpeed)
    );
    let nextIdx = curIdx + delta;
    if (wrap) {
      nextIdx = ((nextIdx % GAME_SPEED_LIST.length) + GAME_SPEED_LIST.length) % GAME_SPEED_LIST.length;
    } else {
      nextIdx = Math.max(0, Math.min(GAME_SPEED_LIST.length - 1, nextIdx));
    }
    if (nextIdx === curIdx) return null;
    const speed = GAME_SPEED_LIST[nextIdx].id;
    return this.onlineMatch ? this.proposeOnlineVote('speed', speed) : this.setSoloSpeed(speed);
  }

  proposeSpeedVote(targetSpeedId) {
    if (this.onlineMatch) {
      return this.proposeOnlineVote('speed', getGameSpeedConfig(targetSpeedId).id);
    }
    if (this.state !== 'running' || !this.simulation.active) return;
    if (!this.isLobbyMatch()) {
      this.setSoloSpeed(targetSpeedId);
      return;
    }

    const targetCfg = getGameSpeedConfig(targetSpeedId);
    if (targetCfg.id === this.simulation.gameSpeed) return;

    const cdLeft = Math.ceil(this.speedVoteCooldownUntil - this.animTimeSec);
    if (cdLeft > 0) {
      if (this.escSpeedFeedback) {
        this.escSpeedFeedback.textContent = `Odczekaj ${cdLeft}s przed kolejnym głosowaniem prędkości.`;
        this.escSpeedFeedback.className = 'esc-save-feedback is-error';
        this.escSpeedFeedback.hidden = false;
      }
      return;
    }

    this.closeEscapeModal();
    this.startSpeedVote(targetCfg.id);
  }

  startSpeedVote(targetSpeedId) {
    this.cancelSpeedVote();
    const lobby = this.lobbyManager.getActiveLobby();
    const totalPlayers = Math.max(1, lobby?.players?.length || 1);
    const requiredYes = computeMajorityThreshold(totalPlayers);
    const targetCfg = getGameSpeedConfig(targetSpeedId);
    const pausedBeforeVote = Boolean(this.simulation.paused);

    // Automatyczna pauza rozgrywki na czas głosowania prędkości w Multiplayer/Lobby
    this.simulation.paused = true;

    this.activeSpeedVote = {
      targetSpeedId: targetCfg.id,
      targetCfg,
      yesVotes: 0,
      noVotes: 0,
      totalPlayers,
      requiredYes,
      localVoted: false,
      remainingSec: SPEED_VOTE_DURATION_SEC,
      pausedBeforeVote,
      partnerTimerId: null,
    };

    if (this.speedVoteYesBtn) this.speedVoteYesBtn.disabled = false;
    if (this.speedVoteNoBtn) this.speedVoteNoBtn.disabled = false;
    this.renderSpeedVoteBar();
    if (this.speedVoteBar) {
      this.speedVoteBar.hidden = false;
    }
    this.hud.sync(this.simulation, this.placementMode, true);
  }

  renderSpeedVoteBar() {
    const v = this.activeSpeedVote;
    if (!v || !this.speedVoteText) return;
    const secs = Math.max(0, Math.ceil(v.remainingSec));
    this.speedVoteText.textContent =
      `⏸ PAUZA — Głosowanie: Prędkość ${v.targetCfg.label} — Za: ${v.yesVotes} / ${v.totalPlayers} (wymagane >50%, min. ${v.requiredYes} z ${v.totalPlayers} · ${secs}s)`;
  }

  handleSpeedVoteDecision(approve) {
    const v = this.activeSpeedVote;
    if (!v || v.localVoted) return;
    v.localVoted = true;

    if (approve) {
      v.yesVotes += 1;
    } else {
      v.noVotes += 1;
    }

    if (this.speedVoteYesBtn) this.speedVoteYesBtn.disabled = true;
    if (this.speedVoteNoBtn) this.speedVoteNoBtn.disabled = true;

    if (this.checkSpeedVoteResolution()) {
      return;
    }

    this.renderSpeedVoteBar();

    // W lokalnym pokoju wieloosobowym (np. Dołącz kodem z 2 graczami) zasymuluj głos partnera po 0.9s
    if (v.totalPlayers > 1 && approve) {
      v.partnerTimerId = window.setTimeout(() => {
        if (!this.activeSpeedVote || this.activeSpeedVote !== v) return;
        const needed = Math.max(0, v.requiredYes - v.yesVotes);
        v.yesVotes += needed;
        this.checkSpeedVoteResolution();
      }, 900);
    }
  }

  checkSpeedVoteResolution() {
    const v = this.activeSpeedVote;
    if (!v) return false;

    const remainingVoters = Math.max(0, v.totalPlayers - v.yesVotes - v.noVotes);
    if (v.yesVotes >= v.requiredYes) {
      const applied = this.simulation.setGameSpeed(v.targetSpeedId);
      this.lobbyManager.setGameSpeed(applied.id);
      this.speedVoteCooldownUntil = this.animTimeSec + SPEED_VOTE_COOLDOWN_SEC;
      this.cancelSpeedVote();
      this.simulation.pushEvent(
        `⚡ Przegłosowano prędkość ${applied.label} (${applied.name})! Gra wznowiona.`,
        'info'
      );
      this.hud.sync(this.simulation, this.placementMode, true);
      return true;
    }

    if (v.yesVotes + remainingVoters < v.requiredYes) {
      const label = v.targetCfg.label;
      this.speedVoteCooldownUntil = this.animTimeSec + SPEED_VOTE_COOLDOWN_SEC;
      this.cancelSpeedVote();
      this.simulation.pushEvent(
        `Głosowanie za prędkością ${label} zostało odrzucone (brak większości >50%).`,
        'warning'
      );
      this.hud.sync(this.simulation, this.placementMode, true);
      return true;
    }

    return false;
  }

  updateSpeedVote(dt) {
    const v = this.activeSpeedVote;
    if (!v) return;
    if (this.simulation.matchResult !== 'none') {
      this.cancelSpeedVote();
      return;
    }
    v.remainingSec -= dt;
    if (v.remainingSec <= 0) {
      const label = v.targetCfg.label;
      this.speedVoteCooldownUntil = this.animTimeSec + SPEED_VOTE_COOLDOWN_SEC;
      this.cancelSpeedVote();
      if (this.simulation.active) {
        this.simulation.pushEvent(
          `Czas głosowania za prędkością ${label} minął (wymagane >50%). Gra wznowiona.`,
          'warning'
        );
        this.hud.sync(this.simulation, this.placementMode, true);
      }
      return;
    }
    this.renderSpeedVoteBar();
  }

  cancelSpeedVote() {
    const prevVote = this.activeSpeedVote;
    if (prevVote && prevVote.partnerTimerId != null) {
      window.clearTimeout(prevVote.partnerTimerId);
    }
    this.activeSpeedVote = null;
    if (this.speedVoteBar) {
      this.speedVoteBar.hidden = true;
    }
    if (
      prevVote &&
      !prevVote.pausedBeforeVote &&
      this.simulation.active &&
      this.simulation.matchResult === 'none'
    ) {
      this.simulation.paused = false;
      this.hud.sync(this.simulation, this.placementMode, true);
    }
  }

  handleExportSaveFile() {
    if (!this.simulation.active) return;
    try {
      const lobby = this.lobbyManager.getActiveLobby();
      const record = serializeMatchState(this.simulation, {
        lobby, onlinePlayers: this.online?.manifest?.players,
      });
      const jsonStr = exportSaveToJsonString(record);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `floatwars-${record.mapId}-${stamp}.floatwars`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.setSaveFeedback(`Wyeksportowano kopię pliku (${a.download}).`, false);
    } catch (err) {
      this.setSaveFeedback(`Nie udało się wyeksportować pliku: ${err?.message || ''}`, true);
    }
  }

  async openLoadGameModal(filter = 'all') {
    this.profileDialog?.close();
    this.loadFilter = filter;
    this.isLoadModalOpen = true;
    this.syncLoadFilterButtons();
    if (this.loadGameModal) {
      this.loadGameModal.hidden = false;
    }
    await this.refreshSavesList();
  }

  closeLoadGameModal() {
    this.isLoadModalOpen = false;
    if (this.loadGameModal) {
      this.loadGameModal.hidden = true;
    }
  }

  syncLoadFilterButtons() {
    this.loadFilterAllBtn?.setAttribute('aria-pressed', this.loadFilter === 'all' ? 'true' : 'false');
    this.loadFilterSoloBtn?.setAttribute('aria-pressed', this.loadFilter === 'solo' ? 'true' : 'false');
    this.loadFilterLobbyBtn?.setAttribute('aria-pressed', this.loadFilter === 'lobby' ? 'true' : 'false');
  }

  setLoadStatus(message, isError = false) {
    if (!this.loadSavesStatus) return;
    this.loadSavesStatus.textContent = message;
    this.loadSavesStatus.className = isError ? 'load-saves-status is-error' : 'load-saves-status';
    this.loadSavesStatus.hidden = !message;
  }

  async refreshSavesList() {
    if (!this.loadSavesList) return;
    const requestId = (this.saveListRequestId ?? 0) + 1;
    this.saveListRequestId = requestId;
    this.loadSavesList.textContent = '';

    const session = this.accountManager.getSession();
    if (!session || !session.login) {
      this.setLoadStatus(
        'Jesteś w trybie Gościa — zaloguj się, aby widzieć zapisy konta, lub zaimportuj plik .floatwars.',
        false
      );
      const empty = document.createElement('div');
      empty.className = 'save-empty-state';
      empty.textContent = 'Brak aktywnego konta. Zaloguj się w Menu Głównym albo użyj przycisku „Importuj .floatwars”.';
      this.loadSavesList.appendChild(empty);
      return;
    }

    this.setLoadStatus('Wczytywanie zapisów konta...', false);
    const modeFilter = this.loadFilter === 'all' ? null : this.loadFilter;
    const res = await this.saveManager.listSaves(session.login, { mode: modeFilter });
    if (requestId !== this.saveListRequestId || session.login !== this.accountManager.getSession()?.login) return;
    if (!res.ok) {
      this.setLoadStatus(res.error || 'Błąd odczytu listy zapisów.', true);
      return;
    }

    const saves = res.saves || [];
    this.setLoadStatus(
      `Konto: ${session.login} · Zapisów: ${saves.length} (${res.storage === 'cloud' ? 'Chmura' : 'Baza lokalna'})`,
      false
    );

    if (saves.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'save-empty-state';
      empty.textContent =
        this.loadFilter === 'lobby'
          ? 'Brak zapisanych Lobby na tym koncie.'
          : 'Brak zapisanych gier. Zapisz aktywny mecz w menu pauzy (ESC).';
      this.loadSavesList.appendChild(empty);
      return;
    }

    for (const save of saves) {
      const row = document.createElement('div');
      row.className = 'save-item-row';
      row.setAttribute('role', 'listitem');

      const main = document.createElement('div');
      main.className = 'save-item-main';

      const titleRow = document.createElement('div');
      titleRow.className = 'save-item-title-row';

      const titleEl = document.createElement('span');
      titleEl.className = 'save-item-title';
      titleEl.textContent = save.title || 'Zapisany mecz';

      const badge = document.createElement('span');
      badge.className = save.mode === 'lobby' ? 'save-mode-badge is-lobby' : 'save-mode-badge';
      badge.textContent = save.mode === 'lobby' ? `LOBBY ${save.lobbyCode || ''}`.trim() : 'SOLO';

      titleRow.append(titleEl, badge);

      const mapCfg = getMapConfigById(save.mapId || save.payload?.mapId || DEFAULT_MAP_ID);
      const dateStr = save.updatedAt
        ? new Date(save.updatedAt).toLocaleString('pl-PL', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '';
      const metaEl = document.createElement('span');
      metaEl.className = 'save-item-meta';
      metaEl.textContent = `${mapCfg.name} · Czas: ${formatMatchTime(save.elapsedSeconds || 0)} · Kontrola: ${Number(save.controlPct || 0).toFixed(1)}%${dateStr ? ` · ${dateStr}` : ''}`;

      main.append(titleRow, metaEl);

      const actions = document.createElement('div');
      actions.className = 'save-item-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'code-action-btn is-gold-outline';
      loadBtn.textContent = save.mode === 'lobby' ? 'Otwórz Lobby' : 'Wczytaj';
      loadBtn.addEventListener('click', () => {
        this.handleSelectSaveRecord(save);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'code-action-btn';
      delBtn.textContent = 'Usuń';
      delBtn.addEventListener('click', async () => {
        const result = await this.saveManager.deleteSave(session.login, save.id);
        if (!result.ok) {
          this.setLoadStatus(result.error || 'Nie udało się usunąć zapisu.', true);
          return;
        }
        await this.refreshSavesList();
      });

      actions.append(loadBtn, delBtn);
      row.append(main, actions);
      this.loadSavesList.appendChild(row);
    }
  }

  async handleSelectSaveRecord(saveRecord) {
    if (saveRecord.mode === 'lobby' && saveRecord.storage === 'cloud' &&
        this.saveManager.isCloudMode() && getSavedOnlinePlayers(saveRecord)) {
      if (this.openingCloudSave) return;
      this.openingCloudSave = true;
      try {
        await this.cloudRoomLeaving;
        const result = await this.saveManager.openSavedLobby(saveRecord.id);
        if (!result.ok) {
          this.setLoadStatus(result.error, true);
          return;
        }
        this.closeLoadGameModal();
        this.enterLobby({ mode: 'create', code: result.data.code, mapId: saveRecord.mapId, cloudStatus: result.data });
        await this.loadMap(saveRecord.mapId, true);
      } catch {
        this.setLoadStatus('Nie udało się otworzyć zapisanego pokoju online.', true);
      } finally {
        this.openingCloudSave = false;
      }
      return;
    }
    this.closeLoadGameModal();
    if (saveRecord.mode === 'lobby') {
      const lobby = this.lobbyManager.openSavedLobby(saveRecord);
      if (!lobby) return;
      this.selectedMapId = lobby.mapId;
      this.renderLobbyState();
      this.setAppState('lobby');
      await this.loadMap(lobby.mapId, true);
      this.camera.fitToViewport(true);
      this.needsRender = true;
      return;
    }

    await this.loadSavedMatch(saveRecord);
  }

  async loadSavedMatch(saveRecord) {
    if (!saveRecord || !saveRecord.payload) return;
    const payload = saveRecord.payload;
    const targetMapId = saveRecord.mapId || payload.mapId || DEFAULT_MAP_ID;

    this.closeEscapeModal();
    this.cancelSaveVote();
    this.cancelSpeedVote();
    this.hideSpawnError();
    this.resetSimulationState();

    if (!this.isMapLoaded(targetMapId, payload, payload.atlasSource)) {
      await this.loadMap(targetMapId, true, payload, payload.atlasSource);
    }

    const base = this.baseMapData || this.currentMapData;
    if (base && Array.isArray(payload.activeCapitals)) {
      this.currentMapData = {
        ...base,
        capitals: payload.activeCapitals.map((c) => ({ ...c })),
        isRandomizedForMatch: true,
      };
      if (this.hudMapMeta) {
        this.hudMapMeta.textContent = `${base.width} × ${base.height} · ${formatCapitalsCountPl(this.currentMapData.capitals.length)}`;
      }
    }

    if (!this.lobbyManager.getActiveLobby()) {
      this.lobbyManager.openLobby({
        mode: saveRecord.mode === 'lobby' ? 'create' : 'solo',
        mapId: targetMapId,
      });
    }

    const ok = this.simulation.loadFromSnapshot(payload, this.currentMapData);
    if (!ok) {
      this.showSpawnError('Nie udało się odtworzyć stanu meczu z zapisu.', window.innerWidth * 0.5, 110);
      return;
    }

    const activeLobby = this.lobbyManager.getActiveLobby();
    this.lobbyManager.setSeasonsEnabled(this.simulation.seasonsEnabled);
    this.hud.setMultiplayerSpeedVoting(Boolean(activeLobby && activeLobby.mode !== 'solo'));
    this.renderer.clearTerritoryLayer();
    this.renderer.clearRailwaysLayer();
    this.renderer.syncTerritoryImageData(this.simulation);
    this.renderer.syncRailwaysCache(this.simulation);
    this.hud.sync(this.simulation, this.placementMode, true);
    this.setAppState('running');
    this.camera.fitToViewport(true);
    this.needsRender = true;
  }

  async handleImportSaveFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedSaveJson(text);
      if (!parsed.ok) {
        this.setLoadStatus(parsed.error || 'Nieprawidłowy plik .floatwars.', true);
        return;
      }
      await this.handleSelectSaveRecord(parsed.record);
    } catch {
      this.setLoadStatus('Nie udało się odczytać wybranego pliku .floatwars.', true);
    }
  }

  updateCountdownUI() {
    const duration = this.onlineLanding ? ONLINE_LANDING_SECONDS : COUNTDOWN_SECONDS;
    const secs = Math.max(0, Math.ceil(this.countdownRemaining));
    if (this.countdownSecondsEl && secs !== this.lastDisplayedCountdownSec) {
      this.lastDisplayedCountdownSec = secs;
      this.countdownSecondsEl.textContent = `${secs}s`;
    }
    if (this.countdownProgressEl) {
      const ratio = Math.max(0, Math.min(1, this.countdownRemaining / duration));
      this.countdownProgressEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
  }

  updateReadoutPrompt() {
    if (!this.readoutPrimary) return;

    if (this.hoveredCapital && this.state === 'countdown') {
      const landmarkSuffix = this.hoveredCapital.landmark ? ` (${this.hoveredCapital.landmark})` : '';
      this.readoutPrimary.textContent = `${this.hoveredCapital.name}${landmarkSuffix} · Stolica Nacji (zablokowana)`;
      return;
    }

    if (this.state === 'countdown') {
      if (this.playerSpawn) {
        this.readoutPrimary.textContent = `Start: ${Math.round(this.playerSpawn.x)}, ${Math.round(this.playerSpawn.y)} · Kliknij inne miejsce, aby przenieść`;
      } else {
        this.readoutPrimary.textContent = 'Kliknij wolny ląd na mapie, aby ustawić punkt startowy';
      }
      return;
    }

    if (this.state === 'running') {
      if (this.hud.spectating) {
        this.readoutPrimary.textContent = '👁 Obserwujesz mecz';
        return;
      }
      if (this.placementMode === 'airdrop') {
        this.readoutPrimary.textContent = '✈ Wskaż wolny ląd lub wrogie terytorium do desantu.';
        return;
      }
      if (this.placementMode === 'missile') {
        this.readoutPrimary.textContent = 'Wybierz cel rakiety i naciśnij „Wystrzel”';
      } else if (this.placementMode !== 'none') {
        const names = {
          city: 'Miasto',
          fort: 'Fort',
          factory: 'Fabrykę',
          farm: 'Gospodarstwo',
          port: 'Port (na wybrzeżu)',
          mine: 'Minę',
          militaryBase: 'Bazę wojskową',
          airbase: 'Lotnisko',
          radar: 'Radar',
          silo: 'Silos rakietowy',
          sam: 'Baza Antyrakietowa',
          capital: 'Stolicę',
        };
        this.readoutPrimary.textContent = `Budowa (${names[this.placementMode]}): kliknij swój teren`;
      } else if (this.simulation.paused) {
        this.readoutPrimary.textContent = 'Pauza (P wznawia)';
      } else {
        this.readoutPrimary.textContent = 'LPM: Atak · PPM: Rozkazy i Dyplomacja';
      }
    }
  }

  showSpawnError(message, screenX, screenY) {
    if (!this.spawnErrorToast || !message) return;
    const clampedX = Math.max(130, Math.min(window.innerWidth - 130, screenX));
    const clampedY = Math.max(54, Math.min(window.innerHeight - 24, screenY - 14));
    this.spawnErrorToast.textContent = message;
    this.spawnErrorToast.style.left = `${Math.round(clampedX)}px`;
    this.spawnErrorToast.style.top = `${Math.round(clampedY)}px`;
    this.spawnErrorToast.hidden = false;
    this.spawnErrorTimer = 1.65;
  }

  hideSpawnError() {
    this.spawnErrorTimer = 0;
    if (this.spawnErrorToast) {
      this.spawnErrorToast.hidden = true;
    }
  }

  handleSpawnSelectionClick(screenX, screenY) {
    if (this.state !== 'countdown' || !this.currentMapData) return;

    const worldPos = this.camera.screenToWorld(screenX, screenY);
    if (this.onlineLanding) {
      const point = { x: Math.floor(worldPos.x), y: Math.floor(worldPos.y) };
      const picks = this.online?.landing?.picks ?? {};
      const others = Object.entries(picks).flatMap(([id, pick]) => id === this.online.player.id ? [] : [pick]);
      const message = validateOnlineLanding(this.currentMapData, point, others);
      if (message) this.showSpawnError(message, screenX, screenY);
      else this.online?.pickLanding(point);
      return;
    }
    const result = validateSpawnPoint(worldPos.x, worldPos.y, this.currentMapData);

    if (!result.valid) {
      this.showSpawnError(result.message, screenX, screenY);
      if (result.blockingCapital) {
        this.flashedCapitalId = result.blockingCapital.id;
        this.flashedCapitalTimer = 0.85;
        this.needsRender = true;
      }
      return;
    }

    this.hideSpawnError();
    this.flashedCapitalId = null;
    this.flashedCapitalTimer = 0;
    const minDim = Math.min(this.currentMapData.width, this.currentMapData.height);
    const previewRadius = Math.max(6, Math.min(8, Math.round(minDim * 0.011)));
    this.playerSpawn = {
      x: Math.round(worldPos.x),
      y: Math.round(worldPos.y),
      radius: previewRadius,
      color: this.lobbyManager.profile.color,
      nick: this.lobbyManager.profile.nick,
    };
    document.body.dataset.spawnPlaced = 'true';
    this.updateReadoutPrompt();
    this.needsRender = true;
  }

  findOwnRegularCityAtScreen(screenX, screenY) {
    if (this.renderer.getMapDetailLevel(this.camera) < 2) {
      const marker = this.renderer.getTacticalStructureAt(screenX, screenY, this.simulation, this.camera);
      return marker?.kind === 'city' && marker.owner?.id === PLAYER_ID ? marker.site : null;
    }
    const player = this.simulation.getPlayerFaction();
    if (!player || !player.cities || player.cities.length === 0) return null;
    const unit = this.renderer.getCapitalPixelUnit(this.camera);
    const hitR = Math.max(15, unit * 8);
    const hitRSq = hitR * hitR;
    let best = null;
    let bestDistSq = hitRSq;

    for (let i = 0; i < player.cities.length; i += 1) {
      const city = player.cities[i];
      if (city.isGrandCity) continue;
      const pos = this.camera.worldToScreen(city.x, city.y);
      const dx = screenX - pos.x;
      const dy = screenY - (pos.y - unit * 3);
      const dSq = dx * dx + dy * dy;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = city;
      }
    }
    return best;
  }

  findHoverEntityContext(screenX, screenY) {
    if (!this.simulation.active || !this.currentMapData) return null;
    const unit = this.renderer.getCapitalPixelUnit(this.camera);
    const hitR = Math.max(14, unit * 7.5);
    const hitRSq = hitR * hitR;

    // 1. Sprawdź Forty (dla licznika powstrzymanych wrogów)
    for (const faction of this.simulation.factions.values()) {
      if (!faction.forts || faction.forts.length === 0) continue;
      for (let i = 0; i < faction.forts.length; i += 1) {
        const fort = faction.forts[i];
        const pos = this.camera.worldToScreen(fort.x, fort.y);
        const dx = screenX - pos.x;
        const dy = screenY - (pos.y - unit * 3);
        if (dx * dx + dy * dy <= hitRSq) {
          return { kind: 'fort', fort, owner: faction };
        }
      }
    }

    // 2. Sprawdź Miasta (zwykłe i ulepszone Duże Miasta)
    for (const faction of this.simulation.factions.values()) {
      if (!faction.cities || faction.cities.length === 0) continue;
      for (let i = 0; i < faction.cities.length; i += 1) {
        const city = faction.cities[i];
        const pos = this.camera.worldToScreen(city.x, city.y);
        const dx = screenX - pos.x;
        const dy = screenY - (pos.y - unit * 3);
        if (dx * dx + dy * dy <= hitRSq) {
          return { kind: 'city', city, owner: faction };
        }
      }
    }

    // 3. Sprawdź historyczne Duże Miasta / Garnizony
    if (this.hoveredCapital) {
      const owner = this.simulation.getFactionAt(this.hoveredCapital.x, this.hoveredCapital.y);
      return { kind: 'historicalCity', cap: this.hoveredCapital, owner };
    }

    return null;
  }

  tryDisarmMineAtScreen(screenX, screenY) {
    const sim = this.simulation;
    if (sim.mines.size === 0) return false;
    try {
      let closest = null;
      let distanceSq = 6 ** 2;
      for (const [idx, ownerId] of sim.mines) {
        if (ownerId === PLAYER_ID) continue;
        const x = idx % sim.width + 0.5;
        const y = Math.floor(idx / sim.width) + 0.5;
        const pos = this.camera.worldToScreen(x, y);
        const hitSq = (screenX - pos.x) ** 2 + (screenY - pos.y) ** 2;
        if (hitSq > distanceSq || !sim.isEnemyMineRevealed(PLAYER_ID, idx)) continue;
        closest = idx;
        distanceSq = hitSq;
      }
      if (closest === null) return false;
      const result = this.runPlayerCommand('build', 'disarm', [closest],
          () => sim.disarmMine(PLAYER_ID, closest));
      if (result.ok) {
        this.hideSpawnError();
        this.hud.sync(sim, this.placementMode, true);
        this.needsRender = true;
      } else {
        this.showSpawnError(result.message, screenX, screenY);
      }
      return true;
    } catch (error) {
      console.error('Nie udało się obsłużyć rozbrajania miny.', error);
      return true;
    }
  }

  findOwnFarmAtScreen(screenX, screenY) {
    if (this.renderer.getMapDetailLevel(this.camera) < 2) {
      const marker = this.renderer.getTacticalStructureAt(screenX, screenY, this.simulation, this.camera);
      return marker?.kind === 'farm' && marker.owner?.id === PLAYER_ID ? marker.site : null;
    }
    const player = this.simulation.getPlayerFaction();
    if (!player?.farms.length) return null;
    const unit = this.renderer.getCapitalPixelUnit(this.camera);
    let best = null;
    let distanceSq = Math.max(12, unit * 7) ** 2;
    for (const farm of player.farms) {
      if (this.simulation.getFactionAt(farm.x, farm.y)?.id !== player.id) continue;
      const pos = this.camera.worldToScreen(farm.x, farm.y);
      const hitSq = (screenX - pos.x) ** 2 + (screenY - pos.y + unit * 3) ** 2;
      if (hitSq > distanceSq) continue;
      best = farm;
      distanceSq = hitSq;
    }
    return best;
  }

  openSiloAtScreen(screenX, screenY) {
    const sim = this.simulation;
    const player = sim.getPlayerFaction();
    let silo = null;
    if (this.renderer.getMapDetailLevel(this.camera) < 2) {
      const marker = this.renderer.getTacticalStructureAt(screenX, screenY, sim, this.camera);
      if (marker?.kind !== 'silo' || marker.owner?.id !== PLAYER_ID) return false;
      const rect = this.canvas.getBoundingClientRect();
      this.hud.openMissileOrders(marker.site.id, rect.left + screenX, rect.top + screenY, sim);
      return true;
    }
    let distanceSq = Math.max(12, this.renderer.getCapitalPixelUnit(this.camera) * 7) ** 2;
    for (const site of player?.silos ?? []) {
      if (sim.getFactionAt(site.x, site.y)?.id !== PLAYER_ID) continue;
      const pos = this.camera.worldToScreen(site.x, site.y);
      const hitSq = (pos.x - screenX) ** 2 + (pos.y - screenY) ** 2;
      if (hitSq > distanceSq) continue;
      silo = site;
      distanceSq = hitSq;
    }
    if (!silo) return false;
    const rect = this.canvas.getBoundingClientRect();
    this.hud.openMissileOrders(silo.id, rect.left + screenX, rect.top + screenY, sim);
    return true;
  }

  openSiteAtScreen(screenX, screenY) {
    try {
      const sim = this.simulation;
      const detail = this.renderer.getMapDetailLevel(this.camera);
      const marker = this.renderer.getTacticalStructureAt(screenX, screenY, sim, this.camera);
      let site = detail === 2 ? this.renderer.findResourceAtScreen(sim, this.camera, screenX, screenY)
        : Object.hasOwn(RES_INCOME, marker?.kind) ? marker.site : null;
      let isCapital = false;
      if (!site) {
        let bestDistance = 18 * 18;
        for (const faction of sim.factions.values()) {
          for (const capital of faction.grandCities) {
            if (!sim.getIntegrationSeconds(capital)) continue;
            const pos = this.camera.worldToScreen(capital.x, capital.y);
            const distance = (pos.x - screenX) ** 2 + (pos.y - 7 - screenY) ** 2;
            if (distance < bestDistance) {
              site = capital;
              isCapital = true;
              bestDistance = distance;
            }
          }
        }
      }
      if (!site) return false;
      const x = Math.floor(site.x) + 0.5;
      const y = Math.floor(site.y) + 0.5;
      this.hud.openSiteCard(site, sim, () => {
        const result = this.runPlayerCommand('attack', 'launch', [x, y, sim.sendPercent],
          () => sim.launchExpansionAttack(x, y));
        if (result.ok) {
          this.hideSpawnError();
          this.needsRender = true;
        }
        return result;
      }, isCapital);
      return true;
    } catch (error) {
      console.error('Nie udało się otworzyć karty obiektu.', error);
      return false;
    }
  }

  handleRunningMapClick(screenX, screenY) {
    if (this.state !== 'running' || !this.simulation.active || this.simulation.matchResult !== 'none') {
      return;
    }

    // Jeśli otwarty jest panel Dyplomacji lub Ulepszania Miasta, kliknięcie na mapie go zamyka
    if (this.hud.isDiplomacyOpen()) {
      const targetMenu = this.hud.missileTarget !== null;
      this.hud.closeDiplomacy();
      if (!targetMenu) return;
    }
    if (this.hud.isCityUpgradeOpen()) {
      this.hud.closeCityUpgradePopover();
      return;
    }

    const worldPos = this.camera.screenToWorld(screenX, screenY);

    if (this.placementMode === 'airdrop') {
      const sim = this.simulation;
      const { x, y } = worldPos;
      const result = this.runPlayerCommand('attack', 'airdrop', [x, y, sim.sendPercent],
        () => sim.launchAirAssault(PLAYER_ID, x, y, 'drop', sim.sendPercent));
      if (result.ok) this.setPlacementMode('none');
      else this.showSpawnError(result.message, screenX, screenY);
      return;
    }

    if (this.placementMode === 'missile') {
      const order = this.pendingMissileStrike;
      if (!order) {
        this.setPlacementMode('none');
        return;
      }
      const city = this.findForeignCityAtScreen(screenX, screenY);
      const x = Math.floor(city?.x ?? worldPos.x);
      const y = Math.floor(city?.y ?? worldPos.y);
      const target = this.simulation.getFactionAt(x, y);
      if (!target || target.id === PLAYER_ID ||
          this.simulation.diplomacy.isAllied(PLAYER_ID, target.id, this.simulation.elapsedSeconds)) {
        this.showSpawnError('Wskaż wrogie terytorium', screenX, screenY);
        return;
      }
      order.target = { x, y };
      this.hideSpawnError();
      this.hud.syncMissileAim(order);
      this.needsRender = true;
      return;
    }

    if (this.placementMode !== 'none') {
      try {
        const result = this.runPlayerCommand('build', 'place', [this.placementMode, worldPos.x, worldPos.y],
          () => this.simulation.buildStructureForFaction(
            PLAYER_ID, this.placementMode, worldPos.x, worldPos.y, { snap: true }
          ));
        if (!result.ok) {
          this.showSpawnError(result.message, screenX, screenY);
          return;
        }
        if (!result.queued) this.soundManager.play('build');
        this.hideSpawnError();
        this.setPlacementMode('none');
      } catch (error) {
        console.error('Nie udało się wykonać budowy.', error);
        this.showSpawnError('Nie udało się wykonać budowy', screenX, screenY);
      }
      return;
    }

    const foreignCity = this.findForeignCityAtScreen(screenX, screenY);
    const attackPoint = foreignCity ? { x: foreignCity.x + 0.5, y: foreignCity.y + 0.5 } : worldPos;
    const repeatingOrder = this.simulation.getAttackAtOrderPoint(PLAYER_ID, Math.floor(attackPoint.x), Math.floor(attackPoint.y));
    if (!foreignCity && !repeatingOrder && this.openSiteAtScreen(screenX, screenY)) return;
    if (this.hud.siteCard) {
      this.hud.closeSiteCard();
      if (!repeatingOrder && !foreignCity) return;
    }
    if (!foreignCity && !repeatingOrder && this.tryDisarmMineAtScreen(screenX, screenY)) return;

    // Kliknięcie na własne zwykłe Miasto otwiera panel ulepszenia do Dużego Miasta
    const clickedCity = !foreignCity && !repeatingOrder && this.findOwnRegularCityAtScreen(screenX, screenY);
    if (clickedCity) {
      const rect = this.canvas.getBoundingClientRect();
      this.hud.openCityUpgradePopover(
        clickedCity,
        rect.left + screenX,
        rect.top + screenY,
        this.simulation
      );
      return;
    }

    const clickedFarm = !foreignCity && !repeatingOrder && this.findOwnFarmAtScreen(screenX, screenY);
    if (clickedFarm) {
      try {
        const rect = this.canvas.getBoundingClientRect();
        this.hud.openBuildingUpgradePopover(clickedFarm, rect.left + screenX, rect.top + screenY, this.simulation);
      } catch (error) {
        console.error('Nie udało się otworzyć rozbudowy Gospodarstwa.', error);
      }
      return;
    }

    // Domyślnie: atak / ekspansja / Reinforce / Kontratak
    const res = this.runPlayerCommand('attack', 'launch', [attackPoint.x, attackPoint.y, this.simulation.sendPercent],
          () => this.simulation.launchExpansionAttack(attackPoint.x, attackPoint.y));
    if (!res.ok) {
      if (res.message) {
        this.showSpawnError(res.message, screenX, screenY);
      }
      return;
    }

    this.hideSpawnError();
    this.renderer.syncTerritoryImageData(this.simulation);
    this.hud.sync(this.simulation, this.placementMode, true);
    this.needsRender = true;
  }

  confirmMissileStrike() {
    try {
      const order = this.pendingMissileStrike;
      if (this.state !== 'running' || this.placementMode !== 'missile' || !order?.target || this.hud.spectating) return;
      const { x, y } = order.target;
      const result = this.runPlayerCommand('missile', 'launch', [order.siloId, order.type, x, y],
        () => this.simulation.launchMissile(PLAYER_ID, order.siloId, order.type, x, y));
      if (result.ok) {
        this.hideSpawnError();
        this.setPlacementMode('none');
      } else {
        const point = this.camera.worldToScreen(x, y);
        this.showSpawnError(result.message, point.x, point.y);
      }
    } catch (error) {
      console.error('Nie udało się potwierdzić wystrzelenia rakiety.', error);
    }
  }

  findForeignCityAtScreen(screenX, screenY) {
    if (this.renderer.getMapDetailLevel(this.camera) < 2) {
      const marker = this.renderer.getTacticalStructureAt(screenX, screenY, this.simulation, this.camera);
      if (marker?.owner?.id > 0 && marker.owner.id !== PLAYER_ID && ['city', 'grandCity', 'capital'].includes(marker.kind)) {
        const { x, y, landmarkName, name } = marker.site;
        return { x, y, faction: marker.owner, name: landmarkName ?? name };
      }
      return null;
    }
    const unit = this.renderer.getCapitalPixelUnit(this.camera);
    const detail = this.renderer.getMapDetailLevel(this.camera);
    let distance = (detail === 0 ? 5 : Math.max(9, Math.min(18, unit * 6))) ** 2;
    let closest = null;
    const check = (site, faction, modelHeight) => {
      if (!site || this.simulation.getFactionAt(site.x, site.y)?.id !== faction.id) return;
      const point = this.camera.worldToScreen(site.x, site.y);
      const dy = screenY - point.y;
      const roof = -unit * modelHeight;
      const verticalDistance = dy < roof ? roof - dy : Math.max(0, dy);
      const hit = (screenX - point.x) ** 2 + verticalDistance ** 2;
      if (hit > distance) return;
      distance = hit;
      closest = { x: Math.floor(site.x), y: Math.floor(site.y), faction, name: site.landmarkName ?? site.name };
    };
    for (const faction of this.simulation.factions.values()) {
      if (faction.id === PLAYER_ID || !faction.tileCount) continue;
      check(faction.capital, faction, 4);
      check(faction.historicalCap, faction, 4);
      for (const site of faction.grandCities) check(site, faction, 4);
      if (detail > 0) for (const site of faction.cities) check(site, faction, 3);
    }
    return closest;
  }

  handleRunningRightClick(clientX, clientY, preferDiplomacy = false) {
    if (this.state !== 'running' || !this.simulation.active || this.simulation.matchResult !== 'none') {
      return;
    }
    if (this.placementMode !== 'none') {
      this.setPlacementMode('none');
      return;
    }

    const local = this.getCanvasLocalCoords(clientX, clientY);
    const marker = this.renderer.getTacticalStructureAt(local.x, local.y, this.simulation, this.camera);
    const worldPos = marker?.site ?? this.camera.screenToWorld(local.x, local.y);
    const city = this.findForeignCityAtScreen(local.x, local.y);
    const faction = city?.faction ?? this.simulation.getFactionAt(worldPos.x, worldPos.y);

    if (faction?.id === PLAYER_ID) {
      if (this.openSiloAtScreen(local.x, local.y)) return;
      const port = faction.ports.find(({ x, y }) => Math.hypot(x - worldPos.x, y - worldPos.y) <= 3);
      this.hud.openAirPatrol(worldPos, clientX, clientY, this.simulation, port?.id);
    } else if (faction && !this.simulation.diplomacy.isAllied(PLAYER_ID, faction.id, this.simulation.elapsedSeconds)) {
      const x = city?.x ?? Math.floor(worldPos.x);
      const y = city?.y ?? Math.floor(worldPos.y);
      const target = { x, y, id: faction.id, name: city?.name ?? faction.name };
      if (preferDiplomacy && this.simulation.canUseDiplomacyWith(faction.id)) {
        this.hud.openDiplomacy(faction.id, clientX, clientY, this.simulation, target);
      } else {
        this.hud.openTargetOrders(target, clientX, clientY, this.simulation);
      }
    } else if (this.simulation.canUseDiplomacyWith(faction?.id)) {
      this.hud.openDiplomacy(faction.id, clientX, clientY, this.simulation);
    } else if (this.simulation.naval.isDefenseShipStation(
      this.simulation, PLAYER_ID, Math.floor(worldPos.x), Math.floor(worldPos.y)
    )) {
      this.hud.openDefenseShipDeployment(worldPos, clientX, clientY, this.simulation);
    } else {
      this.hud.closeDiplomacy();
    }
  }

  applyAmbientCameraPose(immediate = false) {
    if (!this.currentMapData) return;
    const fitZoom = this.camera.getFitZoom();
    const ambientZoom = Math.min(this.camera.maxZoom, fitZoom * 1.18);
    const maxOffset = Math.max(0, this.currentMapData.width * 0.14);
    const offsetX = this.reducedMotion ? 0 : Math.sin(this.ambientDriftPhase) * maxOffset;
    const offsetY = this.reducedMotion
      ? 0
      : Math.cos(this.ambientDriftPhase * 0.65) * this.currentMapData.height * 0.04;

    this.camera.targetZoom = ambientZoom;
    this.camera.targetX = this.currentMapData.width * 0.5 + offsetX;
    this.camera.targetY = this.currentMapData.height * 0.5 + offsetY;
    this.camera.clampTargets();

    if (immediate) {
      this.camera.zoom = this.camera.targetZoom;
      this.camera.x = this.camera.targetX;
      this.camera.y = this.camera.targetY;
    }
  }

  setLoading(visible, message = 'Generowanie siatki pikseli...') {
    if (!this.loadingToast || !this.loadingText) return;
    this.loadingText.textContent = message;
    this.loadingToast.hidden = !visible;
  }

  getMapRenderConfig(mapId, snapshot) {
    const config = getMapConfigById(mapId);
    if (config.id === 'world-large' && snapshot?.width === LEGACY_LARGE_WORLD_SIZE.width &&
        snapshot.height === LEGACY_LARGE_WORLD_SIZE.height) {
      return { ...config, ...LEGACY_LARGE_WORLD_SIZE, maxCapitalTier: 2, mapScale: 1 };
    }
    if (snapshot?.width === config.legacySize?.width && snapshot?.height === config.legacySize?.height) {
      return { ...config, ...config.legacySize, mapScale: 1, maxCapitalTier: config.id === 'world-small' ? 1 : config.maxCapitalTier };
    }
    return config;
  }

  isMapLoaded(mapId, snapshot, atlasSource) {
    const config = this.getMapRenderConfig(mapId, snapshot);
    return this.baseMapData?.config.id === config.id && this.baseMapData.width === config.width &&
      this.baseMapData.height === config.height && (!atlasSource || this.baseMapData.atlasSource === atlasSource);
  }

  async loadMap(mapId, immediateCamera = true, snapshot, atlasSource) {
    const config = this.getMapRenderConfig(mapId, snapshot);
    this.selectedMapId = config.id;
    document.body.dataset.map = config.id;
    this.updateLobbyMapSelection();

    const seq = ++this.loadSequence;
    this.setLoading(true, `Ładowanie mapy: ${config.name}...`);

    try {
      const built = await this.engine.buildMap(config, atlasSource);
      if (seq !== this.loadSequence) return;

      this.baseMapData = built;
      const previewCapitals = generateRandomGarrisonCapitals(built, {}, createMulberry32(config.noiseSeed));
      this.previewMapData = { ...built, capitals: previewCapitals };
      this.currentMapData = this.previewMapData;
      if (built.atlasSource === 'offline' && !this.offlineMapCards) {
        this.offlineMapCards = true;
        this.buildLobbyMapGrid();
        this.updateLobbyMapSelection();
      }
      this.hoveredCapital = null;
      this.playerSpawn = null;
      this.hasUserMovedCamera = false;
      this.camera.setMapSize(built.width, built.height);
      this.camera.fitToViewport(immediateCamera);
      this.needsRender = true;

      if (this.hudMapName) {
        this.hudMapName.textContent = config.name;
      }
      if (this.hudMapMeta) {
        this.hudMapMeta.textContent = `${built.width} × ${built.height} · ${getCapitalRange(config, built.atlasSource).join('–')} stolic`;
      }
      document.body.dataset.capitals = String(previewCapitals.length);
      document.body.dataset.atlas = built.atlasSource;
      document.body.dataset.spawnPlaced = 'false';
      this.updateReadoutPrompt();
    } finally {
      if (seq === this.loadSequence) {
        this.setLoading(false);
      }
    }
  }

  syncCanvasSize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width || window.innerWidth);
    const height = Math.max(1, rect.height || window.innerHeight);
    this.renderer.resize(width, height, window.devicePixelRatio || 1);
    this.camera.setViewport(width, height);
    if (this.currentMapData) {
      if (this.isAmbientDriftActive()) {
        this.applyAmbientCameraPose(true);
      } else if (!this.hasUserMovedCamera) {
        this.camera.fitToViewport(true);
      }
    }
    this.needsRender = true;
  }

  getCanvasLocalCoords(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  bindEvents() {
    let resizeTimer;
    const scheduleResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        try {
          this.syncCanvasSize();
        } catch (error) {
          console.error('Nie udało się dopasować mapy do rozmiaru widoku.', error);
        }
        this.hud.ensureDockVisible();
      }, RESIZE_DEBOUNCE_MS);
    };
    const resizeObserver = new ResizeObserver(scheduleResize);
    resizeObserver.observe(this.canvas);
    (window.visualViewport ?? window).addEventListener('resize', scheduleResize);

    // Profil gracza
    const updateGuestNickname = (nick) => {
      try {
        if (this.accountManager.isLoggedIn()) return;
        const valid = normalizeNickname(nick);
        if (!valid) {
          this.playerNickInput.setCustomValidity(NICKNAME_RULE);
          this.playerNickInput.reportValidity();
          this.playerNickInput.setCustomValidity('');
        } else {
          this.guestNick = this.lobbyManager.setNickname(valid);
        }
        this.playerNickInput.value = this.guestNick;
        this.renderProfileBadge();
        this.applyVisualProfileFlags(this.onlineMatch ? this.online : null);
        if (this.state === 'lobby') this.renderLobbyState();
        if (valid) void this.syncOwnLobbyProfile();
      } catch (error) { console.warn('Nie udało się zapisać nicku gościa.', error); }
    };
    this.playerNickInput?.addEventListener('change', () => updateGuestNickname(this.playerNickInput.value.trim()));
    document.getElementById('profile-reroll-nick')?.addEventListener('click', () => updateGuestNickname(this.rollGuestNickname()));
    document.getElementById('profile-guest-mode')?.addEventListener('click', () => this.setProfileMode('guest'));
    document.getElementById('profile-account-mode')?.addEventListener('click', () => this.setProfileMode('account'));

    this.logoutBtn?.addEventListener('click', () => {
      try {
        this.accountManager.logout();
        this.setProfileMode('guest');
        this.applyProfileSession();
        this.renderAccountState();
      } catch (error) { console.warn('Nie udało się wylogować.', error); }
    });
    this.openLoadGameBtn?.addEventListener('click', () => {
      this.openLoadGameModal('all');
    });

    this.authTabLoginBtn?.addEventListener('click', () => {
      this.setAuthTab('login');
    });

    this.authTabRegisterBtn?.addEventListener('click', () => {
      this.setAuthTab('register');
    });

    this.authForm?.addEventListener('submit', (e) => {
      this.handleAuthSubmit(e);
    });

    this.loadCloseBtn?.addEventListener('click', () => {
      this.closeLoadGameModal();
    });

    this.loadGameModal?.addEventListener('pointerdown', (e) => {
      if (e.target === this.loadGameModal) this.closeLoadGameModal();
    });

    this.loadFilterAllBtn?.addEventListener('click', () => {
      this.loadFilter = 'all';
      this.syncLoadFilterButtons();
      this.refreshSavesList();
    });

    this.loadFilterSoloBtn?.addEventListener('click', () => {
      this.loadFilter = 'solo';
      this.syncLoadFilterButtons();
      this.refreshSavesList();
    });

    this.loadFilterLobbyBtn?.addEventListener('click', () => {
      this.loadFilter = 'lobby';
      this.syncLoadFilterButtons();
      this.refreshSavesList();
    });

    this.importSaveBtn?.addEventListener('click', () => {
      this.importSaveFileInput?.click();
    });

    this.importSaveFileInput?.addEventListener('change', () => {
      const file = this.importSaveFileInput?.files?.[0];
      if (file) {
        this.handleImportSaveFile(file);
      }
      if (this.importSaveFileInput) this.importSaveFileInput.value = '';
    });

    // Menu Główne
    this.modeSoloBtn?.addEventListener('click', () => {
      this.enterLobby({ mode: 'solo' });
    });

    this.modeCreateBtn?.addEventListener('click', () => {
      this.enterLobby({ mode: 'create', visibility: 'private' });
    });

    this.modePublicBtn?.addEventListener('click', () => {
      this.startPublicMatchmaking();
    });

    this.joinCodeInput?.addEventListener('input', () => {
      if (!this.joinCodeInput) return;
      const sanitized = sanitizeRoomCode(this.joinCodeInput.value);
      if (this.joinCodeInput.value !== sanitized) {
        this.joinCodeInput.value = sanitized;
      }
      if (this.joinCodeError) {
        this.joinCodeError.hidden = true;
      }
    });

    this.joinCodeForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isCloudConfigured() || !this.joinCodeInput) return;
      const code = sanitizeRoomCode(this.joinCodeInput.value);
      this.joinCodeInput.value = code;

      if (!isValidRoomCode(code)) {
        if (this.joinCodeError) {
          this.joinCodeError.textContent = 'Kod pokoju musi mieć dokładnie 8 wielkich liter (A–Z).';
          this.joinCodeError.hidden = false;
        }
        this.joinCodeInput.focus();
        return;
      }

      if (this.joinCodeError) {
        this.joinCodeError.hidden = true;
      }
      const submit = this.joinCodeForm.querySelector('button[type="submit"]');
      try {
        if (submit) submit.disabled = true;
        await this.joinOnlineLobbyByCode(code);
      } catch (error) {
        if (this.joinCodeError) {
          this.joinCodeError.textContent = error.message || 'Nie udało się dołączyć do pokoju.';
          this.joinCodeError.hidden = false;
        }
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    this.cancelSearchBtn?.addEventListener('click', () => {
      this.returnToMainMenu();
    });

    // Sterowanie w Lobby
    this.visPrivateBtn?.addEventListener('click', () => {
      this.lobbyManager.setVisibility('private');
      this.renderLobbyState();
    });

    this.visPublicBtn?.addEventListener('click', () => {
      this.lobbyManager.setVisibility('public');
      this.renderLobbyState();
    });

    this.copyLobbyLinkBtn?.addEventListener('click', () => this.copyLobbyLink());

    this.copyCodeBtn?.addEventListener('click', () => {
      this.copyRoomCodeToClipboard();
    });

    this.rerollCodeBtn?.addEventListener('click', () => {
      const lobby = this.lobbyManager.getActiveLobby();
      const oldCode = lobby?.code;
      this.lobbyManager.rerollRoomCode();
      if (lobby?.code !== oldCode) {
        this.leaveCloudSaveLobby();
        this.pollCloudSaveLobby();
      }
      this.renderLobbyState();
    });

    this.maxPlayersSlider?.addEventListener('input', () => {
      this.lobbyManager.setMaxPlayers(this.maxPlayersSlider?.value || 2);
      this.renderLobbyState();
    });

    this.botCountSlider?.addEventListener('input', () => {
      const next = this.lobbyManager.setBotCount(this.botCountSlider?.value || 0);
      if (this.botCountValue) {
        this.botCountValue.textContent = String(next);
      }
    });

    this.nationCountSlider?.addEventListener('input', () => {
      this.lobbyManager.setNationCount(this.nationCountSlider?.value || 0);
      this.renderLobbyState();
    });

    this.disableNationsToggle?.addEventListener('change', () => {
      const enabled = !this.disableNationsToggle?.checked;
      this.lobbyManager.setNationsEnabled(enabled);
      this.renderLobbyState();
    });

    this.seasonsToggle?.addEventListener('change', () => {
      try {
        this.lobbyManager.setSeasonsEnabled(this.seasonsToggle.checked);
        this.renderLobbyState();
      } catch (error) {
        console.error('Nie udało się zmienić ustawienia pór roku.', error);
      }
    });

    for (const btn of this.difficultyButtons) {
      btn.addEventListener('click', () => {
        const diffId = btn.getAttribute('data-diff') || 'balanced';
        this.lobbyManager.setDifficulty(diffId);
        this.renderLobbyState();
      });
    }

    for (const btn of this.speedButtons) {
      btn.addEventListener('click', () => {
        const spdId = btn.getAttribute('data-speed') || 'normal';
        this.lobbyManager.setGameSpeed(spdId);
        this.renderLobbyState();
      });
    }

    this.saveModeVoteBtn?.addEventListener('click', () => {
      this.lobbyManager.setSaveMode('vote');
      this.renderLobbyState();
    });

    this.saveModeHostBtn?.addEventListener('click', () => {
      this.lobbyManager.setSaveMode('host');
      this.renderLobbyState();
    });

    this.lobbyLoadSavedBtn?.addEventListener('click', () => {
      this.openLoadGameModal('lobby');
    });

    this.clearSavedLobbyBtn?.addEventListener('click', () => {
      this.enterLobby({ mode: 'create', visibility: 'private', mapId: this.selectedMapId });
    });

    this.lobbyBackBtn?.addEventListener('click', () => {
      this.returnToMainMenu();
    });

    this.lobbyReadyBtn?.addEventListener('click', () => this.toggleLobbyReady());
    this.lobbyStartBtn?.addEventListener('click', () => {
      const lobby = this.lobbyManager.getActiveLobby();
      if (lobby?.cloudSavedLobby) {
        this.startOnlineRoom(lobby);
      } else if (lobby && lobby.isSavedLobby && lobby.savedMatchRecord) {
        this.loadSavedMatch(lobby.savedMatchRecord);
      } else if (lobby && lobby.mode !== 'solo' && isCloudConfigured()) {
        this.startOnlineRoom(lobby);
      } else {
        this.startCountdownPhase();
      }
    });

    // Głosowanie za zapisem meczu w Lobby
    this.saveVoteYesBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleSaveVoteDecision(true);
    });

    this.saveVoteNoBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleSaveVoteDecision(false);
    });

    // Głosowanie większościowe (>50%) za zmianą prędkości gry w Lobby
    this.speedVoteYesBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleSpeedVoteDecision(true);
    });

    this.speedVoteNoBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleSpeedVoteDecision(false);
    });

    for (const btn of this.escSpeedButtons) {
      btn.addEventListener('click', () => {
        const spdId = btn.getAttribute('data-speed') || 'normal';
        this.proposeSpeedVote(spdId);
      });
    }

    // HUD: przycisk Menu / Lobby oraz modal ESC
    this.hudMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openEscapeModal();
    });

    this.escResumeBtn?.addEventListener('click', () => {
      this.closeEscapeModal();
    });

    this.escSaveAccountBtn?.addEventListener('click', () => {
      this.handlePauseSaveClick();
    });

    this.escExportFileBtn?.addEventListener('click', () => {
      this.handleExportSaveFile();
    });

    this.escLobbyBtn?.addEventListener('click', () => {
      this.returnToLobbyFromGame();
    });

    this.escMenuBtn?.addEventListener('click', () => {
      this.returnToMainMenu();
    });

    this.escapeModal?.addEventListener('pointerdown', (e) => {
      if (e.target === this.escapeModal) {
        this.closeEscapeModal();
      }
    });

    this.onlineVoteDialog?.addEventListener('cancel', (event) => event.preventDefault());
    this.onlineVoteYes?.addEventListener('click', () => this.castOnlineVote(true));
    this.onlineVoteNo?.addEventListener('click', () => this.castOnlineVote(false));

    this.skipCountdownBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      try {
        if (this.canSkipCountdown()) this.enterRunningState(true);
      } catch (error) { reportGameError(error); }
    });

    // Przyciski kamery (+ / - / Reset)
    this.zoomInBtn?.addEventListener('click', (e) => {
      if (!this.isMapInteractive()) return;
      this.hasUserMovedCamera = true;
      this.camera.zoomAtScreenPoint(this.camera.viewWidth * 0.5, this.camera.viewHeight * 0.5, 1.35);
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.zoomOutBtn?.addEventListener('click', (e) => {
      if (!this.isMapInteractive()) return;
      this.hasUserMovedCamera = true;
      this.camera.zoomAtScreenPoint(this.camera.viewWidth * 0.5, this.camera.viewHeight * 0.5, 1 / 1.35);
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.resetCameraBtn?.addEventListener('click', (e) => {
      if (!this.isMapInteractive()) return;
      this.hasUserMovedCamera = false;
      this.camera.fitToViewport(false);
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    // Klikalna Minimapa (zwijanie + klik / przeciąganie kamery)
    this.minimapToggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMinimapCollapsed(!this.minimapCollapsed);
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });
    this.minimapViewport.addEventListener('change', ({ matches }) => {
      if (this.minimapWrap && !this.minimapWrap.hidden) this.setMinimapCollapsed(matches);
    });

    this.minimapCanvas?.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.minimapPointerId !== null || !this.isMapInteractive()) return;
      try {
        e.stopPropagation();
        this.minimapCanvas.setPointerCapture(e.pointerId);
        this.minimapPointerId = e.pointerId;
        this.panCameraFromMinimapEvent(e.clientX, e.clientY);
      } catch (error) {
        this.minimapPointerId = null;
        console.error('Nie udało się przesunąć kamery z minimapy.', error);
      }
    });

    this.minimapCanvas?.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.minimapPointerId) return;
      e.stopPropagation();
      this.panCameraFromMinimapEvent(e.clientX, e.clientY);
    });

    const stopMinimapDrag = (e) => {
      if (e.pointerId !== this.minimapPointerId) return;
      e.stopPropagation();
      this.minimapPointerId = null;
    };
    this.minimapCanvas?.addEventListener('pointerup', stopMinimapDrag);
    this.minimapCanvas?.addEventListener('pointercancel', stopMinimapDrag);
    this.minimapCanvas?.addEventListener('lostpointercapture', stopMinimapDrag);

    // Prawy przycisk myszy: anuluje tryb budowy lub otwiera panel Dyplomacji na terytorium Nacji
    this.canvas.addEventListener('contextmenu', (e) => {
      try {
        e.preventDefault();
        if (this.state !== 'running' && this.placementMode === 'none') return;
        if (e.pointerType === 'touch' || e.sourceCapabilities?.firesTouchEvents || this.touchMode !== 'none') return;
        this.handleRunningRightClick(e.clientX, e.clientY);
      } catch (error) {
        console.error('Nie udało się otworzyć menu mapy.', error);
      }
    });

    // Zoom scrollem w punkt pod kursorem
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.isMapInteractive()) return;
        e.preventDefault();
        if (e.shiftKey && this.state === 'running' && this.simulation.active && !this.hud.spectating) {
          try {
            const delta = e.deltaY || e.deltaX;
            if (delta) {
              this.setArmySendPercent(this.simulation.sendPercent - Math.sign(delta) * ARMY_WHEEL_STEP);
            }
          } catch (error) {
            console.error('Nie udało się zmienić procentu wysyłanej armii.', error);
          }
          return;
        }
        this.hasUserMovedCamera = true;
        const { x, y } = this.getCanvasLocalCoords(e.clientX, e.clientY);
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        this.camera.zoomAtScreenPoint(x, y, factor);
      },
      { passive: false }
    );

    // Przeciąganie mapy oraz krótkie kliknięcie LPM (mysz/rysik; dotyk obsługują dedykowane Touch Events poniżej)
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      if (!this.isMapInteractive()) return;
      if (e.button === 2) {
        if (this.placementMode !== 'none') {
          this.setPlacementMode('none');
        }
        return;
      }
      if (e.button !== 0 && e.button !== 1 && e.pointerType === 'mouse') return;

      this.canvas.setPointerCapture(e.pointerId);
      const pos = this.getCanvasLocalCoords(e.clientX, e.clientY);
      this.activePointers.set(e.pointerId, pos);

      if (this.activePointers.size === 1) {
        this.isDragging = true;
        this.pointerDownPos = { x: pos.x, y: pos.y };
        this.pointerDownButton = e.button;
        this.pointerMovedEnough = false;
        this.lastPointerX = pos.x;
        this.lastPointerY = pos.y;
      } else if (this.activePointers.size === 2) {
        this.pointerMovedEnough = true;
        const pts = Array.from(this.activePointers.values());
        this.lastPinchDistance = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const pos = this.getCanvasLocalCoords(e.clientX, e.clientY);
      this.pointerScreenX = pos.x;
      this.pointerScreenY = pos.y;
      this.pointerClientX = e.clientX;
      this.pointerClientY = e.clientY;

      if (!this.isMapInteractive()) return;

      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, pos);

        if (this.activePointers.size === 1 && this.isDragging) {
          const dx = pos.x - this.lastPointerX;
          const dy = pos.y - this.lastPointerY;
          this.lastPointerX = pos.x;
          this.lastPointerY = pos.y;

          if (this.pointerDownPos && !this.pointerMovedEnough) {
            const totalDist = Math.hypot(pos.x - this.pointerDownPos.x, pos.y - this.pointerDownPos.y);
            if (totalDist >= 6) {
              this.pointerMovedEnough = true;
              this.canvas.classList.add('is-dragging');
              this.hud.hideTooltip();
            }
          }

          if (this.pointerMovedEnough && (Math.abs(dx) > 0 || Math.abs(dy) > 0)) {
            this.hasUserMovedCamera = true;
            this.camera.panByScreenDelta(dx, dy);
          }
        } else if (this.activePointers.size === 2) {
          const pts = Array.from(this.activePointers.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const midX = (pts[0].x + pts[1].x) * 0.5;
          const midY = (pts[0].y + pts[1].y) * 0.5;
          if (this.lastPinchDistance > 0 && dist > 0) {
            this.hasUserMovedCamera = true;
            this.camera.zoomAtScreenPoint(midX, midY, dist / this.lastPinchDistance);
          }
          this.lastPinchDistance = dist;
        }
      }

      if (this.placementMode !== 'none' || this.state === 'running') {
        this.needsRender = true;
      }
      this.updatePointerHover();
    });

    const endPointer = (e, isCancel = false) => {
      if (e.pointerType === 'touch') return;
      const wasShortLeftClick =
        !isCancel &&
        this.activePointers.size === 1 &&
        !this.pointerMovedEnough &&
        (this.pointerDownButton === 0 || e.pointerType !== 'mouse');

      const clickPos = this.getCanvasLocalCoords(e.clientX, e.clientY);

      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.delete(e.pointerId);
      }

      if (this.activePointers.size === 1) {
        const remaining = Array.from(this.activePointers.values())[0];
        this.lastPointerX = remaining.x;
        this.lastPointerY = remaining.y;
        this.lastPinchDistance = 0;
      } else if (this.activePointers.size === 0) {
        this.isDragging = false;
        this.pointerDownPos = null;
        this.pointerDownButton = -1;
        this.lastPinchDistance = 0;
        this.canvas.classList.remove('is-dragging');

        if (wasShortLeftClick && !this.isEscapeModalOpen) {
          if (this.state === 'countdown') {
            this.handleSpawnSelectionClick(clickPos.x, clickPos.y);
          } else if (this.state === 'running') {
            this.handleRunningMapClick(clickPos.x, clickPos.y);
          }
        }
      }
    };

    this.canvas.addEventListener('pointerup', (e) => endPointer(e, false));
    this.canvas.addEventListener('pointercancel', (e) => endPointer(e, true));

    // Jeden palec przesuwa mapę, dwa zmieniają zoom, a przytrzymanie otwiera rozkazy.
    const openTouchOrders = () => {
      try {
        const start = this.touchStartPos;
        if (!start || this.touchMovedEnough || this.longPressTriggered || this.touchMode !== 'pan' ||
            this.state !== 'running' || !this.isMapInteractive()) return;
        this.longPressTriggered = true;
        if (this.placementMode === 'none') {
          const ownCity = this.findOwnRegularCityAtScreen(start.x, start.y);
          if (ownCity) {
            this.hud.openCityUpgradePopover(ownCity, start.clientX, start.clientY, this.simulation);
            return;
          }
        }
        this.handleRunningRightClick(start.clientX, start.clientY, true);
      } catch (error) {
        console.error('Nie udało się obsłużyć długiego przytrzymania mapy.', error);
      }
    };

    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        if (!this.isMapInteractive()) return;
        e.preventDefault();
        if (e.touches.length === 1) {
          const t = e.touches[0];
          const local = this.getCanvasLocalCoords(t.clientX, t.clientY);
          this.touchMode = 'pan';
          this.touchStartPos = {
            x: local.x, y: local.y, clientX: t.clientX, clientY: t.clientY, at: performance.now(),
          };
          this.touchLastPos = { x: local.x, y: local.y };
          this.touchMovedEnough = false;
          this.longPressTriggered = false;
          this.pointerScreenX = local.x;
          this.pointerScreenY = local.y;
          this.pointerClientX = t.clientX;
          this.pointerClientY = t.clientY;

          this.clearLongPressTimer();
          if (this.state === 'running') {
            this.longPressTimerId = window.setTimeout(openTouchOrders, LONG_PRESS_MS);
          }
        } else if (e.touches.length >= 2) {
          this.clearLongPressTimer();
          this.touchMode = 'pinch';
          this.touchMovedEnough = true;
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const p0 = this.getCanvasLocalCoords(t0.clientX, t0.clientY);
          const p1 = this.getCanvasLocalCoords(t1.clientX, t1.clientY);
          this.touchPinchDist = Math.hypot(p0.x - p1.x, p0.y - p1.y);
        }
      },
      { passive: false }
    );

    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        if (!this.isMapInteractive()) return;
        e.preventDefault();
        if (e.touches.length === 1 && this.touchMode === 'pan' && this.touchLastPos) {
          if (this.longPressTriggered) return;
          const t = e.touches[0];
          const local = this.getCanvasLocalCoords(t.clientX, t.clientY);
          const dx = local.x - this.touchLastPos.x;
          const dy = local.y - this.touchLastPos.y;
          if (!this.touchMovedEnough) {
            if (Math.hypot(dx, dy) <= LONG_PRESS_TOLERANCE_PX) return;
            this.touchMovedEnough = true;
            this.clearLongPressTimer();
          }

          this.touchLastPos = local;
          if (dx !== 0 || dy !== 0) {
            this.hasUserMovedCamera = true;
            this.camera.panByScreenDelta(dx, dy);
          }
        } else if (e.touches.length >= 2) {
          this.clearLongPressTimer();
          this.touchMode = 'pinch';
          this.touchMovedEnough = true;
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const p0 = this.getCanvasLocalCoords(t0.clientX, t0.clientY);
          const p1 = this.getCanvasLocalCoords(t1.clientX, t1.clientY);
          const dist = Math.hypot(p0.x - p1.x, p0.y - p1.y);
          const midX = (p0.x + p1.x) * 0.5;
          const midY = (p0.y + p1.y) * 0.5;
          if (this.touchPinchDist > 4 && dist > 4) {
            this.hasUserMovedCamera = true;
            this.camera.zoomAtScreenPoint(midX, midY, dist / this.touchPinchDist);
          }
          this.touchPinchDist = dist;
        }
      },
      { passive: false }
    );

    const endTouch = (e, isCancel = false) => {
      this.clearLongPressTimer();
      if (!isCancel && e.touches.length === 0 && this.touchStartPos &&
          performance.now() - this.touchStartPos.at >= LONG_PRESS_MS) openTouchOrders();
      if (this.longPressTriggered && e.cancelable) e.preventDefault();
      if (e.touches.length === 0) {
        const wasTap =
          !isCancel &&
          this.touchMode === 'pan' &&
          !this.touchMovedEnough &&
          !this.longPressTriggered &&
          this.touchStartPos &&
          !this.isEscapeModalOpen;
        const tapPos = this.touchStartPos;
        this.touchMode = 'none';
        this.touchStartPos = null;
        this.touchLastPos = null;
        this.touchPinchDist = 0;

        try {
          if (wasTap && tapPos) {
            if (this.state === 'countdown') {
              this.handleSpawnSelectionClick(tapPos.x, tapPos.y);
            } else if (this.state === 'running') {
              this.handleRunningMapClick(tapPos.x, tapPos.y);
            }
          }
        } catch (error) {
          console.error('Nie udało się obsłużyć dotknięcia mapy.', error);
        }
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        const local = this.getCanvasLocalCoords(t.clientX, t.clientY);
        this.touchMode = 'pan';
        this.touchLastPos = { x: local.x, y: local.y };
        this.touchPinchDist = 0;
      }
    };
    this.canvas.addEventListener('touchend', (e) => endTouch(e), { passive: false });
    this.canvas.addEventListener('touchcancel', (e) => endTouch(e, true));

    this.canvas.addEventListener('pointerleave', () => {
      if (!this.isDragging) {
        this.pointerScreenX = -9999;
        this.pointerScreenY = -9999;
        this.hud.hideTooltip();
        if (this.hoveredCapital) {
          this.hoveredCapital = null;
          this.needsRender = true;
          this.updateReadoutPrompt();
        }
        this.canvas.classList.remove('is-hovering-capital');
      }
    });

    // Klawiatura: ESC, 1–5 (budynki), T (Badania), P (pauza), WASD/Strzałki, R (reset), +/- (zoom)
    window.addEventListener('keydown', (e) => {
      if (this.onlineVoteDialog?.open) return;
      if (this.hud.spectating && ['KeyT', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(e.code)) return;
      if (this.changelogDialog?.open || this.newsDialog?.open || this.profileDialog?.open) return;
      if (e.code === 'Escape') {
        if (this.isLoadModalOpen) {
          e.preventDefault();
          this.closeLoadGameModal();
          return;
        }
        if (this.state === 'searching' || this.state === 'lobby') {
          this.returnToMainMenu();
        } else if (this.hud.isCityUpgradeOpen()) {
          e.preventDefault();
          this.hud.closeCityUpgradePopover();
        } else if (this.hud.reactionPanel && !this.hud.reactionPanel.hidden) {
          this.hud.setReactionPanelOpen(false);
        } else if (this.hud.isDiplomacyOpen()) {
          e.preventDefault();
          this.hud.closeDiplomacy();
        } else if (this.hud.isTechModalOpen) {
          e.preventDefault();
          this.hud.closeTechModal();
        } else if (this.state === 'running' && this.placementMode !== 'none') {
          e.preventDefault();
          this.setPlacementMode('none');
        } else if (this.state === 'countdown' || this.state === 'running') {
          e.preventDefault();
          if (this.isEscapeModalOpen) {
            this.closeEscapeModal();
          } else {
            this.openEscapeModal();
          }
        }
        return;
      }

      if (!this.isMapInteractive()) return;

      if (this.state === 'running') {
        if (e.code === 'Digit1' || e.code === 'Numpad1') {
          e.preventDefault();
          this.togglePlacementMode('city');
          return;
        }
        if (e.code === 'Digit2' || e.code === 'Numpad2') {
          e.preventDefault();
          this.togglePlacementMode('fort');
          return;
        }
        if (e.code === 'Digit3' || e.code === 'Numpad3') {
          e.preventDefault();
          this.togglePlacementMode('factory');
          return;
        }
        if (e.code === 'Digit4' || e.code === 'Numpad4') {
          e.preventDefault();
          this.togglePlacementMode('capital');
          return;
        }
        if (e.code === 'Digit5' || e.code === 'Numpad5') {
          e.preventDefault();
          this.togglePlacementMode('port');
          return;
        }
        if (e.code === 'KeyT') {
          e.preventDefault();
          this.hud.toggleTechModal();
          return;
        }
        if (e.code === 'KeyP') {
          e.preventDefault();
          this.toggleSimulationPause();
          return;
        }
        if (e.code === 'BracketLeft') {
          e.preventDefault();
          this.stepSoloSpeed(-1);
          return;
        }
        if (e.code === 'BracketRight') {
          e.preventDefault();
          this.stepSoloSpeed(1);
          return;
        }
      }

      if (
        e.code === 'KeyW' ||
        e.code === 'KeyA' ||
        e.code === 'KeyS' ||
        e.code === 'KeyD' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
        this.hasUserMovedCamera = true;
        this.camera.setKeyState(e.code, true);
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        this.hasUserMovedCamera = false;
        this.camera.fitToViewport(false);
      } else if (e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        this.hasUserMovedCamera = true;
        this.camera.zoomAtScreenPoint(this.camera.viewWidth * 0.5, this.camera.viewHeight * 0.5, 1.25);
      } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        this.hasUserMovedCamera = true;
        this.camera.zoomAtScreenPoint(this.camera.viewWidth * 0.5, this.camera.viewHeight * 0.5, 1 / 1.25);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.camera.setKeyState(e.code, false);
    });

    window.addEventListener('blur', () => {
      this.camera.clearKeys();
      this.activePointers.clear();
      this.isDragging = false;
      this.canvas.classList.remove('is-dragging');
    });

    const resumeOnlineConnection = () => this.online?.resumeConnection();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.camera.clearKeys();
      else resumeOnlineConnection();
    });
    window.addEventListener('pageshow', resumeOnlineConnection);
    window.addEventListener('online', resumeOnlineConnection);
    document.getElementById('online-sync-retry')?.addEventListener('click', () => this.online?.resumeConnection({ manual: true }));
  }

  updatePointerHover() {
    if (!this.currentMapData || (this.isDragging && this.pointerMovedEnough)) return;

    const worldPos = this.camera.screenToWorld(this.pointerScreenX, this.pointerScreenY);
    const gx = Math.floor(worldPos.x);
    const gy = Math.floor(worldPos.y);
    const inBounds =
      gx >= 0 && gx < this.currentMapData.width && gy >= 0 && gy < this.currentMapData.height;

    if (this.readoutCoords) {
      this.readoutCoords.textContent = inBounds ? `${gx}, ${gy}` : 'poza mapą';
    }

    const found = this.renderer.findCapitalAtScreen(
      this.currentMapData,
      this.camera,
      this.pointerScreenX,
      this.pointerScreenY,
      this.state === 'running' ? this.simulation.destroyedLandmarkIds : null
    );

    if (found?.id !== this.hoveredCapital?.id) {
      this.hoveredCapital = found;
      this.needsRender = true;
      this.canvas.classList.toggle('is-hovering-capital', Boolean(found));
      this.updateReadoutPrompt();
    }

    // Taktyczny tooltip w fazie RUNNING (w tym Forty, Garnizony, Historyczne i Ulepszone Duże Miasta)
    if (this.state === 'running' && this.simulation.active && inBounds) {
      const terrain = this.currentMapData.grid[gy * this.currentMapData.width + gx];
      const faction = this.simulation.getFactionAt(gx, gy);
      const hoverContext = this.findHoverEntityContext(this.pointerScreenX, this.pointerScreenY);
      this.hud.updateTacticalTooltip(
        this.simulation,
        faction,
        terrain,
        this.pointerClientX,
        this.pointerClientY,
        this.placementMode,
        hoverContext
      );
    } else {
      this.hud.hideTooltip();
    }
  }

  loop(timestamp) {
    requestAnimationFrame((ts) => this.loop(ts));
    const rawDt = (timestamp - this.lastFrameTime) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    this.lastFrameTime = timestamp;
    this.animTimeSec += dt;

    if (this.isAmbientDriftActive() && this.currentMapData && !this.reducedMotion) {
      this.ambientDriftPhase += dt * 0.12;
      this.applyAmbientCameraPose(false);
    }

    if (this.state === 'countdown' && !this.onlineLanding && !this.isEscapeModalOpen) {
      this.countdownRemaining -= dt;
      if (this.countdownRemaining <= 0) {
        this.enterRunningState(true);
      } else {
        this.updateCountdownUI();
      }
    } else if (this.startBannerRemaining > 0) {
      this.startBannerRemaining -= dt;
      if (this.startBannerRemaining <= 0 && this.startBanner) {
        this.startBanner.hidden = true;
      }
    }

    let simTicked = Boolean(this.onlineTicked);
    this.onlineTicked = false;
    if (this.state === 'running' && (!this.isEscapeModalOpen || this.onlineMatch) && this.simulation.active) {
      if (this.onlineMatch) this.simulation.updateVisualEffects(dt);
      else simTicked = this.simulation.update(dt);
      if (simTicked) {
        this.hud.sync(this.simulation, this.placementMode);
      }
      if (this.activeSpeedVote) {
        this.updateSpeedVote(dt);
      }
    }

    if (this.spawnErrorTimer > 0) {
      this.spawnErrorTimer -= dt;
      if (this.spawnErrorTimer <= 0) {
        this.hideSpawnError();
      }
    }
    if (this.flashedCapitalTimer > 0) {
      this.flashedCapitalTimer -= dt;
      if (this.flashedCapitalTimer <= 0) {
        this.flashedCapitalId = null;
        this.needsRender = true;
      }
    }

    this.camera.update(dt);

    const cameraChanged =
      this.camera.x !== this.lastCamX ||
      this.camera.y !== this.lastCamY ||
      this.camera.zoom !== this.lastCamZoom;

    const wantsMicroAnim =
      !this.reducedMotion &&
      (this.state === 'countdown' || this.state === 'running') &&
      timestamp - this.lastMicroAnimRenderTime >= 66;

    if (this.needsRender || cameraChanged || simTicked || wantsMicroAnim) {
      this.renderer.render(this.currentMapData, this.camera, this.hoveredCapital, {
        showAllBotZones: this.state === 'countdown',
        playerSpawn: this.state === 'countdown' && !this.onlineLanding ? this.playerSpawn : null,
        playerSpawns: this.onlineLanding && this.state === 'countdown' ? this.onlineSpawnMarkers : null,
        flashedCapitalId: this.flashedCapitalId,
        simulation: this.state === 'running' ? this.simulation : null,
        animTimeSec: this.animTimeSec,
        reducedMotion: this.reducedMotion,
        placementMode: this.placementMode,
        missileAim: this.pendingMissileStrike,
        pointerScreen: { x: this.pointerScreenX, y: this.pointerScreenY },
      });

      this.lastCamX = this.camera.x;
      this.lastCamY = this.camera.y;
      this.lastCamZoom = this.camera.zoom;
      this.lastMicroAnimRenderTime = timestamp;
      this.needsRender = false;

      if (this.zoomReadout && this.currentMapData) {
        const baseFitZoom = this.camera.getFitZoom();
        const relativeZoom = this.camera.zoom / Math.max(0.05, baseFitZoom);
        const zoomText = `${relativeZoom.toFixed(1)}x`;
        if (zoomText !== this.lastRenderedZoomText) {
          this.lastRenderedZoomText = zoomText;
          this.zoomReadout.textContent = zoomText;
        }
      }
    }

    if (
      (this.state === 'running' || this.state === 'countdown') &&
      this.currentMapData &&
      this.minimapCanvas &&
      !this.minimapCollapsed
    ) {
      this.renderer.renderMinimap(
        this.minimapCanvas,
        this.currentMapData,
        this.state === 'running' ? this.simulation : null,
        this.camera,
        timestamp
      );
    }
  }
}

let app;

function reportGameError(error) {
  console.error(error?.stack ?? error);

  try {
    if (app?.state === 'running' && app.simulation.active && app.hud.eventLogEl) {
      app.simulation.notifyRuntimeError();
      app.hud.syncEventLog(app.simulation);
      return;
    }
  } catch (toastError) {
    console.error('Nie udało się pokazać powiadomienia w HUD-zie.', toastError?.stack ?? toastError);
  }

  try {
    if (!document.body || document.getElementById('game-error-toast')) return;
    const toast = document.createElement('div');
    toast.id = 'game-error-toast';
    toast.className = 'spawn-error-toast';
    toast.setAttribute('role', 'alert');
    toast.textContent = GAME_ERROR_MESSAGE;
    Object.assign(toast.style, {
      left: '50%',
      bottom: '1rem',
      transform: 'translateX(-50%)',
      zIndex: '1000',
    });
    document.body.appendChild(toast);
    window.setTimeout(() => toast.remove(), GAME_ERROR_TOAST_MS);
  } catch (toastError) {
    console.error('Nie udało się pokazać powiadomienia o błędzie.', toastError?.stack ?? toastError);
  }
}

window.onerror = (message, source, line, column, error) => {
  reportGameError(error ?? `${message} (${source}:${line}:${column})`);
  return true;
};
window.addEventListener('unhandledrejection', (event) => {
  reportGameError(event.reason);
  event.preventDefault();
});

function createDiagnosticMatch() {
  const width = 96;
  const height = 64;
  const map = {
    config: { ...getMapConfigById('world-small'), width, height },
    width,
    height,
    grid: new Uint8Array(width * height).fill(TERRAIN.LAND),
    capitals: [],
  };
  const sim = new GameSimulation();
  sim.startMatch(map, { spawnPoint: { x: 27, y: 32 }, botCount: 0, nationCount: 0 });
  sim.spawnShieldRemaining = 0;
  sim.elapsedSeconds = 40;

  const player = sim.getPlayerFaction();
  const nation = sim.createFactionRecord({
    id: 2000,
    type: 'nation',
    name: 'Nacja testowa',
    colorHex: '#568baf',
    rgb: [86, 139, 175],
    borderRgb: [60, 100, 130],
  });
  sim.factions.set(nation.id, nation);
  for (let y = 28; y <= 36; y += 1) {
    sim.claimPixel(y * width + 35, player.id, false);
    for (let x = 36; x <= 44; x += 1) sim.claimPixel(y * width + x, nation.id, false);
  }
  sim.recomputeFactionStats(player);
  sim.recomputeFactionStats(nation);
  nation.soldiers = nation.maxSoldiers;
  nation.gold = 10000;
  return { sim, player, nation };
}

async function checkDockAfterResize() {
  const frame = document.createElement('iframe');
  const waitFor = async (condition) => {
    const deadline = performance.now() + 15000;
    while (performance.now() < deadline) {
      const result = condition();
      if (result) return result;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    throw new Error('Przekroczono czas oczekiwania na widok testowy doku.');
  };

  try {
    const url = new URL(window.location.href);
    url.search = 'autostart=1&skip=1&map=world-small';
    url.hash = '';
    frame.src = url.href;
    frame.title = 'Widok testowy doku';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, {
      position: 'fixed',
      inset: '0 auto auto 0',
      width: '390px',
      height: '844px',
      border: '0',
      opacity: '0',
      pointerEvents: 'none',
    });
    document.body.appendChild(frame);

    const child = await waitFor(() => {
      const instance = frame.contentWindow?.__floatWars;
      return instance?.state === 'running' && instance;
    });
    const dock = child.hud.commandDock;
    if (!dock) return false;
    dock.hidden = true;
    frame.style.width = '430px';

    return await waitFor(() => {
      const viewport = frame.contentWindow;
      if (child.renderer.viewWidth !== 430) return false;
      const rect = dock.getBoundingClientRect();
      const style = viewport.getComputedStyle(dock);
      return !dock.hidden && style.visibility === 'visible' && Number(style.opacity) > 0 &&
        rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= viewport.innerHeight + 1 &&
        rect.left >= 0 && rect.right <= viewport.innerWidth + 1;
    });
  } finally {
    frame.remove();
  }
}

window.__fwTest = async () => {
  const checks = [
    ['Sojusznik nie atakuje', () => {
      const { sim, player, nation } = createDiagnosticMatch();
      const before = sim.launchAttackForFaction(nation.id, 35, 32, 0.5);
      if (!before.ok || sim.attacks.length !== 1) return false;
      sim.diplomacy.formAlliance(player.id, nation.id, sim.elapsedSeconds);
      const after = sim.launchAttackForFaction(nation.id, 35, 32, 0.5);
      return !after.ok && after.reason === 'allied' && sim.attacks.length === 0;
    }],
    ['Mała Nacja buduje Miasto', () => {
      const { sim, nation } = createDiagnosticMatch();
      return sim.getBuildingLimitForFaction(nation, 'city') >= 1 &&
        sim.buildStructureForFaction(nation.id, 'city', 40, 32).ok;
    }],
    ['Przejęcie Miasta nie podnosi ceny', () => {
      const { sim, player, nation } = createDiagnosticMatch();
      if (!sim.buildStructureForFaction(nation.id, 'city', 40, 32).ok) return false;
      const city = nation.cities[0];
      const price = sim.getBuildingCostForFaction(player, 'city');
      sim.claimPixel(city.y * sim.width + city.x, player.id);
      sim.handleBuildingCaptureAt(city.x, city.y, player, nation);
      return player.cities.includes(city) && !nation.cities.includes(city) &&
        sim.getBuildingCostForFaction(player, 'city') === price;
    }],
    ['Format złota 2.15T', () => formatGold(2.15e12) === '2.15T'],
    ['Dolny dok widoczny po zmianie rozmiaru', checkDockAfterResize],
    ['Limity Botów i Nacji na mapach', () => {
      const maps = [
        ['world-small', 20, 32],
        ['world-large', 80, 75],
        ['europe-west', 40, 24],
        ['europe-east', 40, 28],
        ['oceania', 20, 12],
      ];
      const correctLimits = maps.every(([mapId, botMin, nationMax]) => {
        const limit = getMapParticipantLimits(mapId);
        return limit.minBots === botMin && limit.maxBots >= botMin && limit.maxBots <= MAX_BOT_COUNT &&
          limit.minNations === 0 && limit.maxNations === nationMax &&
          limit.defaultBots >= botMin && limit.defaultBots <= limit.maxBots &&
          limit.defaultNations >= 0 && limit.defaultNations <= nationMax;
      });
      const open = getMapParticipantLimits('world-small', 1, 0);
      return correctLimits &&
        getMapParticipantLimits('world-small', 40, 0).maxBots < open.maxBots &&
        getMapParticipantLimits('world-small', 1, open.maxNations).maxBots < open.maxBots;
    }],
  ];

  const results = [];
  for (const [index, [name, check]] of checks.entries()) {
    let passed = false;
    let error;
    try {
      passed = Boolean(await check());
    } catch (failure) {
      error = failure;
    }
    const message = `${passed ? 'PASS' : 'FAIL'} ${index + 1}. ${name}`;
    if (error) console.log(message, error);
    else console.log(message);
    results.push({ name, passed });
  }
  return results;
};

window.__fwBalanceTest = (seed = 123) => {
  try {
    const labels = {
      city: 'Miasto', fort: 'Fort', farm: 'Gospodarstwo', factory: 'Fabryka', port: 'Port', mine: 'Mina', radar: 'Radar',
      militaryBase: 'Baza wojskowa', airbase: 'Lotnisko', capital: 'Stolica', grandCity: 'Duże Miasto',
      defenseShip: 'Okręt obronny',
    };
    const upkeep = { airbase: PLANE_UPKEEP_PER_SEC, defenseShip: DEFENSE_SHIP_UPKEEP };
    const measurements = simulateEconomyBalance(getMapConfigById('world-small'), seed);
    const rows = measurements.flatMap(({ minute, leader, goldPerSec, prices }) =>
      Object.entries(prices).map(([type, cost]) => {
        const tta = Math.ceil(cost / goldPerSec);
        let target = null;
        if (minute === 3 && type === 'city') target = [35, 65];
        if (type === 'militaryBase' || type === 'airbase') {
          if (minute === 8) target = [90, 150];
          if (minute === 15) target = [45, 90];
        }
        return {
          'Minuta': minute, 'Lider': leader, 'Złoto/s': Math.round(goldPerSec * 100) / 100,
          'Obiekt': labels[type], 'Cena zł': cost, 'Utrzymanie zł/s': upkeep[type] ?? 0, 'TTA (s)': tta,
          'Cel (s)': target?.join('–') ?? '—',
          'Wynik': target ? (tta >= target[0] && tta <= target[1] ? 'PASS' : 'FAIL') : '—',
        };
      })
    );
    console.info('Scenariusz gospodarczy ze skryptowaną ekspansją. TTA to czas zebrania ceny od zera przy aktualnym przychodzie. Utrzymanie Lotniska podano za samolot.');
    console.table(rows);
    return rows;
  } catch (error) {
    console.error('Nie udało się przeprowadzić symulacji balansu.', error);
    return [];
  }
};

app = new FloatWarsApp();
app.init();

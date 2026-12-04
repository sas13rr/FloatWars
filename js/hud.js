import { RESOURCE_FACTORY_LIMIT } from './railways.js';
import { RES_INCOME } from './mapsConfig.js';
import { nationalFlagSource } from './nationalFlags.js';
import {
  PLAYER_ID,
  NUKE_COSTS,
  NUKE_NAMES,
  PLANE_UPKEEP_PER_SEC,
  VICTORY_LAND_PERCENT,
  formatGold,
  formatMatchTime,
  formatRate,
  formatTroops,
} from './simulation.js';
import { getGameSpeedConfig } from './lobbyManager.js';
import { playerFlagImageSource } from './playerFlag.js';
import {
  BUILDING_RESEARCH,
  SAPPERS_RESEARCH,
  TECH_BRANCHES,
  TECH_NODES_BY_ID,
  canBuildMilitaryBase,
  canBuildPort,
  canUnlockTech,
  hasAffordableTech,
} from './techTree.js';
import { DEFENSE_SHIP_COST, DEFENSE_SHIP_UPKEEP, MAX_SHIPS_PER_PORT } from './naval.js';
import { formatAllianceTimer } from './diplomacy.js';

const HUD_SYNC_INTERVAL_MS = 200;

function setHudText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

const DOCK_WATCHDOG_MS = 1000;
export const MOBILE_BP = 768;
const TOAST_TTL_MS = 3500;

/**
 * Kontroler HUD-u rozgrywki FloatWars (Cegła 3.5):
 * - Pasek dominacji 85% (Kontrola świata + Lider + 30s Ochrony Startowej).
 * - Zwijana Tabela Liderów (Top 5 + wiersz Gracza) pod Menu / Lobby.
 * - Dolny dock: Złoto, 4 kafelki budynków [1–4] (Miasto, Fort, Fabryka, Stolica),
 *   przycisk [T] Badania z kropką dostępności, czerwony pasek Populacji (Żołnierze + Pracownicy)
 *   oraz 2 suwaki (Siła ataku 10–100% + proporcja Żołnierze ↔ Pracownicy 20–90%).
 */

export class GameHud {
  /**
   * @param {{
   *   onPauseToggle: () => void,
   *   onOpenMenu: () => void,
   *   onTogglePlacement: (mode: 'city' | 'fort' | 'factory' | 'farm' | 'port' | 'capital' | 'mine' | 'militaryBase' | 'airbase' | 'radar' | 'silo' | 'sam') => void,
   *   onAimMissile: (siloId: string, type: string, target?: {x: number, y: number} | null) => void,
   *   onConfirmMissile: () => void,
   *   onDispatchAirPatrol: (x: number, y: number) => { ok: boolean, message?: string },
   *   onUpgradeFarm: (farmId: string) => { ok: boolean, message?: string, building?: { type: string } },
   *   onBuildDefenseShip: (portId: string) => { ok: boolean, message?: string },
   *   onDeployDefenseShip: (x: number, y: number) => { ok: boolean, message?: string },
   *   onCancelPlacement: () => void,
   *   onArmyPercentChange: (pct: number) => void,
   *   onSoldierRatioChange: (ratio: number) => void,
   *   onCancelAttack: (attackId: number) => void,
   *   onUnlockTech: (techId: string) => void,
   *   onProposeAlliance: (nationId: number) => { ok: boolean, accepted?: boolean, message?: string },
   *   onBreakAlliance: (nationId: number) => boolean,
   *   onSendTroops: (nationId: number, pct: number) => { ok: boolean, message?: string },
   *   onSendGold: (nationId: number, pct: number) => { ok: boolean, message?: string },
   *   onRespondAllianceOffer: (offerId: number, accept: boolean) => void,
   *   onQuickChat: (nationId: number, type: string, attackTargetId: number | null) => { ok: boolean, accepted?: boolean, message?: string },
   *   onSound?: (effect: string) => void,
   *   onEndgameReplay: () => void,
   *   onEndgameSpectate: () => void,
   *   onEndgameLobby: () => void,
   *   onEndgameMenu: () => void,
   * }} callbacks
   */
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.siteCardEl = document.getElementById('site-card');
    this.siteCardTitle = this.siteCardEl?.querySelector('h3');
    this.siteCardBonus = this.siteCardEl?.querySelector('[data-site-bonus]');
    this.siteCardDefense = this.siteCardEl?.querySelector('[data-site-defense]');
    this.siteCardStatus = this.siteCardEl?.querySelector('[data-site-status]');
    this.siteCardError = this.siteCardEl?.querySelector('[data-site-error]');
    this.siteCardAttack = this.siteCardEl?.querySelector('[data-site-attack]');
    this.siteCardEl?.querySelector('[data-site-close]')?.addEventListener('click', () => this.closeSiteCard());
    this.siteCardAttack?.addEventListener('click', () => {
      try {
        const result = this.siteCard?.attack();
        if (result?.ok) this.closeSiteCard();
        else if (result) {
          this.siteCardError.hidden = false;
          this.siteCardError.textContent = result.message || 'Nie można wykonać ataku.';
        }
      } catch (error) {
        console.error('Nie udało się wysłać fali ataku.', error);
        this.siteCardError.hidden = false;
        this.siteCardError.textContent = 'Nie udało się wysłać fali ataku.';
      }
    });


    // Prawy górny panel meczu
    this.matchTopRight = document.getElementById('hud-match-top-right');
    this.pauseBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-pause-btn'));
    this.settingsBtn = document.getElementById('hud-settings-btn');
    this.speedDecBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-speed-dec')
    );
    this.speedBadgeBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-speed-badge')
    );
    this.speedIncBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-speed-inc')
    );
    this.matchTimerEl = document.getElementById('hud-match-timer');
    this.matchSeasonEl = document.getElementById('hud-match-season');
    this.lastSeasonId = null;
    this.isMultiplayerSpeedVotingAllowed = false;

    // Górny pasek dominacji 85% + Lider + Ochrona startowa
    this.worldControlBar = document.getElementById('hud-world-control');
    this.playerPctEl = document.getElementById('hud-player-pct');
    this.worldFillEl = document.getElementById('hud-world-fill');
    this.leaderTextEl = document.getElementById('hud-leader-text');
    this.leaderPctEl = document.getElementById('hud-leader-pct');
    this.worldTrackEl = document.getElementById('hud-world-track');
    this.shieldBadgeEl = document.getElementById('hud-shield-badge');

    // Dolny HUD Warfront / FrontWars
    this.gameHud = document.getElementById('game-hud');
    this.frontHud = document.getElementById('frontwars-hud');
    this.commandDock = this.frontHud?.querySelector('.fw-dock');
    this.dockVisibilityTimer = null;
    this.allianceOffersEl = document.getElementById('hud-alliance-offers');
    this.eventLogEl = document.getElementById('hud-event-log');
    this.attacksListEl = document.getElementById('hud-attacks-list');
    this.placementBannerEl = document.getElementById('hud-placement-banner');
    this.reactionWrap = document.getElementById('hud-reactions');
    this.reactionToggle = document.getElementById('hud-reaction-toggle');
    this.reactionPanel = document.getElementById('hud-reaction-panel');
    this.reactionAlly = document.getElementById('hud-reaction-ally');
    this.reactionStatus = document.getElementById('hud-reaction-status');
    this.reactionEmotes = this.reactionPanel?.querySelectorAll('[data-map-emote]') ?? [];
    this.reactionCommands = this.reactionPanel?.querySelectorAll('[data-map-command]') ?? [];
    this.placementTextEl = document.getElementById('hud-placement-text');
    this.placementCancelBtn = document.getElementById('hud-placement-cancel');
    this.missileConfirmBtn = document.getElementById('hud-missile-confirm');
    this.navalAlertsEl = document.getElementById('hud-naval-alerts');

    this.goldValueEl = document.getElementById('hud-gold-value');
    this.goldRateEl = document.getElementById('hud-gold-rate');

    this.mobileBuildToggleBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-mobile-build-toggle')
    );
    this.buildDrawerEl = document.getElementById('hud-build-drawer');
    this.mobileBuildDrawerOpen = false;

    this.buildCityBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-build-city-btn')
    );
    this.buildCityMetaEl = document.getElementById('hud-build-city-meta');
    this.buildFortBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-build-fort-btn')
    );
    this.buildFortMetaEl = document.getElementById('hud-build-fort-meta');
    this.buildFactoryBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-build-factory-btn')
    );
    this.buildFactoryMetaEl = document.getElementById('hud-build-factory-meta');
    this.buildFarmBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-build-farm-btn'));
    this.buildFarmMetaEl = document.getElementById('hud-build-farm-meta');
    this.foundCapitalBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-found-capital-btn')
    );
    this.foundCapitalMetaEl = document.getElementById('hud-found-capital-meta');
    this.buildPortBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('hud-build-port-btn')
    );
    this.buildPortMetaEl = document.getElementById('hud-build-port-meta');
    this.buildMineBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-build-mine-btn'));
    this.buildMineMetaEl = document.getElementById('hud-build-mine-meta');
    this.buildMilitaryBaseBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-build-military-base-btn'));
    this.buildMilitaryBaseMetaEl = document.getElementById('hud-build-military-base-meta');
    this.buildAirbaseBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-build-airbase-btn'));
    this.buildAirbaseMetaEl = document.getElementById('hud-build-airbase-meta');
    this.buildRadarBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-build-radar-btn'));
    this.buildRadarMetaEl = document.getElementById('hud-build-radar-meta');
    this.strategicBuildControls = ['silo', 'sam'].map((type) => ({
      type, btn: /** @type {HTMLButtonElement | null} */ (document.getElementById(`hud-build-${type}-btn`)),
      meta: document.getElementById(`hud-build-${type}-meta`),
    }));

    // Zwijana Tabela Liderów (Top 5) i premie Dużych Miast w lewym górnym rogu
    this.leaderboardEl = document.getElementById('hud-leaderboard');
    this.leaderboardToggleBtn = document.getElementById('hud-leaderboard-toggle');
    this.leaderboardContentEl = document.getElementById('hud-leaderboard-content');
    this.leaderboardBodyEl = document.getElementById('hud-leaderboard-body');
    this.cityBonusesEl = document.getElementById('hud-city-bonuses');
    this.cityBonusesTextEl = document.getElementById('hud-city-bonuses-text');
    this.leaderboardCollapsed = false;
    this.mobileViewport = window.matchMedia(`(max-width: ${MOBILE_BP}px)`);
    this.lastLeaderboardSyncMs = -Infinity;

    this.techBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-tech-btn'));
    this.techMetaEl = document.getElementById('hud-tech-meta');
    this.techDotEl = document.getElementById('hud-tech-dot');

    this.popBarFillEl = document.getElementById('hud-pop-fill');
    this.popTextEl = document.getElementById('hud-pop-text');
    this.workersTextEl = document.getElementById('hud-workers-text');

    this.armySliderEl = /** @type {HTMLInputElement | null} */ (
      document.getElementById('hud-army-slider')
    );
    this.armyPercentEl = document.getElementById('hud-army-percent');
    this.armyTroopsPreviewEl = document.getElementById('hud-army-preview');

    this.ratioSliderEl = /** @type {HTMLInputElement | null} */ (
      document.getElementById('hud-ratio-slider')
    );
    this.ratioLabelEl = document.getElementById('hud-ratio-label');

    // Taktyczny Tooltip pod kursorem
    this.tooltipEl = document.getElementById('tactical-tooltip');
    this.ttFlagEl = document.getElementById('tt-flag');
    this.ttNameEl = document.getElementById('tt-name');
    this.ttTypeEl = document.getElementById('tt-type');
    this.ttStatsEl = document.getElementById('tt-stats');
    this.ttHintLmbEl = document.getElementById('tt-hint-lmb');
    this.ttHintRmbEl = document.getElementById('tt-hint-rmb');

    // Modal Drzewka Badań
    this.techModalEl = document.getElementById('tech-modal');
    this.techGoldEl = document.getElementById('tech-gold-readout');
    this.techBuildingTabBtn = document.getElementById('tech-building-tab');
    this.techStatsTabBtn = document.getElementById('tech-stats-tab');
    this.techBuildingsPanel = document.getElementById('tech-buildings-panel');
    this.techStatsPanel = document.getElementById('tech-stats-panel');
    this.techBuildingGridEl = document.getElementById('tech-building-grid');
    this.techSupportEl = document.getElementById('tech-support-grid');
    this.techCapitalLockEl = document.getElementById('tech-capital-lock');
    this.techCloseBtn = document.getElementById('tech-close-btn');
    this.techGridEl = document.getElementById('tech-grid');
    this.techNodeButtons = new Map();
    this.isTechModalOpen = false;

    // Popover ulepszania zwykłego Miasta do Dużego Miasta
    this.cityUpgradePopoverEl = document.getElementById('city-upgrade-popover');
    this.cityUpgTitleEl = document.getElementById('city-upg-title');
    this.cityUpgLimitEl = document.getElementById('city-upg-limit');
    this.cityUpgDescEl = document.getElementById('city-upg-desc');
    this.farmUpgDescEl = document.getElementById('farm-upg-desc');
    this.cityUpgBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-upgrade-grand-city')
    );
    this.cityUpgCloseBtn = document.getElementById('city-upg-close-btn');
    this.cityUpgFeedbackEl = document.getElementById('city-upg-feedback');
    this.openUpgradeCityId = null;
    this.openUpgradeFarmId = null;

    // Panel Dyplomacji pod PPM
    this.dipPopoverEl = document.getElementById('diplomacy-popover');
    this.airPatrolPopoverEl = document.getElementById('air-patrol-popover');
    this.airDropBtn = document.getElementById('airdrop-btn');
    this.airPatrolBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('air-patrol-btn'));
    this.airPatrolStatusEl = document.getElementById('air-patrol-status');
    this.airPatrolPoint = null;
    this.defenseShipBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('defense-ship-btn'));
    this.defenseShipStatusEl = document.getElementById('defense-ship-status');
    this.defenseShipOrder = null;
    this.missileSiloId = null;
    this.missileTarget = null;
    this.mapTargetNameEl = document.getElementById('map-target-name');
    this.mapTargetDiplomacyBtn = document.getElementById('map-target-diplomacy');
    this.dipMissileOrdersBtn = document.getElementById('dip-missile-orders');
    this.missileOrderButtons = Array.from(this.airPatrolPopoverEl?.querySelectorAll('[data-missile-type]') ?? []);
    this.missileOrderStatusEl = document.getElementById('missile-order-status');
    this.dipFlagEl = document.getElementById('dip-flag');
    this.dipNameEl = document.getElementById('dip-name');
    this.dipArmyEl = document.getElementById('dip-army');
    this.dipCloseBtn = document.getElementById('dip-close-btn');
    this.dipStatusEl = document.getElementById('dip-status-text');
    this.dipTraitorBadgeEl = document.getElementById('dip-traitor-badge');
    this.dipAttitudeEl = document.getElementById('dip-attitude-badge');
    this.dipAllianceBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-alliance-btn')
    );
    this.dipEmbargoBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-embargo-btn')
    );
    this.dipQcAttackBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-qc-attack')
    );
    this.dipQcHelpBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-qc-help')
    );
    this.dipQcTruceBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-qc-truce')
    );
    this.dipQcThanksBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-qc-thanks')
    );
    this.dipTroopsSlider = /** @type {HTMLInputElement | null} */ (
      document.getElementById('dip-troops-slider')
    );
    this.dipTroopsPreview = document.getElementById('dip-troops-preview');
    this.dipSendTroopsBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-send-troops-btn')
    );
    this.dipGoldSlider = /** @type {HTMLInputElement | null} */ (
      document.getElementById('dip-gold-slider')
    );
    this.dipGoldPreview = document.getElementById('dip-gold-preview');
    this.dipSendGoldBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('dip-send-gold-btn')
    );
    this.dipFeedbackEl = document.getElementById('dip-feedback');
    this.openDiplomacyNationId = null;

    // Modal Zwycięstwa / Porażki
    this.endgameModalEl = document.getElementById('endgame-modal');
    this.endgameBadgeEl = document.getElementById('endgame-badge');
    this.endgameTitleEl = document.getElementById('endgame-title');
    this.endgameSubtitleEl = document.getElementById('endgame-subtitle');
    this.endgameStatsEl = document.getElementById('endgame-stats');
    this.endgameReplayBtn = document.getElementById('endgame-replay-btn');
    this.endgameSpectateBtn = document.getElementById('endgame-spectate-btn');
    this.endgameLobbyBtn = document.getElementById('endgame-lobby-btn');
    this.endgameMenuBtn = document.getElementById('endgame-menu-btn');
    this.shownEndgameResult = 'none';
    this.soundEventLog = null;
    this.lastSoundEventId = 0;

    // Cache DOM (in-place keyed nodes + throttling do ~5 Hz dla wysokiej płynności)
    this.attackRowNodes = new Map();
    this.offerRowNodes = new Map();
    this.navalAlertNodes = new Map();
    this.lastTimerText = '';
    this.lastEventKey = '';
    this.eventToastTimer = null;
    this.lastPaused = null;
    this.lastPlacementMode = null;
    this.lastSim = null;
    this.lastDomSyncMs = 0;

    this.buildTechGridDom();
    this.bindEvents();
  }

  buildTechGridDom() {
    try {
      if (!this.techGridEl || !this.techBuildingGridEl || !this.techSupportEl) return;
      this.techGridEl.replaceChildren();
      this.techBuildingGridEl.replaceChildren();
      this.techSupportEl.replaceChildren();
      this.techNodeButtons.clear();

      for (const node of BUILDING_RESEARCH) this.techBuildingGridEl.append(this.createTechCard(node));
      this.techSupportEl.append(this.createTechCard(SAPPERS_RESEARCH));

      for (const branch of TECH_BRANCHES) {
        const col = document.createElement('div');
        col.className = `tech-column is-branch-${branch.id}`;
        const header = document.createElement('h3');
        header.className = 'tech-col-title';
        header.style.borderColor = branch.accent;
        header.textContent = branch.title;
        col.append(header, ...branch.nodes.map((node) => this.createTechCard(node)));
        this.techGridEl.append(col);
      }
    } catch (error) {
      console.error('Nie udało się przygotować Drzewka Badań.', error);
    }
  }

  createTechCard(node) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tech-node-card';
    btn.dataset.techId = node.id;
    btn.disabled = true;

    const top = document.createElement('span');
    top.className = 'tech-node-top';

    const badge = document.createElement('span');
    badge.className = 'tech-node-tier';
    badge.textContent = node.roman;
    if (!node.tier) badge.setAttribute('aria-hidden', 'true');

    const name = document.createElement('strong');
    name.className = 'tech-node-name';
    name.textContent = node.name;

    const stateEl = document.createElement('span');
    stateEl.className = 'tech-node-cost';
    top.append(badge, name, stateEl);

    const desc = document.createElement('span');
    desc.className = 'tech-node-desc';
    desc.textContent = node.summary;

    const costMeta = document.createElement('span');
    costMeta.className = 'tech-node-pop-meta';
    btn.append(top, desc, costMeta);
    btn.addEventListener('click', (event) => {
      try {
        event.stopPropagation();
        this.callbacks.onUnlockTech(node.id);
      } catch (error) {
        console.error('Nie udało się rozpocząć badania.', error);
      }
    });

    this.techNodeButtons.set(node.id, { btn, stateEl, costMeta, node });
    return btn;
  }

  showTechSection(buildings) {
    try {
      if (!this.techBuildingsPanel || !this.techStatsPanel) return;
      this.techBuildingsPanel.hidden = !buildings;
      this.techStatsPanel.hidden = buildings;
      this.techBuildingTabBtn?.setAttribute('aria-pressed', String(buildings));
      this.techStatsTabBtn?.setAttribute('aria-pressed', String(!buildings));
    } catch (error) {
      console.error('Nie udało się przełączyć sekcji Badań.', error);
    }
  }

  bindEvents() {
    this.reactionToggle?.addEventListener('click', () => {
      if (!this.reactionPanel || this.spectating) return;
      this.setReactionPanelOpen(this.reactionPanel.hidden);
    });
    this.reactionAlly?.addEventListener('change', () => this.syncReactionPanel(this.lastSim));
    for (const button of this.reactionEmotes) {
      button.addEventListener('click', () => this.sendReaction(0, button.dataset.mapEmote));
    }
    for (const button of this.reactionCommands) {
      button.addEventListener('click', () => {
        const recipient = Number(this.reactionAlly?.value);
        const kind = button.dataset.mapCommand;
        if (recipient > 0) this.sendReaction(recipient, kind,
          kind === 'attack' ? this.lastSim?.findSuggestedCoopTarget(recipient)?.id ?? null : null);
      });
    }

    this.pauseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onPauseToggle();
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.settingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenMenu();
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.speedDecBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.isMultiplayerSpeedVotingAllowed && this.callbacks.onStepSoloSpeed) {
        this.callbacks.onStepSoloSpeed(-1);
      }
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.speedIncBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.isMultiplayerSpeedVotingAllowed && this.callbacks.onStepSoloSpeed) {
        this.callbacks.onStepSoloSpeed(1);
      }
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.speedBadgeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.isMultiplayerSpeedVotingAllowed && this.callbacks.onSpeedBadgeClick) {
        this.callbacks.onSpeedBadgeClick();
      } else if (!this.isMultiplayerSpeedVotingAllowed && this.callbacks.onStepSoloSpeed) {
        this.callbacks.onStepSoloSpeed(1, true);
      }
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.mobileBuildToggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMobileBuildDrawerOpen(!this.mobileBuildDrawerOpen);
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.buildCityBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMobileBuildDrawerOpen(false);
      this.callbacks.onTogglePlacement('city');
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.buildFortBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMobileBuildDrawerOpen(false);
      this.callbacks.onTogglePlacement('fort');
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.buildFactoryBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMobileBuildDrawerOpen(false);
      this.callbacks.onTogglePlacement('factory');
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.leaderboardToggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleLeaderboard();
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });
    this.mobileViewport.addEventListener('change', ({ matches }) => {
      try {
        if (document.body.dataset.state !== 'running') return;
        this.setLeaderboardCollapsed(matches);
        this.setMobileBuildDrawerOpen(false);
        if (this.lastSim) this.syncEventLog(this.lastSim);
      } catch (error) {
        console.error('Nie udało się dopasować HUD-u do szerokości ekranu.', error);
      }
    });

    this.foundCapitalBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMobileBuildDrawerOpen(false);
      this.callbacks.onTogglePlacement('capital');
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.buildPortBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMobileBuildDrawerOpen(false);
      this.callbacks.onTogglePlacement('port');
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.buildMineBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        this.setMobileBuildDrawerOpen(false);
        this.callbacks.onTogglePlacement('mine');
        this.buildMineBtn.blur();
      } catch (error) {
        console.error('Nie udało się włączyć trybu stawiania miny.', error);
      }
    });

    this.buildMilitaryBaseBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        this.setMobileBuildDrawerOpen(false);
        this.callbacks.onTogglePlacement('militaryBase');
        this.buildMilitaryBaseBtn.blur();
      } catch (error) {
        console.error('Nie udało się włączyć trybu budowy Bazy wojskowej.', error);
      }
    });

    this.buildAirbaseBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        this.setMobileBuildDrawerOpen(false);
        this.callbacks.onTogglePlacement('airbase');
        this.buildAirbaseBtn.blur();
      } catch (error) {
        console.error('Nie udało się włączyć trybu budowy Lotniska.', error);
      }
    });

    this.buildFarmBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        this.setMobileBuildDrawerOpen(false);
        this.callbacks.onTogglePlacement('farm');
        this.buildFarmBtn.blur();
      } catch (error) {
        console.error('Nie udało się włączyć trybu budowy Gospodarstwa.', error);
      }
    });

    this.buildRadarBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        this.setMobileBuildDrawerOpen(false);
        this.callbacks.onTogglePlacement('radar');
        this.buildRadarBtn.blur();
      } catch (error) {
        console.error('Nie udało się włączyć trybu budowy Radaru.', error);
      }
    });

    for (const { type, btn } of this.strategicBuildControls) {
      btn?.addEventListener('click', (e) => {
        try {
          e.stopPropagation();
          this.setMobileBuildDrawerOpen(false);
          this.callbacks.onTogglePlacement(type);
          btn.blur();
        } catch (error) {
          console.error('Nie udało się włączyć budowy obiektu rakietowego.', error);
        }
      });
    }
    for (const btn of this.missileOrderButtons) {
      btn.addEventListener('click', (e) => {
        try {
          e.stopPropagation();
          const type = btn.dataset.missileType;
          const silo = this.getMissileOrder(this.lastSim, type).silo;
          if (silo) this.callbacks.onAimMissile(silo.id, type, this.missileTarget);
        } catch (error) {
          console.error('Nie udało się wybrać ładunku.', error);
        }
      });
    }

    this.mapTargetDiplomacyBtn?.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!this.missileTarget || !this.lastSim) return;
      try {
        this.openDiplomacy(this.missileTarget.id, this.mapTargetClientX, this.mapTargetClientY, this.lastSim, this.missileTarget);
      } catch (error) {
        console.error('Nie udało się otworzyć Dyplomacji.', error);
      }
    });
    this.dipMissileOrdersBtn?.addEventListener('click', (event) => {
      try {
        event.stopPropagation();
        if (!this.diplomacyMapTarget || !this.lastSim) return;
        this.openTargetOrders(this.diplomacyMapTarget, this.mapTargetClientX, this.mapTargetClientY, this.lastSim);
      } catch (error) {
        console.error('Nie udało się otworzyć rozkazów rakietowych.', error);
      }
    });
    this.missileConfirmBtn?.addEventListener('click', (event) => {
      event.stopPropagation();
      this.callbacks.onConfirmMissile();
    });

    this.airDropBtn?.addEventListener('click', () => {
      try {
        this.closeDiplomacy();
        this.callbacks.onAimAirDrop();
      } catch (error) {
        console.error('Nie udało się wskazać celu desantu powietrznego.', error);
      }
    });

    this.airPatrolBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        if (!this.airPatrolPoint) return;
        const { x, y } = this.airPatrolPoint;
        const result = this.callbacks.onDispatchAirPatrol(x, y);
        if (result.ok) this.closeDiplomacy();
        else if (this.airPatrolStatusEl) this.airPatrolStatusEl.textContent = result.message;
      } catch (error) {
        console.error('Nie udało się wydać rozkazu patrolu.', error);
      }
    });

    this.defenseShipBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        const order = this.defenseShipOrder;
        if (!order) return;
        const result = order.portId != null
          ? this.callbacks.onBuildDefenseShip(order.portId)
          : this.callbacks.onDeployDefenseShip(order.x, order.y);
        if (result.ok && order.portId == null) this.closeDiplomacy();
        else if (!result.ok && this.defenseShipStatusEl) {
          order.feedback = result.message;
          this.defenseShipStatusEl.textContent = order.feedback;
        }
      } catch (error) {
        console.error('Nie udało się wydać rozkazu okrętowi.', error);
      }
    });

    this.techBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleTechModal();
      /** @type {HTMLElement} */ (e.currentTarget).blur();
    });

    this.techBuildingTabBtn?.addEventListener('click', () => this.showTechSection(true));
    this.techStatsTabBtn?.addEventListener('click', () => this.showTechSection(false));

    this.techCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeTechModal();
    });

    this.techModalEl?.addEventListener('pointerdown', (e) => {
      if (e.target === this.techModalEl) {
        this.closeTechModal();
      }
    });

    this.placementCancelBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onCancelPlacement();
    });

    this.armySliderEl?.addEventListener('input', () => {
      const pct = Math.max(10, Math.min(100, Number(this.armySliderEl?.value) || 35)) / 100;
      this.callbacks.onArmyPercentChange(pct);
    });

    this.ratioSliderEl?.addEventListener('input', () => {
      const ratio = Math.max(20, Math.min(90, Number(this.ratioSliderEl?.value) || 70)) / 100;
      this.callbacks.onSoldierRatioChange(ratio);
    });

    // Dyplomacja PPM
    this.dipCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeDiplomacy();
    });

    this.dipPopoverEl?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });

    this.dipAllianceBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.openDiplomacyNationId == null || !this.lastSim) return;
      const isAllied = this.lastSim.diplomacy.isAllied(
        PLAYER_ID,
        this.openDiplomacyNationId,
        this.lastSim.elapsedSeconds
      );
      if (isAllied) {
        this.callbacks.onBreakAlliance(this.openDiplomacyNationId);
        this.setDiplomacyFeedback('Sojusz zerwany — status Zdrajcy (30s: −50% obrony)!', 'warn');
      } else {
        const res = this.callbacks.onProposeAlliance(this.openDiplomacyNationId);
        if (res.message) {
          this.setDiplomacyFeedback(res.message, res.ok && res.accepted !== false ? 'ok' : 'warn');
        }
      }
      this.syncDiplomacyPopover(this.lastSim);
    });

    this.dipEmbargoBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.openDiplomacyNationId == null || !this.callbacks.onToggleEmbargo) return;
      try {
        const res = this.callbacks.onToggleEmbargo(this.openDiplomacyNationId);
        if (res?.message) {
          this.setDiplomacyFeedback(res.message, res.ok && !res.active ? 'ok' : 'warn');
        }
        if (this.lastSim) this.syncDiplomacyPopover(this.lastSim);
      } catch (error) {
        console.error('Nie udało się przełączyć embarga.', error);
      }
    });

    const qcBindings = [
      [this.dipQcAttackBtn, 'attack'],
      [this.dipQcHelpBtn, 'help'],
      [this.dipQcTruceBtn, 'truce'],
      [this.dipQcThanksBtn, 'thanks'],
    ];
    for (const [btn, qcType] of qcBindings) {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.openDiplomacyNationId == null || !this.callbacks.onQuickChat) return;
        try {
          const attackTargetId = qcType === 'attack' ? Number(btn.dataset.targetId) || null : null;
          const res = this.callbacks.onQuickChat(this.openDiplomacyNationId, qcType, attackTargetId);
          if (res?.message) {
            this.setDiplomacyFeedback(res.message, res.ok && res.accepted !== false ? 'ok' : 'warn');
          }
          if (this.lastSim) this.syncDiplomacyPopover(this.lastSim);
        } catch (error) {
          console.error('Nie udało się wysłać wiadomości szybkiego czatu.', error);
        }
      });
    }

    this.dipTroopsSlider?.addEventListener('input', () => {
      if (this.lastSim) this.syncDiplomacySliderPreviews(this.lastSim);
    });

    this.dipGoldSlider?.addEventListener('input', () => {
      if (this.lastSim) this.syncDiplomacySliderPreviews(this.lastSim);
    });

    this.dipSendTroopsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.openDiplomacyNationId == null || !this.dipTroopsSlider) return;
      const pct = (Number(this.dipTroopsSlider.value) || 25) / 100;
      const res = this.callbacks.onSendTroops(this.openDiplomacyNationId, pct);
      this.setDiplomacyFeedback(
        res.ok ? 'Wysłano wsparcie wojskowe (+relacje)!' : res.message || 'Nie udało się wysłać.',
        res.ok ? 'ok' : 'warn'
      );
      if (this.lastSim) this.syncDiplomacyPopover(this.lastSim);
    });

    this.dipSendGoldBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.openDiplomacyNationId == null || !this.dipGoldSlider) return;
      const pct = (Number(this.dipGoldSlider.value) || 25) / 100;
      const res = this.callbacks.onSendGold(this.openDiplomacyNationId, pct);
      this.setDiplomacyFeedback(
        res.ok ? 'Przekazano złoto (+relacje i szansa na sojusz)!' : res.message || 'Za mało złota.',
        res.ok ? 'ok' : 'warn'
      );
      if (this.lastSim) this.syncDiplomacyPopover(this.lastSim);
    });

    // Popover ulepszania Miasta do Dużego Miasta
    this.cityUpgCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeCityUpgradePopover();
    });

    this.cityUpgradePopoverEl?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });

    this.cityUpgBtn?.addEventListener('click', (e) => {
      try {
        e.stopPropagation();
        if (!this.isCityUpgradeOpen()) return;
        const farmId = this.openUpgradeFarmId;
        const res = farmId != null ? this.callbacks.onUpgradeFarm(farmId)
          : this.callbacks.onUpgradeCity?.(this.openUpgradeCityId);
        if (res?.ok) {
          if (farmId == null || res.building?.type === 'factory') this.closeCityUpgradePopover();
        } else if (this.cityUpgFeedbackEl) {
          this.cityUpgFeedbackEl.textContent = res?.message || 'Nie można ulepszyć budynku.';
          this.cityUpgFeedbackEl.className = 'dip-feedback is-warn';
          this.cityUpgFeedbackEl.hidden = false;
        }
      } catch (error) {
        console.error('Nie udało się ulepszyć budynku.', error);
      }
    });

    // Endgame modal
    this.endgameReplayBtn?.addEventListener('click', () => this.callbacks.onEndgameReplay());
    this.endgameSpectateBtn?.addEventListener('click', () => this.callbacks.onEndgameSpectate());
    this.endgameLobbyBtn?.addEventListener('click', () => {
      this.hideEndgameModal();
      this.callbacks.onEndgameLobby();
    });

    this.endgameMenuBtn?.addEventListener('click', () => {
      this.hideEndgameModal();
      this.callbacks.onEndgameMenu();
    });
  }

  setMultiplayerSpeedVoting(allowed) {
    this.isMultiplayerSpeedVotingAllowed = Boolean(allowed);
    if (this.speedDecBtn) {
      this.speedDecBtn.hidden = this.isMultiplayerSpeedVotingAllowed;
    }
    if (this.speedIncBtn) {
      this.speedIncBtn.hidden = this.isMultiplayerSpeedVotingAllowed;
    }
    if (this.speedBadgeBtn) {
      this.speedBadgeBtn.classList.add('is-interactive');
      this.speedBadgeBtn.title = this.isMultiplayerSpeedVotingAllowed
        ? 'Prędkość gry — kliknij, aby zaproponować głosowanie (>50%, pauza 15s)'
        : 'Prędkość gry (Solo) — kliknij lub użyj −/+ (0.5×–8×)';
    }
  }

  setMobileBuildDrawerOpen(open) {
    this.mobileBuildDrawerOpen = Boolean(open);
    if (this.buildDrawerEl) {
      this.buildDrawerEl.classList.toggle('is-open', this.mobileBuildDrawerOpen);
    }
    if (this.mobileBuildToggleBtn) {
      this.mobileBuildToggleBtn.setAttribute(
        'aria-expanded',
        this.mobileBuildDrawerOpen ? 'true' : 'false'
      );
      this.mobileBuildToggleBtn.classList.toggle('is-active-mode', this.mobileBuildDrawerOpen);
    }
  }

  setVisible(isRunning) {
    if (isRunning) {
      if (this.dockVisibilityTimer === null) {
        this.dockVisibilityTimer = window.setInterval(() => this.ensureDockVisible(), DOCK_WATCHDOG_MS);
      }
    } else {
      window.clearInterval(this.dockVisibilityTimer);
      this.dockVisibilityTimer = null;
    }
    try {
      if (this.matchTopRight) this.matchTopRight.hidden = !isRunning;
      if (this.reactionWrap) this.reactionWrap.hidden = !isRunning || Boolean(this.spectating);
      if (!isRunning) this.setReactionPanelOpen(false);
      if (this.worldControlBar) this.worldControlBar.hidden = !isRunning;
      if (this.frontHud) this.frontHud.hidden = !isRunning;
      if (this.leaderboardEl) this.leaderboardEl.hidden = !isRunning;
      if (isRunning) {
        this.setLeaderboardCollapsed(this.mobileViewport.matches);
        this.setMobileBuildDrawerOpen(false);
      } else {
        window.clearTimeout(this.eventToastTimer);
        this.eventToastTimer = null;
        this.lastEventKey = '';
        if (this.eventLogEl) {
          this.eventLogEl.replaceChildren();
          this.eventLogEl.hidden = true;
        }
        if (this.cityBonusesEl) this.cityBonusesEl.hidden = true;
        if (this.placementBannerEl) this.placementBannerEl.hidden = true;
        if (this.navalAlertsEl) {
          this.navalAlertsEl.hidden = true;
          this.navalAlertsEl.innerHTML = '';
          this.navalAlertNodes.clear();
        }
        this.setMobileBuildDrawerOpen(false);
        this.closeTechModal();
        this.closeDiplomacy();
        this.closeCityUpgradePopover();
        this.hideTooltip();
        this.hideEndgameModal();
        this.lastLeaderboardSyncMs = -Infinity;
        this.lastPlacementMode = null;
      }
    } catch (error) {
      console.error('Nie udało się ustawić widoczności HUD-u.', error);
    }
    if (isRunning) this.ensureDockVisible();
  }

  ensureDockVisible() {
    try {
      if (this.spectating || document.body.dataset.state !== 'running' || !this.commandDock) return;
      for (const element of [this.gameHud, this.frontHud, this.commandDock]) {
        if (!element) continue;
        if (element.hidden) element.hidden = false;
        const style = window.getComputedStyle(element);
        if (style.display === 'none') element.style.removeProperty('display');
        if (style.visibility !== 'visible') element.style.removeProperty('visibility');
        if (element.style.opacity === '0' || style.opacity === '0') {
          element.style.removeProperty('opacity');
        }
      }
      const viewport = window.visualViewport;
      if (viewport && this.gameHud) {
        const viewportBottom = viewport.offsetTop + viewport.height;
        const bottomInset = Math.max(0, this.gameHud.getBoundingClientRect().bottom - viewportBottom);
        this.gameHud.style.setProperty('--hud-viewport-bottom', `${bottomInset}px`);
      }
    } catch (error) {
      console.error('Nie udało się przywrócić dolnego doku.', error);
    }
  }

  setLeaderboardCollapsed(collapsed) {
    this.leaderboardCollapsed = Boolean(collapsed);
    if (this.leaderboardEl) {
      this.leaderboardEl.classList.toggle('is-collapsed', this.leaderboardCollapsed);
    }
    if (this.leaderboardContentEl) {
      this.leaderboardContentEl.hidden = this.leaderboardCollapsed;
    }
    if (this.leaderboardToggleBtn) {
      this.leaderboardToggleBtn.setAttribute('aria-label', 'Top 5 państw');
      this.leaderboardToggleBtn.setAttribute(
        'aria-expanded',
        this.leaderboardCollapsed ? 'false' : 'true'
      );
    }
    if (!this.leaderboardCollapsed && this.lastSim) {
      this.syncLeaderboard(this.lastSim, true);
    }
  }

  toggleLeaderboard() {
    this.setLeaderboardCollapsed(!this.leaderboardCollapsed);
  }

  syncLeaderboard(sim, force = false) {
    if (!this.leaderboardBodyEl || this.leaderboardCollapsed) return;
    const now = performance.now();
    if (!force && now - this.lastLeaderboardSyncMs < HUD_SYNC_INTERVAL_MS) return;
    this.lastLeaderboardSyncMs = now;

    const { top, playerRow, playerRank } = sim.getLeaderboard(5);
    const rows = this.leaderboardRows ??= [];
    const size = top.length + Number(Boolean(playerRow && playerRank > 5));
    for (let i = 0; i < size; i += 1) {
      let entry = rows[i];
      if (!entry) {
        const tr = document.createElement('tr');
        const cells = Array.from({ length: 5 }, () => document.createElement('td'));
        cells[1].className = 'lb-name-cell';
        for (let col = 2; col < cells.length; col += 1) cells[col].className = 'lb-num';
        const wrap = document.createElement('span');
        wrap.className = 'lb-name-wrap';
        const dot = document.createElement('span');
        dot.className = 'lb-color-dot';
        const flag = document.createElement('img');
        flag.className = 'lb-player-flag';
        flag.alt = '';
        flag.width = 18;
        flag.height = 12;
        flag.decoding = 'async';
        const label = document.createElement('span');
        label.className = 'lb-name-text';
        const diplomacy = document.createElement('span');
        diplomacy.className = 'lb-diplomacy-icon';
        diplomacy.textContent = '🤝';
        diplomacy.title = 'Otwórz Dyplomację';
        diplomacy.hidden = true;
        wrap.append(dot, flag, label, diplomacy);
        cells[1].append(wrap);
        tr.append(...cells);
        this.leaderboardBodyEl.append(tr);
        entry = rows[i] = { tr, cells, dot, flag, label, diplomacy, factionId: null };
        const open = (x, y) => {
          try {
            if (entry.factionId == null || !this.lastSim?.canUseDiplomacyWith(entry.factionId)) return;
            this.openDiplomacy(entry.factionId, x, y, this.lastSim);
          } catch (error) {
            console.error('Nie udało się otworzyć Dyplomacji z rankingu.', error);
          }
        };
        tr.addEventListener('click', (event) => open(event.clientX, event.clientY));
        tr.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          const rect = tr.getBoundingClientRect();
          open(rect.right, rect.top);
        });
      }

      const row = i < top.length ? top[i] : playerRow;
      const { tr, cells, dot, flag, label, diplomacy } = entry;
      tr.hidden = false;
      const canOpen = !sim.hasMatchEnded() && sim.canUseDiplomacyWith(row.id);
      diplomacy.hidden = !canOpen;
      if (entry.factionId !== row.id) entry.factionId = row.id;
      if (canOpen && !tr.hasAttribute('tabindex')) tr.tabIndex = 0;
      else if (!canOpen && tr.hasAttribute('tabindex')) tr.removeAttribute('tabindex');
      const style = `lb-row${row.isPlayer ? ' is-player' : ''}${row.isAllied ? ' is-ally' : ''}${row.isTraitor ? ' is-traitor' : ''}${i >= top.length ? ' is-player-extra' : ''}${canOpen ? ' is-diplomacy-target' : ''}`;
      if (tr.className !== style) tr.className = style;
      const prefix = row.isAllied ? '★ ' : '';
      const suffix = row.isTraitor ? ' ☠' : '';
      const name = `${prefix}${this.playerNameOverrides?.get(row.id) ?? row.name}${suffix}`;
      if (label.textContent !== name) label.title = label.textContent = name;
      const design = row.type === 'player' ? this.playerFlagOverrides?.get(row.id) ?? row.flag : null;
      if (entry.flagName !== row.name || entry.flagDesign !== design || entry.flagType !== row.type) {
        const source = row.type === 'nation' ? nationalFlagSource(row.name)
          : row.type === 'player' ? playerFlagImageSource(design) : '';
        flag.hidden = !source;
        dot.hidden = Boolean(source);
        if (source && flag.getAttribute('src') !== source) flag.src = source;
        entry.flagName = row.name;
        entry.flagDesign = design;
        entry.flagType = row.type;
      }
      if (entry.color !== row.colorHex) {
        entry.color = row.colorHex;
        dot.style.backgroundColor = row.colorHex;
      }
      setHudText(cells[0], String(row.rank));
      setHudText(cells[2], `${row.controlPct.toFixed(row.controlPct > 0 && row.controlPct < 0.1 ? 2 : 1)}%`);
      setHudText(cells[3], formatGold(row.gold));
      setHudText(cells[4], formatTroops(row.soldiers));
    }
    for (let i = size; i < rows.length; i += 1) rows[i].tr.hidden = true;
  }

  // --- Drzewko Badań ---

  toggleTechModal() {
    if (this.isTechModalOpen) {
      this.closeTechModal();
    } else {
      this.openTechModal();
    }
  }

  openTechModal() {
    this.closeDiplomacy();
    this.closeCityUpgradePopover();
    this.hideTooltip();
    this.isTechModalOpen = true;
    if (this.techModalEl) {
      this.techModalEl.hidden = false;
    }
    if (this.lastSim) {
      this.syncTechModal(this.lastSim);
    }
  }

  closeTechModal() {
    this.isTechModalOpen = false;
    if (this.techModalEl) {
      this.techModalEl.hidden = true;
    }
  }

  syncTechModal(sim) {
    if (!this.isTechModalOpen || !sim) return;
    const player = sim.getPlayerFaction();
    if (!player) return;

    const hasCapital = Boolean(player.capital);
    const totalPop = player.soldiers + player.workers;
    const cityCount = player.cities.length;

    if (this.techGoldEl) {
      setHudText(this.techGoldEl, `${formatGold(player.gold)} zł`);
    }
    if (this.techCapitalLockEl) {
      this.techCapitalLockEl.hidden = hasCapital;
    }

    for (const [techId, entry] of this.techNodeButtons.entries()) {
      const unlocked = player.techs.has(techId);
      const check = canUnlockTech(techId, player.techs, player.gold, hasCapital, totalPop, cityCount);
      const { node, btn, stateEl, costMeta } = entry;
      const price = `${formatGold(node.cost)} zł + ${Math.round(node.popCostPct * 100)}% ludności`;
      const prerequisite = TECH_NODES_BY_ID[node.requires]?.name;
      let requirement = '';
      if (check.reason === 'no-city') requirement = 'Wymaga 1 Miasta';
      if (check.reason === 'no-capital') requirement = 'Wymaga Stolicy';
      if (check.reason === 'missing-prerequisite') requirement = `Wymaga: ${prerequisite}`;
      btn.classList.toggle('is-unlocked', unlocked);
      btn.classList.toggle('is-affordable', check.ok);
      btn.classList.toggle('is-locked', Boolean(requirement));
      btn.disabled = !check.ok;

      setHudText(stateEl, unlocked ? '✓ Zbadane' : price);
      const feedback = requirement || (check.reason === 'insufficient-gold' ? 'Za mało złota'
        : check.reason === 'insufficient-pop' ? 'Za mało ludności' : '');
      setHudText(costMeta, feedback);
      costMeta.hidden = !feedback;
    }
  }

  // --- Popover ulepszania zwykłego Miasta do Dużego Miasta ---

  openCityUpgradePopover(city, clientX, clientY, sim) {
    this.openBuildingUpgradePopover(city, clientX, clientY, sim);
  }

  openBuildingUpgradePopover(building, clientX, clientY, sim) {
    if (!this.cityUpgradePopoverEl || !building || !sim) return;
    this.closeDiplomacy();
    this.closeTechModal();
    this.hideTooltip();
    const isFarm = building.type === 'farm';
    if (this.cityUpgDescEl) this.cityUpgDescEl.hidden = isFarm;
    if (this.farmUpgDescEl) this.farmUpgDescEl.hidden = !isFarm;
    this.openUpgradeCityId = isFarm ? null : building.id;
    this.openUpgradeFarmId = isFarm ? building.id : null;
    this.cityUpgradePopoverEl.setAttribute('aria-label', isFarm ? 'Rozbudowa Gospodarstwa' : 'Ulepszenie Miasta do Dużego Miasta');
    if (this.cityUpgBtn) this.cityUpgBtn.title = '';
    this.lastSim = sim;

    if (this.cityUpgFeedbackEl) {
      this.cityUpgFeedbackEl.textContent = '';
      this.cityUpgFeedbackEl.hidden = true;
    }

    this.cityUpgradePopoverEl.hidden = false;
    this.syncCityUpgradePopover(sim);

    const popW = 288;
    const popH = Math.max(175, this.cityUpgradePopoverEl.offsetHeight || 190);
    const margin = 12;
    const topSafe = 68;
    const bottomReserved = 210;
    let left = clientX + 12;
    let top = clientY - 24;
    if (left + popW > window.innerWidth - margin) {
      left = Math.max(margin, clientX - popW - 12);
    }
    const maxTop = Math.max(topSafe, window.innerHeight - popH - bottomReserved);
    if (top > maxTop) top = maxTop;
    if (top < topSafe) top = topSafe;

    this.cityUpgradePopoverEl.style.left = `${Math.round(left)}px`;
    this.cityUpgradePopoverEl.style.top = `${Math.round(top)}px`;
  }

  closeCityUpgradePopover() {
    this.openUpgradeCityId = null;
    this.openUpgradeFarmId = null;
    if (this.cityUpgradePopoverEl) {
      this.cityUpgradePopoverEl.hidden = true;
    }
  }

  isCityUpgradeOpen() {
    return this.openUpgradeCityId !== null || this.openUpgradeFarmId !== null;
  }

  syncCityUpgradePopover(sim) {
    if (this.openUpgradeFarmId !== null) {
      const { farm, cost, ok, converting, regenBonus, nextRegenBonus, extraSoldiers, extraWorkers, grainRoutes, message } = sim.getFarmUpgradeInfo(PLAYER_ID, this.openUpgradeFarmId);
      if (!farm) {
        this.closeCityUpgradePopover();
        return;
      }
      const levels = ['I', 'II', 'III'];
      if (this.cityUpgTitleEl) this.cityUpgTitleEl.textContent = `Gospodarstwo · Poz. ${levels[farm.level - 1]}`;
      setHudText(this.cityUpgLimitEl, `Regeneracja +${Math.round(regenBonus * 100)}% · żołnierze ${formatRate(extraSoldiers)} · pracownicy ${formatRate(extraWorkers)}`);
      const improvement = converting ? 'Fabryka zastąpi premię regeneracji.'
        : `Po ulepszeniu: +${Math.round(nextRegenBonus * 100)}% regeneracji.`;
      const grain = grainRoutes ? `Trasy zbożowe: ${grainRoutes}. Dostawa daje 14 zł i +15% wiosną.`
        : 'Zboże daje złoto po dostarczeniu koleją do Miasta.';
      setHudText(this.farmUpgDescEl, `${improvement} ${grain}`);
      if (this.cityUpgBtn) {
        const action = converting ? 'Przekształć w Fabrykę' : `Ulepsz do Poz. ${levels[farm.level]}`;
        this.cityUpgBtn.textContent = `${action} (${formatGold(cost)} zł)`;
        this.cityUpgBtn.disabled = !ok;
        this.cityUpgBtn.title = message ?? '';
      }
      if (this.cityUpgFeedbackEl) {
        this.cityUpgFeedbackEl.textContent = message ?? '';
        this.cityUpgFeedbackEl.hidden = ok;
      }
      return;
    }
    if (this.openUpgradeCityId == null || !this.cityUpgradePopoverEl || this.cityUpgradePopoverEl.hidden) {
      return;
    }
    const player = sim.getPlayerFaction();
    if (!player) {
      this.closeCityUpgradePopover();
      return;
    }
    const city = player.cities.find((c) => c.id === this.openUpgradeCityId);
    if (!city || city.isGrandCity) {
      this.closeCityUpgradePopover();
      return;
    }

    const check = sim.canUpgradeCityToGrandCity(PLAYER_ID, city.id);
    if (this.cityUpgTitleEl) this.cityUpgTitleEl.textContent = city.name || 'Miasto';
    if (this.cityUpgLimitEl) {
      const used = check.used ?? sim.countUpgradedGrandCities(player);
      const limit = check.limit ?? sim.getUpgradedGrandCityLimit(player);
      this.cityUpgLimitEl.textContent = `Limit Dużych Miast: ${used} / ${limit} (1 na 5.5% mapy)`;
    }
    if (this.cityUpgBtn) {
      const cost = check.cost ?? sim.getCityUpgradeCostForFaction(player);
      this.cityUpgBtn.textContent = check.ok
        ? `Ulepsz do Dużego Miasta (${formatGold(cost)} zł)`
        : check.reason === 'limit'
          ? 'Osiągnięto limit terytorialny'
          : `Wymagane ${formatGold(cost)} zł`;
      this.cityUpgBtn.disabled = !check.ok;
    }
  }

  // --- Panel Dyplomacji pod PPM ---

  openDiplomacy(nationId, clientX, clientY, sim, target = null) {
    if (!this.dipPopoverEl || !sim) return;
    if (!sim.canUseDiplomacyWith(nationId) || sim.hasMatchEnded()) return;

    if (this.mobileViewport.matches) this.setLeaderboardCollapsed(true);
    this.closeDiplomacy();
    this.closeTechModal();
    this.closeCityUpgradePopover();
    this.hideTooltip();
    this.openDiplomacyNationId = nationId;
    this.diplomacyMapTarget = target;
    this.mapTargetClientX = clientX;
    this.mapTargetClientY = clientY;
    this.lastSim = sim;

    if (this.dipFeedbackEl) {
      this.dipFeedbackEl.textContent = '';
      this.dipFeedbackEl.hidden = true;
    }

    this.dipPopoverEl.hidden = false;
    this.syncDiplomacyPopover(sim);

    // Ustaw pozycję blisko kursora PPM bez ucinania poza viewportem i ponad dolnym HUD/ofertami sojuszu
    const margin = 10;
    const popW = this.dipPopoverEl.offsetWidth || Math.min(308, window.innerWidth - margin * 2);
    const popH = this.dipPopoverEl.offsetHeight || 395;
    const height = window.visualViewport?.height ?? window.innerHeight;
    const maxTop = Math.max(margin, height - popH - margin);
    const topSafe = Math.min(58, maxTop);
    const maxLeft = Math.max(margin, window.innerWidth - popW - margin);
    const proposedLeft = clientX + 12 > maxLeft ? clientX - popW - 12 : clientX + 12;
    const left = Math.max(margin, Math.min(maxLeft, proposedLeft));
    const top = Math.max(topSafe, Math.min(maxTop, clientY - 24));
    this.dipPopoverEl.style.left = `${Math.round(left)}px`;
    this.dipPopoverEl.style.top = `${Math.round(top)}px`;
  }

  openAirPatrol(worldPos, clientX, clientY, sim, portId = null) {
    const point = { x: Math.floor(worldPos.x), y: Math.floor(worldPos.y) };
    this.openMapOrders(point, portId == null ? null : { portId }, clientX, clientY, sim);
  }

  openDefenseShipDeployment(worldPos, clientX, clientY, sim) {
    const order = { x: Math.floor(worldPos.x), y: Math.floor(worldPos.y) };
    this.openMapOrders(null, order, clientX, clientY, sim);
  }

  openMissileOrders(siloId, clientX, clientY, sim) {
    this.openMapOrders(null, null, clientX, clientY, sim, siloId);
  }

  openTargetOrders(target, clientX, clientY, sim) {
    this.openMapOrders(null, null, clientX, clientY, sim, null, target);
  }

  openMapOrders(point, order, clientX, clientY, sim, siloId = null, target = null) {
    if (!this.airPatrolPopoverEl) return;
    try {
      this.closeDiplomacy();
      this.closeTechModal();
      this.closeCityUpgradePopover();
      this.hideTooltip();
      this.airPatrolPoint = point;
      this.defenseShipOrder = order;
      this.missileSiloId = siloId;
      this.missileTarget = target;
      this.lastSim = sim;
      this.mapTargetClientX = clientX;
      this.mapTargetClientY = clientY;
      if (this.mapTargetNameEl) {
        this.mapTargetNameEl.hidden = !target;
        setHudText(this.mapTargetNameEl, target?.name ?? '');
      }
      if (this.mapTargetDiplomacyBtn) this.mapTargetDiplomacyBtn.hidden = !target || !sim.canUseDiplomacyWith(target.id);
      const label = target ? `Rozkazy · ${target.name}` : siloId !== null ? 'Silos rakietowy' : order?.portId != null ? 'Lotnictwo i Port' : point ? 'Lotnictwo' : 'Obrona wybrzeża';
      this.airPatrolPopoverEl.setAttribute('aria-label', label);
      this.syncAirPatrolPopover(sim);
      this.syncDefenseShipOrder(sim);
      this.syncMissileOrders(sim);
      this.airPatrolPopoverEl.hidden = false;
      const { offsetWidth, offsetHeight } = this.airPatrolPopoverEl;
      const left = Math.max(10, Math.min(clientX + 12, window.innerWidth - offsetWidth - 10));
      const top = Math.max(10, Math.min(clientY + 10, window.innerHeight - offsetHeight - 10));
      this.airPatrolPopoverEl.style.left = `${left}px`;
      this.airPatrolPopoverEl.style.top = `${top}px`;
    } catch (error) {
      this.closeDiplomacy();
      console.error('Nie udało się otworzyć menu rozkazów.', error);
    }
  }

  syncAirPatrolPopover(sim) {
    if (!this.airPatrolBtn || !this.airPatrolStatusEl) return;
    if (this.airDropBtn) this.airDropBtn.hidden = !this.airPatrolPoint || !sim.getPlayerFaction()?.airbases.length;
    this.airPatrolBtn.hidden = !this.airPatrolPoint;
    this.airPatrolStatusEl.hidden = !this.airPatrolPoint;
    if (!this.airPatrolPoint) return;
    const { x, y } = this.airPatrolPoint;
    const dispatch = sim.getPatrolDispatch(PLAYER_ID, x, y);
    this.airPatrolBtn.disabled = !dispatch.ok;
    this.airPatrolStatusEl.textContent = dispatch.ok ? `Utrzymanie samolotu: ${PLANE_UPKEEP_PER_SEC} zł/s` : dispatch.message;
  }

  syncDefenseShipOrder(sim) {
    const order = this.defenseShipOrder;
    if (!this.defenseShipBtn || !this.defenseShipStatusEl) return;
    this.defenseShipBtn.hidden = !order;
    this.defenseShipStatusEl.hidden = !order;
    if (!order) return;

    const building = order.portId != null;
    const check = building ? sim.naval.getDefenseShipBuild(sim, PLAYER_ID, order.portId)
      : sim.naval.getDefenseShipDeployment(sim, PLAYER_ID, order.x, order.y);
    this.defenseShipBtn.textContent = building ? `Zbuduj okręt (${formatGold(check.cost ?? DEFENSE_SHIP_COST)} zł)` : 'Wyznacz patrol';
    this.defenseShipBtn.disabled = !check.ok;
    const summary = building ? `Okręty w tym Porcie: ${check.count}/${MAX_SHIPS_PER_PORT}` : `Patrol tego akwenu · utrzymanie ${DEFENSE_SHIP_UPKEEP} zł/s`;
    const status = check.ok ? (order.feedback ?? summary) : check.message;
    if (this.defenseShipStatusEl.textContent !== status) this.defenseShipStatusEl.textContent = status;
  }

  getMissileOrder(sim, type) {
    if (!sim) return { ok: false };
    if (this.missileSiloId !== null) return sim.getMissileLaunchInfo(PLAYER_ID, this.missileSiloId, type);
    const target = this.missileTarget;
    if (!target) return { ok: false };
    if (sim.getFactionAt(target.x, target.y)?.id !== target.id ||
        sim.diplomacy.isAllied(PLAYER_ID, target.id, sim.elapsedSeconds)) {
      return { ok: false, message: 'Cel przestał być wrogim terytorium.' };
    }
    let best = null;
    let distance = Infinity;
    let unavailable = { ok: false, message: 'Zbuduj Silos rakietowy.' };
    for (const silo of sim.getPlayerFaction()?.silos ?? []) {
      const check = sim.getMissileLaunchInfo(PLAYER_ID, silo.id, type);
      if (!check.ok) {
        if (!unavailable.cooldown || check.cooldown) unavailable = check;
        continue;
      }
      const next = (silo.x - target.x) ** 2 + (silo.y - target.y) ** 2;
      if (next < distance) {
        best = check;
        distance = next;
      }
    }
    return best ?? unavailable;
  }

  syncMissileOrders(sim) {
    const open = this.missileSiloId !== null || this.missileTarget !== null;
    for (const btn of this.missileOrderButtons) btn.hidden = !open;
    if (this.missileOrderStatusEl) this.missileOrderStatusEl.hidden = !open;
    if (!open) return;
    let available = false;
    let blockage = '';
    for (const btn of this.missileOrderButtons) {
      const type = btn.dataset.missileType;
      const check = this.getMissileOrder(sim, type);
      const label = `${NUKE_NAMES[type]} (${formatGold(NUKE_COSTS[type])} zł)`;
      setHudText(btn, check.cooldown ? `${label} · ⏳ ${check.cooldown} s` : label);
      btn.disabled = !check.ok;
      btn.title = check.message ?? '';
      available ||= check.ok;
      if (!blockage) blockage = check.message ?? '';
    }
    setHudText(this.missileOrderStatusEl, available ? 'Wybierz ładunek, a potem potwierdź strzał.' : blockage);
  }

  syncMissileAim(order) {
    if (!this.missileConfirmBtn) return;
    this.missileConfirmBtn.hidden = !order;
    this.missileConfirmBtn.disabled = !order?.target;
  }

  closeDiplomacy() {
    this.openDiplomacyNationId = null;
    this.diplomacyMapTarget = null;
    this.airPatrolPoint = null;
    this.defenseShipOrder = null;
    this.missileSiloId = null;
    this.missileTarget = null;
    if (this.airPatrolPopoverEl) this.airPatrolPopoverEl.hidden = true;
    if (this.dipPopoverEl) {
      this.dipPopoverEl.hidden = true;
    }
  }

  isDiplomacyOpen() {
    return this.openDiplomacyNationId !== null || this.airPatrolPoint !== null || this.defenseShipOrder !== null || this.missileSiloId !== null || this.missileTarget !== null;
  }

  setDiplomacyFeedback(msg, tone = 'ok') {
    if (!this.dipFeedbackEl) return;
    this.dipFeedbackEl.textContent = msg;
    this.dipFeedbackEl.className = `dip-feedback is-${tone}`;
    this.dipFeedbackEl.hidden = !msg;
  }

  applyFlagStyle(el, flagColors, fallbackHex, name) {
    if (!el) return;
    const source = nationalFlagSource(name);
    if (source) {
      el.style.background = `center / 100% 100% no-repeat url("${source}")`;
      return;
    }
    const colors = flagColors && flagColors.length >= 3
      ? flagColors
      : [fallbackHex || '#3b82f6', '#f8fafc', fallbackHex || '#1d4ed8'];
    el.style.background = `linear-gradient(180deg, ${colors[0]} 0 33.3%, ${colors[1]} 33.3% 66.6%, ${colors[2]} 66.6% 100%)`;
  }

  applyFactionFlag(el, faction) {
    if (!el) return;
    if (faction.type === 'player') {
      const design = this.playerFlagOverrides?.get(faction.id) ?? faction.flag;
      const source = playerFlagImageSource(design);
      if (source) {
        el.style.background = `center / 100% 100% no-repeat url("${source}")`;
        return;
      }
    }
    this.applyFlagStyle(el, faction.flagColors, faction.colorHex, faction.type === 'nation' ? faction.name : '');
  }

  syncDiplomacySliderPreviews(sim) {
    const player = sim.getPlayerFaction();
    if (!player) return;

    if (this.dipTroopsSlider && this.dipTroopsPreview) {
      const pct = (Number(this.dipTroopsSlider.value) || 25) / 100;
      const target = sim.factions.get(this.openDiplomacyNationId);
      const amt = sim.getTroopGiftAmount(player, target, pct);
      this.dipTroopsPreview.textContent = `${Math.round(pct * 100)}% (${formatTroops(amt)})`;
      if (this.dipSendTroopsBtn) this.dipSendTroopsBtn.disabled = amt < 25;
    }

    if (this.dipGoldSlider && this.dipGoldPreview) {
      const pct = (Number(this.dipGoldSlider.value) || 25) / 100;
      const amt = Math.floor(player.gold * pct);
      this.dipGoldPreview.textContent = `${Math.round(pct * 100)}% (${formatGold(amt)} zł)`;
      if (this.dipSendGoldBtn) this.dipSendGoldBtn.disabled = amt < 20;
    }
  }

  syncDiplomacyPopover(sim) {
    if (this.openDiplomacyNationId == null || !this.dipPopoverEl || this.dipPopoverEl.hidden) {
      return;
    }
    const nation = sim.factions.get(this.openDiplomacyNationId);
    if (!sim.canUseDiplomacyWith(nation?.id)) {
      this.closeDiplomacy();
      return;
    }

    const name = this.playerNameOverrides?.get(nation.id) ?? nation.name;
    this.applyFactionFlag(this.dipFlagEl, nation);
    setHudText(this.dipNameEl, name);
    if (this.dipArmyEl) {
      const pct = sim.getFactionControlPercent(nation).toFixed(1);
      this.dipArmyEl.textContent = `Armia: ${formatTroops(nation.soldiers)} · ${pct}% mapy`;
    }

    const rel = sim.diplomacy.getRelation(PLAYER_ID, nation.id);
    const isAllied = sim.diplomacy.isAllied(PLAYER_ID, nation.id, sim.elapsedSeconds);
    if (this.dipMissileOrdersBtn) {
      const target = this.diplomacyMapTarget;
      this.dipMissileOrdersBtn.hidden = !target || isAllied || sim.getFactionAt(target.x, target.y)?.id !== nation.id;
    }
    const remSec = sim.diplomacy.getAllianceRemaining(PLAYER_ID, nation.id, sim.elapsedSeconds);
    const isNationTraitor = sim.diplomacy.isTraitor(nation.id, sim.elapsedSeconds);
    const traitorLeft = Math.ceil(sim.diplomacy.getTraitorRemaining(nation.id, sim.elapsedSeconds));

    if (this.dipStatusEl) {
      if (isAllied) {
        this.dipStatusEl.textContent = `Sojusznik — pozostało ${formatAllianceTimer(remSec)}`;
        this.dipStatusEl.className = 'dip-status-text is-ally';
      } else if (rel.status === 'war') {
        this.dipStatusEl.textContent = 'W stanie wojny';
        this.dipStatusEl.className = 'dip-status-text is-war';
      } else {
        this.dipStatusEl.textContent = 'Neutralna';
        this.dipStatusEl.className = 'dip-status-text is-neutral';
      }
    }

    if (this.dipTraitorBadgeEl) {
      this.dipTraitorBadgeEl.hidden = !isNationTraitor;
      if (isNationTraitor) {
        this.dipTraitorBadgeEl.textContent = `☠ Zdrajca ${traitorLeft}s`;
      }
    }

    if (this.dipAttitudeEl) {
      const label = sim.diplomacy.getAttitudeLabel(rel.attitude);
      this.dipAttitudeEl.textContent = label;
      this.dipAttitudeEl.className = `dip-attitude-badge is-${
        rel.attitude >= 15 ? 'friendly' : rel.attitude > -20 ? 'neutral' : 'hostile'
      }`;
    }

    if (this.dipAllianceBtn) {
      const pending = sim.diplomacy.pendingOffers.some((offer) => offer.fromPlayer &&
        ((offer.fromId === PLAYER_ID && offer.toId === nation.id) || (offer.fromId === nation.id && offer.toId === PLAYER_ID)));
      setHudText(this.dipAllianceBtn, isAllied ? 'Zerwij Sojusz (☠ 30s)'
        : pending ? 'Propozycja w toku' : 'Sojusz (5 min)');
      this.dipAllianceBtn.disabled = pending && !isAllied;
      this.dipAllianceBtn.classList.toggle('is-danger', isAllied);
    }

    if (this.dipEmbargoBtn) {
      const hasEmbargo = sim.diplomacy.hasEmbargo(PLAYER_ID, nation.id);
      this.dipEmbargoBtn.setAttribute('aria-pressed', hasEmbargo ? 'true' : 'false');
      this.dipEmbargoBtn.classList.toggle('is-active', hasEmbargo);
      this.dipEmbargoBtn.textContent = hasEmbargo ? '🚫 Embargo wł.' : '🚫 Embargo';
      this.dipEmbargoBtn.title = rel.status === 'war'
        ? 'Wojna blokuje handel także po zniesieniu embarga.'
        : sim.diplomacy.hasEmbargo(nation.id, PLAYER_ID)
          ? 'Handel blokuje również embargo drugiej strony.'
          : 'Blokuje pociągi i statki handlowe między wami.';
    }

    if (this.dipQcAttackBtn && typeof sim.findSuggestedCoopTarget === 'function') {
      const target = sim.findSuggestedCoopTarget(nation.id);
      const label = target ? `Zaatakujmy ${target.name}` : 'Zaatakujmy';
      setHudText(this.dipQcAttackBtn, label);
      this.dipQcAttackBtn.title = target ? label : 'Brak wspólnego celu';
      this.dipQcAttackBtn.dataset.targetId = target ? String(target.id) : '';
    }

    this.syncDiplomacySliderPreviews(sim);
  }

  // --- Taktyczny Tooltip pod kursorem ---

  updateTacticalTooltip(sim, faction, terrainType, clientX, clientY, placementMode, hoverContext = null) {
    if (
      !this.tooltipEl ||
      !sim ||
      !sim.active ||
      this.isTechModalOpen ||
      this.isDiplomacyOpen() ||
      this.isCityUpgradeOpen() ||
      placementMode !== 'none' ||
      (terrainType === 0 && !hoverContext)
    ) {
      this.hideTooltip();
      return;
    }

    const player = sim.getPlayerFaction();
    const sendAmt = player ? Math.floor(player.soldiers * sim.sendPercent) : 0;

    if (hoverContext && hoverContext.kind === 'fort') {
      const { fort, owner } = hoverContext;
      if (this.ttFlagEl) this.ttFlagEl.hidden = true;
      if (this.ttNameEl) this.ttNameEl.textContent = `Fort (${owner.name})`;
      if (this.ttTypeEl) {
        this.ttTypeEl.textContent = owner.id === PLAYER_ID ? 'Własny Fort' : 'Obrona';
        this.ttTypeEl.className = `tt-type-tag is-${owner.id === PLAYER_ID ? 'player' : 'nation'}`;
      }
      if (this.ttStatsEl) {
        const stopped = formatTroops(Math.round(fort.enemiesStopped || 0));
        this.ttStatsEl.textContent = `🛡 Powstrzymano wrogów: ${stopped} · −50% tempa wroga`;
      }
      if (this.ttHintLmbEl) {
        this.ttHintLmbEl.hidden = owner.id === PLAYER_ID;
        this.ttHintLmbEl.textContent = `LPM: Atakuj siłą ${formatTroops(sendAmt)}`;
      }
      if (this.ttHintRmbEl) this.ttHintRmbEl.hidden = true;
    } else if (hoverContext && hoverContext.kind === 'historicalCity') {
      const { cap, owner } = hoverContext;
      const isGarrison = owner && owner.type === 'garrison';
      if (this.ttFlagEl) this.ttFlagEl.hidden = true;
      if (this.ttNameEl) {
        this.ttNameEl.textContent = isGarrison ? `Garnizon: ${cap.name}` : `Duże Miasto: ${cap.name}`;
      }
      if (this.ttTypeEl) {
        this.ttTypeEl.textContent = isGarrison ? 'Garnizon' : 'Duże Miasto';
        this.ttTypeEl.className = `tt-type-tag is-${isGarrison ? 'garrison' : owner?.id === PLAYER_ID ? 'player' : 'nation'}`;
      }
      if (this.ttStatsEl) {
        const bonusTxt = cap.cityBonusLabel ? `${cap.cityBonusLabel}` : '+3% premia';
        if (isGarrison) {
          const stopped = formatTroops(Math.round(owner.enemiesStopped || 0));
          this.ttStatsEl.textContent = `Armia: ${formatTroops(owner.soldiers)} · Premia: ${bonusTxt} · 🛡 ${stopped}`;
        } else {
          this.ttStatsEl.textContent = `${bonusTxt} · 2.75× maxPop · zasoby ×1.5`;
        }
      }
      if (this.ttHintLmbEl) {
        const isOwn = owner && owner.id === PLAYER_ID;
        this.ttHintLmbEl.hidden = Boolean(isOwn);
        this.ttHintLmbEl.textContent = `LPM: Atakuj siłą ${formatTroops(sendAmt)}`;
      }
      if (this.ttHintRmbEl) this.ttHintRmbEl.hidden = true;
    } else if (hoverContext && hoverContext.kind === 'city') {
      const { city, owner } = hoverContext;
      if (this.ttFlagEl) this.ttFlagEl.hidden = true;
      if (this.ttNameEl) this.ttNameEl.textContent = city.name || 'Miasto';
      if (this.ttTypeEl) {
        this.ttTypeEl.textContent = city.isGrandCity ? 'Duże Miasto' : 'Miasto';
        this.ttTypeEl.className = `tt-type-tag is-${owner.id === PLAYER_ID ? 'player' : 'nation'}`;
      }
      if (this.ttStatsEl) {
        this.ttStatsEl.textContent = city.isGrandCity
          ? 'Ulepszona metropolia · 2.75× pop · zasoby ×1.5'
          : 'Stacja kolejowa · +2.4K bazowej populacji';
      }
      if (this.ttHintLmbEl) {
        if (owner.id === PLAYER_ID && !city.isGrandCity) {
          this.ttHintLmbEl.textContent = 'LPM: Ulepsz do Dużego Miasta';
          this.ttHintLmbEl.hidden = false;
        } else if (owner.id !== PLAYER_ID) {
          this.ttHintLmbEl.textContent = `LPM: Atakuj siłą ${formatTroops(sendAmt)}`;
          this.ttHintLmbEl.hidden = false;
        } else {
          this.ttHintLmbEl.hidden = true;
        }
      }
      if (this.ttHintRmbEl) this.ttHintRmbEl.hidden = true;
    } else if (!faction) {
      if (this.ttFlagEl) this.ttFlagEl.hidden = true;
      if (this.ttNameEl) this.ttNameEl.textContent = terrainType === 3 ? 'Wyżyny neutralne' : 'Teren neutralny';
      if (this.ttTypeEl) {
        this.ttTypeEl.textContent = terrainType === 3 ? 'Trudny teren' : 'Wolny ląd';
        this.ttTypeEl.className = 'tt-type-tag is-neutral';
      }
      if (this.ttStatsEl) this.ttStatsEl.textContent = 'Brak garnizonu · Niski koszt ekspansji';
      if (this.ttHintLmbEl) {
        this.ttHintLmbEl.textContent = `LPM: Ekspansja siłą ${formatTroops(sendAmt)}`;
        this.ttHintLmbEl.hidden = false;
      }
      if (this.ttHintRmbEl) this.ttHintRmbEl.hidden = true;
    } else if (faction.id === PLAYER_ID) {
      if (this.ttFlagEl) this.ttFlagEl.hidden = true;
      if (this.ttNameEl) this.ttNameEl.textContent = `${faction.name} (Ty)`;
      if (this.ttTypeEl) {
        this.ttTypeEl.textContent = 'Własne';
        this.ttTypeEl.className = 'tt-type-tag is-player';
      }
      if (this.ttStatsEl) {
        this.ttStatsEl.textContent = `Armia: ${formatTroops(faction.soldiers)} · ${sim.getFactionControlPercent(faction).toFixed(1)}% mapy`;
      }
      if (this.ttHintLmbEl) this.ttHintLmbEl.hidden = true;
      if (this.ttHintRmbEl) this.ttHintRmbEl.hidden = true;
    } else {
      const isNation = faction.type === 'nation';
      const isOtherPlayer = faction.type === 'player';
      const isGarrison = faction.type === 'garrison';
      const isResourceGuard = faction.type === 'resource_guard';
      const isAllied =
        (isNation || isOtherPlayer) && sim.diplomacy.isAllied(PLAYER_ID, faction.id, sim.elapsedSeconds);
      if (this.ttFlagEl) {
        this.ttFlagEl.hidden = !isNation && !isOtherPlayer;
        if (isNation || isOtherPlayer) this.applyFactionFlag(this.ttFlagEl, faction);
      }
      if (this.ttNameEl) this.ttNameEl.textContent = faction.name;
      if (this.ttTypeEl) {
        this.ttTypeEl.textContent = isAllied
          ? 'Sojusznik'
          : isNation
            ? 'Nacja'
            : isOtherPlayer ? 'Gracz' : isGarrison
              ? 'Garnizon'
              : isResourceGuard ? 'Posterunek' : 'Bot';
        this.ttTypeEl.className = `tt-type-tag is-${
          isAllied ? 'ally' : isNation ? 'nation' : isOtherPlayer ? 'player' : (isGarrison || isResourceGuard) ? 'garrison' : 'bot'
        }`;
      }
      if (this.ttStatsEl) {
        if (isResourceGuard) {
          this.ttStatsEl.textContent = `Załoga: ${formatTroops(faction.soldiers)}`;
        } else if (isGarrison) {
          const stopped = formatTroops(Math.round(faction.enemiesStopped || 0));
          const bonusTxt = faction.historicalCity?.cityBonusLabel
            ? ` · ${faction.historicalCity.cityBonusLabel}`
            : '';
          this.ttStatsEl.textContent = `Armia: ${formatTroops(faction.soldiers)} · 🛡 ${stopped}${bonusTxt}`;
        } else {
          const rawPct = sim.getFactionControlPercent(faction);
          const pct = rawPct > 0 && rawPct < 0.1 ? rawPct.toFixed(2) : rawPct.toFixed(1);
          this.ttStatsEl.textContent = `Armia: ${formatTroops(faction.soldiers)} · ${pct}% mapy`;
        }
      }
      if (this.ttHintLmbEl) {
        if (isAllied) {
          this.ttHintLmbEl.textContent = 'Sojusznik — atak zablokowany';
        } else {
          this.ttHintLmbEl.textContent = `LPM: Atakuj siłą ${formatTroops(sendAmt)}`;
        }
        this.ttHintLmbEl.hidden = false;
      }
      if (this.ttHintRmbEl) {
        this.ttHintRmbEl.textContent = 'PPM: Dyplomacja';
        this.ttHintRmbEl.hidden = !sim.canUseDiplomacyWith(faction.id);
      }
    }

    if (this.spectating) {
      if (this.ttHintLmbEl) this.ttHintLmbEl.hidden = true;
      if (this.ttHintRmbEl) this.ttHintRmbEl.hidden = true;
    }

    this.tooltipEl.hidden = false;
    const tipW = this.tooltipEl.offsetWidth || 210;
    const tipH = this.tooltipEl.offsetHeight || 72;
    let left = clientX + 16;
    let top = clientY + 14;
    if (left + tipW > window.innerWidth - 10) left = Math.max(10, clientX - tipW - 14);
    if (top + tipH > window.innerHeight - 10) top = Math.max(10, clientY - tipH - 12);
    this.tooltipEl.style.left = `${Math.round(left)}px`;
    this.tooltipEl.style.top = `${Math.round(top)}px`;
  }

  setReactionPanelOpen(open) {
    try {
      if (!this.reactionPanel || !this.reactionToggle) return;
      this.reactionPanel.hidden = !open;
      this.reactionToggle.setAttribute('aria-expanded', String(open));
      if (this.reactionStatus) this.reactionStatus.hidden = true;
      if (open) this.syncReactionPanel(this.lastSim);
    } catch (error) {
      console.error('Nie udało się przełączyć panelu reakcji.', error);
    }
  }

  sendReaction(recipient, kind, target = null) {
    try {
      const result = this.callbacks.onQuickChat(recipient, kind, target);
      if (!this.reactionStatus) return;
      setHudText(this.reactionStatus, result?.message ?? (result?.ok ? 'Wysłano.' : 'Nie udało się wysłać.'));
      this.reactionStatus.hidden = false;
    } catch (error) {
      console.error('Nie udało się wysłać reakcji.', error);
    }
  }

  syncReactionPanel(sim) {
    const select = this.reactionAlly;
    if (!sim || !select || !this.reactionPanel || this.reactionPanel.hidden) return;
    const allies = [];
    for (const faction of sim.factions.values()) {
      if (sim.canUseDiplomacyWith(faction.id) && sim.diplomacy.isAllied(PLAYER_ID, faction.id, sim.elapsedSeconds)) {
        allies.push(faction);
      }
    }
    const key = JSON.stringify(allies.map(({ id, name }) => [id, name]));
    if (key !== this.reactionAlliesKey) {
      const chosen = select.value;
      select.replaceChildren(new Option(allies.length ? 'Wybierz sojusznika' : 'Brak sojuszników', ''));
      for (const faction of allies) select.add(new Option(faction.name, String(faction.id)));
      if (allies.some(({ id }) => String(id) === chosen)) select.value = chosen;
      else if (allies.length === 1) select.value = String(allies[0].id);
      select.disabled = !allies.length;
      this.reactionAlliesKey = key;
    }
    const recipient = Number(select.value);
    const enemy = recipient ? sim.findSuggestedCoopTarget(recipient) : null;
    const remaining = (sim.getPlayerFaction()?.nextEmoteTick ?? 0) - sim.simTickCount;
    for (const button of this.reactionEmotes) button.disabled = remaining > 0;
    for (const button of this.reactionCommands) {
      const attack = button.dataset.mapCommand === 'attack';
      button.disabled = !recipient || (attack && !enemy);
      if (attack) setHudText(button, enemy ? `Zaatakujmy ${enemy.name}` : 'Zaatakujmy…');
    }
  }

  openSiteCard(site, sim, attack, isCapital = false) {
    if (!this.siteCardEl) return;
    this.siteCard = { site, attack, isCapital };
    this.siteCardError.hidden = true;
    this.siteCardEl.hidden = false;
    this.hideTooltip();
    this.syncSiteCard(sim);
  }

  closeSiteCard() {
    this.siteCard = null;
    if (this.siteCardEl) this.siteCardEl.hidden = true;
  }

  syncSiteCard(sim) {
    if (!this.siteCard || !this.siteCardEl || this.siteCardEl.hidden) return;
    const { site, isCapital } = this.siteCard;
    const owner = sim.getFactionAt(site.x, site.y);
    const seconds = sim.getIntegrationSeconds(site);
    const defense = isCapital ? 0 : sim.getResourceDefense(site);
    const player = sim.getPlayerFaction();
    const own = owner?.id === player?.id;
    const amount = Math.floor((player?.soldiers ?? 0) * sim.sendPercent);
    const name = isCapital ? site.name ?? 'Stolica' : site.type === 'oil' ? 'Ropa'
      : site.type === 'gold' ? 'Kopalnia złota' : 'Kopalnia węgla';
    setHudText(this.siteCardTitle, name);
    const capacity = RESOURCE_FACTORY_LIMIT[site.type];
    const supply = capacity ? ` · Fabryki z dostawą ${sim.railways.getResourceConnectionCount(site.x, site.y, site.type)}/${capacity}` : '';
    setHudText(this.siteCardBonus, isCapital ? (site.cityBonusLabel || 'Premia Dużego Miasta')
      : `+${RES_INCOME[site.type]} złota/s${supply}`);
    setHudText(this.siteCardDefense, defense ? `Minimalna fala: ${Math.max(25, defense)} żołnierzy · koszt dojścia zależy od frontu` : '');
    setHudText(this.siteCardStatus, seconds ? `Integracja z państwem: ${seconds}s` : own ? 'Premia aktywna' : '');
    this.siteCardAttack.hidden = own;
    this.siteCardAttack.disabled = amount < Math.max(25, defense);
    setHudText(this.siteCardAttack, `Wyślij falę ataku (${formatTroops(amount)})`);
  }

  hideTooltip() {
    if (this.tooltipEl) this.tooltipEl.hidden = true;
  }

  // --- Modal Zwycięstwa / Porażki ---

  setSpectating(active) {
    this.spectating = active;
    this.gameHud?.classList.toggle('is-spectating', active);
    if (this.reactionWrap) this.reactionWrap.hidden = active || document.body.dataset.state !== 'running';
    if (active) this.setReactionPanelOpen(false);
    if (active && this.endgameModalEl) this.endgameModalEl.hidden = true;
  }

  showEndgameModal(sim) {
    if (!this.endgameModalEl || sim.matchResult === 'none') return;
    const canSpectate = sim.isPlayerEliminated() && !sim.onlineFinished;
    const resultKey = `${sim.matchResult}:${canSpectate}`;
    if (this.shownEndgameResult === resultKey) return;
    this.shownEndgameResult = resultKey;
    if (this.endgameSpectateBtn) this.endgameSpectateBtn.hidden = !canSpectate;
    if (this.endgameReplayBtn) this.endgameReplayBtn.hidden = Boolean(sim.onlinePlayerCount);
    if (this.endgameLobbyBtn) this.endgameLobbyBtn.hidden = Boolean(sim.onlinePlayerCount);

    this.closeTechModal();
    this.closeDiplomacy();
    this.hideTooltip();

    const isVictory = sim.matchResult === 'victory';
    if (this.endgameBadgeEl) {
      this.endgameBadgeEl.textContent = isVictory ? 'DOMINACJA ŚWIATOWA' : 'KONIEC KAMPANII';
      this.endgameBadgeEl.className = `endgame-badge is-${isVictory ? 'victory' : 'defeat'}`;
    }
    if (this.endgameTitleEl) {
      this.endgameTitleEl.textContent = isVictory ? 'Zwycięstwo!' : 'Porażka';
    }
    if (this.endgameSubtitleEl) {
      this.endgameSubtitleEl.textContent = isVictory
        ? sim.getFactionControlPercent(sim.getPlayerFaction()) >= VICTORY_LAND_PERCENT
          ? `Opanowałeś co najmniej ${VICTORY_LAND_PERCENT}% lądu na mapie ${sim.mapData?.config?.name || ''}.`
          : 'Twoja frakcja przetrwała jako ostatnia.'
        : canSpectate
          ? 'Twoje ostatnie terytorium zostało podbite. Pozostali gracze nadal walczą.'
          : sim.onlineFinished && sim.onlineWinner
            ? `Wygrywa ${sim.factions.get(sim.onlineWinner)?.name ?? 'inna frakcja'}.`
            : 'Twoje ostatnie terytorium zostało podbite przez przeciwników.';
    }

    if (this.endgameStatsEl) {
      const enemiesConquered =
        (sim.stats.botsConquered || 0) +
        (sim.stats.nationsConquered || 0) +
        (sim.stats.garrisonsConquered || 0);
      const peakTilesVal = Math.max(sim.stats.peakTiles || 0, sim.getPlayerFaction()?.peakTiles || 0);
      const items = [
        ['Czas gry', formatMatchTime(sim.elapsedSeconds)],
        ['Podbici przeciwnicy', String(enemiesConquered)],
        ['Łącznie zarobione złoto', `${formatGold(sim.stats.totalGoldEarned || 0)} zł`],
        ['Maks. zajęte pola', `${formatTroops(peakTilesVal)} (${(sim.stats.peakControlPct || 0).toFixed(1)}%)`],
        ['Wykonane ataki', String(sim.stats.attacksLaunched || 0)],
        ['Postawione budynki', String(sim.stats.buildingsBuilt || 0)],
      ];
      this.endgameStatsEl.innerHTML = '';
      for (const [label, val] of items) {
        const cell = document.createElement('div');
        cell.className = 'endgame-stat-item';
        const l = document.createElement('span');
        l.className = 'endgame-stat-label';
        l.textContent = label;
        const v = document.createElement('span');
        v.className = 'endgame-stat-value';
        v.textContent = val;
        cell.append(l, v);
        this.endgameStatsEl.appendChild(cell);
      }
    }

    this.endgameModalEl.hidden = false;
    try {
      this.callbacks.onSound?.(isVictory ? 'victory' : 'defeat');
    } catch {
      // Dźwięk nie wpływa na ekran wyników.
    }
    (canSpectate ? this.endgameSpectateBtn : sim.onlinePlayerCount ? this.endgameMenuBtn : this.endgameReplayBtn)?.focus();
  }

  hideEndgameModal() {
    if (this.endgameModalEl) {
      this.endgameModalEl.hidden = true;
    }
    this.endgameStatsEl?.replaceChildren();
    this.shownEndgameResult = 'none';
  }

  /**
   * Synchronizuje cały HUD ze stanem symulacji (throttling ~5 Hz = 200 ms, lub natychmiast przy `force = true`).
   * @param {import('./simulation.js').GameSimulation} sim
   * @param {'none' | 'city' | 'fort' | 'factory' | 'farm' | 'port' | 'capital' | 'mine' | 'militaryBase' | 'airbase' | 'radar' | 'silo' | 'sam' | 'airdrop' | 'missile'} placementMode
   * @param {boolean} [force=false]
   */
  sync(sim, placementMode = 'none', force = false) {
    try {
      this.syncDom(sim, placementMode, force);
    } catch (error) {
      console.error('Nie udało się zaktualizować HUD-u.', error);
    }
  }

  syncDom(sim, placementMode, force) {
    if (!sim || !sim.active) return;
    this.lastSim = sim;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (
      !force &&
      placementMode === this.lastPlacementMode &&
      sim.paused === this.lastPaused &&
      sim.matchResult === this.lastDomMatchResult && sim.onlineFinished === this.lastDomOnlineFinished &&
      nowMs - this.lastDomSyncMs < HUD_SYNC_INTERVAL_MS
    ) {
      return;
    }
    this.lastDomSyncMs = nowMs;
    this.lastDomMatchResult = sim.matchResult;
    this.lastDomOnlineFinished = sim.onlineFinished;

    const player = sim.getPlayerFaction();
    if (!player) return;

    // 1. Czas meczu + Pauza + dyskretny wskaźnik prędkości
    const timerText = formatMatchTime(sim.elapsedSeconds);
    if (this.matchTimerEl && timerText !== this.lastTimerText) {
      this.lastTimerText = timerText;
      setHudText(this.matchTimerEl, timerText);
    }
    const season = sim.season;
    const seasonId = season?.id ?? null;
    if (this.matchSeasonEl && seasonId !== this.lastSeasonId) {
      this.lastSeasonId = seasonId;
      this.matchSeasonEl.hidden = !season;
      if (season) {
        const description = `${season.name} · ${season.tooltip}`;
        setHudText(this.matchSeasonEl, season.icon);
        this.matchSeasonEl.title = description;
        this.matchSeasonEl.setAttribute('aria-label', description);
      }
    }
    if (this.speedBadgeBtn) {
      const spdCfg = getGameSpeedConfig(sim.gameSpeed);
      if (this.speedBadgeBtn.textContent !== spdCfg.label) {
        setHudText(this.speedBadgeBtn, spdCfg.label);
      }
      if (this.speedDecBtn) {
        this.speedDecBtn.disabled = spdCfg.id === 'slow';
      }
      if (this.speedIncBtn) {
        this.speedIncBtn.disabled = spdCfg.id === 'ultra';
      }
    }
    if (this.pauseBtn && sim.paused !== this.lastPaused) {
      this.lastPaused = sim.paused;
      this.pauseBtn.setAttribute('aria-pressed', sim.paused ? 'true' : 'false');
      this.pauseBtn.title = sim.paused ? 'Wznów symulację (P)' : 'Pauza (P)';
      setHudText(this.pauseBtn, sim.paused ? '▶ Wznów' : '❚❚ Pauza');
    }

    try {
      const fmtPct = (value) => {
        if (value > 0 && value < 0.1) return value.toFixed(2);
        if (value < VICTORY_LAND_PERCENT && Number(value.toFixed(1)) >= VICTORY_LAND_PERCENT) {
          return (VICTORY_LAND_PERCENT - 0.1).toFixed(1);
        }
        return value.toFixed(1);
      };
      const leader = sim.getLeaderFaction();
      const playerPct = sim.getFactionControlPercent(player);
      const leaderPct = sim.getFactionControlPercent(leader);
      if (this.playerPctEl) setHudText(this.playerPctEl, `${fmtPct(playerPct)}%`);
      if (this.leaderTextEl) {
        const name = this.playerNameOverrides?.get(leader?.id) ?? leader?.name;
        setHudText(this.leaderTextEl, name ? `♛ ${name}` : '♛ Lider');
        if (this.leaderTextEl.title !== (name ?? '')) this.leaderTextEl.title = name ?? '';
      }
      if (this.leaderPctEl) setHudText(this.leaderPctEl, `${fmtPct(leaderPct)}% / ${VICTORY_LAND_PERCENT}%`);
      if (this.worldFillEl) {
        const transform = `scaleX(${Math.min(1, leaderPct / VICTORY_LAND_PERCENT)})`;
        if (this.worldFillEl.style.transform !== transform) this.worldFillEl.style.transform = transform;
        const color = leader?.colorHex ?? '';
        if (this.lastLeaderColor !== color) {
          this.lastLeaderColor = color;
          this.worldFillEl.style.background = color;
        }
      }
      const progress = String(Math.min(leaderPct, VICTORY_LAND_PERCENT));
      if (this.worldTrackEl && this.worldTrackEl.getAttribute('aria-valuenow') !== progress) {
        this.worldTrackEl.setAttribute('aria-valuenow', progress);
      }
    } catch (error) {
      console.warn('Nie udało się odświeżyć paska dominacji.', error);
    }
    if (this.shieldBadgeEl) {
      if (sim.spawnShieldRemaining > 0) {
        this.shieldBadgeEl.hidden = false;
        setHudText(this.shieldBadgeEl, `🛡 Ochrona: ${Math.ceil(sim.spawnShieldRemaining)}s`);
      } else {
        this.shieldBadgeEl.hidden = true;
      }
    }

    if (this.spectating) {
      this.syncLeaderboard(sim);
      this.syncEventLog(sim);
      if (sim.onlineFinished) this.showEndgameModal(sim);
      return;
    }

    // 3. Złoto i przychód/s
    if (this.goldValueEl) {
      setHudText(this.goldValueEl, formatGold(player.gold));
    }
    if (this.goldRateEl) {
      setHudText(this.goldRateEl, `(+${formatGold(Math.round(player.goldPerSec))}/s)`);
    }

    // 4. 4 Kafelki budynków z limitami terytorialnymi (X/Y)
    const cityCost = sim.getNextBuildingCost('city');
    const cityLimit = sim.getBuildingLimitForFaction(player, 'city');
    const canCity = player.gold >= cityCost && player.cities.length < cityLimit;
    if (this.buildCityBtn) {
      this.buildCityBtn.classList.toggle('is-affordable', canCity);
      this.buildCityBtn.classList.toggle('is-active-mode', placementMode === 'city');
      this.buildCityBtn.disabled = !canCity && placementMode !== 'city';
    }
    if (this.buildCityMetaEl) {
      setHudText(this.buildCityMetaEl, `${formatGold(cityCost)} zł · ${player.cities.length}/${cityLimit}`);
    }

    const fortCost = sim.getNextBuildingCost('fort');
    const fortLimit = sim.getBuildingLimitForFaction(player, 'fort');
    const fortLock = sim.getBuildingTechLock(player, 'fort');
    const canFort = !fortLock && player.gold >= fortCost && player.forts.length < fortLimit;
    if (this.buildFortBtn) {
      this.buildFortBtn.classList.toggle('is-affordable', canFort);
      this.buildFortBtn.classList.toggle('is-active-mode', placementMode === 'fort');
      this.buildFortBtn.disabled = !canFort && placementMode !== 'fort';
    }
    if (this.buildFortMetaEl) {
      setHudText(this.buildFortMetaEl, fortLock ?? `${formatGold(fortCost)} zł · ${player.forts.length}/${fortLimit}`);
    }

    const factoryCost = sim.getNextBuildingCost('factory');
    const factoryLimit = sim.getBuildingLimitForFaction(player, 'factory');
    const factoryCount = (player.factories || []).length;
    const factoryLock = sim.getBuildingTechLock(player, 'factory');
    const canFactory = !factoryLock && player.gold >= factoryCost && factoryCount < factoryLimit;
    const isFactoryMode = placementMode === 'factory';
    if (this.buildFactoryBtn) {
      this.buildFactoryBtn.classList.toggle('is-affordable', canFactory);
      this.buildFactoryBtn.classList.toggle('is-active-mode', isFactoryMode);
      this.buildFactoryBtn.disabled = !canFactory && !isFactoryMode;
      this.buildFactoryBtn.title = factoryLock ?? 'Dostawy kolejowe: do 1 Fabryki z Kopalni węgla i do 2 Fabryk ze złoża Ropy.';
    }
    if (this.buildFactoryMetaEl) {
      setHudText(this.buildFactoryMetaEl, factoryLock ?? `${formatGold(factoryCost)} zł · ${factoryCount}/${factoryLimit}`);
    }

    const capProg = sim.getCapitalProgress();
    if (this.foundCapitalBtn && this.foundCapitalMetaEl) {
      const titleEl = this.foundCapitalBtn.querySelector('.hud-action-title');
      if (capProg.founded && capProg.capital) {
        this.foundCapitalBtn.disabled = true;
        this.foundCapitalBtn.classList.remove('is-ready', 'is-active-mode');
        this.foundCapitalBtn.classList.add('is-founded');
        if (titleEl) titleEl.textContent = `★ ${capProg.capital.landmarkName}`;
        setHudText(this.foundCapitalMetaEl, 'Stolica aktywna');
      } else {
        this.foundCapitalBtn.classList.remove('is-founded');
        this.foundCapitalBtn.classList.toggle('is-ready', capProg.canFound);
        this.foundCapitalBtn.classList.toggle('is-active-mode', placementMode === 'capital');
        this.foundCapitalBtn.disabled = !capProg.canFound && placementMode !== 'capital';
        if (titleEl) titleEl.textContent = capProg.canFound ? 'Załóż Stolicę!' : 'Stolica';
        setHudText(this.foundCapitalMetaEl, sim.getBuildingTechLock(player, 'capital') ?? (capProg.canFound
          ? 'Gotowe — kliknij'
          : `${capProg.cities}/${capProg.reqCities}M · ${formatTroops(Math.min(capProg.tiles, capProg.reqTiles))}/${formatTroops(capProg.reqTiles)} · ${formatGold(capProg.reqGold)} zł`));
      }
    }

    const portCost = sim.getNextBuildingCost('port');
    const portLimit = sim.getBuildingLimitForFaction(player, 'port');
    const portCount = (player.ports || []).length;
    const hasPortTech = canBuildPort(player.techs);
    const canPort = hasPortTech && player.gold >= portCost && portCount < portLimit;
    if (this.buildPortBtn) {
      this.buildPortBtn.classList.toggle('is-locked-tech', !hasPortTech);
      this.buildPortBtn.classList.toggle('is-affordable', canPort);
      this.buildPortBtn.classList.toggle('is-active-mode', placementMode === 'port');
      this.buildPortBtn.disabled = !canPort && placementMode !== 'port';
      this.buildPortBtn.title = hasPortTech
        ? 'Zbuduj Port [5] (tylko na wybrzeżu: handel morski + +35% prędkości desantów)'
        : 'Odblokuj Port w sekcji Budynki w Badaniach [T] lub podbij startowy port szarego bota';
      if (portCount > 0) this.buildPortBtn.title += ' PPM na własnym Porcie: budowa okrętów obronnych.';
    }
    if (this.buildPortMetaEl) {
      setHudText(this.buildPortMetaEl, hasPortTech
        ? `${formatGold(portCost)} zł · ${portCount}/${portLimit}`
        : '🔒 Badania [T]');
    }

    if (this.buildMineBtn && this.buildMineMetaEl) {
      const cost = sim.getBuildingCostForFaction(player, 'mine');
      const limit = sim.getBuildingLimitForFaction(player, 'mine');
      const count = sim.getBuildingCountForFaction(player, 'mine');
      const lock = sim.getBuildingTechLock(player, 'mine');
      const canBuild = !lock && player.gold >= cost && count < limit;
      const isActive = placementMode === 'mine';
      this.buildMineBtn.classList.toggle('is-affordable', canBuild);
      this.buildMineBtn.classList.toggle('is-active-mode', isActive);
      this.buildMineBtn.title = lock ?? 'Wybuch zabiera 12% siły fali i spowalnia natarcie o 2,5 s.';
      this.buildMineBtn.disabled = !canBuild && !isActive;
      setHudText(this.buildMineMetaEl, lock ?? `${formatGold(cost)} zł · ${count}/${limit}`);
    }

    if (this.buildMilitaryBaseBtn && this.buildMilitaryBaseMetaEl) {
      const type = 'militaryBase';
      const cost = sim.getBuildingCostForFaction(player, type);
      const limit = sim.getBuildingLimitForFaction(player, type);
      const count = sim.getBuildingCountForFaction(player, type);
      const hasTech = canBuildMilitaryBase(player.techs);
      const canBuild = hasTech && player.gold >= cost && count < limit;
      const isActive = placementMode === type;
      this.buildMilitaryBaseBtn.classList.toggle('is-affordable', canBuild);
      this.buildMilitaryBaseBtn.classList.toggle('is-active-mode', isActive);
      this.buildMilitaryBaseBtn.disabled = !canBuild && !isActive;
      this.buildMilitaryBaseBtn.title = !hasTech ? 'Odblokuj „Militaryzację” w Badaniach [T]'
        : 'Każda aktywna baza daje +1,5% siły ataku i +16% regeneracji na polach w promieniu 40 px.';
      setHudText(this.buildMilitaryBaseMetaEl, hasTech ? `${formatGold(cost)} zł · ${count}/${limit}` : '🔒 Badania [T]');
    }

    if (this.buildAirbaseBtn && this.buildAirbaseMetaEl) {
      const type = 'airbase';
      const unlocked = sim.getMilitaryBaseUnlocks(player).canBuildAirfield;
      const cost = sim.getBuildingCostForFaction(player, type);
      const limit = sim.getBuildingLimitForFaction(player, type);
      const count = sim.getBuildingCountForFaction(player, type);
      const canBuild = unlocked && player.gold >= cost && count < limit;
      const isActive = placementMode === type;
      this.buildAirbaseBtn.classList.toggle('is-affordable', canBuild);
      this.buildAirbaseBtn.classList.toggle('is-active-mode', isActive);
      this.buildAirbaseBtn.disabled = !canBuild && !isActive;
      const lock = sim.getBuildingTechLock(player, type) ?? 'Wymaga Bazy wojskowej';
      this.buildAirbaseBtn.title = unlocked ? 'Desant powietrzny, naloty wsparcia, patrole i handel w czasie pokoju.' : lock;
      setHudText(this.buildAirbaseMetaEl, unlocked ? `${formatGold(cost)} zł · ${count}/${limit}` : lock);
    }
    if (this.buildRadarBtn && this.buildRadarMetaEl) {
      const cost = sim.getBuildingCostForFaction(player, 'radar');
      const limit = sim.getBuildingLimitForFaction(player, 'radar');
      const count = sim.getBuildingCountForFaction(player, 'radar');
      const lock = sim.getBuildingTechLock(player, 'radar');
      const canBuild = !lock && player.gold >= cost && count < limit;
      const isActive = placementMode === 'radar';
      this.buildRadarBtn.classList.toggle('is-affordable', canBuild);
      this.buildRadarBtn.classList.toggle('is-active-mode', isActive);
      this.buildRadarBtn.disabled = !canBuild && !isActive;
      setHudText(this.buildRadarMetaEl, lock ?? `${formatGold(cost)} zł · ${count}/${limit}`);
    }
    if (this.buildFarmBtn && this.buildFarmMetaEl) {
      const cost = sim.getBuildingCostForFaction(player, 'farm');
      const count = sim.getBuildingCountForFaction(player, 'farm');
      const limit = sim.getBuildingLimitForFaction(player, 'farm');
      const affordable = player.gold >= cost && count < limit;
      const isActive = placementMode === 'farm';
      this.buildFarmBtn.classList.toggle('is-affordable', affordable);
      this.buildFarmBtn.classList.toggle('is-active-mode', isActive);
      this.buildFarmBtn.disabled = !affordable && !isActive;
      setHudText(this.buildFarmMetaEl, `${formatGold(cost)} zł · ${count}/${limit}`);
    }
    this.syncAirPatrolPopover(sim);
    this.syncDefenseShipOrder(sim);
    this.syncMissileOrders(sim);

    for (const { type, btn, meta } of this.strategicBuildControls) {
      if (!btn || !meta) continue;
      const lock = sim.getStrategicBuildingLock(player, type);
      const cost = sim.getBuildingCostForFaction(player, type);
      const count = sim.getBuildingCountForFaction(player, type);
      const limit = sim.getBuildingLimitForFaction(player, type);
      const affordable = !lock && player.gold >= cost && count < limit;
      const active = placementMode === type;
      btn.classList.toggle('is-affordable', affordable);
      btn.classList.toggle('is-active-mode', active);
      btn.disabled = !affordable && !active;
      btn.title = lock ?? (type === 'silo' ? 'Kliknij PPM na Silos lub cel, by wybrać ładunek' : 'Automatycznie przechwytuje wrogie rakiety');
      meta.textContent = lock ? '🔒 Baza i badanie' : `${formatGold(cost)} zł · ${count}/${limit}`;
    }

    // 5. Badania na pięciu poziomach.
    const hasCapital = Boolean(player.capital);
    const totalPop = player.soldiers + player.workers;
    const cityCount = player.cities.length;
    const techAvailable = hasAffordableTech(player.techs, player.gold, hasCapital, totalPop, cityCount);
    if (this.techBtn) {
      this.techBtn.classList.toggle('is-affordable', techAvailable);
      this.techBtn.classList.toggle('is-locked-cap', !hasCapital && cityCount === 0);
      this.techBtn.setAttribute('aria-expanded', this.isTechModalOpen ? 'true' : 'false');
    }
    if (this.techMetaEl) {
      setHudText(this.techMetaEl, hasCapital ? 'Badania Poz. 1–5' : cityCount > 0 ? 'Badania Poz. 1–3' : 'Wymaga Miasta');
    }
    if (this.techDotEl) {
      this.techDotEl.hidden = !techAvailable;
    }

    // 5B. Aktywne premie z podbitych historycznych Dużych Miast
    if (this.cityBonusesEl && this.cityBonusesTextEl) {
      const bonuses = sim.getFactionCityBonuses(player);
      if (bonuses.cities.length > 0) {
        const summary = bonuses.cities
          .slice(0, 4)
          .map((c) => `${c.name} (${c.label})`)
          .join(' · ');
        const extra = bonuses.cities.length > 4 ? ` +${bonuses.cities.length - 4}` : '';
        setHudText(this.cityBonusesTextEl, `${summary}${extra}`);
        this.cityBonusesEl.hidden = false;
      } else {
        this.cityBonusesEl.hidden = true;
      }
    }

    // 6. Cienka pigułka trybu budowy u góry (nie zasłania środka mapy)
    if (this.placementBannerEl && placementMode !== this.lastPlacementMode) {
      this.lastPlacementMode = placementMode;
      const modeTexts = {
        city: 'Miasto — kliknij własne terytorium',
        fort: 'Fort — kliknij własne terytorium',
        factory: 'Fabryka — kliknij własne terytorium',
        farm: 'Gospodarstwo — kliknij własne terytorium',
        port: 'Port — kliknij własne wybrzeże',
        mine: 'Mina — kliknij własne pole',
        militaryBase: 'Baza wojskowa — wskaż miejsce na swoim terenie',
        airbase: 'Lotnisko — desant, naloty, patrole i handel. Wskaż własne pole.',
        radar: 'Radar — wskaż miejsce na swoim terenie',
        silo: 'Silos rakietowy — wskaż miejsce na swoim terenie',
        sam: 'Baza Antyrakietowa — wskaż miejsce na swoim terenie',
        airdrop: 'Desant powietrzny — wskaż cel na lądzie',
        missile: 'Wybierz cel i potwierdź strzał',
        capital: 'Stolica — wskaż miejsce na swoim terenie',
      };
      if (placementMode !== 'none' && modeTexts[placementMode]) {
        this.placementBannerEl.hidden = false;
        if (this.placementTextEl) this.placementTextEl.textContent = modeTexts[placementMode];
      } else {
        this.placementBannerEl.hidden = true;
      }
    }

    // 7. Czerwony pasek populacji (Żołnierze + Pracownicy)
    const fillRatio =
      player.maxSoldiers > 0 ? Math.max(0, Math.min(1, player.soldiers / player.maxSoldiers)) : 0;
    if (this.popBarFillEl) {
      this.popBarFillEl.style.transform = `scaleX(${fillRatio.toFixed(4)})`;
    }
    if (this.popTextEl) {
      setHudText(this.popTextEl, `Żołnierze: ${formatTroops(player.soldiers)} / ${formatTroops(player.maxSoldiers)} (${formatRate(player.soldierGrowthPerSec)})`);
    }
    if (this.workersTextEl) {
      setHudText(this.workersTextEl, `Pracownicy: ${formatTroops(player.workers)} (${formatRate(player.growthPerSec - player.soldierGrowthPerSec)})`);
    }

    // 8. Suwak 1 (Siła ataku %) i Suwak 2 (Żołnierze ↔ Pracownicy)
    const pctInt = Math.round(sim.sendPercent * 100);
    if (this.armySliderEl && Number(this.armySliderEl.value) !== pctInt) {
      this.armySliderEl.value = String(pctInt);
    }
    if (this.armyPercentEl) {
      setHudText(this.armyPercentEl, `${pctInt}%`);
    }
    if (this.armyTroopsPreviewEl) {
      setHudText(this.armyTroopsPreviewEl, `⚔ ${formatTroops(Math.floor(player.soldiers * sim.sendPercent))}`);
    }

    const solPct = Math.round(player.soldierRatio * 100);
    const wrkPct = 100 - solPct;
    if (this.ratioSliderEl && Number(this.ratioSliderEl.value) !== solPct) {
      this.ratioSliderEl.value = String(solPct);
    }
    if (this.ratioLabelEl) {
      setHudText(this.ratioLabelEl, `${solPct}% / ${wrkPct}%`);
    }

    // 9. Listy in-place: Tabela liderów, Alerty desantu, Oferty sojuszu, Aktywne ataki, Dziennik zdarzeń
    this.syncLeaderboard(sim);
    this.syncSiteCard(sim);
    this.syncIncomingNavalAlerts(sim);
    this.syncAllianceOffers(sim);
    this.syncAttacksList(sim);
    this.syncEventLog(sim);
    this.syncExplosionSounds(sim);

    // 10. Otwarte panele (Drzewko Badań, Dyplomacja, Ulepszanie Miasta, Koniec meczu)
    this.syncReactionPanel(sim);
    if (this.isTechModalOpen) {
      this.syncTechModal(sim);
    }
    if (this.isDiplomacyOpen()) {
      this.syncDiplomacyPopover(sim);
    }
    if (this.isCityUpgradeOpen()) {
      this.syncCityUpgradePopover(sim);
    }
    if (sim.matchResult !== 'none') {
      this.showEndgameModal(sim);
    }
  }

  syncAllianceOffers(sim) {
    if (!this.allianceOffersEl) return;
    const activeIds = this.activeOfferIds ??= new Set();
    activeIds.clear();

    for (const offer of sim.diplomacy.pendingOffers) {
      if (offer.toId !== PLAYER_ID || !sim.canUseDiplomacyWith(offer.fromId)) continue;
      const nation = sim.factions.get(offer.fromId);
      activeIds.add(offer.id);

      let entry = this.offerRowNodes.get(offer.id);
      if (!entry) {
        const row = document.createElement('div');
        row.className = 'alliance-offer-row';
        row.dataset.offerId = String(offer.id);

        const flag = document.createElement('span');
        flag.className = 'mini-flag-swatch';
        this.applyFactionFlag(flag, nation);

        const text = document.createElement('span');
        text.className = 'alliance-offer-text';
        text.title = text.textContent = `Propozycja sojuszu od ${this.playerNameOverrides?.get(nation.id) ?? nation.name} (5 min)`;

        const timer = document.createElement('span');
        timer.className = 'alliance-offer-timer';

        const acceptBtn = document.createElement('button');
        acceptBtn.type = 'button';
        acceptBtn.className = 'offer-accept-btn';
        acceptBtn.textContent = 'Akceptuj';
        const idCopy = offer.id;
        acceptBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onRespondAllianceOffer(idCopy, true);
        });

        const rejectBtn = document.createElement('button');
        rejectBtn.type = 'button';
        rejectBtn.className = 'offer-reject-btn';
        rejectBtn.textContent = 'Odrzuć';
        rejectBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onRespondAllianceOffer(idCopy, false);
        });

        row.append(flag, text, timer, acceptBtn, rejectBtn);
        this.allianceOffersEl.appendChild(row);
        entry = { row, timer };
        this.offerRowNodes.set(offer.id, entry);
      }

      const secsLeft = Math.max(0, Math.ceil(offer.expiresAt - sim.elapsedSeconds));
      const nextTimer = `${secsLeft}s`;
      if (entry.timer.textContent !== nextTimer) {
        entry.timer.textContent = nextTimer;
      }
    }

    for (const [id, entry] of this.offerRowNodes.entries()) {
      if (!activeIds.has(id)) {
        entry.row.remove();
        this.offerRowNodes.delete(id);
      }
    }

    this.allianceOffersEl.hidden = activeIds.size === 0;
  }

  syncExplosionSounds(sim) {
    try {
      const lastId = this.soundEventLog === sim.events ? this.lastSoundEventId : 0;
      this.soundEventLog = sim.events;
      this.lastSoundEventId = sim.events[0]?.id ?? 0;
      const newExplosion = sim.events.some(({ id, text }) =>
        id > lastId && (text === '💥 Mina!' || text === 'SAM przechwycił rakietę.' || text.startsWith('Uderzenie rakiety · '))
      );
      if (newExplosion) this.callbacks.onSound?.('explosion');
    } catch {
      // Błąd dźwięku nie zatrzymuje dziennika zdarzeń.
    }
  }

  syncIncomingNavalAlerts(sim) {
    try {
      if (!this.navalAlertsEl) return;
      const incoming = sim.naval?.getIncomingTransportsForFaction?.(PLAYER_ID, sim) ?? [];
      const activeIds = new Set();
      let addedAlert = false;

      for (const tr of incoming) {
        activeIds.add(tr.id);
        const attacker = sim.factions.get(tr.ownerId);
        const attackerName = attacker ? attacker.name : 'Wróg';
        let entry = this.navalAlertNodes.get(tr.id);
        if (!entry) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'naval-alert-btn';
          btn.dataset.transportId = String(tr.id);
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            try {
              const cur = this.lastSim?.naval?.transports?.find((t) => t.id === tr.id);
              if (cur && !cur.retreating && !cur.returning) {
                this.callbacks.onFocusWorldPoint?.(cur.x, cur.y);
              }
            } catch (error) {
              console.error('Nie udało się wycentrować kamery na desancie.', error);
            }
          });
          this.navalAlertsEl.appendChild(btn);
          entry = { btn };
          this.navalAlertNodes.set(tr.id, entry);
          addedAlert = true;
        }

        const label = tr.radarDetected ? 'Nadpływa desant! (Radar)' : 'Nadpływa desant!';
        const nextText = `⚠ ${label} ${attackerName} (${formatTroops(tr.troops)})`;
        if (entry.btn.textContent !== nextText) {
          entry.btn.textContent = nextText;
        }
      }

      for (const missile of sim.getIncomingMissilesForFaction(PLAYER_ID)) {
        const key = `missile:${missile.id}`;
        activeIds.add(key);
        const label = `⚠ Nadlatuje rakieta · ${NUKE_NAMES[missile.type]}`;
        const existing = this.navalAlertNodes.get(key);
        if (existing) {
          if (existing.btn.textContent !== label) existing.btn.textContent = label;
          continue;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'naval-alert-btn';
        btn.dataset.missileId = String(missile.id);
        btn.textContent = label;
        btn.addEventListener('click', (e) => {
          try {
            e.stopPropagation();
            const current = this.lastSim?.missiles.find((item) => item.id === missile.id);
            if (!current) return;
            const { x, y } = this.lastSim.getMissilePosition(current);
            this.callbacks.onFocusWorldPoint?.(x, y);
          } catch (error) {
            console.error('Nie udało się wycentrować kamery na rakiecie.', error);
          }
        });
        this.navalAlertsEl.appendChild(btn);
        this.navalAlertNodes.set(key, { btn });
        addedAlert = true;
      }

      for (const [id, entry] of this.navalAlertNodes.entries()) {
        if (!activeIds.has(id)) {
          entry.btn.remove();
          this.navalAlertNodes.delete(id);
        }
      }

      this.navalAlertsEl.hidden = activeIds.size === 0;
      if (addedAlert) this.callbacks.onSound?.('alarm');
    } catch (error) {
      console.error('Nie udało się zaktualizować alertów desantu.', error);
    }
  }

  syncAttacksList(sim) {
    if (!this.attacksListEl) return;

    // Pokaż w dolnym pasku aktywne ataki lądowe oraz statki desantowe gracza
    const playerAttacks = sim.attacks.filter((a) => a.attackerId === PLAYER_ID);
    const playerTransports = sim.naval
      ? sim.naval.transports.filter((t) => t.ownerId === PLAYER_ID)
      : [];
    const activeKeys = new Set();

    for (const attack of playerAttacks) {
      const key = `land:${attack.id}`;
      activeKeys.add(key);
      let entry = this.attackRowNodes.get(key);
      if (!entry) {
        const row = document.createElement('div');
        row.className = 'attack-row';
        row.dataset.attackId = String(attack.id);

        const troopsSpan = document.createElement('span');
        troopsSpan.className = 'attack-row-troops';

        const targetSpan = document.createElement('span');
        targetSpan.className = 'attack-row-target';
        targetSpan.textContent = attack.targetLabel;

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'attack-cancel-btn';
        const isVsEnemy = attack.targetFactionId > 0;
        const cancelHint = isVsEnemy
          ? 'Anuluj atak (odwrót: −25% pozostałych wojsk)'
          : 'Anuluj ekspansję (zwrot 100% wojsk)';
        cancelBtn.setAttribute('aria-label', cancelHint);
        cancelBtn.title = cancelHint;
        cancelBtn.textContent = '×';
        const idCopy = attack.id;
        cancelBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onCancelAttack(idCopy);
        });

        row.append(troopsSpan, targetSpan, cancelBtn);
        this.attacksListEl.appendChild(row);
        entry = { row, troopsSpan, targetSpan, cancelBtn };
        this.attackRowNodes.set(key, entry);
      }

      const nextTroops = formatTroops(attack.troopsRemaining);
      if (entry.troopsSpan.textContent !== nextTroops) {
        entry.troopsSpan.textContent = nextTroops;
      }
    }

    for (const transport of playerTransports) {
      const key = `naval:${transport.id}`;
      activeKeys.add(key);
      let entry = this.attackRowNodes.get(key);
      if (!entry) {
        const row = document.createElement('div');
        row.className = 'attack-row is-naval';
        row.dataset.transportId = String(transport.id);

        const troopsSpan = document.createElement('span');
        troopsSpan.className = 'attack-row-troops';

        const targetSpan = document.createElement('span');
        targetSpan.className = 'attack-row-target';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'attack-cancel-btn';
        cancelBtn.setAttribute('aria-label', `Zawróć statek desantowy ${transport.id} do wybrzeża`);
        cancelBtn.title = 'Zawróć statek do brzegu (wojsko wróci po dopłynięciu)';
        cancelBtn.textContent = '×';
        const idCopy = transport.id;
        cancelBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.callbacks.onCancelNavalTransport) {
            this.callbacks.onCancelNavalTransport(idCopy);
          }
        });

        row.append(troopsSpan, targetSpan, cancelBtn);
        this.attacksListEl.appendChild(row);
        entry = { row, troopsSpan, targetSpan, cancelBtn };
        this.attackRowNodes.set(key, entry);
      }

      const isReturning = Boolean(transport.returning);
      entry.row.classList.toggle('is-returning', isReturning);
      const nextTarget = isReturning
        ? `↩ Powrót → ${transport.targetLabel}`
        : `Desant → ${transport.targetLabel}`;
      if (entry.targetSpan.textContent !== nextTarget) {
        entry.targetSpan.textContent = nextTarget;
      }
      if (entry.cancelBtn) {
        entry.cancelBtn.hidden = isReturning;
      }
      const nextTroops = isReturning
        ? `↩ ⚓ ${formatTroops(transport.troops)}`
        : `⚓ ${formatTroops(transport.troops)}`;
      if (entry.troopsSpan.textContent !== nextTroops) {
        entry.troopsSpan.textContent = nextTroops;
      }
    }

    for (const [key, entry] of this.attackRowNodes.entries()) {
      if (!activeKeys.has(key)) {
        entry.row.remove();
        this.attackRowNodes.delete(key);
      }
    }

    this.attacksListEl.hidden = playerAttacks.length === 0 && playerTransports.length === 0;
  }

  syncEventLog(sim) {
    try {
      if (!this.eventLogEl) return;
      const nowWall = Date.now();
      const maxToasts = this.mobileViewport.matches ? 1 : 2;
      const localTimes = this.eventToastTimes ??= new WeakMap();
      for (const event of sim.events) {
        if (!localTimes.has(event)) localTimes.set(event, nowWall);
      }
      const latest = sim.events
        .filter((ev) => nowWall - localTimes.get(ev) < TOAST_TTL_MS && (!ev.recipients || ev.recipients.includes(PLAYER_ID)))
        .slice(0, maxToasts);
      const key = latest.map((ev) => `${ev.id}:${localTimes.get(ev)}:${ev.text}`).join('|');
      if (key === this.lastEventKey) return;

      const items = document.createDocumentFragment();
      for (const ev of latest) {
        const line = document.createElement('div');
        line.className = `event-log-item is-${ev.tone || 'info'}`;
        line.textContent = ev.text;
        items.appendChild(line);
      }
      this.eventLogEl.replaceChildren(items);
      this.eventLogEl.hidden = latest.length === 0;
      this.lastEventKey = key;

      window.clearTimeout(this.eventToastTimer);
      this.eventToastTimer = null;
      if (latest.length > 0) {
        const expiresAt = Math.min(...latest.map((ev) => localTimes.get(ev))) + TOAST_TTL_MS;
        this.eventToastTimer = window.setTimeout(() => {
          this.eventToastTimer = null;
          this.syncEventLog(sim);
        }, Math.max(1, expiresAt - Date.now()));
      }
    } catch (error) {
      console.error('Nie udało się zaktualizować powiadomień.', error);
    }
  }
}

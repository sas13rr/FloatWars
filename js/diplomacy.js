/**
 * System Dyplomacji FloatWars (rebalans ludzkiej dyplomacji):
 * - Relacje dwustronne między Nacjami i Graczem (Neutralna / Sojusznik na 5 min / W stanie wojny).
 * - Twardy globalny cooldown (75s) na przychodzące propozycje sojuszu + max 1 aktywny baner naraz.
 * - Długi cooldown 3.5 min (210s) dla Nacji po odrzuceniu oferty przez gracza.
 * - Limit sojuszników AI (max 1–2 na Nację) z obsługą zliczania aktywnych sojuszy.
 */

export const ALLIANCE_DURATION_SEC = 300; // 5 minut
export const TRAITOR_DURATION_SEC = 30; // 30 sekund kary Zdrajcy za zerwanie sojuszu
export const PROPOSAL_EXPIRE_SEC = 26;
export const GLOBAL_OFFER_COOLDOWN_SEC = 75; // max 1 przychodząca oferta co 75s
export const REJECT_COOLDOWN_SEC = 210; // 3.5 min po odrzuceniu
const PLAYER_OFFER_COOLDOWN_SEC = 90;
export const MAX_PENDING_OFFERS = 1; // zawsze max 1 baner na ekranie

export function makePairKey(idA, idB) {
  return idA < idB ? `${idA}:${idB}` : `${idB}:${idA}`;
}

export function formatAllianceTimer(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

const NEUTRAL_RELATION = Object.freeze({
  status: 'neutral',
  attitude: 6,
  allianceEndsAt: 0,
  lastGiftAt: -999,
  lastProposalAt: -999,
  rejectedUntil: 0,
});

export function isFactionTradeBlocked(sim, idA, idB) {
  if (!sim || !(idA > 0) || !(idB > 0) || idA === idB) return false;
  if (sim.diplomacy?.isTradeBlocked?.(idA, idB)) return true;
  const opponents = (from, to) => (from === idA && to === idB) || (from === idB && to === idA);
  if (sim.attacks?.some((attack) => attack.troopsRemaining > 0 && opponents(attack.attackerId, attack.targetOwnerId))) {
    return true;
  }
  return Boolean(sim.naval?.transports?.some((ship) => !ship.retreating && !ship.returning && (
    opponents(ship.ownerId, ship.targetOwnerId) ||
    opponents(ship.ownerId, sim.naval.getTransportLandingOwner?.(sim, ship))
  )));
}

export class DiplomacyManager {
  constructor(onAllianceFormed = null, onTradeBlockadeChanged = null) {
    this.onAllianceFormed = onAllianceFormed;
    this.onTradeBlockadeChanged = onTradeBlockadeChanged;
    /** @type {Map<string, { status: 'neutral' | 'ally' | 'war', attitude: number, allianceEndsAt: number, lastGiftAt: number, lastProposalAt: number, rejectedUntil: number }>} */
    this.relations = new Map();
    /** @type {Array<{ id: number, fromId: number, toId: number, expiresAt: number }>} */
    this.pendingOffers = [];
    /** @type {Map<number, number>} factionId -> timestamp (sec) do kiedy trwa status Zdrajcy */
    this.traitorUntil = new Map();
    /** @type {Map<string, boolean>} `${fromId}->${toId}` -> ręczne embargo handlowe */
    this.embargoes = new Map();
    this.nextOfferId = 1;
    this.lastGlobalOfferAt = -999;
  }

  reset() {
    this.relations.clear();
    this.pendingOffers = [];
    this.traitorUntil.clear();
    this.embargoes.clear();
    this.nextOfferId = 1;
    this.lastGlobalOfferAt = -999;
  }

  getRelation(idA, idB) {
    return this.relations.get(makePairKey(idA, idB)) ?? NEUTRAL_RELATION;
  }

  ensureRelation(idA, idB) {
    const key = makePairKey(idA, idB);
    let relation = this.relations.get(key);
    if (!relation) {
      relation = { ...NEUTRAL_RELATION };
      this.relations.set(key, relation);
    }
    return relation;
  }

  // --- Status Zdrajcy (30s po zerwaniu sojuszu) ---

  markTraitor(factionId, nowSec, durationSec = TRAITOR_DURATION_SEC) {
    if (!factionId || factionId <= 0) return 0;
    const until = nowSec + Math.max(1, durationSec);
    const prev = this.traitorUntil.get(factionId) || 0;
    const next = Math.max(prev, until);
    this.traitorUntil.set(factionId, next);
    return next;
  }

  isTraitor(factionId, nowSec) {
    const until = this.traitorUntil.get(factionId);
    return Boolean(until && until > nowSec);
  }

  getTraitorRemaining(factionId, nowSec) {
    const until = this.traitorUntil.get(factionId) || 0;
    return Math.max(0, until - nowSec);
  }

  // --- Embargo handlowe (pociągi + statki handlowe) ---

  setEmbargo(fromId, targetId, active, notify = true) {
    if (!fromId || !targetId || fromId === targetId) return false;
    const wasBlocked = notify && this.isTradeBlocked(fromId, targetId);
    const key = `${fromId}->${targetId}`;
    if (active) {
      this.embargoes.set(key, true);
    } else {
      this.embargoes.delete(key);
    }
    if (notify) this.notifyTradeBlockadeChanged(fromId, targetId, wasBlocked);
    return Boolean(active);
  }

  toggleEmbargo(fromId, targetId) {
    return this.setEmbargo(fromId, targetId, !this.hasEmbargo(fromId, targetId));
  }

  setMutualEmbargo(idA, idB, active, wasBlocked) {
    this.setEmbargo(idA, idB, active, false);
    this.setEmbargo(idB, idA, active, false);
    this.notifyTradeBlockadeChanged(idA, idB, wasBlocked);
  }

  notifyTradeBlockadeChanged(idA, idB, wasBlocked) {
    try {
      const blocked = this.isTradeBlocked(idA, idB);
      if (blocked !== wasBlocked) this.onTradeBlockadeChanged?.(idA, idB, blocked);
    } catch (error) {
      console.error('Nie udało się zaktualizować blokady handlu.', error);
    }
  }

  hasEmbargo(fromId, targetId) {
    if (!fromId || !targetId || fromId === targetId) return false;
    return Boolean(this.embargoes.get(`${fromId}->${targetId}`));
  }

  isTradeBlocked(idA, idB) {
    if (!idA || !idB || idA === idB) return false;
    if (this.hasEmbargo(idA, idB) || this.hasEmbargo(idB, idA)) return true;
    const rel = this.relations.get(makePairKey(idA, idB));
    return Boolean(rel && rel.status === 'war');
  }

  isAllied(idA, idB, nowSec) {
    if (idA === idB) return true;
    const rel = this.relations.get(makePairKey(idA, idB));
    if (!rel || rel.status !== 'ally') return false;
    return rel.allianceEndsAt > nowSec;
  }

  countAllies(factionId, nowSec) {
    let count = 0;
    const prefixA = `${factionId}:`;
    const suffixB = `:${factionId}`;
    for (const [key, rel] of this.relations.entries()) {
      if (rel.status !== 'ally' || rel.allianceEndsAt <= nowSec) continue;
      if (key.startsWith(prefixA) || key.endsWith(suffixB)) {
        count += 1;
      }
    }
    return count;
  }

  getAllianceRemaining(idA, idB, nowSec) {
    const rel = this.relations.get(makePairKey(idA, idB));
    if (!rel || rel.status !== 'ally') return 0;
    return Math.max(0, rel.allianceEndsAt - nowSec);
  }

  markWar(idA, idB, nowSec) {
    if (this.isAllied(idA, idB, nowSec)) return;
    const wasBlocked = this.isTradeBlocked(idA, idB);
    const rel = this.ensureRelation(idA, idB);
    rel.status = 'war';
    rel.allianceEndsAt = 0;
    rel.attitude = Math.max(-100, rel.attitude - 35);
    rel.lastProposalAt = nowSec;
    // Wojna automatycznie nakłada wzajemne embargo
    this.setMutualEmbargo(idA, idB, true, wasBlocked);
  }

  adjustAttitude(idA, idB, delta) {
    const rel = this.ensureRelation(idA, idB);
    rel.attitude = Math.max(-100, Math.min(100, rel.attitude + delta));
    return rel.attitude;
  }

  formAlliance(idA, idB, nowSec) {
    const wasBlocked = this.isTradeBlocked(idA, idB);
    const rel = this.ensureRelation(idA, idB);
    rel.status = 'ally';
    rel.allianceEndsAt = nowSec + ALLIANCE_DURATION_SEC;
    rel.attitude = Math.min(100, Math.max(45, rel.attitude + 22));
    this.pendingOffers = this.pendingOffers.filter(
      (o) => !((o.fromId === idA && o.toId === idB) || (o.fromId === idB && o.toId === idA))
    );
    try {
      this.onAllianceFormed?.(idA, idB);
    } catch (error) {
      console.error('Nie udało się wycofać wojsk po zawarciu sojuszu.', error);
    }
    // Wznów handel, gdy ataki i desanty obu stron są już wycofane.
    this.setMutualEmbargo(idA, idB, false, wasBlocked);
    return rel;
  }

  breakAlliance(breakerId, targetId, nowSec) {
    try {
      if (breakerId === targetId || !this.isAllied(breakerId, targetId, nowSec)) return false;
      const rel = this.ensureRelation(breakerId, targetId);
      rel.status = 'neutral';
      rel.allianceEndsAt = 0;
      rel.attitude = Math.max(-100, rel.attitude - 55);
      rel.lastProposalAt = nowSec;
      rel.rejectedUntil = Math.max(rel.rejectedUntil, nowSec + 150);
      this.markTraitor(breakerId, nowSec);
      this.setEmbargo(targetId, breakerId, true);
      return true;
    } catch (error) {
      console.error('Nie udało się zerwać sojuszu.', error);
      return false;
    }
  }

  /**
   * Ocenia, czy Nacja AI zaakceptuje propozycję sojuszu od gracza.
   */
  evaluateAllianceAcceptance(proposer, target, nowSec, difficultyAggression = 1.0) {
    const rel = this.getRelation(proposer.id, target.id);
    if (rel.status === 'ally' && rel.allianceEndsAt > nowSec) {
      return { accepted: false, reason: 'already-allied' };
    }
    if (this.isTraitor(proposer.id, nowSec)) {
      return { accepted: false, reason: 'traitor' };
    }
    if (rel.status === 'war' && rel.attitude < 15) {
      return { accepted: false, reason: 'at-war' };
    }
    if (nowSec - rel.lastProposalAt < 18 && rel.lastGiftAt <= rel.lastProposalAt) {
      return { accepted: false, reason: 'cooldown' };
    }

    const targetMaxAllies = target.personality === 'diplomatic' ? 2 : 1;
    if (this.countAllies(target.id, nowSec) >= targetMaxAllies && rel.attitude < 40) {
      return { accepted: false, reason: 'max-allies' };
    }

    const strengthRatio = (proposer.troops + 300) / Math.max(300, target.troops + 300);
    const personalityMod =
      target.personality === 'diplomatic' ? 12 : target.personality === 'aggressive' ? -10 : 0;

    const score =
      rel.attitude +
      personalityMod +
      Math.min(32, strengthRatio * 18) -
      (difficultyAggression - 1.0) * 18;

    return {
      accepted: score >= 24 - Math.min(18, (rel.giftTrust ?? 0) * 0.45),
      score,
    };
  }

  /**
   * Kolejkuje przychodzącą propozycję sojuszu od sąsiedniej Nacji AI do gracza
   * z twardym globalnym cooldownem (75s), max 1 aktywną ofertą i 3.5-minutowym cooldownem po odrzuceniu.
   */
  queueOfferToPlayer(fromNationId, playerId, nowSec) {
    if (this.isAllied(fromNationId, playerId, nowSec)) return null;
    if (this.isTraitor(fromNationId, nowSec) || this.isTraitor(playerId, nowSec)) return null;
    if (this.pendingOffers.filter((offer) => !offer.fromPlayer).length >= MAX_PENDING_OFFERS) return null;
    if (nowSec - this.lastGlobalOfferAt < GLOBAL_OFFER_COOLDOWN_SEC) return null;
    if (this.pendingOffers.some((o) => o.fromId === fromNationId && o.toId === playerId)) {
      return null;
    }

    const rel = this.ensureRelation(fromNationId, playerId);
    if (nowSec < rel.rejectedUntil) return null;
    if (nowSec - rel.lastProposalAt < 90) return null;

    rel.lastProposalAt = nowSec;
    this.lastGlobalOfferAt = nowSec;

    const offer = {
      id: this.nextOfferId++,
      fromId: fromNationId,
      toId: playerId,
      expiresAt: nowSec + PROPOSAL_EXPIRE_SEC,
    };
    this.pendingOffers.push(offer);
    return offer;
  }

  queuePlayerAllianceOffer(fromId, toId, nowSec) {
    if (this.isAllied(fromId, toId, nowSec) || this.isTraitor(fromId, nowSec) || this.isTraitor(toId, nowSec)) return null;
    const rel = this.ensureRelation(fromId, toId);
    if (nowSec < rel.rejectedUntil || nowSec - rel.lastProposalAt < PLAYER_OFFER_COOLDOWN_SEC ||
        this.pendingOffers.some((offer) => offer.fromPlayer && offer.fromId === fromId)) return null;
    const offer = { id: this.nextOfferId++, fromId, toId, expiresAt: nowSec + PROPOSAL_EXPIRE_SEC, fromPlayer: true };
    rel.lastProposalAt = nowSec;
    this.pendingOffers.push(offer);
    return offer;
  }

  removeOffersForFaction(id) {
    for (let i = this.pendingOffers.length - 1; i >= 0; i -= 1) {
      const { fromId, toId } = this.pendingOffers[i];
      if (fromId === id || toId === id) this.pendingOffers.splice(i, 1);
    }
  }

  resolveOffer(offerId, accept, nowSec) {
    const idx = this.pendingOffers.findIndex((o) => o.id === offerId);
    if (idx === -1) return null;
    const [offer] = this.pendingOffers.splice(idx, 1);
    if (accept) {
      if (this.isTraitor(offer.fromId, nowSec) || this.isTraitor(offer.toId, nowSec)) {
        return { offer, accepted: false, reason: 'traitor' };
      }
      this.formAlliance(offer.fromId, offer.toId, nowSec);
    } else {
      const rel = this.ensureRelation(offer.fromId, offer.toId);
      rel.attitude = Math.max(-100, rel.attitude - 14);
      rel.rejectedUntil = nowSec + REJECT_COOLDOWN_SEC;
      rel.lastProposalAt = nowSec;
    }
    return { offer, accepted: accept };
  }

  /**
   * Aktualizuje wygasające sojusze, statusy Zdrajcy i wygasłe propozycje.
   * Zwraca listę wygasłych sojuszy z udziałem gracza (do dziennika zdarzeń).
   */
  update(nowSec, playerId) {
    const expiredForPlayer = [];
    for (const [key, rel] of this.relations.entries()) {
      if (rel.status === 'ally' && rel.allianceEndsAt <= nowSec) {
        rel.status = 'neutral';
        rel.allianceEndsAt = 0;
        const [a, b] = key.split(':').map(Number);
        if (a === playerId || b === playerId) {
          expiredForPlayer.push(a === playerId ? b : a);
        }
      }
    }

    for (const [facId, until] of this.traitorUntil.entries()) {
      if (until <= nowSec) {
        this.traitorUntil.delete(facId);
      }
    }

    if (this.pendingOffers.length > 0) {
      this.pendingOffers = this.pendingOffers.filter((o) => {
        if (o.expiresAt > nowSec) return true;
        // Wygaśnięcie oferty również daje lekki cooldown tej Nacji
        const rel = this.ensureRelation(o.fromId, o.toId);
        rel.rejectedUntil = Math.max(rel.rejectedUntil, nowSec + 120);
        return false;
      });
    }

    return expiredForPlayer;
  }

  getAttitudeLabel(attitude) {
    if (attitude >= 50) return 'Przyjazna';
    if (attitude >= 15) return 'Przychylna';
    if (attitude > -20) return 'Ostrożna';
    return 'Wroga';
  }

  exportState() {
    return {
      nextOfferId: this.nextOfferId,
      lastGlobalOfferAt: this.lastGlobalOfferAt,
      relations: [...this.relations.keys()].sort().map((key) => [key, { ...this.relations.get(key) }]),
      pendingOffers: this.pendingOffers.map((o) => ({ ...o })),
      traitorUntil: [...this.traitorUntil].sort(([a], [b]) => a - b),
      embargoes: [...this.embargoes.keys()].sort(),
    };
  }

  importState(data) {
    this.reset();
    if (!data || typeof data !== 'object') return;
    this.nextOfferId = Math.max(1, Number(data.nextOfferId) || 1);
    this.lastGlobalOfferAt = Number.isFinite(data.lastGlobalOfferAt) ? data.lastGlobalOfferAt : -999;
    if (Array.isArray(data.relations)) {
      for (let i = 0; i < data.relations.length; i += 1) {
        const entry = data.relations[i];
        if (Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string') {
          this.relations.set(entry[0], { ...entry[1] });
        }
      }
    }
    if (Array.isArray(data.pendingOffers)) {
      this.pendingOffers = data.pendingOffers.map((o) => ({ ...o }));
    }
    if (Array.isArray(data.traitorUntil)) {
      try {
        for (const entry of data.traitorUntil) {
          if (!Array.isArray(entry) || entry.length !== 2) continue;
          const factionId = Number(entry[0]);
          const until = Number(entry[1]);
          if (Number.isInteger(factionId) && factionId > 0 && Number.isFinite(until) && until > 0) {
            this.traitorUntil.set(factionId, until);
          }
        }
      } catch (error) {
        console.error('Nie udało się wczytać statusu Zdrajcy.', error);
      }
    }
    if (Array.isArray(data.embargoes)) {
      for (let i = 0; i < data.embargoes.length; i += 1) {
        if (typeof data.embargoes[i] === 'string') {
          this.embargoes.set(data.embargoes[i], true);
        }
      }
    }
  }
}

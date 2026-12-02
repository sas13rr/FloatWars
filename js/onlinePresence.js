import { SUPABASE_URL, SUPABASE_ANON_KEY, isCloudConfigured } from './cloudConfig.js';
import { normalizePlayerFlag } from './playerFlag.js';

export function realtimeEndpoint() {
  const endpoint = new URL(`${SUPABASE_URL}/realtime/v1/websocket`);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  endpoint.search = new URLSearchParams({ apikey: SUPABASE_ANON_KEY, vsn: '1.0.0' });
  return endpoint;
}

const LIVE_PROFILE_TOPIC = 'realtime:fw:live-profile-updates';
const LIVE_PROFILE_HEARTBEAT_MS = 25_000;
const CLOUD_TEST_TIMEOUT_MS = 5000;
const ACCOUNT_UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const GUEST_PREVIEW_TOPIC = 'realtime:fw:guest-flag-previews';
const GUEST_PREVIEW_INTERVAL_MS = 2000;

const ONLINE_PRESENCE_TOPIC = 'realtime:fw:online-presence';
// Supabase accepts up to five Presence calls per client in a rolling 30-second window.
const PRESENCE_TRACK_INTERVAL_MS = 6200;

export function subscribeToOnlinePresence({ sessionId, getProfile, onPresence, onGuestEdit, getGuestFlag, onGuestFlag }) {
  if (!isCloudConfigured()) return () => {};
  let socket;
  let timer;
  let retry;
  let lastTrack = -Infinity;
  let previousProfile;
  let presenceReady = false;
  let awaitingPong = false;
  const members = new Map();
  let stopped = false;
  let ref = 3;
  let previewReady = false;
  let lastPreview = -Infinity;
  let pendingPreview;
  let previewSource;
  let cachedPreview;

  async function sendGuestPreview(request, active) {
    if (request?.sessionId !== sessionId || !ACCOUNT_UUID.test(request.requestId) ||
        performance.now() - lastPreview < GUEST_PREVIEW_INTERVAL_MS) return;
    const flag = getGuestFlag?.();
    if (!flag) return;
    lastPreview = performance.now();
    try {
      if (flag !== previewSource) {
        let thumbnail = flag;
        if (flag.image) {
          const image = new Image();
          image.src = flag.image;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = 48;
          canvas.height = 32;
          canvas.getContext('2d').drawImage(image, 0, 0, 48, 32);
          thumbnail = { image: canvas.toDataURL('image/jpeg', 0.72) };
        }
        previewSource = flag;
        cachedPreview = thumbnail;
      }
      if (socket === active && getGuestFlag() === flag) {
        send(GUEST_PREVIEW_TOPIC, 'broadcast', {
          type: 'broadcast', event: 'flag_preview',
          payload: { sessionId, requestId: request.requestId, flag: cachedPreview },
        });
      }
    } catch (error) {
      console.warn('Nie udało się przygotować miniatury flagi.', error);
    }
  }

  function send(topic, event, payload, explicitRef = String(++ref)) {
    socket.send(JSON.stringify({
      topic, event, payload, ref: explicitRef,
      join_ref: topic === ONLINE_PRESENCE_TOPIC ? '1' : topic === LIVE_PROFILE_TOPIC ? '2' : topic === GUEST_PREVIEW_TOPIC ? '3' : null,
    }));
  }

  function track() {
    if (!getProfile || !presenceReady || performance.now() - lastTrack < PRESENCE_TRACK_INTERVAL_MS) return;
    const { accountId, username, isGuest, status, roomCode, hasPhoto } = getProfile();
    const profile = { sessionId, accountId, username, isGuest, status, roomCode, hasPhoto };
    const signature = JSON.stringify(profile);
    if (signature === previousProfile) return;
    send(ONLINE_PRESENCE_TOPIC, 'presence', { event: 'track', payload: profile });
    previousProfile = signature;
    lastTrack = performance.now();
  }

  function updateMembers(event, payload) {
    if (!onPresence) return;
    if (event === 'presence_state') members.clear();
    const joins = event === 'presence_state' ? payload : payload.joins;
    for (const [id, entry] of Object.entries(joins ?? {})) {
      if (!ACCOUNT_UUID.test(id)) continue;
      const profile = entry?.metas?.find((meta) => meta.sessionId === id);
      if (profile) {
        const { sessionId, accountId, username, isGuest, status, roomCode, hasPhoto, phx_ref } = profile;
        members.set(id, { sessionId, accountId, username, isGuest, status, roomCode, hasPhoto, phx_ref });
      }
    }
    for (const [id, entry] of Object.entries(payload.leaves ?? {})) {
      const current = members.get(id);
      if (current && entry?.metas?.some((meta) => meta.phx_ref === current.phx_ref)) members.delete(id);
    }
    onPresence([...members.values()]);
  }

  function restart(active) {
    if (socket !== active) return;
    socket = null;
    clearInterval(timer);
    active?.close();
    clearTimeout(retry);
    members.clear();
    onPresence?.([]);
    if (!stopped) retry = setTimeout(connect, 2500);
  }

  function connect() {
    try {
      const active = new WebSocket(realtimeEndpoint());
      socket = active;
      presenceReady = false;
      previewReady = false;
      pendingPreview = null;
      awaitingPong = false;
      previousProfile = null;
      let joinedAt = performance.now();
      let nextPing = joinedAt + LIVE_PROFILE_HEARTBEAT_MS;
      active.addEventListener('open', () => {
        try {
          if (socket !== active) return;
          send(ONLINE_PRESENCE_TOPIC, 'phx_join', {
            config: { private: true, presence: { enabled: true, key: sessionId }, broadcast: { self: false } },
          }, '1');
          if (onGuestEdit) send(LIVE_PROFILE_TOPIC, 'phx_join', {
            config: { private: true, presence: { enabled: false }, broadcast: { self: false } },
          }, '2');
          if (getGuestFlag || onGuestFlag) send(GUEST_PREVIEW_TOPIC, 'phx_join', {
            config: { private: false, presence: { enabled: false }, broadcast: { self: false } },
          }, '3');
        } catch { restart(active); }
      });
      active.addEventListener('message', ({ data }) => {
        try {
          if (socket !== active) return;
          const { topic, event, payload, ref: responseRef } = JSON.parse(data);
          if (topic === 'phoenix' && event === 'phx_reply') awaitingPong = false;
          if ((event === 'phx_error' || event === 'phx_close') && topic !== GUEST_PREVIEW_TOPIC) return restart(active);
          if (topic === ONLINE_PRESENCE_TOPIC) {
            if (event === 'phx_reply' && responseRef === '1') {
              if (payload.status !== 'ok') return restart(active);
              joinedAt = performance.now();
              presenceReady = true;
              track();
            } else if (event === 'presence_state' || event === 'presence_diff') {
              updateMembers(event, payload);
            }
          } else if (topic === GUEST_PREVIEW_TOPIC) {
            if (event === 'phx_reply' && responseRef === '3') previewReady = payload.status === 'ok';
            if (event === 'broadcast' && payload?.event === 'request_flag') void sendGuestPreview(payload.payload, active);
            if (event === 'broadcast' && payload?.event === 'flag_preview') {
              const { sessionId: target, requestId, flag } = payload.payload ?? {};
              if (pendingPreview && target === pendingPreview.sessionId && requestId === pendingPreview.requestId) {
                pendingPreview = null;
                if (!flag?.image || flag.image.length < 5000) onGuestFlag?.(target, normalizePlayerFlag(flag));
              }
            }
          } else if (topic === LIVE_PROFILE_TOPIC) {
            if (event === 'phx_reply' && responseRef === '2' && payload.status === 'ok') onGuestEdit?.();
            if (event === 'broadcast' && payload?.event === 'guest_profile_updated' &&
                payload.payload?.sessionId === sessionId) onGuestEdit?.();
          }
        } catch (error) {
          console.warn('Nie udało się odczytać obecności graczy.', error);
        }
      });
      active.addEventListener('close', () => restart(active));
      active.addEventListener('error', () => restart(active));
      timer = setInterval(() => {
        try {
          const now = performance.now();
          if (!presenceReady && now - joinedAt > CLOUD_TEST_TIMEOUT_MS) return restart(active);
          if (now >= nextPing) {
            if (awaitingPong) return restart(active);
            send('phoenix', 'heartbeat', {});
            awaitingPong = true;
            nextPing = now + LIVE_PROFILE_HEARTBEAT_MS;
          }
          track();
        } catch { restart(active); }
      }, 1000);
    } catch { restart(socket); }
  }

  connect();
  return Object.assign(() => {
    stopped = true;
    restart(socket);
  }, {
    requestGuestFlag(target) {
      try {
        if (!previewReady || !ACCOUNT_UUID.test(target)) return false;
        pendingPreview = { sessionId: target, requestId: crypto.randomUUID() };
        send(GUEST_PREVIEW_TOPIC, 'broadcast', { type: 'broadcast', event: 'request_flag', payload: pendingPreview });
        return true;
      } catch {
        return false;
      }
    },
  });
}

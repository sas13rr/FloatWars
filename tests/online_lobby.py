"""Start Vite with VITE_SUPABASE_URL=https://test-profile.example and
VITE_SUPABASE_ANON_KEY=sb_publishable_test, then run with Python Playwright."""
import base64
import json
import os
import time

from playwright.sync_api import expect, sync_playwright


HOST = "11111111-1111-4111-8111-111111111111"
GUEST = "22222222-2222-4222-8222-222222222222"
SUPABASE = "https://test-profile.example"
ORIGIN = os.getenv("FLOATWARS_TEST_URL", "http://127.0.0.1:4219")
CORS = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
}


class LobbyBackend:
    def __init__(self):
        self.room = None
        self.manifest = None
        self.frames = []
        self.commands = []
        self.hashes = {}
        self.start_requests = []
        self.nicks = {HOST: "Gość482", GUEST: "Gość483"}
        self.track_received = False
        self.flags = {}
        self.flag_versions = {}
        self.room_sockets = {}
        self.room_joins = {}
        self.offline = set()
        self.blocked_sockets = {GUEST}
        self.signed_in = set()
        self.command_ids = set()
        self.intent_batches = []
        self.landing = None
        self.control = dict(speed="normal", paused=False, revision=0, cooldowns={}, vote=None)

    def lobby_changed(self, reset=False):
        settings = self.room["settings"]
        settings["fwStateVersion"] += 1
        if reset:
            settings["fwRevision"] += 1
            settings["fwReady"] = []
        self.broadcast("lobby_status", {"code": self.room["code"]})

    def match_changed(self):
        self.broadcast("state_changed", {"matchId": self.manifest["matchId"]})

    def broadcast(self, kind, body, exclude=()):
        for user, socket in self.room_sockets.items():
            if user not in self.offline and user not in exclude:
                self.send(*socket, "broadcast", {
                    "event": "fw_online_v1", "payload": {"senderId": HOST, "kind": kind, "body": body},
                })

    def lobby_player(self, user):
        return dict(id=user, clientId=user, nick=self.nicks.get(user, "Gracz"),
                    flag_version=self.flag_versions.get(user))

    def store_flag(self, user, flag):
        self.flags[user] = flag
        self.flag_versions[user] = self.flag_versions.get(user, 0) + 1

    def rpc(self, route, user):
        if route.request.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        if user in self.offline:
            return route.abort("internetdisconnected")
        name = route.request.url.rsplit("/", 1)[-1].split("?")[0]
        body = route.request.post_data_json or {}
        result = {}
        if name in ("signup", "token"):
            if name == "signup":
                assert body["email"].endswith("@guest.floatwars.example")
            result = {
                "user": {"id": user}, "access_token": user,
                "refresh_token": "fixture", "expires_in": 3600,
            }
        elif name == "fw_register_lobby_guest":
            self.nicks[user] = body["p_nick"]
            self.store_flag(user, body["p_flag"])
            result = True
        elif name == "fw_register_profile":
            self.signed_in.add(user)
            result = body["p_login"]
        elif name == "fw_get_profile":
            result = {"nickname": self.nicks[user], "flag": self.flags.get(user), "nickname_available": True}
        elif name == "fw_set_player_flag":
            self.store_flag(user, body["p_flag"])
            result = True
        elif name == "fw_lobby_flags":
            result = [dict(id=p["id"], username=self.nicks[p["id"]], flag=self.flags.get(p["id"]))
                      for p in self.room["players"]]
        elif name == "fw_match_photo_flags":
            result = self.match_photos
        elif name == "fw_host_lobby":
            assert user == HOST
            if self.room is None:
                self.room = dict(
                    code=body["p_code"], host_id=HOST, hostClientId=HOST, status="waiting",
                    players=[self.lobby_player(HOST)],
                    max_players=body["p_max_players"], save_mode=body["p_save_mode"],
                    settings={"fwReady": [], "fwRevision": 0, "fwStateVersion": 0},
                )
            result = self.room
        elif name == "fw_set_lobby_options":
            assert user == HOST
            self.room["settings"]["fwOptions"] = body["p_options"]
            self.lobby_changed(reset=True)
            result = self.room
        elif name == "fw_join_lobby":
            if not any(p["id"] == user for p in self.room["players"]):
                self.room["players"].append(self.lobby_player(user))
                self.lobby_changed(reset=True)
            result = self.room
        elif name == "fw_lobby_status":
            self.room["players"] = [self.lobby_player(p["id"]) for p in self.room["players"]]
            result = self.room
        elif name == "fw_set_lobby_ready":
            assert user != HOST and body["p_revision"] == self.room["settings"]["fwRevision"]
            ready = self.room["settings"]["fwReady"]
            if body["p_ready"] and user not in ready:
                ready.append(user)
            if not body["p_ready"] and user in ready:
                ready.remove(user)
            self.lobby_changed()
            result = self.room
        elif name in ("fw_online_session", "fw_intent_turns"):
            result = self.online_request(user, body["p_kind"], body["p_body"])
        route.fulfill(status=200, json=result, headers=CORS)

    def online_request(self, user, kind, body):
        now = int(time.time() * 1000)
        if self.landing and self.landing["endsAt"] and now >= self.landing["endsAt"]:
            self.landing["closed"] = True
        if kind == "start":
            self.start_requests.append(user)
            assert user == HOST
            roster = [player["id"] for player in self.room["players"]]
            assert self.room["settings"]["fwReady"] == roster[1:]
            assert body["hostClientId"] == HOST
            assert [(p["id"], p["clientId"]) for p in body["players"]] == [(p, p) for p in roster]
            self.room["status"] = "running"
            self.manifest = body
            self.match_photos = {id: self.flags[id] for id in roster if "image" in (self.flags.get(id) or {})}
            for p in self.manifest["players"]:
                p["nick"] = p["username"] = self.nicks[p["id"]]
                p["flag"] = None if p["id"] in self.match_photos else self.flags.get(p["id"])
            assert body["landing"] and body["rulesVersion"] == 18 and body["simulationVersion"] == 197
            assert body["appVersion"] == "Beta 1.9.6" and body["config"] == body["settings"]
            assert body["turnProtocol"] == 1
            self.landing = dict(loaded={}, picks={}, closed=False, endsAt=None)
            # Brak match_start sprawdza odzyskanie manifestu z pollingu.
            return {"status": "running"}
        if kind in ("sync", "sync_turns"):
            return dict(
                status=self.room["status"], manifest=self.manifest,
                tick=self.frames[-1]["tick"] if self.frames else 0,
                ready=self.hashes, landing=self.landing, serverNow=now,
                control={**self.control, "paused": self.control["paused"] or bool(self.control["vote"])},
                frames=[frame for frame in self.frames if frame["from"] >= body["tick"]],
            )
        if kind == "landing_loaded":
            self.landing["loaded"][user] = True
            if len(self.landing["loaded"]) == len(self.manifest["players"]) and not self.landing["endsAt"]:
                self.landing["endsAt"] = now + 18000
                self.match_changed()
            return dict(landing=self.landing, serverNow=now)
        if kind == "landing_pick":
            assert not self.landing["closed"] and self.landing["endsAt"]
            self.landing["picks"][user] = {"x": body["x"], "y": body["y"]}
            self.match_changed()
            return dict(landing=self.landing, serverNow=now)
        if kind == "vote_start":
            kind = body["type"]
            assert not self.control["vote"] and self.control["cooldowns"].get(kind, 0) <= now
            self.control["revision"] += 1
            self.control["cooldowns"][kind] = now + 120000
            self.control["vote"] = dict(id=self.control["revision"], type=kind, ballots={},
                target=body.get("target") if kind == "speed" else not self.control["paused"],
                endsAt=now + 15000, total=len(self.manifest["players"]))
            self.match_changed()
            return {}
        if kind == "vote_cast":
            vote = self.control["vote"]
            assert vote and vote["id"] == body["voteId"]
            vote["ballots"][user] = body["yes"]
            majority = vote["total"] // 2 + 1
            yes = sum(vote["ballots"].values())
            rejected = len(vote["ballots"]) - yes > vote["total"] - majority
            if yes >= majority or rejected:
                self.control["vote"] = None
                self.control["voteResult"] = dict(id=vote["id"], passed=not rejected)
                if not rejected:
                    self.control["speed" if vote["type"] == "speed" else "paused"] = vote["target"]
            self.control["revision"] += 1
            self.match_changed()
            return {}
        if kind == "ready":
            assert self.landing["closed"]
            self.hashes[user] = body["hash"]
        if kind == "intents":
            if self.control["paused"] or self.control["vote"] or not self.landing["closed"]:
                return None
            self.intent_batches.append((user, body["intents"]))
            player = next(i for i, p in enumerate(self.manifest["players"], 1) if p["id"] == user)
            for item in body["intents"]:
                if item["id"] not in self.command_ids:
                    self.commands.append(dict(item, playerId=player))
                    self.command_ids.add(item["id"])
            return {"accepted": [item["id"] for item in body["intents"]]}
        if kind == "turn":
            assert user == HOST
            if self.control["paused"] or self.control["vote"] or not self.landing["closed"]:
                return None
            for turn in self.frames:
                if turn["from"] == body["from"]:
                    return turn
            assert body["turn"] == len(self.frames) + 1
            self.hashes[user] = body["hash"]
            intents = [dict(item, tick=body["tick"]) for item in sorted(self.commands, key=lambda item: item["playerId"])]
            self.commands.clear()
            turn = {key: body[key] for key in ("matchId", "turn", "from", "tick")}
            turn["intents"] = intents
            self.frames.append(turn)
            self.broadcast("turn", turn, exclude=(HOST,))
            return turn
        return {}

    @staticmethod
    def send(socket, topic, event, payload, ref=None):
        socket.send(json.dumps(dict(topic=topic, event=event, payload=payload, ref=ref)))

    def websocket(self, socket, user):
        def receive(raw):
            message = json.loads(raw)
            topic = message["topic"]
            event = message["event"]
            if topic.startswith("realtime:room:") and user in (self.blocked_sockets | self.offline):
                # Ten klient ma dostęp do REST, lecz jego kanał Realtime jest niedostępny.
                socket.close()
                return
            if event in ("phx_join", "heartbeat"):
                self.send(socket, topic, "phx_reply", {"status": "ok"}, message["ref"])
            if event == "phx_join" and topic.startswith("realtime:room:"):
                self.room_sockets[user] = (socket, topic)
                self.room_joins[user] = self.room_joins.get(user, 0) + 1
                # Realtime potwierdza subskrypcję bez opcjonalnego zdarzenia system.
            if event == "presence" and topic.startswith("realtime:room:"):
                assert "flag" not in message["payload"]["payload"]
                self.track_received = True
        socket.on_message(receive)


def new_client(browser, backend, user, errors, path=""):
    context = browser.new_context(viewport={"width": 360, "height": 844}, ignore_https_errors=True)
    context.add_init_script("localStorage.setItem('floatwars.news.seenVersion','Beta 1.9.6')")
    nick = backend.nicks.get(user, "Gość483")
    context.add_init_script(f"localStorage.setItem('floatwars.player.nick', {json.dumps(nick)})")
    context.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())
    context.route(f"{SUPABASE}/**", lambda route: backend.rpc(route, user))
    context.route_web_socket("wss://test-profile.example/**", lambda socket: backend.websocket(socket, user))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text)
            if message.type == "error" and message.text.startswith(("Nie udało", "Desynchronizacja")) else None)
    page.goto(ORIGIN + path, wait_until="domcontentloaded")
    page.wait_for_function("window.__floatWars?.baseMapData")
    return page


def assert_copied_host_tab_stays_out_of_lobby(host):
    snapshot = host.evaluate("""() => Object.fromEntries(
      Object.keys(sessionStorage).filter(key => key.startsWith('floatwars.'))
        .map(key => [key, sessionStorage.getItem(key)])
    )""")
    copied = host.context.new_page()
    copied.add_init_script(
        f"for (const [key, value] of Object.entries({json.dumps(snapshot)})) sessionStorage.setItem(key, value)"
    )
    copied.goto(ORIGIN, wait_until="domcontentloaded")
    copied.wait_for_function(
        "__floatWars?.baseMapData && sessionStorage.getItem('floatwars.online.room') === null"
    )
    assert copied.evaluate("__floatWars.state === 'menu' && !__floatWars.online")
    assert host.evaluate("__floatWars.state === 'lobby' && __floatWars.online.isHost")
    copied.close()


def assert_initialization_once(pages):
    for page in pages:
        page.evaluate("""() => {
          const app = __floatWars;
          window.started = 0;
          window.returned = false;
          const start = app.simulation.startOnlineMatch.bind(app.simulation);
          app.simulation.startOnlineMatch = (...args) => { window.started++; return start(...args); };
          const menu = app.returnToMainMenu.bind(app);
          app.returnToMainMenu = (...args) => { window.returned = true; return menu(...args); };
        }""")


def assert_match_runs(pages):
    for page in pages:
        page.wait_for_function("__floatWars.state === 'running' && __floatWars.online?.tick >= 20")
        assert page.evaluate("window.started === 1 && !window.returned")
        expect(page.locator("#skip-countdown-btn")).to_be_hidden()


def assert_landing(pages, backend):
    for page in pages:
        page.wait_for_function("__floatWars.state === 'countdown' && __floatWars.online.landing.endsAt")
        expect(page.locator("#countdown-prompt")).to_have_text("Wybierz lądowanie • Start za")
        expect(page.locator("#skip-countdown-btn")).to_be_hidden()
        assert page.evaluate("window.started === 0 && __floatWars.online.tick === 0")
    assert 0 < backend.landing["endsAt"] - int(time.time() * 1000) <= 18000


def pick_on_map(page, previous=None):
    point = page.evaluate("""async previous => {
      const { validateOnlineLanding } = await import('/js/onlineLanding.js');
      const app = __floatWars;
      for (let sy = 110; sy < 790; sy += 8) for (let sx = 14; sx < 344; sx += 8) {
        if (document.elementFromPoint(sx, sy) !== app.canvas) continue;
        const local = app.getCanvasLocalCoords(sx, sy);
        const world = app.camera.screenToWorld(local.x, local.y);
        const point = { x: Math.floor(world.x), y: Math.floor(world.y) };
        if (previous && Math.hypot(previous.x - point.x, previous.y - point.y) < 23) continue;
        if (!validateOnlineLanding(app.currentMapData, point)) return { ...point, sx, sy };
      }
      throw new Error('Nie znaleziono widocznego miejsca lądowania.');
    }""", previous)
    page.mouse.click(point["sx"], point["sy"])
    page.wait_for_function("""point => {
      const room = __floatWars.online;
      const seen = room.landing.picks[room.player.id];
      return seen?.x === point.x && seen.y === point.y;
    }""", arg=point)
    return point


def assert_votes(host, player, backend):
    player.locator("#hud-speed-inc").click()
    for page in (host, player):
        expect(page.locator("#online-vote-dialog")).to_be_visible()
        expect(page.locator("#online-vote-title")).to_contain_text("2×")
        bounds = page.locator("#online-vote-dialog").bounding_box()
        assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= 360
    frame_count = len(backend.frames)
    player.locator("#online-vote-yes").click()
    expect(host.locator("#online-vote-count")).to_contain_text("Tak 1")
    assert len(backend.frames) == frame_count
    host.locator("#online-vote-yes").click()
    for page in (host, player):
        expect(page.locator("#online-vote-dialog")).to_be_hidden()
        expect(page.locator("#hud-speed-badge")).to_have_text("2×")
        expect(page.locator("#online-speed-cooldown")).to_contain_text("⏳")
    player.locator("#hud-pause-btn").click()
    for page in (host, player):
        expect(page.locator("#online-vote-title")).to_have_text("Wstrzymać grę?")
    host.locator("#online-vote-yes").click()
    player.locator("#online-vote-yes").click()
    for page in (host, player):
        expect(page.locator("#online-vote-dialog")).to_be_hidden()
        expect(page.locator("#hud-pause-btn")).to_contain_text("Wznów")
        expect(page.locator("#online-pause-cooldown")).to_contain_text("⏳")
    host.locator("#hud-pause-btn").click()
    expect(host.locator("#online-vote-dialog")).to_be_hidden()
    assert backend.control["paused"]
    print("PASS: głosowania zainicjowane przez gracza, jednomyślność, zamrożenie ticków i osobne cooldowny.")


def assert_player_diplomacy(host, player):
    host.locator("#hud-leaderboard-toggle").click()
    row = host.locator("#hud-leaderboard-body tr.is-diplomacy-target").filter(has_text="Gracz")
    if row.count():
        row.first.click()
    else:
        host.evaluate("""() => {
          const app = __floatWars;
          const guest = app.simulation.factions.get(2);
          const point = app.simulation.getFactionLabelPosition(guest);
          app.camera.zoom = app.camera.targetZoom = 4;
          app.camera.centerOn(point.x, point.y, true);
          const pos = app.camera.worldToScreen(point.x + 0.5, point.y + 0.5);
          const rect = app.canvas.getBoundingClientRect();
          app.handleRunningRightClick(pos.x + rect.left, pos.y + rect.top);
        }""")
        diplomacy = host.locator("#map-target-diplomacy")
        if diplomacy.is_visible():
            diplomacy.click()
    expect(host.locator("#diplomacy-popover")).to_be_visible()
    bounds = host.locator("#diplomacy-popover").bounding_box()
    assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= 360
    host.locator("#dip-alliance-btn").click()
    offer = player.locator("#hud-alliance-offers")
    expect(offer).to_contain_text("Propozycja sojuszu od")
    expect(offer).to_contain_text("5 min")
    offer.get_by_role("button", name="Akceptuj").click()
    expect(offer).to_be_hidden()
    for page in (host, player):
        page.wait_for_function("__floatWars.simulation.diplomacy.isAllied(1,2,__floatWars.simulation.elapsedSeconds)")
    host.keyboard.press("Escape")
    expect(host.locator("#diplomacy-popover")).to_be_hidden()
    print("PASS: oferta sojuszu gracz → gracz, akceptacja synchronizowana komendą.")


def assert_player_defeat(host, player, backend, eliminated_id):
    eliminated, survivor = (host, player) if eliminated_id == 1 else (player, host)
    # Wspólny stan graniczny przy zatrzymanym zegarze. Front wygrywa dokładnie 9% lądu.
    for page in (host, player):
        page.wait_for_function("__floatWars.online.tick === __floatWars.online.liveTick && __floatWars.simulation.paused")
        page.evaluate("""eliminatedId => {
          const sim = __floatWars.simulation;
          const target = Math.ceil(sim.totalLandPixels * 0.09);
          const survivor = sim.factions.get(3 - eliminatedId);
          const eliminated = sim.factions.get(eliminatedId);
          for (let i = 0; i < sim.ownerGrid.length; i++) {
            if (sim.ownerGrid[i] === eliminatedId) sim.claimPixel(i, 0, true);
          }
          sim.onFactionEliminated(survivor, eliminated, 0, 0);
          for (let i = 0; i < sim.ownerGrid.length && survivor.tileCount < target; i++) {
            if (sim.ownerGrid[i] === 0 && sim.mapData.grid[i] !== 0) sim.claimPixel(i, survivor.id, true);
          }
          if (sim.getFactionControlPercent(survivor).toFixed(1) !== '9.0') throw new Error('Zły stan graniczny');
        }""", eliminated_id)
    tick = backend.frames[-1]["tick"]
    backend.control["paused"] = False
    backend.control["revision"] += 1
    expect(eliminated.locator("#endgame-title")).to_have_text("Porażka")
    expect(survivor.locator("#endgame-modal")).to_be_hidden()
    eliminated.locator("#endgame-spectate-btn").click()
    expect(eliminated.locator("#endgame-modal")).to_be_hidden()
    expect(eliminated.locator("#frontwars-hud")).to_be_hidden()
    expect(eliminated.locator("#readout-primary")).to_contain_text("Obserwujesz mecz")
    assert not eliminated.evaluate("__floatWars.online.queue('diplomacy',{action:'send_gold',args:[3-__floatWars.online.localPlayerId,0.2]})")
    for page in (host, player):
        page.wait_for_function("tick => __floatWars.online.tick >= tick + 20 && !__floatWars.simulation.onlineFinished", arg=tick)
    eliminated.locator("#hud-settings-btn").click()
    eliminated.locator("#esc-menu-btn").click()
    survivor.wait_for_function("tick => __floatWars.online.tick >= tick + 30 && !__floatWars.simulation.onlineFinished", arg=tick)
    role = "Host" if eliminated_id == 1 else "Gość"
    print(f"PASS: {role} odpada, obserwuje i wraca do Menu. Drugi gracz kontynuuje mecz z AI przy 9%.")


def test_online_lobby(browser, eliminated_id=2):
    errors = []
    backend = LobbyBackend()
    host = new_client(browser, backend, HOST, errors)
    host.locator("#mode-create-btn").click()
    host.wait_for_function("window.__floatWars?.online?.lobbyOptionsKey")
    expect(host.locator("#btn-lobby-start")).to_be_enabled()
    assert_copied_host_tab_stays_out_of_lobby(host)
    host.evaluate("""() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async (value) => { window.copiedLobbyLink = value; }
      } });
    }""")
    host.locator("#copy-lobby-link-btn").click()
    expect(host.locator("#online-menu-toast")).to_have_text("Skopiowano link do pokoju")
    code = backend.room["code"]
    assert host.evaluate("window.copiedLobbyLink").endswith(f"?lobby={code}")
    param = "room" if eliminated_id == 1 else "lobby"
    player = new_client(browser, backend, GUEST, errors, f"/?{param}={code}&map=world-small")
    player.wait_for_function("__floatWars.state === 'lobby'")
    assert player.evaluate("location.search") == "?map=world-small"
    ready = player.locator("#btn-lobby-ready")
    start = host.locator("#btn-lobby-start")
    expect(ready).to_be_enabled()
    expect(player.locator("#btn-lobby-start")).to_be_hidden()
    expect(host.locator("#btn-lobby-ready")).to_be_hidden()
    expect(start).to_be_disabled()
    expect(host.locator("#lobby-ready-hint")).to_have_text("Czekam na gotowość (0/1)")
    player.evaluate("__floatWars.startOnlineRoom(__floatWars.lobbyManager.getActiveLobby())")
    assert backend.start_requests == []
    ready.click()
    expect(start).to_be_enabled()
    ready.click()
    expect(start).to_be_disabled()
    ready.click()
    expect(start).to_be_enabled()
    assert_initialization_once((host, player))
    start.click()
    assert_landing((host, player), backend)
    first = pick_on_map(host)
    picked = pick_on_map(host, first)
    player.wait_for_function("point => __floatWars.onlineSpawnMarkers?.some(m => m.x === point.x && m.y === point.y)", arg=picked)
    assert backend.landing["picks"] == {HOST: {"x": picked["x"], "y": picked["y"]}}
    backend.landing["endsAt"] = int(time.time() * 1000) - 1
    assert_match_runs((host, player))
    assert host.evaluate("point => __floatWars.simulation.ownerGrid[point.y * __floatWars.simulation.width + point.x] === 1", picked)
    assert_player_diplomacy(host, player)
    assert_votes(host, player, backend)
    assert_player_defeat(host, player, backend, eliminated_id)
    assert backend.start_requests == [HOST]
    assert backend.hashes[HOST] == backend.hashes[GUEST]
    assert backend.track_received
    assert not errors, errors
    host.context.close()
    player.context.close()
    print("PASS: skopiowana karta Hosta, role, gotowość bez Realtime i min. 20 ticków obu klientów.")


def test_single_host(browser):
    errors = []
    backend = LobbyBackend()
    host = new_client(browser, backend, HOST, errors)
    host.locator("#mode-create-btn").click()
    start = host.locator("#btn-lobby-start")
    expect(host.locator("#lobby-ready-count")).to_have_text("Gotowi: 1/1")
    expect(host.locator("#btn-lobby-ready")).to_be_hidden()
    expect(start).to_be_enabled()
    assert_initialization_once((host,))
    start.click()
    assert_landing((host,), backend)
    backend.landing["endsAt"] = int(time.time() * 1000) - 1
    assert_match_runs((host,))
    assert backend.start_requests == [HOST]
    assert not errors, errors
    host.context.close()
    print("PASS: Host może rozpocząć mecz online przy 1/1 i wykonać min. 20 ticków.")




def set_photo(page, guest_nick=None, login=None):
    if not page.locator("#profile-modal").is_visible():
        page.locator("#btn-lobby-profile" if page.locator("#btn-lobby-profile").is_visible() else "#btn-open-profile").click()
    if login:
        page.locator("#profile-account-mode").click()
        page.locator("#auth-login-input").fill(login)
        page.locator("#auth-password-input").fill("Test-fixture-p4ss!")
        page.locator("#auth-submit-btn").click()
        page.wait_for_function("window.__floatWars?.accountManager.getSession()?.userId")
        expect(page.locator("#account-user-label")).to_contain_text(login)
    if guest_nick:
        field = page.locator("#player-nick-input")
        field.fill(guest_nick)
        field.press("Tab")
    png = page.evaluate("""isAccount => {
        const c = document.createElement('canvas');
        c.width = 700;
        c.height = 850;
        const g = c.getContext('2d');
        g.fillStyle = isAccount ? '#147c53' : '#e36c19';
        g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = '#083780';
        g.fillRect(100, 150, 500, 300);
        return c.toDataURL('image/png').split(',')[1];
    }""", bool(login))
    page.locator("#player-flag-photo").set_input_files({
        "name": "profil.png", "mimeType": "image/png", "buffer": base64.b64decode(png)
    })
    expect(page.locator("#player-flag-save")).to_be_enabled()
    page.locator("#player-flag-save").click()
    expect(page.locator("#player-flag-status")).to_have_text("Zapisano profil")
    photo = page.locator("#topbar-profile-flag").get_attribute("src")
    assert photo.startswith(("data:image/webp;", "data:image/jpeg;")) and len(photo) <= 20 * 1024
    page.get_by_role("button", name="Zamknij profil").click()
    return photo


def test_six_players_and_reconnect(browser):
    errors = []
    backend = LobbyBackend()
    backend.blocked_sockets.clear()
    ids = [HOST, GUEST] + [f"33333333-3333-4333-8333-{i:012}" for i in range(3, 7)]
    backend.nicks.update({user: f"Gracz testowy {i}" for i, user in enumerate(ids, 1)})
    host = new_client(browser, backend, HOST, errors)
    host.locator("#mode-create-btn").click()
    host.wait_for_function("window.__floatWars?.online?.lobbyOptionsKey")
    guest_image = set_photo(host, guest_nick="Łucja Gość")
    assert backend.flags[HOST]["image"] == guest_image
    code = backend.room["code"]
    signed = new_client(browser, backend, GUEST, errors)
    signed_image = set_photo(signed, login=backend.nicks[GUEST])
    assert GUEST in backend.signed_in and backend.flags[GUEST]["image"] == signed_image
    assert guest_image != signed_image
    signed.goto(ORIGIN + f"/?lobby={code}", wait_until="domcontentloaded")
    signed.wait_for_function("__floatWars?.state === 'lobby'")
    pages = [host, signed]
    for user in ids[2:]:
        page = new_client(browser, backend, user, errors, f"/?lobby={code}")
        page.wait_for_function("__floatWars.state === 'lobby'")
        pages.append(page)
    for page in pages[1:]:
        page.wait_for_function("__floatWars.online?.roster.length === 6")
        page.locator("#btn-lobby-ready").click()
    assert_initialization_once(pages)
    for page in pages:
        page.evaluate("""() => {
            const app = __floatWars;
            window.turnProof = {};
            const step = app.simulation.stepOnline.bind(app.simulation);
            app.simulation.stepOnline = (...args) => {
                const result = step(...args);
                if (app.simulation.simTickCount === 90) window.turnProof.hash = app.simulation.getOnlineStateHash();
                for (const action of args[0]) {
                    if (action.playerId === 6) window.turnProof.applied = (window.turnProof.applied ?? 0) + 1;
                }
                return result;
            };
        }""")
    host.locator("#btn-lobby-start").click()
    assert_landing(pages, backend)
    assert all(backend.room_joins[user] == 1 for user in ids)
    late_id = ids[-1]
    late = pages[-1]
    backend.offline.add(late_id)
    backend.room_sockets.pop(late_id)[0].close()
    backend.landing["endsAt"] = int(time.time() * 1000) - 1
    assert_match_runs(pages[:-1])
    host.wait_for_function("__floatWars.online.tick >= 60")
    assert late_id not in backend.hashes and late.evaluate("__floatWars.online.tick") == 0
    backend.offline.remove(late_id)
    assert_match_runs([late])
    for page in pages:
        page.wait_for_function("__floatWars.online.tick >= 90")
        assert page.evaluate("""([guest, player]) => {
            const { simulation, renderer } = __floatWars;
            const a = simulation.factions.get(1);
            const b = simulation.factions.get(2);
            return a.name === 'Łucja Gość' && b.name === 'Gracz testowy 2' &&
                a.flag.image === guest && b.flag.image === player &&
                Boolean(renderer.getPhotoFlag(a.flag.image)) && Boolean(renderer.getPhotoFlag(b.flag.image));
        }""", [guest_image, signed_image])
    assert len({page.evaluate("window.turnProof.hash") for page in pages}) == 1
    assert backend.room_joins[late_id] >= 2
    assert all(backend.room_joins[user] == 1 for user in ids[:-1])

    # Utrata połączenia już w meczu buforuje całą paczkę aż do ponownego połączenia.
    backend.offline.add(late_id)
    backend.room_sockets.pop(late_id)[0].close()
    expect(late.locator("#online-connection-status")).to_be_visible()
    assert late.evaluate("""() => {
        const app = __floatWars;
        return Array.from({length: 3}, () => app.online.queue('diplomacy', {
            action: 'send_gold', args: [1, 0.1],
        })).every(Boolean);
    }""")
    assert late.evaluate("__floatWars.online.pendingIntents.length") == 3
    backend.offline.remove(late_id)
    late.wait_for_function("__floatWars.online.pendingIntents.length === 0")
    assert any(user == late_id and len(batch) == 3 for user, batch in backend.intent_batches)
    late.wait_for_function("() => (window.turnProof.applied ?? 0) === 3")
    assert len([item for turn in backend.frames for item in turn["intents"] if item["playerId"] == 6]) == 3
    host.locator("#hud-reaction-toggle").click()
    host.locator('[data-map-emote="thumbs"]').click()
    for page in pages:
        page.wait_for_function("__floatWars.simulation.factions.get(1)?.mapReaction?.kind === 'thumbs'")
    print("PASS: publiczna emotka z HUD dociera do wszystkich 6 klientów.")
    assert not errors, errors
    for page in pages:
        page.context.close()
    print("PASS: 6 graczy, profile Gościa i konta na mapie, brak blokady w 0s, dogonienie tur i paczka poleceń po reconnect.")


def test_version_gate(browser):
    errors = []
    backend = LobbyBackend()
    host = new_client(browser, backend, HOST, errors)
    host.locator("#mode-create-btn").click()
    host.wait_for_function("window.__floatWars?.online?.lobbyOptionsKey")
    guest = new_client(browser, backend, GUEST, errors, "/?lobby=" + backend.room["code"])
    guest.wait_for_function("window.__floatWars?.online?.lobbyOptionsKey")
    host.wait_for_function("window.__floatWars?.online?.roster.length === 2")
    guest.evaluate("__floatWars.online.appVersion = 'Beta 1.9.2'")
    guest.locator("#btn-lobby-ready").click()
    host.locator("#btn-lobby-start").click()
    dialog = guest.locator("#online-version-dialog")
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("Masz starą wersję gry — odśwież stronę")
    reload = guest.get_by_role("button", name="🔄 Odśwież")
    expect(reload).to_be_visible()
    with guest.expect_navigation():
        reload.click()
    assert not errors, errors
    host.context.close()
    guest.context.close()
    print("PASS: różnica wersji pokazuje działający przycisk odświeżenia.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("FLOATWARS_CHROMIUM", "/usr/bin/chromium"))
        try:
            test_online_lobby(browser)
            test_online_lobby(browser, eliminated_id=1)
            test_single_host(browser)
            test_six_players_and_reconnect(browser)
            test_version_gate(browser)
        finally:
            browser.close()

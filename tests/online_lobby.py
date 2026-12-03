"""Start Vite with VITE_SUPABASE_URL=https://test-profile.example and
VITE_SUPABASE_ANON_KEY=sb_publishable_test, then run with Python Playwright."""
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
        self.nicks = {HOST: "Gość482", GUEST: "Gracz"}
        self.host_socket = None
        self.track_received = False
        self.landing = None
        self.control = dict(speed="normal", paused=False, revision=0, cooldowns={}, vote=None)

    def lobby_changed(self, reset=False):
        settings = self.room["settings"]
        settings["fwStateVersion"] += 1
        if reset:
            settings["fwRevision"] += 1
            settings["fwReady"] = []
        if self.host_socket:
            self.send(*self.host_socket, "broadcast", {
                "event": "fw_online_v1",
                "payload": {"kind": "lobby_status", "body": {"code": self.room["code"]}},
            })

    def match_changed(self):
        if self.host_socket:
            self.send(*self.host_socket, "broadcast", {
                "event": "fw_online_v1",
                "payload": {"kind": "state_changed", "body": {"matchId": self.manifest["matchId"]}},
            })

    def rpc(self, route, user):
        if route.request.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        name = route.request.url.rsplit("/", 1)[-1]
        body = route.request.post_data_json or {}
        result = {}
        if name == "signup":
            assert body["email"].endswith("@guest.floatwars.example")
            result = {
                "user": {"id": user}, "access_token": user,
                "refresh_token": "fixture", "expires_in": 3600,
            }
        elif name == "fw_register_lobby_guest":
            self.nicks[user] = body["p_nick"]
            result = True
        elif name == "fw_get_profile":
            result = {"nickname": self.nicks[user], "flag": None}
        elif name == "fw_host_lobby":
            assert user == HOST
            if self.room is None:
                self.room = dict(
                    code=body["p_code"], host_id=HOST, hostClientId=HOST, status="waiting",
                    players=[dict(id=HOST, clientId=HOST, nick=self.nicks[HOST])],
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
            assert user == GUEST
            self.room["players"].append(dict(id=GUEST, clientId=GUEST, nick=self.nicks[GUEST]))
            self.lobby_changed(reset=True)
            result = self.room
        elif name == "fw_lobby_status":
            result = self.room
        elif name == "fw_set_lobby_ready":
            assert user == GUEST and body["p_revision"] == self.room["settings"]["fwRevision"]
            self.room["settings"]["fwReady"] = [GUEST] if body["p_ready"] else []
            self.lobby_changed()
            result = self.room
        elif name == "fw_online_session":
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
            assert body["landing"] is True and body["rulesVersion"] == 18 and body["simulationVersion"] == 190
            self.landing = dict(loaded={}, picks={}, closed=False, endsAt=None)
            # Brak match_start sprawdza odzyskanie manifestu z pollingu.
            return {"status": "running"}
        if kind == "sync":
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
                endsAt=now + 15000, total=len(self.hashes))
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
        if kind == "command":
            if self.control["paused"] or self.control["vote"]:
                return {"accepted": False}
            item = {key: body[key] for key in ("id", "type", "payload")}
            item["playerId"] = 1 if user == HOST else 2
            if not any(item["id"] == old["id"] for old in self.commands):
                self.commands.append(item)
            return {"accepted": True}
        if kind == "frame":
            assert user == HOST
            if self.control["paused"] or self.control["vote"] or not self.landing["closed"]:
                return None
            commands = [dict(item, tick=body["tick"]) for item in sorted(self.commands, key=lambda item: item["playerId"])]
            self.commands.clear()
            frame = dict(body, commands=commands)
            self.frames.append(frame)
            return frame
        return {}

    @staticmethod
    def send(socket, topic, event, payload, ref=None):
        socket.send(json.dumps(dict(topic=topic, event=event, payload=payload, ref=ref)))

    def websocket(self, socket, user):
        def receive(raw):
            message = json.loads(raw)
            topic = message["topic"]
            event = message["event"]
            if topic.startswith("realtime:room:") and user == GUEST:
                # Ten klient ma dostęp do REST, lecz jego kanał Realtime jest niedostępny.
                socket.close()
                return
            if event in ("phx_join", "heartbeat"):
                self.send(socket, topic, "phx_reply", {"status": "ok"}, message["ref"])
            if event == "phx_join" and topic.startswith("realtime:room:"):
                self.host_socket = (socket, topic)
                # Realtime potwierdza subskrypcję bez opcjonalnego zdarzenia system.
            if event == "presence" and topic.startswith("realtime:room:"):
                self.track_received = True
        socket.on_message(receive)


def new_client(browser, backend, user, errors, path=""):
    context = browser.new_context(viewport={"width": 360, "height": 844}, ignore_https_errors=True)
    context.add_init_script("localStorage.setItem('floatwars.news.seenVersion','Beta 1.9')")
    nick = "Gość482" if user == HOST else "Gość483"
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
          const idx = app.simulation.ownerGrid.findIndex(owner => owner === guest.id);
          const pos = app.camera.worldToScreen(idx % app.simulation.width + 0.5, Math.floor(idx / app.simulation.width) + 0.5);
          const rect = app.canvas.getBoundingClientRect();
          app.handleRunningRightClick(pos.x + rect.left, pos.y + rect.top);
        }""")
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
    host.wait_for_function("__floatWars.online?.lobbyOptionsKey")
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




if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("FLOATWARS_CHROMIUM", "/usr/bin/chromium"))
        try:
            test_online_lobby(browser)
            test_online_lobby(browser, eliminated_id=1)
            test_single_host(browser)
        finally:
            browser.close()

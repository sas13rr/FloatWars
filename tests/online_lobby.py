"""Start Vite with VITE_SUPABASE_URL=https://test-profile.example and
VITE_SUPABASE_ANON_KEY=sb_publishable_test, then run with Python Playwright."""
import json
import os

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
        self.hashes = {}
        self.start_requests = []
        self.nicks = {HOST: "Gość482", GUEST: "Gracz"}
        self.host_socket = None
        self.track_received = False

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

    def rpc(self, route, user):
        if route.request.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        name = route.request.url.rsplit("/", 1)[-1]
        body = route.request.post_data_json or {}
        result = {}
        if name == "signup":
            assert user == HOST and body["email"].endswith("@guest.floatwars.example")
            result = {
                "user": {"id": HOST}, "access_token": "host-token",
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
        if kind == "start":
            self.start_requests.append(user)
            assert user == HOST and self.room["settings"]["fwReady"] == [GUEST]
            assert body["hostClientId"] == HOST
            assert [(p["id"], p["clientId"]) for p in body["players"]] == [(HOST, HOST), (GUEST, GUEST)]
            self.room["status"] = "running"
            self.manifest = body
            # Brak match_start sprawdza odzyskanie manifestu z pollingu.
            return {"status": "running"}
        if kind == "sync":
            return dict(
                status=self.room["status"], manifest=self.manifest,
                tick=self.frames[-1]["tick"] if self.frames else 0,
                ready=self.hashes, control=dict(speed="normal", paused=False, revision=0),
                frames=[frame for frame in self.frames if frame["from"] >= body["tick"]],
            )
        if kind == "ready":
            self.hashes[user] = body["hash"]
        if kind == "frame":
            assert user == HOST
            frame = dict(body, commands=[])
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


def new_client(browser, backend, user, errors):
    context = browser.new_context(viewport={"width": 360, "height": 844}, ignore_https_errors=True)
    context.add_init_script("localStorage.setItem('floatwars.news.seenVersion','Beta 1.7.1')")
    if user == GUEST:
        session = dict(login="Gracz", loginKey="gracz", userId=GUEST, accessToken="player-token", refreshToken="fixture")
        context.add_init_script(
            f"localStorage.setItem('floatwars.account.cloud-session.v1:{SUPABASE}',"
            f"JSON.stringify({{...{json.dumps(session)},expiresAt:Date.now()+3600000}}))"
        )
    else:
        context.add_init_script("localStorage.setItem('floatwars.player.nick','Gość482')")
    context.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())
    context.route(f"{SUPABASE}/**", lambda route: backend.rpc(route, user))
    context.route_web_socket("wss://test-profile.example/**", lambda socket: backend.websocket(socket, user))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text)
            if message.type == "error" and message.text.startswith(("Nie udało", "Desynchronizacja")) else None)
    page.goto(ORIGIN, wait_until="domcontentloaded")
    page.wait_for_function("__floatWars?.baseMapData")
    return page


def test_online_lobby(browser):
    errors = []
    backend = LobbyBackend()
    host = new_client(browser, backend, HOST, errors)
    player = new_client(browser, backend, GUEST, errors)
    host.locator("#mode-create-btn").click()
    host.wait_for_function("__floatWars.online?.lobbyOptionsKey")
    player.locator("#join-code-input").fill(backend.room["code"])
    player.locator("#join-code-btn").click()
    ready = player.locator("#lobby-ready-btn")
    start = host.locator("#lobby-start-btn")
    expect(ready).to_be_enabled()
    expect(player.locator("#lobby-start-btn")).to_be_hidden()
    expect(host.locator("#lobby-ready-btn")).to_be_hidden()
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
    for page in (host, player):
        page.evaluate("""() => {
          const app = __floatWars;
          window.started = 0;
          window.returned = false;
          const start = app.simulation.startOnlineMatch.bind(app.simulation);
          app.simulation.startOnlineMatch = (...args) => { window.started++; return start(...args); };
          const menu = app.returnToMainMenu.bind(app);
          app.returnToMainMenu = (...args) => { window.returned = true; return menu(...args); };
        }""")
    start.click()
    for page in (host, player):
        page.wait_for_function("__floatWars.state === 'running' && __floatWars.online?.tick >= 20")
        assert page.evaluate("window.started === 1 && !window.returned")
        expect(page.locator("#skip-countdown-btn")).to_be_hidden()
    assert backend.start_requests == [HOST]
    assert backend.hashes[HOST] == backend.hashes[GUEST]
    assert backend.track_received
    assert not errors, errors
    print("PASS: Gość jako Host, gotowość Gracza bez Realtime, jeden start i min. 20 ticków obu klientów.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("FLOATWARS_CHROMIUM", "/usr/bin/chromium"))
        try:
            test_online_lobby(browser)
        finally:
            browser.close()

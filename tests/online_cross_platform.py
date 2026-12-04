"""Run against Vite with a mock Supabase URL, using Playwright Chromium and WebKit."""
import os
import time

from playwright.sync_api import expect, sync_playwright

from online_lobby import GUEST, HOST, LobbyBackend, assert_initialization_once, assert_landing, assert_match_runs, new_client


class SlowFirstTurns(LobbyBackend):
    def __init__(self):
        super().__init__()
        self.blocked_sockets.clear()
        self.hold_first_turns = True
        self.requested_start_replay = False
        self.released_without_guest_ready = False

    def broadcast(self, kind, body, exclude=()):
        if kind == "turn" and self.hold_first_turns:
            exclude = (*exclude, GUEST)
        super().broadcast(kind, body, exclude)

    def online_request(self, user, kind, body):
        if kind == "turn" and body["turn"] == 1:
            self.released_without_guest_ready = GUEST not in self.hashes
        if kind == "ready" and user == GUEST and self.hold_first_turns:
            return {}
        if kind == "request_resync" and user == GUEST and self.hold_first_turns:
            assert body["mode"] == "turns" and body["tick"] == 0
            assert len(self.frames) >= 3
            self.requested_start_replay = True
            self.hold_first_turns = False
            return super().online_request(user, "sync_turns", body)
        result = super().online_request(user, kind, body)
        if kind in ("sync", "sync_turns") and user == GUEST and self.hold_first_turns:
            return {**result, "frames": [], "tick": 0}
        return result


def observe_checkpoint(page):
    page.evaluate("""() => {
      const room = __floatWars;
      const sim = room.simulation;
      const go = sim.stepOnline.bind(sim);
      window.hashesAtTick = {};
      sim.stepOnline = (...args) => {
        const value = go(...args);
        if (sim.simTickCount === 100 || sim.simTickCount === 200) {
          window.hashesAtTick[sim.simTickCount] = sim.getOnlineStateHash(room.online.turnNumber);
        }
        return value;
      };
    }""")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        backend = SlowFirstTurns()
        errors = []
        with playwright.chromium.launch(executable_path=os.getenv("FLOATWARS_CHROMIUM", "/usr/bin/chromium")) as desktop:
            with playwright.webkit.launch() as mobile:
                host = new_client(desktop, backend, HOST, errors)
                host.locator("#mode-create-btn").click()
                host.wait_for_function("window.__floatWars?.online?.lobbyOptionsKey")
                device = {key: value for key, value in playwright.devices["iPhone 13"].items()
                          if key != "default_browser_type"}
                guest = new_client(mobile, backend, GUEST, errors, "/?lobby=" + backend.room["code"], **device)
                guest.wait_for_function("window.__floatWars?.state === 'lobby'")
                guest.locator("#btn-lobby-ready").click()
                assert_initialization_once([host, guest])
                observe_checkpoint(host)
                observe_checkpoint(guest)
                host.locator("#btn-lobby-start").click()
                assert_landing([host, guest], backend)
                backend.landing["endsAt"] = int(time.time() * 1000) - 1
                assert_match_runs([host, guest])
                assert backend.released_without_guest_ready and backend.requested_start_replay
                assert host.evaluate("__floatWars.online.initialHash") == guest.evaluate("__floatWars.online.initialHash")

                backend.offline.add(GUEST)
                backend.room_sockets.pop(GUEST)[0].close()
                expect(guest.locator("#online-connection-status")).to_be_visible()
                tick = host.evaluate("__floatWars.online.tick")
                host.wait_for_function("tick => __floatWars.online.tick >= tick + 9", arg=tick)
                backend.offline.remove(GUEST)
                guest.evaluate("""() => {
                  document.dispatchEvent(new Event('visibilitychange'));
                  window.dispatchEvent(new Event('pageshow'));
                  window.dispatchEvent(new Event('online'));
                }""")
                for page in [host, guest]:
                    page.wait_for_function("window.hashesAtTick[200]", timeout=40000)
                assert host.evaluate("window.hashesAtTick") == guest.evaluate("window.hashesAtTick")
                assert host.evaluate("__fwDeterminismTest(777).hash") == guest.evaluate("__fwDeterminismTest(777).hash")
                expect(guest.locator("#online-connection-status")).to_be_hidden()
                assert not errors, errors
                print("PASS — Chromium + WebKit (iPhone 13): odtworzono pierwsze tury, wznowiono połączenie i uzyskano identyczne hashe.")

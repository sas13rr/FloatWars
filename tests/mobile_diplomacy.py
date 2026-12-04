"""Sprawdza dotyk i panel Dyplomacji w Chromium oraz WebKit na lokalnym buildzie."""
import os

from playwright.sync_api import expect, sync_playwright

from online_lobby import GUEST, LobbyBackend, new_client


def verify_mobile_diplomacy(browser, device, use_cdp):
    errors = []
    page = new_client(browser, LobbyBackend(), GUEST, errors, reduced_motion="reduce", **device)
    page.evaluate("""() => {
      const app = __floatWars;
      app.currentMatchSeed = 198;
      app.initializeLocalMatch(false);
      app.simulation.setPaused(true);
      app.hud.setLeaderboardCollapsed(true);
      window.mapTaps = 0;
      window.pans = 0;
      window.pinches = 0;
      app.handleRunningMapClick = () => window.mapTaps++;
      const pan = app.camera.panByScreenDelta.bind(app.camera);
      app.camera.panByScreenDelta = (...delta) => { window.pans++; pan(...delta); };
      const zoom = app.camera.zoomAtScreenPoint.bind(app.camera);
      app.camera.zoomAtScreenPoint = (...args) => { window.pinches++; zoom(...args); };
      app.renderer.getTacticalStructureAt = () => null;
    }""")
    page.wait_for_function("document.elementFromPoint(innerWidth / 2, innerHeight / 2) === __floatWars.canvas")
    target = page.evaluate("""() => {
      const { simulation: sim, camera, canvas } = __floatWars;
      const rect = canvas.getBoundingClientRect();
      for (const faction of sim.factions.values()) {
        if (faction.type !== 'nation') continue;
        const step = Math.max(1, Math.floor(faction.borderList.length / 16));
        for (let i = 0; i < faction.borderList.length; i += step) {
          const tile = faction.borderList[i];
          const gx = tile % sim.width;
          const gy = Math.floor(tile / sim.width);
          camera.centerOn(gx, gy, true);
          const p = camera.worldToScreen(gx + 0.5, gy + 0.5);
          const x = rect.left + p.x;
          const y = rect.top + p.y;
          if (document.elementFromPoint(x, y) === canvas && document.elementFromPoint(x + 50, y) === canvas) {
            return { x, y, gx, gy, id: faction.id };
          }
        }
      }
      throw new Error('Brak widocznego terytorium Nacji.');
    }""")
    client = page.context.new_cdp_session(page) if use_cdp else None
    x, y = target["x"], target["y"]

    def touch(kind, *points):
        if client:
            client.send("Input.dispatchTouchEvent", {
                "type": {"start": "touchStart", "move": "touchMove", "end": "touchEnd"}[kind],
                "touchPoints": [{"x": a, "y": b, "id": i} for i, (a, b) in enumerate(points)],
            })
        else:
            page.evaluate("""([type, points]) => {
              const { canvas } = __floatWars;
              const event = new Event('touch' + type, { bubbles: true, cancelable: true });
              Object.defineProperty(event, 'touches', {
                value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
              });
              canvas.dispatchEvent(event);
            }""", [kind, points])

    touch("start", (x, y))
    touch("move", (x + 8, y))
    page.wait_for_timeout(470)
    panel = page.locator("#diplomacy-popover")
    expect(panel).to_be_visible()
    expect(page.locator("#dip-alliance-btn")).to_be_visible()
    assert page.evaluate("__floatWars.hud.openDiplomacyNationId") == target["id"]
    touch("end")
    assert page.evaluate("[mapTaps, pans]") == [0, 0]
    page.locator("#dip-missile-orders").tap()
    expect(page.locator("#air-patrol-popover")).to_be_visible()
    page.evaluate("""() => {
      const { simulation: sim, hud } = __floatWars;
      const player = sim.getPlayerFaction();
      const tile = sim.ownerGrid.indexOf(player.id);
      player.techs.add('missile_silos');
      player.silos.push({ id: 'silo-1', x: tile % sim.width, y: Math.floor(tile / sim.width) });
      player.missileReadyTicks = { atom: sim.simTickCount + 100, hydro: sim.simTickCount + 200, mirv: sim.simTickCount + 600 };
      hud.syncMissileOrders(sim);
    }""")
    for kind, seconds in [("atom", 5), ("hydro", 10), ("mirv", 30)]:
        button = page.locator(f'[data-missile-type="{kind}"]')
        expect(button).to_contain_text(f"⏳ {seconds} s")
        expect(button).to_be_disabled()
    page.evaluate("() => __floatWars.hud.closeDiplomacy()")

    touch("start", (x, y))
    touch("end")
    assert page.evaluate("mapTaps") == 1
    touch("start", (x, y))
    touch("move", (x + 30, y))
    touch("end")
    assert page.evaluate("[mapTaps, pans]") == [1, 1]
    touch("start", (x, y), (x + 25, y))
    touch("move", (x - 15, y), (x + 40, y))
    touch("end")
    assert page.evaluate("[mapTaps, pinches]") == [1, 1]

    page.evaluate("""() => {
      const { callbacks } = __floatWars.hud;
      const propose = callbacks.onProposeAlliance;
      window.allianceTargets = [];
      callbacks.onProposeAlliance = (id) => {
        window.allianceTargets.push(id);
        return propose(id);
      };
    }""")
    for width, height in [(390, 844), (360, 800)]:
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("() => __floatWars.simulation.diplomacy.reset()")
        page.locator("#hud-leaderboard-toggle").tap()
        row = page.locator(".lb-row.is-diplomacy-target").first
        row.locator(".lb-diplomacy-icon").tap()
        expect(panel).to_be_visible()
        alliance = page.locator("#dip-alliance-btn")
        expect(alliance).to_have_text("Sojusz (5 min)")
        for element in (panel, alliance):
            bounds = element.bounding_box()
            assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= width
            assert bounds["y"] >= 0 and bounds["y"] + bounds["height"] <= height
        target_id = page.evaluate("__floatWars.hud.openDiplomacyNationId")
        clicks = page.evaluate("allianceTargets.length")
        alliance.tap()
        assert page.evaluate("allianceTargets.slice(-1)") == [target_id]
        assert page.evaluate("allianceTargets.length") == clicks + 1
        page.locator("#dip-close-btn").tap()
        expect(panel).to_be_hidden()
    assert not errors, errors
    page.context.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        for engine, profile in [(playwright.chromium, "Pixel 7"), (playwright.webkit, "iPhone 13")]:
            device = {key: value for key, value in playwright.devices[profile].items()
                      if key != "default_browser_type"}
            device["viewport"] = {"width": 390, "height": 844}
            launch = {"executable_path": os.getenv("FLOATWARS_CHROMIUM", "/usr/bin/chromium")} if engine.name == "chromium" else {}
            with engine.launch(**launch) as browser:
                verify_mobile_diplomacy(browser, device, engine.name == "chromium")
            print(f"PASS: {profile} — gesty mapy i działający Sojusz z rankingu przy 390×844 oraz 360×800.")

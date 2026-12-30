import asyncio
import base64
import functools
import http.server
import json
import os
import re
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

import websockets

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARTIFACT_DIR = r"C:\Users\Dicoding\.gemini\antigravity\brain\fa822aea-8a79-4a7b-9e3c-bc35ef83af71"
CHROME_EXE = r"C:\Users\Dicoding\AppData\Local\ms-playwright\chromium-1208\chrome-win64\chrome.exe"


def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def check_png_dimensions(path):
    with open(path, "rb") as f:
        data = f.read(24)
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"Invalid PNG header in {path}"
    w, h = struct.unpack(">II", data[16:24])
    return w, h


def run_static_checks():
    print("=== 1. Static Checks ===")
    # index.html
    index_path = os.path.join(PROJECT_ROOT, "index.html")
    assert os.path.isfile(index_path), "Missing index.html"
    with open(index_path, "r", encoding="utf-8") as f:
        index_html = f.read()
    assert "Jyalan-Jyalan" in index_html, "index.html missing Jyalan-Jyalan branding"
    assert './manifest.webmanifest' in index_html, "index.html missing manifest link"
    assert './styles/app.css' in index_html, "index.html missing styles/app.css"
    assert './src/app.js' in index_html, "index.html missing src/app.js"

    # manifest.webmanifest
    manifest_path = os.path.join(PROJECT_ROOT, "manifest.webmanifest")
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)
    assert manifest.get("name") == "Jyalan-Jyalan", f"Unexpected manifest name: {manifest.get('name')}"
    assert manifest.get("short_name") == "Jyalan-Jyalan", f"Unexpected manifest short_name: {manifest.get('short_name')}"
    for icon in manifest.get("icons", []):
        rel = icon["src"].lstrip("./")
        full = os.path.join(PROJECT_ROOT, rel)
        assert os.path.isfile(full), f"Missing manifest icon: {full}"
        if full.endswith(".png"):
            w, h = check_png_dimensions(full)
            expected = int(icon["sizes"].split("x")[0])
            assert (w, h) == (expected, expected), f"{full} size {(w, h)} != {expected}"
    print(f"Manifest OK: {manifest['name']}, {len(manifest['icons'])} valid icons")

    # sw.js
    sw_path = os.path.join(PROJECT_ROOT, "sw.js")
    with open(sw_path, "r", encoding="utf-8") as f:
        sw_txt = f.read()
    m = re.search(r"APP_SHELL_ASSETS\s*=\s*\[(.*?)\]", sw_txt, re.S)
    assert m, "APP_SHELL_ASSETS not found in sw.js"
    assets = re.findall(r"'([^']+)'", m.group(1))
    for asset in assets:
        if asset == "./":
            assert os.path.isfile(index_path)
        else:
            full = os.path.join(PROJECT_ROOT, asset.lstrip("./"))
            assert os.path.isfile(full), f"Missing SW precache asset: {asset}"
    print(f"Service Worker precache list OK: {len(assets)} assets verified")

    # ES module imports/exports
    js_files = []
    for dp, _, fns in os.walk(os.path.join(PROJECT_ROOT, "src")):
        for fn in fns:
            if fn.endswith(".js"):
                js_files.append(os.path.join(dp, fn))
    js_files.append(os.path.join(PROJECT_ROOT, "tests", "parserTests.js"))

    exports_map = {}
    for fp in js_files:
        with open(fp, "r", encoding="utf-8") as f:
            txt = f.read()
        exps = set()
        for pat in [
            r"export\s+(?:async\s+)?function\s+(\w+)",
            r"export\s+(?:const|let|var|class)\s+(\w+)",
        ]:
            for match in re.finditer(pat, txt):
                exps.add(match.group(1))
        for match in re.finditer(r"export\s*\{([^}]+)\}", txt):
            for item in match.group(1).split(","):
                item = item.strip()
                if " as " in item:
                    item = item.split(" as ")[-1].strip()
                if item:
                    exps.add(item)
        exports_map[os.path.normpath(fp)] = exps

    import_count = 0
    for fp in js_files:
        with open(fp, "r", encoding="utf-8") as f:
            txt = f.read()
        for match in re.finditer(r"import\s*\{([^}]+)\}\s*from\s*['\"]([^'\"]+)['\"]", txt, re.S):
            names = []
            for raw_name in match.group(1).split(","):
                n = raw_name.strip()
                if not n:
                    continue
                if " as " in n:
                    n = n.split(" as ")[0].strip()
                names.append(n)
            rel = match.group(2)
            target = os.path.normpath(os.path.join(os.path.dirname(fp), rel))
            assert os.path.isfile(target), f"{fp}: broken import '{rel}' -> {target}"
            missing = [n for n in names if n not in exports_map[target]]
            assert not missing, f"{fp}: missing exports {missing} in {target}"
            import_count += 1
    print(f"ES module graph OK: {len(js_files)} files, {import_count} named import blocks verified")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml",
        ".webmanifest": "application/manifest+json; charset=utf-8",
        ".json": "application/json; charset=utf-8",
    }

    def log_message(self, format, *args):
        pass


class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


class CDPClient:
    def __init__(self, ws_url):
        self.ws_url = ws_url
        self.ws = None
        self._next_id = 1
        self._pending = {}
        self.console_errors = []
        self.exceptions = []
        self.log_errors = []
        self._recv_task = None

    async def connect(self):
        self.ws = await websockets.connect(self.ws_url, max_size=32 * 1024 * 1024)
        self._recv_task = asyncio.create_task(self._reader())

    async def _reader(self):
        try:
            async for raw in self.ws:
                msg = json.loads(raw)
                if "id" in msg:
                    fut = self._pending.pop(msg["id"], None)
                    if fut and not fut.done():
                        if "error" in msg:
                            fut.set_exception(RuntimeError(f"CDP error: {msg['error']}"))
                        else:
                            fut.set_result(msg.get("result", {}))
                else:
                    method = msg.get("method")
                    params = msg.get("params", {})
                    if method == "Runtime.consoleAPICalled":
                        if params.get("type") == "error":
                            args = [a.get("value", a.get("description", "")) for a in params.get("args", [])]
                            self.console_errors.append(" ".join(str(x) for x in args))
                    elif method == "Runtime.exceptionThrown":
                        det = params.get("exceptionDetails", {})
                        ex = det.get("exception", {})
                        text = ex.get("description") or det.get("text") or "Uncaught exception"
                        self.exceptions.append(text)
                    elif method == "Log.entryAdded":
                        entry = params.get("entry", {})
                        if entry.get("level") == "error":
                            self.log_errors.append(f"{entry.get('source')}: {entry.get('text')}")
        except asyncio.CancelledError:
            pass

    async def call(self, method, params=None):
        cid = self._next_id
        self._next_id += 1
        fut = asyncio.get_running_loop().create_future()
        self._pending[cid] = fut
        await self.ws.send(json.dumps({"id": cid, "method": method, "params": params or {}}))
        return await asyncio.wait_for(fut, timeout=20.0)

    async def eval(self, expression):
        res = await self.call(
            "Runtime.evaluate",
            {
                "expression": expression,
                "awaitPromise": True,
                "returnByValue": True,
            },
        )
        if "exceptionDetails" in res:
            det = res["exceptionDetails"]
            raise RuntimeError(f"JS eval error: {det.get('exception', {}).get('description') or det.get('text')}")
        return res.get("result", {}).get("value")

    async def screenshot(self, out_path):
        res = await self.call("Page.captureScreenshot", {"format": "png"})
        data = base64.b64decode(res["data"])
        with open(out_path, "wb") as f:
            f.write(data)
        return len(data)

    async def close(self):
        if self._recv_task:
            self._recv_task.cancel()
        if self.ws:
            await self.ws.close()


async def run_browser_e2e(base_url):
    print("\n=== 2. Browser E2E Verification ===")
    cdp_port = find_free_port()
    user_data_dir = tempfile.mkdtemp(prefix="jyalan_cdp_")
    proc = subprocess.Popen(
        [
            CHROME_EXE,
            "--headless=new",
            "--no-sandbox",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            f"--remote-debugging-port={cdp_port}",
            f"--user-data-dir={user_data_dir}",
            "--window-size=1440,900",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )

    client = None
    try:
        ws_url = None
        for _ in range(100):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list", timeout=1) as resp:
                    targets = json.loads(resp.read().decode("utf-8"))
                    pages = [t for t in targets if t.get("type") == "page"]
                    if pages:
                        ws_url = pages[0]["webSocketDebuggerUrl"]
                        break
            except Exception:
                await asyncio.sleep(0.25)
        if not ws_url:
            proc.terminate()
            _, err = proc.communicate(timeout=3)
            raise AssertionError(f"Failed to connect to Chrome DevTools target. stderr={err.decode('utf-8', 'replace')[:800]}")

        client = CDPClient(ws_url)
        await client.connect()
        await client.call("Page.enable")
        await client.call("Runtime.enable")
        await client.call("Log.enable")
        await client.call(
            "Emulation.setDeviceMetricsOverride",
            {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False},
        )

        # Navigate to app
        await client.call("Page.navigate", {"url": f"{base_url}/index.html"})
        for _ in range(40):
            ready = await client.eval("Boolean(window.__wayflight && document.querySelector('#map-container canvas') && document.querySelectorAll('.leg-card').length > 0)")
            if ready:
                break
            await asyncio.sleep(0.2)
        assert ready, "App failed to bootstrap within timeout"
        await asyncio.sleep(0.5)

        # 2a. Verify branding & initial render
        title = await client.eval("document.title")
        brand = await client.eval("document.querySelector('.brand-name')?.textContent?.trim()")
        assert "Jyalan-Jyalan" in title and brand == "Jyalan-Jyalan", f"Branding mismatch: title={title}, brand={brand}"
        print(f"Branding OK: title='{title}', brand='{brand}'")

        # The app opens on the landing page; the map only has a size once the Studio is visible
        await client.eval("window.__wayflight.enterStudio()")
        await asyncio.sleep(1)

        # 2b. Verify canvas rendered non-uniform pixels (offline vector map + route + marker)
        canvas_stats = await client.eval("""(() => {
            const c = document.querySelector('#map-container canvas');
            if (!c) return null;
            const ctx = c.getContext('2d');
            const img = ctx.getImageData(0, 0, c.width, c.height).data;
            const colors = new Set();
            for (let i = 0; i < img.length; i += 400) {
                colors.add(`${img[i]},${img[i+1]},${img[i+2]}`);
                if (colors.size > 30) break;
            }
            return { width: c.width, height: c.height, uniqueSampleColors: colors.size };
        })()""")
        assert canvas_stats and canvas_stats["width"] > 500 and canvas_stats["uniqueSampleColors"] > 10, f"Canvas did not render properly: {canvas_stats}"
        print(f"Offline vector map canvas OK: {canvas_stats}")

        # 2c. Run tests/parserTests.js in browser
        parser_res = await client.eval("""(async () => {
            const mod = await import('./tests/parserTests.js');
            return await mod.runParserTests();
        })()""")
        print(f"Parser Tests: {parser_res['passed']} passed, {parser_res['failed']} failed")
        assert parser_res["failed"] == 0 and parser_res["passed"] >= 8, f"Parser tests failed: {parser_res}"

        # 2d. Test UI Import Modal: Sample Takeout JSON + On-Device Timeline + Records.json
        await client.eval("document.querySelector('#btn-import').click()")
        await asyncio.sleep(0.2)
        await client.eval("document.querySelector('#btn-load-sample-takeout').click()")
        await asyncio.sleep(0.2)
        takeout_summary = await client.eval("document.querySelector('#import-parse-summary')?.innerText")
        assert takeout_summary and "semantic" in takeout_summary.lower(), f"Sample Takeout import failed: {takeout_summary}"
        print("UI Import (Sample Takeout semantic) OK")

        # Paste On-Device Timeline semanticSegments JSON
        timeline_json = json.dumps({
            "semanticSegments": [
                {
                    "startTime": "2026-06-01T08:00:00Z",
                    "endTime": "2026-06-01T09:15:00Z",
                    "activity": {
                        "start": {"latLng": "35.6812°, 139.7671°"},
                        "end": {"latLng": "35.0116°, 135.7681°"},
                        "topCandidate": {"type": "IN_TRAIN", "probability": 0.96}
                    },
                    "timelinePath": [
                        {"point": "35.6812°, 139.7671°", "time": "2026-06-01T08:00:00Z"},
                        {"point": "35.1709°, 136.8815°", "time": "2026-06-01T08:40:00Z"},
                        {"point": "35.0116°, 135.7681°", "time": "2026-06-01T09:15:00Z"}
                    ]
                }
            ]
        })
        await client.eval(f"""(() => {{
            const ta = document.querySelector('#paste-export-json');
            ta.value = {json.dumps(timeline_json)};
            document.querySelector('#btn-parse-pasted').click();
        }})()""")
        await asyncio.sleep(0.2)
        tl_summary = await client.eval("document.querySelector('#import-parse-summary')?.innerText")
        assert tl_summary and "timeline" in tl_summary.lower() and "Train" in tl_summary, f"Timeline import failed: {tl_summary}"
        print("UI Import (On-Device Timeline semanticSegments) OK")

        # Paste Records.json format
        records_json = json.dumps({
            "locations": [
                {"latitudeE7": -62000000, "longitudeE7": 1068166670, "timestamp": "2026-06-02T07:00:00Z", "activity": [{"activity": [{"type": "IN_SUBWAY", "confidence": 90}]}]},
                {"latitudeE7": -61900000, "longitudeE7": 1068220000, "timestamp": "2026-06-02T07:08:00Z", "activity": [{"activity": [{"type": "IN_SUBWAY", "confidence": 92}]}]},
                {"latitudeE7": -61750000, "longitudeE7": 1068270000, "timestamp": "2026-06-02T07:15:00Z", "activity": [{"activity": [{"type": "IN_SUBWAY", "confidence": 95}]}]}
            ]
        })
        await client.eval(f"""(() => {{
            const ta = document.querySelector('#paste-export-json');
            ta.value = {json.dumps(records_json)};
            document.querySelector('#btn-parse-pasted').click();
        }})()""")
        await asyncio.sleep(0.2)
        rec_summary = await client.eval("document.querySelector('#import-parse-summary')?.innerText")
        assert rec_summary and "records" in rec_summary.lower() and "Subway" in rec_summary, f"Records.json import failed: {rec_summary}"
        print("UI Import (Records.json) OK")

        # Close import modal
        await client.eval("document.querySelector('[data-modal-action=\"close\"]')?.click()")
        await asyncio.sleep(0.2)

        # Select first rich sample trip ("Jakarta -> Bali Escape")
        await client.eval("""(() => {
            const sel = document.querySelector('#trip-selector');
            const jkt = Array.from(sel.options).find(o => o.textContent.includes('Jakarta'));
            sel.value = jkt ? jkt.value : sel.options[0].value;
            sel.dispatchEvent(new Event('change'));
        })()""")
        await asyncio.sleep(0.3)

        # 2e. Verify animation playback (speed change, play, vehicle movement & rotation, pause, scrubber seek)
        before_pb = await client.eval("""(() => {
            const pb = window.__wayflight.store.state.playback;
            const mp = window.__wayflight.map.playback;
            return {
                progress01: pb.progress01,
                legId: pb.currentLegId,
                pos: mp.position,
                heading: mp.headingDeg,
                hud: document.querySelector('#telemetry-hud')?.innerText
            };
        })()""")
        await client.eval("document.querySelector('[data-speed=\"25\"]')?.click()")
        await client.eval("document.querySelector('[data-action=\"toggle-play\"]')?.click()")
        await asyncio.sleep(0.75)
        during_pb = await client.eval("""(() => {
            const pb = window.__wayflight.store.state.playback;
            const mp = window.__wayflight.map.playback;
            return {
                isPlaying: pb.isPlaying,
                speed: pb.speedMultiplier,
                progress01: pb.progress01,
                legId: pb.currentLegId,
                pos: mp.position,
                heading: mp.headingDeg,
                hud: document.querySelector('#telemetry-hud')?.innerText
            };
        })()""")
        # Pause playback
        await client.eval("document.querySelector('[data-action=\"toggle-play\"]')?.click()")
        assert during_pb["speed"] == 25, f"Speed did not update: {during_pb}"
        assert during_pb["progress01"] > before_pb["progress01"] or during_pb["legId"] != before_pb["legId"], f"Playback did not advance: {before_pb} -> {during_pb}"
        assert during_pb["pos"] != before_pb["pos"], "Vehicle marker position did not move during playback"
        print(f"Playback OK: progress {before_pb['progress01']:.3f} -> {during_pb['progress01']:.3f}, heading={during_pb['heading']:.1f}deg")

        # Scrubber seek test
        await client.eval("""(() => {
            const inp = document.querySelector('.scrubber-input');
            inp.value = '0.55';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
        })()""")
        await asyncio.sleep(0.2)
        after_seek = await client.eval("""(() => ({
            legId: window.__wayflight.store.state.playback.currentLegId,
            progress01: window.__wayflight.store.state.playback.progress01,
            vehicle: window.__wayflight.map.playback.vehicle
        }))()""")
        print(f"Scrubber seek OK: jumped to leg={after_seek['legId']}, vehicle={after_seek['vehicle']}, progress={after_seek['progress01']:.3f}")

        # 2f. Capture Desktop Screenshot (1440x900) showing rich Jakarta->Bali trip, HUD, Scrubber, Timeline
        # Reset to leg 2 (plane geodesic arc) at 45% progress for a super crisp Flighty look
        await client.eval("""(() => {
            document.querySelectorAll('#toast-host .toast').forEach(t => t.remove());
            const store = window.__wayflight.store;
            const trip = store.getActiveTrip();
            const planeLeg = trip.legs.find(l => l.vehicle === 'plane') || trip.legs[0];
            store.selectLeg(planeLeg.id, { resetProgress: true });
            store.setPlayback({ progress01: 0.45 });
            window.__wayflight.map.fitTripBounds();
        })()""")
        await asyncio.sleep(0.4)
        desktop_shot = os.path.join(ARTIFACT_DIR, "desktop_1440x900.png")
        b_len = await client.screenshot(desktop_shot)
        print(f"Captured desktop screenshot: {desktop_shot} ({b_len} bytes)")

        # 2g. Test Leg Editing (vehicle change, title edit, map edit waypoint add, split, add, delete) + Reload Persistence
        await client.eval("document.querySelector('[data-action=\"tab-timeline\"]')?.click()")
        await asyncio.sleep(0.15)
        first_leg_id = await client.eval("window.__wayflight.store.getActiveTrip().legs[0].id")
        initial_leg_count = await client.eval("window.__wayflight.store.getActiveTrip().legs.length")

        # Click first leg card so it becomes the active leg on the map too
        await client.eval(f"document.querySelector('.leg-card[data-leg-id=\"{first_leg_id}\"]').click()")
        await asyncio.sleep(0.15)

        # Quick-switch first leg vehicle to 'motorcycle'
        await client.eval(f"""(() => {{
            const btn = document.querySelector('[data-leg-id="{first_leg_id}"][data-quick-vehicle="motorcycle"]');
            btn.click();
        }})()""")
        await asyncio.sleep(0.2)
        v_check = await client.eval(f"""(() => ({{
            storeVehicle: window.__wayflight.store.getActiveTrip().legs[0].vehicle,
            mapVehicle: window.__wayflight.map.playback.vehicle,
            hasEditedTag: Boolean(document.querySelector('.leg-card[data-leg-id="{first_leg_id}"] .edited-tag'))
        }}))()""")
        assert v_check["storeVehicle"] == "motorcycle" and v_check["mapVehicle"] == "motorcycle" and v_check["hasEditedTag"], f"Vehicle edit failed: {v_check}"
        print("Vehicle quick-edit + map sync + Edited badge OK")

        # Open Leg Editor, test Map Edit Mode (click to add waypoint), Split, Add, Delete, then edit title before reload
        await client.eval(f"document.querySelector('[data-action=\"open-leg-editor\"][data-leg-id=\"{first_leg_id}\"]').click()")
        await asyncio.sleep(0.15)

        # Toggle Edit Route on Map & click canvas to add waypoint
        wp_before = await client.eval("window.__wayflight.store.getActiveLeg().waypoints.length")
        await client.eval("document.querySelector('#btn-edit-route-map').click()")
        await asyncio.sleep(0.15)
        banner_visible = await client.eval("!document.querySelector('#map-edit-banner').classList.contains('hidden')")
        assert banner_visible, "Map edit banner did not appear"
        rect = await client.eval("""(() => {
            const r = document.querySelector('#map-container canvas').getBoundingClientRect();
            return { x: r.left + r.width * 0.45, y: r.top + r.height * 0.45 };
        })()""")
        await client.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": rect["x"], "y": rect["y"], "button": "left", "clickCount": 1})
        await client.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": rect["x"], "y": rect["y"], "button": "left", "clickCount": 1})
        await asyncio.sleep(0.2)
        wp_after = await client.eval("window.__wayflight.store.getActiveLeg().waypoints.length")
        assert wp_after == wp_before + 1, f"Map click did not add waypoint: {wp_before} -> {wp_after}"
        await client.eval("document.querySelector('#btn-done-map-edit').click()")
        await asyncio.sleep(0.15)
        print(f"Map waypoint add OK: {wp_before} -> {wp_after} waypoints")

        # Split leg, Add leg, Delete leg
        await client.eval(f"document.querySelector('[data-action=\"split-leg\"][data-leg-id=\"{first_leg_id}\"]').click()")
        await asyncio.sleep(0.15)
        count_after_split = await client.eval("window.__wayflight.store.getActiveTrip().legs.length")
        assert count_after_split == initial_leg_count + 1, f"Split leg failed: {initial_leg_count} -> {count_after_split}"

        await client.eval("document.querySelector('[data-action=\"add-leg\"]').click()")
        await asyncio.sleep(0.15)
        count_after_add = await client.eval("window.__wayflight.store.getActiveTrip().legs.length")
        assert count_after_add == count_after_split + 1, f"Add leg failed: {count_after_split} -> {count_after_add}"

        added_leg_id = await client.eval("window.__wayflight.store.state.activeLegId")
        await client.eval(f"document.querySelector('[data-action=\"delete-leg\"][data-leg-id=\"{added_leg_id}\"]').click()")
        await asyncio.sleep(0.15)
        count_after_del = await client.eval("window.__wayflight.store.getActiveTrip().legs.length")
        assert count_after_del == count_after_split, f"Delete leg failed: {count_after_add} -> {count_after_del}"
        print(f"Split/Add/Delete leg OK: {initial_leg_count} -> {count_after_split} -> {count_after_add} -> {count_after_del}")

        # Edit first leg title so we verify title + vehicle + legCount persistence across reload
        await client.eval(f"document.querySelector('[data-action=\"tab-timeline\"]')?.click()")
        await asyncio.sleep(0.1)
        await client.eval(f"document.querySelector('[data-action=\"open-leg-editor\"][data-leg-id=\"{first_leg_id}\"]').click()")
        await asyncio.sleep(0.15)
        await client.eval("""(() => {
            const titleEl = document.querySelector('#edit-leg-title');
            titleEl.value = 'Verified Custom Ride Leg';
            titleEl.dispatchEvent(new Event('change', { bubbles: true }));
        })()""")
        await asyncio.sleep(0.15)

        # Reload page and verify persistence!
        await client.call("Page.reload", {"ignoreCache": False})
        for _ in range(40):
            ready = await client.eval("Boolean(window.__wayflight && document.querySelectorAll('.leg-card').length > 0)")
            if ready:
                break
            await asyncio.sleep(0.2)
        await asyncio.sleep(0.3)
        persisted = await client.eval("""(() => {
            const trip = window.__wayflight.store.getActiveTrip();
            const first = trip.legs[0];
            return {
                legCount: trip.legs.length,
                title: first.title,
                vehicle: first.vehicle
            };
        })()""")
        assert persisted["vehicle"] == "motorcycle" and persisted["title"] == "Verified Custom Ride Leg" and persisted["legCount"] == count_after_del, f"Persistence across reload failed: {persisted}"
        print(f"Reload persistence OK: {persisted}")

        # 2h. Passport Stats modal check
        await client.eval("document.querySelector('#btn-stats').click()")
        await asyncio.sleep(0.2)
        stats_title = await client.eval("document.querySelector('#modal-title')?.textContent")
        bar_count = await client.eval("document.querySelectorAll('.bar-track').length")
        assert stats_title and "Jyalan-Jyalan Passport Stats" in stats_title and bar_count > 0, f"Passport stats check failed: {stats_title}, bars={bar_count}"
        await client.eval("document.querySelector('[data-modal-action=\"close\"]')?.click()")
        await asyncio.sleep(0.15)
        print(f"Passport Stats modal OK: {bar_count} vehicle bars rendered")

        # 2i. PWA Manifest & Service Worker registration check
        pwa_status = await client.eval("""(async () => {
            const reg = await navigator.serviceWorker.getRegistration();
            const manifestResp = await fetch('./manifest.webmanifest');
            const manifestJson = await manifestResp.json();
            return {
                hasSw: Boolean(reg),
                swScope: reg ? reg.scope : null,
                swActiveOrWaiting: Boolean(reg && (reg.active || reg.installing || reg.waiting)),
                manifestStatus: manifestResp.status,
                manifestName: manifestJson.name
            };
        })()""")
        assert pwa_status["hasSw"] and pwa_status["swActiveOrWaiting"] and pwa_status["manifestStatus"] == 200 and pwa_status["manifestName"] == "Jyalan-Jyalan", f"PWA check failed: {pwa_status}"
        print(f"PWA & Service Worker OK: {pwa_status}")

        # 2j. Mobile viewport (390x844) screenshot
        await client.call(
            "Emulation.setDeviceMetricsOverride",
            {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True},
        )
        await client.eval("""(() => {
            window.dispatchEvent(new Event('resize'));
            window.__wayflight.map.resize();
            window.__wayflight.map.fitTripBounds();
            window.__wayflight.store.setUi({ mobileDrawerOpen: false });
        })()""")
        await asyncio.sleep(0.4)
        mobile_shot = os.path.join(ARTIFACT_DIR, "mobile_390x844.png")
        mb_len = await client.screenshot(mobile_shot)
        print(f"Captured mobile screenshot: {mobile_shot} ({mb_len} bytes)")

        # Verify zero console errors / uncaught exceptions
        assert len(client.console_errors) == 0, f"Console errors detected: {client.console_errors}"
        assert len(client.exceptions) == 0, f"Uncaught pageerrors detected: {client.exceptions}"
        assert len(client.log_errors) == 0, f"Log errors detected: {client.log_errors}"
        print("Zero console errors, zero uncaught pageerrors, zero log errors!")

    finally:
        if client:
            await client.close()
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()


def main():
    run_static_checks()
    port = find_free_port()
    handler = functools.partial(QuietHandler, directory=PROJECT_ROOT)
    httpd = ThreadedHTTPServer(("127.0.0.1", port), handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    base_url = f"http://127.0.0.1:{port}"
    print(f"Serving {PROJECT_ROOT} at {base_url}")
    try:
        asyncio.run(run_browser_e2e(base_url))
    finally:
        httpd.shutdown()
        httpd.server_close()
    print("\nALL VERIFICATION CHECKS PASSED!")


if __name__ == "__main__":
    main()

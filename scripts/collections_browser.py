"""Exercise the owner and buyer interfaces against a disposable local API."""
from contextlib import contextmanager, ExitStack
from pathlib import Path
import os
import re
import socket
import subprocess
import tempfile
import time
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def local_server(command, cwd, ready_path, **env):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen([*command, str(port)], cwd=cwd, env={**os.environ, **env})
    try:
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                raise RuntimeError(f"Server exited during startup: {command}")
            try:
                with urlopen(url + ready_path, timeout=5) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(0.5)
        else:
            raise RuntimeError(f"Server failed to start at {url}")
        yield url
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def run():
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        clock = tmp / "today"
        clock.write_text("2026-12-14")
        api = stack.enter_context(local_server(
            ["node", "--import", "tsx", "packages/api/test/fixtures/journeyServer.ts", str(clock)],
            ROOT, "/health",
        ))
        dashboard = stack.enter_context(local_server(
            ["node", "../../node_modules/next/dist/bin/next", "start" if os.getenv("RINMUKTI_TEST_NEXT") == "start" else "dev", "-H", "127.0.0.1", "-p"],
            ROOT / "apps/dashboard", "/login", RINMUKTI_API_URL=api,
        ))
        playwright = stack.enter_context(sync_playwright())
        browser = playwright.chromium.launch(channel=os.getenv("PLAYWRIGHT_CHANNEL") or None)
        stack.callback(browser.close)
        owner = browser.new_page(viewport={"width": 1280, "height": 900})
        buyer = browser.new_page(viewport={"width": 390, "height": 844})
        errors = []
        for page in (owner, buyer):
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.set_default_timeout(60000)
        expect.set_options(timeout=30000)

        def go(route):
            owner.goto(dashboard + route)
            owner.wait_for_load_state("networkidle")

        def click(name):
            owner.get_by_role("button", name=name, exact=True).click()

        def upload(balance, status, paid_on, save, number="RM-30", due="2026-12-14"):
            go("/upload")
            csv = ("Invoice Number,Customer Name,Customer Code,Customer Phone,Invoice Date,"
                   "Due Date,Total,Balance,Invoice Status,Paid On\n"
                   f"{number},Lotus Mills,L30,9876543210,2026-12-01,{due},200000,"
                   f"{balance},{status},{paid_on}")
            owner.locator("input[type=file]").set_input_files(
                {"name": "journey.csv", "mimeType": "text/csv", "buffer": csv.encode()}
            )
            click("Read the file")
            click("Save 1 bill")
            expect(owner.get_by_role("status").filter(has_text=save).first).to_be_visible()

        go("/login")
        expect(owner.locator("form[data-api-origin]")).to_have_attribute("data-api-origin", api)
        owner.fill("[name=code]", "TAPI")
        owner.fill("[name=pin]", "2468")
        click("Sign in")
        owner.wait_for_url(dashboard + "/")
        upload("200000", "Sent", "", "Saved: 1 added")
        go("/activity")
        click("Send due reminders now")
        expect(owner.get_by_text("1 simulated message recorded, not sent.", exact=True)).to_be_visible()
        owner.get_by_role("link", name="See every reminder").click()
        owner.get_by_text("What happened", exact=True).first.click()
        match = re.search(re.escape(api) + r"/b/[a-zA-Z0-9_-]+", owner.locator("main").inner_text())
        assert match, "Expected a local buyer link in the mock reminder"
        buyer.goto(match[0])
        buyer.get_by_text("Request an installment plan").click()
        for index, day in enumerate([15, 16, 22, 29], 1):
            buyer.locator(f"[name=date{index}]").fill(f"2026-12-{day}")
        buyer.get_by_text("Send for approval").click()
        expect(buyer.get_by_text("Installments · pending")).to_be_visible()
        go("/installments")
        click("Approve plan")
        expect(owner.get_by_text("Approved. The buyer sees", exact=False)).to_be_visible()
        clock.write_text("2026-12-15")
        buyer.goto(match[0])
        buyer.get_by_text("Pay installment 1", exact=False).click()
        buyer.get_by_text("simulated UPI", exact=False).first.click()
        expect(buyer.locator("body")).to_contain_text("₹50,000.00")
        expect(buyer.get_by_text("Payment receipt", exact=True)).to_be_visible()

        clock.write_text("2026-12-17")
        go("/activity")
        click("Send due reminders now")
        expect(owner.get_by_text("New calls for you: 1.", exact=False)).to_be_visible()
        go("/tasks")
        expect(owner.locator(".calls > div")).to_have_count(1)
        expect(owner.locator(".calls")).to_contain_text("₹1,50,000")
        go("/ask")
        owner.get_by_label("Your question").fill("What money is past its due date?")
        click("Ask")
        click("Suggest a question with AI")
        answer = owner.locator("[aria-live=polite] section.card").last
        expect(answer).to_contain_text("Did you mean this question?")
        expect(answer).not_to_contain_text("₹")
        answer.get_by_role("button", name="How much is overdue?").click()
        expect(answer.locator("h3")).to_have_text("₹1,50,000 overdue")
        go("/recovery")
        with owner.expect_download() as download:
            owner.get_by_text("Download PDF").click()
        assert download.value.path().read_bytes().startswith(b"%PDF-")
        go("/briefing")
        if owner.locator("dialog.tour[open]").count():
            click("Skip the tour")
        click("Save today’s now")
        expect(owner.locator('#briefing dt:text-is("Overdue") + dd')).to_contain_text("₹1,50,000")
        expect(owner.locator('.metric[href="/activity"] strong')).to_have_text("₹50,000")

        clock.write_text("2026-12-18")
        upload("0", "Paid", "2026-12-18", "1 updated")
        go("/briefing")
        expect(owner.locator('.metric[href="/activity"] strong')).to_have_text("₹2,00,000")
        expect(owner.locator('#briefing dt:text-is("Overdue") + dd')).to_contain_text("₹1,50,000")
        go("/tasks")
        expect(owner.get_by_text("Nobody to call right now.")).to_be_visible()
        # This fixture has an injected fake dialer. No Twilio network or secrets.
        upload("200000", "Sent", "", "Saved: 1 added", "RM-34", "2026-12-26")
        go("/voice")
        bill = owner.locator('input[name="invoice"][type="radio"]')
        expect(bill).to_have_count(1, timeout=5000)
        bill.check(timeout=5000)
        expect(owner.get_by_role("button", name="Schedule simulated call")).to_be_visible()
        owner.locator("[name=consent]").check()
        owner.get_by_label("Place a real call with Twilio").check()
        expect(owner.locator("[name=consent]")).not_to_be_checked()
        owner.locator("[name=consent]").check()
        owner.get_by_label("Offer spoken replies").check()
        expect(owner.locator("[name=consent]")).not_to_be_checked()
        owner.locator("[name=consent]").check()
        click("Schedule live Twilio call")
        expect(owner.get_by_text("Live Twilio reminder scheduled.")).to_be_visible()
        expect(owner.get_by_text("Twilio voice · Call scheduled", exact=False)).to_be_visible()
        clock.write_text("2026-12-23")
        click("Run due calls, including live")
        expect(owner.get_by_text("Calling, no result yet", exact=False)).to_be_visible()
        assert not errors, errors
        print("Collections browser journey passed")


if __name__ == "__main__":
    run()

"""M101: run after a local dashboard production build. Uses only in-memory fictional sellers."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import re
import tempfile
import time

from playwright.sync_api import sync_playwright, expect
from collections_browser import ROOT, local_server


def run():
    with ExitStack() as stack:
        story = Path(stack.enter_context(tempfile.TemporaryDirectory())) / "story.json"
        api = stack.enter_context(local_server(
            ["node", "--import", "tsx", "packages/api/test/fixtures/finaleServer.ts", str(story)], ROOT, "/ready"))
        data = json.loads(story.read_text())
        site = stack.enter_context(local_server(
            ["node", "../../node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p"],
            ROOT / "apps/dashboard", "/login", RINMUKTI_API_URL=api, RINMUKTI_PUBLIC_URL=api,
            NEXT_TELEMETRY_DISABLED="1"))
        pw = stack.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel=os.getenv("PLAYWRIGHT_CHANNEL") or None)
        stack.callback(browser.close)
        errors = []

        def page(width, height):
            p = browser.new_page(viewport={"width": width, "height": height})
            p.on("pageerror", lambda exc: errors.append(type(exc).__name__))
            p.set_default_timeout(10000)
            return p

        def visit(p, url, label):
            start = time.perf_counter()
            response = p.goto(url)
            assert response and response.ok, label
            ms = round((time.perf_counter() - start)*1000)
            p.wait_for_load_state("networkidle")
            overflow = p.evaluate("document.documentElement.scrollWidth - innerWidth")
            print(label, ms, "ms to load, overflow", overflow, flush=True)
            assert overflow <= 1, label

        def login(p, code):
            visit(p, site + "/login", "Login")
            expect(p.locator("form[data-api-origin]")).to_have_attribute("data-api-origin", api)
            p.fill("[name=code]", code)
            p.fill("[name=pin]", "2468")
            p.get_by_role("button", name="Sign in", exact=True).click()
            p.wait_for_url(site + "/")
            p.wait_for_load_state("networkidle")

        owner, phone = page(1366, 768), page(390, 844)
        login(owner, "SAMPLE")
        def cash():
            r = owner.request.get(site + "/cash/now")
            assert r.ok
            return r.json()["forecast"]

        expect(owner.locator('[data-tour="cash"]')).to_contain_text("60,000")
        assert cash()["expected"]["shortOn"] == data["sample"]["payroll"]
        visit(owner, site + "/installments", "Installments")
        if not owner.locator(".plan-ask").count():
            owner.get_by_text("See what this does to your cash").first.click()
        expect(owner.locator("body")).to_contain_text("40,000")
        expect(owner.locator(".plan-ask textarea")).to_have_value(re.compile("60,000"))
        owner.get_by_role("button", name="Decline and ask for this").click()
        owner.wait_for_url("**/installments?saved=*")
        sample = data["sample"]
        buyer = api + sample["buyerPage"]
        visit(phone, buyer, "Buyer mobile")
        expect(phone.locator("body")).to_contain_text("60,000")
        phone.get_by_text("Request an installment plan", exact=True).click()
        for key, value in dict(date1=sample["first"], date2=sample["second"], amount1="60000", amount2="140000").items():
            phone.fill(f'[name="{key}"]', value)
        phone.get_by_role("button", name="Send for approval").click()
        visit(owner, site + "/installments", "Installments repeat")
        owner.get_by_role("button", name="Approve plan", exact=True).click()
        owner.wait_for_url("**/installments?saved=*")
        visit(phone, buyer, "Buyer mobile repeat")
        phone.get_by_role("button", name=re.compile("Pay installment 1")).click()
        checkout = phone.url
        phone.get_by_role("button", name=re.compile("simulated UPI")).click()
        expect(phone.get_by_text("Payment receipt", exact=True)).to_be_visible()
        assert cash()["expected"]["shortOn"] is None
        phone.goto(checkout)
        phone.get_by_role("button", name="Resend the same event").click()
        assert cash()["startBalance"] == 130000
        visit(owner, site + "/", "Today after replay")
        expect(owner.locator("body")).to_contain_text("1,40,000")
        trade = page(390, 844)
        login(trade, "TRADE")
        visit(trade, site + "/buyers/OM", "Buyer profile mobile")
        trade.get_by_text("Check a new order against this and your cash").click()
        trade.wait_for_load_state("networkidle")
        for key, value in data["order"].items():
            trade.fill(f'[name="{key}"]', value)
        trade.get_by_role("button", name="Check my cash too").click()
        expect(trade.locator("body")).to_contain_text("Ask for ₹80,000")
        expect(trade.locator("body")).to_contain_text("40,000")
        assert trade.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert not errors, errors
        print("Both finale journeys passed")


if __name__ == "__main__":
    run()

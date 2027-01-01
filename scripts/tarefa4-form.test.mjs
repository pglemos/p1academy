import assert from "node:assert/strict";
import { test } from "node:test";
import puppeteer from "puppeteer-core";

const local = process.env.P1_TEST_URL || "http://127.0.0.1:31847";
const withTurnstile = process.env.P1_TEST_TURNSTILE === "1";

test("Formulário exibe 429, preserva campos e permite reenviar", async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_EXECUTABLE_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  try {
    const page = await browser.newPage();
    const requests = [];
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin === "https://challenges.cloudflare.com" && url.pathname === "/turnstile/v0/api.js") {
        assert.ok(withTurnstile);
        return request.respond({ contentType: "application/javascript", body: `
          window.turnstile = {
            render(container, options) {
              options.callback("first-token");
              window.renewChallenge = () => options.callback("renewed-token");
              return "mock-widget";
            },
            reset() { document.body.dataset.challengeReset = "true"; },
            remove() {},
          };
        ` });
      }
      if (url.origin !== local) return request.abort();
      if (url.pathname === "/api/p1/registrations") {
        requests.push(request.postData());
        return request.respond(requests.length === 1
          ? { status: 429, contentType: "text/plain", body: "Too Many Requests" }
          : { status: 201, contentType: "application/json", body: JSON.stringify({ protocol: "MOCK" }) });
      }
      return request.continue();
    });

    await page.goto(local + "/campeonatos#inscricao");
    await page.waitForSelector(".championship-form button[type=submit]:enabled");
    for (const [name, value] of Object.entries({
      fullName: "Piloto fictício", cpf: "123", birthDate: "01/01/2000",
      whatsapp: "000", email: "piloto@example.test", city: "Betim",
      age: "26", weight: "70", availability: "Domingo",
      emergencyContactName: "Contato fictício", emergencyContactPhone: "000",
    })) {
      await page.locator(`.championship-form [name="${name}"]`).fill(value);
    }
    for (const checkbox of await page.$$(".championship-form input[type=checkbox]")) {
      await checkbox.click();
    }
    const submit = ".championship-form button[type=submit]";
    await page.locator(submit).click();
    await page.waitForFunction(() => document.querySelector(".championship-form [role=alert]")?.textContent
      .includes("Muitas tentativas de inscrição"));
    assert.equal(await page.$eval("[name=fullName]", (field) => field.value), "Piloto fictício");
    await page.waitForFunction((selector, expected) => document.querySelector(selector)?.disabled === expected, {}, submit, withTurnstile);
    if (withTurnstile) {
      assert.equal(await page.evaluate(() => document.body.dataset.challengeReset), "true");
      await page.evaluate(() => window.renewChallenge());
    }
    await page.locator(submit).click();
    await page.waitForSelector(".registration-protocol");
    assert.equal(await page.$eval(".registration-protocol strong", (protocol) => protocol.textContent), "MOCK");
    assert.deepEqual(requests.map((body) => JSON.parse(body).turnstileToken), withTurnstile ? ["first-token", "renewed-token"] : ["", ""]);
  } finally {
    await browser.close();
  }
});

test("Página do campeonato mostra o aviso de cronometragem sem fonte configurada", async () => {
  const response = await fetch(local + "/campeonatos");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<p>Fonte de cronometragem ao vivo ainda não configurada\.<\/p>/);
});

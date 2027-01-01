import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { runInThisContext } from "node:vm";
import ts from "typescript";

function loadRoute(file, mocks = {}) {
  const absolute = resolve(file);
  const require = createRequire(absolute);
  const exports = {};
  const source = readFileSync(absolute, "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  runInThisContext("(function(require, exports) {" + outputText + "\n})", { filename: absolute })((id) => {
    if (id in mocks) return mocks[id];
    if (id.startsWith("@/")) return loadRoute(id.slice(2) + ".ts", mocks);
    if (id.startsWith(".")) return loadRoute(resolve(dirname(absolute), id + ".ts"), mocks);
    return require(id === "next/server" ? "next/server.js" : id);
  }, exports);
  return exports;
}

const registration = {
  fullName: "Piloto fictício", cpf: "123", birthDate: "2000-01-01", whatsapp: "000",
  email: "piloto@example.test", city: "Betim", age: "26", weight: "70", availability: "Domingo",
  emergencyContactName: "Contato fictício", emergencyContactPhone: "000",
  acceptedContact: true, acceptedRules: true, acceptedResponsibility: true, acceptedImage: true,
  turnstileToken: "mock-token",
};

const valid = { success: true, hostname: "preview.example.test", action: "legends_registration" };
const rejected = (code) => ({ success: false, "error-codes": [code] });

test("Inscrição protege a criação do cliente e a inserção", async (t) => {
  t.mock.property(process, "env", {
    ...process.env, NEXT_PUBLIC_TURNSTILE_SITE_KEY: "mock-site", TURNSTILE_SECRET_KEY: "mock-secret", TURNSTILE_EXPECTED_HOSTNAME: valid.hostname,
  });
  let clients = 0;
  let inserts = 0;
  let verificationCalls = 0;
  let response = valid;
  const { POST } = loadRoute("app/api/p1/registrations/route.ts", {
    "@/lib/p1Supabase": {
      getServiceSupabaseClient() {
        clients++;
        return {
          from(table) {
            if (table === "p1_championships") {
              return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 1, whatsapp_number: "000" } }) }) }) };
            }
            assert.equal(table, "p1_registrations");
            return { insert: (data) => {
              inserts++;
              assert.equal(data.full_name, registration.fullName);
              assert.equal(Object.hasOwn(data, "turnstileToken"), false);
              return { select: () => ({ single: async () => ({ data: { protocol: "MOCK", status: "pending" } }) }) };
            } };
          },
        };
      },
    },
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    verificationCalls++;
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.equal(options.body.get("response"), "mock-token");
    assert.ok(options.signal instanceof AbortSignal);
    if (response instanceof Error) throw response;
    return Response.json(response);
  });
  const submit = (body) => POST(new Request("http://localhost/api/p1/registrations", {
    method: "POST", body: JSON.stringify(body),
  }));
  for (const [name, body] of [
    ["campo obrigatório com espaços", { ...registration, fullName: "   " }],
    ["token ausente", { ...registration, turnstileToken: undefined }],
    ["token com espaços", { ...registration, turnstileToken: "   " }],
    ["JSON nulo", null],
  ]) {
    await t.test(name, async () => {
      assert.equal((await submit(body)).status, 400);
      assert.equal(verificationCalls, 0);
      assert.equal(clients, 0);
    });
  }
  for (const [name, result, status] of [
    ["token inválido", rejected("invalid-input-response"), 400],
    ["token expirado ou reutilizado", rejected("timeout-or-duplicate"), 400],
    ["hostname diferente", { ...valid, hostname: "other.example.test" }, 400],
    ["ação diferente", { ...valid, action: "other_action" }, 400],
  ]) {
    await t.test(name, async () => {
      response = result;
      const before = verificationCalls;
      assert.equal((await submit(registration)).status, status);
      assert.equal(verificationCalls, before + 1);
      assert.equal(clients, 0);
      assert.equal(inserts, 0);
    });
  }
  await t.test("token válido gera 201 e só uma inserção, inclusive após nova tentativa com o mesmo token", async () => {
    response = valid;
    const accepted = await submit(registration);
    assert.equal(accepted.status, 201);
    assert.equal((await accepted.json()).protocol, "MOCK");
    response = rejected("timeout-or-duplicate");
    assert.equal((await submit(registration)).status, 400);
    assert.equal(clients, 1);
    assert.equal(inserts, 1);
  });
  await t.test("falha do provedor e configuração incompleta mantêm o recebimento", async () => {
    const nextWindow = Date.now() + 600_001;
    t.mock.method(Date, "now", () => nextWindow);
    for (const failure of [rejected("internal-error"), new DOMException("Timed out", "TimeoutError")]) {
      response = failure;
      assert.equal((await submit(registration)).status, 201);
    }
    delete process.env.TURNSTILE_SECRET_KEY;
    const before = verificationCalls;
    assert.equal((await submit({ ...registration, turnstileToken: undefined })).status, 201);
    assert.equal(verificationCalls, before);
    assert.equal(inserts, 4);
  });
  await t.test("sem Turnstile, valida os dados e responde 429 ao atingir o limite", async () => {
    assert.equal((await submit({ ...registration, acceptedContact: "false" })).status, 400);
    for (let count = 0; count < 7; count++) {
      assert.equal((await submit({ ...registration, turnstileToken: undefined })).status, 201);
    }
    const limited = await submit(registration);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal(inserts, 11);
  });
});

test("Cronometragem usa somente a configuração aprovada do servidor", async (t) => {
  const main = "LEGENDS_TIMING_LIVE_URL";
  const alias = "LEGENDS_LIVE_URL";
  const oldAlias = "LEGENDS_LAPTIME_LIVE_URL";
  const env = { ...process.env };
  delete env[main];
  delete env[alias];
  delete env[oldAlias];
  t.mock.property(process, "env", env);
  t.mock.method(console, "warn", () => {});
  const { GET } = loadRoute("app/api/campeonatos/legends/live/route.ts");
  const primaryUrl = "https://livetime.azurewebsites.net/?uid=primary";
  const aliasUrl = "https://livetime.azurewebsites.net/?uid=alias";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, "error");
    return Response.json({ session: { id: "mock-heat" }, results: [{ name: "Piloto fictício" }] });
  });
  const sync = () => GET(new Request("http://localhost/api/campeonatos/legends/live?source=" +
    encodeURIComponent("https://livetime.azurewebsites.net/?uid=ignored")));

  for (const [name, value, status] of [
    ["variável ausente mesmo com source na URL", undefined, 200],
    ["variável vazia", "", 200],
    ["variável só com espaços", "   ", 400],
    ["esquema não permitido", "http://livetime.azurewebsites.net/", 400],
    ["fonte de teste configurada", "https://livetime.azurewebsites.net/?uid=58856059-c4fd-4626-aea7-42aefc048eec", 400],
    ["hostname não permitido", "https://example.test/", 400],
  ]) {
    await t.test(name, async () => {
      env[main] = value;
      const result = await sync();
      assert.equal(result.status, status);
      assert.equal(result.headers.get("cache-control"), "no-store");
      const payload = await result.json();
      assert.equal(payload.configured, false);
      assert.ok(payload.message.includes("Fonte de cronometragem ao vivo"));
      assert.equal(payload.heat, undefined);
      assert.deepEqual(calls, []);
    });
  }
  for (const [name, values, expected] of [
    ["var principal tem precedência e aceita espaços nas pontas", { [main]: " " + primaryUrl + " ", [alias]: aliasUrl }, primaryUrl],
    ["alias atual quando a variável principal contém apenas espaços", { [main]: " ", [alias]: aliasUrl }, aliasUrl],
    ["alias legado", { [main]: "", [alias]: "", [oldAlias]: aliasUrl }, aliasUrl],
  ]) {
    await t.test(name, async () => {
      Object.assign(env, values);
      const result = await sync();
      assert.equal(result.status, 200);
      assert.equal(calls.at(-1), expected);
      const payload = await result.json();
      assert.equal(payload.configured, true);
      assert.equal(payload.heat.id, "mock-heat");
    });
  }
});

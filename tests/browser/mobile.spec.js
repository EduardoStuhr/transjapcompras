import { chromium, test, expect } from "@playwright/test";
const uid = "00000000-0000-4000-a000-000000000001";
async function fixture(page, initialRequests = []) {
  let requests = initialRequests,
    uploads = 0;
  const profile = { id: uid, name: "Supervisora de teste", role: "supervisor" };
  await page.addInitScript(
    ({ uid }) => {
      const user = {
        id: uid,
        aud: "authenticated",
        role: "authenticated",
        email: "teste@example.invalid",
        app_metadata: {},
        user_metadata: {},
        created_at: new Date().toISOString(),
      };
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const enc = (x) =>
        btoa(JSON.stringify(x))
          .replaceAll("=", "")
          .replaceAll("+", "-")
          .replaceAll("/", "_");
      const jwt =
        enc({ alg: "HS256", typ: "JWT" }) +
        "." +
        enc({ sub: uid, exp }) +
        ".c2ln";
      localStorage.setItem(
        "sb-127-auth-token",
        JSON.stringify({
          access_token: jwt,
          refresh_token: "test",
          expires_in: 3600,
          expires_at: exp,
          token_type: "bearer",
          user,
        }),
      );
    },
    { uid },
  );
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    let json = [];
    if (path.endsWith("/profiles")) json = [profile];
    if (path.endsWith("/suppliers")) json = [{ name: "SOPESA COMERCIO DE PEÇAS" }];
    if (path.endsWith("/purchase_requests")) json = requests;
    if (path.endsWith("/fiscal_documents")) json = null;
    if (path.startsWith("/storage/v1/object/")) {
      uploads++;
      json = { Key: path };
    }
    if (path.endsWith("/rpc/submit_request")) {
      const { r, data, files } = req.postDataJSON();
      if (files.length !== uploads)
        throw new Error("Quantidade de anexos divergente");
      requests = [
        {
          ...data,
          id: r,
          supervisor: uid,
          version: 1,
          number: 12,
          created_at: new Date().toISOString(),
          origin: "regular",
          status: "recebida",
          amount: data.items.reduce((total, item) => total + Number(item.quantity) * Number(item.unit_price), 0),
          request_items: { description: data.items.map((item) => item.description).join("; "), items: data.items },
        },
      ];
      json = r;
    }
    await route.fulfill({
      json,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
      },
    });
  });
}
for (const width of [320, 375, 390, 430, 768, 1280])
  test("navegação e formulário a " + width + " px", async ({ page }) => {
    await fixture(page);
    await page.setViewportSize({ width, height: 840 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Minhas requisições" }),
    ).toBeVisible();
    await page.getByRole("navigation").getByText("Nova requisição").click();
    await expect(page.getByLabel("Fornecedor", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(page.getByRole("navigation").getByRole("button")).toHaveCount(
      3,
    );
  });
test("rascunho com imagem e PDF sobrevive à recarga e falha de conexão, reenvio confirmado pelo servidor", async ({
  page,
  context,
}) => {
  await fixture(page);
  await page.setViewportSize({ width: 375, height: 810 });
  await page.goto("/");
  const openForm = () =>
    page.getByRole("navigation").getByText("Nova requisição").click();
  await openForm();
  await page.getByLabel("Fornecedor", { exact: true }).fill("Oficina teste");
  await page.getByLabel("Material ou serviço").fill("Reparo");
  await page.getByLabel("Valor unitário").fill("250");
  await page.getByLabel("Frotas, obras ou centros de custo").fill("Oficina");
  await page.getByLabel("Justificativa resumida").fill("Reparo preventivo");
  const pdf = {
    name: "proposta.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  };
  await page.getByLabel("Selecionar Evidência").setInputFiles([pdf]);
  await expect(
    page.getByRole("button", { name: "proposta.pdf", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Fotografar documento")
    .setInputFiles(
      new URL("../../public/icon-192.png", import.meta.url).pathname,
    );
  await expect(
    page.getByRole("button", { name: "icon-192.png", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "icon-192.png", exact: true }).click();
  await expect(page.getByRole("img", { name: "icon-192.png" })).toBeVisible();
  await page.getByRole("button", { name: "Fechar visualização" }).click();
  await page.reload();
  await openForm();
  await expect(page.getByLabel("Fornecedor", { exact: true })).toHaveValue(
    "OFICINA TESTE",
  );
  await expect(
    page.getByRole("button", { name: "proposta.pdf", exact: true }),
  ).toBeVisible();
  await context.setOffline(true);
  await page.getByText("Enviar requisição", { exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Sem conexão");
  await context.setOffline(false);
  await page.getByText("Enviar requisição", { exact: true }).click();
  await expect(page.getByText("REQ-000012", { exact: true })).toBeVisible();
  await expect(page.getByText(/Aguarde a liberação do pedido/)).toBeVisible();
});
test("seleciona fornecedor sugerido e calcula o total de duas peças", async ({ page }) => {
  await fixture(page);
  await page.goto("/");
  await page.getByRole("navigation").getByText("Nova requisição").click();
  const supplier = page.getByLabel("Fornecedor", { exact: true });
  await supplier.fill("sop");
  await page.getByRole("button", { name: "SOPESA COMERCIO DE PEÇAS" }).click();
  await expect(supplier).toHaveValue("SOPESA COMERCIO DE PEÇAS");
  await page.getByLabel("Material ou serviço").fill("Parafuso");
  await page.getByLabel("Quantidade").fill("3");
  await page.getByLabel("Valor unitário").fill("2.50");
  await page.getByRole("button", { name: "Adicionar item" }).click();
  await page.getByLabel("Material ou serviço").nth(1).fill("Arruela");
  await page.getByLabel("Valor unitário").nth(1).fill("1.20");
  await expect(page.getByText(/Valor total.*8,70/)).toBeVisible();
});
test.describe("seleção de fornecedor no celular", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("um toque preenche o nome completo mesmo quando o botão não recebe foco", async ({ page }) => {
    await fixture(page);
    await page.goto("/");
    await page.getByRole("navigation").getByText("Nova requisição").click();
    const supplier = page.getByLabel("Fornecedor", { exact: true });
    await supplier.fill("sop");
    const suggestion = page.getByRole("button", { name: "SOPESA COMERCIO DE PEÇAS" });
    await suggestion.evaluate((button) => {
      // Safari can leave relatedTarget null when the user touches a button.
      button.parentElement.addEventListener("pointerdown", (event) => {
        if (!event.defaultPrevented) document.activeElement.blur();
      });
    });
    await suggestion.tap();
    await expect(supplier).toHaveValue("SOPESA COMERCIO DE PEÇAS");
    await expect(suggestion).toBeHidden();
  });
});
test.describe("seleção de frota", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("busca pelo número ou modelo e registra a frota selecionada", async ({ page }) => {
    await fixture(page);
    await page.goto("/");
    await page.getByRole("navigation").getByText("Nova requisição").click();
    await page.getByLabel("Fornecedor", { exact: true }).fill("Oficina teste");
    await page.getByLabel("Material ou serviço").fill("Reparo");
    await page.getByLabel("Valor unitário").fill("250");
    await page.getByLabel("Justificativa resumida").fill("Reparo preventivo");

    const fleet = page.getByLabel("Frotas, obras ou centros de custo");
    const options = page.getByRole("list", { name: "Sugestões de frotas" });
    const hamm274 = "274 - Rolo Compactador Hamm";
    await fleet.fill("274");
    await expect(options.getByRole("button")).toHaveText([hamm274]);
    await fleet.fill("muller");
    await expect(options.getByRole("button")).toHaveText(["246 - Rolo Compactador Müller - TI 18"]);
    await fleet.fill("hamm");
    await expect(options.getByRole("button")).toHaveText(["250 - Rolo Compactador Hamm", hamm274]);
    await options.getByRole("button", { name: hamm274 }).tap();
    await expect(fleet).toHaveValue(hamm274);
    await expect(options).toBeHidden();

    await page.getByRole("button", { name: "Enviar requisição" }).click();
    await expect(page.getByText(hamm274, { exact: true })).toBeVisible();
  });
});
test("orienta a instalação quando o site está aberto em uma aba no iPhone", async ({ page }) => {
  await fixture(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "iPhone" });
    Object.defineProperty(navigator, "standalone", { value: false });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await expect(page.getByText(/Adicionar à Tela de Início/)).toBeVisible();
});

test("pede permissão no toque e confirma a inscrição do aparelho", async ({ page }) => {
  await fixture(page);
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "default" });
    Notification.requestPermission = async () => {
      if (!navigator.userActivation.isActive) throw new Error("Permissão solicitada fora do toque");
      return "granted";
    };
    PushManager.prototype.getSubscription = async () => ({
      endpoint: "https://fcm.googleapis.com/teste",
    });
  });
  await page.route("**/rest/v1/push_devices?**", (route) => route.fulfill({
    json: [{ id: uid }],
    headers: { "access-control-allow-origin": "*" },
  }));
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await page.getByRole("button", { name: "Ativar notificações" }).click();
  await expect(page.getByRole("status")).toHaveText("Notificações ativadas neste dispositivo.");
});

test("explica permissão bloqueada sem pedir de novo", async ({ page }) => {
  await fixture(page);
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "denied" });
    Notification.requestPermission = () => { throw new Error("Pedido repetido"); };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await page.getByRole("button", { name: "Ativar notificações" }).click();
  await expect(page.getByRole("alert")).toContainText("Notificações bloqueadas neste aparelho");
});

test("explica quando o app ainda não pode receber avisos", async ({ page }) => {
  await fixture(page);
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    navigator.serviceWorker.getRegistration = async () => undefined;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Notificações", exact: true }).click();
  await page.getByRole("button", { name: "Ativar notificações" }).click();
  await expect(page.getByRole("alert")).toContainText("O app ainda não está pronto para receber avisos");
});

test("abre a requisição a partir do push de SC sem marcar avisos da central", async ({ page }) => {
  const requestId = "00000000-0000-4000-a000-000000000003";
  await fixture(page, [{
    id: requestId, supervisor: uid, number: 12, status: "sap", origin: "regular",
    supplier: "FORNECEDOR DA SC", sc: "00471", amount: 250, created_at: new Date().toISOString(),
    request_items: { description: "Reparo" },
  }]);
  const readNotices = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/rpc/read_notice")) readNotices.push(request.postDataJSON().notice_id);
  });
  await page.goto("/#request=" + requestId + "&notice=-17");
  await expect(page.getByRole("heading", { name: "FORNECEDOR DA SC" })).toBeVisible();
  await expect(page.getByText("00471", { exact: true })).toBeVisible();
  expect(readNotices).toEqual([]);
  await page.evaluate((id) => { location.hash = "#request=" + id + "&notice=22"; }, requestId);
  await expect.poll(() => readNotices).toEqual(["22"]);
});

test("PWA registra o service worker e mantém somente o aplicativo no cache", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  const data = await page.evaluate(async () => {
    const manifest = await (await fetch("/manifest.webmanifest")).json();
    const urls = await Promise.all(
      (await caches.keys()).map(async (k) =>
        (await (await caches.open(k)).keys()).map(
          (req) => new URL(req.url).pathname,
        ),
      ),
    );
    return { manifest, urls: urls.flat() };
  });
  expect(data.manifest.display).toBe("standalone");
  expect(data.manifest.icons).toHaveLength(2);
  expect(
    data.urls.every(
      (p) =>
        p === "/" ||
        p === "/index.html" ||
        p.startsWith("/assets/") ||
        p.startsWith("/icon-") ||
        p === "/manifest.webmanifest",
    ),
  ).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
});

test("service worker recebe push com a janela aberta, em segundo plano e fechada", async () => {
  const context = await chromium.launchPersistentContext("", { channel: "chromium", headless: false, baseURL:"http://127.0.0.1:4173" });
  try {
  await context.grantPermissions(["notifications"], {origin:"http://127.0.0.1:4173"});
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const worker = context.serviceWorkers()[0];
  const control = await context.newPage();
  for (const [index, state] of ["aberta", "segundo plano", "fechada"].entries()) {
    if (index === 0) await page.bringToFront();
    if (index === 1) await control.bringToFront();
    if (index === 2) await page.close();
    // Headless Chromium has no OS notification center. Deliver a synthetic event
    // inside the installed worker and observe the real showNotification call.
    const displayed = await worker.evaluate(async (payload) => {
      let shown, pending;
      const registration = self.registration;
      const show = registration.showNotification.bind(registration);
      registration.showNotification = async (title, options) => {
        await show(title, options);
        shown = { title, ...options };
      };
      try {
        const event = new Event("push");
        event.data = { json: () => payload };
        event.waitUntil = work => { pending = work; };
        self.dispatchEvent(event);
        await pending;
        return shown;
      } finally {
        delete registration.showNotification;
      }
    }, {id:index+1,request:uid,message:state});
    expect(displayed.title).toBe("Transjap Compras");
    expect(displayed.body).toBe(state);
    expect(displayed.data.request).toBe(uid);
  }
  } finally { await context.close(); }
});

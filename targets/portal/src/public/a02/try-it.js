/* global document, fetch, atob, TextDecoder */
// The Try it console: decodes the token in the field, calls the API with it and shows the answer as
// the portal's own tables. Every DOM write is textContent.
(() => {
  const main = document.querySelector("main");
  const api = main.dataset.api;
  const session = main.dataset.signIn === "session";
  const box = document.getElementById("token");
  const head = document.getElementById("jwt-header");
  const claims = document.getElementById("jwt-claims");
  const status = document.getElementById("api-status");
  const result = document.getElementById("result");
  const NOT_JWT = "Not a JSON Web Token";
  const STATUS = { 200: "OK", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found" };

  const decode = (part) => {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object");
    return JSON.stringify(value, null, 2);
  };
  const show = () => {
    const raw = box.value.trim();
    if (!raw) {
      head.textContent = "";
      claims.textContent = "";
      return;
    }
    try {
      const parts = raw.split(".");
      if (parts.length !== 3) throw new Error("three parts");
      head.textContent = decode(parts[0]);
      claims.textContent = decode(parts[1]);
    } catch {
      head.textContent = NOT_JWT;
      claims.textContent = NOT_JWT;
    }
  };

  const cell = (tag, text, cls) => {
    const c = document.createElement(tag);
    c.textContent = text;
    if (cls) c.className = cls;
    return c;
  };
  const sek = (n) => String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " SEK";
  const table = (heads, rows) => {
    const t = document.createElement("table");
    t.className = "results api-table";
    const tr = document.createElement("tr");
    for (const h of heads) tr.appendChild(cell("th", h));
    const thead = document.createElement("thead");
    thead.appendChild(tr);
    const tbody = document.createElement("tbody");
    for (const r of rows) {
      const row = document.createElement("tr");
      r.forEach((v, i) => row.appendChild(cell("td", v, i === 2 && heads[2] === "Amount" ? "num" : "nowrap")));
      tbody.appendChild(row);
    }
    t.appendChild(thead);
    t.appendChild(tbody);
    return t;
  };
  const plain = (text) => {
    const pre = document.createElement("pre");
    pre.textContent = text;
    return pre;
  };

  const render = (path, code, body) => {
    if (code === 200 && body && path === "invoices" && Array.isArray(body.invoices)) {
      result.replaceChildren(table(["Invoice", "Date", "Amount", "Status"], body.invoices.map((i) => [String(i.number), String(i.date), sek(i.amount_sek), String(i.status)])));
    } else if (code === 200 && body && path === "admin/customers" && Array.isArray(body.customers)) {
      result.replaceChildren(table(["Customer", "Name", "Email"], body.customers.map((c) => [String(c.username), String(c.name), String(c.email)])));
    } else {
      result.replaceChildren(plain(body === null ? "" : JSON.stringify(body, null, 2)));
    }
  };
  const call = async (path) => {
    const headers = {};
    const t = box.value.trim();
    if (t) headers.Authorization = "Bearer " + t;
    try {
      // A pasted token is the only credential this call carries: "omit" keeps the page's own cookies (the app's
      // session) out of it, so the answer is what that token gets. An empty field is the cookie flow's call.
      const res = await fetch(api + path, { headers, credentials: t ? "omit" : "same-origin" });
      const text = await res.text();
      status.textContent = res.status + " " + (STATUS[res.status] || res.statusText || "");
      let body = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = { error: "not JSON" };
      }
      render(path, res.status, body);
    } catch {
      status.textContent = "No answer";
      result.replaceChildren();
    }
  };

  box.addEventListener("input", show);
  document.getElementById("get-invoices").addEventListener("click", () => call("invoices"));
  document.getElementById("get-customers").addEventListener("click", () => call("admin/customers"));
  document.getElementById("token-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = document.getElementById("try-user").value;
    const pass = document.getElementById("try-secret").value;
    try {
      const res = await fetch(api + (session ? "session" : "token"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: user, password: pass }),
      });
      const body = JSON.parse(await res.text());
      status.textContent = res.status + " " + (STATUS[res.status] || "");
      if (res.status === 200 && body.token) {
        box.value = body.token;
        show();
        result.replaceChildren();
      } else if (res.status === 200) {
        result.replaceChildren(plain("Signed in. The token is in an HttpOnly cookie."));
      } else {
        result.replaceChildren(plain(JSON.stringify(body, null, 2)));
      }
    } catch {
      status.textContent = "No answer";
    }
  });
  show();
})();

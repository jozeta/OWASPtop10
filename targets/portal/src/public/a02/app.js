/* global document, location, fetch, localStorage, sessionStorage */
// The Nordvik customer app: signs in through the token API and lists the invoices. `<main data-token-store>`
// says where the token is kept: "local" (localStorage), "session" (sessionStorage) or "cookie" (the server
// sets an HttpOnly cookie, so the script keeps nothing). Every DOM write is textContent.
(() => {
  const main = document.querySelector("main");
  const store = main.dataset.tokenStore;
  const api = main.dataset.api;
  // One key per mode, so a script of another mode on this origin finds no token here (R13).
  const KEY = "nordvik_token:" + main.dataset.scope;
  // Only the configured storage is ever touched.
  const storage = () => (store === "local" ? localStorage : store === "session" ? sessionStorage : null);
  const saved = () => storage()?.getItem(KEY) ?? null;

  const login = document.getElementById("app-login");
  if (login) {
    login.addEventListener("submit", async (e) => {
      e.preventDefault();
      const error = document.getElementById("login-error");
      try {
        const res = await fetch(api + (store === "cookie" ? "session" : "token"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: document.getElementById("login-user").value, password: document.getElementById("login-secret").value }),
        });
        if (!res.ok) throw new Error("refused");
        if (store !== "cookie") storage().setItem(KEY, (await res.json()).token);
        location.assign(main.dataset.next);
      } catch {
        error.textContent = "Invalid username or password.";
        error.hidden = false;
      }
    });
  }

  const list = document.getElementById("invoices");
  if (list) {
    const cell = (tag, text, cls) => {
      const c = document.createElement(tag);
      c.textContent = text;
      if (cls) c.className = cls;
      return c;
    };
    const sek = (n) => String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " SEK";
    const leave = () => location.replace(main.dataset.login);
    const load = async () => {
      const headers = {};
      const token = saved();
      if (store !== "cookie") {
        if (!token) return leave();
        headers.Authorization = "Bearer " + token;
      }
      const res = await fetch(api + "invoices", { headers });
      if (res.status === 401) return leave();
      const body = await res.json();
      const t = document.createElement("table");
      t.className = "results api-table";
      const head = document.createElement("tr");
      for (const h of ["Invoice", "Date", "Amount", "Status"]) head.appendChild(cell("th", h));
      t.appendChild(head);
      for (const i of body.invoices) {
        const row = document.createElement("tr");
        row.appendChild(cell("td", String(i.number), "nowrap"));
        row.appendChild(cell("td", String(i.date), "nowrap"));
        row.appendChild(cell("td", sek(i.amount_sek), "num"));
        row.appendChild(cell("td", String(i.status), "nowrap"));
        t.appendChild(row);
      }
      list.replaceChildren(t);
    };
    document.getElementById("sign-out").addEventListener("click", async () => {
      storage()?.removeItem(KEY);
      if (store === "cookie") await fetch(api + "logout", { method: "POST" });
      leave();
    });
    load().catch(() => leave());
  }
})();

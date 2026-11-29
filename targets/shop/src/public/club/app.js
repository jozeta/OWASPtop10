/* global window, fetch, crypto, TextEncoder, CLUB_CONFIG -- CLUB_CONFIG is put in front of this file when it is served */
// The Nordvik Club app, loaded by the Club page. It adds points the way the Club's in-store tablets do:
// the browser signs the request body with HMAC-SHA-256 and sends it with the signature in a header.
// `CLUB_CONFIG` is the build's configuration, put in front of this file when the script is served.
"use strict";
(function () {
  const config = typeof CLUB_CONFIG === "object" && CLUB_CONFIG !== null ? CLUB_CONFIG : {};

  const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

  async function signingKey() {
    if (typeof config.signingKey === "string") return config.signingKey;
    const res = await fetch("api/club/config", { credentials: "same-origin" });
    if (!res.ok) throw new Error("The Club app has no signing key");
    return (await res.json()).signingKey;
  }

  /** Signs and sends one points request; resolves to the response's JSON. */
  async function grant(member, points, reason) {
    const body = JSON.stringify({ member, points, reason });
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(await signingKey()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
    const res = await fetch("api/club/points", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Nordvik-Signature": signature },
      body,
    });
    return res.json();
  }

  window.NordvikClub = { grant };
})();

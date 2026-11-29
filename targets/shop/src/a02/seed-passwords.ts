// The accounts whose passwords A02's hashing lessons store, each mode in its own way (R4). The
// plaintexts are the demo passwords already published in db/init.sql ("passwords are demo data, not
// secrets"), plus `lager.1`, a stock-room account that shares Maja's password so equal passwords show
// as equal hashes. Ordinary data, not a flaw: what a mode does with them is in its own files.

export const SEED_PASSWORDS: ReadonlyArray<{ username: string; password: string }> = [
  { username: "admin", password: "nordvik-admin-demo-only" }, // secret-scan:allow
  { username: "erik.lund", password: "lingonberry-2021" }, // secret-scan:allow
  { username: "anna.berg", password: "midsommar-pole-7" }, // secret-scan:allow
  { username: "sofia.nyman", password: "cloudberry-jam-3" }, // secret-scan:allow
  { username: "lars.holm", password: "northern-lights-9" }, // secret-scan:allow
  { username: "maja.ek", password: "fika-at-three-4" }, // secret-scan:allow
  { username: "nils.strand", password: "archipelago-ferry-2" }, // secret-scan:allow
  { username: "ida.sund", password: "reindeer-moss-8" }, // secret-scan:allow
  { username: "lager.1", password: "fika-at-three-4" }, // secret-scan:allow
];

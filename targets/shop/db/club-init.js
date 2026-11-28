// The Nordvik Club: the shop's loyalty members, in MongoDB. Run once by the mongo image's
// entrypoint on a fresh (tmpfs) data directory, as the root user, against MONGO_INITDB_DATABASE.
//
// The member codes are stored in plaintext on purpose: the NoSQL injection lesson (A03) shows them
// leaking. Storing a code like this is itself an A02 Cryptographic Failures flaw (it should be a
// slow salted hash); that is left for the A02 lessons.

/* global db -- mongosh provides the current database */

const club = db.getSiblingDB("club");

// The shop's own user: read and write on the club database only.
club.createUser({ user: "shop", pwd: "nordvik-demo-not-secret", roles: [{ role: "readWrite", db: "club" }] }); // secret-scan:allow

club.members.insertMany([
  { member: "erik.lund", code: "4821", name: "Erik Lund", tier: "Silver", points: 2340, vouchers: [{ code: "FIKA-20", text: "20 % off coffee" }] },
  {
    member: "anna.berg",
    code: "7305",
    name: "Anna Berg",
    tier: "Gold",
    points: 4120,
    vouchers: [
      { code: "WOOL-15", text: "15 % off blankets" },
      { code: "SHIP-FREE", text: "free delivery" },
    ],
  },
  { member: "sofia.nyman", code: "1960", name: "Sofia Nyman", tier: "Silver", points: 1875, vouchers: [] },
  { member: "lars.holm", code: "5512", name: "Lars Holm", tier: "Member", points: 640, vouchers: [] },
  { member: "nordvik.staff", code: "0000-staff-7731", name: "Nordvik Staff", tier: "Staff", points: 0, vouchers: [{ code: "STAFF-40", text: "40 % off everything" }] },
]);

club.members.createIndex({ member: 1 }, { unique: true });

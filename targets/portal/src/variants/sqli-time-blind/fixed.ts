// Fixed: the address is bound as a parameter, so it is only ever a value to compare.
import type { ModeFactory } from "../index.ts";
import { traceSql } from "../../trace.ts";
import { forgotRouter } from "./forgot.ts";
import type { FindCustomer } from "./forgot.ts";

const SQL = "SELECT id FROM customers WHERE email = $1";

const find: FindCustomer = async (db, address, deps) => {
  traceSql(deps, SQL, [address]);
  const { rows } = await db.query<{ id: number }>(SQL, [address]);
  return rows[0];
};

export const fixed: ModeFactory = (deps) => forgotRouter(deps, find);

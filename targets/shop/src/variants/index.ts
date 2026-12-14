import type { Router } from "express";
import type { Collection } from "mongodb";
import type { Pool } from "mysql2/promise";
import type { Tracer } from "../../../../packages/trace/src/client.ts";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import type { PasswordSchemes } from "../a02/password-store.ts";
import type { Member } from "../mongo.ts";
import { cdnStorefront } from "../a05/cdn.ts";
import { fixed as switchFixed } from "./debug-switch-user/fixed.ts";
import { naive as switchNaive } from "./debug-switch-user/naive.ts";
import { vulnerable as switchVulnerable } from "./debug-switch-user/vulnerable.ts";
import { jquery as jqueryFixed } from "./jquery-xss/fixed.ts";
import { jquery as jqueryNaive } from "./jquery-xss/naive.ts";
import { withJquery } from "./jquery-xss/page.ts";
import { jquery as jqueryVulnerable } from "./jquery-xss/vulnerable.ts";
import { fixed as keyFixed } from "./key-in-bundle/fixed.ts";
import { naive as keyNaive } from "./key-in-bundle/naive.ts";
import { vulnerable as keyVulnerable } from "./key-in-bundle/vulnerable.ts";
import { fixed as md5Fixed, scheme as md5FixedScheme } from "./md5-unsalted/fixed.ts";
import { naive as md5Naive, scheme as md5NaiveScheme } from "./md5-unsalted/naive.ts";
import { scheme as md5VulnerableScheme, vulnerable as md5Vulnerable } from "./md5-unsalted/vulnerable.ts";
import { fixed as sha1Fixed, scheme as sha1FixedScheme } from "./sha1-static-salt/fixed.ts";
import { naive as sha1Naive, scheme as sha1NaiveScheme } from "./sha1-static-salt/naive.ts";
import { scheme as sha1VulnerableScheme, vulnerable as sha1Vulnerable } from "./sha1-static-salt/vulnerable.ts";
import { fixed as nosqlFixed } from "./nosqli-login-bypass/fixed.ts";
import { naive as nosqlNaive } from "./nosqli-login-bypass/naive.ts";
import { vulnerable as nosqlVulnerable } from "./nosqli-login-bypass/vulnerable.ts";
import { fixed as blindFixed } from "./sqli-boolean-blind/fixed.ts";
import { naive as blindNaive } from "./sqli-boolean-blind/naive.ts";
import { vulnerable as blindVulnerable } from "./sqli-boolean-blind/vulnerable.ts";
import { fixed as errorFixed } from "./sqli-error-based/fixed.ts";
import { naive as errorNaive } from "./sqli-error-based/naive.ts";
import { vulnerable as errorVulnerable } from "./sqli-error-based/vulnerable.ts";
import { fixed as sqlmapFixed } from "./sqli-sqlmap/fixed.ts";
import { naive as sqlmapNaive } from "./sqli-sqlmap/naive.ts";
import { vulnerable as sqlmapVulnerable } from "./sqli-sqlmap/vulnerable.ts";
import { fixed as unionFixed } from "./sqli-union-enumeration/fixed.ts";
import { naive as unionNaive } from "./sqli-union-enumeration/naive.ts";
import { vulnerable as unionVulnerable } from "./sqli-union-enumeration/vulnerable.ts";
import { fixed as domFixed } from "./xss-dom/fixed.ts";
import { naive as domNaive } from "./xss-dom/naive.ts";
import { vulnerable as domVulnerable } from "./xss-dom/vulnerable.ts";
import { fixed as reflectedFixed } from "./xss-reflected/fixed.ts";
import { naive as reflectedNaive } from "./xss-reflected/naive.ts";
import { vulnerable as reflectedVulnerable } from "./xss-reflected/vulnerable.ts";
import { fixed as storedFixed } from "./xss-stored/fixed.ts";
import { naive as storedNaive } from "./xss-stored/naive.ts";
import { vulnerable as storedVulnerable } from "./xss-stored/vulnerable.ts";
import { fixed as cookieFixed } from "./xss-cookie-theft/fixed.ts";
import { naive as cookieNaive } from "./xss-cookie-theft/naive.ts";
import { vulnerable as cookieVulnerable } from "./xss-cookie-theft/vulnerable.ts";
import { fixed as keyloggerFixed } from "./xss-keylogger/fixed.ts";
import { naive as keyloggerNaive } from "./xss-keylogger/naive.ts";
import { vulnerable as keyloggerVulnerable } from "./xss-keylogger/vulnerable.ts";
import { fixed as bypassFixed } from "./xss-filter-bypass/fixed.ts";
import { naive as bypassNaive } from "./xss-filter-bypass/naive.ts";
import { vulnerable as bypassVulnerable } from "./xss-filter-bypass/vulnerable.ts";
import { fixed as secondFixed } from "./sqli-second-order/fixed.ts";
import { naive as secondNaive } from "./sqli-second-order/naive.ts";
import { vulnerable as secondVulnerable } from "./sqli-second-order/vulnerable.ts";
import { fixed as profileFixed } from "./unsigned-cookie/fixed.ts";
import { naive as profileNaive } from "./unsigned-cookie/naive.ts";
import { vulnerable as profileVulnerable } from "./unsigned-cookie/vulnerable.ts";
import { fixed as webhookFixed } from "./unsigned-webhook/fixed.ts";
import { naive as webhookNaive } from "./unsigned-webhook/naive.ts";
import { vulnerable as webhookVulnerable } from "./unsigned-webhook/vulnerable.ts";
import { assets as sriFixed } from "./script-without-sri/fixed.ts";
import { assets as sriNaive } from "./script-without-sri/naive.ts";
import { withAssets } from "./script-without-sri/checkout.ts";
import { assets as sriVulnerable } from "./script-without-sri/vulnerable.ts";
import { chargeFor as priceFixed } from "./client-trusted-price/fixed.ts";
import { chargeFor as priceNaive } from "./client-trusted-price/naive.ts";
import { withCharge } from "./client-trusted-price/checkout.ts";
import { chargeFor as priceVulnerable } from "./client-trusted-price/vulnerable.ts";
import { checkQuantities as quantityFixed } from "./negative-quantity/fixed.ts";
import { checkQuantities as quantityNaive } from "./negative-quantity/naive.ts";
import { withQuantities } from "./negative-quantity/basket.ts";
import { checkQuantities as quantityVulnerable } from "./negative-quantity/vulnerable.ts";
import { couponKey as couponFixed } from "./coupon-stacking/fixed.ts";
import { alreadyApplied as couponNaiveApplied, couponKey as couponNaive } from "./coupon-stacking/naive.ts";
import { withCoupons } from "./coupon-stacking/basket.ts";
import { couponKey as couponVulnerable } from "./coupon-stacking/vulnerable.ts";
import { confirmPayment as stepFixed, notPaid as stepFixedNotPaid } from "./checkout-step-skip/fixed.ts";
import { confirmPayment as stepNaive } from "./checkout-step-skip/naive.ts";
import { withPayment } from "./checkout-step-skip/checkout.ts";
import { confirmPayment as stepVulnerable } from "./checkout-step-skip/vulnerable.ts";
import { onRefund as refundFixed } from "./points-after-refund/fixed.ts";
import { onRefund as refundNaive } from "./points-after-refund/naive.ts";
import { withRefund } from "./points-after-refund/club.ts";
import { onRefund as refundVulnerable } from "./points-after-refund/vulnerable.ts";
import { payWithGiftCard as giftFixed } from "./gift-card-race/fixed.ts";
import { payWithGiftCard as giftNaive } from "./gift-card-race/naive.ts";
import { withGiftCard } from "./gift-card-race/giftcard.ts";
import { payWithGiftCard as giftVulnerable } from "./gift-card-race/vulnerable.ts";
import { watchedSearch } from "./attack-leaves-no-trace/search.ts";
import { watch as traceVulnerable } from "./attack-leaves-no-trace/vulnerable.ts";
import { watch as traceNaive } from "./attack-leaves-no-trace/naive.ts";
import { watch as traceFixed } from "./attack-leaves-no-trace/fixed.ts";
import { creditRouter } from "./transfer-without-rollback/credit.ts";
import { moveToGiftCard as transferVulnerable } from "./transfer-without-rollback/vulnerable.ts";
import { moveToGiftCard as transferNaive } from "./transfer-without-rollback/naive.ts";
import { moveToGiftCard as transferFixed } from "./transfer-without-rollback/fixed.ts";
import { withSummarise } from "./review-summary-injection/page.ts";
import { summarise as summaryVulnerable } from "./review-summary-injection/vulnerable.ts";
import { summarise as summaryNaive } from "./review-summary-injection/naive.ts";
import { summarise as summaryFixed } from "./review-summary-injection/fixed.ts";
import { fixed as sqliFixed } from "./sqli-auth-bypass/fixed.ts";
import { naive as sqliNaive } from "./sqli-auth-bypass/naive.ts";
import { vulnerable as sqliVulnerable } from "./sqli-auth-bypass/vulnerable.ts";

export interface ShopDeps {
  db: Pool;
  /** The Nordvik Club's members (MongoDB). */
  club: Collection<Member>;
  trace: Tracer;
  variant: string;
  mode: Mode;
}
export type ModeFactory = (deps: ShopDeps) => Router;

export const VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "nosqli-login-bypass": { vulnerable: nosqlVulnerable, naive: nosqlNaive, fixed: nosqlFixed },
  "sqli-auth-bypass": { vulnerable: sqliVulnerable, naive: sqliNaive, fixed: sqliFixed },
  "sqli-error-based": { vulnerable: errorVulnerable, naive: errorNaive, fixed: errorFixed },
  "sqli-boolean-blind": { vulnerable: blindVulnerable, naive: blindNaive, fixed: blindFixed },
  "sqli-second-order": { vulnerable: secondVulnerable, naive: secondNaive, fixed: secondFixed },
  "sqli-sqlmap": { vulnerable: sqlmapVulnerable, naive: sqlmapNaive, fixed: sqlmapFixed },
  "sqli-union-enumeration": { vulnerable: unionVulnerable, naive: unionNaive, fixed: unionFixed },
  "md5-unsalted": { vulnerable: md5Vulnerable, naive: md5Naive, fixed: md5Fixed },
  "sha1-static-salt": { vulnerable: sha1Vulnerable, naive: sha1Naive, fixed: sha1Fixed },
  "key-in-bundle": { vulnerable: keyVulnerable, naive: keyNaive, fixed: keyFixed },
  "xss-stored": { vulnerable: storedVulnerable, naive: storedNaive, fixed: storedFixed },
  "xss-dom": { vulnerable: domVulnerable, naive: domNaive, fixed: domFixed },
  "xss-reflected": { vulnerable: reflectedVulnerable, naive: reflectedNaive, fixed: reflectedFixed },
  "xss-cookie-theft": { vulnerable: cookieVulnerable, naive: cookieNaive, fixed: cookieFixed },
  "xss-keylogger": { vulnerable: keyloggerVulnerable, naive: keyloggerNaive, fixed: keyloggerFixed },
  "xss-filter-bypass": { vulnerable: bypassVulnerable, naive: bypassNaive, fixed: bypassFixed },
  "debug-switch-user": { vulnerable: switchVulnerable, naive: switchNaive, fixed: switchFixed },
  // The CDN is the same in every mode; the bucket's policy decides (targets/services/src/variants/public-bucket).
  "public-bucket": { vulnerable: cdnStorefront, naive: cdnStorefront, fixed: cdnStorefront },
  // The page and reviews.js are the same in every mode; the jQuery each mode file pins decides (A06).
  "jquery-xss": { vulnerable: withJquery(jqueryVulnerable), naive: withJquery(jqueryNaive), fixed: withJquery(jqueryFixed) },
  // A08: the profile cookie is the session; each mode file's ProfileCookie decides what it is and how it is checked.
  "unsigned-cookie": { vulnerable: profileVulnerable, naive: profileNaive, fixed: profileFixed },
  // A08: Fjordpay's payment webhook marks Orders paid; each mode file's acceptWebhook decides which events to believe.
  "unsigned-webhook": { vulnerable: webhookVulnerable, naive: webhookNaive, fixed: webhookFixed },
  // A08: the checkout is the same in every mode; each mode file's CheckoutAssets decides which Fjordpay scripts it loads.
  "script-without-sri": { vulnerable: withAssets(sriVulnerable), naive: withAssets(sriNaive), fixed: withAssets(sriFixed) },
  // A04: the checkout is the same in every mode; each mode file's chargeFor decides what the order is charged.
  "client-trusted-price": { vulnerable: withCharge(priceVulnerable), naive: withCharge(priceNaive), fixed: withCharge(priceFixed) },
  // A04: the basket is the same in every mode; each mode file's checkQuantities decides which quantities may be ordered.
  "negative-quantity": { vulnerable: withQuantities(quantityVulnerable), naive: withQuantities(quantityNaive), fixed: withQuantities(quantityFixed) },
  // A04: the basket is the same in every mode; each mode file's couponKey decides what one application of a coupon is.
  "coupon-stacking": { vulnerable: withCoupons(couponVulnerable), naive: withCoupons(couponNaive, couponNaiveApplied), fixed: withCoupons(couponFixed) },
  // A04: the checkout is the same in every mode; each mode file's confirmPayment decides whether the confirm step places the order.
  "checkout-step-skip": { vulnerable: withPayment(stepVulnerable), naive: withPayment(stepNaive), fixed: withPayment(stepFixed, stepFixedNotPaid) },
  // A04: the Club and its returns are the same in every mode; each mode file's onRefund decides what a refund takes back.
  "points-after-refund": { vulnerable: withRefund(refundVulnerable), naive: withRefund(refundNaive), fixed: withRefund(refundFixed) },
  // A04: the gift card page is the same in every mode; each mode file's payWithGiftCard decides how a payment checks and takes the balance.
  "gift-card-race": { vulnerable: withGiftCard(giftVulnerable), naive: withGiftCard(giftNaive), fixed: withGiftCard(giftFixed) },
  // A09: A03's UNION search in every mode; each mode file's watch decides what a search logs and what raises an alert.
  "attack-leaves-no-trace": { vulnerable: watchedSearch(traceVulnerable), naive: watchedSearch(traceNaive), fixed: watchedSearch(traceFixed) },
  // A10:2025: the Store credit page is the same in every mode; each mode file's moveToGiftCard decides how the two writes
  // of a move are made and what an error between them leaves behind.
  "transfer-without-rollback": {
    vulnerable: (deps) => creditRouter(deps, transferVulnerable),
    naive: (deps) => creditRouter(deps, transferNaive),
    fixed: (deps) => creditRouter(deps, transferFixed),
  },
  // LLM01:2025: the product page is the same in every mode; each mode file's summarise decides what the model reads to
  // write "What buyers say", and which of its replies the page may show.
  "review-summary-injection": { vulnerable: withSummarise(summaryVulnerable), naive: withSummarise(summaryNaive), fixed: withSummarise(summaryFixed) },
};

/**
 * A02's hashing variants' schemes (R4), by variant and mode: what `seedPasswordStore` hashes the demo
 * passwords with at shop start. Each hashing mode file exports its `scheme`; Tasks 7 and 8 add them here.
 */
export const PASSWORD_SCHEMES: PasswordSchemes = {
  "md5-unsalted": { vulnerable: md5VulnerableScheme, naive: md5NaiveScheme, fixed: md5FixedScheme },
  "sha1-static-salt": { vulnerable: sha1VulnerableScheme, naive: sha1NaiveScheme, fixed: sha1FixedScheme },
};

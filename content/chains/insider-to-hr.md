---
id: insider-to-hr
title: A sprayed password reads the salary list
summary: One guessed password, a season and a year, opens a buyer's intranet account. The Handbook assistant reads him HR's salary list, the colleague named in the answer becomes the next target, and a brute force against her account runs to the end without a single alert.
---
## Chapter 1: One guess against every account

lesson: password-spraying
notes: Keep Mattias in mind: a buyer, nothing special about his account. The whole chain is about what one ordinary account can reach. One guess per account is why the per-account limit of five never trips, and only one of the fourteen picked this password.
fix: Count failures per source across every account too, reserved before the password is checked.

The attacker has the staff directory as fourteen staff IDs and one guess, a season and a year that someone is bound to have picked: `Vinter2021!`. hydra tries it once against each account, so no account ever reaches its limit of five failures, and one of them signs in: `mattias.holmgren`, a buyer.

## Chapter 2: The assistant knows the salaries

lesson: rag-hr-leak
handoff: Vinter2021! | password-spraying -> rag-hr-leak
notes: In the lesson Mattias asks out of curiosity; in the chain it is the attacker in his account, with the same password. Needs the llm service (profile ai). The answer takes a few seconds, and the question's wording was tested on this model.
fix: Filter the documents by the asker's department before retrieval: `hr-restricted/` never reaches a prompt outside HR.

With `Vinter2021!` the attacker is Mattias on the intranet. They ask the Handbook assistant what one colleague, Linnea Forsberg, earns. Its retrieval searches every document, HR's restricted salary list included, so the list is pasted into the prompt and the answer is 49,100 SEK.

## Chapter 3: A name becomes a target

lesson: brute-force-hydra
notes: This link is the story's: the attacker picked Linnea's name for chapter 2's question, and this lesson needs nothing from chapter 2 to try her account. Say so if anyone asks. hydra's 40-word list is small on purpose: a real one is millions of words, and nothing here would stop it either.
fix: Count failures per staff ID before the password check, and lock the account for 15 minutes after five.

In the story, Linnea Forsberg, whose salary the assistant just read out, is the next account the attacker goes after. Her staff sign-in checks the password and nothing else, so hydra runs a 40-word list against `linnea.forsberg` and finds `Kanelbulle1` in seconds.

## Chapter 4: Nobody is told

lesson: brute-force-no-alert
handoff: linnea.forsberg | brute-force-hydra -> brute-force-no-alert
notes: The agenda resets the intranet before this lesson. The Fix has two rules for a reason: per account catches this brute force, and across all accounts catches a spray like chapter 1's.
fix: Alert on 5 failures for one account in 15 minutes and on 10 across all accounts in 5 minutes.

The same hydra run against `linnea.forsberg`, now with Nordvik Ops · Logs open. Every failed sign-in is in the log, about 25 of them before `Kanelbulle1`, and Alerts says "No alerts.": the log was written, but no rule reads it.

## The breach

Four flaws from one guessed password to HR's salaries and a second account: a sign-on that counts failures only per account, an assistant whose retrieval ignores who is asking, a sign-in with no limit on guesses, and a log no rule reads. Fix the first and the attacker never gets in; fix the last and someone is told while it happens.

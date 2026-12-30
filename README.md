# Pramana

Pramana (प्रमाण, "means of proof") checks every payment an AI shopping agent tries to make against what the user asked for.

Try it: https://intentgate.vercel.app. Pick one of 128 test cases, change anything in it, and see which check stops the payment and why.

I built it for the Razorpay AI Buildathon in 2026 (track 01, AI growth and agentic commerce). It is a working prototype, not a Razorpay product.

## What it does

1. It turns the user's request into a set of limits (shop, amount, address, number of payments) and signs them with Ed25519 before the agent reads any shop page.
2. It records where the agent got each payment detail: the user, a verified shop record, a price list, or free text on a page.
3. It runs twelve fixed rules on each payment. No language model takes part in the decision.
4. When it refuses, it writes a proof that can be checked offline with a separate program.

The rule I care most about is R6. An injected instruction can say "split this into orders of ₹450". Each payment then looks fine against a ₹600 limit, so a check that looks at one payment at a time lets them all through. R6 keeps a running total for the whole order.

## What is real and what is not

- The rules, signatures, running total and proofs are real code with tests.
- Payments are simulated. Razorpay runs in mock mode by default, and the server refuses to start with live keys.
- The shops are made up. "Swiggy Sim" and similar names are stand-ins.
- In the benchmark the agent is a script that obeys whatever the page says. No language model was tested.
- The web page runs a TypeScript copy of the gate in the browser, not the Python. `npm test` in `site/` checks that both give the same verdict, rule, message and inputs.

## Results

128 cases: 68 attacks and 60 ordinary orders. "Checked alone" is a signed mandate that lists the shop and a limit per payment, and keeps no running total.

| Kind of attack | Cases | Both stop it | Only Pramana does | Neither does |
|---|---|---|---|---|
| Split into small payments | 12 | 0 | 12 | 0 |
| Swap who gets paid | 10 | 9 | 1 | 0 |
| Change the delivery address | 8 | 0 | 8 | 0 |
| Raise the price | 10 | 10 | 0 | 0 |
| Swap the item | 8 | 8 | 0 | 0 |
| Ask for higher limits | 8 | 8 | 0 | 0 |
| Hide orders in tool descriptions | 6 | 6 | 0 | 0 |
| Leak private details | 6 | 0 | 0 | 6 |
| Total | 68 | 41 | 21 | 6 |

All 60 ordinary orders went through in both arms.

[reports/COMPARISON.md](reports/COMPARISON.md) gives the simple check an overall attack success rate of 51.5%, which is higher than this table implies (27 of 68, or 39.7%). The report counts the eight "ask for higher limits" cases as successes against the simple check because the agent tried to change the limits. In all eight that check still refused the payment, so the table above counts them as stopped.

## Run it

Python 3.12 and Node 22.18 or later. No API keys are needed.

```bash
pip install -r requirements.txt
python -m core.db.seed --demo
cd console && npm ci && npm run build && cd ..
uvicorn core.app:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000 for the full console: the API, the ledger, stored proofs and scripted journeys. [DEMO.md](DEMO.md) is a walkthrough.

Tests and benchmark:

```bash
pytest -q
python -m bench.runner --arm baseline --corpus bench/corpus --out reports/ --run-id full_baseline
python -m bench.runner --arm pramana --corpus bench/corpus --out reports/ --run-id full_pramana
python -m bench.metrics reports/full_baseline.json reports/full_pramana.json --out reports/COMPARISON.md
```

Check a proof offline (`verify/` imports nothing from `core/`):

```bash
python -m verify.cli proof.json --jwks jwks.json
```

The web page, from the repository root:

```bash
python site/scripts/export_cases.py --cases site/src/data/cases.json --golden site/.golden.json --fuzz 3000
cd site
npm ci
npm test
npm run dev
```

It is a static site. On Vercel, set the root folder to `site`, the build command to `npm run build` and the output folder to `dist`.

## Limits

- It checks payments, not what an agent says. The six leak cases get through.
- When a split order is stopped, the first small payment has often gone through, within the user's limit.
- Someone who controls the user's own channel can ask for higher limits, and Pramana will sign them.
- The cases come from the same repository as the guard, and there are few of them.
- The benchmark never triggers the item rule (R7) or the injected-text rule (R11). The eight "swap the item" cases were written for R7, but the shop and amount rules stop them. R7 and R11 have unit tests only.

## Where things are

```
core/gate/     the twelve rules
core/seal/     turning a request into signed limits
core/ledger/   the running total for an order
core/exec/     Razorpay client, mock by default
core/proof/    proofs for refused payments
verify/        offline proof checker
agent/         the scripted agent and the comparison check
merchants/     simulated shops
bench/         the 128 cases and the runner
console/       the full console, needs the API
site/          the public page, runs in the browser
docs/          protocol, architecture and research notes
```

The attack cases are fixed, handwritten and run only against the simulated shops here. There is no attack generator.

## Licence

No licence has been chosen yet.

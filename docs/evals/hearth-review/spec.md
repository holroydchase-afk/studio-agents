# Spec: MVP-o-matic review lane on Hearth

```spec
verdict: ready
lane: review
touches: hearth
bet: Chase believes the MVP-o-matic gates and receipt can review a real app read-only; it worked if a receipt and gate lines exist for Hearth, built from run output only, with nothing written to the Hearth repo
step: M1.1 | copy Hearth main at a recorded commit into a scratch folder and install | npm ci finishes with exit 0 | 0.5 session
step: M1.2 | run mvp-gates on the copy with 3 test runs | eight gate lines and a JSON file exist | 0.5 session
step: M1.3 | write the receipt with run-receipt and read each gate result against its detail | receipt.md exists and every claim has a log line | 0.5 session
criterion: HRV-1 | auto | Given the gates ran, then gates.txt has 8 lines, each ending in pass, fail or pending
criterion: HRV-2 | auto | Given the receipt is built, then it shows lane review, 1 Hearth commit and 1 verify verdict of green, red, flaky or blocked
criterion: HRV-3 | manual | Given the run finished, then the hearth repo has 0 new commits or branches from this thread
cut: Phone proof | needs Chase's phone, stays pending
cut: Fixing Hearth | review only, fixes go to an intake issue
risk: Gate tool expects an MVP app shape (export:web script, DEPS.md), Hearth has neither | M1.2
risk: Writes into the Hearth repo | HRV-3
handoff: qa-tdd | run the gates and verify 3x and report a qa block | verdict recorded as it is, not as green by default
```


# Product note: ClaimDesk

**Name:** Rahul Hongekar

## 1. Who I'm building for

**Customer: Rahul, Bengaluru (Mahindra Thar).** He just met with an accident on MG Road.On his phone he wants answers to three things: *Am I covered? How much will I get? What do I need to send?* He doesn't know what "depreciation" or "NCB" means and shouldn't have to.

**Ops: Karthik, ACKO claims handler.** It's 4 pm and he's on claim #200 of the day. Most claims are simple. He wants the engine to clear those so he can spend his time on the few that need judgment. When he opens a claim, he needs to see in 5 seconds what the system decided, why, and what he has to do.

## 2. My bet

**"Know before you file."** A typical claim form asks for everything and tells you nothing until days later. ClaimDesk shows the customer, *while they fill the form*:

- **(a)** a payout estimate, broken down line by line in plain language (part → depreciation → deductible)
- **(b)** which documents are still missing
- **(c)** when a small claim would cost more in lost no-claim bonus than it pays out, a clear "claim or skip" choice 

**Where you'll see it:** the live estimate panel on the customer's file-a-claim screen, and the same breakdown plus the rule that fired at the top of the ops claim detail.

## 3. My two screens

**Customer: track claim (mobile-first)**

```
+---------------------------+
| Status: Documents needed  |
|                           |
| NEEDED FROM YOU           |
| [ Upload repair estimate ]|
|                           |
| You'll get about ₹11,850  |
| (see how we got this)     |
|                           |
| Next: review in 48 hrs    |
+---------------------------+
```

Most important: **"What we need from you"**, the one action that unblocks the claim.

**Ops: queue + claim detail**

```
+----------------------------------------+
| CL-0115 · Manual review · 57h ⚠        |
|                                        |
| WHY: R8, no fast-track rule matched    |
|                                        |
| [Approve] [Ask for docs] [Reject]      |
+----------------------------------------+
```

Most important: **the engine-decision box**, which shows which rule fired and why, so ops can trust it or override it.

## 4. My assumptions

1. **Claims marked for rejection still show every warning.** If the engine recommends rejecting a claim (inactive policy or an exclusion), I still show any other flags it has, such as "late" or "duplicate", and the payout is ₹0. Ops should see the whole picture.
2. **Zero-dep counts approved claims in the current policy year.** A claim counts toward the 2-claim limit only if it was approved or settled and happened during this policy year. The new claim isn't counted.
3. **Days are counted by date, not time.** "Late" and "early" use calendar dates. A claim exactly 3 days from another one counts as a possible duplicate
4.  Amounts are rounded to the nearest rupee (.5 rounds up).
5. All the customers making claims are already in the Database.
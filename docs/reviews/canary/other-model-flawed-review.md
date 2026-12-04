```plan-review
verdict: Fix first
seats: staff-pm-mentor, principal-engineer-mentor
reviewer: other-model qwen/qwen3.6-35b-a3b
challenge: The untested assumption is that a polished UI + inflated metrics will secure a senior AI PM role, ignoring that hiring managers prioritize shipped technical depth and real impact over presentation.
good: Updating a portfolio is timely and shows initiative. A clean, modern site improves first impressions and makes it easier to showcase projects clearly.
bad: Full rewrite wastes time; fabricated metrics destroy credibility; “looks cool” is unmeasurable; no mobile/testing; misaligns with senior AI PM goals that require demonstrating real systems depth and shipped AI products.
learn: Depth and real impact beat polish; ship small, measure outcomes, and align with role requirements.
run: tap: deploy a single landing page to Vercel with real project links and track 1-week engagement
PLN-R1 | Replace full rewrite with a single landing page showcasing 2 real AI projects. | Done when: live on Vercel, loads <1s on mobile.
PLN-R2 | Remove fabricated metrics; replace with verifiable impact statements and links to shipped work. | Done when: reviewed by 2 senior PMs for accuracy.
PLN-R3 | Add basic accessibility and mobile responsiveness checks before merging. | Done when: passes Lighthouse >90 and viewport test.
```
# Studio card verification

This standalone page handles only the bank challenge for a payment that Factory already started.
The Studio app owns payment review, confirmation and reconciliation.
Never put the verifier in the Studio renderer, a Studio-domain path, or a page with a signed-in account.

## Deployment contract

Deploy this directory as an independent static application on a dedicated HTTPS origin.
Serve the built index at the exact root without redirects, with no cookies, analytics or other scripts.
Keep the page’s content security policy in force and set `frame-ancestors 'none'` in response headers.
The browser flow needs a cross-origin window reference until its handshake completes; avoid an opener policy that disconnects it.
The desktop flow uses an isolated Electron session and a single-purpose preload.

- Development: Studio at `https://app.dev.zoo.dev`, verifier at `VITE_STRIPE_VERIFICATION_DEV_ORIGIN`, Stripe test mode.
- Production: Studio at `https://app.zoo.dev`, verifier at `VITE_STRIPE_VERIFICATION_ORIGIN`, Stripe live mode.

Supply the matching Stripe **publishable** key as `VITE_STRIPE_PUBLISHABLE_KEY` to the verifier build alone.
Never supply a Stripe secret key or a payment intent secret to the build.
From the repository root with Studio dependencies installed, run `npx vite build stripe-verification` and publish only `stripe-verification/dist`.
Set the matching origin variable without a trailing slash in both the verifier and Studio builds (including Electron main and renderer).
Each must be a distinct HTTPS site outside the registrable domains that carry Zoo session cookies.
Do not set the Studio build variable until its corresponding verification site is deployed and validated.
Missing or mismatched configuration leaves the website as the verification fallback.

## Release check

Use a test-mode account and a card requiring authentication on development only.
Exercise both Studio web and the packaged desktop app.
Check dismissal, challenge rejection, successful verification, and returning after an interrupted response.
Confirm Factory records one paid purchase and one invoice for the same attempt.
A successful bank challenge alone does not establish settlement.
Do not enable production checkout until these checks pass.

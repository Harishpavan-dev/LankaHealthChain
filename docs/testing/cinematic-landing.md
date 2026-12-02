# Cinematic landing implementation

The public root follows Arun through three fictional hospital settings and his collaboration with Pranav. The same ten-stage browser simulator is available in the story and at `/demo`. It uses deterministic synthetic data. Both pages also have a direct sign-in directory for the six existing Keycloak-gated portals.

## Design and implementation

- The landing page uses server-rendered story and technical content, targeted React interactions, the existing local fonts and scoped CSS. Motion follows the user’s reduced-motion preference.
- The journey reducer gates each action by stage and consent state. Approval exposes a single synthetic FHIR Observation after the checks. Denial and revocation block access to that preview. The public simulator does not call a hospital API, sign with a wallet or mutate a clinical account.
- The Cardano exhibit uses Web Crypto to generate salted SHA-256 commitments, build a domain-separated Merkle tree and verify inclusion. Unit tests compare the output to the backend implementation and reject a changed revision. The root is local. Actual Preprod submission and verification require a separate operator.
- The Midnight exhibit covers requests, approval, denial, expiry and revocation as local transitions. The repository records successful Compact compilation. Live contract deployment and finalized-state verification remain pending.
- The current in-app LankaHealthChain brand mark is used because the brief attachment contained no standalone logo file. The static social image includes the mark and Arun’s portrait. The local metadata origin defaults to `http://localhost:3001`. Set `NEXT_PUBLIC_SITE_URL` to the public HTTPS origin when building for a deployment.

## Image assets

The built-in OpenAI image tool produced the cinematic stills. Eight responsive WebP files are saved in [the story asset directory](../../frontend/public/story), totaling 450,052 bytes. The social card is saved at [opengraph-image.jpg](../../frontend/src/app/opengraph-image.jpg).

The final prompts used three treatments:

- **Hero portrait** — Photorealistic editorial portrait of Arun, a fictional 27-year-old Sri Lankan Tamil software engineer with neat black hair and beard, a charcoal hoodie and black smartwatch, in his Jaffna home office beside his laptop. Cool daylight, navy and teal tones, upper body visible, and room for the interface to render its own labels.
- **Story frames** — Use Arun’s hero portrait as the likeness and wardrobe reference for a six-frame, two-column cinematic storyboard. Show Arun at his laptop, speaking to Dr. Kavitha in a light-blue blouse and white coat, consulting clean-shaven Dr. Nilan in a gray shirt and white coat, reading papers at night, collaborating with Pranav in an olive overshirt, and reviewing a consent request with Dr. Anjali in a navy blouse and white coat. Preserve identity across panels and keep the settings fictional.
- **Future vision** — Photorealistic sunset over Jaffna, with Arun in his charcoal hoodie and Pranav in his olive overshirt seen in profile or from behind. Compose the two fictional engineering partners as equals, with room for the city and sky.

## Verification

| Check | Result |
| --- | --- |
| Frontend production build and TypeScript lint | Passed. Next.js generated the public landing, `/demo`, the social image and all six workspace routes. |
| Repository unit suite | 154 passed, including the three new simulator and proof tests. |
| Chromium layout | Seven widths passed without horizontal overflow. The three-line headline held at 360, 390, 430, 768, 1024, 1440 and 1920 px. All eight story images loaded. |
| Chromium interactions | Tested the mobile drawer and Escape focus return, story actions, denial and retry, approval, scoped record display, revocation, restart, Midnight expiry, Merkle tampering, keyboard FAQ and six workspace links. |
| Automated accessibility | Axe reported zero findings in the initial landing view with WCAG A/AA rule tags enabled. Manual keyboard checks covered the drawer, journey and FAQ. |
| Local demo | The rebuilt frontend served `/` and `/demo` on port 3001. |

The optimized build reported 129 kB of first-load JavaScript for `/` and 119 kB for `/demo`. One local headless Chromium run at 1440 px measured 793 ms to the load event and about 306 kB of initial resource transfer before scrolling. The timings reflect that run’s machine and loopback network.

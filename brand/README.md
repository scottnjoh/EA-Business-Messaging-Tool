# Elite Advisors brand pack

The logo and colours come from the company website, eliteadvisors.cm-ea.com. One page to look
at: [brand-guide.pdf](brand-guide.pdf).

| File | Use |
|---|---|
| `logo-on-light.png`, `logo-on-dark.png` | The full logo, transparent background |
| `mark-coral.svg` / `.png` | The three bars alone. This is the normal version |
| `mark-white`, `mark-charcoal` | Only where one colour can be printed |
| `ea-meet-logo-on-light`, `ea-meet-logo-on-dark` (`.svg` / `.png`) | EA Meet's own logo, chosen on 29 December 2026: the three bars are the E, and stand up to be the M |
| `ea-meet-name-on-light`, `ea-meet-name-on-dark` (`.svg` / `.png`) | The same without "by Elite Advisors", for small sizes (under 40 pixels high) |
| `app-icon.svg` / `.png` | EA Meet's icon: the M alone, no background |
| `app-icon-square.svg` | The same on white, for phones, which always put a background behind an icon |

| Colour | Value | Use |
|---|---|---|
| Coral | `#D9594C` | The logo, icons, highlights |
| Red | `#C2473B` | Buttons and links (white text is readable on it) |
| Charcoal | `#2B2F36` | Text, dark areas |
| Grey | `#5C6370` | Secondary text |
| Warm white | `#FAF8F5` | Page sections |
| White | `#FFFFFF` | Main background |

Lettering: Archivo on the website, Inter inside EA Meet.

The three lying bars stand for the company Elite Advisors (its workspace, its invoices). The
EA Meet logo and the M stand for the product.

In the app the colours are set at the top of `web/src/styles/ea-meet.css`. The company's mark is
`web/src/screens/BrandMark.tsx`, EA Meet's logo is `web/src/screens/Logo.tsx`. The app's icons in
`web/public/icons` and `desktop/src-tauri/icons` are made by `python3 brand/make-icons.py`. After
changing them, raise the `?v=` number in `web/public/manifest.webmanifest` and `web/index.html`:
a phone that installed EA Meet keeps its old icon until the icon's address changes (an iPhone
keeps it until EA Meet is removed from the Home Screen and added again).
When the icon changes, give the Windows icon file a new name (`desktop/src-tauri/installer/hooks.nsh`).

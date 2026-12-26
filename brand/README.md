# Elite Advisors brand pack

The logo and colours come from the company website, eliteadvisors.cm-ea.com. One page to look
at: [brand-guide.pdf](brand-guide.pdf).

| File | Use |
|---|---|
| `logo-on-light.png`, `logo-on-dark.png` | The full logo, transparent background |
| `mark-coral.svg` / `.png` | The three bars alone. This is the normal version |
| `mark-white`, `mark-charcoal` | Only where one colour can be printed |
| `app-icon.svg` / `.png` | EA Meet's icon: the three coral bars, no background |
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

In the app the colours are set at the top of `web/src/styles/ea-meet.css`, and the mark is
`web/src/screens/BrandMark.tsx`. The app's icons in `web/public/icons` and
`desktop/src-tauri/icons` are made from `app-icon.svg` and `app-icon-square.svg`.

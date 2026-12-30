---
name: INHERITED_SOURCES.md
description: "hihi-slides: Sources and claim ledger."
version: "1.0.0"
updated: "2026.12.30"
---

# Sources and claim ledger

Checked 2026-10-01. Every figure on a slide carries a visible short source label in that slide's footer.
"Primary" = publisher's own page. "Secondary" = reputable press/legal summary of the primary report, used only where the primary page did not show the figure in fetched text.

| ID | Claim used on slides | Page | Source | Type |
|---|---|---|---|---|
| C1 | Global average cost of a data breach: USD 4.99M in 2026, +12% year on year, record high | 1, 3 | IBM, Cost of a Data Breach Report 2026 — https://www.ibm.com/reports/data-breach ; IBM newsroom, 29 Jul 2026 — https://newsroom.ibm.com/2026-07-29-ibm-study-one-in-four-malicious-breaches-are-ai-enabled,-costing-companies-6-million-on-average | Primary |
| C2 | Mean time to identify and contain a breach: 247 days (rose after five years of decline) | 1, 3, 5 | Help Net Security, 30 Jul 2026 — https://www.helpnetsecurity.com/2026/07/30/ibm-cost-of-a-data-breach-2026/ ; Baker Donelson, "Ten takeaways" — https://www.bakerdonelson.com/ten-takeaways-from-ibms-2026-cost-of-a-data-breach-report | Secondary (reporting IBM) |
| C3 | US average breach cost: USD 11.5M | 3 | Baker Donelson (above); Security Boulevard, Aug 2026 | Secondary (reporting IBM) |
| C4 | Breaches running past 200 days: USD 5.65M vs USD 4.32M for those resolved sooner | 3, 5 | eSecurity Planet — https://www.esecurityplanet.com/cybersecurity/ibm-2026-cost-of-a-data-breach-report-key-findings/ ; Help Net Security ("about a third more") | Secondary (reporting IBM) |
| C5 | Extensive security AI and automation: USD 1.93M lower average cost and 65-day shorter lifecycle, versus organisations using none | 3 | IBM report page (USD 1.93M) ; eSecurity Planet (65 days) | Primary + secondary |
| C6 | IBM study scope: 602 organisations, breaches Mar 2025–Feb 2026, Ponemon Institute | notes | IBM newsroom (above) | Primary |
| C7 | Initial access vectors, share of breaches: exploitation of vulnerabilities 31% (top vector, first time in DBIR history ahead of credentials), phishing 16%, credential abuse 13%, pretexting 6% | 2 | Verizon news release, 19 May 2026 — https://www.verizon.com/about/news/breach-industry-wide-dbir-finds ; Push Security DBIR review — https://pushsecurity.com/blog/verizon-dbir-2026-review | Primary (31%) + secondary (others) |
| C8 | Third-party involvement in 48% of breaches, up from 30% | 2, 5 | Verizon news release (48%) ; Push Security review (up from 30%) | Primary + secondary |
| C9 | Human element in 62% of breaches; ransomware in 48% of breaches; 69% of ransomware victims did not pay | 2 (notes) | Help Net Security, 25 May 2026 — https://www.helpnetsecurity.com/2026/05/25/lessons-from-verizon-dbir-2026-findings/ | Secondary (reporting Verizon) |
| C10 | Only 26% of CISA Known Exploited Vulnerabilities fully remediated during 2025 (38% prior year); median remediation 43 days | 5 | Help Net Security, 25 May 2026 (above) | Secondary (reporting Verizon) |
| C11 | DBIR scope: 22,000+ confirmed breaches, 31,000+ incidents, 145 countries | notes | Help Net Security (above) | Secondary |
| C12 | SEC: Form 8-K Item 1.05 within four business days after determining an incident is material; materiality determined without unreasonable delay; Reg S-K Item 106 annual disclosure of board oversight and management's role | 4, 5 | SEC small-entity compliance guide — https://www.sec.gov/resources-small-businesses/small-business-compliance-guides/cybersecurity-risk-management-strategy-governance-incident-disclosure | Primary |
| C13 | SEC rules remain in force as of May 2026; a May 2025 joint industry petition asks the SEC to amend them | 4 (caveat) | SEC petition page — https://www.sec.gov/rules-regulations/2025/05/joint-petition-rulemaking-amend-sec-cybersecurity-risk-management-strategy-governance-incident ; beancount.io guide, 14 May 2026 | Primary + secondary |
| C14 | NIS2 Art. 23: 24 h early warning, 72 h incident notification, 1 month final report | 4, 5 | Directive (EU) 2022/2555 — https://eur-lex.europa.eu/eli/dir/2022/2555/oj/eng ; summary checked at orbiqhq.com | Primary law + secondary summary |
| C15 | NIS2 Art. 20: management bodies approve cyber risk measures, oversee implementation, can be held liable, must undergo training | 4, 5 | Directive (EU) 2022/2555 (above) ; nisd2.eu management summary | Primary law + secondary summary |
| C16 | NIS2 applies through national laws; transposition uneven (≈20 member states by mid-2026) | 4 (caveat) | orbiqhq.com NIS2 overview | Secondary |
| C17 | NIST CSF 2.0 (26 Feb 2024) added a sixth function, Govern: cyber risk as enterprise risk alongside finance and reputation | 5 | NIST news release — https://www.nist.gov/news-events/news/2024/02/nist-releases-version-20-landmark-cybersecurity-framework | Primary |

## Integrity rules applied

- C5's 65 days is a difference between two groups of organisations. It is drawn as a length ruler, never as a point on the 247-day track, because "247 − 65" would be a figure the report does not state.
- Initial-access shares (C7) do not sum to 100%; the slide states that other and unknown vectors make up the remainder.
- SEC and NIS2 timelines (C12, C14) run on different clocks; page 4 draws them as ordered steps and labels them "not to scale".
- Regulatory content is a summary for directors, not legal advice; page 4 says so.
- Questions on page 5 are the deck's recommendation (proposal), each tied to a cited figure.

---
name: hihi-browser
description: Use the isolated headless Chromium sidecar via hihi cdp or CDP when HIHI_BROWSER_CDP is available inside a hihi container.
metadata:
  version: "2.5.1"
  updated: "2026.12.30"
---

# hihi Headless Browser

When a session starts with `--browser` (or `HIHI_BROWSER = 1`), `HIHI_BROWSER_CDP` is set to `http://127.0.0.1:9222` and points to an isolated headless Chromium container sharing the session's WireGuard VPN namespace.

## Quick checks

Verify the browser sidecar is running:

```sh
hihi cdp status
```

## Built-in helper (`hihi cdp`)

- Read rendered page text and title:
  ```sh
  hihi cdp open https://example.com
  ```
- Capture a PNG screenshot:
  ```sh
  hihi cdp screenshot https://example.com /tmp/page.png
  ```
- Evaluate JavaScript in the page context:
  ```sh
  hihi cdp eval https://example.com "document.querySelectorAll('a').length"
  ```

## Playwright / Puppeteer

If a project installs `playwright-core` or `puppeteer-core`, connect directly to `process.env.HIHI_BROWSER_CDP` (`http://127.0.0.1:9222`) instead of launching another browser binary.

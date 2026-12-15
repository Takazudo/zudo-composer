# Installed source files and image uses

Run `node scripts/verify-public-install.mjs --source-browser` under the heavy
guard after a frozen install and Playwright Chromium setup. It packs the tool
and contract into a temporary host, then deletes that host on exit.

In the disposable image workspace, open `/media/source-only.png` directly.
It shares bytes with `next.png`. The host serves the file, but it has no
catalog record. There is no separate source tab in this provider. Neither
`/assets` nor the Content image picker should offer it, even after search.
Only an explicit import or upload creates a managed record. Keep the provider,
record ID and exact version together, even for byte-identical managed files.

Open the Copy entry's cover, follow **Open in Assets**, return and choose
**Replace…**. Cancel leaves the saved cover intact. Replacing a candidate in
another tab must require a fresh choice. Saving the original managed image
keeps the cover's empty alt and the second use's independent alt. A missing,
foreign or stale new selection must leave the saved capture unchanged.
For failures record the commit, browser, route and failing assertion. Keep
session cookies, capability headers and private workspace files out of reports.

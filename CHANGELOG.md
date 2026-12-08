# Changelog

## [1.0.12] - 2026-12-08

- Server cards now show the plan bandwidth from the public note, such as 500Mbps, beside the expiry, which used to leave that slot empty. Cards whose note has no bandwidth show a dash.

## [1.0.11] - 2026-12-07

- On phones, a drag that starts on the globe now turns it in every direction, including up and down, and the page stays still. A drag that starts beside the globe still scrolls the page.

## [1.0.10] - 2026-12-07

- Globe markers that would overlap now move apart a little instead of merging, so close regions such as Hong Kong and Taiwan show as two markers you can click on their own. Markers that sit almost on the same spot, such as Hong Kong and Macau, still merge into one.

## [1.0.9] - 2026-12-07

- Clicking a marker on the globe now scrolls the region tabs so the picked region's tab is in view; the same happens when a link opens the page with a region already picked.
- The picked region keeps a label above its marker with its flag, name and online/total servers, so phones, which have no hover, show which region a tap picked.
- The globe draws about twice as many land dots, so coastlines and smaller countries are easier to recognize.

## [1.0.8] - 2026-12-07

- The theme's home page shows a dot-matrix globe beside the overview tiles, with one marker for each region your servers are in. It works together with the region tabs: picking a tab turns the globe to that region, and clicking a marker picks the same tab and filters the list; click it again to show all regions. Hover a marker to see its online and total servers. Markers that would overlap merge into one, and clicking it steps through its regions. On phones the globe sits below the tiles, and a vertical swipe that starts on it still scrolls the page.
- The globe spins slowly only while it is on screen and the tab is visible, and it stays still if your system asks for reduced motion. It loads after the rest of the page (about 11 KB compressed), and if it cannot load, the overview shows its four tiles as before. Setting `showRegions` or `showOverview` to `false` removes the globe.
- The land outlines and region positions come from Natural Earth (public domain).

## [1.0.7] - 2026-12-04

- The admin downloads much less before it shows anything. The login page used to load 2.7 MB of compressed JavaScript, most of it the icons of every sign-in provider Simple Icons knows; it now loads 342 KB, plus one small icon for each provider you configured. Each admin page, the web terminal included, downloads its code the first time you open it. If an update removes a page's code while the admin is open, the page reloads once instead of breaking.
- The theme's home page shows the servers sooner. It asks for the session, the settings, the groups and the live data at the same time, and it opens the live connection before its script has finished downloading. Today's traffic adds each server as its counters arrive instead of waiting for all of them.
- A theme tab that stays hidden for 30 seconds closes its live connection, and opens it again as soon as you come back; the charts fill the gap from history.

## [1.0.6] - 2026-12-04

- Admin: below 768 px the login page's top buttons now sit 12 px from the right edge, like the theme's top bar, instead of 16 px, so their menus open in the same place as the theme's.

## [1.0.5] - 2026-12-03

- Signed in, the theme's last top-bar button is now your account: the admin's colored avatar with your initials, then your name. Its menu has Dashboard and Sign out. Sign out ends the session on the server (Nezha v2.8.4 has the endpoint), and the page then shows you signed out.
- The admin's account button also shows your name after the avatar, so the menu no longer repeats it. The admin's Theme, Language and account menus now use the theme's menu component, so both top bars open the same menus: same width, row height, text size, padding, check mark and Phosphor icons.
- Below 768 px both account buttons show only the avatar, like the other top-bar buttons, and the menu names the account at the top.

## [1.0.4] - 2026-12-03

- OAuth sign-in now shows its own page. From the click on "Continue with GitHub" in the theme's sign-in dialog until GitHub's page loads, a full-window page with a spinner says where you are going, instead of leaving the dialog editable. If the request fails, the dialog comes back with the error. Back from GitHub, the theme page returns as it was. In the admin, the same page covers the login form while the dashboard checks GitHub's answer, and it names the provider you picked in the theme.
- A GitHub sign-in started in the theme now ends on the theme page it started from, signed in, instead of in the admin. Back does not return to the admin's callback page. A sign-in started on the admin login page still ends in the admin.

## [1.0.3] - 2026-12-03

- Admin: While an OAuth sign-in is in progress, from the click on the provider button until the provider's page loads, and again while the dashboard checks the provider's answer, the login page disables the username and password fields, Log in and the provider buttons, and shows a spinner on the provider button.

## [1.0.2] - 2026-12-03

- Admin: Log out now ends the session on the server. Before, the session cookie stayed, so the theme still showed you signed in after you logged out. This needs Nezha's logout endpoint, which v2.8.4 has and v2.7.0 does not; on a dashboard without it, the session still lasts until it expires.
- Signed in, a Billing view switch in the top bar shows the home cards and cost total either at actual costs (the default) or at plan fees. A node without a private amount counts at its plan fee; node details still list both.
- The theme and admin top bars now match. Phones get 44 px targets side by side with 18 px icons; from 768 px up, the admin buttons show their labels like the theme's. The admin uses the theme's logo, icons and bold site name, a smaller account avatar, and a home icon for Back to Home. The theme's Dashboard link uses a gear icon.
- The admin's theme menu uses the theme's wording in English, Simplified Chinese and Japanese.
- The admin sidebar uses the theme's icons, and admin text is no longer drawn thinner than the theme's on macOS.

## [1.0.1] - 2026-12-01

- An end date with only a day (stored at midnight) now counts as current through that day: it shows "Expires today" instead of "Expired", and auto-renewing nodes renew that day. End dates with an exact time are unchanged.
- The admin end-date picker now fills in 23:59:59 for a new date, so a date without a known time lasts through the whole day.

## [1.0.0] - 2026-11-21

- First stable release.
- README in English, Simplified Chinese, Traditional Chinese (Taiwan), Traditional Chinese (Hong Kong) and Japanese, each with fresh screenshots in that language; install steps now use the full repository URL that the Frontends page expects.
- Stop a failed live chart fill from retrying after you leave the node page.

## [0.1.13] - 2026-11-20

- Fix today's traffic growing by terabytes in a page left open: a history reading stamped slightly early is no longer counted as a counter reset.
- Show VPS provider icons for groups (vps-icons v1.4.0, 263 icons), in light or dark to match the page.
- Add a web app manifest, so a site added to the Home Screen from any page opens at the home page as a standalone app named after the site.
- Hide the ⌘K hint on touch-only devices.
- Keep the active item background and the footer button whole and centered in the collapsed sidebar on touch screens, and keep the home tiles from jumping when the status line appears.
- Keep charts, filters and touch controls usable across widths.
- Admin: pick a group's icon from the bundled VPS icons, searching by name, Chinese name, alias or nickname.
- Admin: let server, group, notifier, cron, service and MCP OAuth lists use the spare table width, and align form controls on narrow screens.

## [0.1.12] - 2026-11-19

- Center the selected range tab and the top bar icons on touch screens.
- Show Sign in and Admin without a frame, with different icons before and after sign-in.
- Show "—" instead of 0.0 ms for a latency route where every probe failed, and do not draw it as a 0 ms line.
- Admin: clear the target user ID each time the batch owner dialog opens.

## [0.1.11] - 2026-11-19

- Keep the node page chart lines at the left edge after switching ranges on cached history.
- Show an unknown traffic quota type as plain text instead of the "larger direction" icon.
- Wrap long site names in the footer so narrow screens do not scroll sideways.
- Admin: keep a reopened editor open when an earlier save finishes.

## [0.1.10] - 2026-11-19

- Fill the live charts after the page was in the background for more than 15 minutes, and retry a failed fill.
- Fill live holes with fresh history, so CPU and network lines no longer break after opening a node from the home page.
- Count only the visible range in latency average, minimum and maximum, chart scales and the empty state.
- Keep failed probe times readable on hover when every probe of a route failed.
- Draw a home spark with a single reading as a dot instead of "No data".
- Render very long latency histories without a stack error.
- Use a natural Japanese wording for the footer credit.

## [0.1.9] - 2026-11-19

- Fill holes in the live charts from history when the page comes back from the background, and retry if the first request fails.
- Keep the live charts at 15 minutes; the history fill no longer disappears after a minute or makes the window longer.
- Give node page charts an axis of the full range (15 minutes, 1 hour, 4 hours, 1 day), with lines reaching the left edge.
- Show the build version and commit at the end of the footer credits.

## [0.1.8] - 2026-11-19

- Show "© year site · Powered by Nezha · Kumo theme" in the footer, with Nezha and the theme linked to their GitHub repositories.
- Show the footer note on its own line below the credits instead of replacing them.
- Show a "No data" placeholder in charts and home tile sparks that have no data yet.

## [0.1.7] - 2026-11-19

- Fade the uncounted download arrow in the outbound-only traffic quota icon.

## [0.1.6] - 2026-11-19

- Draw the traffic quota icons at the same weight as the surrounding text.
- Show an unknown traffic quota as a dash, like other empty billing facts.

## [0.1.5] - 2026-11-19

- Show an icon for the traffic quota type on home page server cards: an infinity sign for unlimited traffic, and arrows for both directions, outbound only, or the larger direction.

## [0.1.4] - 2026-11-18

- Fix admin editors reverting a row to its old values when it is edited and saved a second time.
- Show the server ID next to servers that share a name in admin server selectors.
- Show that exchange rates are unavailable, instead of loading, when the display currency has no quote.

## [0.1.3] - 2026-11-18

- Add Traditional Chinese (Hong Kong) next to Traditional Chinese (Taiwan), each with its own regional wording.
- Use Hong Kong Chinese for Hong Kong and Macau browsers, and keep saved Taiwan selections.
- Show costs in Hong Kong dollars for Hong Kong Chinese and New Taiwan dollars for Taiwan Chinese.
- Use the same language names and globe icon in the public and admin language menus.

## [0.1.2] - 2026-11-18

- Complete missing Simplified Chinese, Traditional Chinese and Japanese translations.
- Read the toast close button label in the interface language.
- Show Simplified Chinese screenshots in the Chinese README and refresh the English ones.

## [0.1.1] - 2026-11-18

- Pick servers by name with one searchable selector in NAT, API tokens, settings and alert rules.
- Show server, group and user names instead of numeric IDs in admin lists.
- Show Webhook fields in DDNS only for the Webhook provider, keeping saved values when switching.
- Search and filter the admin server list by name, ID, IP and group.
- Name server groups and notification groups distinctly and remove duplicate in-page tabs.
- Use wider admin tables and align the public header with the content on wide screens.
- Keep the current sidebar item visible after the window gets shorter.
- Show load charts in two columns on 1024-pixel-wide node pages.
- Fix the empty IP change notification coverage menu and display of dates before 1971.
- Keep user deletion disabled until the signed-in account is confirmed.
- Show localized field labels in validation messages.

## [0.1.0] - 2026-11-18

- Introduce a Kumo-inspired public status page and Nezha management interface.
- Adapt navigation, tables and dialogs to desktop and mobile screens.
- Show live server status, resource use, traffic, region flags and monitoring history.
- Find servers with search, group filters and customizable group icons.
- Display billing cycles, expiry dates, traffic allowances and monthly costs.
- Edit structured public notes while preserving legacy formats and unknown fields.
- Manage servers, monitoring, alerts, users, API tokens, terminal sessions and files.
- Support English, Simplified Chinese, Traditional Chinese and Japanese.
- Offer light, dark and system appearance with keyboard-accessible controls.
- Configure the public theme through panel JSON or a manual config.js file.
- Install and roll back both frontends with Nezha's frontend manager.

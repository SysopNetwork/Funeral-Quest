# Changelog

All notable changes to this project are recorded here. Releases use semantic versioning, starting at v1.0.0.

## [1.0.0] - 2026-12-15

The first release: the complete game, rebuilt for the browser, with a web admin panel. Build 26.12.15.6.

- **The whole original game**, ported rule for rule from the original C++ and scripts: logon and new players, the new day, waiting for customers with special, risk and scripted events, customer negotiation, the town map, Yang's, the Di-Mart, the bank, Spirit University, visiting and breaking into rival parlors, arson, the Pale Horse Cafe, mail, the newspaper, daily maintenance, rankings and tournament mode.
- **An HTML5 client** for desktop and phone, using the original artwork converted from the Flash movies. No Flash or plugins.
- **A web admin panel**: dashboard, online list, player editor, news, chat log, maintenance, 81 live settings, owner/admin/moderator roles, optional two-factor login and an audit log.
- **Security:** Argon2id passwords, hashed session tokens, CSRF on every write, per-address and per-name logon limits, a strict content security policy.
- **Install from the release package:** see the README and `DOCS/DEPLOYMENT.MD`. The package holds the compiled server, client and admin panel, the original content tables for the seeder, and the license notices.

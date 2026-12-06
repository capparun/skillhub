# LinkedIn 2.1.51 release synchronization

Official archive: https://hunterskill.skills101.site/api/products/soho-sourcing/download

SHA-256: `80592a79c5adacd66c6f2f3ca49407926083c6aeb76af322423ee81cd75bb685`; 800407 bytes; 458 files.

The distribution source is copied byte-for-byte from the accepted release archive. Rebuilding with `python3 scripts/build-linkedin-release.py --version 2.1.51 --candidate --output-dir /tmp/linkedin-2151` reproduces this hash. The archive retains its candidate build label; official channel promotion did not repack it.

Changes include command-owned browser bridge lifecycle, education detail reading, automatic search task ledgers, original search-card evidence and offline replay. The separate acceptance runner preserves raw UTF-8 stdout/stderr and exit status; it is not included in the product archive.

Validation: Mac real single-page search and original-line replay previously passed. Windows user-supplied reports cover isolated search, three original-line matches, replay, and a clean in-place upgrade with unchanged installation targets. Original Windows logs were not fetched independently. This is not full-feature, bulk-efficiency or Gllue acceptance.

Website: installation page obtains the official version dynamically; its initial loading state is no longer reported as an error. Static website build generates its own Next type declarations and uses a fresh temporary directory. Production uses an isolated static directory; API and other product pages are unchanged.

An existing trailing blank line in `distribution/linkedin-only/update.mjs` is retained to preserve exact archive reproduction.

Current synchronization checks: 429/429 offline tests, 5/5 acceptance-helper tests, 3/3 release/upgrade-prompt tests, 2/2 script-inventory tests, and static Next build passed. Two historical archive fixtures are included for clean-checkout tests. The fixture readiness notification now occurs after its signal handler is installed.

Website deployed 2026-12-07 to `/srv/linkedin-web/releases/20261207-release-display-r2`; browser verified loading text, formal version 2.1.51 and successful upgrade-prompt copy. Previous website release remains available for rollback.

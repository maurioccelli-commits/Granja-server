# Wikimedia Commons image importer

Reusable, dependency-free importer for openly licensed photographs from Wikimedia Commons.

## Requirements
- Python 3.10+
- Network access to commons.wikimedia.org

## Quick start
Run from the repository root:

    python tools/wikimedia-import/import_commons.py --query "Rubus idaeus raspberry plant fruit" --limit 5 --out frontend/web-preview/assets/commons

For multiple categories, edit queries.example.json and run:

    python tools/wikimedia-import/import_commons.py --config tools/wikimedia-import/queries.example.json --limit 3 --out frontend/web-preview/assets/commons

## Licensing and safeguards
- Accepts CC0, CC BY, CC BY-SA, and public-domain candidates; excludes NC, ND, and GFDL.
- Records Commons file page, author/credit, license URL, category, and SHA-256.
- Generates ATTRIBUTION.md and ATTRIBUTION.csv beside the images.
- Skips identical image bytes within a run.
- Search results are candidates, not editorial approval. Verify the subject and individual license before shipping. CC BY requires attribution; CC BY-SA has share-alike obligations.
- Uses the official MediaWiki API and a descriptive User-Agent.
- Runs only when invoked manually; it is not part of application startup or deployment.

## Automated beta import

The `Import Wikimedia farm photos` GitHub Actions workflow runs on updates to this importer on the dedicated beta branch and commits downloaded assets plus attribution to `frontend/web-preview/assets/commons/`. It does not run on production branches.

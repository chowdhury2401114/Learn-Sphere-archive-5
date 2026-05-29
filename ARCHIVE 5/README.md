# LearnSphere V5

**LearnSphere is a legal-first knowledge discovery platform that helps users find books, topics, libraries, public-domain texts, and open learning sources from one searchable interface.**

![LearnSphere preview](screenshots/preview.svg)

## What's new in V5

- Better startup-style UI
- Dark mode
- Autocomplete search
- User account placeholder
- WorldCat library lookup links
- Better AI-style answer panel
- Mobile optimization
- Search/request analytics
- Dynamic Node.js + Express backend
- Clean `.env.example`
- MIT license

## Local Setup Guide

```bash
npm install
cp .env.example .env
npm run dev
```

Then open:

```text
http://localhost:3000
```

## API Routes

```text
GET  /api/health
GET  /api/catalog
GET  /api/suggest?q=physics
GET  /api/search?q=calculus
GET  /api/recommendations
GET  /api/requests
POST /api/requests
POST /api/analytics
GET  /api/analytics/summary
GET  /api/account/demo
```

## Legal note

LearnSphere does not host pirated PDFs. It points users toward legal previews, libraries, public-domain texts, official pages, and buy/borrow options.

## Environment variables

Copy `.env.example` to `.env`.

```text
PORT=3000
GOOGLE_BOOKS_API_KEY=
```

No private API keys, passwords, or local database credentials are committed.

## Next roadmap

- Real authentication
- PostgreSQL database
- Admin dashboard
- Real OpenAI answer generation
- Fuzzy search with Meilisearch
- Verified source moderation
- Bookmark and reading-list features

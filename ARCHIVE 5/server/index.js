import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const GOOGLE_BOOKS_API_KEY = process.env.GOOGLE_BOOKS_API_KEY || "";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

const catalogPath = path.join(__dirname, "data", "catalog.json");
const requestsPath = path.join(__dirname, "data", "requests.json");
const analyticsPath = path.join(__dirname, "data", "analytics.json");

async function readJson(filePath, fallback) {
  try {
    const file = await fs.readFile(filePath, "utf8");
    return JSON.parse(file);
  } catch {
    return fallback;
  }
}

async function writeJson(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), "utf8");
}

function normalizeText(value) {
  return String(value || "").toLowerCase();
}

function searchLocalCatalog(items, query) {
  const q = normalizeText(query);
  if (!q) return items;

  return items.filter((item) => {
    const text = [
      item.title,
      item.authors?.join(" "),
      item.category,
      item.type,
      item.description,
      item.tags?.join(" "),
      item.sources?.join(" "),
      item.related_topics?.join(" "),
      item.access_type,
      item.trust_level
    ].join(" ").toLowerCase();

    return text.includes(q);
  });
}

function normalizeOpenLibrary(doc) {
  return {
    title: doc.title || "Untitled",
    creator: (doc.author_name || []).slice(0, 3).join(", ") || "Unknown author",
    description: `First published: ${doc.first_publish_year || "Unknown"}. Editions: ${doc.edition_count || "Unknown"}.`,
    sourceName: "Open Library",
    category: "Book",
    type: "Book metadata",
    access: "Search / Borrow / Editions",
    url: doc.key ? `https://openlibrary.org${doc.key}` : "https://openlibrary.org",
    worldcatUrl: `https://www.worldcat.org/search?q=${encodeURIComponent(doc.title || "")}`,
    related: [doc.subject?.[0], doc.subject?.[1], doc.language?.[0]].filter(Boolean)
  };
}

function normalizeGoogleBook(volume) {
  const info = volume.volumeInfo || {};
  const title = info.title || "Untitled";

  return {
    title,
    creator: (info.authors || []).join(", ") || "Unknown author",
    description: info.description ? info.description.replace(/<[^>]*>/g, "").slice(0, 280) : "Google Books metadata result.",
    sourceName: "Google Books",
    category: (info.categories || ["Book"])[0],
    type: "Book metadata / Preview",
    access: info.previewLink ? "Preview available" : "Metadata only",
    url: info.previewLink || info.infoLink || "https://books.google.com",
    worldcatUrl: `https://www.worldcat.org/search?q=${encodeURIComponent(title + " " + (info.authors || []).join(" "))}`,
    related: [...(info.categories || []), info.publisher, info.publishedDate].filter(Boolean)
  };
}

function normalizeWikipedia(item) {
  return {
    title: item.title,
    creator: "Wikipedia",
    description: item.snippet ? item.snippet.replace(/<[^>]*>/g, "") : "Wikipedia search result.",
    sourceName: "Wikipedia",
    category: "Reference",
    type: "Encyclopedia article",
    access: "Free article",
    url: `https://en.wikipedia.org/?curid=${item.pageid}`,
    worldcatUrl: "",
    related: ["Reference", "Citations", "Encyclopedia"]
  };
}

function normalizeGutenberg(book) {
  return {
    title: book.title || "Untitled",
    creator: (book.authors || []).map((a) => a.name).join(", ") || "Unknown author",
    description: `Public-domain ebook. Downloads: ${book.download_count || 0}.`,
    sourceName: "Project Gutenberg / Gutendex",
    category: "Public Domain",
    type: "Ebook",
    access: "Free public-domain text",
    url: book.formats?.["text/html"] || book.formats?.["application/epub+zip"] || `https://www.gutenberg.org/ebooks/${book.id}`,
    worldcatUrl: `https://www.worldcat.org/search?q=${encodeURIComponent(book.title || "")}`,
    related: [...(book.subjects || []).slice(0, 3), ...(book.bookshelves || []).slice(0, 2)]
  };
}

async function trackEvent(type, payload = {}) {
  const analytics = await readJson(analyticsPath, []);
  analytics.push({
    id: crypto.randomUUID(),
    type,
    payload,
    createdAt: new Date().toISOString()
  });
  await writeJson(analyticsPath, analytics.slice(-1000));
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "LearnSphere V5 API",
    time: new Date().toISOString()
  });
});

app.get("/api/catalog", async (req, res) => {
  const catalog = await readJson(catalogPath, []);
  const q = req.query.q || "";
  const category = req.query.category || "";
  const type = req.query.type || "";

  let results = searchLocalCatalog(catalog, q);

  if (category) results = results.filter((item) => item.category === category);
  if (type) results = results.filter((item) => item.type === type);

  res.json({ count: results.length, items: results });
});

app.get("/api/suggest", async (req, res) => {
  const q = normalizeText(req.query.q || "");
  const catalog = await readJson(catalogPath, []);

  if (!q) {
    return res.json({ items: catalog.slice(0, 8).map((item) => item.title) });
  }

  const suggestions = new Set();

  catalog.forEach((item) => {
    const fields = [
      item.title,
      ...(item.authors || []),
      item.category,
      item.type,
      ...(item.tags || []),
      ...(item.related_topics || [])
    ];

    fields.forEach((field) => {
      if (normalizeText(field).includes(q)) suggestions.add(field);
    });
  });

  res.json({ items: [...suggestions].slice(0, 10) });
});

app.get("/api/search", async (req, res) => {
  const q = req.query.q || "";
  const sources = String(req.query.sources || "local,openlibrary,google,wikipedia,gutenberg")
    .split(",")
    .map((s) => s.trim().toLowerCase());

  if (!q) return res.status(400).json({ error: "Query parameter q is required." });

  await trackEvent("search", { q, sources });

  const results = [];
  const warnings = [];

  if (sources.includes("local")) {
    const catalog = await readJson(catalogPath, []);
    const local = searchLocalCatalog(catalog, q).map((item) => ({
      title: item.title,
      creator: item.authors.join(", "),
      description: item.description,
      sourceName: "Local Catalog",
      category: item.category,
      type: item.type,
      access: item.access_type,
      url: "/api/catalog",
      worldcatUrl: `https://www.worldcat.org/search?q=${encodeURIComponent(item.title + " " + item.authors.join(" "))}`,
      related: item.related_topics || item.tags || []
    }));
    results.push(...local);
  }

  if (sources.includes("openlibrary")) {
    try {
      const response = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=8`);
      const data = await response.json();
      results.push(...(data.docs || []).slice(0, 8).map(normalizeOpenLibrary));
    } catch {
      warnings.push("Open Library search failed.");
    }
  }

  if (sources.includes("google")) {
    try {
      const keyPart = GOOGLE_BOOKS_API_KEY ? `&key=${GOOGLE_BOOKS_API_KEY}` : "";
      const response = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=8${keyPart}`);
      const data = await response.json();
      results.push(...(data.items || []).slice(0, 8).map(normalizeGoogleBook));
    } catch {
      warnings.push("Google Books search failed.");
    }
  }

  if (sources.includes("wikipedia")) {
    try {
      const response = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&origin=*&srlimit=8`);
      const data = await response.json();
      results.push(...(data.query?.search || []).slice(0, 8).map(normalizeWikipedia));
    } catch {
      warnings.push("Wikipedia search failed.");
    }
  }

  if (sources.includes("gutenberg")) {
    try {
      const response = await fetch(`https://gutendex.com/books/?search=${encodeURIComponent(q)}`);
      const data = await response.json();
      results.push(...(data.results || []).slice(0, 8).map(normalizeGutenberg));
    } catch {
      warnings.push("Gutendex search failed.");
    }
  }

  res.json({ query: q, count: results.length, warnings, items: results });
});

app.get("/api/recommendations", async (req, res) => {
  const catalog = await readJson(catalogPath, []);

  res.json({
    trending: [...catalog].sort((a, b) => b.trending_score - a.trending_score).slice(0, 5),
    highlyRated: [...catalog].sort((a, b) => b.rating - a.rating).slice(0, 5),
    freeOrPublic: catalog.filter((item) =>
      normalizeText(item.access_type).includes("free") ||
      normalizeText(item.access_type).includes("public domain")
    ).slice(0, 5)
  });
});

app.post("/api/requests", async (req, res) => {
  const { title, note } = req.body;
  if (!title) return res.status(400).json({ error: "title is required" });

  const requests = await readJson(requestsPath, []);
  const newRequest = {
    id: crypto.randomUUID(),
    title,
    note: note || "",
    createdAt: new Date().toISOString()
  };

  requests.push(newRequest);
  await writeJson(requestsPath, requests);
  await trackEvent("request", { title, note });

  res.status(201).json(newRequest);
});

app.get("/api/requests", async (req, res) => {
  const requests = await readJson(requestsPath, []);
  res.json({ count: requests.length, items: requests });
});

app.post("/api/analytics", async (req, res) => {
  await trackEvent(req.body.type || "custom", req.body.payload || {});
  res.json({ ok: true });
});

app.get("/api/analytics/summary", async (req, res) => {
  const analytics = await readJson(analyticsPath, []);
  const searches = analytics.filter((event) => event.type === "search");

  const topQueries = {};
  searches.forEach((event) => {
    const q = event.payload?.q || "";
    topQueries[q] = (topQueries[q] || 0) + 1;
  });

  res.json({
    totalEvents: analytics.length,
    totalSearches: searches.length,
    topQueries: Object.entries(topQueries)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([query, count]) => ({ query, count }))
  });
});

app.get("/api/account/demo", (req, res) => {
  res.json({
    signedIn: false,
    message: "User accounts are a placeholder in V5. Add OAuth or email login later.",
    plannedFeatures: ["Bookmarks", "Reading lists", "Search history", "Saved roadmaps"]
  });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`LearnSphere V5 running at http://localhost:${PORT}`);
});

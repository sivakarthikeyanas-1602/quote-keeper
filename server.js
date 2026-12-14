
// Quote Keeper: a quote of the day and new quotes from an outside quote service, plus a list of saved
// quotes you can search, copy and remove. Start it with "npm run dev", then open http://localhost:3000

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { createStore } = require('./store');

const app = express();
const PORT = process.env.PORT || 3000;

// The outside quote service (DummyJSON: free, no sign-up).
const QUOTES_API_URL = process.env.QUOTES_API_URL || 'https://dummyjson.com/quotes/random';
const TIMEOUT_MS = 3000;

const BUILT_IN = require('./data/quotes.seed.json');
const favorites = createStore(path.join(__dirname, 'data', 'favorites.json'), []);
const daily = createStore(path.join(__dirname, 'data', 'today.json'), {});

app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Trim the ends and squeeze inner spaces.
function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// Create a common key for similar quote texts.
function textKey(text) {
  return cleanText(text).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/ +/g, ' ').trim();
}

// Today's date in India as YYYY-MM-DD.
function indiaDate(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

// A quote from the built-in list.
function builtInQuote(date) {
  const i = date ? Math.floor(Date.parse(date) / 86400000) % BUILT_IN.length : crypto.randomInt(BUILT_IN.length);
  return {
    text: BUILT_IN[i].text,
    author: BUILT_IN[i].author,
    source: 'built-in'
  };
}

// TODO 1: Fetch a quote from the outside service with timeout and fallback.
async function fetchQuote() {
  try {
    const res = await fetch(QUOTES_API_URL, {
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });

    if (!res.ok) {
      throw new Error(`Quote service answered ${res.status}`);
    }

    const data = await res.json();

    const text = cleanText(data.quote);
    const author = cleanText(data.author) || 'Unknown';

    if (!text || text.length > 500 || author.length > 100) {
      throw new Error('Invalid quote data received');
    }

    return {
      text,
      author,
      source: 'api'
    };

  } catch (error) {
    console.warn('Quote API unavailable:', error.message);
    return builtInQuote();
  }
}

// GET /api/quotes/random: a new quote every time.
app.get('/api/quotes/random', async (req, res) => {
  res.json(await fetchQuote());
});

// GET /api/quotes/today: the same quote for everyone, all day.

app.get('/api/quotes/today', async (req, res) => {
  const date = indiaDate();

  const saved = daily.all();

  if (saved.date === date && saved.text) {
    return res.json(saved);
  }

  let quote = await fetchQuote();

  if (quote.source === 'built-in') {
    quote = builtInQuote(date);
  }

  const todayQuote = {
    date,
    text: quote.text,
    author: quote.author,
    source: quote.source
  };

  daily.save(todayQuote);

  res.json(todayQuote);
});


// GET /api/favorites?q=words: saved quotes, newest first.
app.get('/api/favorites', (req, res) => {
  const q = cleanText(req.query.q).toLowerCase();

  const list = favorites.all()
    .filter((f) => !q || `${f.text} ${f.author}`.toLowerCase().includes(q))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));

  res.json(list);
});

// POST /api/favorites: save a quote.

app.post('/api/favorites', (req, res) => {
  const text = cleanText(req.body?.text);
  const author = cleanText(req.body?.author) || 'Unknown';

  if (!text || text.length > 500 || author.length > 100) {
    return res.status(400).json({
      error: 'Please provide a valid quote and author.'
    });
  }

  const list = favorites.all();
  const key = textKey(text);

  const existing = list.find(
    (item) => textKey(item.text) === key
  );

  if (existing) {
    return res.status(409).json({
      error: 'This quote is already saved.',
      favorite: existing
    });
  }

  const favorite = {
    id: crypto.randomUUID(),
    text,
    author,
    savedAt: new Date().toISOString()
  };

  list.unshift(favorite);
  favorites.save(list);

  res.status(201).json(favorite);
});



app.delete('/api/favorites/:id', (req, res) => {
  const list = favorites.all();

  const index = list.findIndex(
    (item) => item.id === req.params.id
  );

  if (index === -1) {
    return res.status(404).json({
      error: 'Favorite quote not found.'
    });
  }

  list.splice(index, 1);
  favorites.save(list);

  res.status(204).end();
});


// Handle unknown API routes.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'There is no API route at this address.' });
});

// Error handling.
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;

  if (status >= 500) console.error(err);

  res.status(status).json({
    error: status >= 500 ? 'Something went wrong on the server.' : err.message
  });
});

// Start the server.
app.listen(PORT, () => {
  console.log(`Quote Keeper is running at http://localhost:${PORT}`);
});

#!/usr/bin/env node
// ============================================================
// generate-compat.js — Builds the sign compatibility pages.
//
//   node scripts/generate-compat.js                 Build HTML, hub page, and sitemap
//                                                   from the content already in data/compat/
//   node scripts/generate-compat.js --generate      First write any missing pair content
//                                                   with Claude (needs ANTHROPIC_API_KEY)
//   node scripts/generate-compat.js --generate --only leo-pisces
//   node scripts/generate-compat.js --generate --limit 10
//
// Content lives in data/compat/<sign>-<sign>.json so you can read and edit it
// before the pages go live. Pages are written to compatibility/<sign>-<sign>.html.
// There are 78 pairs: 66 different-sign pairs plus 12 same-sign pairs.
// ============================================================

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data', 'compat');
const OUT_DIR = path.join(ROOT, 'compatibility');
const SITE = 'https://stellara-horoscope.com';
const MODEL = 'claude-sonnet-4-6';
const MIN_WORDS = 300;

const SIGNS = [
  { name: 'Aries',       symbol: '♈', element: 'Fire',  mode: 'Cardinal', ruler: 'Mars' },
  { name: 'Taurus',      symbol: '♉', element: 'Earth', mode: 'Fixed',    ruler: 'Venus' },
  { name: 'Gemini',      symbol: '♊', element: 'Air',   mode: 'Mutable',  ruler: 'Mercury' },
  { name: 'Cancer',      symbol: '♋', element: 'Water', mode: 'Cardinal', ruler: 'the Moon' },
  { name: 'Leo',         symbol: '♌', element: 'Fire',  mode: 'Fixed',    ruler: 'the Sun' },
  { name: 'Virgo',       symbol: '♍', element: 'Earth', mode: 'Mutable',  ruler: 'Mercury' },
  { name: 'Libra',       symbol: '♎', element: 'Air',   mode: 'Cardinal', ruler: 'Venus' },
  { name: 'Scorpio',     symbol: '♏', element: 'Water', mode: 'Fixed',    ruler: 'Mars and Pluto' },
  { name: 'Sagittarius', symbol: '♐', element: 'Fire',  mode: 'Mutable',  ruler: 'Jupiter' },
  { name: 'Capricorn',   symbol: '♑', element: 'Earth', mode: 'Cardinal', ruler: 'Saturn' },
  { name: 'Aquarius',    symbol: '♒', element: 'Air',   mode: 'Fixed',    ruler: 'Saturn and Uranus' },
  { name: 'Pisces',      symbol: '♓', element: 'Water', mode: 'Mutable',  ruler: 'Jupiter and Neptune' },
];

const slugOf = (s) => s.name.toLowerCase();
const pairSlug = (a, b) => `${slugOf(a)}-${slugOf(b)}`;

const PAIRS = [];
for (let i = 0; i < SIGNS.length; i++) {
  for (let j = i; j < SIGNS.length; j++) PAIRS.push([SIGNS[i], SIGNS[j]]);
}

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const wordCount = (c) =>
  [c.summary, ...c.sections.map(s => s.body), ...c.tips].join(' ').split(/\s+/).filter(Boolean).length;

// ------------------------------------------------------------
// Content validation
// ------------------------------------------------------------
function validate(c) {
  if (!c || typeof c.summary !== 'string' || !c.summary.trim()) throw new Error('missing summary');
  if (!Array.isArray(c.sections) || c.sections.length !== 5) throw new Error('need exactly 5 sections');
  for (const s of c.sections) {
    if (!s || typeof s.heading !== 'string' || typeof s.body !== 'string' || !s.heading.trim() || !s.body.trim()) {
      throw new Error('bad section');
    }
  }
  if (!Array.isArray(c.tips) || c.tips.length < 3 || c.tips.some(t => typeof t !== 'string' || !t.trim())) {
    throw new Error('need at least 3 tips');
  }
  const words = wordCount(c);
  if (words < MIN_WORDS) throw new Error(`too short (${words} words, minimum ${MIN_WORDS})`);
  if (/—/.test(JSON.stringify(c))) throw new Error('contains an em dash');
}

// ------------------------------------------------------------
// Claude content generation
// ------------------------------------------------------------
function buildPrompt(a, b) {
  const same = a.name === b.name;
  const who = same ? `two ${a.name} people` : `a ${a.name} and a ${b.name}`;
  const facts = same
    ? `${a.name}: ${a.element} sign, ${a.mode}, ruled by ${a.ruler}.`
    : `${a.name}: ${a.element} sign, ${a.mode}, ruled by ${a.ruler}.\n${b.name}: ${b.element} sign, ${b.mode}, ruled by ${b.ruler}.`;

  return `Write a sun sign compatibility reading for ${who}.

Facts to build on:
${facts}

Return ONLY a JSON object, no other text, in this exact shape:
{
  "summary": "2 sentences. What this pairing is like at its core. Specific to this pair.",
  "sections": [
    { "heading": "Attraction", "body": "..." },
    { "heading": "Where it flows", "body": "..." },
    { "heading": "Where it clashes", "body": "..." },
    { "heading": "Communication", "body": "..." },
    { "heading": "Long term", "body": "..." }
  ],
  "tips": ["...", "...", "..."]
}

Rules:
- Each section body is 60 to 90 words. Tips are one sentence each, concrete, and usable this week.
- Use the element, modality, and ruling planets to explain WHY things happen, in plain words. Do not just list traits.
- Cover romance, but also mention friendship or working together at least once.
- Name realistic everyday situations (money, plans, texting, chores, arguments). No vague cosmic filler.
- This must read differently from any other pairing. Do not reuse stock phrases like "opposites attract" or "a match made in heaven".
- Be honest about difficulty. Never promise the relationship will or will not work.
- Warm, plain, direct tone. No em dashes. No lists inside the body text.`;
}

async function generateOne(a, b) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1500,
      messages: [{ role: 'user', content: buildPrompt(a, b) }],
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Claude API ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = (data.content || []).map(p => p.text || '').join('').trim();
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const content = JSON.parse(json);
  validate(content);
  return content;
}

async function generateMissing({ only, limit }) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let made = 0, failed = 0;
  for (const [a, b] of PAIRS) {
    const slug = pairSlug(a, b);
    if (only && slug !== only) continue;
    const file = path.join(DATA_DIR, `${slug}.json`);
    if (fs.existsSync(file)) continue;
    if (limit && made >= limit) break;
    try {
      const content = await generateOne(a, b);
      fs.writeFileSync(file, JSON.stringify(content, null, 2) + '\n');
      made++;
      console.log(`wrote ${slug} (${wordCount(content)} words)`);
    } catch (e) {
      failed++;
      console.error(`FAILED ${slug}: ${e.message}`);
    }
  }
  console.log(`generated ${made}, failed ${failed}`);
}

// ------------------------------------------------------------
// HTML
// ------------------------------------------------------------
function pairTitle(a, b) {
  return a.name === b.name ? `${a.name} and ${b.name}` : `${a.name} and ${b.name}`;
}

function pageHtml(a, b, c, available) {
  const slug = pairSlug(a, b);
  const url = `${SITE}/compatibility/${slug}`;
  const name = pairTitle(a, b);
  const title = `${name} Compatibility: Love, Friendship & Work | Stellara`;
  const desc = c.summary.length > 155 ? c.summary.slice(0, 152).replace(/\s+\S*$/, '') + '...' : c.summary;

  const badges = [...new Set([a.element, a.mode, b.element, b.mode])]
    .map(x => `<span class="seo-badge">${esc(x)}</span>`).join('\n        ');

  const sections = c.sections.map(s => `
    <section class="seo-about-section">
      <h2 class="seo-section-title">${esc(s.heading)}</h2>
      <p class="seo-about-text">${esc(s.body)}</p>
    </section>`).join('\n');

  const tips = c.tips.map(t => `        <li>${esc(t)}</li>`).join('\n');

  const others = (sign) => PAIRS
    .filter(([x, y]) => (x.name === sign.name || y.name === sign.name))
    .map(([x, y]) => ({ x, y, slug: pairSlug(x, y) }))
    .filter(p => p.slug !== slug && available.has(p.slug))
    .map(p => {
      const other = p.x.name === sign.name ? p.y : p.x;
      return `<a href="/compatibility/${p.slug}">${esc(sign.name)} + ${esc(other.name)}</a>`;
    });

  const linkBlocks = [a, ...(a.name === b.name ? [] : [b])].map(sign => {
    const links = others(sign);
    if (!links.length) return '';
    return `
      <div class="seo-sign-nav-label" style="margin-top:18px;">More ${esc(sign.name)} pairings</div>
      <div class="seo-sign-nav-links">
        ${links.join('\n        ')}
      </div>`;
  }).join('');

  const signLinks = a.name === b.name
    ? `<a href="/daily-horoscope/${slugOf(a)}">${esc(a.name)} daily horoscope</a>`
    : `<a href="/daily-horoscope/${slugOf(a)}">${esc(a.name)} daily horoscope</a> · <a href="/daily-horoscope/${slugOf(b)}">${esc(b.name)} daily horoscope</a>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}" />
  <link rel="canonical" href="${url}" />

  <meta property="og:type" content="article" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${url}" />
  <meta property="og:site_name" content="Stellara" />
  <meta property="og:image" content="${SITE}/og-image.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />

  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(name)} Compatibility | Stellara" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${SITE}/og-image.png" />

  <link href="https://fonts.googleapis.com/css2?family=Barlow:ital,wght@0,300;0,400;0,500;0,600;0,700;0,800;1,400&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/style.css?v=41" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />

  <script type="application/ld+json">
  ${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: `${name} Compatibility`,
    description: desc,
    url,
    publisher: { '@type': 'Organization', name: 'Stellara', url: SITE },
  })}
  </script>
</head>
<body>
  <div class="starfield"></div>

  <div class="seo-wrap">

    <nav class="seo-nav">
      <a href="/" class="seo-nav-brand">✦ stellara</a>
      <a href="/trial" class="seo-nav-cta">Start Free Trial</a>
    </nav>

    <header class="seo-sign-hero">
      <div class="seo-sign-symbol">${a.symbol}&#xFE0E; ${b.symbol}&#xFE0E;</div>
      <h1>${esc(name)} Compatibility</h1>
      <p class="seo-sign-dates">${esc(c.summary)}</p>
      <div class="seo-sign-badges">
        ${badges}
      </div>
    </header>
${sections}

    <section class="seo-about-section">
      <h2 class="seo-section-title">Three things to try</h2>
      <ul class="seo-traits">
${tips}
      </ul>
    </section>

    <div class="seo-divider"></div>

    <section class="seo-cta-section">
      <h2>Sun signs are only the start</h2>
      <p>How two people fit together also depends on their moon and rising signs, and on where their planets fall. Find your own Big Three for free, or try Stellara's daily reading written for your exact chart.</p>
      <a href="/big-three" class="seo-cta-btn">Find My Big Three</a>
      <div class="seo-cta-note">Free. No account needed.</div>
    </section>

    <div class="seo-divider"></div>

    <nav class="seo-sign-nav" aria-label="Related pages">
      <div class="seo-sign-nav-label">Daily readings</div>
      <p class="seo-about-text" style="text-align:center;">${signLinks}</p>${linkBlocks}
      <p class="seo-about-text" style="text-align:center;margin-top:18px;"><a href="/compatibility">All compatibility pairings</a></p>
    </nav>

    <footer class="seo-footer">
      <a href="/">← Back to Stellara</a>
    </footer>

  </div>
</body>
</html>
`;
}

function hubHtml(available) {
  const rows = SIGNS.map(a => {
    const links = PAIRS
      .filter(([x, y]) => x.name === a.name || y.name === a.name)
      .filter(([x, y]) => available.has(pairSlug(x, y)))
      .map(([x, y]) => {
        const other = x.name === a.name ? y : x;
        return `<a href="/compatibility/${pairSlug(x, y)}">${esc(other.name)}</a>`;
      });
    if (!links.length) return '';
    return `
      <section class="seo-about-section">
        <h2 class="seo-section-title">${a.symbol}&#xFE0E; ${esc(a.name)} compatibility</h2>
        <div class="seo-sign-nav-links" style="justify-content:flex-start;">
          ${links.join('\n          ')}
        </div>
      </section>`;
  }).join('\n');

  const title = 'Zodiac Sign Compatibility: Every Pairing | Stellara';
  const desc = 'Read how any two zodiac signs get along in love, friendship, and work. Pick a pairing to see where it flows, where it clashes, and what to try.';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}" />
  <link rel="canonical" href="${SITE}/compatibility" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${SITE}/compatibility" />
  <meta property="og:site_name" content="Stellara" />
  <meta property="og:image" content="${SITE}/og-image.png" />
  <link href="https://fonts.googleapis.com/css2?family=Barlow:ital,wght@0,300;0,400;0,500;0,600;0,700;0,800;1,400&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/style.css?v=41" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
</head>
<body>
  <div class="starfield"></div>
  <div class="seo-wrap">
    <nav class="seo-nav">
      <a href="/" class="seo-nav-brand">✦ stellara</a>
      <a href="/trial" class="seo-nav-cta">Start Free Trial</a>
    </nav>
    <header class="seo-sign-hero">
      <div class="seo-sign-symbol" style="font-size:40px;">✦</div>
      <h1 style="font-size:32px;">Zodiac Sign Compatibility</h1>
      <p class="seo-sign-dates" style="font-size:15px;letter-spacing:0.04em;">Pick a pairing</p>
    </header>
${rows}
    <div class="seo-divider"></div>
    <section class="seo-cta-section">
      <h2>Find your whole chart, not just your sun</h2>
      <p>Your sun, moon, and rising signs together say more than any single sign. It takes a minute and it is free.</p>
      <a href="/big-three" class="seo-cta-btn">Find My Big Three</a>
    </section>
    <footer class="seo-footer">
      <a href="/">← Back to Stellara</a>
    </footer>
  </div>
</body>
</html>
`;
}

// ------------------------------------------------------------
// Sitemap: replaces the block between the compat markers
// ------------------------------------------------------------
function updateSitemap(slugs) {
  const file = path.join(ROOT, 'sitemap.xml');
  let xml = fs.readFileSync(file, 'utf8');
  const urls = ['/compatibility', ...slugs.map(s => `/compatibility/${s}`)]
    .map(p => `  <url>\n    <loc>${SITE}${p}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>0.6</priority>\n  </url>`)
    .join('\n');
  const block = `  <!-- compat:start -->\n${urls}\n  <!-- compat:end -->\n`;
  const re = /[ \t]*<!-- compat:start -->[\s\S]*?<!-- compat:end -->\n?/;
  xml = re.test(xml) ? xml.replace(re, block) : xml.replace('</urlset>', block + '</urlset>');
  fs.writeFileSync(file, xml);
}

function build() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const contents = new Map();
  for (const [a, b] of PAIRS) {
    const slug = pairSlug(a, b);
    const file = path.join(DATA_DIR, `${slug}.json`);
    if (!fs.existsSync(file)) continue;
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    try { validate(c); } catch (e) { console.error(`SKIPPED ${slug}: ${e.message}`); continue; }
    contents.set(slug, c);
  }
  const available = new Set(contents.keys());
  for (const [a, b] of PAIRS) {
    const slug = pairSlug(a, b);
    if (!available.has(slug)) continue;
    fs.writeFileSync(path.join(OUT_DIR, `${slug}.html`), pageHtml(a, b, contents.get(slug), available));
  }
  fs.writeFileSync(path.join(ROOT, 'compatibility.html'), hubHtml(available));
  updateSitemap([...available]);
  console.log(`built ${available.size} of ${PAIRS.length} pair pages, the hub page, and the sitemap`);
}

(async function main() {
  const args = process.argv.slice(2);
  const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  if (args.includes('--generate')) {
    await generateMissing({ only: arg('--only'), limit: arg('--limit') ? parseInt(arg('--limit'), 10) : null });
  }
  build();
})().catch(e => { console.error(e.message); process.exit(1); });

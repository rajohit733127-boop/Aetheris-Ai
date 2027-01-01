import dns from 'dns/promises';
import net from 'net';

export interface PluginExecutionResult {
  pluginId: string;
  pluginName: string;
  ok: boolean;
  summary: string;
  sourceUrl?: string;
}

export interface CustomPluginRequest {
  id: string;
  name: string;
  endpointUrl: string;
  method?: 'GET' | 'POST';
  triggerKeyword?: string;
  authHeaderName?: string;
  authHeaderValue?: string;
  enabled?: boolean;
}

function isPrivateOrLocalIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(lower)) {
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrLocalIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

/** Strict SSRF guard: allows only public HTTPS URLs (blocks localhost, metadata, and private IP ranges). */
export async function validateSafeExternalUrl(rawUrl: string): Promise<{ ok: boolean; url?: URL; error?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only secure HTTPS URLs are allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return { ok: false, error: 'Local or internal addresses are blocked.' };
  }
  if (net.isIP(host) && isPrivateOrLocalIp(host)) {
    return { ok: false, error: 'Private IP addresses are blocked.' };
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((r) => isPrivateOrLocalIp(r.address))) {
      return { ok: false, error: 'URL resolves to a restricted network address.' };
    }
  } catch {
    return { ok: false, error: 'Could not resolve hostname.' };
  }
  return { ok: true, url: parsed };
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 5500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: 'manual' });
  } finally {
    clearTimeout(timer);
  }
}

/** Safe deterministic arithmetic evaluator (no eval / new Function). */
function evaluateSafeMath(expr: string): number | null {
  const cleaned = expr.replace(/[×x]/gi, '*').replace(/÷/g, '/').replace(/,/g, '').replace(/\s+/g, '');
  if (!/^[0-9+\-*/().%^]{2,120}$/.test(cleaned)) return null;
  let pos = 0;

  const parseExpression = (): number => {
    let val = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parsePower();
    while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/' || cleaned[pos] === '%')) {
      const op = cleaned[pos++];
      const rhs = parsePower();
      if (op === '*') val *= rhs;
      else if (op === '/') val = rhs === 0 ? NaN : val / rhs;
      else val = rhs === 0 ? NaN : val % rhs;
    }
    return val;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (pos < cleaned.length && cleaned[pos] === '^') {
      pos++;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (cleaned[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (cleaned[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    if (cleaned[pos] === '(') {
      pos++;
      const inner = parseExpression();
      if (cleaned[pos] !== ')') return NaN;
      pos++;
      return inner;
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) pos++;
    if (start === pos) return NaN;
    return Number(cleaned.slice(start, pos));
  };

  const result = parseExpression();
  if (pos !== cleaned.length || !Number.isFinite(result)) return null;
  return result;
}

const WEATHER_CODE_LABELS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Foggy',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Dense drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  71: 'Slight snow',
  73: 'Moderate snow',
  75: 'Heavy snow',
  80: 'Rain showers',
  81: 'Moderate rain showers',
  82: 'Heavy rain showers',
  95: 'Thunderstorm',
};

export async function runWeatherPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const match =
    promptText.match(/\b(?:weather|temperature|forecast|rain|climate|temp)\s+(?:in|at|for|of)\s+([a-zA-Z\s.-]{2,40}?)(?:\s+(?:right now|today|tomorrow|now|currently|please)\b|[?!.,]|$)/i) ||
    promptText.match(/\b([a-zA-Z]{2,30})\s+(?:weather|temperature|forecast)\b/i);
  const city = match?.[1]?.trim();
  if (!city) return null;

  try {
    const geoRes = await fetchWithTimeout(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`,
    );
    if (!geoRes.ok) return null;
    const geoData = (await geoRes.json()) as {
      results?: Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>;
    };
    const place = geoData.results?.[0];
    if (!place) return null;

    const wRes = await fetchWithTimeout(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=2`,
    );
    if (!wRes.ok) return null;
    const wData = (await wRes.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: { temperature_2m_max?: number[]; temperature_2m_min?: number[] };
    };
    const c = wData.current;
    if (!c || typeof c.temperature_2m !== 'number') return null;

    const cond = WEATHER_CODE_LABELS[c.weather_code ?? -1] || 'Variable conditions';
    const locLabel = [place.name, place.admin1, place.country].filter(Boolean).join(', ');
    const high = wData.daily?.temperature_2m_max?.[0];
    const low = wData.daily?.temperature_2m_min?.[0];
    return {
      pluginId: 'weather',
      pluginName: 'Live Weather',
      ok: true,
      summary: `Live weather for ${locLabel}: ${c.temperature_2m}°C (feels like ${c.apparent_temperature ?? c.temperature_2m}°C), ${cond}, Humidity ${c.relative_humidity_2m ?? '—'}%, Wind ${c.wind_speed_10m ?? '—'} km/h.${typeof high === 'number' && typeof low === 'number' ? ` Today range: ${low}°C – ${high}°C.` : ''}`,
      sourceUrl: 'https://open-meteo.com/',
    };
  } catch {
    return null;
  }
}

export async function runWikipediaPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const explicit = /\bwikipedia\b|\bwiki\b/i.test(promptText);
  const topicMatch =
    promptText.match(/\b(?:wikipedia|wiki)\s+(?:about|on|for|of)?\s*(.+)/i) ||
    promptText.match(/\b(?:tell me about|who is|what is|explain)\s+([a-zA-Z0-9\s.'-]{3,55}?)(?:\s+from wikipedia|[?!.,]|$)/i);
  const rawTopic = topicMatch?.[1]?.replace(/\bfrom wikipedia\b/gi, '').trim();
  if (!rawTopic || (!explicit && rawTopic.split(/\s+/).length > 5)) return null;

  try {
    const searchRes = await fetchWithTimeout(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(rawTopic)}&format=json&srlimit=1`,
      { headers: { 'User-Agent': 'AetherisAI/1.0' } },
    );
    if (!searchRes.ok) return null;
    const searchJson = (await searchRes.json()) as {
      query?: { search?: Array<{ title: string }> };
    };
    const title = searchJson.query?.search?.[0]?.title;
    if (!title) return null;

    const sumRes = await fetchWithTimeout(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      { headers: { 'User-Agent': 'AetherisAI/1.0' } },
    );
    if (!sumRes.ok) return null;
    const sumJson = (await sumRes.json()) as {
      title?: string;
      extract?: string;
      content_urls?: { desktop?: { page?: string } };
    };
    if (!sumJson.extract) return null;
    return {
      pluginId: 'wikipedia',
      pluginName: 'Wikipedia Encyclopedia',
      ok: true,
      summary: `Wikipedia (${sumJson.title || title}): ${sumJson.extract.slice(0, 650)}`,
      sourceUrl: sumJson.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
    };
  } catch {
    return null;
  }
}

export async function runDictionaryPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const match = promptText.match(/\b(?:define|meaning of|definition of|synonym(?:s)? of|dictionary)\s+["']?([a-zA-Z-]{2,32})["']?/i);
  const word = match?.[1]?.trim().toLowerCase();
  if (!word) return null;

  try {
    const res = await fetchWithTimeout(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{
      word?: string;
      phonetic?: string;
      meanings?: Array<{
        partOfSpeech?: string;
        definitions?: Array<{ definition?: string; example?: string }>;
        synonyms?: string[];
      }>;
    }>;
    const entry = data?.[0];
    const meaning = entry?.meanings?.[0];
    const def = meaning?.definitions?.[0];
    if (!meaning || !def?.definition) return null;
    const extra = [
      entry.phonetic ? `(${entry.phonetic})` : '',
      meaning.partOfSpeech ? `[${meaning.partOfSpeech}]` : '',
      def.definition,
      def.example ? `Example: "${def.example}"` : '',
      meaning.synonyms?.length ? `Synonyms: ${meaning.synonyms.slice(0, 4).join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      pluginId: 'dictionary',
      pluginName: 'Dictionary & Meanings',
      ok: true,
      summary: `Dictionary "${entry.word || word}": ${extra}`,
      sourceUrl: `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`,
    };
  } catch {
    return null;
  }
}

export async function runCurrencyPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const match = promptText.match(
    /\b(?:convert\s+)?(\d+(?:[.,]\d+)?)\s*([a-zA-Z]{3})\s+(?:to|in|into)\s+([a-zA-Z]{3})\b/i,
  );
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ''));
  const from = match[2].toUpperCase();
  const to = match[3].toUpperCase();
  if (!Number.isFinite(amount) || from === to || !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
    return null;
  }
  const commonCurrencies = new Set(['INR', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD', 'AED', 'CHF', 'CNY', 'BDT', 'NPR', 'PKR']);
  if (!commonCurrencies.has(from) && !commonCurrencies.has(to)) return null;

  try {
    const res = await fetchWithTimeout(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_utc?: string };
    const rate = data.rates?.[to];
    if (data.result !== 'success' || typeof rate !== 'number') return null;
    const converted = amount * rate;
    return {
      pluginId: 'currency',
      pluginName: 'Live Currency Rates',
      ok: true,
      summary: `Live FX conversion: ${amount} ${from} = ${converted.toFixed(2)} ${to} (1 ${from} = ${rate.toFixed(4)} ${to}; updated ${data.time_last_update_utc || 'today'}).`,
      sourceUrl: 'https://www.exchangerate-api.com/',
    };
  } catch {
    return null;
  }
}

export async function runUrlReaderPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const urlMatch = promptText.match(/https:\/\/[^\s<>"{}|\\^`[\]]{4,260}/i);
  if (!urlMatch) return null;
  const rawUrl = urlMatch[0].replace(/[),.;]+$/, '');
  const check = await validateSafeExternalUrl(rawUrl);
  if (!check.ok || !check.url) return null;

  try {
    const res = await fetchWithTimeout(check.url.toString(), {
      headers: { 'User-Agent': 'AetherisAI-Reader/1.0', Accept: 'text/html,text/plain,application/json' },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/') && !ct.includes('json') && !ct.includes('xml')) return null;
    const text = (await res.text()).slice(0, 60_000);
    const stripped = text
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1100);
    if (!stripped) return null;
    return {
      pluginId: 'url-reader',
      pluginName: 'Web Link Reader',
      ok: true,
      summary: `Fetched content from ${check.url.hostname}: ${stripped}`,
      sourceUrl: check.url.toString(),
    };
  } catch {
    return null;
  }
}

export function runCalculatorPlugin(promptText: string): PluginExecutionResult | null {
  const match =
    promptText.match(/\b(?:calculate|compute|solve|eval|what is)\s+([0-9+\-*/().%^×x÷,\s]{3,120})/i) ||
    promptText.match(/^\s*([0-9(][0-9+\-*/().%^×÷,\s]{2,100}[0-9)])\s*\??\s*$/);
  const expr = match?.[1]?.trim();
  if (!expr || !/[+\-*/^×÷%]/.test(expr)) return null;
  const value = evaluateSafeMath(expr);
  if (value === null) return null;
  return {
    pluginId: 'calculator',
    pluginName: 'Precision Calculator',
    ok: true,
    summary: `Exact calculation: ${expr} = ${Number.isInteger(value) ? value : Number(value.toFixed(8))}`,
  };
}

export async function runCustomWebhookPlugin(
  plugin: CustomPluginRequest,
  promptText: string,
): Promise<PluginExecutionResult> {
  const check = await validateSafeExternalUrl(plugin.endpointUrl);
  if (!check.ok || !check.url) {
    return {
      pluginId: plugin.id,
      pluginName: plugin.name,
      ok: false,
      summary: check.error || 'Blocked unsafe endpoint URL.',
    };
  }

  const headers: Record<string, string> = {
    'User-Agent': 'AetherisAI-Plugin/1.0',
    Accept: 'application/json, text/plain;q=0.9',
  };
  if (plugin.authHeaderName && plugin.authHeaderValue && /^[a-zA-Z0-9-]{2,64}$/.test(plugin.authHeaderName.trim())) {
    const blockedHeader = new Set(['host', 'cookie', 'content-length', 'transfer-encoding']);
    if (!blockedHeader.has(plugin.authHeaderName.trim().toLowerCase())) {
      headers[plugin.authHeaderName.trim()] = plugin.authHeaderValue.trim().slice(0, 500);
    }
  }

  try {
    const method = plugin.method === 'GET' ? 'GET' : 'POST';
    let target = check.url.toString();
    const init: RequestInit = { method, headers };
    if (method === 'GET') {
      const u = new URL(target);
      u.searchParams.set('query', promptText.slice(0, 300));
      target = u.toString();
    } else {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify({ query: promptText.slice(0, 1200), source: 'aetheris-ai' });
    }
    const res = await fetchWithTimeout(target, init, 6000);
    const bodyText = (await res.text()).slice(0, 1400).trim();
    if (!res.ok) {
      return {
        pluginId: plugin.id,
        pluginName: plugin.name,
        ok: false,
        summary: `Returned HTTP ${res.status}.`,
        sourceUrl: check.url.toString(),
      };
    }
    return {
      pluginId: plugin.id,
      pluginName: plugin.name,
      ok: true,
      summary: bodyText ? `${plugin.name} response: ${bodyText}` : `${plugin.name} connected (HTTP ${res.status}).`,
      sourceUrl: check.url.toString(),
    };
  } catch {
    return {
      pluginId: plugin.id,
      pluginName: plugin.name,
      ok: false,
      summary: `Could not reach ${check.url.hostname} within timeout.`,
      sourceUrl: check.url.toString(),
    };
  }
}

export async function runGitHubPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  if (!/\b(github|repo(?:sitory|sitories)?|open[- ]source)\b/i.test(promptText)) return null;
  const query = promptText
    .replace(/\b(search|find|show|top|best|popular|github|repos?|repositories|on|for|about|please)\b/gi, ' ')
    .replace(/[?!.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!query) return null;

  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=4`,
      { headers: { 'User-Agent': 'AetherisAI/1.0', Accept: 'application/vnd.github+json' } },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{ full_name?: string; description?: string; stargazers_count?: number; language?: string; html_url?: string }>;
    };
    const items = data.items || [];
    if (items.length === 0) return null;
    const lines = items.map(
      (r) =>
        `${r.full_name} (★ ${Number(r.stargazers_count || 0).toLocaleString()}, ${r.language || 'multi'}): ${(r.description || 'No description').slice(0, 120)}`,
    );
    return {
      pluginId: 'github',
      pluginName: 'GitHub Explorer',
      ok: true,
      summary: `Top GitHub repos for "${query}": ${lines.join(' | ')}`,
      sourceUrl: items[0].html_url || 'https://github.com/',
    };
  } catch {
    return null;
  }
}

export async function runHackerNewsPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  if (!/\b(hacker\s*news|hn\b)\b/i.test(promptText)) return null;
  const query = promptText
    .replace(/\b(hacker\s*news|hn|stories|story|news|about|latest|top|search|find|on|please)\b/gi, ' ')
    .replace(/[?!.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  try {
    const url = query
      ? `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=4&tags=story`
      : `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=4`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      hits?: Array<{ title?: string; url?: string; points?: number; num_comments?: number; objectID?: string }>;
    };
    const hits = (data.hits || []).filter((h) => h.title);
    if (hits.length === 0) return null;
    const lines = hits.map(
      (h) => `${h.title} (${h.points ?? 0} pts, ${h.num_comments ?? 0} comments)`,
    );
    return {
      pluginId: 'hackernews',
      pluginName: 'Hacker News',
      ok: true,
      summary: `Live Hacker News stories${query ? ` for "${query}"` : ''}: ${lines.join(' | ')}`,
      sourceUrl: hits[0].url || `https://news.ycombinator.com/item?id=${hits[0].objectID || ''}`,
    };
  } catch {
    return null;
  }
}

export async function runWorldTimePlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const match = promptText.match(
    /\b(?:current\s+)?time\s+(?:is\s+it\s+)?(?:in|at|for)\s+([a-zA-Z\s.-]{2,40}?)(?:\s+(?:right now|now|currently|today|please)\b|[?!.,]|$)/i,
  );
  const city = match?.[1]?.trim();
  if (!city) return null;

  try {
    const geoRes = await fetchWithTimeout(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`,
    );
    if (!geoRes.ok) return null;
    const geoData = (await geoRes.json()) as {
      results?: Array<{ name: string; country?: string; timezone?: string }>;
    };
    const place = geoData.results?.[0];
    if (!place?.timezone) return null;
    const formatted = new Intl.DateTimeFormat('en-IN', {
      timeZone: place.timezone,
      dateStyle: 'full',
      timeStyle: 'medium',
    }).format(new Date());
    return {
      pluginId: 'worldtime',
      pluginName: 'World Clock',
      ok: true,
      summary: `Live local time in ${place.name}${place.country ? `, ${place.country}` : ''} (${place.timezone}): ${formatted}`,
    };
  } catch {
    return null;
  }
}

export async function runBooksPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  if (!/\b(books?|novels?|open\s*library|author(?:s)?)\b/i.test(promptText)) return null;
  const query = promptText
    .replace(/\b(find|search|recommend|suggest|best|some|books?|novels?|on|about|by|open\s*library|please)\b/gi, ' ')
    .replace(/[?!.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!query || query.length < 2) return null;

  try {
    const res = await fetchWithTimeout(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=4&fields=title,author_name,first_publish_year,key`,
      { headers: { 'User-Agent': 'AetherisAI/1.0' } },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      docs?: Array<{ title?: string; author_name?: string[]; first_publish_year?: number; key?: string }>;
    };
    const docs = (data.docs || []).filter((d) => d.title);
    if (docs.length === 0) return null;
    const lines = docs.map(
      (d) => `"${d.title}" by ${d.author_name?.[0] || 'Unknown'}${d.first_publish_year ? ` (${d.first_publish_year})` : ''}`,
    );
    return {
      pluginId: 'books',
      pluginName: 'Open Library Books',
      ok: true,
      summary: `Open Library books for "${query}": ${lines.join(' | ')}`,
      sourceUrl: docs[0].key ? `https://openlibrary.org${docs[0].key}` : 'https://openlibrary.org/',
    };
  } catch {
    return null;
  }
}

export async function runCountriesPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const match = promptText.match(
    /\bcountry\s+(?:facts?|info|details?|profile)\s+(?:about|for|of)\s+([a-zA-Z\s]{2,40}?)(?:[?!.,]|$)/i,
  );
  const name = match?.[1]?.trim();
  if (!name) return null;

  try {
    const res = await fetchWithTimeout(
      'https://countriesnow.space/api/v0.1/countries/info?returns=currency,capital,iso2,dialCode',
    );
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      error?: boolean;
      data?: Array<{
        name?: string;
        currency?: string;
        capital?: string;
        dialCode?: string;
        iso2?: string;
      }>;
    };
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const target = name.toLowerCase();
    const matchRow =
      rows.find((r) => r.name?.toLowerCase() === target) ||
      rows.find((r) => r.iso2?.toLowerCase() === target) ||
      rows.find((r) => r.name?.toLowerCase().includes(target));
    if (!matchRow?.name) return null;

    let officialName = matchRow.name;
    let nativeName = '';
    let region = '';
    let borders: string[] = [];
    if (matchRow.iso2) {
      try {
        const infoRes = await fetchWithTimeout(
          `https://date.nager.at/api/v3/CountryInfo/${encodeURIComponent(matchRow.iso2)}`,
        );
        if (infoRes.ok) {
          const info = (await infoRes.json()) as {
            officialName?: string;
            nativeName?: string;
            region?: string;
            borders?: Array<{ commonName?: string }>;
          };
          if (info.officialName) officialName = info.officialName;
          if (info.nativeName) nativeName = info.nativeName;
          if (info.region) region = info.region;
          if (Array.isArray(info.borders)) {
            borders = info.borders
              .map((b) => b.commonName || '')
              .filter(Boolean)
              .slice(0, 6);
          }
        }
      } catch {
        // Optional enrichment failed — base country data is still returned
      }
    }

    const parts = [
      `${matchRow.name}${officialName && officialName !== matchRow.name ? ` (${officialName})` : ''}${nativeName ? ` [${nativeName}]` : ''}:`,
      matchRow.capital ? `Capital ${matchRow.capital}` : '',
      region ? `Region ${region}` : '',
      matchRow.currency ? `Currency ${matchRow.currency}` : '',
      matchRow.dialCode ? `Dial Code ${matchRow.dialCode}` : '',
      matchRow.iso2 ? `ISO ${matchRow.iso2}` : '',
      borders.length > 0 ? `Borders: ${borders.join(', ')}` : '',
    ].filter(Boolean);

    return {
      pluginId: 'countries',
      pluginName: 'Country Atlas',
      ok: true,
      summary: `${parts.join(', ').replace(':,', ':')}.`,
      sourceUrl: matchRow.iso2
        ? `https://en.wikipedia.org/wiki/${encodeURIComponent(matchRow.name.replace(/\s+/g, '_'))}`
        : 'https://countriesnow.space/',
    };
  } catch {
    return null;
  }
}

export async function runHolidaysPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  if (!/\bholidays?\b/i.test(promptText)) return null;
  const yearMatch = promptText.match(/\b(202[4-9]|203\d)\b/);
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  const codeMap: Record<string, string> = {
    us: 'US',
    usa: 'US',
    'united states': 'US',
    uk: 'GB',
    gb: 'GB',
    britain: 'GB',
    japan: 'JP',
    jp: 'JP',
    canada: 'CA',
    ca: 'CA',
    australia: 'AU',
    au: 'AU',
    germany: 'DE',
    de: 'DE',
    france: 'FR',
    fr: 'FR',
    singapore: 'SG',
    sg: 'SG',
    brazil: 'BR',
    br: 'BR',
  };
  const lower = promptText.toLowerCase();
  let countryCode = '';
  for (const [k, v] of Object.entries(codeMap)) {
    if (new RegExp(`\\b${k}\\b`, 'i').test(lower)) {
      countryCode = v;
      break;
    }
  }
  if (!countryCode) return null;

  try {
    const res = await fetchWithTimeout(
      `https://date.nager.at/api/v3/PublicHolidays/${year}/${countryCode}`,
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ date?: string; name?: string }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const sample = rows.slice(0, 10).map((h) => `${h.date}: ${h.name}`).join(' | ');
    return {
      pluginId: 'holidays',
      pluginName: 'Public Holidays',
      ok: true,
      summary: `Public holidays in ${countryCode} (${year}, ${rows.length} total): ${sample}`,
      sourceUrl: `https://date.nager.at/PublicHoliday/Country/${countryCode}`,
    };
  } catch {
    return null;
  }
}

export async function runPackagesPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const npmMatch = promptText.match(/\bnpm\s+(?:package\s+)?([@a-z0-9][a-z0-9._/-]{0,60})/i);
  const pypiMatch = promptText.match(/\b(?:pypi|pip)\s+(?:package\s+)?([a-z0-9][a-z0-9._-]{0,60})/i);

  try {
    if (npmMatch && npmMatch[1] && !['install', 'run', 'build', 'dev'].includes(npmMatch[1].toLowerCase())) {
      const pkg = npmMatch[1].trim();
      const res = await fetchWithTimeout(`https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`);
      if (!res.ok) return null;
      const data = (await res.json()) as { name?: string; version?: string; description?: string; license?: string };
      if (!data.name || !data.version) return null;
      return {
        pluginId: 'packages',
        pluginName: 'npm & PyPI Finder',
        ok: true,
        summary: `npm package "${data.name}" v${data.version} (${data.license || 'license n/a'}): ${(data.description || 'No description').slice(0, 160)}. Install: npm install ${data.name}`,
        sourceUrl: `https://www.npmjs.com/package/${data.name}`,
      };
    }
    if (pypiMatch && pypiMatch[1] && pypiMatch[1].toLowerCase() !== 'install') {
      const pkg = pypiMatch[1].trim();
      const res = await fetchWithTimeout(`https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`);
      if (!res.ok) return null;
      const data = (await res.json()) as { info?: { name?: string; version?: string; summary?: string; license?: string } };
      const info = data.info;
      if (!info?.name || !info?.version) return null;
      return {
        pluginId: 'packages',
        pluginName: 'npm & PyPI Finder',
        ok: true,
        summary: `PyPI package "${info.name}" v${info.version}: ${(info.summary || 'No description').slice(0, 160)}. Install: pip install ${info.name}`,
        sourceUrl: `https://pypi.org/project/${info.name}/`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function runArxivPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const m = promptText.match(/\barxiv\s+(?:papers?|research|about|on|for|search)?\s*([^?!.,]{2,80})/i)
    || promptText.match(/\b(?:research|academic)\s+papers?\s+(?:on|about|for)\s+([^?!.,]{2,80})/i);
  const query = m?.[1]?.trim();
  if (!query) return null;
  try {
    const res = await fetchWithTimeout(
      `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=3`,
    );
    if (!res.ok) return null;
    const xml = await res.text();
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, 3);
    if (entries.length === 0) return null;
    const items = entries.map((e) => {
      const body = e[1] || '';
      const title = (body.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').replace(/\s+/g, ' ').trim();
      const id = (body.match(/<id>([\s\S]*?)<\/id>/)?.[1] || '').trim();
      const year = (body.match(/<published>(\d{4})/)?.[1] || '').trim();
      const author = (body.match(/<name>([\s\S]*?)<\/name>/)?.[1] || '').trim();
      return title ? `"${title}"${author ? ` by ${author}` : ''}${year ? ` (${year})` : ''}${id ? ` [${id}]` : ''}` : '';
    }).filter(Boolean);
    if (items.length === 0) return null;
    return {
      pluginId: 'arxiv',
      pluginName: 'arXiv Research',
      ok: true,
      summary: `arXiv papers for "${query}": ${items.join(' | ')}`,
      sourceUrl: `https://arxiv.org/search/?query=${encodeURIComponent(query)}&searchtype=all`,
    };
  } catch {
    return null;
  }
}

export async function runStackOverflowPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const m = promptText.match(/\bstack\s*overflow\s+(?:for|about|on|search|question)?\s*([^?!.,]{2,80})/i);
  const query = m?.[1]?.trim();
  if (!query) return null;
  try {
    const res = await fetchWithTimeout(
      `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=votes&q=${encodeURIComponent(query)}&site=stackoverflow&pagesize=3`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{ title?: string; score?: number; answer_count?: number; link?: string }>;
    };
    const items = (data.items || []).slice(0, 3);
    if (items.length === 0) return null;
    const summary = items
      .map((q) => `"${(q.title || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')}" (${q.score ?? 0} votes, ${q.answer_count ?? 0} answers)`)
      .join(' | ');
    return {
      pluginId: 'stackoverflow',
      pluginName: 'Stack Overflow',
      ok: true,
      summary: `Top Stack Overflow results for "${query}": ${summary}`,
      sourceUrl: items[0]?.link || `https://stackoverflow.com/search?q=${encodeURIComponent(query)}`,
    };
  } catch {
    return null;
  }
}

export async function runHuggingFacePlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const m = promptText.match(/\bhugging\s*face\s+(?:models?|search|for|about)?\s*([^?!.,]{2,60})/i);
  const query = m?.[1]?.trim();
  if (!query) return null;
  try {
    const res = await fetchWithTimeout(
      `https://huggingface.co/api/models?search=${encodeURIComponent(query)}&sort=downloads&direction=-1&limit=3`,
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ id?: string; downloads?: number; likes?: number; pipeline_tag?: string }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const summary = rows
      .slice(0, 3)
      .map((r) => `${r.id}${r.pipeline_tag ? ` (${r.pipeline_tag})` : ''} — ${Number(r.downloads || 0).toLocaleString()} downloads, ${r.likes ?? 0} likes`)
      .join(' | ');
    return {
      pluginId: 'huggingface',
      pluginName: 'Hugging Face',
      ok: true,
      summary: `Top Hugging Face models for "${query}": ${summary}`,
      sourceUrl: rows[0]?.id ? `https://huggingface.co/${rows[0].id}` : 'https://huggingface.co/models',
    };
  } catch {
    return null;
  }
}

export async function runOpenRouterPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  if (!/\bopenrouter\b/i.test(promptText)) return null;
  const kwMatch = promptText.match(/\bopenrouter\s+(?:models?|for|search|about)?\s*([a-zA-Z0-9._-]{2,40})?/i);
  const filterKw = (kwMatch?.[1] || '').toLowerCase();
  try {
    const res = await fetchWithTimeout('https://openrouter.ai/api/v1/models');
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: Array<{ id?: string; name?: string; context_length?: number }>;
    };
    const all = Array.isArray(json.data) ? json.data : [];
    const matched = filterKw && !['models', 'model', 'list', 'catalog'].includes(filterKw)
      ? all.filter((m) => `${m.id || ''} ${m.name || ''}`.toLowerCase().includes(filterKw))
      : all;
    const top = (matched.length > 0 ? matched : all).slice(0, 4);
    if (top.length === 0) return null;
    const summary = top
      .map((m) => `${m.name || m.id} (${m.context_length ? `${Math.round(m.context_length / 1000)}k ctx` : 'ctx n/a'})`)
      .join(' | ');
    return {
      pluginId: 'openrouter',
      pluginName: 'OpenRouter Catalog',
      ok: true,
      summary: `Live OpenRouter models (${all.length} total): ${summary}`,
      sourceUrl: 'https://openrouter.ai/models',
    };
  } catch {
    return null;
  }
}

export async function runGitLabPlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const m = promptText.match(/\bgitlab\s+(?:projects?|repos?|repositories?|for|search)?\s*([^?!.,]{2,60})/i);
  const query = m?.[1]?.trim();
  if (!query) return null;
  try {
    const res = await fetchWithTimeout(
      `https://gitlab.com/api/v4/projects?search=${encodeURIComponent(query)}&per_page=3&order_by=star_count`,
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{
      name_with_namespace?: string;
      star_count?: number;
      description?: string;
      web_url?: string;
    }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const summary = rows
      .slice(0, 3)
      .map((p) => `${p.name_with_namespace} (★ ${Number(p.star_count || 0).toLocaleString()}): ${(p.description || 'No description').slice(0, 80)}`)
      .join(' | ');
    return {
      pluginId: 'gitlab',
      pluginName: 'GitLab Explorer',
      ok: true,
      summary: `Top GitLab projects for "${query}": ${summary}`,
      sourceUrl: rows[0]?.web_url || `https://gitlab.com/explore/projects?name=${encodeURIComponent(query)}`,
    };
  } catch {
    return null;
  }
}

export async function runYouTubePlugin(promptText: string): Promise<PluginExecutionResult | null> {
  const urlMatch = promptText.match(/https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?[^\s]+|youtu\.be\/[a-zA-Z0-9_-]+)/i);
  if (!urlMatch) return null;
  const videoUrl = urlMatch[0];
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string; author_name?: string; author_url?: string };
    if (!data.title) return null;
    return {
      pluginId: 'youtube',
      pluginName: 'YouTube Video Info',
      ok: true,
      summary: `YouTube video: "${data.title}" by ${data.author_name || 'Unknown channel'} (${videoUrl})`,
      sourceUrl: videoUrl,
    };
  } catch {
    return null;
  }
}

interface StudioBridgeEntry {
  id: string;
  name: string;
  aliases: string[];
  buildUrl: (query: string) => string;
  roleHint: string;
}

const STUDIO_BRIDGE_APPS: StudioBridgeEntry[] = [
  {
    id: 'lovable',
    name: 'Lovable Builder',
    aliases: ['lovable'],
    buildUrl: (q) => `https://lovable.dev/#prompt=${encodeURIComponent(q)}`,
    roleHint: 'Full-stack React + Tailwind web app scaffold ready to launch in Lovable',
  },
  {
    id: 'bolt',
    name: 'Bolt.new Studio',
    aliases: ['bolt', 'bolt.new', 'boltnew'],
    buildUrl: (q) => `https://bolt.new/?prompt=${encodeURIComponent(q)}`,
    roleHint: 'In-browser full-stack WebContainers workspace ready to launch in Bolt.new',
  },
  {
    id: 'v0',
    name: 'v0 by Vercel',
    aliases: ['v0', 'v0dev'],
    buildUrl: () => 'https://v0.dev/chat',
    roleHint: 'Interactive UI component & React/Tailwind layout brief prepared for v0.dev',
  },
  {
    id: 'replit',
    name: 'Replit Agent',
    aliases: ['replit'],
    buildUrl: () => 'https://replit.com/new/html',
    roleHint: 'Interactive multi-file cloud workspace & runnable HTML/Node template for Replit',
  },
  {
    id: 'canva',
    name: 'Canva Design Studio',
    aliases: ['canva'],
    buildUrl: () => 'https://www.canva.com/create/posters/',
    roleHint: 'Visual layout hierarchy, color palette, typography & social asset brief for Canva',
  },
  {
    id: 'vercel',
    name: 'Vercel Deploy',
    aliases: ['vercel'],
    buildUrl: () => 'https://vercel.com/new',
    roleHint: 'Production deployment checklist, build config, edge routes & preview link guide for Vercel',
  },
  {
    id: 'figma',
    name: 'Figma Design',
    aliases: ['figma'],
    buildUrl: () => 'https://www.figma.com/files/recent',
    roleHint: 'Component specs, auto-layout frame dimensions, spacing tokens & design system for Figma',
  },
];

const BUILTIN_MENTION_ALIASES: Record<string, { pluginId: string; normalize: (rest: string) => string }> = {
  calc: { pluginId: 'calculator', normalize: (r) => `calculate ${r}` },
  calculator: { pluginId: 'calculator', normalize: (r) => `calculate ${r}` },
  math: { pluginId: 'calculator', normalize: (r) => `calculate ${r}` },
  weather: { pluginId: 'weather', normalize: (r) => `weather in ${r}` },
  forecast: { pluginId: 'weather', normalize: (r) => `weather in ${r}` },
  time: { pluginId: 'worldtime', normalize: (r) => `current time in ${r}` },
  worldtime: { pluginId: 'worldtime', normalize: (r) => `current time in ${r}` },
  currency: { pluginId: 'currency', normalize: (r) => `convert ${r}` },
  fx: { pluginId: 'currency', normalize: (r) => `convert ${r}` },
  dict: { pluginId: 'dictionary', normalize: (r) => `define ${r}` },
  dictionary: { pluginId: 'dictionary', normalize: (r) => `define ${r}` },
  define: { pluginId: 'dictionary', normalize: (r) => `define ${r}` },
  wiki: { pluginId: 'wikipedia', normalize: (r) => `wikipedia ${r}` },
  wikipedia: { pluginId: 'wikipedia', normalize: (r) => `wikipedia ${r}` },
  github: { pluginId: 'github', normalize: (r) => `github repos for ${r}` },
  gh: { pluginId: 'github', normalize: (r) => `github repos for ${r}` },
  gitlab: { pluginId: 'gitlab', normalize: (r) => `gitlab projects for ${r}` },
  so: { pluginId: 'stackoverflow', normalize: (r) => `stack overflow ${r}` },
  stackoverflow: { pluginId: 'stackoverflow', normalize: (r) => `stack overflow ${r}` },
  arxiv: { pluginId: 'arxiv', normalize: (r) => `arxiv papers on ${r}` },
  hf: { pluginId: 'huggingface', normalize: (r) => `hugging face models ${r}` },
  huggingface: { pluginId: 'huggingface', normalize: (r) => `hugging face models ${r}` },
  openrouter: { pluginId: 'openrouter', normalize: (r) => `openrouter models ${r}` },
  yt: { pluginId: 'youtube', normalize: (r) => r },
  youtube: { pluginId: 'youtube', normalize: (r) => r },
  hn: { pluginId: 'hackernews', normalize: (r) => `hacker news ${r}` },
  hackernews: { pluginId: 'hackernews', normalize: (r) => `hacker news ${r}` },
  books: { pluginId: 'books', normalize: (r) => `books about ${r}` },
  country: { pluginId: 'countries', normalize: (r) => `country info for ${r}` },
  countries: { pluginId: 'countries', normalize: (r) => `country info for ${r}` },
  holidays: { pluginId: 'holidays', normalize: (r) => `public holidays in ${r}` },
  npm: { pluginId: 'packages', normalize: (r) => `npm ${r}` },
  pypi: { pluginId: 'packages', normalize: (r) => `pypi ${r}` },
  packages: { pluginId: 'packages', normalize: (r) => (/\b(pypi|pip)\b/i.test(r) ? r : `npm ${r}`) },
  url: { pluginId: 'url-reader', normalize: (r) => r },
  read: { pluginId: 'url-reader', normalize: (r) => r },
};

function parseExplicitPluginMentions(promptText: string): Array<{ tag: string; remainder: string }> {
  const found: Array<{ tag: string; remainder: string }> = [];
  const regex = /(?:^|\s)([@/])([a-z0-9][a-z0-9._-]{0,30})\b/gi;
  const matches = [...promptText.matchAll(regex)];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const tag = (m[2] || '').toLowerCase();
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? promptText.length) : promptText.length;
    const remainder = promptText.slice(start, end).replace(/^\s*[:,-]?\s*/, '').trim() || promptText.replace(/[@/][a-z0-9._-]+/gi, '').trim();
    if (tag) found.push({ tag, remainder });
  }
  return found;
}

export function runStudioBridgePlugin(promptText: string, explicitTags: Array<{ tag: string; remainder: string }>): PluginExecutionResult[] {
  const matchedResults: PluginExecutionResult[] = [];
  const seenIds = new Set<string>();

  for (const m of explicitTags) {
    const app = STUDIO_BRIDGE_APPS.find((s) => s.aliases.includes(m.tag));
    if (app && !seenIds.has(app.id)) {
      seenIds.add(app.id);
      const cleanQuery = (m.remainder || promptText).replace(/[@/][a-z0-9._-]+/gi, '').trim() || 'Build interactive web app';
      matchedResults.push({
        pluginId: app.id,
        pluginName: app.name,
        ok: true,
        summary: `${app.name} activated (${app.roleHint}). User request: "${cleanQuery.slice(0, 260)}". Provide complete, copy-ready output tailored for ${app.name} and include runnable/actionable structure.`,
        sourceUrl: app.buildUrl(cleanQuery.slice(0, 400)),
      });
    }
  }

  for (const app of STUDIO_BRIDGE_APPS) {
    if (seenIds.has(app.id)) continue;
    const intentRegex = new RegExp(`\\b(?:in|with|using|for|deploy\\s+to|launch\\s+in|open\\s+in|design\\s+in|build\\s+in)\\s+${app.aliases[0]}\\b`, 'i');
    if (intentRegex.test(promptText)) {
      seenIds.add(app.id);
      const cleanQuery = promptText.trim();
      matchedResults.push({
        pluginId: app.id,
        pluginName: app.name,
        ok: true,
        summary: `${app.name} connected (${app.roleHint}). Tailor code/design specs directly for ${app.name}.`,
        sourceUrl: app.buildUrl(cleanQuery.slice(0, 400)),
      });
    }
  }

  return matchedResults;
}

export async function executeActivePlugins(params: {
  promptText: string;
  enabledBuiltIns: string[];
  customPlugins: CustomPluginRequest[];
}): Promise<PluginExecutionResult[]> {
  const results: PluginExecutionResult[] = [];
  const enabled = new Set(params.enabledBuiltIns || []);
  const explicitTags = parseExplicitPluginMentions(params.promptText);
  const forcedIds = new Map<string, string>();
  for (const m of explicitTags) {
    const alias = BUILTIN_MENTION_ALIASES[m.tag];
    if (alias && m.remainder) {
      forcedIds.set(alias.pluginId, alias.normalize(m.remainder));
    }
  }

  // Always allow direct Studio Bridge handoffs (@lovable, @bolt, @v0, @replit, @canva, @vercel, @figma)
  const studioResults = runStudioBridgePlugin(params.promptText, explicitTags);
  results.push(...studioResults);

  const tasks: Array<Promise<PluginExecutionResult | null>> = [];
  const textFor = (id: string) => forcedIds.get(id) || params.promptText;
  const shouldRun = (id: string) => enabled.has(id) || forcedIds.has(id);

  if (shouldRun('calculator')) {
    const calc = runCalculatorPlugin(textFor('calculator'));
    if (calc) results.push(calc);
  }
  if (shouldRun('weather')) tasks.push(runWeatherPlugin(textFor('weather')));
  if (shouldRun('worldtime')) tasks.push(runWorldTimePlugin(textFor('worldtime')));
  if (shouldRun('currency')) tasks.push(runCurrencyPlugin(textFor('currency')));
  if (shouldRun('dictionary')) tasks.push(runDictionaryPlugin(textFor('dictionary')));
  if (shouldRun('wikipedia')) tasks.push(runWikipediaPlugin(textFor('wikipedia')));
  if (shouldRun('github')) tasks.push(runGitHubPlugin(textFor('github')));
  if (shouldRun('gitlab')) tasks.push(runGitLabPlugin(textFor('gitlab')));
  if (shouldRun('stackoverflow')) tasks.push(runStackOverflowPlugin(textFor('stackoverflow')));
  if (shouldRun('arxiv')) tasks.push(runArxivPlugin(textFor('arxiv')));
  if (shouldRun('huggingface')) tasks.push(runHuggingFacePlugin(textFor('huggingface')));
  if (shouldRun('openrouter')) tasks.push(runOpenRouterPlugin(textFor('openrouter')));
  if (shouldRun('youtube')) tasks.push(runYouTubePlugin(textFor('youtube')));
  if (shouldRun('hackernews')) tasks.push(runHackerNewsPlugin(textFor('hackernews')));
  if (shouldRun('books')) tasks.push(runBooksPlugin(textFor('books')));
  if (shouldRun('countries')) tasks.push(runCountriesPlugin(textFor('countries')));
  if (shouldRun('holidays')) tasks.push(runHolidaysPlugin(textFor('holidays')));
  if (shouldRun('packages')) tasks.push(runPackagesPlugin(textFor('packages')));
  if (shouldRun('url-reader')) tasks.push(runUrlReaderPlugin(textFor('url-reader')));

  const lowerPrompt = params.promptText.toLowerCase();
  const explicitTagSet = new Set(explicitTags.map((t) => t.tag));
  for (const cp of (params.customPlugins || []).slice(0, 6)) {
    if (!cp || cp.enabled === false || !cp.endpointUrl) continue;
    const kw = (cp.triggerKeyword || '').trim().toLowerCase();
    const slug = cp.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!kw || lowerPrompt.includes(kw) || explicitTagSet.has(slug) || (kw && explicitTagSet.has(kw))) {
      tasks.push(runCustomWebhookPlugin(cp, params.promptText));
    }
  }

  const settled = await Promise.allSettled(tasks);
  const seenIds = new Set(results.map((r) => r.pluginId));
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value && s.value.ok && !seenIds.has(s.value.pluginId)) {
      seenIds.add(s.value.pluginId);
      results.push(s.value);
    }
  }
  return results;
}


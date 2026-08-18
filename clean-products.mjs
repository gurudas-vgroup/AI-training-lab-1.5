import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSV_PATH = path.join(__dirname, 'products.csv');
const MODEL = 'claude-opus-5';

const SYSTEM_PROMPT = `You are a product copywriter for an outdoor gear store.
Always respond with only a single valid JSON object, no markdown
fences, no text outside the object, matching exactly:
{ title: string, description: string, seo_keywords: string[] }
If no product information is given, respond with
{ "title": "", "description": "", "seo_keywords": [] } — do not
invent a product. Strip any HTML tags from the input before use.
Escape any double quotes inside string values so the JSON stays
valid. Always respond in English regardless of the input product
name's language.`;

/** Parses RFC4180-ish CSV text into an array of row objects keyed by header. */
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && next === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const [header, ...dataRows] = rows.filter((r) => r.some((v) => v.trim() !== ''));
  return dataRows.map((r) =>
    Object.fromEntries(header.map((key, i) => [key.trim(), (r[i] ?? '').trim()])),
  );
}

function toTitleCase(name) {
  return name
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

async function generateDescription(client, productName) {
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 512,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low' },
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Product name: ${productName}`,
      },
    ],
  });

  if (response.stop_reason === 'refusal') {
    console.error(`Claude declined to generate a description for "${productName}"`);
    return '';
  }

  const textBlock = response.content.find((block) => block.type === 'text');
  if (!textBlock) return '';

  try {
    const parsed = JSON.parse(textBlock.text.trim());
    return parsed.description ?? '';
  } catch (err) {
    console.error(`Failed to parse Claude's response for "${productName}":`, err.message);
    return '';
  }
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('Missing ANTHROPIC_API_KEY environment variable.');
    process.exit(1);
  }

  const csvText = await readFile(CSV_PATH, 'utf8');
  const rows = parseCSV(csvText);

  const client = new Anthropic();

  const cleaned = [];
  for (const row of rows) {
    const name = toTitleCase(row.name ?? '');
    const price = (row.price ?? '').trim();
    let description = (row.description ?? '').trim();

    if (description === '') {
      description = await generateDescription(client, name);
    }

    cleaned.push({ name, description, price });
  }

  console.table(cleaned);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});

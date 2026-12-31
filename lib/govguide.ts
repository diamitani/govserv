import { getServices } from "./data";
import type { GovService } from "./types";
import { detectPlace, placeFromMessages, placeLabel, placeWords, servicesForPlace } from "./location";

/**
 * Local GovGuide engine — the default chat brain when no AI_API_KEY or
 * ROSTR_API_URL is configured. Scores the user's text against the services
 * registry and composes a plain-language answer. NEVER invents services:
 * every cited ID is looked up in the registry first.
 *
 * `registry` is injected by the caller (the API route reads it fresh from
 * disk); it defaults to the bundled registry for safety.
 */

const STOP = new Set([
  "the","a","an","and","or","to","of","in","on","for","with","is","are","was",
  "were","i","me","my","we","our","you","your","it","its","this","that","these",
  "those","at","by","from","as","be","have","has","had","do","does","did","can",
  "could","should","would","will","need","needs","needed","get","getting","got",
  "how","what","where","when","why","who","which","there","their","them","they",
  "he","she","his","her","im","ive","dont","doesnt","cant","wont","about","into",
  "out","up","down","over","under","more","very","just","like","want","wants",
  "help","please","thanks","thank","hi","hey","hello","yo","ok","okay","so",
]);

// Intent → the categories and words that answer it (no place-specific IDs)
const INTENTS: { categories: string[]; names: RegExp; keywords: string[] }[] = [
  { categories: ["Housing"], names: /\brent|evict|housing|shelter/i, keywords: ["rent", "rental", "evict", "evicted", "eviction", "landlord", "apartment", "lease", "homeless", "housing", "shelter"] },
  { categories: ["Food", "Food & Nutrition"], names: /\bsnap\b|food|\bwic\b|nutrition|pantry/i, keywords: ["food", "groceries", "grocery", "hungry", "snap", "ebt", "link card", "wic", "pantry"] },
  { categories: ["Utilities"], names: /energy|utilit|liheap|lieap|electric|heat|water|weatheriz/i, keywords: ["electric", "electricity", "utility", "utilities", "gas", "heat", "heating", "power", "water bill", "energy", "shutoff", "disconnection", "liheap", "lieap", "cooling", "air conditioning"] },
  { categories: ["Healthcare", "Health", "Health & Coverage"], names: /medicaid|health|clinic|medicare/i, keywords: ["health", "doctor", "medical", "hospital", "insurance", "medicaid", "clinic", "prescription", "dentist", "pregnant", "pregnancy"] },
  { categories: ["Employment", "Jobs & Benefits", "Work & Unemployment"], names: /unemployment|workforce|job|career/i, keywords: ["unemployment", "job", "jobs", "laid off", "fired", "work", "hiring"] },
  { categories: ["Transportation"], names: /transit|\bbus\b|\bfares?\b|\brides?\b/i, keywords: ["bus", "train", "transportation", "transit", "fare", "ride"] },
  { categories: ["Legal Aid"], names: /legal/i, keywords: ["lawyer", "legal", "court", "sue", "attorney", "custody", "divorce", "eviction"] },
  { categories: ["Family & Childcare"], names: /child|head start|\bwic\b|family/i, keywords: ["baby", "infant", "child", "childcare", "kids", "breastfeeding", "formula"] },
];

const hasWord = (text: string, word: string) => new RegExp(`\\b${word}\\b`, "i").test(text);

// Nearer programs first.
const NEARNESS: Record<string, number> = { city: 6, county: 5, state: 4, federal: 0 };

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

function scoreService(s: GovService, tokens: string[], intentBoost: Map<string, number>): number {
  const fields = [
    { text: s.name, w: 6 },
    { text: s.agency, w: 3 },
    { text: s.category, w: 4 },
    { text: s.description, w: 2 },
    { text: s.eligibility.join(" "), w: 2 },
    { text: s.prerequisites.join(" "), w: 1 },
  ];
  let score = 0;
  for (const t of tokens) {
    for (const f of fields) {
      if (f.text.toLowerCase().includes(t)) score += f.w;
    }
  }
  // Whole-phrase matches on name/agency get a bonus
  const lower = tokens.join(" ");
  if (lower && s.name.toLowerCase().includes(tokens.join(" "))) score += 8;
  score += intentBoost.get(s.id) ?? 0;
  return score;
}

export interface LocalAnswer {
  reply: string;
  serviceCards: string[];
  actionPlan: string[];
}

function formatDeadline(s: GovService): string {
  const dated = s.deadlines.filter((d) => d.date).sort((a, b) => a.date!.localeCompare(b.date!));
  if (dated.length === 0) return "Rolling application — apply any time";
  return dated.map((d) => `**${d.label}**: ${d.date}${d.note ? ` — ${d.note}` : ""}`).join("; ");
}

function primaryContact(s: GovService): string {
  const phone = s.contacts.find((c) => c.kind === "phone");
  if (phone) return `${phone.label}: ${phone.value}`;
  return `${s.contacts[0]?.label ?? "Contact"}: ${s.contacts[0]?.value ?? ""}`;
}

export function answerLocally(userText: string, services?: GovService[], earlierTexts: string[] = []): LocalAnswer {
  const text = userText.trim();
  const lower = text.toLowerCase();
  const all = services ?? getServices();
  const place = placeFromMessages([...earlierTexts, text], all);
  const local = servicesForPlace(all, place);

  // Greetings
  if (/^(hi|hey|hello|yo|good (morning|afternoon|evening)|howdy)\b/.test(lower) && lower.length < 40) {
    return {
      reply:
        "Hello — I'm **GovGuide**, your GovServ assistant. I can help you find government programs and benefits, understand what you're eligible for, and walk you through applying.\n\nTry asking me something like:\n- \"I need help paying rent\"\n- \"Help me apply for SNAP\"\n- \"What should I bring to my appointment?\"",
      serviceCards: [],
      actionPlan: [],
    };
  }

  // Bare "help"
  if (/^(help|help me|what can you do|i need help)$/.test(lower)) {
    return {
      reply:
        "Here's what I can do:\n\n- **Find benefits** — tell me your situation (rent, food, utilities, health, jobs) and I'll match you to programs\n- **Explain eligibility** — what each program requires\n- **Build an action plan** — documents to gather, who to call, and where to apply\n- **Track deadlines** — so nothing slips\n\nWhat's on your mind?",
      serviceCards: [],
      actionPlan: [],
    };
  }

  const skip = placeWords(place);
  // A bare place ("Charlotte NC") is a follow-up to what they asked before.
  let need = text;
  const needOf = (t: string) => tokenize(t).filter((w) => !placeWords(detectPlace(t, all)).has(w) && !skip.has(w) && !/^\d+$/.test(w));
  if (needOf(need).length === 0 && earlierTexts.length) need = earlierTexts[earlierTexts.length - 1];
  const tokens = needOf(need);

  const wanted = INTENTS.filter((i) => i.keywords.some((kw) => hasWord(need, kw)));
  const registry = local;
  const scored = registry
    .map((s) => {
      const onTopic = wanted.some((i) => i.categories.includes(s.category) || i.names.test(s.name));
      const byName = wanted.some((i) => i.names.test(s.name));
      // With a clear need, only programs about that need are eligible.
      if (wanted.length && !onTopic) return { s, score: 0 };
      const words = scoreService(s, tokens, new Map());
      const score = (onTopic ? 20 : 0) + (byName ? 15 : 0) + Math.min(words, 20);
      return { s, score: score > 0 ? score + NEARNESS[s.scope.level] * (onTopic ? 3 : 1) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const askPlace = "Tell me your city and state (or ZIP) and I'll match programs where you live.";

  // No match
  if (scored.length === 0) {
    const where = place ? ` for ${placeLabel(place)}` : "";
    return {
      reply:
        `I couldn't match that to a program in my database${where} yet. Calling **2-1-1** will reach local help in most areas.\n\n` +
        (place ? "Could you tell me a bit more about what you need: food, housing, utilities, health, work, transportation or legal help?" : askPlace),
      serviceCards: [],
      actionPlan: [],
    };
  }

  const top = scored.map((x) => x.s);
  const first = top[0];

  let reply = place?.state
    ? `Here are the programs most likely to help in **${placeLabel(place)}**:\n\n`
    : `I don't know where you are yet, so these are nationwide programs only. ${askPlace}\n\n`;
  if (place?.state && !top.some((s) => s.scope.level === "city" || s.scope.level === "county")) {
    reply += `I don't have a city or county program for this there yet, so these are statewide or federal. **2-1-1** can point you to local help.\n\n`;
  }
  for (const s of top) {
    reply += `### ${s.name}\n`;
    reply += `${s.description.split(".")[0]}.\n\n`;
    reply += `- **Who it's for:** ${s.eligibility[0]}\n`;
    reply += `- **Deadlines:** ${formatDeadline(s)}\n`;
    reply += `- **Contact:** ${primaryContact(s)}\n\n`;
  }
  reply += `Open any card below for full details, eligibility, and a printable what-to-bring checklist.`;

  const actionPlan: string[] = [];
  const bring = first.whatToBring.slice(0, 3);
  if (bring.length) actionPlan.push(`Gather your documents: ${bring.join("; ")}.`);
  actionPlan.push(`Contact ${first.agency} — ${primaryContact(first)}.`);
  const apply = first.applyLinks[0];
  if (apply) actionPlan.push(`Apply at: ${apply.label} (${apply.url}).`);
  const dated = first.deadlines.find((d) => d.date);
  if (dated) actionPlan.push(`Watch the deadline: ${dated.label} — ${dated.date}.`);
  actionPlan.push(`Save "${first.name}" to your dashboard to track your application.`);

  return {
    reply,
    serviceCards: top.map((s) => s.id),
    actionPlan,
  };
}

/** Validate that every referenced ID exists in the registry. */
export function sanitizeServiceCards(ids: unknown, services?: GovService[]): string[] {
  if (!Array.isArray(ids)) return [];
  const registry = services ?? getServices();
  return ids.filter((id): id is string => typeof id === "string" && registry.some((s) => s.id === id));
}

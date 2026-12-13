const NEEDS_INPUT_RE = /NEEDS\s+INPUT\s*:?\s*[^\n.)]*[.\n)]?/gi;

export function extractNeedsInputFlags(text: string): string[] {
  const flags: string[] = [];
  let match: RegExpExecArray | null;
  const re = new RegExp(NEEDS_INPUT_RE.source, 'gi');
  while ((match = re.exec(text)) !== null) {
    const flag = match[0].replace(/^NEEDS\s+INPUT\s*:?\s*/i, '').replace(/[.\n)]+$/, '').trim();
    if (flag) flags.push(flag);
  }
  return [...new Set(flags)];
}

export function stripNeedsInputMarkers(text: string): string {
  return text
    .replace(NEEDS_INPUT_RE, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const EM_DASH_RE = /\s*[—–]\s*/g;
const PREAMBLE_RE = /^(?:here(?:'s| is)\s+(?:a|my|the)\s+(?:draft|answer|response)[^:\n]*:\s*|answer:\s*)/i;
const FILLER_OPENER_RE = /^(?:in today'?s\s+(?:fast-paced|ever-evolving|rapidly changing|modern|digital)\s+(?:world|landscape|environment)[,:]?\s*|in the\s+(?:modern|current|digital)\s+(?:world|landscape|environment)[,:]?\s*)/i;

// Staged run-ups that announce the point instead of making it (Humanizer §4).
const STAGED_OPENER_RE = new RegExp(
  '^(?:' +
    "(?:let'?s|let us)\\s+(?:dive in|dive into (?:this|it|the topic)|explore|break (?:this|it) down|get started|talk about)[^.\\n:]*[.:]?\\s*" +
    "|here(?:'s| is) the thing[^.\\n:]*[.:]?\\s*" +
    "|here(?:'s| is) what you need to know[.:]?\\s*" +
    "|without further ado[.,\\s]*" +
    "|heads[- ]?up[.,\\s]*" +
    "|quick note[:,\\s]*" +
    "|real talk[:,\\s]*" +
    "|let'?s be honest[:,\\s]*" +
    "|the thing is[:,\\s]*" +
    "|honestly\\?[:,\\s]*" +
    "|look,\\s*" +
    "|to be clear[:,\\s]*" +
    "|don'?t get me wrong[:,\\s]*" +
    ')',
  'i'
);

// Chatbot residue that wraps real content (Humanizer §22).
const LEADING_RESIDUE_RE = /^(?:great question[!.,]*\s*|certainly[,!.]\s*|of course[,!.]\s*|you'?re absolutely right[,.!]?\s*|thanks for (?:asking|the question)[!.,]*\s*)/i;
const TRAILING_RESIDUE_RE = /\s*(?:i hope (?:this|that) helps[.!]?|hope (?:this|that) helps[.!]?|let me know if[^.\n]{0,120}[.!]?|would you like me to[^.\n]{0,120}?\?|want me to[^.\n]{0,120}?\?|should i continue[^.\n]{0,120}?\?)\s*$/i;

// Leading knowledge-limit / guess disclaimers (Humanizer §23).
const KNOWLEDGE_LIMIT_RE = /^(?:as of my (?:last )?(?:training|knowledge) (?:update|cutoff)[^.\n]*[.,]\s*|based on (?:the )?(?:available|provided) (?:information|sources)[.,]\s*|while (?:specific )?details (?:are|were) limited[^.\n]*[.,]\s*|up to my last training update[^.\n]*[.,]\s*)/i;

const AI_VERB_SWAPS: Record<string, string> = {
  utilize: 'use', utilizes: 'uses', utilized: 'used', utilizing: 'using',
  leverage: 'use', leverages: 'uses', leveraged: 'used', leveraging: 'using',
  spearhead: 'lead', spearheads: 'leads', spearheaded: 'led', spearheading: 'leading',
  delve: 'look', delves: 'looks', delved: 'looked', delving: 'looking',
};
const AI_VERB_RE = /\b(utilize|utilizes|utilized|utilizing|leverage|leverages|leveraged|leveraging|spearhead|spearheads|spearheaded|spearheading|delve|delves|delved|delving)\b/gi;

// Decorative leading emoji/arrows only, so mid-sentence emoji survive (Humanizer §20).
const DECORATION_RE = /^[\p{Extended_Pictographic}\u2192\u27A1\uFE0F]+\s*/gmu;

function stripLeadingOpeners(text: string): string {
  let out = text;
  for (let i = 0; i < 3; i++) {
    const before = out;
    out = out.replace(PREAMBLE_RE, '');
    out = out.replace(FILLER_OPENER_RE, '');
    out = out.replace(STAGED_OPENER_RE, '');
    out = out.replace(LEADING_RESIDUE_RE, '');
    out = out.replace(KNOWLEDGE_LIMIT_RE, '');
    if (out === before) break;
  }
  return out.replace(/^\s+/, '');
}

function stripTrailingResidue(text: string): string {
  let out = text;
  for (let i = 0; i < 2; i++) {
    const before = out;
    out = out.replace(TRAILING_RESIDUE_RE, '');
    if (out === before) break;
  }
  return out;
}

export interface SanitizeOptions {
  /** Keep list markers (chat allows short bullet lists). Default false. */
  preserveLists?: boolean;
}

// Deterministic cleanup for style rules the model may still slip on.
export function sanitizeAnswerStyle(text: string, options: SanitizeOptions = {}): string {
  if (!text) return text;
  let out = text.trim();

  out = out.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");

  out = out.replace(/\*\*([^*]+)\*\*/g, '$1');
  out = out.replace(/__([^_]+)__/g, '$1');
  out = out.replace(/^#{1,6}\s+/gm, '');
  if (!options.preserveLists) {
    out = out.replace(/^\s*[-*•]\s+/gm, '');
  }
  out = out.replace(DECORATION_RE, '');

  out = stripLeadingOpeners(out);
  out = stripTrailingResidue(out);

  out = out.replace(AI_VERB_RE, word => {
    const replacement = AI_VERB_SWAPS[word.toLowerCase()];
    if (!replacement) return word;
    return /^[A-Z]/.test(word) ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
  });

  out = out.replace(EM_DASH_RE, ', ');

  out = out.replace(/,\s*,+/g, ',');
  out = out.replace(/([,;:])\s*([.!?])/g, '$2');
  out = out.replace(/,(\s*[.!?])/g, '$1');
  out = out.replace(/\(\s*,/g, '(');
  out = out.replace(/,\s*\)/g, ')');
  out = out.replace(/\s+([.,;:!?])/g, '$1');
  out = out.replace(/\.{2,}/g, '.');

  out = out.replace(/[ \t]+/g, ' ');
  out = out.replace(/ *\n */g, '\n');
  out = out.replace(/\n{3,}/g, '\n\n');

  out = out.replace(/^([a-z])/, m => m.toUpperCase());
  return out.trim();
}

// Chat allows short bullet lists, so it keeps list markers while still cleaning style.
export function sanitizeChatStyle(text: string): string {
  return sanitizeAnswerStyle(text, { preserveLists: true });
}

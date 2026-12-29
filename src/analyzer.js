export const ANALYZER_VERSION = '1.0.0';

export const CATEGORIES = Object.freeze({
  eligibility: 'Eligibility',
  ownership: 'IP and ownership',
  ai: 'AI and originality',
  deadlines: 'Deadlines',
  legal: 'Legal risk',
  fees: 'Fees and renewal'
});

export const CATEGORY_ORDER = Object.freeze([
  'eligibility',
  'ownership',
  'ai',
  'deadlines',
  'legal',
  'fees'
]);

export const SEVERITY_ORDER = Object.freeze(['critical', 'high', 'medium', 'low']);

export const SEVERITY_WEIGHTS = Object.freeze({
  critical: 30,
  high: 18,
  medium: 9,
  low: 4
});

const HEADING_MAX_WORDS = 14;
const EXCERPT_LENGTH = 220;

function normalizeText(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00a0/g, ' ');
}

function normalizeForMatch(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function squeezeSpace(value) {
  return normalizeText(value).replace(/[ \t]+/g, ' ').trim();
}

function countWords(value) {
  const matches = normalizeText(value).match(/[A-Za-z0-9]+/g);
  return matches ? matches.length : 0;
}

function makeExcerpt(text) {
  const clean = squeezeSpace(text);
  if (clean.length <= EXCERPT_LENGTH) return clean;
  return `${clean.slice(0, EXCERPT_LENGTH - 3).trimEnd()}...`;
}

function isListStart(line) {
  return /^\s*(?:(?:section|article|clause)\s+)?\d+(?:\.\d+)+\s+/i.test(line)
    || /^\s*(?:(?:section|article|clause)\s+)?(?:\d+|[ivxlcdm]+|[a-z])(?:[\.\):]| - )\s+|^\s*(?:[-*•▪◦])\s+/i.test(line);
}

function markerFromLine(line) {
  const decimal = line.match(/^\s*((?:(?:section|article|clause)\s+)?\d+(?:\.\d+)+)\s+/i);
  const match = decimal || line.match(/^\s*((?:(?:section|article|clause)\s+)?(?:\d+|[ivxlcdm]+|[a-z]))(?:[\.\):]| - )\s+/i);
  if (!match) return null;
  return match[1].replace(/^(?:section|article|clause)\s+/i, '').trim();
}

function stripListMarker(line) {
  return line
    .replace(/^\s*(?:(?:section|article|clause)\s+)?\d+(?:\.\d+)+\s+/i, '')
    .replace(/^\s*(?:(?:section|article|clause)\s+)?(?:\d+|[ivxlcdm]+|[a-z])(?:[\.\):]| - )\s+/i, '')
    .replace(/^\s*(?:[-*•▪◦])\s+/, '')
    .trim();
}

function looksLikeHeading(text) {
  const clean = squeezeSpace(text).replace(/:$/, '');
  if (!clean || countWords(clean) > HEADING_MAX_WORDS) return false;
  if (/^(?:section|article|clause)\s+\S+/i.test(clean) && clean.length < 70) return true;
  if (/^[A-Z0-9 '&,\-/()]+$/.test(clean) && /[A-Z]/.test(clean)) return true;
  return /:$/.test(squeezeSpace(text)) && countWords(clean) <= 8;
}

function splitSentences(text) {
  const clean = squeezeSpace(text);
  if (!clean) return [];
  // Split only at the space between two sentences, so no text is ever left out.
  return clean.split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/);
}

function splitLongParagraph(text) {
  const sentences = splitSentences(text);
  if (sentences.length <= 1) return [squeezeSpace(text)];
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    const next = current ? `${current} ${sentence}` : sentence;
    if (current && next.length > 420) {
      chunks.push(current);
      current = sentence;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function duplicateMarkerSuffix(value) {
  let remaining = value;
  let suffix = '';
  while (remaining > 0) {
    remaining -= 1;
    suffix = String.fromCharCode(97 + (remaining % 26)) + suffix;
    remaining = Math.floor(remaining / 26);
  }
  return suffix;
}

export function parseClauses(input) {
  const text = normalizeText(input);
  if (!text.trim()) return [];

  const lines = text.split('\n');
  const rawChunks = [];
  let current = [];
  let currentMarker = null;
  let startLine = 1;

  function flush(endLine) {
    const joined = current.map((line) => line.trim()).filter(Boolean).join(' ');
    if (!joined) {
      current = [];
      currentMarker = null;
      return;
    }
    rawChunks.push({
      marker: currentMarker,
      text: squeezeSpace(joined),
      startLine,
      endLine
    });
    current = [];
    currentMarker = null;
  }

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    if (!line.trim()) {
      flush(lineNumber - 1);
      return;
    }
    if (isListStart(line)) {
      flush(lineNumber - 1);
      currentMarker = markerFromLine(line);
      startLine = lineNumber;
      current = [stripListMarker(line)];
      return;
    }
    if (!current.length) startLine = lineNumber;
    current.push(line);
  });
  flush(lines.length);

  const clauses = [];
  let ordinal = 0;
  let generatedNumber = 0;
  let currentSection = '';
  const explicitNumbers = new Set(rawChunks.map((chunk) => chunk.marker).filter(Boolean));
  const markerOccurrences = new Map();

  for (const chunk of rawChunks) {
    const pieces = chunk.marker ? [chunk.text] : splitLongParagraph(chunk.text);
    let lineCursor = chunk.startLine;
    for (const piece of pieces) {
      const clean = squeezeSpace(piece);
      if (!clean) continue;
      ordinal += 1;
      const heading = looksLikeHeading(clean);
      if (heading) currentSection = clean.replace(/:$/, '');
      let number = chunk.marker || '';
      if (chunk.marker) {
        const occurrence = (markerOccurrences.get(chunk.marker) || 0) + 1;
        markerOccurrences.set(chunk.marker, occurrence);
        if (occurrence > 1) number = `${chunk.marker}${duplicateMarkerSuffix(occurrence - 1)}`;
      } else if (!heading) {
        do {
          generatedNumber += 1;
        } while (explicitNumbers.has(String(generatedNumber)));
        number = String(generatedNumber);
      }
      const endLine = pieces.length > 1
        ? Math.min(chunk.endLine, lineCursor + Math.max(0, Math.ceil(clean.length / 110) - 1))
        : chunk.endLine;
      clauses.push({
        id: `c${ordinal}`,
        ordinal,
        number,
        text: clean,
        role: heading ? 'heading' : 'clause',
        section: heading ? '' : currentSection,
        startLine: lineCursor,
        endLine
      });
      lineCursor = endLine + 1;
    }
  }

  return clauses;
}

function testAny(text, patterns) {
  return patterns.some((pattern) => pattern.test(text));
}

function rule(id, category, severity, title, explanation, recommendation, patterns, options = {}) {
  return {
    id,
    category,
    severity,
    title,
    explanation,
    recommendation,
    patterns,
    requiresAll: options.requiresAll || null,
    minimumMatches: options.minimumMatches || 1
  };
}

export const RULES = Object.freeze([
  rule(
    'age-18-plus',
    'eligibility',
    'critical',
    'Adult-only age gate',
    'This clause requires participants to be at least 18 years old, so a student under 18 cannot enter as a participant.',
    'Do not rely on a workaround. Ask whether a parent or another adult is the legal entrant, and get the organizer answer in writing before entering.',
    [/\b(?:18|eighteen)\s*\+(?=\s|$|[.,;:])/i, /\b(?:18|eighteen)\s+(?:years?|yrs?)\s+(?:of\s+age\s+)?or\s+older\b/i, /\b(?:18|eighteen)\s+or\s+older\b/i, /\b(?:at least|minimum of|minimum age(?:\s+of)?|aged?)\s+(?:18|eighteen)\s+(?:years?|yrs?)(?:\s+old)?\b/i, /\bmust be\s+(?:18|eighteen)\s+(?:years?|yrs?)(?:\s+of\s+age|\s+old)?\b/i]
  ),
  rule(
    'age-minimum-general',
    'eligibility',
    'high',
    'Minimum age requirement',
    'This clause sets a minimum age. A student below that age is blocked even when the rest of the rules look friendly.',
    'Compare the stated age with the student age on the entry date, not the submission deadline, unless the rules say otherwise.',
    [/\b(?:at least|minimum of|minimum age(?:\s+of)?|aged?|must be)\s+(?:1[4-7]|19|[2-9]\d)\s+(?:years?|yrs?)(?:\s+old)?\b/i, /\b(?:1[4-7]|19|[2-9]\d)\s*\+\s*(?:years?\s+old|years?\s+of\s+age)?\b/i, /\bages?\s+(?:1[4-7]|19|[2-9]\d)\s*(?:to|-)\s*\d{1,2}\b/i]
  ),
  rule(
    'age-13-plus',
    'eligibility',
    'low',
    'Teen eligibility floor',
    'This clause allows participants who are 13 or older, which usually means a teenager meets the age floor.',
    'Keep checking for parent consent, school status, geography, and team rules before treating the student as eligible.',
    [/\b(?:13|thirteen)\s*\+(?=\s|$|[.,;:])/i, /\b(?:13|thirteen)\s+(?:years?|yrs?)\s+(?:of\s+age\s+)?or\s+older\b/i, /\b(?:13|thirteen)\s+or\s+older\b/i, /\bages?\s+(?:13|thirteen)\s*(?:to|-)\s*(?:1[4-7])\b/i, /\b(?:at least|minimum of|minimum age(?:\s+of)?|aged?|must be)\s+(?:13|thirteen)\s+(?:years?|yrs?)(?:\s+old)?\b/i]
  ),
  rule(
    'parental-consent',
    'eligibility',
    'medium',
    'Parent or guardian consent',
    'This clause makes a parent or guardian part of the legal permission process for a minor.',
    'Have the parent or guardian read the same document and complete every consent step before the student starts work.',
    [/\b(?:parent|legal guardian|guardian)\b[^.!?]{0,120}\b(?:consent|permission|approval|agree|supervis)/i, /\b(?:consent|permission|approval)\b[^.!?]{0,120}\b(?:parent|legal guardian|guardian)\b/i, /\bunder\s+(?:18|eighteen)\b[^.!?]{0,120}\b(?:parent|guardian|consent|permission)/i]
  ),
  rule(
    'geographic-restriction',
    'eligibility',
    'medium',
    'Geographic restriction',
    'This clause limits eligibility by country, state, province, or another location. Location can decide the entry even when age and skill requirements are met.',
    'Check the full eligible geography list and any exclusions before investing time. Save a copy of the exact language.',
    [/\b(?:residents?|citizens?|nationals?)\s+of\b/i, /\b(?:open only|limited|restricted)\s+to\s+(?:legal\s+)?residents?\b/i, /\bvoid where prohibited\b/i, /\bexcept where prohibited\b/i, /\bnot open to residents?\b/i, /\b(?:[Ee]ntries|[Ee]ntrants|[Pp]articipants|[Ss]ubmissions)\s+from\s+(?:the\s+)?(?:(?:state|province|country|territory|city)\s+of\s+)?[A-Z][^.!?]{0,100}\b(?:not eligible|ineligible|excluded|prohibited)\b/, /\b(?:eligible|participation)\s+(?:countries|jurisdictions|territories)\b/i]
  ),
  rule(
    'team-size-cap',
    'eligibility',
    'low',
    'Team size cap',
    'This clause caps the number of people allowed on one team. A solo entry is usually still possible when the rules say teams may have up to a maximum size.',
    'Count every contributor before forming the team, including people who join after work starts.',
    [/\bteams?\s+(?:of|with)\s+(?:up to|no more than|a maximum of|at most)\s+\d+\b/i, /\bteam size\s+(?:is|of|up to|may not exceed|cannot exceed)\s+\d+\b/i, /\bmaximum\s+(?:of\s+)?\d+\s+(?:people|members|participants|students)\s+per\s+team\b/i]
  ),
  rule(
    'team-required',
    'eligibility',
    'medium',
    'Solo entry may not count',
    'This clause suggests a team is required or that individual entries are not accepted.',
    'Confirm whether a one-person team is valid before relying on solo eligibility.',
    [/\bmust participate\s+(?:as|in)\s+(?:a\s+)?teams?\b/i, /\bteams?\s+must\s+(?:have|include|contain)\s+at least\s+(?:two|2)\b/i, /\bno\s+(?:individual|solo)\s+(?:entries|participants|submissions)\b/i, /\bindividual\s+(?:entries|participation)\s+(?:are|is)\s+not\s+(?:allowed|permitted|accepted)\b/i]
  ),
  rule(
    'solo-allowed',
    'eligibility',
    'low',
    'Solo participation is mentioned',
    'This clause expressly mentions individual or solo participation, which is helpful evidence when judging a one-person entry.',
    'Save the exact line in case the organizer later questions whether solo entries were allowed.',
    [/\bsolo\s+(?:participants?|entries|submissions|hackers?)\s+(?:are|is)\s+(?:allowed|permitted|welcome|accepted)\b/i, /\bindividual\s+(?:participants?|entries|submissions)\s+(?:are|is)\s+(?:allowed|permitted|welcome|accepted)\b/i, /\bparticipate\s+(?:solo|individually|alone)\b/i]
  ),
  rule(
    'student-status-required',
    'eligibility',
    'low',
    'Student status requirement',
    'This clause ties eligibility to enrollment or student status.',
    'Check which school levels count and whether proof of enrollment must be uploaded.',
    [/\bmust be\s+(?:a\s+)?(?:currently\s+)?enrolled\b/i, /\b(?:student|students)\s+(?:only|status)\b/i, /\bproof of enrollment\b/i, /\b(?:high school|middle school|college|university)\s+students?\s+(?:only|are eligible)\b/i, /\bopen\s+(?:only\s+)?to\s+(?:high school|middle school|college|university)\s+students?\b/i, /\b(?:students?|participants?|entrants?)\s+in\s+grades?\s+\d{1,2}(?:\s*(?:through|to|-|and|or|,)\s*\d{1,2})*\b/i, /\b(?:open|limited|restricted)\s+(?:only\s+)?to\s+grades?\s+\d{1,2}\b/i, /\bgrades?\s+\d{1,2}(?:\s*(?:through|to|-|and)\s*\d{1,2}|\s+and up)?\s+(?:only|may\s+enter|are\s+eligible(?!\s+for\b))\b/i, /\bmust\s+(?:show|present|provide)\s+(?:a\s+)?(?:current\s+)?(?:school|student)\s+id\b/i]
  ),
  rule(
    'ip-assignment',
    'ownership',
    'critical',
    'Ownership assignment or transfer',
    'This language can move ownership of the project, invention, or intellectual property away from the maker. That is far broader than permission to judge or display the work.',
    'Do not enter until ownership is clear. Ask whether the maker keeps copyright, patent rights, and the right to reuse the project later.',
    [/\b(?:assign|assigns|assigned|assignment|transfer|transfers|transferred|convey|conveys)\b[^.!?]{0,160}\b(?:intellectual property|IP|rights|ownership|title|invention|work|submission|project)\b/i, /\b(?:intellectual property|IP|rights|ownership|title|invention|work|submission|project)\b[^.!?]{0,160}\b(?:assign|assigned|transfer|transferred|belongs? to|becomes?\s+(?:the\s+)?property\s+of)\b/i, /\bwork made for hire\b/i, /\ball right, title, and interest\b/i]
  ),
  rule(
    'broad-perpetual-license',
    'ownership',
    'high',
    'Broad perpetual license',
    'This clause can give the organizer a permanent, worldwide, royalty-free ability to use the project. A limited license for judging is normal; a perpetual commercial license is much broader.',
    'Look for narrow wording tied to judging, publicity, or operation of the contest. Ask whether the license ends and whether it can be sublicensed or sold.',
    [/\bperpetual\b[^.!?]{0,160}\b(?:license|licence|right)\b/i, /\birrevocable\b[^.!?]{0,160}\b(?:license|licence|right)\b/i, /\broyalty-free\b[^.!?]{0,160}\b(?:license|licence|right)\b/i, /\bworldwide\b[^.!?]{0,160}\b(?:license|licence|right)\b[^.!?]{0,120}\b(?:commercialize|exploit|sublicense|sell|profit)/i, /\bsublicensable\b|\bsub-licensable\b/i],
    { minimumMatches: 1 }
  ),
  rule(
    'source-code-grab',
    'ownership',
    'critical',
    'Source code handover',
    'This clause can require source code to be handed over or treated as organizer property. That can expose implementation details long after the event ends.',
    'Check whether only a demonstration link is required, whether the repository can stay private, and who owns every file after judging.',
    [/\bsource code\b[^.!?]{0,180}\b(?:assign|transfer|belongs?|property of|hand over|provide|submit|deliver|surrender)\b/i, /\b(?:assign|transfer|provide|submit|deliver|hand over)\b[^.!?]{0,180}\bsource code\b/i, /\borganizer\s+(?:owns|will own|shall own)\b[^.!?]{0,160}\b(?:code|project|submission)\b/i]
  ),
  rule(
    'mandatory-open-source',
    'ownership',
    'medium',
    'Mandatory public or open-source release',
    'This clause can require the project or hardware design to be public or released under an open license. That may fit the contest, but it changes later commercial choices.',
    'Decide before entering whether the project is meant to stay private, become open source, or use a specific license.',
    [/\bmust\s+(?:be\s+)?open\s*source\b/i, /\breleased?\s+under\s+(?:an?\s+)?(?:open|OSI|Creative Commons|MIT|Apache|GPL)\b/i, /\bpublic\s+(?:repository|repo|source)\b[^.!?]{0,100}\b(?:required|must|shall)\b/i, /\b(?:required|must|shall)\b[^.!?]{0,100}\bpublic\s+(?:repository|repo|source)\b/i]
  ),
  rule(
    'moral-rights-waiver',
    'ownership',
    'high',
    'Moral rights waiver',
    'This clause asks makers to waive rights that can include attribution and objecting to certain changes.',
    'Treat this as a serious ownership term and ask whether attribution is still promised in practice.',
    [/\bmoral rights?\b[^.!?]{0,160}\b(?:waive|waiver|waived|give up|surrender)\b/i, /\b(?:waive|waiver|waived|give up|surrender)\b[^.!?]{0,160}\bmoral rights?\b/i]
  ),
  rule(
    'publicity-likeness-license',
    'ownership',
    'medium',
    'Name, image, or project publicity license',
    'This clause lets the organizer use names, images, or project material for promotion. It can affect privacy and future presentations of the work.',
    'Check whether publicity use is optional, whether minors need separate consent, and whether project details can be hidden.',
    [/\b(?:names?|likenesses?|images?|photographs?|voices?|biographies?|biography)\b[^.!?]{0,160}\b(?:use|publish|display|promot|publicity|advertis)/i, /\b(?:use|publish|display|promot|advertis)\b[^.!?]{0,160}\b(?:names?|likenesses?|images?|photographs?|voices?|biographies?|biography)\b/i]
  ),
  rule(
    'ai-disclosure-required',
    'ai',
    'medium',
    'AI use disclosure',
    'This clause requires disclosure of AI-generated or AI-assisted work. The project can be at risk if the entry hides the tools used to make it.',
    'Keep a simple record of AI tools, prompts, generated assets, and human edits so the disclosure can be accurate.',
    [/\b(?:AI|artificial intelligence|machine learning|generative AI|LLM|large language model)\b[^.!?]{0,180}\b(?:disclos|declare|identify|report|cite|acknowledge)/i, /\b(?:disclos|declare|identify|report|cite|acknowledge)\b[^.!?]{0,180}\b(?:AI|artificial intelligence|machine learning|generative AI|LLM|large language model)\b/i, /\b(?:ChatGPT|Copilot|Gemini|Claude)\b[^.!?]{0,120}\b(?:disclos|declare|cite|acknowledge)/i]
  ),
  rule(
    'ai-use-restriction',
    'ai',
    'high',
    'AI use restriction',
    'This clause restricts or bans AI assistance. Even allowed tools may be limited to narrow parts of the work.',
    'Match every AI-assisted asset and line of code to the exact permission before using it.',
    [/\b(?:AI|artificial intelligence|generative AI|LLM|large language model)\b[^.!?]{0,180}\b(?:prohibited|not allowed|not permitted|banned|forbidden)/i, /\b(?:prohibited|not allowed|not permitted|banned|forbidden)\b[^.!?]{0,180}\b(?:AI|artificial intelligence|generative AI|LLM|large language model)\b/i, /\bmust not\s+(?:use|submit|include|employ)\b[^.!?]{0,160}\b(?:AI|artificial intelligence|generative AI|LLM|large language model)\b/i]
  ),
  rule(
    'built-during-window',
    'ai',
    'medium',
    'Work must be built during the event window',
    'This clause limits how much work can exist before the event starts. Templates, prior projects, and early commits can violate it.',
    'Use public timestamps or a fresh repository, and separate any allowed boilerplate from work made during the window.',
    [/\b(?:built|created|developed|written|made)\b[^.!?]{0,160}\b(?:during|within)\b[^.!?]{0,120}\b(?:hackathon|event|contest|competition|challenge)\b/i, /\b(?:during|within)\s+the\s+(?:hackathon|event|contest|competition|challenge)\s+(?:window|period|time)\b/i, /\bstart(?:ed)?\s+(?:from scratch|fresh)\b/i]
  ),
  rule(
    'preexisting-code-limit',
    'ai',
    'medium',
    'Pre-existing code limits',
    'This clause controls whether older code, templates, libraries, or assets can be reused.',
    'List reused material in the submission and read the exception language before importing a prior project.',
    [/\bpre-existing\s+(?:code|project|work|software|assets?)\b/i, /\bprior\s+(?:code|work|project|submission)\b/i, /\bexisting\s+(?:codebase|project|prototype)\b/i, /\bbefore\s+the\s+(?:hackathon|event|contest)\b[^.!?]{0,160}\b(?:code|work|project|prototype)\b/i]
  ),
  rule(
    'originality-required',
    'ai',
    'low',
    'Original work requirement',
    'This clause requires original work or bars copied material. It is common, but it still matters when using templates, tutorials, or generated assets.',
    'Document sources, licenses, and the human contribution that makes the final work original.',
    [/\boriginal\s+(?:work|creation|submission|project)\b/i, /\bplagiarism\b/i, /\bnot\s+(?:copied|copier|infringe|infringing)\b/i, /\bmust be\s+(?:your|the entrant'?s|the participant'?s)\s+own\b/i]
  ),
  rule(
    'third-party-license-compliance',
    'ai',
    'low',
    'Third-party license compliance',
    'This clause makes the entrant responsible for licenses in libraries, assets, datasets, fonts, or generated material.',
    'Keep a dependency and asset list with licenses so the final submission can be checked quickly.',
    [/\bthird[- ]party\s+(?:code|libraries|assets?|content|materials?|licenses?)\b/i, /\bopen[- ]source\s+licenses?\b/i, /\blicense\s+compliance\b/i, /\b(?:assets?|libraries|datasets?)\b[^.!?]{0,120}\b(?:license|licensed|permission)\b/i]
  ),
  rule(
    'submission-deadline',
    'deadlines',
    'low',
    'Submission deadline',
    'This clause sets a deadline or cutoff. Missing it can end the entry even when the project itself is complete.',
    'Convert the deadline into local time and plan a buffer for uploads, video rendering, and form validation.',
    [/\b(?:deadline|due|submit by|submission window closes?|entries close|closing date)\b/i, /\bmust be submitted\b/i, /\bno later than\b/i]
  ),
  rule(
    'timezone-cutoff',
    'deadlines',
    'low',
    'Timezone-specific cutoff',
    'This clause ties the deadline to a named timezone, which can move the real cutoff by hours.',
    'Convert the time zone with a trusted clock source and save the conversion in the project notes.',
    [/\b(?:ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|PT|PST|PDT|UTC|GMT)\b[^.!?]{0,120}\b(?:deadline|due|submit|close|ends?)\b/i, /\b(?:deadline|due|submit|close|ends?)\b[^.!?]{0,120}\b(?:ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|PT|PST|PDT|UTC|GMT)\b/i]
  ),
  rule(
    'late-or-disqualification',
    'deadlines',
    'medium',
    'Late entry or disqualification consequence',
    'This clause gives the organizer power to reject or disqualify entries. Some discretion is normal, but broad language can erase work without appeal.',
    'Follow objective requirements exactly and keep proof of submission time, required fields, and final links.',
    [/\bdisqualif/i, /\blate\s+(?:entries|submissions)\s+(?:will|may|are)\s+(?:not\s+be\s+)?(?:accepted|considered|rejected)\b/i, /\breject\s+(?:any|late|incomplete)\s+(?:entries|submissions)\b/i]
  ),
  rule(
    'binding-arbitration',
    'legal',
    'high',
    'Binding arbitration',
    'This clause can move disputes out of court and into private arbitration. It changes cost, procedure, and appeal rights.',
    'A parent or guardian should read the dispute section closely before agreeing for a minor.',
    [/\bbinding arbitration\b/i, /\barbitrat(?:e|ion)\b[^.!?]{0,140}\b(?:dispute|claim|controversy)/i, /\b(?:dispute|claim|controversy)\b[^.!?]{0,140}\barbitrat(?:e|ion)\b/i]
  ),
  rule(
    'class-or-jury-waiver',
    'legal',
    'critical',
    'Class action or jury waiver',
    'This clause can waive the ability to join a class action or use a jury trial. That is a major litigation rights tradeoff.',
    'Treat this as a serious legal term. Do not assume a minor can be bound without review by a parent or guardian.',
    [/\bclass action\b[^.!?]{0,160}\b(?:waive|waived|waiving|waiver|release|released|releasing|give up|forgo)/i, /\b(?:waive|waived|waiving|waiver|release|released|releasing|give up|forgo)\b[^.!?]{0,160}\bclass action\b/i, /\bjury trial\b[^.!?]{0,160}\b(?:waive|waived|waiving|waiver|release|released|releasing|give up|forgo)/i, /\b(?:waive|waived|waiving|waiver|release|released|releasing|give up|forgo)\b[^.!?]{0,160}\bjury trial\b/i]
  ),
  rule(
    'indemnity-or-release',
    'legal',
    'high',
    'Indemnity, release, or hold harmless',
    'This clause can make the entrant responsible for claims or release the organizer from responsibility. It can shift significant cost to the participant.',
    'A parent or guardian should review the scope, especially for minors, physical hardware, travel, or public events.',
    [/\bindemnif/i, /\bhold harmless\b/i, /\brelease\b[^.!?]{0,180}\b(?:liability|claims?|damages?)/i, /\bwaive\b[^.!?]{0,180}\b(?:liability|claims?|damages?)/i]
  ),
  rule(
    'liability-limitation',
    'legal',
    'medium',
    'Liability limitation',
    'This clause limits what the organizer or service provider must pay if something goes wrong.',
    'Read it beside any indemnity clause. A liability cap plus a broad indemnity can be a one-sided combination.',
    [/\blimit(?:ation|ed)?\s+of\s+liability\b/i, /\bnot liable\b/i, /\bmaximum liability\b/i, /\bconsequential\s+damages\b/i]
  ),
  rule(
    'governing-law-or-venue',
    'legal',
    'low',
    'Governing law or venue',
    'This clause chooses which location law and courts control disputes. It can make defending or bringing a claim harder.',
    'Note the jurisdiction and compare it with mandatory arbitration language.',
    [/\bgoverning law\b/i, /\bvenue\b[^.!?]{0,120}\b(?:courts?|jurisdiction)/i, /\bcourts?\s+of\b/i, /\bjurisdiction\s+of\b/i]
  ),
  rule(
    'privacy-data-use',
    'legal',
    'medium',
    'Personal data use',
    'This clause describes collection or use of personal information. For a minor, even routine data collection deserves care.',
    'Check what data is required, whether accounts are public, and how deletion or correction requests work.',
    [/\bpersonal\s+(?:data|information)\b/i, /\bprivacy policy\b/i, /\bcollect\b[^.!?]{0,140}\b(?:data|information)/i, /\bshare\b[^.!?]{0,140}\b(?:personal\s+)?(?:data|information)\b/i]
  ),
  rule(
    'entry-fee-or-purchase',
    'fees',
    'high',
    'Entry fee or purchase requirement',
    'This clause can require payment or a purchase to participate. It can also signal a contest structure that needs closer review.',
    'Check the total cost, refund terms, taxes, and whether payment is required before judging or prizes.',
    [/\bentry fee\b/i, /\bfee\s+to\s+(?:enter|participate|submit)\b/i, /(?<!no\s)purchase\s+(?:is\s+)?required\b/i, /\bpayment\s+(?:is\s+)?required\s+to\s+(?:enter|participate|submit)\b/i, /\bsubmission fee\b/i]
  ),
  rule(
    'auto-renewal',
    'fees',
    'high',
    'Automatic renewal',
    'This clause renews a paid plan or subscription automatically unless cancelled in time.',
    'Record the renewal date and cancellation deadline before entering payment details.',
    [/\bauto(?:matic|-)?renew/i, /\brenew(?:s|ed)?\s+automatically\b/i, /\bautomatically\s+renew/i, /\buntil\s+you\s+cancel\b/i, /\brecurring\s+(?:billing|subscription|payment)/i]
  ),
  rule(
    'cancellation-or-refund-limit',
    'fees',
    'medium',
    'Cancellation or refund limit',
    'This clause limits cancellation rights or refunds. The important part is often the notice window rather than the headline cancellation promise.',
    'Check whether cancellation must happen before renewal, whether fees continue, and whether refunds are excluded.',
    [/\bcancel(?:lation)?\b[^.!?]{0,180}\b(?:fee|penalty|notice|before|prior|no refund|non-refundable)/i, /\bno\s+refunds?\b/i, /\bnon-refundable\b/i, /\brefund\b[^.!?]{0,140}\b(?:not|no|exclude|unavailable)/i]
  ),
  rule(
    'hidden-or-variable-fees',
    'fees',
    'medium',
    'Variable or hidden fees',
    'This clause lets charges change with usage, taxes, add-ons, or future pricing. A free tier can stop being free when a limit is crossed.',
    'Check usage caps, overage prices, tax language, and whether paid features are enabled by default.',
    [/\boverage\b/i, /\busage-based\s+(?:fees?|charges?|billing)\b/i, /\badditional\s+(?:fees?|charges?)\b/i, /\btaxes?\b[^.!?]{0,120}\b(?:fees?|charges?|excluded|additional)/i, /\bprices?\s+(?:may|can)\s+change\b/i]
  ),
  rule(
    'free-tier-limits',
    'fees',
    'low',
    'Free-tier usage limits',
    'This clause limits the free plan. It is not automatically unfair, but crossing the limit can cut off service or create charges.',
    'Compare project needs with storage, bandwidth, seats, requests, and commercial-use limits.',
    [/\bfree\s+(?:tier|plan|account)\b[^.!?]{0,160}\b(?:limit|cap|quota|restriction)/i, /\b(?:limit|cap|quota|restriction)\b[^.!?]{0,160}\bfree\s+(?:tier|plan|account)\b/i, /\bfair use\s+(?:limit|policy|cap)\b/i]
  )
]);

function resetRegex(regex) {
  regex.lastIndex = 0;
}

function ruleMatches(ruleDefinition, text) {
  let count = 0;
  let firstMatch = null;
  for (const pattern of ruleDefinition.patterns) {
    resetRegex(pattern);
    const match = pattern.exec(text);
    if (match) {
      count += 1;
      if (!firstMatch) firstMatch = match;
    }
  }
  if (ruleDefinition.requiresAll) {
    const hasAll = ruleDefinition.requiresAll.every((pattern) => {
      resetRegex(pattern);
      return pattern.test(text);
    });
    if (!hasAll) return null;
  }
  if (count < ruleDefinition.minimumMatches) return null;
  return firstMatch || { index: 0 };
}

export function scanClause(clause) {
  if (!clause || clause.role === 'heading') return [];
  const text = normalizeText(clause.text);
  const findings = [];
  for (const ruleDefinition of RULES) {
    const match = ruleMatches(ruleDefinition, text);
    if (!match) continue;
    findings.push({
      id: `${clause.id}-${ruleDefinition.id}`,
      ruleId: ruleDefinition.id,
      clauseId: clause.id,
      clauseNumber: clause.number,
      section: clause.section || '',
      category: ruleDefinition.category,
      categoryLabel: CATEGORIES[ruleDefinition.category],
      severity: ruleDefinition.severity,
      title: ruleDefinition.title,
      explanation: ruleDefinition.explanation,
      recommendation: ruleDefinition.recommendation,
      excerpt: makeExcerpt(text),
      match: match[0] ? makeExcerpt(match[0]) : ''
    });
  }
  return findings;
}

function emptySeverityBreakdown() {
  return Object.fromEntries(SEVERITY_ORDER.map((severity) => [severity, 0]));
}

function emptyCategoryBreakdown() {
  return Object.fromEntries(CATEGORY_ORDER.map((category) => [category, {
    count: 0,
    weight: 0,
    highestSeverity: 'none'
  }]));
}

function severityRank(severity) {
  const rank = SEVERITY_ORDER.indexOf(severity);
  return rank === -1 ? SEVERITY_ORDER.length : rank;
}

export function computeRiskScore(findings) {
  const byRule = new Map();
  for (const finding of findings || []) {
    const weight = SEVERITY_WEIGHTS[finding.severity] || 0;
    const current = byRule.get(finding.ruleId) || { count: 0, maxWeight: 0, category: finding.category };
    current.count += 1;
    current.maxWeight = Math.max(current.maxWeight, weight);
    current.category = finding.category;
    byRule.set(finding.ruleId, current);
  }

  const byCategory = new Map();
  for (const entry of byRule.values()) {
    const contribution = entry.maxWeight + Math.min(6, Math.max(0, entry.count - 1) * 2);
    if (!byCategory.has(entry.category)) byCategory.set(entry.category, []);
    byCategory.get(entry.category).push(contribution);
  }

  let score = 0;
  for (const contributions of byCategory.values()) {
    contributions.sort((a, b) => b - a);
    const primary = contributions[0] || 0;
    const supporting = contributions.slice(1).reduce((sum, value) => sum + value, 0) * 0.2;
    score += primary + supporting;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

function breakdownFindings(findings) {
  const severityBreakdown = emptySeverityBreakdown();
  const categoryBreakdown = emptyCategoryBreakdown();
  for (const finding of findings) {
    severityBreakdown[finding.severity] += 1;
    const category = categoryBreakdown[finding.category];
    category.count += 1;
    category.weight += SEVERITY_WEIGHTS[finding.severity] || 0;
    if (category.highestSeverity === 'none' || severityRank(finding.severity) < severityRank(category.highestSeverity)) {
      category.highestSeverity = finding.severity;
    }
  }
  return { severityBreakdown, categoryBreakdown };
}

function extractAges(text) {
  const ages = [];
  const patterns = [
    /\b(?:at least|minimum of|minimum age(?:\s+of)?|aged?|must be|participants? must be|entrants? must be)\s+(\d{1,2})\s+(?:years?|yrs?)(?:\s+old)?\b/gi,
    /\b(\d{1,2})\s*\+(?=\s|$|[.,;:])/gi,
    /\b(\d{1,2})\s+(?:years?|yrs?)\s+(?:of\s+age\s+)?or\s+older\b/gi,
    /\b(\d{1,2})\s+or\s+older\b/gi,
    /\bages?\s+(\d{1,2})\s*(?:to|-)\s*\d{1,2}\b/gi,
    /\b(?:at least|minimum of|minimum age(?:\s+of)?|aged?|must be)\s+(thirteen|fourteen|fifteen|sixteen|seventeen|eighteen)\s+(?:years?|yrs?)(?:\s+old)?\b/gi
  ];
  const words = {
    thirteen: 13,
    fourteen: 14,
    fifteen: 15,
    sixteen: 16,
    seventeen: 17,
    eighteen: 18
  };
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const raw = String(match[1]).toLowerCase();
      const age = /^\d+$/.test(raw) ? Number(raw) : words[raw];
      if (age >= 10 && age <= 99) ages.push(age);
    }
  }
  return [...new Set(ages)].sort((a, b) => a - b);
}

// This is deliberately separate from extractAges. It is a review guard, not a
// new age parser: an uncertain adult mention can ask for a human read, but can
// never create a BLOCKED verdict.
const ADULT_NUMBER_TOKEN_SOURCE = '(?:(?:18|19|20|21)(?:st|nd|rd|th)?|twenty[- ]one|twenty[- ]first|eighteenth|nineteenth|twentieth|eighteen|nineteen|twenty)';
const ADULT_NUMBER_PHRASE_SOURCE = `${ADULT_NUMBER_TOKEN_SOURCE}(?:\\s*\\(\\s*${ADULT_NUMBER_TOKEN_SOURCE}\\s*\\))?`;
const ADULT_MENTION_PATTERN = new RegExp(
  `\\b${ADULT_NUMBER_TOKEN_SOURCE}\\b|\\b${ADULT_NUMBER_TOKEN_SOURCE}\\s*(?:yrs?|years?|plus)\\b|\\b(?:adults?|minors?|majority)\\b|\\b(?:legal|lawful|full)\\s+(?:drinking\\s+|gambling\\s+)?age\\b|\\b(?:18|19|21)(?:s|yo)\\b|\\b(?:2[2-9])\\s+(?:and|or)\\s+(?:over|older)\\b|\\bborn\\s+(?:on\\s+or\\s+)?before\\b|\\b(?:over|least)\\s+2[2-9]\\b`,
  'i'
);
const ADULT_OLDER_THAN_SEVENTEEN_PATTERN = /\bolder\s+than\s+(?:17|seventeen)\b/i;
const ADULT_UPPER_SEVENTEEN_PATTERN = /\b(?:no\s+older\s+than|not\s+older\s+than|no\s+one\s+older\s+than|must\s+not\s+be\s+older\s+than|up\s+to)\s+(?:17|seventeen)\b/gi;
const ADULT_LEGAL_CONSENT_PATTERN = /\b(?:legal\s+age|age)\s+of\s+consent(?:\s+is\s+\d{1,2})?\b/gi;
const ADULT_MONEY_PATTERN = new RegExp(
  `(?:[$€£¥]\\s*${ADULT_NUMBER_PHRASE_SOURCE}(?=$|[^a-z0-9])|\\b${ADULT_NUMBER_PHRASE_SOURCE}\\s*(?:dollars?|usd|eur|gbp|pounds?|euros?)\\b|\\b(?:usd|eur|gbp)\\s*${ADULT_NUMBER_PHRASE_SOURCE}(?=$|[^a-z0-9]))`,
  'gi'
);
const MONTH_SOURCE = '(?:january|february|march|april|may|june|july|august|september|october|november|december)';
const ADULT_DATE_PATTERNS = [
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/gi,
  /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/gi,
  new RegExp(`\\b${MONTH_SOURCE}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,?\\s*\\d{4})?\\b`, 'gi'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_SOURCE}(?:\\s*,?\\s*\\d{4})?\\b`, 'gi')
];
const ADULT_CLOCK_PATTERN = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/gi;
const ADULT_PERCENT_PATTERN = /\b\d{1,3}(?:\.\d+)?\s*(?:%|percent|percentage)(?=$|[^a-z0-9])/gi;
const ADULT_DECIMAL_PATTERN = /\b\d+\.\d+\b/gi;
const ADULT_THOUSANDS_PATTERN = /\b\d{1,3}(?:,\d{3})+\b/gi;
const ADULT_RANGE_PATTERN = new RegExp(
  `\\b(\\d{1,2}|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|twenty[- ]one)(?:\\s*\\(\\s*\\d{1,2}\\s*\\))?\\s*(?:to|through|-|and)\\s*(${ADULT_NUMBER_PHRASE_SOURCE})(?=$|[^a-z0-9])`,
  'gi'
);
const ADULT_UPPER_LIMIT_PATTERN = new RegExp(
  `\\b(?:no\\s+older\\s+than|not\\s+older\\s+than|up\\s+to|must\\s+not\\s+(?:be\\s+over|exceed|have\\s+reached)|no\\s+one\\s+over)\\s+(?:the\\s+age\\s+of\\s+)?${ADULT_NUMBER_PHRASE_SOURCE}(?=$|[^a-z0-9])`,
  'gi'
);
const ADULT_CONSENT_UNDER_PATTERN = new RegExp(
  `\\b(?:under|younger\\s+than|less\\s+than|not\\s+yet\\s+reached)\\s+(?:the\\s+age\\s+of\\s+)?${ADULT_NUMBER_PHRASE_SOURCE}(?=$|[^a-z0-9])`,
  'gi'
);
const ADULT_CONSENT_MAJORITY_PATTERN = /\b(?:under|below|younger\s+than)\s+(?:the\s+)?(?:age\s+of\s+(?:legal\s+)?majority|legal\s+age|lawful\s+age|full\s+age)\b|\bminors?\s+under\s+(?:the\s+)?legal\s+age\b/gi;
const ADULT_EXPERIENCE_PATTERN = new RegExp(
  `\\b${ADULT_NUMBER_PHRASE_SOURCE}\\s+(?:years?|yrs?)\\s+of\\s+experience\\b`,
  'gi'
);
const PLAIN_THING_SOURCE = '(?:days?|months?|weeks?|hours?|minutes?|seconds?|words?|pages?|mb|gb|tb|photos?|images?|members?|points?|winners?|prizes?|packages?|entries|countries|country|students?|people|persons?|participants?|entrants?|finalists?|signatures?|visitors?|zones?|thousand|million|hundred|teams?|projects?|submissions?|forms?|requests?|seats?)';
const ADULT_PLAIN_UNIT_PATTERN = new RegExp(
  `(?<!\\bover[\\s-])\\b${ADULT_NUMBER_PHRASE_SOURCE}\\s+(?!upon\\b|before\\b|after\\b|by\\b|when\\b|as\\b|at\\b|on\\b|in\\b|to\\b|for\\b|of\\b)${PLAIN_THING_SOURCE}\\b`,
  'gi'
);
const RANGE_LOWER_WORDS = {
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20
};

function maskDateForAdultReview(match) {
  // Keep only number then modal may, as in "18 may enter", not month-first dates.
  if (/^\d{1,2}(?:st|nd|rd|th)?\s+may\b/i.test(match) && !/\b\d{4}\b/.test(match)) return match;
  return ' ';
}

function hasAdultMentionForReview(sentence) {
  let rest = normalizeText(sentence)
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ');
  if (!ADULT_MENTION_PATTERN.test(rest) && !ADULT_OLDER_THAN_SEVENTEEN_PATTERN.test(rest)) return false;
  rest = rest.replace(ADULT_LEGAL_CONSENT_PATTERN, ' ');
  rest = rest.replace(ADULT_MONEY_PATTERN, ' ');
  for (const pattern of ADULT_DATE_PATTERNS) rest = rest.replace(pattern, maskDateForAdultReview);
  rest = rest.replace(ADULT_CLOCK_PATTERN, ' ');
  rest = rest.replace(ADULT_PERCENT_PATTERN, ' ');
  rest = rest.replace(ADULT_DECIMAL_PATTERN, ' ');
  rest = rest.replace(ADULT_THOUSANDS_PATTERN, ' ');
  rest = rest.replace(ADULT_RANGE_PATTERN, (match, lower) => {
    const digits = String(lower).match(/\d{1,2}/);
    const word = String(lower).toLowerCase().match(/thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty/);
    const value = digits ? Number(digits[0]) : RANGE_LOWER_WORDS[word ? word[0] : ''] ?? 99;
    return value < 18 ? ' ' : match;
  });
  rest = rest.replace(ADULT_UPPER_LIMIT_PATTERN, ' ');
  rest = rest.replace(ADULT_UPPER_SEVENTEEN_PATTERN, ' ');
  if (/\b(?:parent|parental|guardian|consent|permission|approval|agree)\b/i.test(rest) && !/\b(?:not|no|never|cannot|ineligible|disqualified|even|regardless|prohibited|barred|excluded)\b|n't\b/i.test(rest)) {
    rest = rest.replace(ADULT_CONSENT_UNDER_PATTERN, ' ');
    rest = rest.replace(ADULT_CONSENT_MAJORITY_PATTERN, ' ');
  }
  rest = rest.replace(ADULT_EXPERIENCE_PATTERN, ' ');
  rest = rest.replace(ADULT_PLAIN_UNIT_PATTERN, ' ');
  return ADULT_MENTION_PATTERN.test(rest) || ADULT_OLDER_THAN_SEVENTEEN_PATTERN.test(rest);
}

function findAdultMentionSentence(clauses) {
  for (const clause of clauses || []) {
    const text = squeezeSpace(clause?.text || '');
    if (!text) continue;
    // Numbered clauses can contain several sentences. Split for this guard even
    // when the next sentence starts with a lowercase letter.
    const sentences = text.split(/(?<=[.!?])\s+(?=[A-Za-z0-9"'])/);
    for (const sentence of sentences) {
      if (hasAdultMentionForReview(sentence)) return sentence;
    }
  }
  return '';
}

function makeAdultReviewExcerpt(sentence) {
  const clean = squeezeSpace(sentence);
  if (clean.length <= EXCERPT_LENGTH) return clean;
  let index = clean.search(ADULT_MENTION_PATTERN);
  const olderIndex = clean.search(ADULT_OLDER_THAN_SEVENTEEN_PATTERN);
  if (olderIndex >= 0 && (index < 0 || olderIndex < index)) index = olderIndex;
  if (index < 0) index = 0;
  const width = EXCERPT_LENGTH - 6;
  const start = Math.max(0, Math.min(Math.max(0, index - 80), clean.length - width));
  const end = Math.min(clean.length, start + width);
  return `${start > 0 ? '...' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '...' : ''}`;
}

export function determineEligibility(clauses, findings) {
  const text = normalizeText((clauses || []).map((clause) => clause.text).join('\n')).toLowerCase();
  const ages = extractAges(text);
  const minimumAge = ages.length ? ages[0] : null;
  const maximumMentionedAge = ages.length ? ages[ages.length - 1] : null;
  const hasRule = (ruleId) => (findings || []).some((finding) => finding.ruleId === ruleId);
  const parentalConsent = hasRule('parental-consent') || /under\s+(?:18|eighteen)/i.test(text) && /(?:parent|guardian|consent|permission)/i.test(text);
  const geographicRestriction = hasRule('geographic-restriction');
  const teamRequired = hasRule('team-required');
  const soloAllowed = hasRule('solo-allowed') || /\bsolo\b/i.test(text) && /(?:allowed|permitted|welcome|accepted)/i.test(text);
  const studentRequired = hasRule('student-status-required');
  const youthSchoolWelcome = /\b(?:high school|middle school)\s+students?\s+(?:are\s+)?welcome\b|\bwelcomes?\s+(?:high school|middle school)\s+students?\b/i.test(text);

  const factors = {
    minimumAge,
    maximumMentionedAge,
    parentalConsent,
    geographicRestriction,
    teamRequired,
    soloAllowed,
    studentRequired
  };

  // Ages on both sides of 18 cannot be told apart by this tool: one of them may
  // belong to a parent, a mentor, or a prize. That case always needs a human read
  // and never answers eligible, consent, or blocked.
  const mixedAges = ages.length >= 2 && minimumAge < 18 && maximumMentionedAge >= 18;
  // One age is simply that age, as in the published version. Several ages on the
  // same side of 18 follow the strictest one.
  const controllingAge = maximumMentionedAge;

  let verdict = 'REVIEW NEEDED';
  let confidence = 'low';
  let leadReason = '';
  if (mixedAges) {
    verdict = 'REVIEW NEEDED';
    confidence = 'medium';
    leadReason = `Ages ${ages.join(' and ')} were found. If they are meant for the same entrants, they may contradict each other. One may instead be for a parent, a mentor, or a prize rather than for the entrant, so the sentences have to be read.`;
  } else if (controllingAge !== null && controllingAge >= 18) {
    verdict = 'BLOCKED: 18+';
    confidence = 'high';
    leadReason = 'An adult-only age gate blocks participants under 18.';
  } else if (controllingAge !== null && controllingAge > 13) {
    verdict = `CHECK AGE: ${controllingAge}+`;
    confidence = 'medium';
    leadReason = `The minimum age of ${controllingAge} blocks younger participants. Compare it with the entrant's age.${parentalConsent ? ' Consent language must also be satisfied.' : ''}`;
  } else if (teamRequired || geographicRestriction) {
    verdict = 'REVIEW NEEDED';
    confidence = 'medium';
    leadReason = parentalConsent
      ? 'Consent language is present, but a team or geography rule still controls the answer.'
      : 'No age block was found, but a team or geography rule still controls the answer.';
  } else if (studentRequired) {
    verdict = 'REVIEW NEEDED';
    confidence = 'medium';
    leadReason = 'Student enrollment or status language is present, so eligibility needs a manual check.';
  } else if (parentalConsent) {
    verdict = 'PARENTAL CONSENT NEEDED';
    confidence = controllingAge !== null && controllingAge <= 13 ? 'high' : 'medium';
    leadReason = controllingAge !== null
      ? 'The age floor does not block most teenagers, but consent language must be satisfied.'
      : 'No age block was found, but consent language must be satisfied.';
  } else if (controllingAge !== null && controllingAge <= 13) {
    verdict = 'ELIGIBLE FOR TEEN SOLO';
    confidence = 'high';
    leadReason = 'The explicit age floor allows most teenagers and no solo or geography block was detected.';
  }

  // A lenient verdict or a CHECK AGE can ask for a human read here. The quoted
  // sentence resolves an adult mention the age parser did not understand, and no
  // input can reach BLOCKED through this guard.
  if (verdict.startsWith('CHECK AGE') || verdict === 'ELIGIBLE FOR TEEN SOLO' || verdict === 'PARENTAL CONSENT NEEDED') {
    const adultSentence = findAdultMentionSentence(clauses);
    if (adultSentence) {
      verdict = 'REVIEW NEEDED';
      confidence = 'medium';
      leadReason = `Adult age wording was not understood. The sentence "${makeAdultReviewExcerpt(adultSentence)}" may mean adults only, so read it.`;
    }
  }

  const reasons = [];
  if (leadReason) reasons.push(leadReason);
  if (!mixedAges) {
    if (ages.length >= 2) {
      reasons.push(`Several ages were found: ${ages.join(' and ')}. The strictest one, ${controllingAge}, counts.`);
    } else if (minimumAge !== null) {
      reasons.push(`The clearest minimum age found is ${minimumAge}.`);
    } else {
      reasons.push('No explicit minimum age was found.');
    }
  }
  if (controllingAge !== null && controllingAge >= 18 && youthSchoolWelcome) reasons.push('Welcome language for high school or middle school students appears beside an adult age gate. Those statements may conflict for students under 18, so read the exact eligibility sentences.');
  if (parentalConsent) reasons.push('Parent or guardian consent language is present.');
  if (geographicRestriction) reasons.push('Location limits are present and must be checked against the exact eligible geography.');
  if (teamRequired) reasons.push('The rules may require a team rather than a solo entry.');
  if (soloAllowed) reasons.push('Solo participation is expressly allowed or welcomed.');
  if (studentRequired) reasons.push('Student enrollment or status language is present and must be checked.');

  return {
    verdict,
    confidence,
    factors,
    reasons
  };
}

function summarizeFindings(analysis) {
  const highest = SEVERITY_ORDER.find((severity) => analysis.severityBreakdown[severity] > 0) || 'none';
  if (!analysis.findings.length) {
    return 'No tracked risk patterns were detected. This is not a clearance; manual review still matters.';
  }
  const categoryCounts = CATEGORY_ORDER
    .filter((category) => analysis.categoryBreakdown[category].count > 0)
    .map((category) => `${CATEGORIES[category]} ${analysis.categoryBreakdown[category].count}`)
    .join(', ');
  const noun = analysis.findings.length === 1 ? 'finding' : 'findings';
  return `${analysis.findings.length} ${noun} across ${categoryCounts}. Highest severity is ${highest}.`;
}

export function analyzeText(input, options = {}) {
  const clauses = parseClauses(input);
  const findings = clauses
    .flatMap((clause) => scanClause(clause))
    .sort((a, b) => a.clauseId.localeCompare(b.clauseId, undefined, { numeric: true })
      || severityRank(a.severity) - severityRank(b.severity)
      || a.ruleId.localeCompare(b.ruleId));
  const riskScore = computeRiskScore(findings);
  const { severityBreakdown, categoryBreakdown } = breakdownFindings(findings);
  const eligibility = determineEligibility(clauses, findings);
  const normalized = normalizeText(input);
  const words = normalized.split('\n').reduce((sum, line) => sum + countWords(stripListMarker(line)), 0);
  const analysis = {
    version: ANALYZER_VERSION,
    engine: 'PolicyLens deterministic rule engine',
    deterministic: true,
    inputStats: {
      characters: normalized.length,
      words,
      lines: normalized.trim() ? normalized.split('\n').length : 0,
      clauses: clauses.length
    },
    eligibility,
    riskScore,
    riskBand: riskScore >= 70 ? 'severe' : riskScore >= 45 ? 'elevated' : riskScore >= 20 ? 'watch' : 'low',
    severityBreakdown,
    categoryBreakdown,
    clauses,
    findings,
    presetId: options.presetId || null
  };
  analysis.summary = summarizeFindings(analysis);
  return analysis;
}

function tokenSet(text) {
  return new Set(normalizeForMatch(text).split(' ').filter((token) => token.length > 1));
}

export function clauseSimilarity(a, b) {
  const left = normalizeForMatch(typeof a === 'string' ? a : a?.text);
  const right = normalizeForMatch(typeof b === 'string' ? b : b?.text);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const leftTokens = tokenSet(left);
  const rightTokens = tokenSet(right);
  if (!leftTokens.size || !rightTokens.size) return 0;
  let intersection = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) intersection += 1;
  }
  const union = leftTokens.size + rightTokens.size - intersection;
  const jaccard = union ? intersection / union : 0;
  const containment = intersection / Math.min(leftTokens.size, rightTokens.size);
  return Number((jaccard * 0.65 + containment * 0.35).toFixed(4));
}

function exactPairKey(clause) {
  return normalizeForMatch(clause.text);
}

export function diffClauses(oldClauses, newClauses) {
  const oldList = [...(oldClauses || [])].sort((a, b) => a.ordinal - b.ordinal);
  const newList = [...(newClauses || [])].sort((a, b) => a.ordinal - b.ordinal);
  const matchedOld = new Set();
  const matchedNew = new Set();
  const matches = [];

  const exactMap = new Map();
  oldList.forEach((clause) => {
    const key = exactPairKey(clause);
    if (!exactMap.has(key)) exactMap.set(key, []);
    exactMap.get(key).push(clause);
  });
  newList.forEach((newClause) => {
    const candidates = exactMap.get(exactPairKey(newClause)) || [];
    const oldClause = candidates.find((candidate) => !matchedOld.has(candidate.id));
    if (oldClause) {
      matchedOld.add(oldClause.id);
      matchedNew.add(newClause.id);
      matches.push({ oldClause, newClause, similarity: 1 });
    }
  });

  const candidates = [];
  for (const oldClause of oldList) {
    if (matchedOld.has(oldClause.id)) continue;
    for (const newClause of newList) {
      if (matchedNew.has(newClause.id)) continue;
      const similarity = clauseSimilarity(oldClause, newClause);
      if (similarity >= 0.52) candidates.push({ oldClause, newClause, similarity });
    }
  }
  candidates.sort((a, b) => b.similarity - a.similarity
    || a.oldClause.ordinal - b.oldClause.ordinal
    || a.newClause.ordinal - b.newClause.ordinal);
  for (const candidate of candidates) {
    if (matchedOld.has(candidate.oldClause.id) || matchedNew.has(candidate.newClause.id)) continue;
    matchedOld.add(candidate.oldClause.id);
    matchedNew.add(candidate.newClause.id);
    matches.push(candidate);
  }

  const rowsInNewOrder = [];
  const matchByNew = new Map(matches.map((match) => [match.newClause.id, match]));
  for (const newClause of newList) {
    const match = matchByNew.get(newClause.id);
    if (!match) {
      rowsInNewOrder.push({ type: 'added', oldClause: null, newClause, similarity: 0 });
    } else {
      rowsInNewOrder.push({
        type: match.similarity === 1 ? 'unchanged' : 'modified',
        oldClause: match.oldClause,
        newClause,
        similarity: match.similarity
      });
    }
  }
  const removedRows = oldList
    .filter((oldClause) => !matchedOld.has(oldClause.id))
    .map((oldClause) => ({ type: 'removed', oldClause, newClause: null, similarity: 0 }));
  const rows = [];
  let removedIndex = 0;
  for (const row of rowsInNewOrder) {
    if (row.oldClause) {
      while (removedIndex < removedRows.length && removedRows[removedIndex].oldClause.ordinal < row.oldClause.ordinal) {
        rows.push(removedRows[removedIndex]);
        removedIndex += 1;
      }
    }
    rows.push(row);
  }
  while (removedIndex < removedRows.length) {
    rows.push(removedRows[removedIndex]);
    removedIndex += 1;
  }
  return rows;
}

function findingComparisonKey(finding) {
  return `${finding.ruleId}|${normalizeForMatch(finding.excerpt)}`;
}

function findingLabel(finding) {
  return {
    ruleId: finding.ruleId,
    title: finding.title,
    category: finding.category,
    categoryLabel: finding.categoryLabel,
    severity: finding.severity,
    clauseNumber: finding.clauseNumber,
    excerpt: finding.excerpt
  };
}

export function diffFindings(oldFindings, newFindings) {
  const oldMap = new Map((oldFindings || []).map((finding) => [findingComparisonKey(finding), finding]));
  const newMap = new Map((newFindings || []).map((finding) => [findingComparisonKey(finding), finding]));
  const added = [];
  const removed = [];
  for (const [key, finding] of newMap) {
    if (!oldMap.has(key)) added.push(findingLabel(finding));
  }
  for (const [key, finding] of oldMap) {
    if (!newMap.has(key)) removed.push(findingLabel(finding));
  }
  return { added, removed };
}

export function diffDocuments(oldText, newText) {
  const oldAnalysis = analyzeText(oldText);
  const newAnalysis = analyzeText(newText);
  const clauses = diffClauses(oldAnalysis.clauses, newAnalysis.clauses);
  const oldFindingsByClause = new Map();
  const newFindingsByClause = new Map();
  for (const finding of oldAnalysis.findings) {
    if (!oldFindingsByClause.has(finding.clauseId)) oldFindingsByClause.set(finding.clauseId, []);
    oldFindingsByClause.get(finding.clauseId).push(finding.ruleId);
  }
  for (const finding of newAnalysis.findings) {
    if (!newFindingsByClause.has(finding.clauseId)) newFindingsByClause.set(finding.clauseId, []);
    newFindingsByClause.get(finding.clauseId).push(finding.ruleId);
  }
  const rows = clauses.map((row) => ({
    ...row,
    oldRiskRuleIds: row.oldClause ? oldFindingsByClause.get(row.oldClause.id) || [] : [],
    newRiskRuleIds: row.newClause ? newFindingsByClause.get(row.newClause.id) || [] : []
  }));
  const risk = diffFindings(oldAnalysis.findings, newAnalysis.findings);
  const summary = {
    addedClauses: rows.filter((row) => row.type === 'added').length,
    removedClauses: rows.filter((row) => row.type === 'removed').length,
    modifiedClauses: rows.filter((row) => row.type === 'modified').length,
    unchangedClauses: rows.filter((row) => row.type === 'unchanged').length,
    addedFindings: risk.added.length,
    removedFindings: risk.removed.length,
    scoreDelta: newAnalysis.riskScore - oldAnalysis.riskScore,
    verdictBefore: oldAnalysis.eligibility.verdict,
    verdictAfter: newAnalysis.eligibility.verdict
  };
  return {
    version: ANALYZER_VERSION,
    deterministic: true,
    rows,
    risk,
    summary,
    before: {
      riskScore: oldAnalysis.riskScore,
      eligibility: oldAnalysis.eligibility,
      findings: oldAnalysis.findings,
      clauses: oldAnalysis.clauses
    },
    after: {
      riskScore: newAnalysis.riskScore,
      eligibility: newAnalysis.eligibility,
      findings: newAnalysis.findings,
      clauses: newAnalysis.clauses
    }
  };
}

function markdownEscape(value) {
  return String(value ?? '').replace(/\|/g, '\\|');
}

export function createMarkdownReport(analysis, options = {}) {
  if (!analysis) return '';
  const title = options.title || 'PolicyLens Audit Report';
  const lines = [
    `# ${title}`,
    '',
    `Verdict is ${analysis.eligibility.verdict}`,
    `Risk score is ${analysis.riskScore}/100 (${analysis.riskBand})`,
    `Clauses parsed total ${analysis.inputStats.clauses}`,
    `Findings total ${analysis.findings.length}`,
    '',
    '## Eligibility read',
    ''
  ];
  for (const reason of analysis.eligibility.reasons) lines.push(`- ${reason}`);
  lines.push('', '## Severity breakdown', '');
  for (const severity of SEVERITY_ORDER) {
    lines.push(`- ${severity}: ${analysis.severityBreakdown[severity]}`);
  }
  lines.push('', '## Findings', '');
  if (!analysis.findings.length) {
    lines.push('No tracked risk patterns were detected. Manual review still matters.');
  }
  for (const finding of analysis.findings) {
    lines.push(`### ${finding.clauseNumber}. ${finding.title}`);
    lines.push('');
    lines.push(`- Severity is ${finding.severity}`);
    lines.push(`- Category is ${finding.categoryLabel}`);
    lines.push(`- Clause excerpt is ${markdownEscape(finding.excerpt)}`);
    lines.push(`- Meaning is ${finding.explanation}`);
    lines.push(`- Next step is ${finding.recommendation}`);
    lines.push('');
  }
  lines.push('## Disclaimer', '');
  lines.push('PolicyLens is an educational analysis tool, not legal advice. It uses deterministic pattern matching and can miss context, exceptions, and updated terms. A qualified adult or attorney should review important decisions.');
  lines.push('');
  lines.push('AI assistance disclosure: this report was produced by a deterministic local rules engine inside an AI-assisted software project. No document text leaves the browser.');
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

export function createSerializableAnalysis(analysis) {
  return JSON.parse(JSON.stringify(analysis));
}

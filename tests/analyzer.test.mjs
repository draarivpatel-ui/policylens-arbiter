import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  ANALYZER_VERSION,
  CATEGORY_ORDER,
  RULES,
  SEVERITY_ORDER,
  analyzeText,
  clauseSimilarity,
  computeRiskScore,
  createMarkdownReport,
  createSerializableAnalysis,
  determineEligibility,
  diffClauses,
  diffDocuments,
  diffFindings,
  parseClauses,
  scanClause
} from '../src/analyzer.js';
import { PRESETS, getPreset } from '../src/presets.js';

function findingIds(text) {
  return analyzeText(text).findings.map((finding) => finding.ruleId);
}

function hasFinding(text, ruleId) {
  return findingIds(text).includes(ruleId);
}

test('analyzer exports a fixed version', () => {
  assert.match(ANALYZER_VERSION, /^\d+\.\d+\.\d+$/);
});

test('rule catalog covers all required categories', () => {
  const categories = new Set(RULES.map((rule) => rule.category));
  for (const category of CATEGORY_ORDER) assert.equal(categories.has(category), true, category);
});

test('every rule has plain-English explanation and next step', () => {
  for (const rule of RULES) {
    assert.ok(rule.title.length > 8, rule.id);
    assert.ok(rule.explanation.length > 40, rule.id);
    assert.ok(rule.recommendation.length > 30, rule.id);
    assert.ok(rule.patterns.length > 0, rule.id);
  }
});

test('parseClauses returns an empty array for empty input', () => {
  assert.deepEqual(parseClauses(''), []);
  assert.deepEqual(parseClauses('   \n\t'), []);
});

test('parseClauses parses numbered clauses in order', () => {
  const clauses = parseClauses('1. Alpha clause.\n2. Beta clause.\n3. Gamma clause.');
  assert.equal(clauses.length, 3);
  assert.deepEqual(clauses.map((clause) => clause.number), ['1', '2', '3']);
  assert.equal(clauses[1].text, 'Beta clause.');
});

test('parseClauses parses decimal section markers', () => {
  const clauses = parseClauses('2.1 First term.\n2.2 Second term.');
  assert.deepEqual(clauses.map((clause) => clause.number), ['2.1', '2.2']);
});

test('parseClauses parses bullet clauses', () => {
  const clauses = parseClauses('- Alpha term\n* Beta term\n• Gamma term');
  assert.equal(clauses.length, 3);
  assert.equal(clauses[2].text, 'Gamma term');
});

test('parseClauses normalizes CRLF input', () => {
  const clauses = parseClauses('1. Alpha\r\n2. Beta\r\n');
  assert.equal(clauses.length, 2);
  assert.equal(clauses[1].text, 'Beta');
});

test('parseClauses attaches headings as section context', () => {
  const clauses = parseClauses('ELIGIBILITY\n1. Entrants must be 18 years of age or older.\n\nDEADLINES\n2. Submit by Friday.');
  const eligibility = clauses.find((clause) => clause.text.includes('18 years'));
  const deadline = clauses.find((clause) => clause.text.includes('Submit'));
  assert.equal(eligibility.section, 'ELIGIBILITY');
  assert.equal(deadline.section, 'DEADLINES');
});

test('headings are not scanned as risk clauses', () => {
  const clauses = parseClauses('BINDING ARBITRATION\n1. Disputes use binding arbitration.');
  const heading = clauses.find((clause) => clause.role === 'heading');
  assert.ok(heading);
  assert.deepEqual(scanClause(heading), []);
});

test('unnumbered paragraphs receive stable generated numbers', () => {
  const clauses = parseClauses('Alpha first paragraph.\n\nBeta second paragraph.');
  assert.deepEqual(clauses.map((clause) => clause.number), ['1', '2']);
});

test('generated clause numbers never reuse an explicit marker', () => {
  const clauses = parseClauses('1. Entrants must be 18 years of age or older.\n\nParticipants waive jury trial rights.');
  assert.deepEqual(clauses.map((clause) => clause.number), ['1', '2']);
});

test('clause numbers stay unique when a heading precedes numbered clauses', () => {
  const clauses = parseClauses('ELIGIBILITY\n1. Entrants must be 18 years of age or older.');
  const numbers = clauses.map((clause) => clause.number);
  assert.equal(new Set(numbers).size, numbers.length);
});

test('headings receive no clause number and preset titles are unnumbered', () => {
  const clauses = parseClauses('ELIGIBILITY\n1. Entrants must be 18 years of age or older.');
  assert.deepEqual(clauses.map((clause) => clause.number), ['', '1']);
  for (const preset of PRESETS) {
    const parsed = parseClauses(preset.text);
    assert.equal(parsed[0].role, 'heading', preset.id);
    assert.equal(parsed[0].number, '', preset.id);
    const numbered = parsed.filter((clause) => clause.role !== 'heading').map((clause) => clause.number);
    assert.equal(new Set(numbered).size, numbered.length, preset.id);
  }
});

test('findings cite distinct clause numbers for mixed numbered and unnumbered text', () => {
  const analysis = analyzeText('1. Entrants must be 18 years of age or older.\n\nParticipants waive jury trial rights.');
  const cited = analysis.findings.map((finding) => finding.clauseNumber);
  assert.ok(cited.length >= 2);
  assert.equal(new Set(cited).size, cited.length);
});

test('repeated explicit clause numbers are made unique for citations', () => {
  const analysis = analyzeText('1. Entrants must be 18 years of age or older.\n1. Participants waive jury trial rights.');
  assert.deepEqual(analysis.clauses.map((clause) => clause.number), ['1', '1a']);
  const cited = analysis.findings.map((finding) => finding.clauseNumber);
  assert.deepEqual(cited, ['1', '1a']);
  assert.equal(new Set(cited).size, cited.length);
});

test('restarted section numbers are made unique for citations', () => {
  const clauses = parseClauses('ELIGIBILITY\n1. Entrants must be 18 years of age or older.\n\nDISPUTES\n1. Participants waive jury trial rights.');
  assert.deepEqual(clauses.map((clause) => clause.number), ['', '1', '', '1a']);
});

test('long unnumbered paragraphs split into sentence-sized clauses', () => {
  const text = `${'Alpha sentence. '.repeat(30)}${'Beta sentence. '.repeat(30)}`;
  const clauses = parseClauses(text);
  assert.ok(clauses.length > 1);
  assert.ok(clauses.every((clause) => clause.text.length < 520));
});

test('parse output is deterministic', () => {
  const input = '1. Alpha.\n2. Beta.\n\nTERMS\n3. Gamma.';
  assert.deepEqual(parseClauses(input), parseClauses(input));
});

test('detects numeric adult-only age gate', () => {
  assert.equal(hasFinding('1. Entrants must be 18 years of age or older.', 'age-18-plus'), true);
});

test('detects plus-sign adult age gate', () => {
  assert.equal(hasFinding('1. Participation is limited to users 18+.', 'age-18-plus'), true);
});

test('detects written-out adult age gate', () => {
  assert.equal(hasFinding('1. Participants must be eighteen years old.', 'age-18-plus'), true);
});

test('adult age gate does not duplicate the general minimum-age rule', () => {
  const ids = findingIds('1. Entrants must be 18 years of age or older.');
  assert.equal(ids.includes('age-18-plus'), true);
  assert.equal(ids.includes('age-minimum-general'), false);
});

test('detects general minimum age above thirteen', () => {
  const analysis = analyzeText('1. Participants must be at least 16 years old.');
  assert.equal(hasFinding('1. Participants must be at least 16 years old.', 'age-minimum-general'), true);
  assert.equal(analysis.eligibility.verdict, 'CHECK AGE: 16+');
});

test('a minimum age above the teen floor asks for an age check', () => {
  assert.equal(analyzeText('1. Participants must be at least 15 years old.').eligibility.verdict, 'CHECK AGE: 15+');
  const both = analyzeText('1. Participants must be at least 15 years old. Participants under 18 need parent consent.').eligibility;
  assert.equal(both.verdict, 'CHECK AGE: 15+');
  assert.match(both.reasons[0], /Consent language/);
});

test('detects teen eligibility floor', () => {
  assert.equal(hasFinding('1. Students ages 13+ may enter.', 'age-13-plus'), true);
});

test('detects teen eligibility written as or older', () => {
  assert.equal(hasFinding('1. Students 13 or older may enter.', 'age-13-plus'), true);
});

test('detects teen eligibility ranges', () => {
  assert.equal(hasFinding('1. Students ages 13 to 17 may enter.', 'age-13-plus'), true);
  const analysis = analyzeText('1. Students ages 13 to 17 may enter.');
  assert.equal(analysis.eligibility.factors.minimumAge, 13);
});

test('detects general minimum age ranges above thirteen', () => {
  const analysis = analyzeText('1. Participants ages 16 to 19 may enter.');
  assert.equal(hasFinding('1. Participants ages 16 to 19 may enter.', 'age-minimum-general'), true);
  assert.equal(analysis.eligibility.verdict, 'CHECK AGE: 16+');
});

test('detects parent or guardian consent', () => {
  assert.equal(hasFinding('1. Entrants under 18 need consent from a parent or legal guardian.', 'parental-consent'), true);
});

test('detects geographic restrictions', () => {
  assert.equal(hasFinding('1. Open only to legal residents of eligible countries and void where prohibited.', 'geographic-restriction'), true);
});

test('detects team size caps', () => {
  assert.equal(hasFinding('1. Teams of up to 4 members may enter.', 'team-size-cap'), true);
});

test('detects team requirements that affect solo entry', () => {
  assert.equal(hasFinding('1. Teams must have at least two members.', 'team-required'), true);
});

test('detects express solo permission', () => {
  assert.equal(hasFinding('1. Solo entries are allowed.', 'solo-allowed'), true);
});

test('detects student status requirements', () => {
  assert.equal(hasFinding('1. Participants must be currently enrolled students.', 'student-status-required'), true);
});

test('does not treat team size as an age gate', () => {
  const analysis = analyzeText('1. Teams of up to 4 members may enter.');
  assert.equal(analysis.eligibility.factors.minimumAge, null);
});

test('detects ownership assignment', () => {
  assert.equal(hasFinding('1. The participant assigns all intellectual property rights in the submission to the sponsor.', 'ip-assignment'), true);
});

test('detects work made for hire language', () => {
  assert.equal(hasFinding('1. The project is a work made for hire for the organizer.', 'ip-assignment'), true);
});

test('detects broad perpetual licenses', () => {
  assert.equal(hasFinding('1. You grant a perpetual, irrevocable, worldwide, royalty-free license to the work.', 'broad-perpetual-license'), true);
});

test('does not treat every worldwide operational license as perpetual', () => {
  assert.equal(hasFinding('1. You grant a worldwide, non-exclusive license to host the content only as needed to operate the service.', 'broad-perpetual-license'), false);
});

test('detects source code handover requirements', () => {
  assert.equal(hasFinding('1. Participants must provide all source code to the sponsor.', 'source-code-grab'), true);
});

test('detects mandatory open-source release', () => {
  assert.equal(hasFinding('1. Winning hardware must be open source and released under an OSI-approved license.', 'mandatory-open-source'), true);
});

test('detects moral rights waivers', () => {
  assert.equal(hasFinding('1. Entrants waive all moral rights in the submission.', 'moral-rights-waiver'), true);
});

test('detects publicity and likeness licenses', () => {
  assert.equal(hasFinding('1. The sponsor may use names, likenesses, photographs, and project descriptions for publicity.', 'publicity-likeness-license'), true);
});

test('detects AI disclosure mandates', () => {
  assert.equal(hasFinding('1. AI-assisted code must be disclosed in the submission.', 'ai-disclosure-required'), true);
});

test('detects AI use bans', () => {
  assert.equal(hasFinding('1. Generative AI tools are prohibited.', 'ai-use-restriction'), true);
});

test('does not treat AI attribution limits as an AI use ban', () => {
  assert.equal(hasFinding('1. AI-generated material may not be presented as solely human-created work.', 'ai-use-restriction'), false);
});

test('detects event-window build requirements', () => {
  assert.equal(hasFinding('1. Projects must be built during the hackathon window.', 'built-during-window'), true);
});

test('detects pre-existing code limits', () => {
  assert.equal(hasFinding('1. Pre-existing code must be disclosed and may not count toward judging.', 'preexisting-code-limit'), true);
});

test('detects originality requirements', () => {
  assert.equal(hasFinding('1. Each submission must be original work.', 'originality-required'), true);
});

test('detects third-party license compliance language', () => {
  assert.equal(hasFinding('1. Third-party libraries and assets must have licenses that permit reuse.', 'third-party-license-compliance'), true);
});

test('detects submission deadlines', () => {
  assert.equal(hasFinding('1. Final projects must be submitted by Friday.', 'submission-deadline'), true);
});

test('detects timezone-specific deadlines', () => {
  assert.equal(hasFinding('1. Submissions close at 11:59 PM PT.', 'timezone-cutoff'), true);
});

test('detects late entry and disqualification consequences', () => {
  assert.equal(hasFinding('1. Late submissions will not be accepted and cheating may result in disqualification.', 'late-or-disqualification'), true);
});

test('detects binding arbitration', () => {
  assert.equal(hasFinding('1. Any dispute will be resolved by binding arbitration.', 'binding-arbitration'), true);
});

test('detects class action waivers', () => {
  assert.equal(hasFinding('1. Participants waive the right to participate in a class action.', 'class-or-jury-waiver'), true);
});

test('detects jury trial waivers', () => {
  assert.equal(hasFinding('1. Participants waive the right to a jury trial.', 'class-or-jury-waiver'), true);
});

test('detects indemnity and hold harmless language', () => {
  assert.equal(hasFinding('1. Participants agree to indemnify and hold harmless the sponsor.', 'indemnity-or-release'), true);
});

test('detects liability limitations', () => {
  assert.equal(hasFinding('1. The provider is not liable for indirect or consequential damages.', 'liability-limitation'), true);
});

test('detects governing law language', () => {
  assert.equal(hasFinding('1. The governing law is the law of Delaware.', 'governing-law-or-venue'), true);
});

test('detects personal data collection', () => {
  assert.equal(hasFinding('1. The provider collects personal information and usage data.', 'privacy-data-use'), true);
});

test('detects entry fees', () => {
  assert.equal(hasFinding('1. A $25 entry fee is required to participate.', 'entry-fee-or-purchase'), true);
});

test('does not treat no-purchase language as a purchase requirement', () => {
  assert.equal(hasFinding('1. No purchase is required to enter.', 'entry-fee-or-purchase'), false);
});

test('detects automatic renewal', () => {
  assert.equal(hasFinding('1. The subscription renews automatically until you cancel.', 'auto-renewal'), true);
});

test('detects cancellation and refund limits', () => {
  assert.equal(hasFinding('1. Fees already paid are non-refundable after cancellation.', 'cancellation-or-refund-limit'), true);
});

test('detects variable and hidden fees', () => {
  assert.equal(hasFinding('1. Usage-based fees, overage charges, taxes, and additional fees may apply.', 'hidden-or-variable-fees'), true);
});

test('detects free-tier limits', () => {
  assert.equal(hasFinding('1. The free plan includes usage limits and quota restrictions.', 'free-tier-limits'), true);
});

test('risk findings include traceable clause metadata', () => {
  const analysis = analyzeText('ELIGIBILITY\n1. Entrants must be 18 years of age or older.');
  const finding = analysis.findings.find((item) => item.ruleId === 'age-18-plus');
  assert.equal(finding.clauseNumber, '1');
  assert.equal(finding.section, 'ELIGIBILITY');
  assert.ok(finding.excerpt.includes('18 years'));
});

test('severity breakdown counts every finding', () => {
  const analysis = analyzeText('1. Entrants must be 18 years of age or older. Participants waive jury trial rights.');
  const total = SEVERITY_ORDER.reduce((sum, severity) => sum + analysis.severityBreakdown[severity], 0);
  assert.equal(total, analysis.findings.length);
  assert.ok(analysis.severityBreakdown.critical >= 1);
});

test('category breakdown tracks count, weight, and highest severity', () => {
  const analysis = analyzeText('1. Entrants must be 18 years of age or older.');
  assert.ok(analysis.categoryBreakdown.eligibility.count >= 1);
  assert.equal(analysis.categoryBreakdown.eligibility.highestSeverity, 'critical');
  assert.ok(analysis.categoryBreakdown.eligibility.weight >= 30);
});

test('risk score is zero for no findings', () => {
  assert.equal(computeRiskScore([]), 0);
  assert.equal(analyzeText('1. Bring water and enjoy the event.').riskScore, 0);
});

test('risk score is capped at 100', () => {
  const findings = Array.from({ length: 15 }, (_, index) => ({
    ruleId: `r${index}`,
    category: 'legal',
    severity: 'critical'
  }));
  assert.equal(computeRiskScore(findings), 100);
});

test('repeat findings have diminishing effect compared with new rules', () => {
  const repeated = computeRiskScore([
    { ruleId: 'same', category: 'legal', severity: 'high' },
    { ruleId: 'same', category: 'legal', severity: 'high' },
    { ruleId: 'same', category: 'legal', severity: 'high' }
  ]);
  const distinct = computeRiskScore([
    { ruleId: 'a', category: 'legal', severity: 'high' },
    { ruleId: 'b', category: 'legal', severity: 'high' },
    { ruleId: 'c', category: 'legal', severity: 'high' }
  ]);
  assert.ok(distinct > repeated);
});

test('analysis is deterministic for identical input', () => {
  const input = '1. Entrants must be 18 years of age or older. 2. Binding arbitration applies.';
  assert.deepEqual(analyzeText(input), analyzeText(input));
});

test('serializable analysis round-trips through JSON unchanged', () => {
  const analysis = analyzeText('1. Entrants must be 18 years of age or older.');
  assert.deepEqual(JSON.parse(JSON.stringify(createSerializableAnalysis(analysis))), createSerializableAnalysis(analysis));
});

test('input stats count characters, words, lines, and clauses', () => {
  const analysis = analyzeText('1. Alpha beta.\n2. Gamma delta.');
  assert.equal(analysis.inputStats.clauses, 2);
  assert.equal(analysis.inputStats.lines, 2);
  assert.equal(analysis.inputStats.words, 4);
  assert.ok(analysis.inputStats.characters > 0);
});

test('adult-only rules produce the blocked verdict', () => {
  const analysis = analyzeText('1. Entrants must be 18 years of age or older.');
  assert.equal(analysis.eligibility.verdict, 'BLOCKED: 18+');
  assert.equal(analysis.eligibility.confidence, 'high');
});

test('teen rules with consent produce parental consent verdict', () => {
  const analysis = analyzeText('1. Students ages 13+ may enter. Participants under 18 need parent or guardian consent.');
  assert.equal(analysis.eligibility.verdict, 'PARENTAL CONSENT NEEDED');
});

test('clear teen solo rules produce eligible verdict', () => {
  const analysis = analyzeText('1. Students ages 13+ may enter. Solo entries are allowed.');
  assert.equal(analysis.eligibility.verdict, 'ELIGIBLE FOR TEEN SOLO');
});

test('every sentence of a long paragraph is read', () => {
  const last = 'You must be 13 or older to create an account. We review every entry. Entrants must be 18 or older.';
  assert.equal(analyzeText(last).eligibility.verdict, 'REVIEW NEEDED');
  assert.equal(analyzeText('Welcome to the contest. Read these rules with care. You must be 18 or older to enter.').eligibility.verdict, 'BLOCKED: 18+');
  for (const text of [last, 'This contest is open to U.S. residents. Entry costs $5.50 each. Visit example.com to enter. Good luck!', 'One. two. Three? Four']) {
    assert.equal(parseClauses(text).map((clause) => clause.text).join(' '), text);
  }
});

test('sample sentences never get a less careful verdict', () => {
  // Each row holds a text, the verdict before the change and the verdict now. No text may move from
  // BLOCKED, REVIEW NEEDED, or CHECK AGE to ELIGIBLE FOR TEEN SOLO or PARENTAL CONSENT NEEDED.
  const rows = [
    ["A parent's permission does not change this, participants must be 18 years or older.", 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ["With consent from a parent or without it, participants must be 18 years or older to enter.", 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ["The contest is open to legal adults 18 or older. Anyone under 18 needs the consent of a parent to browse the site.", 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ["This contest is open to adults 18+. Parental consent is not accepted in place of this rule for anyone under 18.", 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ["The Sponsor's sweepstakes is open to individuals 18 or older. Those under 18 must ask a parent for permission before visiting.", 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['The contest is open to legal adults 18 or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Open to adults 18+.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['You are an adult, 18 or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ["The Sponsor's contest is open only to individuals who are 18 or older.", 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['The sponsor requires that every entry come from a person 18 years or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Judges will score each entry, and entrants must be 18 years or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Parents welcome at the showcase but entrants must be 18 years old.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Employees of the sponsor may not enter, and entrants must be 18 years or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['The challenge is for judges, coaches and anyone else 18 or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['This prize competition is open to individuals 18 years of age or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Prizes are offered only to persons 18 years or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Winners receive cash prizes and participants must be 18 years or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['No purchase necessary to win a prize; open to persons 18 or older.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['You must be 13 or older to create an account. The contest is open to legal adults 18 or older.', 'ELIGIBLE FOR TEEN SOLO', 'REVIEW NEEDED'],
    ["You must be 13 or older to create an account. The Sponsor's contest is open only to individuals who are 18 or older.", 'ELIGIBLE FOR TEEN SOLO', 'REVIEW NEEDED'],
    ['Students only. Entrants must be 13 or older.', 'ELIGIBLE FOR TEEN SOLO', 'REVIEW NEEDED'],
    ['18 years or older, or 19 or older if they live in Alabama or Nebraska', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['18+ to enter. 21+ for the evening reception.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Entrants must be at least 13 years old. A parent or guardian who is at least 18 years old must sign the consent form.', 'PARENTAL CONSENT NEEDED', 'REVIEW NEEDED'],
    ['Contestants must be 13 or older. Mentors must be 18 years or older.', 'ELIGIBLE FOR TEEN SOLO', 'REVIEW NEEDED'],
    ['Contestants must be 13 or older. Winners under 18 will have the prize awarded to a parent or guardian aged 18 or older.', 'PARENTAL CONSENT NEEDED', 'REVIEW NEEDED'],
    ['Students ages 13+ may enter. Participants must be at least 16 years old.', 'ELIGIBLE FOR TEEN SOLO', 'CHECK AGE: 16+'],
    ['Players must be 18 years of age or older. Members must be at least 21 years old.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Students ages 13 to 17 may enter.', 'ELIGIBLE FOR TEEN SOLO', 'ELIGIBLE FOR TEEN SOLO'],
    ['Participants must be at least 18 years old.', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['Entrants must be at least 16 years old.', 'CHECK AGE: 16+', 'CHECK AGE: 16+'],
    ['Students ages 13+ may enter. Solo entries are allowed.', 'ELIGIBLE FOR TEEN SOLO', 'ELIGIBLE FOR TEEN SOLO'],
    ['preset:student-hackathon', 'PARENTAL CONSENT NEEDED', 'PARENTAL CONSENT NEEDED'],
    ['preset:corporate-hackathon', 'BLOCKED: 18+', 'BLOCKED: 18+'],
    ['preset:saas-free-tier', 'PARENTAL CONSENT NEEDED', 'PARENTAL CONSENT NEEDED'],
    ['preset:open-hardware-contest', 'REVIEW NEEDED', 'REVIEW NEEDED']
  ];
  for (const [label, oldVerdict, newVerdict] of rows) {
    const document = label.startsWith('preset:') ? getPreset(label.slice('preset:'.length)).text : label;
    const eligibility = analyzeText(document).eligibility;
    assert.equal(eligibility.verdict, newVerdict, label);
    const wasCaution = oldVerdict.startsWith('BLOCKED') || oldVerdict === 'REVIEW NEEDED' || oldVerdict.startsWith('CHECK AGE');
    const nowLenient = newVerdict === 'ELIGIBLE FOR TEEN SOLO' || newVerdict === 'PARENTAL CONSENT NEEDED';
    assert.equal(wasCaution && nowLenient, false, `unsafe verdict move for: ${label}`);
  }
});

test('mixed ages give review and the first reason names every age', () => {
  const eligibility = analyzeText('Entrants must be at least 13 years old. A parent or guardian who is at least 18 years old must sign the consent form.').eligibility;
  assert.equal(eligibility.verdict, 'REVIEW NEEDED');
  assert.match(eligibility.reasons[0], /13/);
  assert.match(eligibility.reasons[0], /18/);
  assert.match(eligibility.reasons[0], /parent/);
  assert.match(eligibility.reasons[0], /mentor/);
  assert.match(eligibility.reasons[0], /prize/);
  assert.match(eligibility.reasons[0], /sentences have to be read/);
});

test('contradictory age possibilities are named and never read as teen friendly', () => {
  const contradicting = analyzeText('1. Entrants must be at least 13 years old.\n2. Entrants must be at least 18 years old.').eligibility;
  assert.equal(contradicting.verdict, 'REVIEW NEEDED');
  assert.match(contradicting.reasons[0], /contradict/i);
  assert.match(contradicting.reasons[0], /13/);
  assert.match(contradicting.reasons[0], /18/);
});

test('ages on the same side of eighteen follow the strictest', () => {
  assert.equal(analyzeText('Students ages 13+ may enter. Participants must be at least 16 years old.').eligibility.verdict, 'CHECK AGE: 16+');
  assert.equal(analyzeText('Players must be 18 years of age or older. Members must be at least 21 years old.').eligibility.verdict, 'BLOCKED: 18+');
  assert.equal(analyzeText('18 years or older, or 19 or older if they live in Alabama or Nebraska').eligibility.verdict, 'BLOCKED: 18+');
  assert.equal(analyzeText('18+ to enter. 21+ for the evening reception.').eligibility.verdict, 'BLOCKED: 18+');
  const several = analyzeText('Students ages 13+ may enter. Participants must be at least 16 years old.').eligibility;
  assert.ok(several.reasons.some((reason) => reason.includes('strictest')));
});

test('single entry age limits keep their previous verdicts', () => {
  const cases = [
    ['Participants must be at least 18 years old.', 'BLOCKED: 18+'],
    ['Entrants must be at least 16 years old.', 'CHECK AGE: 16+'],
    ['Students ages 13+ may enter. Solo entries are allowed.', 'ELIGIBLE FOR TEEN SOLO'],
    ['You must be at least 13 years old to create an account. If you are under 18, a parent or guardian must agree to these terms.', 'PARENTAL CONSENT NEEDED']
  ];
  for (const [document, verdict] of cases) {
    assert.equal(analyzeText(document).eligibility.verdict, verdict, document);
  }
});

test('missing age language produces review verdict', () => {
  const analysis = analyzeText('1. Submit a working prototype.');
  assert.equal(analysis.eligibility.verdict, 'REVIEW NEEDED');
});

test('geography language keeps an otherwise clear case in review', () => {
  const analysis = analyzeText('1. Students ages 13+ may enter. Open only to residents of eligible countries.');
  assert.equal(analysis.eligibility.verdict, 'REVIEW NEEDED');
});

test('geography or team uncertainty overrides a consent-only read', () => {
  const analysis = analyzeText('1. Students ages 13+ may enter. Participants under 18 need parent consent. Open only to residents of eligible countries.');
  assert.equal(analysis.eligibility.verdict, 'REVIEW NEEDED');
  assert.equal(analysis.eligibility.factors.parentalConsent, true);
  assert.equal(analysis.eligibility.factors.geographicRestriction, true);
});

test('team-only language keeps solo eligibility in review', () => {
  const analysis = analyzeText('1. Students ages 13+ may enter. Teams must have at least two members.');
  assert.equal(analysis.eligibility.verdict, 'REVIEW NEEDED');
});

test('enrollment language keeps an otherwise clear case in review', () => {
  const analysis = analyzeText('1. Students ages 13+ may enter. Solo entries are allowed.\n2. Participants must be currently enrolled students.');
  assert.equal(analysis.eligibility.factors.studentRequired, true);
  assert.equal(analysis.eligibility.verdict, 'REVIEW NEEDED');
  assert.ok(analysis.eligibility.reasons.some((reason) => reason.includes('enrollment')));
});

test('school and grade scope limits keep teen cases in review', () => {
  for (const document of [
    'Students ages 13+ may enter. Only students in grades 11 and 12 are eligible.',
    'Students ages 13+ may enter. Students in grades 9 through 12 are welcome.',
    'Open to high school students. Entrants must be at least 13 years old.',
    'Students ages 13+ may enter. The contest is open to grades 9 through 12.',
    'Students ages 13+ may enter. Only grades 9 through 12 may enter.',
    'Students ages 13+ may enter. Entrants must show a current school ID.'
  ]) {
    const eligibility = analyzeText(document).eligibility;
    assert.equal(eligibility.verdict, 'REVIEW NEEDED', document);
    assert.equal(eligibility.factors.studentRequired, true, document);
  }
});

test('a welcome, a prize division and other exclusions are no limit of school or place', () => {
  for (const sentence of [
    'High school students are welcome.',
    'Prize divisions: grades 9 through 10 and grades 11 through 12.',
    'Awards: grades 9 through 12 are eligible to win the grand prize.',
    'Entries from previous winners are not eligible.',
    'Submissions from teams that started before the event are excluded.'
  ]) {
    assert.equal(analyzeText(`Students ages 13+ may enter. ${sentence}`).eligibility.verdict, 'ELIGIBLE FOR TEEN SOLO', sentence);
  }
});

test('location exclusions keep teen cases in review', () => {
  for (const document of [
    'Students ages 13+ may enter. Entries from Quebec are not eligible.',
    'Students ages 13+ may enter. Entries from the state of Texas are not eligible.',
    'Students ages 13+ may enter. Open worldwide except where prohibited.'
  ]) {
    const eligibility = analyzeText(document).eligibility;
    assert.equal(eligibility.verdict, 'REVIEW NEEDED', document);
    assert.equal(eligibility.factors.geographicRestriction, true, document);
  }
});

test('adult age beside high school welcome names the conflict', () => {
  const eligibility = analyzeText('High school students welcome. Entrants must be 18 or older.').eligibility;
  assert.equal(eligibility.verdict, 'BLOCKED: 18+');
  assert.ok(eligibility.reasons.some((reason) => /conflict/i.test(reason)
    && /high school/i.test(reason)
    && /under 18/i.test(reason)));
});

test('determineEligibility reports practical factors', () => {
  const analysis = analyzeText('1. Students ages 13+ may enter. Solo entries are allowed.');
  assert.equal(analysis.eligibility.factors.minimumAge, 13);
  assert.equal(analysis.eligibility.factors.soloAllowed, true);
  assert.ok(analysis.eligibility.reasons.length >= 2);
});

test('clause similarity is one for normalized identical text', () => {
  assert.equal(clauseSimilarity('Teams may include four members.', 'teams may include four members'), 1);
});

test('clause similarity is low for unrelated clauses', () => {
  assert.ok(clauseSimilarity('Teams may include four members.', 'Binding arbitration applies to all disputes.') < 0.35);
});

test('diffClauses detects added clauses', () => {
  const rows = diffClauses(parseClauses('1. Alpha.'), parseClauses('1. Alpha.\n2. Beta.'));
  assert.equal(rows.some((row) => row.type === 'added' && row.newClause.text === 'Beta.'), true);
});

test('diffClauses detects removed clauses', () => {
  const rows = diffClauses(parseClauses('1. Alpha.\n2. Beta.'), parseClauses('1. Alpha.'));
  assert.equal(rows.some((row) => row.type === 'removed' && row.oldClause.text === 'Beta.'), true);
});

test('diffClauses keeps removed clauses near their original position', () => {
  const rows = diffClauses(
    parseClauses('1. Alpha.\n2. Beta.\n3. Gamma.'),
    parseClauses('1. Alpha.\n3. Gamma.')
  );
  assert.deepEqual(rows.map((row) => row.type), ['unchanged', 'removed', 'unchanged']);
});

test('diffClauses detects modified clauses', () => {
  const rows = diffClauses(
    parseClauses('1. Teams may include up to four members.'),
    parseClauses('1. Teams may include up to two members.')
  );
  assert.equal(rows[0].type, 'modified');
  assert.ok(rows[0].similarity >= 0.52);
});

test('diffClauses detects unchanged clauses', () => {
  const rows = diffClauses(parseClauses('1. Alpha.'), parseClauses('1. Alpha.'));
  assert.equal(rows[0].type, 'unchanged');
});

test('diffFindings reports added and removed risk findings', () => {
  const before = analyzeText('1. Submit by Friday.');
  const after = analyzeText('1. Submit by Friday.\n2. Binding arbitration applies.');
  const risk = diffFindings(before.findings, after.findings);
  assert.equal(risk.added.some((finding) => finding.ruleId === 'binding-arbitration'), true);
  assert.equal(risk.removed.length, 0);
});

test('diffDocuments summarizes clause and score movement', () => {
  const diff = diffDocuments(
    '1. Students ages 13+ may enter.',
    '1. Students ages 13+ may enter.\n2. Participants waive jury trial rights.'
  );
  assert.equal(diff.summary.addedClauses, 1);
  assert.equal(diff.summary.addedFindings >= 1, true);
  assert.ok(diff.summary.scoreDelta > 0);
  assert.equal(diff.summary.verdictBefore, diff.before.eligibility.verdict);
  assert.equal(diff.summary.verdictAfter, diff.after.eligibility.verdict);
});

test('diffDocuments is deterministic', () => {
  const before = '1. Alpha.\n2. Students ages 13+ may enter.';
  const after = '1. Alpha changed.\n2. Students ages 13+ may enter.\n3. Binding arbitration applies.';
  assert.deepEqual(diffDocuments(before, after), diffDocuments(before, after));
});

test('four required presets are available', () => {
  assert.equal(PRESETS.length, 4);
  assert.deepEqual(PRESETS.map((preset) => preset.id), [
    'student-hackathon',
    'corporate-hackathon',
    'saas-free-tier',
    'open-hardware-contest'
  ]);
});

test('getPreset returns a preset by id and null for unknown ids', () => {
  assert.equal(getPreset('student-hackathon').name, 'Student hackathon');
  assert.equal(getPreset('missing'), null);
});

test('every preset parses into realistic multi-clause text', () => {
  for (const preset of PRESETS) {
    const analysis = analyzeText(preset.text, { presetId: preset.id });
    assert.ok(analysis.inputStats.clauses >= 10, preset.id);
    assert.ok(analysis.findings.length >= 8, preset.id);
    assert.equal(analysis.presetId, preset.id);
  }
});

test('student preset produces parental consent verdict and moderate risk', () => {
  const analysis = analyzeText(getPreset('student-hackathon').text);
  assert.equal(analysis.eligibility.verdict, 'PARENTAL CONSENT NEEDED');
  assert.ok(analysis.riskScore >= 25 && analysis.riskScore <= 65, String(analysis.riskScore));
  assert.equal(hasFinding(getPreset('student-hackathon').text, 'ai-disclosure-required'), true);
});

test('corporate preset blocks minors and flags ownership grabs', () => {
  const text = getPreset('corporate-hackathon').text;
  const analysis = analyzeText(text);
  assert.equal(analysis.eligibility.verdict, 'BLOCKED: 18+');
  assert.equal(hasFinding(text, 'ip-assignment'), true);
  assert.equal(hasFinding(text, 'source-code-grab'), true);
  assert.equal(hasFinding(text, 'class-or-jury-waiver'), true);
  assert.ok(analysis.riskScore >= 85);
});

test('SaaS preset flags renewal, cancellation, and free-tier terms', () => {
  const text = getPreset('saas-free-tier').text;
  assert.equal(hasFinding(text, 'auto-renewal'), true);
  assert.equal(hasFinding(text, 'cancellation-or-refund-limit'), true);
  assert.equal(hasFinding(text, 'free-tier-limits'), true);
  assert.equal(hasFinding(text, 'binding-arbitration'), true);
});

test('open hardware preset flags open-source and safety-adjacent review language', () => {
  const text = getPreset('open-hardware-contest').text;
  assert.equal(hasFinding(text, 'mandatory-open-source'), true);
  assert.equal(hasFinding(text, 'geographic-restriction'), true);
  assert.equal(hasFinding(text, 'ai-disclosure-required'), true);
});

test('preset analyses are deterministic', () => {
  for (const preset of PRESETS) {
    assert.deepEqual(analyzeText(preset.text), analyzeText(preset.text), preset.id);
  }
});

test('markdown report includes verdict, findings, and disclaimer', () => {
  const report = createMarkdownReport(analyzeText('1. Entrants must be 18 years of age or older.'));
  assert.match(report, /# PolicyLens Audit Report/);
  assert.match(report, /BLOCKED: 18\+/);
  assert.match(report, /Adult-only age gate/);
  assert.match(report, /educational analysis tool, not legal advice/);
  assert.match(report, /AI assistance disclosure/);
});

test('markdown report handles a no-finding document', () => {
  const report = createMarkdownReport(analyzeText('1. Bring water and enjoy the event.'));
  assert.match(report, /No tracked risk patterns were detected/);
});

test('markdown report is deterministic', () => {
  const analysis = analyzeText('1. Binding arbitration applies.');
  assert.equal(createMarkdownReport(analysis), createMarkdownReport(analysis));
});

test('finding excerpts are bounded for long clauses', () => {
  const longClause = `1. Entrants must be 18 years of age or older. ${'Additional detail. '.repeat(80)}`;
  const finding = analyzeText(longClause).findings.find((item) => item.ruleId === 'age-18-plus');
  assert.ok(finding.excerpt.length <= 220);
});

test('smart punctuation is normalized before matching', () => {
  const text = '1. Participants must be 18 years of age or older\u2014no exceptions.';
  assert.equal(hasFinding(text, 'age-18-plus'), true);
});

test('unicode bullets are parsed without corrupting text', () => {
  const clauses = parseClauses('• Entrants must be 18 years of age or older');
  assert.equal(clauses.length, 1);
  assert.equal(clauses[0].text.startsWith('Entrants'), true);
});

test('empty clauses cannot fabricate findings', () => {
  const analysis = analyzeText('\n\n');
  assert.equal(analysis.findings.length, 0);
  assert.equal(analysis.riskScore, 0);
  assert.equal(analysis.eligibility.verdict, 'REVIEW NEEDED');
});

test('summary names the highest severity and finding count', () => {
  const analysis = analyzeText('1. Entrants must be 18 years of age or older.');
  assert.match(analysis.summary, /Highest severity is critical/);
  assert.match(analysis.summary, /finding(?:s)? across/);
});

test('index exposes the required interactive regions', () => {
  const html = readFileSync('index.html', 'utf8');
  for (const id of [
    'documentInput',
    'beforeInput',
    'afterInput',
    'themeToggle',
    'filterChips',
    'findingsList',
    'clauseList',
    'radarChart',
    'severityBars',
    'exportJson',
    'exportMarkdown',
    'diffList'
  ]) {
    assert.equal(html.includes(`id="${id}"`), true, id);
  }
});

test('index carries the required education and AI-assistance disclosure', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, /Educational analysis tool, not legal advice/);
  assert.match(html, /Built with AI assistance/);
});

test('runtime uses no external CDN, font service, or API endpoint', () => {
  const files = ['index.html', 'styles.css', 'src/app.js', 'src/analyzer.js', 'src/presets.js', 'sw.js'];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const urls = text.match(/https?:\/\/[^'"\s)]+/g) || [];
    assert.deepEqual(urls.filter((url) => url !== 'http://www.w3.org/2000/svg'), [], file);
  }
});

test('package manifest is zero-dependency', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.scripts.test, 'node --test');
});

test('service worker precaches the offline application shell', () => {
  const worker = readFileSync('sw.js', 'utf8');
  for (const asset of ['./index.html', './styles.css', './src/app.js', './src/analyzer.js', './src/presets.js', './icon.svg']) {
    assert.equal(worker.includes(`'${asset}'`), true, asset);
  }
  assert.equal(worker.includes('policylens-arbiter-2026-12-29-r8'), true, 'cache name raised for the analyzer change');
});

test('GitHub Pages nojekyll marker exists', () => {
  assert.equal(existsSync('.nojekyll'), true);
});

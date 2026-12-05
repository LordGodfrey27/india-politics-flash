// Deterministic heuristics: relevance prefilter, fallback enrichment when the LLM is unavailable,
// and dictionaries for parties/states. These never decide verification status.
import { normalizeText } from '../lib/text.js';

const POLITICAL = {
  en: ['election', 'elections', 'poll', 'polls', 'bypoll', 'by-election', 'voter', 'voters', 'vote', 'votes', 'ballot', 'evm', 'campaign',
    'constituency', 'minister', 'ministers', 'ministry', 'cabinet', 'chief minister', 'prime minister', 'pm modi', 'mp', 'mps', 'mla', 'mlas',
    'parliament', 'lok sabha', 'rajya sabha', 'assembly', 'legislature', 'speaker', 'bill', 'ordinance', 'governor', 'president murmu',
    'government', 'govt', 'opposition', 'coalition', 'alliance', 'nda', 'india bloc', 'party', 'bjp', 'congress', 'aap', 'tmc', 'dmk', 'aiadmk',
    'samajwadi', 'bsp', 'cpi', 'shiv sena', 'ncp', 'jd(u)', 'jdu', 'rjd', 'tdp', 'ysrcp', 'brs', 'bjd', 'tvk', 'supreme court', 'high court',
    'election commission', 'eci', 'protest', 'protesters', 'rally', 'bandh', 'agitation', 'policy', 'reservation', 'quota', 'census',
    'delimitation', 'cbi', 'enforcement directorate', 'ed raid', 'lokayukta', 'ceasefire', 'diplomatic', 'foreign minister', 'jaishankar',
    'mea', 'bilateral', 'summit', 'sanctions', 'tariff', 'budget', 'manifesto', 'candidate', 'nomination', 'panchayat', 'municipal'],
  hi: ['चुनाव', 'मतदान', 'मंत्री', 'सांसद', 'विधायक', 'संसद', 'लोकसभा', 'राज्यसभा', 'विधानसभा', 'भाजपा', 'बीजेपी', 'कांग्रेस', 'सरकार',
    'मुख्यमंत्री', 'प्रधानमंत्री', 'राज्यपाल', 'विपक्ष', 'सुप्रीम कोर्ट', 'हाईकोर्ट', 'प्रदर्शन', 'आंदोलन', 'रैली', 'पार्टी', 'गठबंधन', 'नेता',
    'चुनाव आयोग', 'विधेयक', 'सपा', 'बसपा'],
  ta: ['தேர்தல்', 'அமைச்சர்', 'முதல்வர்', 'சட்டமன்ற', 'சட்டப்பேரவை', 'திமுக', 'அதிமுக', 'பாஜக', 'காங்கிரஸ்', 'அரசு', 'ஆளுநர்', 'நாடாளுமன்ற',
    'கட்சி', 'போராட்டம்', 'நீதிமன்ற', 'வாக்கு', 'தவெக', 'எம்எல்ஏ', 'எம்பி'],
  bn: ['নির্বাচন', 'মন্ত্রী', 'মুখ্যমন্ত্রী', 'বিধানসভা', 'তৃণমূল', 'বিজেপি', 'কংগ্রেস', 'সরকার', 'রাজ্যপাল', 'সংসদ', 'দল', 'বিক্ষোভ',
    'আদালত', 'ভোট', 'প্রধানমন্ত্রী', 'বিধায়ক', 'সাংসদ'],
};
const NON_POLITICAL = {
  en: ['cricket', 'ipl', 'odi', 't20', 'football', 'bollywood', 'box office', 'trailer', 'web series', 'recipe', 'horoscope', 'fashion',
    'celebrity', 'actor', 'actress', 'film', 'movie', 'smartphone', 'review:', 'gadget', 'lifestyle', 'wedding', 'skincare', 'zodiac',
    'bride', 'cricketer', 'tennis', 'hockey', 'olympic', 'ott', 'netflix', 'song', 'singer', 'box-office', 'horoscope', 'astrology', 'stock market', 'sensex', 'nifty', 'weather', 'recipe'],
  hi: ['क्रिकेट', 'फिल्म', 'राशिफल', 'बॉलीवुड', 'अभिनेत्री', 'अभिनेता', 'रेसिपी', 'मैच', 'दुल्हन', 'दूल्हे', 'शादी', 'विवाह', 'फेरों', 'क्रिकेटर',
    'मनोरंजन', 'भविष्यफल', 'सिनेमा', 'गाना', 'सेंसेक्स', 'मौसम'],
  ta: ['கிரிக்கெட்', 'சினிமா', 'திரைப்பட', 'நடிகை', 'நடிகர்', 'ராசி', 'திருமண', 'பாடல்'],
  bn: ['ক্রিকেট', 'সিনেমা', 'অভিনেত্রী', 'অভিনেতা', 'রাশিফল', 'বিয়ে', 'গান'],
};

export const PARTIES = [
  ['BJP', ['bjp', 'bharatiya janata', 'भाजपा', 'बीजेपी', 'பாஜக', 'বিজেপি']],
  ['INC', ['congress', 'inc', 'कांग्रेस', 'காங்கிரஸ்', 'কংগ্রেস']],
  ['AAP', ['aap', 'aam aadmi']],
  ['TMC', ['tmc', 'trinamool', 'তৃণমূল']],
  ['DMK', ['dmk', 'திமுக']], ['AIADMK', ['aiadmk', 'அதிமுக']], ['TVK', ['tvk', 'தவெக']],
  ['SP', ['samajwadi', 'सपा']], ['BSP', ['bsp', 'bahujan samaj', 'बसपा']],
  ['CPI(M)', ['cpi(m)', 'cpim', 'cpi-m', 'cpm']], ['Shiv Sena', ['shiv sena', 'shiv sena (ubt)']], ['NCP', ['ncp', 'nationalist congress']],
  ['JD(U)', ['jd(u)', 'jdu', 'janata dal (united)']], ['RJD', ['rjd', 'rashtriya janata dal']], ['TDP', ['tdp', 'telugu desam']],
  ['YSRCP', ['ysrcp', 'ysr congress']], ['BRS', ['brs', 'bharat rashtra samithi']], ['BJD', ['bjd', 'biju janata dal']],
  ['JMM', ['jmm', 'jharkhand mukti morcha']], ['NC', ['national conference']], ['PDP', ['pdp', 'peoples democratic party']],
];

export const STATES = [
  ['Andhra Pradesh', ['andhra']], ['Arunachal Pradesh', ['arunachal']], ['Assam', ['assam', 'असम', 'আসাম']], ['Bihar', ['bihar', 'बिहार']],
  ['Chhattisgarh', ['chhattisgarh', 'छत्तीसगढ़']], ['Goa', ['goa']], ['Gujarat', ['gujarat', 'गुजरात']], ['Haryana', ['haryana', 'हरियाणा']],
  ['Himachal Pradesh', ['himachal']], ['Jharkhand', ['jharkhand', 'झारखंड']], ['Karnataka', ['karnataka', 'bengaluru', 'कर्नाटक']],
  ['Kerala', ['kerala', 'केरल', 'கேரள']], ['Madhya Pradesh', ['madhya pradesh', 'मध्य प्रदेश']], ['Maharashtra', ['maharashtra', 'mumbai', 'महाराष्ट्र']],
  ['Manipur', ['manipur', 'मणिपुर']], ['Meghalaya', ['meghalaya']], ['Mizoram', ['mizoram']], ['Nagaland', ['nagaland']],
  ['Odisha', ['odisha', 'ओडिशा']], ['Punjab', ['punjab', 'पंजाब']], ['Rajasthan', ['rajasthan', 'राजस्थान']], ['Sikkim', ['sikkim']],
  ['Tamil Nadu', ['tamil nadu', 'chennai', 'தமிழ்நாடு', 'தமிழக', 'சென்னை']], ['Telangana', ['telangana', 'hyderabad']], ['Tripura', ['tripura']],
  ['Uttar Pradesh', ['uttar pradesh', 'lucknow', 'उत्तर प्रदेश', 'यूपी']], ['Uttarakhand', ['uttarakhand', 'उत्तराखंड']],
  ['West Bengal', ['west bengal', 'kolkata', 'bengal', 'পশ্চিমবঙ্গ', 'কলকাতা', 'बंगाल']], ['Delhi', ['delhi', 'दिल्ली']],
  ['Jammu and Kashmir', ['jammu', 'kashmir', 'जम्मू', 'कश्मीर']], ['Ladakh', ['ladakh']], ['Puducherry', ['puducherry', 'புதுச்சேரி']],
];

const TOPIC_RULES = [
  ['elections', ['election', 'poll', 'bypoll', 'voter', 'vote', 'ballot', 'evm', 'campaign', 'constituency', 'candidate', 'manifesto', 'counting',
    'चुनाव', 'मतदान', 'தேர்தல்', 'வாக்கு', 'নির্বাচন', 'ভোট']],
  ['parliament_government', ['parliament', 'lok sabha', 'rajya sabha', 'cabinet', 'ministry', 'minister', 'bill', 'ordinance', 'government', 'govt',
    'संसद', 'लोकसभा', 'सरकार', 'मंत्री', 'நாடாளுமன்ற', 'அமைச்சர்', 'அரசு', 'সংসদ', 'সরকার', 'মন্ত্রী']],
  ['parties_leaders', ['party', 'bjp', 'congress', 'alliance', 'coalition', 'leader', 'president of the party', 'पार्टी', 'नेता', 'கட்சி', 'দল']],
  ['state_politics', ['assembly', 'chief minister', 'mla', 'governor', 'विधानसभा', 'मुख्यमंत्री', 'முதல்வர்', 'சட்டமன்ற', 'মুখ্যমন্ত্রী', 'বিধানসভা']],
  ['courts_institutions', ['supreme court', 'high court', 'court', 'judge', 'election commission', 'cbi', 'enforcement directorate', 'lokayukta',
    'सुप्रीम कोर्ट', 'हाईकोर्ट', 'நீதிமன்ற', 'আদালত']],
  ['protests', ['protest', 'rally', 'bandh', 'agitation', 'strike', 'march', 'प्रदर्शन', 'आंदोलन', 'போராட்டம்', 'বিক্ষোভ']],
  ['international', ['diplomatic', 'bilateral', 'summit', 'foreign minister', 'mea', 'pakistan', 'china', 'us ', 'united states', 'bangladesh',
    'nepal', 'sri lanka', 'tariff', 'sanctions', 'un ']],
  ['security', ['terror', 'militant', 'encounter', 'army', 'border', 'loc', 'ceasefire', 'naxal', 'maoist']],
  ['policy_economy', ['budget', 'gdp', 'inflation', 'tax', 'gst', 'scheme', 'policy', 'subsidy']],
];

const has = (text, kw) => {
  if (/^[a-z0-9() .:-]+$/.test(kw)) {
    const re = new RegExp(`(^|[^a-z0-9])${kw.replace(/[()]/g, '\\$&').trim()}([^a-z0-9]|$)`);
    return re.test(text);
  }
  return text.includes(kw);
};

function hits(text, list) { return list.filter((k) => has(text, k)); }

export function heuristicRelevance({ title, description, language, beat }) {
  const langs = ['en', language].filter((v, i, a) => v && a.indexOf(v) === i);
  const T = ` ${String(title || '').toLowerCase()} `;
  const D = ` ${String(description || '').toLowerCase()} `;
  const titlePol = [...new Set(langs.flatMap((l) => hits(T, POLITICAL[l] || [])))];
  const allPol = [...new Set([...titlePol, ...langs.flatMap((l) => hits(D, POLITICAL[l] || []))])];
  const titleNon = langs.flatMap((l) => hits(T, NON_POLITICAL[l] || []));
  const non = [...new Set([...titleNon, ...langs.flatMap((l) => hits(D, NON_POLITICAL[l] || []))])];
  // Politics must show in the headline itself (or be dense in the teaser); entertainment/sports headlines need
  // a strong political signal to pass.
  let score = 0;
  if (titlePol.length || allPol.length >= 3) {
    score = Math.min(1, titlePol.length * 0.3 + (allPol.length - titlePol.length) * 0.1);
    if (['politics', 'party_organization', 'elections', 'governance'].includes(beat)) score = Math.min(1, score + 0.15);
  }
  if (titleNon.length && titlePol.length < 2) score = 0;
  else if (non.length) score = Math.max(0, score - 0.15);
  return { score: Math.round(score * 100) / 100, political: allPol, titlePolitical: titlePol, nonPolitical: non };
}

export function detectWireAgency({ title, description, author }) {
  const s = `${author || ''} | ${title || ''} | ${String(description || '').slice(0, 300)}`;
  const m = s.match(/(?:\(|\b(?:by|agency:?)\s+|[-–—]\s*|\|\s*)(PTI|ANI|IANS|UNI|Reuters|AFP|AP)\b/i)
    || String(author || '').match(/^\s*(PTI|ANI|IANS|UNI|Reuters|AFP|AP)\s*$/i);
  if (!m) return null;
  const v = m[1].toUpperCase();
  return v === 'REUTERS' ? 'Reuters' : v;
}

export function extractParties(text) {
  const t = ` ${String(text).toLowerCase()} `;
  return PARTIES.filter(([, al]) => al.some((a) => has(t, a))).map(([n]) => n);
}
export function extractStates(text) {
  const t = ` ${String(text).toLowerCase()} `;
  return STATES.filter(([, al]) => al.some((a) => has(t, a))).map(([n]) => n);
}

export function heuristicTopics(text) {
  const t = ` ${String(text).toLowerCase()} `;
  const out = TOPIC_RULES.filter(([, kws]) => kws.some((k) => has(t, k))).map(([n]) => n);
  return out.length ? out.slice(0, 4) : ['other_politics'];
}

export function heuristicSensitivity(text) {
  const t = ` ${String(text).toLowerCase()} `;
  const any = (l) => l.some((k) => has(t, k));
  return {
    election_result: any(['result', 'results', 'counting', 'wins', 'won', 'declared winner', 'landslide', 'नतीजे', 'முடிவுகள்', 'ফলাফল']),
    unrest: any(['violence', 'clash', 'clashes', 'riot', 'curfew', 'killed', 'internet shutdown', 'mob', 'हिंसा', 'கலவரம்', 'সংঘর্ষ']),
    national_security: any(['terror', 'terrorist', 'militant', 'army', 'border', 'loc', 'attack', 'infiltration', 'spy']),
    communal: any(['communal', 'mosque', 'temple', 'hindu-muslim', 'sectarian', 'religious tension', 'सांप्रदायिक']),
    legal: any(['arrest', 'arrested', 'chargesheet', 'fir', 'bail', 'convicted', 'court', 'cbi', 'raid', 'गिरफ्तार']),
    defamation_risk: any(['alleges', 'alleged', 'accused', 'scam', 'corruption', 'bribe', 'fraud', 'आरोप', 'குற்றச்சாட்டு', 'অভিযোগ']),
  };
}

const SENT_NEG = ['killed', 'kill', 'death', 'dead', 'violence', 'violent', 'clash', 'clashes', 'attack', 'attacked', 'arrest', 'arrested', 'scam',
  'corruption', 'bribe', 'accused', 'alleges', 'allegation', 'slams', 'slammed', 'attacks', 'criticises', 'criticizes', 'row', 'crisis', 'defeat',
  'loses', 'lost', 'resigns', 'resignation', 'controversy', 'riot', 'blast', 'fails', 'failure', 'boycott', 'walkout', 'suspended', 'suspends',
  'protest', 'protests', 'unrest', 'tension', 'threat', 'threatens', 'condemns', 'probe', 'raid', 'raids', 'chargesheet', 'jailed', 'stampede',
  'हिंसा', 'मौत', 'हमला', 'गिरफ्तार', 'घोटाला', 'भ्रष्टाचार', 'आरोप', 'विरोध', 'हंगामा', 'बवाल', 'निशाना', 'संकट', 'प्रदर्शन', 'इस्तीफा', 'छापा',
  'வன்முறை', 'கைது', 'ஊழல்', 'குற்றச்சாட்டு', 'போராட்டம்', 'மரணம்', 'হিংসা', 'গ্রেফতার', 'দুর্নীতি', 'অভিযোগ', 'বিক্ষোভ', 'মৃত্যু'];
const SENT_POS = ['wins', 'win', 'won', 'launches', 'launched', 'inaugurates', 'inaugurated', 'approves', 'approved', 'passes', 'passed', 'boost',
  'welcomes', 'agreement', 'deal', 'growth', 'relief', 'record', 'celebrates', 'honoured', 'praises', 'peace', 'success', 'successful', 'unveils',
  'sworn', 'elected', 'restores', 'acquitted', 'bail granted', 'reform', 'expands', 'support', 'unanimously',
  'जीत', 'उद्घाटन', 'मंजूरी', 'शुभारंभ', 'स्वागत', 'सफलता', 'राहत', 'विकास', 'शपथ', 'सम्मान',
  'வெற்றி', 'தொடக்கம்', 'ஒப்புதல்', 'வரவேற்பு', 'জয়', 'উদ্বোধন', 'অনুমোদন', 'স্বাগত'];

/** Tone of the reported event (not a judgement of any person or party). */
export function heuristicSentiment(text) {
  const t = ` ${String(text || '').toLowerCase()} `;
  const neg = SENT_NEG.filter((k) => has(t, k)).length;
  const pos = SENT_POS.filter((k) => has(t, k)).length;
  if (neg > pos) return 'negative';
  if (pos > neg) return 'positive';
  return 'neutral';
}

// India scope: a story must carry a clear Indian political signal. Ambiguous words ("congress", "parliament",
// "supreme court", "president") do not count on their own, so US/UK/world politics is excluded.
const INDIA_SIGNALS = [
  'india', 'indian', 'indians', 'bharat', 'new delhi', 'delhi', 'lok sabha', 'rajya sabha', 'vidhan sabha', 'vidhan parishad',
  'niti aayog', 'election commission of india', 'eci', 'cbi', 'enforcement directorate', 'lokayukta', 'panchayat', 'zila parishad',
  'chief minister', 'deputy chief minister', 'mla', 'mlas', 'mlc', 'union minister', 'union cabinet', 'union government',
  'centre', "centre's", 'modi', 'pm modi', 'rahul gandhi', 'sonia gandhi', 'priyanka gandhi', 'kharge', 'amit shah', 'nadda', 'yogi adityanath',
  'kejriwal', 'mamata', 'stalin', 'naidu', 'owaisi', 'fadnavis', 'shinde', 'sharad pawar', 'ajit pawar', 'thackeray', 'nitish', 'tejashwi',
  'siddaramaiah', 'shivakumar', 'revanth reddy', 'jaishankar', 'rajnath', 'sitharaman', 'tharoor', 'omar abdullah', 'mehbooba', 'hemant soren',
  'bhagwant mann', 'himanta', 'vijayan', 'akhilesh', 'mayawati', 'chandrababu', 'jagan', 'kcr', 'pawan kalyan', 'kumaraswamy', 'dhami',
  'nda', 'upa', 'india bloc', 'rss', 'sangh parivar', 'rupee', 'aadhaar', 'gst council',
  'भारत', 'भारतीय', 'केंद्र', 'मोदी', 'लोकसभा', 'राज्यसभा', 'विधानसभा', 'मुख्यमंत्री', 'भाजपा', 'बीजेपी', 'कांग्रेस', 'दिल्ली', 'सपा', 'बसपा',
  'இந்திய', 'தமிழ்நாடு', 'தமிழக', 'முதல்வர்', 'திமுக', 'அதிமுக', 'பாஜக', 'சென்னை', 'சட்டமன்ற', 'சட்டப்பேரவை',
  'ভারত', 'পশ্চিমবঙ্গ', 'কলকাতা', 'তৃণমূল', 'বিজেপি', 'মুখ্যমন্ত্রী', 'বিধানসভা',
];
const INDIA_PARTY_CODES = ['BJP', 'AAP', 'TMC', 'DMK', 'AIADMK', 'TVK', 'SP', 'BSP', 'CPI(M)', 'Shiv Sena', 'NCP', 'JD(U)', 'RJD', 'TDP', 'YSRCP', 'BRS', 'BJD', 'JMM', 'NC', 'PDP'];

/** True when the text clearly concerns India (states, Indian parties, leaders, institutions). */
export function isIndiaRelated(text) {
  const t = ` ${String(text || '').toLowerCase()} `;
  if (INDIA_SIGNALS.some((k) => has(t, k))) return true;
  if (extractStates(t).length) return true;
  return extractParties(t).some((p) => INDIA_PARTY_CODES.includes(p));
}

export function heuristicUrgency(title) {
  return /\b(breaking|just in|live updates?)\b|ब्रेकिंग|बड़ी खबर|பிரேக்கிங்|ব্রেকিং/i.test(String(title)) ? 'breaking' : 'routine';
}

const LANG_NAMES = { kn: 'Kannada', ml: 'Malayalam', gu: 'Gujarati', te: 'Telugu', mr: 'Marathi', or: 'Odia', pa: 'Punjabi', ur: 'Urdu', as: 'Assamese', en: 'English', hi: 'Hindi', ta: 'Tamil', bn: 'Bengali' };
export const languageName = (l) => LANG_NAMES[l] || l;

/** Fallback enrichment (no LLM): headline-and-link only, honest about missing translation. */
export function fallbackEnrichment(article, feedName) {
  const text = `${article.title} ${article.description || ''}`;
  const isEn = article.language === 'en';
  const rel = heuristicRelevance({ ...article, beat: article.beat });
  return {
    politics_relevance: rel.score,
    headline_en: article.title.slice(0, 160),
    summary_en: isEn
      ? `${feedName} reports this development. An AI summary is unavailable; see the publisher link for details.`
      : `${languageName(article.language)}-language report from ${feedName}. English translation is pending; the original headline is shown.`,
    entities: { people: [], parties: extractParties(text), organizations: [], locations: [] },
    states: extractStates(text),
    topics: heuristicTopics(text),
    urgency: heuristicUrgency(article.title),
    event_at: null,
    why_it_matters: 'Unknown — automated analysis unavailable for this item.',
    claim_type: 'mixed',
    sensitivity: heuristicSensitivity(text),
    wire_agency: detectWireAgency(article),
    sentiment: heuristicSentiment(article.title),
    translation_pending: !isEn,
  };
}

export const _test = { normalizeText };

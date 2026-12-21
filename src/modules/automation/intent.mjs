// What a comment or message asks for, read by code first: word lists in English, Hindi (Devanagari)
// and Hinglish. Precision comes first: a complaint, a health question, a negation, or two different
// asks in one comment are never answered from a template. Only what code cannot place may go to
// Haiku, and only a confident answer from it can lead to an automatic reply.

export const AUTO_INTENTS = ['price', 'where_to_buy', 'availability', 'shipping', 'thanks']
export const ALL_INTENTS = [...AUTO_INTENTS, 'complaint', 'spam', 'question', 'other']

const L = '\\p{L}\\p{M}\\p{N}'
// Whole words or phrases, also in Devanagari (\b only knows ASCII letters).
const words = (list) => new RegExp(`(?<![${L}])(?:${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})(?![${L}])`, 'giu')

const LISTS = {
  complaint: words([
    'worst', 'bad', 'terrible', 'awful', 'horrible', 'disappointed', 'disappointing', 'disappointment', 'refund', 'return', 'replace', 'replacement',
    'damaged', 'broken', 'stale', 'expired', 'fungus', 'insect', 'insects', 'worm', 'worms', 'cheat', 'cheated', 'fraud', 'scam', 'fake', 'complaint',
    'never received', 'not received', "didn't receive", "didn't get", 'did not receive', 'not delivered', 'still waiting', 'no response', 'no reply',
    'not replying', 'late delivery', 'delayed', 'overpriced', 'too expensive', 'waste', 'rude', 'sick', 'vomit', 'vomiting', 'allergic', 'allergy',
    'hair in', 'missing', 'wrong item', 'wrong order', 'smells', 'soggy', 'rancid', 'cancel', 'cancelled', 'not working', "doesn't work",
    'is down', 'error', 'never arrived', 'not arrived', 'never came', 'wrong', 'not buying', 'never again', 'unsubscribe', 'help me', 'issue', 'problem',
    'bekar', 'bekaar', 'bakwas', 'bakwaas', 'ghatiya', 'kharab', 'kharaab', 'bura', 'dhokha', 'dhoka', 'barbaad', 'barbad', 'wapas', 'nahi aaya',
    'nahi aya', 'nahi mila', 'nhi mila', 'nahin mila', 'abhi tak nahi', 'mehenga', 'mehnga', 'faltu', 'ganda', 'sada hua',
    'बेकार', 'बकवास', 'घटिया', 'खराब', 'ख़राब', 'धोखा', 'नहीं मिला', 'नहीं आया', 'शिकायत', 'रिफंड', 'महंगा', 'गंदा', 'वापस',
  ]),
  spam: words([
    'follow me', 'follow back', 'check my', 'check out my', 'visit my', 'dm for collab', 'dm for promo', 'promote your', 'promotion', 'followers',
    'earn money', 'earn from home', 'bitcoin', 'crypto', 'forex', 'giveaway winner', 'claim your', 'click the link', 'link in my bio',
  ]),
  health: words([
    'diabetes', 'diabetic', 'diabetics', 'sugar patient', 'sugar free', 'sugar-free', 'ingredients', 'ingredient', 'bp', 'blood pressure', 'pregnant', 'pregnancy', 'baby', 'babies', 'infant', 'toddler', 'kids safe',
    'safe for kids', 'gluten', 'celiac', 'allergen', 'keto', 'calorie', 'calories', 'cholesterol', 'thyroid', 'pcos', 'kidney', 'heart patient',
    'weight loss', 'medicine', 'doctor', 'side effect', 'side effects', 'शुगर', 'डायबिटीज', 'गर्भवती', 'बच्चे',
  ]),
  price: words([
    'price', 'prices', 'pricing', 'cost', 'costs', 'how much', 'what is the rate', 'rate kya', 'rate batao', 'rate?', 'mrp', 'kitne ka', 'kitne ki', 'kitne ka hai', 'kitne me',
    'kitne mein', 'kitne rupees', 'kya rate', 'daam', 'dam kya', 'keemat', 'kimat', 'कीमत', 'दाम', 'रेट', 'प्राइस',
  ]),
  where_to_buy: words([
    'where to buy', 'where can i buy', 'where can i get', 'where do i get', 'where do i buy', 'where to get', 'how to order', 'how to buy',
    'how can i order', 'how do i order', 'website', 'order kaise', 'kaise order', 'kaha milega', 'kahan milega', 'kaha se', 'kahan se', 'kidhar milega',
    'kaha milta', 'kahan milta', 'store', 'stores', 'shop', 'outlet', 'offline', 'amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'bigbasket', 'कहाँ मिलेगा', 'कहां मिलेगा', 'कहाँ से', 'कहां से',
    'कैसे ऑर्डर', 'ऑर्डर कैसे',
  ]),
  availability: words([
    'available', 'availability', 'in stock', 'out of stock', 'back in stock', 'restock', 'stock kab', 'stock me', 'stock hai', 'milega', 'milta hai', 'available hai',
    'उपलब्ध', 'मिलेगा', 'स्टॉक',
  ]),
  shipping: words([
    'delivery', 'deliver', 'deliveries', 'shipping', 'ship to', 'ships to', 'cod', 'cash on delivery', 'delivery charge', 'delivery charges',
    'how many days', 'kitne din', 'डिलीवरी', 'कितने दिन',
  ]),
  praise: words([
    'love', 'loved', 'loving', 'lovely', 'tasty', 'yummy', 'delicious', 'amazing', 'awesome', 'best', 'great', 'superb', 'nice', 'favourite',
    'favorite', 'fav', 'perfect', 'excellent', 'thank you', 'thanks', 'mast', 'badhiya', 'badiya', 'zabardast', 'jabardast', 'swadisht', 'lajawab',
    'लाजवाब', 'स्वादिष्ट', 'बढ़िया', 'शानदार', 'मस्त', 'धन्यवाद',
  ]),
  question: words([
    'how', 'what', 'when', 'where', 'why', 'which', 'can i', 'can you', 'do you', 'does it', 'is it', 'is this', 'are these', 'kya', 'kaise', 'kab',
    'kaha', 'kahan', 'kyu', 'kyun', 'kaun', 'kitna', 'kitne', 'kitni', 'कितना', 'कितने', 'कितनी', 'क्या', 'कैसे', 'कब', 'कहाँ', 'कहां', 'क्यों', 'कौन',
  ]),
  request: words(['pls', 'plz', 'please', 'batao', 'bata do', 'btao', 'details', 'detail', 'info', 'share', 'bataiye', 'बताओ', 'बताइए', 'बताएं']),
  negation: words(['not', 'no', 'never', "don't", 'dont', "isn't", "wasn't", 'nahi', 'nahin', 'nhi', 'mat', 'नहीं', 'न', 'मत']),
}
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|net|org|xyz|link|ly|me)\b\/?)/i
const PRAISE_EMOJI = /[❤😍🔥👏😋🤩💯🥰😘💖💕👌🙌]/u

const hits = (re, text) => [...text.matchAll(re)].map((m) => m[0].toLowerCase())

/**
 * Returns { intent, matched, sure }. sure = false means code could not place it; such text may go to
 * the model. A complaint, spam, health question, negation or mixed ask is always sure and never answered.
 */
export function classify(raw) {
  const text = String(raw ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  if (!text) return { intent: 'other', matched: [], sure: true }
  const complaint = hits(LISTS.complaint, text)
  if (complaint.length) return { intent: 'complaint', matched: complaint, sure: true }
  const spam = hits(LISTS.spam, text)
  if (spam.length || LINK.test(text)) return { intent: 'spam', matched: spam.length ? spam : ['link'], sure: true }
  const health = hits(LISTS.health, text)
  const questionShaped = text.includes('?') || hits(LISTS.question, text).length > 0
  // An ask needs the shape of one: a question, a request word, or a bare one-to-three-word comment like "price".
  const requestShaped = questionShaped || hits(LISTS.request, text).length > 0 || text.split(' ').length <= 3
  const asks = requestShaped ? ['price', 'where_to_buy', 'availability', 'shipping'].filter((k) => hits(LISTS[k], text).length) : []
  const negated = hits(LISTS.negation, text).length > 0
  if (health.length) return { intent: 'question', matched: health, sure: true }
  // "where can I buy" also contains a where-question; "available on amazon?" is about where to buy.
  // "COD available?" is about delivery.
  const distinct = asks.includes('where_to_buy') || asks.includes('shipping') ? asks.filter((k) => k !== 'availability') : asks
  if (distinct.length === 1 && !negated) return { intent: distinct[0], matched: hits(LISTS[distinct[0]], text), sure: true }
  if (distinct.length > 1 || (distinct.length && negated)) return { intent: 'question', matched: distinct, sure: true }
  const praise = hits(LISTS.praise, text)
  if (!questionShaped && (praise.length || PRAISE_EMOJI.test(text))) {
    if (negated) return { intent: 'other', matched: ['negated praise'], sure: true }
    return { intent: 'thanks', matched: praise.length ? praise : ['emoji'], sure: true }
  }
  if (questionShaped) return { intent: 'question', matched: [], sure: false }
  return { intent: 'other', matched: [], sure: false }
}

export const intentSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'confidence'],
  properties: { intent: { type: 'string', enum: ALL_INTENTS }, confidence: { type: 'number' } },
}

export const INTENT_INSTRUCTIONS = [
  'Classify one social media comment left on a snack brand\u2019s post. Pick exactly one intent:',
  'price (asks what it costs), where_to_buy (asks where or how to buy), availability (asks if it is in stock or sold somewhere),',
  'shipping (asks about delivery), thanks (praise or thanks with no question), complaint (any problem, unhappiness or request for help with an order),',
  'spam (promotion, links, follow requests), question (any other question, including health, ingredients or anything about a person), other.',
  'confidence: 0 to 1. If the comment mixes two of these, or you are unsure, use question or other with low confidence.',
].join('\n')

/** Model fallback: only a confident answer for a template intent can be acted on. */
export function acceptModel(out, minConfidence = 0.9) {
  if (!out || !ALL_INTENTS.includes(out.intent) || !Number.isFinite(out.confidence)) return { intent: 'other', usable: false }
  return { intent: out.intent, usable: AUTO_INTENTS.includes(out.intent) && out.confidence >= minConfidence }
}

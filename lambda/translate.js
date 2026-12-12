// Norwegian → English for NRK stories with Amazon Translate, in your own AWS account.
// The Lambda's role needs permission for translate:TranslateText (see README).
// Price: $15 per million characters (2 million free a month for the first 12 months).
// A briefing translates 2 NRK stories, about 600 characters, so roughly $0.01 a day.
// Translations are kept while the Lambda stays warm, so asking twice doesn't pay twice.

const cache = new Map(); // Norwegian text → English

let client = null;
function getClient() {
  if (!client) {
    // The AWS SDK v3 comes with Lambda's Node.js runtime; nothing to install
    const { TranslateClient } = require('@aws-sdk/client-translate');
    client = new TranslateClient({});
  }
  return client;
}

async function toEnglish(text, { from = 'no', timeoutMs = 2000 } = {}) {
  const key = `${from}:${text}`;
  if (cache.has(key)) return cache.get(key);
  const { TranslateTextCommand } = require('@aws-sdk/client-translate');
  const res = await getClient().send(
    new TranslateTextCommand({ Text: text, SourceLanguageCode: from, TargetLanguageCode: 'en' }),
    { abortSignal: AbortSignal.timeout(timeoutMs) },
  );
  cache.set(key, res.TranslatedText);
  return res.TranslatedText;
}

// Tests swap in a fake translator
function _setTranslator(fn) { module.exports.toEnglish = fn; }

module.exports = { toEnglish, _setTranslator, _cache: cache };

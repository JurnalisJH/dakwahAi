export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Gunakan POST.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const apiKey = (process.env.GEMINI_API_KEY || body.apiKey || '').trim();
    const preferredModel = (body.model || 'gemini-3.8-flash').trim();
    const prompt = (body.prompt || '').trim();

    if (!apiKey) {
      return res.status(400).json({
        error: 'GEMINI_API_KEY belum diatur di Environment Variables Vercel maupun di Dashboard Admin.'
      });
    }

    if (!prompt) {
      return res.status(400).json({ error: 'Prompt tidak boleh kosong.' });
    }

    const candidates = [
      preferredModel,
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen'
    ].filter((val, idx, arr) => val && arr.indexOf(val) === idx);

    let lastError = 'Semua kandidat model gagal merespons.';

    for (const modelName of candidates) {
      for (const useSearch of [true, false]) {
        const endpoint =
          'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(modelName) +
          ':generateContent?key=' +
          encodeURIComponent(apiKey);

        const payload = {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4 }
        };
        if (useSearch) {
          payload.tools = [{ google_search: {} }];
        }

        const upstream = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        const rawText = await upstream.text();
        let parsedJson = null;
        try {
          parsedJson = rawText ? JSON.parse(rawText) : null;
        } catch (_) {
          lastError = `HTTP ${upstream.status} (${modelName}): ${rawText.slice(0, 140)}`;
          continue;
        }

        if (!upstream.ok) {
          lastError =
            (parsedJson && parsedJson.error && parsedJson.error.message) ||
            `HTTP ${upstream.status} pada model ${modelName}`;
          continue;
        }

        const candidate = parsedJson.candidates && parsedJson.candidates[0];
        const outputText =
          candidate &&
          candidate.content &&
          candidate.content.parts &&
          candidate.content.parts[0]
            ? candidate.content.parts[0].text
            : '';

        if (!outputText) {
          lastError = `Respons kosong dari model ${modelName}`;
          continue;
        }

        const webSources = [];
        const chunks =
          candidate &&
          candidate.groundingMetadata &&
          candidate.groundingMetadata.groundingChunks;

        if (Array.isArray(chunks)) {
          for (const chunk of chunks) {
            if (chunk.web && chunk.web.uri) {
              webSources.push({
                title: chunk.web.title || chunk.web.uri,
                uri: chunk.web.uri
              });
            }
          }
        }

        return res.status(200).json({
          rawText: outputText,
          webSources,
          usedModel: modelName
        });
      }
    }

    return res.status(502).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({
      error: err && err.message ? err.message : 'Terjadi kesalahan internal pada /api/generate'
    });
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Gunakan POST.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const apiKey = (body.apiKey || '').trim();
    const modelName = (body.model || 'gemini-3.8-flash').trim();
    const action = (body.action || 'script').trim();

    if (!apiKey) {
      return res.status(400).json({
        error: 'API Key belum diisi. Masukkan API Key di Dashboard Admin terlebih dahulu.'
      });
    }

    if (action === 'comic_image' || action === 'infographic_image') {
      const imagePrompt = (body.imagePrompt || '').trim();
      if (!imagePrompt) {
        return res.status(400).json({ error: 'imagePrompt tidak boleh kosong.' });
      }

      const imageModel =
        action === 'comic_image'
          ? (body.imageModel || 'gemini-3.8-flash-image').trim()
          : (body.imageModel || 'gemini-3.8-flash-image').trim();

      const endpoint =
        'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(imageModel) +
        ':generateContent?key=' +
        encodeURIComponent(apiKey);

      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: imagePrompt }] }],
          generationConfig: {
            responseModalities: ['IMAGE', 'TEXT']
          }
        })
      });

      const rawText = await upstream.text();
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch (_) {
        return res.status(502).json({
          error: `Respons non-JSON (${upstream.status}) dari model ${imageModel}: ${rawText.slice(0, 140)}`
        });
      }

      if (!upstream.ok) {
        return res.status(upstream.status).json({
          error: (parsed && parsed.error && parsed.error.message) || `HTTP ${upstream.status} pada model ${imageModel}`
        });
      }

      const parts =
        parsed &&
        parsed.candidates &&
        parsed.candidates[0] &&
        parsed.candidates[0].content &&
        parsed.candidates[0].content.parts;

      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (part.inlineData && part.inlineData.data) {
            const mime = part.inlineData.mimeType || 'image/png';
            return res.status(200).json({
              imageDataUrl: `data:${mime};base64,${part.inlineData.data}`,
              usedImageModel: imageModel
            });
          }
        }
      }

      return res.status(200).json({
        imageDataUrl: null,
        usedImageModel: imageModel
      });
    }

    if (action === 'script') {
      const prompt = (body.prompt || '').trim();
      if (!prompt) {
        return res.status(400).json({ error: 'Prompt tidak boleh kosong.' });
      }

      const endpoint =
        'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(modelName) +
        ':generateContent?key=' +
        encodeURIComponent(apiKey);

      const payload = {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 8192
        },
        tools: [{ google_search: {} }]
      };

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
        return res.status(502).json({
          error: `HTTP ${upstream.status} (${modelName}): ${rawText.slice(0, 140)}`
        });
      }

      if (!upstream.ok) {
        return res.status(upstream.status).json({
          error:
            (parsedJson && parsedJson.error && parsedJson.error.message) ||
            `HTTP ${upstream.status} pada model ${modelName}`
        });
      }

      const candidate = parsedJson.candidates && parsedJson.candidates[0];
      const parts =
        candidate &&
        candidate.content &&
        candidate.content.parts;

      const outputText = Array.isArray(parts)
        ? parts.map((p) => (p && p.text) || '').join('')
        : '';

      if (!outputText) {
        return res.status(502).json({ error: `Respons kosong dari model ${modelName}` });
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

    return res.status(400).json({ error: `Action "${action}" tidak dikenali.` });
  } catch (err) {
    return res.status(500).json({
      error: err && err.message ? err.message : 'Terjadi kesalahan internal pada /api/generate'
    });
  }
}

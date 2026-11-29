function resolveApiIdentity(body) {
  const { apiType, target } = body || {};
  const normalized = String(apiType || target || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

  const isImage =
    normalized === 'apiimage' ||
    normalized === 'image' ||
    normalized === 'komik' ||
    normalized === 'komikdakwah' ||
    normalized === 'infografis';

  if (isImage) {
    return {
      id: 'API Image',
      envKey: 'GEMINI_API_KEY_IMAGE',
      apiKey: process.env.GEMINI_API_KEY_IMAGE || process.env.GEMINI_API_KEY || ''
    };
  }

  return {
    id: 'API Teks',
    envKey: 'GEMINI_API_KEY_TEKS',
    apiKey: process.env.GEMINI_API_KEY_TEKS || process.env.GEMINI_API_KEY || ''
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const { action, model, prompt, imagePrompt } = body;
  const apiIdentity = resolveApiIdentity(body);

  if (!apiIdentity.apiKey) {
    return res.status(500).json({
      apiName: apiIdentity.id,
      apiEnvKey: apiIdentity.envKey,
      error: `${apiIdentity.envKey} belum diatur di Environment Variables Vercel untuk ${apiIdentity.id}.`
    });
  }

  try {
    // 1) Generate gambar untuk Komik Dakwah & Infografis via API Image
    if (action === 'visual_image' || action === 'infographic_image' || action === 'comic_image') {
      const imgPrompt =
        imagePrompt ||
        'Friendly modern flat cartoon vector scene for an Islamic dakwah comic and infographic, warm emerald green and amber gold tones, NO text, NO letters.';

      const imagenUrl =
        'https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=' +
        encodeURIComponent(apiIdentity.apiKey);

      const imgRes = await fetch(imagenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: imgPrompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: '16:9'
          }
        })
      });

      const imgJson = await imgRes.json();
      if (!imgRes.ok) {
        const msg =
          (imgJson && imgJson.error && imgJson.error.message) ||
          (`${apiIdentity.id} HTTP ` + imgRes.status);
        return res.status(imgRes.status).json({
          apiName: apiIdentity.id,
          apiEnvKey: apiIdentity.envKey,
          error: msg
        });
      }

      const b64 =
        imgJson &&
        imgJson.predictions &&
        imgJson.predictions[0] &&
        imgJson.predictions[0].bytesBase64Encoded;

      if (!b64) {
        return res.status(500).json({
          apiName: apiIdentity.id,
          apiEnvKey: apiIdentity.envKey,
          error: `Data gambar tidak ditemukan pada respons ${apiIdentity.id}.`
        });
      }

      return res.status(200).json({
        apiName: apiIdentity.id,
        apiEnvKey: apiIdentity.envKey,
        imageDataUrl: 'data:image/png;base64,' + b64
      });
    }

    // 2) Generate JSON terstruktur via API Teks atau API Image
    const chosenModel =
      typeof model === 'string' && model.trim().length > 0
        ? model.trim()
        : 'gemini-2.5-flash';

    const geminiUrl =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(chosenModel) +
      ':generateContent?key=' +
      encodeURIComponent(apiIdentity.apiKey);

    const gemRes = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt || '' }]
          }
        ],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json'
        }
      })
    });

    const gemJson = await gemRes.json();
    if (!gemRes.ok) {
      const errDetail =
        (gemJson && gemJson.error && gemJson.error.message) ||
        (`${apiIdentity.id} HTTP ` + gemRes.status);
      return res.status(gemRes.status).json({
        apiName: apiIdentity.id,
        apiEnvKey: apiIdentity.envKey,
        error: errDetail
      });
    }

    const parts =
      (gemJson &&
        gemJson.candidates &&
        gemJson.candidates[0] &&
        gemJson.candidates[0].content &&
        gemJson.candidates[0].content.parts) ||
      [];

    const rawText = parts
      .map(function (p) {
        return p && typeof p.text === 'string' ? p.text : '';
      })
      .join('')
      .trim();

    if (!rawText) {
      return res.status(500).json({
        apiName: apiIdentity.id,
        apiEnvKey: apiIdentity.envKey,
        error: `Respons teks dari ${apiIdentity.id} kosong.`
      });
    }

    const chunks =
      (gemJson &&
        gemJson.candidates &&
        gemJson.candidates[0] &&
        gemJson.candidates[0].groundingMetadata &&
        gemJson.candidates[0].groundingMetadata.groundingChunks) ||
      [];

    const webSources = chunks
      .filter(function (c) {
        return c && c.web && c.web.uri;
      })
      .map(function (c) {
        return {
          title: (c.web && c.web.title) || c.web.uri,
          uri: c.web.uri
        };
      });

    return res.status(200).json({
      apiName: apiIdentity.id,
      apiEnvKey: apiIdentity.envKey,
      usedModel: chosenModel,
      rawText: rawText,
      webSources: webSources
    });
  } catch (err) {
    return res.status(500).json({
      apiName: apiIdentity.id,
      apiEnvKey: apiIdentity.envKey,
      error: (err && err.message) || `Terjadi kesalahan pada ${apiIdentity.id} (/api/generate).`
    });
  }
}

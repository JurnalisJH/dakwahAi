export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { action, apiType, target, model, prompt, imagePrompt } = req.body || {};

  // Menentukan jenis API: "API Image" (komik & infografis) vs "API Teks" (naskah ceramah & naskah konten)
  const rawApiType = String(apiType || target || '').toLowerCase();
  const isImageApi =
    rawApiType === 'image' ||
    rawApiType === 'api_image' ||
    rawApiType === 'komik' ||
    rawApiType === 'infografis';

  const resolvedApiName = isImageApi ? 'API Image' : 'API Teks';

  const apiKey = isImageApi
    ? (process.env.GEMINI_API_KEY_IMAGE || process.env.GEMINI_API_KEY)
    : (process.env.GEMINI_API_KEY_TEKS || process.env.GEMINI_API_KEY);

  if (!apiKey) {
    return res.status(500).json({
      error: isImageApi
        ? 'GEMINI_API_KEY_IMAGE belum diatur di Environment Variables Vercel untuk API Image (Komik & Infografis).'
        : 'GEMINI_API_KEY_TEKS belum diatur di Environment Variables Vercel untuk API Teks (Naskah Ceramah & Naskah Konten).'
    });
  }

  try {
    // 1) Generate Gambar untuk Komik Dakwah atau Infografis memakai API Image
    if (action === 'visual_image' || action === 'infographic_image' || action === 'comic_image') {
      const imgPrompt =
        imagePrompt ||
        'Friendly modern flat cartoon vector scene for an Islamic dakwah comic and infographic, warm emerald green and amber gold tones, NO text, NO letters.';

      const imagenUrl =
        'https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=' +
        encodeURIComponent(apiKey);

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
          ('Imagen HTTP ' + imgRes.status);
        return res.status(imgRes.status).json({ error: msg });
      }

      const b64 =
        imgJson &&
        imgJson.predictions &&
        imgJson.predictions[0] &&
        imgJson.predictions[0].bytesBase64Encoded;

      if (!b64) {
        return res.status(500).json({ error: 'Data gambar tidak ditemukan pada respons API Image.' });
      }

      return res.status(200).json({
        apiType: resolvedApiName,
        imageDataUrl: 'data:image/png;base64,' + b64
      });
    }

    // 2) Generate JSON terstruktur untuk API Teks (Naskah Ceramah & Naskah Konten) atau API Image (Komik Dakwah & Infografis)
    const chosenModel =
      typeof model === 'string' && model.trim().length > 0
        ? model.trim()
        : 'gemini-2.5-flash';

    const geminiUrl =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(chosenModel) +
      ':generateContent?key=' +
      encodeURIComponent(apiKey);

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
        ('Gemini HTTP ' + gemRes.status);
      return res.status(gemRes.status).json({ error: errDetail });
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
      return res.status(500).json({ error: 'Respons dari ' + resolvedApiName + ' kosong.' });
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
      apiType: resolvedApiName,
      usedModel: chosenModel,
      rawText: rawText,
      webSources: webSources
    });
  } catch (err) {
    return res.status(500).json({
      error: (err && err.message) || 'Terjadi kesalahan pada endpoint /api/generate.'
    });
  }
}

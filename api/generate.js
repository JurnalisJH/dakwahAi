export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Gunakan POST.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const apiKey = (process.env.GEMINI_API_KEY || body.apiKey || '').trim();
    const preferredModel = (body.model || 'gemini-3.8-flash').trim();
    const action = (body.action || 'script').trim();

    if (!apiKey) {
      return res.status(400).json({
        error: 'GEMINI_API_KEY belum diatur di Environment Variables Vercel maupun di Dashboard Admin.'
      });
    }

    if (action === 'infographic_image') {
      const imagePrompt = (body.imagePrompt || '').trim();
      if (!imagePrompt) {
        return res.status(400).json({ error: 'imagePrompt tidak boleh kosong.' });
      }

      const imageModels = [
        'gemini-3.8-flash-image',
        'gemini-3.0-flash-image',
        'imagen-4.0-generate-001',
        'imagen-3.0-generate-002'
      ];

      let lastImgError = 'Model generasi gambar tidak mengembalikan data gambar.';

      for (const imgModel of imageModels) {
        try {
          if (imgModel.startsWith('imagen-')) {
            const endpoint =
              'https://generativelanguage.googleapis.com/v1beta/models/' +
              encodeURIComponent(imgModel) +
              ':predict?key=' +
              encodeURIComponent(apiKey);

            const upstream = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                instances: [{ prompt: imagePrompt }],
                parameters: { sampleCount: 1, aspectRatio: '3:4' }
              })
            });

            const rawText = await upstream.text();
            const parsed = rawText ? JSON.parse(rawText) : null;
            if (!upstream.ok) {
              lastImgError = (parsed && parsed.error && parsed.error.message) || `HTTP ${upstream.status}`;
              continue;
            }
            const pred = parsed && parsed.predictions && parsed.predictions[0];
            const b64 = pred && (pred.bytesBase64Encoded || pred.b64_json);
            const mimeType = (pred && pred.mimeType) || 'image/png';
            if (b64) {
              return res.status(200).json({
                imageDataUrl: `data:${mimeType};base64,${b64}`,
                usedImageModel: imgModel
              });
            }
          } else {
            const endpoint =
              'https://generativelanguage.googleapis.com/v1beta/models/' +
              encodeURIComponent(imgModel) +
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
            const parsed = rawText ? JSON.parse(rawText) : null;
            if (!upstream.ok) {
              lastImgError = (parsed && parsed.error && parsed.error.message) || `HTTP ${upstream.status}`;
              continue;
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
                    usedImageModel: imgModel
                  });
                }
              }
            }
          }
        } catch (imgErr) {
          lastImgError = imgErr && imgErr.message ? imgErr.message : String(imgErr);
        }
      }

      return res.status(200).json({
        imageDataUrl: null,
        fallbackReason: lastImgError
      });
    }

    if (action === 'script') {
      const prompt = (body.prompt || '').trim();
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
            generationConfig: {
              temperature: 0.4,
              maxOutputTokens: 8192
            }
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
    }

    return res.status(400).json({ error: `Action "${action}" tidak dikenali.` });
  } catch (err) {
    return res.status(500).json({
      error: err && err.message ? err.message : 'Terjadi kesalahan internal pada /api/generate'
    });
  }
}

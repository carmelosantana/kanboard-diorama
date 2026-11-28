// Offline stand-in for an OpenAI-compatible endpoint that answers every chat with one
// canned Diorama chat reply (append a sphere). Never use it for anything real.
import http from 'node:http';

export const CHAT_APPEND = 'sphere({ r: 1.5, pos: [0, 9, 0], material: "glow" })';
const REPLY = { reply: 'Added a glowing orb.', kind: 'edit', set: [], replace: [], append: CHAT_APPEND, code: '' };

export function startFakeAi(host, port) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      requests.push(req.url);
      const send = (body, type = 'application/json') => { res.writeHead(200, { 'Content-Type': type }); res.end(body); };
      if (req.url.includes('/api/tags') || req.url.includes('/models')) {
        send(JSON.stringify({ models: [{ name: 'demo-model', model: 'demo-model' }], data: [{ id: 'demo-model', object: 'model' }] }));
        return;
      }
      if (req.url.includes('/api/show')) {
        send(JSON.stringify({ model_info: { 'general.context_length': 32768 }, capabilities: ['completion'] }));
        return;
      }
      const body = raw ? JSON.parse(raw) : {};
      const content = JSON.stringify(REPLY);
      const usage = { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 };
      if (body.stream) {
        const chunk = (delta, finish) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'demo-model', choices: [{ index: 0, delta, finish_reason: finish }], ...(finish ? { usage } : {}) })}\n\n`;
        send(chunk({ role: 'assistant', content }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n', 'text/event-stream');
        return;
      }
      send(JSON.stringify({
        id: 'c1', object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: 'demo-model',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage,
      }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({ server, requests }));
  });
}

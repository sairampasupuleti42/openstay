import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import { join } from 'node:path';
import {
  getChatRoleConfig,
  toGeminiHistory,
  validateChatRequestBody,
} from './app/core/chat/chat-logic';
import { getAllowedSsrHosts } from './server-hosts';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine({
  allowedHosts: getAllowedSsrHosts(),
  trustProxyHeaders: true,
});

app.use(express.json({ limit: '1mb' }));

let geminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey) return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

app.post('/api/chat', async (req, res) => {
  const validation = validateChatRequestBody(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const roleConfig = getChatRoleConfig(validation.value.roleId);
  const history = toGeminiHistory(validation.value.history);

  try {
    const chat = ai.chats.create({
      model: roleConfig.model,
      config: {
        systemInstruction: roleConfig.systemInstruction,
      },
      history,
    });

    const response = await chat.sendMessage({
      message: validation.value.message,
    });
    const reply = response.text?.trim();

    if (!reply) {
      res.status(502).json({
        error: 'The assistant returned an empty response. Please try again.',
      });
      return;
    }

    res.json({
      reply,
      model: roleConfig.model,
      roleId: roleConfig.id,
    });
  } catch (error) {
    const status = extractErrorStatus(error);
    const message = extractErrorMessage(error);
    console.error('Gemini chat error:', error);
    res.status(status).json({ error: message });
  }
});

app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = Number(process.env['PORT'] || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Node Express server listening on http://0.0.0.0:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);

function extractErrorStatus(error: unknown): number {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = Number((error as { status: unknown }).status);
    if (Number.isInteger(status) && status >= 400 && status <= 599) {
      return status;
    }
  }
  return 502;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return 'Could not reach the Gemini assistant right now. Please try again.';
}

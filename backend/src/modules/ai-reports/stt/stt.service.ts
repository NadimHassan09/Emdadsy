import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { access, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

import { AiProviderRegistryService } from '../../ai-providers/ai-provider-registry.service';
import { sanitizeProviderError } from '../../ai-providers/ai-providers.types';

const execFileAsync = promisify(execFile);

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/flac',
]);

export interface SttTranscriptionResult {
  text: string;
  engine: 'local_whisper_tiny' | 'stt_endpoint' | 'ai_provider';
  language?: string;
}

/**
 * Lightweight Speech-to-Text service decoupled from the LLM reporting layer.
 * Target memory footprint: < 500 MB RAM.
 *
 * Hybrid execution order (AI_STT_MODE=hybrid, default):
 *  1. External lightweight STT HTTP endpoint (AI_STT_ENDPOINT, e.g. whisper.cpp server / faster-whisper tiny int8)
 *  2. Local quantized whisper-tiny binary + ggml-tiny-q5_1.bin (~32 MB model, ~150-250 MB peak RAM) if installed
 *  3. Audio-capable configured AI provider fallback (Groq Whisper, OpenAI Whisper, Gemini audio — ~0 MB server RAM)
 */
@Injectable()
export class SttService {
  private readonly logger = new Logger(SttService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly aiRegistry: AiProviderRegistryService,
  ) {}

  getMaxAudioBytes(): number {
    return this.config.get<number>('AI_STT_MAX_AUDIO_BYTES') ?? 10 * 1024 * 1024;
  }

  async getStatus() {
    const mode = this.config.get<string>('AI_STT_MODE') || 'hybrid';
    const endpoint = this.config.get<string>('AI_STT_ENDPOINT')?.trim() || null;
    const localModelPath = await this.findLocalWhisperModelPath();
    return {
      mode,
      maxAudioBytes: this.getMaxAudioBytes(),
      hasExternalEndpoint: Boolean(endpoint),
      hasLocalWhisperTiny: Boolean(localModelPath),
      targetMemoryMb: 500,
    };
  }

  async transcribe(input: {
    buffer: Buffer;
    mimeType: string;
    fileName?: string;
    language?: string;
  }): Promise<SttTranscriptionResult> {
    const mode = this.config.get<string>('AI_STT_MODE') || 'hybrid';
    if (mode === 'disabled') {
      throw new ServiceUnavailableException('Speech-to-Text is disabled on this server.');
    }

    if (!input.buffer || input.buffer.length === 0) {
      throw new BadRequestException('Audio recording is empty.');
    }
    const maxBytes = this.getMaxAudioBytes();
    if (input.buffer.length > maxBytes) {
      throw new BadRequestException(
        `Audio recording exceeds the maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
      );
    }

    const baseMime = (input.mimeType || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIME_TYPES.has(baseMime)) {
      throw new BadRequestException(
        `Unsupported audio format "${baseMime || 'unknown'}". Supported formats: WebM, OGG, WAV, MP3, MP4/M4A, FLAC.`,
      );
    }

    const fileName = input.fileName || `voice.${baseMime.split('/')[1] || 'webm'}`;

    // 1. Dedicated lightweight STT endpoint (e.g. whisper.cpp server or faster-whisper tiny int8)
    const endpoint = this.config.get<string>('AI_STT_ENDPOINT')?.trim();
    if (endpoint && (mode === 'hybrid' || mode === 'local')) {
      try {
        const text = await this.callExternalSttEndpoint(endpoint, input.buffer, baseMime, fileName, input.language);
        if (text) {
          return { text, engine: 'stt_endpoint', language: input.language };
        }
      } catch (err) {
        this.logger.warn(`External STT endpoint failed: ${sanitizeProviderError(err)}`);
        if (mode === 'local') {
          throw new ServiceUnavailableException(
            'Local Speech-to-Text endpoint failed. Please type your message or check AI_STT_ENDPOINT.',
          );
        }
      }
    }

    // 2. Local quantized whisper-tiny binary (~150-250 MB RAM, offline Arabic + English)
    if (mode === 'hybrid' || mode === 'local') {
      const localModel = await this.findLocalWhisperModelPath();
      if (localModel) {
        try {
          const text = await this.runLocalWhisperTiny(localModel, input.buffer, fileName, input.language);
          if (text) {
            return { text, engine: 'local_whisper_tiny', language: input.language };
          }
        } catch (err) {
          this.logger.warn(`Local whisper-tiny execution failed: ${sanitizeProviderError(err)}`);
          if (mode === 'local') {
            throw new ServiceUnavailableException(
              'Local Speech-to-Text engine failed to transcribe audio. Please type your message instead.',
            );
          }
        }
      } else if (mode === 'local') {
        throw new ServiceUnavailableException(
          'Local whisper-tiny model is not installed. Configure AI_STT_ENDPOINT or install ggml-tiny-q5_1.bin in AI_STT_MODEL_DIR.',
        );
      }
    }

    // 3. Fallback to audio-capable configured AI provider (Groq Whisper / OpenAI Whisper / Gemini)
    if (mode === 'hybrid' || mode === 'provider') {
      const providerResult = await this.aiRegistry.transcribeWithProviderFallback({
        buffer: input.buffer,
        mimeType: baseMime,
        fileName,
        language: input.language,
      });
      if (providerResult?.text) {
        return {
          text: providerResult.text,
          engine: 'ai_provider',
          language: providerResult.language ?? input.language,
        };
      }
    }

    throw new ServiceUnavailableException(
      'Speech-to-Text is not currently available. Add a Groq, OpenAI, or Google Gemini API key in Reports → API Keys, or configure a lightweight local whisper-tiny STT service (AI_STT_ENDPOINT).',
    );
  }

  private async callExternalSttEndpoint(
    endpoint: string,
    buffer: Buffer,
    mimeType: string,
    fileName: string,
    language?: string,
  ): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), fileName);
    form.append('model', 'whisper-tiny');
    if (language) form.append('language', language);

    const apiKey = this.config.get<string>('AI_STT_API_KEY')?.trim();
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`STT endpoint returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as { text?: string };
    return (json.text ?? '').trim();
  }

  private async findLocalWhisperModelPath(): Promise<string | null> {
    const dir =
      this.config.get<string>('AI_STT_MODEL_DIR')?.trim() ||
      join(process.cwd(), 'storage', 'stt-models');
    const candidates = ['ggml-tiny-q5_1.bin', 'ggml-tiny.bin', 'ggml-base-q5_1.bin'];
    for (const file of candidates) {
      const full = join(dir, file);
      try {
        await access(full);
        return full;
      } catch {
        // continue checking
      }
    }
    return null;
  }

  private async runLocalWhisperTiny(
    modelPath: string,
    buffer: Buffer,
    fileName: string,
    language?: string,
  ): Promise<string> {
    const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')) : '.wav';
    const tempPath = join(tmpdir(), `emdad-stt-${randomUUID()}${ext}`);
    await writeFile(tempPath, buffer);
    try {
      const args = [
        '-m',
        modelPath,
        '-f',
        tempPath,
        '-t',
        '2',
        '--no-timestamps',
        ...(language ? ['-l', language] : ['-l', 'auto']),
      ];
      const { stdout } = await execFileAsync('whisper-cli', args, {
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
      });
      return stdout.trim();
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }
}

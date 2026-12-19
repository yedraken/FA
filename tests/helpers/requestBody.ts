/**
 * The request-body fields the provider tests read back from mocked fetch calls (Gemini, OpenAI-compatible,
 * Anthropic and the embedding endpoints). Every field is optional because each provider sends a different subset.
 */
export interface RequestBody {
  system?: string;
  contents?: { role: string; parts: { text?: string; inlineData?: { mimeType: string } }[] }[];
  generationConfig?: {
    responseMimeType?: string;
    maxOutputTokens?: number;
    thinkingConfig?: { thinkingBudget?: number };
  };
  messages?: { content: { image_url?: { url: string }; source?: { data: string } }[] }[];
  response_format?: { type: string };
  max_tokens?: number;
  max_completion_tokens?: number;
  reasoning_effort?: string;
  requests?: unknown[];
  input?: string[];
  dimensions?: number;
}

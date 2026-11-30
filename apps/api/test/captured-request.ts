/** The parts of a generateContent request that the AI tests assert on. */
interface Content {
  role?: string;
  parts: unknown[];
}

export interface CapturedRequest {
  model: string;
  contents: [Content, ...Content[]];
  config: {
    maxOutputTokens?: number;
    thinkingConfig?: unknown;
    responseMimeType?: string;
    responseJsonSchema?: unknown;
    systemInstruction: string;
  };
}

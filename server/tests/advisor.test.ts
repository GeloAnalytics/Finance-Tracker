import { beforeEach, describe, expect, it, vi } from 'vitest';

const generateContent = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));
vi.mock('../src/db/connection', () => ({
  default: { query: vi.fn().mockResolvedValue({ rows: [] }) },
}));

import { generateAdvisorResponse } from '../src/services/advisor-engine';

const busy = Object.assign(new Error('This model is currently experiencing high demand.'), { status: 503 });
const modelsAsked = () => generateContent.mock.calls.map(([request]) => request.model);

beforeEach(() => {
  generateContent.mockReset();
  process.env.GEMINI_API_KEY = 'test-key';
  delete process.env.GEMINI_MODEL;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('advisor model choice', () => {
  it('uses the lighter model when it answers', async () => {
    generateContent.mockResolvedValue({ text: 'Spend less.' });

    await expect(generateAdvisorResponse('hi', 1)).resolves.toBe('Spend less.');
    expect(modelsAsked()).toEqual(['gemini-3.5-flash-lite']);
  });

  it('falls back to the second model when the first is busy', async () => {
    generateContent.mockRejectedValueOnce(busy).mockResolvedValueOnce({ text: 'Save more.' });

    await expect(generateAdvisorResponse('hi', 1)).resolves.toBe('Save more.');
    expect(modelsAsked()).toEqual(['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
  });

  it('gives the error reply after two failures', async () => {
    generateContent.mockRejectedValue(busy);

    await expect(generateAdvisorResponse('hi', 1)).resolves.toMatch(/encountered an error/);
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it('tries GEMINI_MODEL first, still with one backup', async () => {
    process.env.GEMINI_MODEL = 'gemini-custom';
    generateContent.mockRejectedValue(busy);

    await generateAdvisorResponse('hi', 1);
    expect(modelsAsked()).toEqual(['gemini-custom', 'gemini-3.5-flash-lite']);
  });
});

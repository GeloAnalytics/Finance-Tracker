import pool from '../db/connection';
import { GoogleGenAI } from '@google/genai';
import { getToday } from '../utils/dates';
import { loadCategoryStates, loadSchedule, PaySchedule } from './reserved';
import { periodAt, Period } from './budget-math';

// Tried in this order. The lighter model goes first as it is less likely to be overloaded.
const DEFAULT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'];
// Two attempts have to finish inside the 30 s limit set for the function in vercel.json.
const MODEL_TIMEOUT_MS = 12_000;
const FAILED_REPLY = 'I encountered an error while trying to generate a response. Please try again later.';

/** GEMINI_MODEL, when set, is tried first and a default stays behind it as the backup. */
function modelsToTry(): string[] {
  const preferred = process.env.GEMINI_MODEL;
  const models = preferred ? [preferred, ...DEFAULT_MODELS] : DEFAULT_MODELS;
  return [...new Set(models)].slice(0, 2);
}

async function generateWithFallback(
  ai: GoogleGenAI,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>,
): Promise<string | null> {
  for (const model of modelsToTry()) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: { abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS) },
      });
      if (response.text) return response.text;
      console.error(`Error calling Gemini API (${model}): empty response`);
    } catch (error: any) {
      console.error(`Error calling Gemini API (${model}):`, error);
    }
  }
  return null;
}

export async function getFinancialContext(userId: number, today: string): Promise<string> {
  const paySchedule = await loadSchedule(userId).catch((): PaySchedule => ({ paydays: [], paidOn: [] }));
  const { paydays } = paySchedule;
  const period = periodAt(today, paydays, paySchedule.paidOn);
  const [finances, debts, savings, budget] = await Promise.all([
    analyzeUserFinances(userId, period),
    analyzeUserDebts(userId),
    analyzeUserSavings(userId),
    analyzeUserBudget(userId, paySchedule, today)
  ]);
  const schedule = paydays.length
    ? `The user is paid on day ${paydays.join(' and ')} of each month and budgets each pay on its own. "This period" runs from one payday to the next, so judge spending against the pay that started it, not against the calendar month.`
    : 'Figures "this period" cover the calendar month.';

  return `
--- USER FINANCIAL CONTEXT ---
Today is ${today}. This period is ${period.start} to ${period.end}. ${schedule}

FINANCES:
${finances}

DEBTS:
${debts}

SAVINGS:
${savings}

BUDGET:
${budget}
------------------------------
`;
}

async function getRecentChatHistory(userId: number, limit = 8): Promise<{ role: string; content: string }[]> {
  try {
    const result = await pool.query(
      `SELECT role, content FROM (
         SELECT role, content, created_at 
         FROM chat_messages 
         WHERE user_id = $1 
         ORDER BY created_at DESC 
         LIMIT $2
       ) sub ORDER BY created_at ASC`,
      [userId, limit]
    );
    return result.rows;
  } catch (err: any) {
    console.error('Error fetching chat history context:', err.message);
    return [];
  }
}

export async function generateAdvisorResponse(
  userMessage: string,
  userId: number,
  today: string = getToday(),
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return `**AI Advisor is not configured.**\n\nTo enable the smart AI advisor, please set the \`GEMINI_API_KEY\` environment variable in your deployment dashboard (or local \`.env\` file) with a valid Google Gemini API key.`;
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const context = await getFinancialContext(userId, today);
    const recentHistory = await getRecentChatHistory(userId, 8);

    const systemPrompt = `You are OneHarbor Advisor, a helpful, encouraging, and expert financial AI assistant. 
Your goal is to provide personalized financial advice, explain financial concepts clearly, and help the user manage their money effectively.
Always use the Philippine Peso (₱) as the default currency context. Keep your responses concise, engaging, and well-formatted using markdown.

Here is the user's current live financial data to help you personalize your advice:
${context}

When answering the user's question, reference their actual data if it's relevant (e.g. if they ask how to pay off debt, mention their specific high-interest debts). Be encouraging, practical, and realistic.`;

    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [
      { role: 'user', parts: [{ text: systemPrompt }] },
      { role: 'model', parts: [{ text: 'Understood. I have access to your live financial snapshot and will provide clear, personalized financial advice.' }] },
    ];

    // Append recent conversational turns for multi-turn conversational context
    // Exclude the very last entry if it's the current user message to prevent duplication
    const previousHistory = recentHistory.slice(0, -1);
    for (const msg of previousHistory) {
      if (msg.role === 'user' || msg.role === 'advisor') {
        contents.push({
          role: msg.role === 'advisor' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        });
      }
    }

    // Add current user message
    contents.push({ role: 'user', parts: [{ text: userMessage }] });

    return (await generateWithFallback(ai, contents)) ?? FAILED_REPLY;
  } catch (error: any) {
    console.error('Error calling Gemini API:', error);
    return FAILED_REPLY;
  }
}

async function analyzeUserFinances(userId: number, period: Period): Promise<string> {
  try {
    const monthly = await pool.query(`
      SELECT CASE WHEN c.budget_group = 'savings' THEN CASE WHEN t.type = 'expense' THEN 'saved' ELSE 'withdrawn' END ELSE t.type END AS kind,
        COALESCE(SUM(t.amount), 0) AS total
      FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.date BETWEEN $1::date AND $2::date AND t.user_id = $3
      GROUP BY 1
    `, [period.start, period.end, userId]);

    let income = 0, expenses = 0, saved = 0;
    monthly.rows.forEach((r: any) => {
      if (r.kind === 'income') income = parseFloat(r.total);
      if (r.kind === 'expense') expenses = parseFloat(r.total);
      if (r.kind === 'saved') saved = parseFloat(r.total);
    });

    if (income === 0 && expenses === 0 && saved === 0) {
      return `No transactions recorded yet this period.`;
    }

    const savingsRate = income > 0 ? ((income - expenses) / income * 100) : 0;
    return `This period's income: ₱${income.toLocaleString()}, expenses: ₱${expenses.toLocaleString()}, set aside in savings and investments: ₱${saved.toLocaleString()} (not counted as spending), not spent: ₱${(income - expenses).toLocaleString()} (${savingsRate.toFixed(1)}% savings rate).\n`;
  } catch {
    return `Could not fetch finance data.`;
  }
}

async function analyzeUserDebts(userId: number): Promise<string> {
  try {
    const debts = await pool.query(
      'SELECT * FROM debts WHERE user_id = $1 AND is_active = true ORDER BY interest_rate DESC', [userId]);
    if (debts.rows.length === 0) {
      return `No active debts recorded.`;
    }
    const total = debts.rows.reduce((s: number, d: any) => s + parseFloat(d.current_balance), 0);
    let response = `Total debt: ₱${total.toLocaleString()}.\n`;
    debts.rows.forEach((d: any) => {
      response += `- ${d.name}: ₱${parseFloat(d.current_balance).toLocaleString()} at ${d.interest_rate}% interest\n`;
    });
    return response;
  } catch {
    return `Could not fetch debt data.`;
  }
}

async function analyzeUserSavings(userId: number): Promise<string> {
  try {
    const goals = await pool.query(
      'SELECT * FROM savings_goals WHERE user_id = $1 ORDER BY is_completed ASC', [userId]);
    if (goals.rows.length === 0) {
      return `No savings goals set.`;
    }
    let response = `Savings goals:\n`;
    goals.rows.forEach((g: any) => {
      const pct = parseFloat(g.target_amount) > 0 ? (parseFloat(g.current_amount) / parseFloat(g.target_amount) * 100) : 0;
      response += `- ${g.name}: ₱${parseFloat(g.current_amount).toLocaleString()} / ₱${parseFloat(g.target_amount).toLocaleString()} (${pct.toFixed(0)}%)\n`;
    });
    return response;
  } catch {
    return `Could not fetch savings data.`;
  }
}

async function analyzeUserBudget(userId: number, schedule: PaySchedule, today: string): Promise<string> {
  try {
    const states = await loadCategoryStates(userId, schedule, today);
    if (states.length === 0) {
      return `No budgets set for this period.`;
    }
    const names = await pool.query('SELECT id, name FROM categories WHERE id = ANY($1::int[])',
      [states.map(s => s.category_id)]);
    let response = `Budget status this period:\n`;
    states.forEach(state => {
      const name = names.rows.find((c: any) => c.id === state.category_id)?.name ?? 'Category';
      const available = state.amount + state.carried;
      const pct = available > 0 ? (state.spent / available * 100) : 0;
      response += `- ${name}: ₱${state.spent.toLocaleString()} / ₱${available.toLocaleString()} (${pct.toFixed(0)}%)\n`;
    });
    return response;
  } catch {
    return `Could not fetch budget data.`;
  }
}

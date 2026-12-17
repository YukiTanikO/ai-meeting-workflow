import { z } from "zod";
import { ITEM_TYPES, PRIORITIES } from "@/types/database";

/** Hard caps (the provider JSON Schema cannot enforce string lengths). */
export const MAX_ITEMS = 100;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 2000;
const HINT_MAX = 200;
const SUMMARY_MAX = 1000;

const hint = z
  .string()
  .trim()
  .max(HINT_MAX)
  .nullable()
  .transform((v) => (v ? v : null)); // "" -> null

/** SPEC 5: strict validation of the LLM response. */
export const extractionItemSchema = z.object({
  item_type: z.enum(ITEM_TYPES),
  title: z.string().trim().min(1).max(TITLE_MAX),
  description: z.string().trim().max(DESCRIPTION_MAX),
  assignee_hint: hint,
  due_date_hint: hint,
  priority: z.enum(PRIORITIES),
});

export const extractionResultSchema = z.object({
  summary: z.string().trim().min(1).max(SUMMARY_MAX),
  items: z.array(extractionItemSchema).max(MAX_ITEMS),
});

export type ExtractionItem = z.infer<typeof extractionItemSchema>;
export type ExtractionResult = z.infer<typeof extractionResultSchema>;

/**
 * JSON Schema sent to the provider (structured outputs). Written by hand to
 * stay inside the subset both Gemini and OpenAI strict mode accept:
 * every property required, nullability via type arrays, no extra properties.
 */
export const extractionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "items"],
  properties: {
    summary: {
      type: "string",
      description: "議事録全体の簡潔な要約（3行以内）",
    },
    items: {
      type: "array",
      description: "抽出したタスクと懸念点・リスク。該当がなければ空配列。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["item_type", "title", "description", "assignee_hint", "due_date_hint", "priority"],
        properties: {
          item_type: {
            type: "string",
            enum: [...ITEM_TYPES],
            description: "task: 誰かが行うべき行動 / risk: 懸念点・リスク・未解決の課題",
          },
          title: { type: "string", description: "簡潔な件名（80文字程度まで）" },
          description: { type: "string", description: "詳細・背景。本文の記述に基づくこと" },
          assignee_hint: {
            type: ["string", "null"],
            description: "本文に記載された担当者名。記載がなければ null",
          },
          due_date_hint: {
            type: ["string", "null"],
            description: "本文に記載された期限（原文の表現のまま）。記載がなければ null",
          },
          priority: { type: "string", enum: [...PRIORITIES] },
        },
      },
    },
  },
} as const;

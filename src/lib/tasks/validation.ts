import { z } from "zod";
import { ITEM_TYPES, PRIORITIES } from "@/types/database";

/** Same limits as the LLM output schema and the DB function. */
export const TASK_TITLE_MAX = 200;
export const TASK_DESCRIPTION_MAX = 2000;
export const TASK_HINT_MAX = 200;

const hint = z
  .string()
  .trim()
  .max(TASK_HINT_MAX, `${TASK_HINT_MAX}文字以内にしてください。`)
  .transform((v) => (v ? v : null));

export const taskEditSchema = z.object({
  item_type: z.enum(ITEM_TYPES, { error: "種別が正しくありません。" }),
  title: z
    .string()
    .trim()
    .min(1, "タイトルを入力してください。")
    .max(TASK_TITLE_MAX, `タイトルは${TASK_TITLE_MAX}文字以内にしてください。`),
  description: z
    .string()
    .trim()
    .max(TASK_DESCRIPTION_MAX, `説明は${TASK_DESCRIPTION_MAX}文字以内にしてください。`),
  assignee_hint: hint,
  due_date_hint: hint,
  priority: z.enum(PRIORITIES, { error: "優先度が正しくありません。" }),
});

export type TaskEditInput = z.input<typeof taskEditSchema>;
export type TaskEditValues = z.output<typeof taskEditSchema>;
export type TaskEditField = keyof TaskEditInput;
